import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { notificationLog } from "@/db/schema";
import { notifyToolApprovalPending } from "@/lib/notify";
import { sendToolApprovalTelegram } from "@/lib/notifications/channels/telegram";
import { approvalSummary, approvalTitle, telegramApprovalText } from "./approval-text";
import { TOOL_APPROVAL_TTL_MS, toolApprovalAppUrl } from "./token";
import { telegramHarnessConfig, telegramHarnessConfigMessage } from "./telegram-config";
import {
  buildTelegramHarnessCallbackData,
  generateTelegramCallbackRef,
  telegramCallbackRefHash,
} from "@/lib/notifications/tool-approver-telegram";
import { expireToolRequest, getToolRequest } from "./persistence";

/**
 * Telegram delivery of a harness approval challenge (M3).
 *
 * Order of operations, and why:
 *   1. The request is already durable as `awaiting_approval`; a Telegram failure can never lose
 *      or mutate it.
 *   2. A fresh opaque callback reference is generated and only its SHA-256 is stored, through a
 *      conditional update that keeps the row pending and refuses to issue a second reference.
 *      This is the send-once claim: a concurrent delivery loses it and sends nothing.
 *   3. Delivery is best-effort and bounded. A failure writes `notification_log` rows and never
 *      changes the request's state. The operator can still resolve the request in the app.
 *
 * The reference is not a bearer: possession of a button is never authority. The ingress also
 * requires the authenticated Telegram `from.id` to be in `TOOL_APPROVER_TELEGRAM_IDS`, resolves
 * the single configured owner-operator, and submits the decision through the same orchestrator
 * compare-and-set that email and the in-app console use.
 */

export interface TelegramApprovalDeliveryInput {
  requestId: string;
  toolName: string;
  toolVersion: number;
  principalNameSnapshot: string;
  argumentsHash: string;
  createdAt: Date;
  /** The 24-hour window already issued for email, when there is one. */
  approvalExpiresAt?: Date | null;
}

export interface TelegramApprovalDelivery {
  /** True when at least one configured approver chat received the notice. */
  sent: boolean;
  recipients: number;
  /** Bounded, credential-free reason when nothing was delivered. */
  reason?: string;
}

/** Injected for fixture tests; production always uses the real Bot API call. */
export type TelegramApprovalSender = (input: {
  chatId: string;
  text: string;
  approveCallbackData: string;
  rejectCallbackData: string;
}) => Promise<{ ok: boolean; error?: string; providerMessageId?: string }>;

/** Sign, store and send the Telegram challenge for one pending request. */
export async function deliverToolApprovalTelegram(
  request: TelegramApprovalDeliveryInput,
  options: { send?: TelegramApprovalSender } = {},
): Promise<TelegramApprovalDelivery> {
  const config = telegramHarnessConfig();
  if (!config.ok) {
    return {
      sent: false,
      recipients: 0,
      reason: config.reason ? telegramHarnessConfigMessage(config.reason) : "Telegram approvals are not configured.",
    };
  }
  const expiresAt = request.approvalExpiresAt ?? new Date(request.createdAt.getTime() + TOOL_APPROVAL_TTL_MS);
  if (expiresAt.getTime() <= Date.now()) {
    // Lazy expiry: a request whose 24-hour window has closed is closed here rather than left
    // pending forever. It stays readable and terminal, exactly like an operator decision.
    await expireToolRequest(request.requestId, request.argumentsHash, request.principalNameSnapshot).catch(() => false);
    return { sent: false, recipients: 0, reason: "The approval window for this request has already expired." };
  }

  const ref = generateTelegramCallbackRef();
  const refHash = telegramCallbackRefHash(ref);
  const claimed = await db
    .update(s.toolExecutionRequests)
    .set({
      telegramCallbackRefHash: refHash,
      approvalExpiresAt: expiresAt,
      // Keep an email challenge's channel label; a Telegram-only request gets its own.
      approvalChannel: sql`coalesce(${s.toolExecutionRequests.approvalChannel}, 'telegram')`,
    })
    .where(and(
      eq(s.toolExecutionRequests.requestId, request.requestId),
      eq(s.toolExecutionRequests.status, "awaiting_approval"),
      isNull(s.toolExecutionRequests.telegramCallbackRefHash),
    ))
    .returning({ requestId: s.toolExecutionRequests.requestId });
  if (!claimed.length) {
    const current = await getToolRequest(request.requestId).catch(() => null);
    if (!current) return { sent: false, recipients: 0, reason: "That tool request was not found." };
    if (current.status !== "awaiting_approval") {
      return { sent: false, recipients: 0, reason: `The request was already ${current.status}.` };
    }
    return {
      sent: false,
      recipients: 0,
      reason: "A Telegram approval notice was already issued for this request.",
    };
  }

  const text = telegramApprovalText({
    toolName: request.toolName,
    toolVersion: request.toolVersion,
    principalName: request.principalNameSnapshot,
    expiresAt,
    reviewUrl: `${toolApprovalAppUrl()}/tool-approvals/${encodeURIComponent(request.requestId)}`,
  });
  const approveCallbackData = buildTelegramHarnessCallbackData("approved", ref);
  const rejectCallbackData = buildTelegramHarnessCallbackData("rejected", ref);
  const send = options.send ?? sendToolApprovalTelegram;

  let delivered = 0;
  let lastError: string | undefined;
  for (const chatId of config.approverIds) {
    const result = await send({ chatId, text, approveCallbackData, rejectCallbackData });
    await recordDelivery({ request, chatId, ok: result.ok, error: result.error });
    if (result.ok) delivered += 1;
    else lastError = result.error;
  }

  if (delivered > 0) {
    // An inbox nudge for the operator's bot, so a pending request is visible inside the app too.
    // The dedupe key is the same one the email delivery uses, so this is at most one row.
    await notifyToolApprovalPending({
      requestId: request.requestId,
      toolName: request.toolName,
      toolVersion: request.toolVersion,
      principalName: request.principalNameSnapshot,
      expiresAt,
      agentId: await ownerAgentId().catch(() => null),
    }).catch(() => 0);
    return { sent: true, recipients: delivered };
  }
  return {
    sent: false,
    recipients: 0,
    reason: lastError ?? "The Telegram approval notice could not be delivered.",
  };
}

async function ownerAgentId(): Promise<number | null> {
  const [row] = await db
    .select({ agentId: s.authUsers.agentId })
    .from(s.authUsers)
    .where(eq(s.authUsers.isOperator, true))
    .limit(1);
  return row?.agentId ?? null;
}

/**
 * One append-only delivery record per recipient. The body is the bounded summary — never the
 * callback reference, a bearer, the bot token or the tool arguments.
 */
async function recordDelivery(input: {
  request: TelegramApprovalDeliveryInput;
  chatId: string;
  ok: boolean;
  error: string | undefined;
}): Promise<void> {
  try {
    await db.insert(notificationLog).values({
      channel: "telegram",
      recipient: input.chatId,
      category: "tool_approval",
      title: approvalTitle(input.request.toolName, input.request.toolVersion),
      body: approvalSummary(input.request.toolName, input.request.principalNameSnapshot),
      href: `/tool-approvals/${input.request.requestId}`,
      dedupeKey: `telegram:tool_approval:${input.request.requestId}:${input.chatId}`,
      status: input.ok ? "sent" : "failed",
      error: input.error ? input.error.slice(0, 500) : null,
    });
  } catch {
    // Delivery evidence is diagnostic; it must not fail the caller either.
  }
}
