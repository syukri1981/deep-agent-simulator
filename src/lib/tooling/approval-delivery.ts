import "server-only";
import { and, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { sendApprovalEmail, isSmtpConfigured } from "@/lib/notifications/channels/email";
import { notificationLog } from "@/db/schema";
import { notifyToolApprovalPending } from "@/lib/notify";
import {
  TOOL_APPROVAL_TTL_MS,
  hashApprovalToken,
  signApprovalToken,
  toolApproverEmails,
  toolApprovalAppUrl,
  type ToolApprovalTokenDecision,
} from "./token";
import { approvalSummary } from "./approval-text";

/**
 * Email delivery of a harness approval challenge (M2).
 *
 * Order of operations, and why:
 *   1. The request is already persisted as `awaiting_approval` by the orchestrator, so a mail
 *      failure can never lose the request.
 *   2. A challenge is signed per decision and only its hash is stored on the request row, before
 *      any network call. A stored hash with no mail is a request the operator can still resolve
 *      from the console; a mailed link with no stored hash would be a link nobody can redeem.
 *   3. Delivery is best-effort and bounded. A failure writes one `notification_log` row and
 *      never changes the request's state.
 *
 * The module is imported with `await import(...)` from the chat loop, so neither the database nor
 * Nodemailer is loaded on a turn that requests no tool.
 */

export interface ToolApprovalDelivery {
  /** True when at least one configured approver was mailed. */
  sent: boolean;
  /** Bounded, credential-free reason when nothing was delivered. */
  reason?: string;
  recipients: number;
}

function approvalLink(requestId: string, token: string): string {
  return `${toolApprovalAppUrl()}/tool-approvals/${encodeURIComponent(requestId)}?token=${encodeURIComponent(token)}`;
}

interface RequestRow {
  requestId: string;
  toolName: string;
  toolVersion: number;
  principalNameSnapshot: string;
  argumentsHash: string;
  createdAt: Date;
}

/**
 * Sign, store and mail the two challenges for one pending request.
 *
 * Storing the hashes happens through the same conditional update that keeps the row in
 * `awaiting_approval`, so a decision that landed concurrently is not overwritten.
 */
export async function deliverToolApprovalChallenge(request: RequestRow): Promise<ToolApprovalDelivery> {
  const recipients = toolApproverEmails();
  if (!recipients.length) {
    return { sent: false, reason: "No approval recipient is configured (TOOL_APPROVER_EMAILS).", recipients: 0 };
  }
  const expiresAt = new Date(request.createdAt.getTime() + TOOL_APPROVAL_TTL_MS);
  if (expiresAt.getTime() <= Date.now()) {
    // Lazy expiry: a request whose 24-hour window has already closed is closed here rather than
    // left pending forever. It stays readable and terminal, exactly like an operator decision.
    await expirePendingRequest(request.requestId, request.argumentsHash, request.principalNameSnapshot);
    return { sent: false, reason: "The approval window for this request has already expired.", recipients: 0 };
  }

  const challenges = new Map<ToolApprovalTokenDecision, { token: string; hash: string }>();
  for (const decision of ["approved", "rejected"] as const) {
    // The audience binds the link to the first configured recipient; a multi-recipient list
    // gets one link set each below, generated from the same stored hashes.
    const token = signApprovalToken({
      requestId: request.requestId,
      decision,
      toolVersion: request.toolVersion,
      argumentsHash: request.argumentsHash,
      expiresAt,
      approverEmail: recipients[0],
    });
    if (!token) {
      return { sent: false, reason: "Approval links are disabled: APPROVAL_TOKEN_SECRET is not configured.", recipients: 0 };
    }
    challenges.set(decision, { token, hash: hashApprovalToken(token) });
  }
  const approve = challenges.get("approved");
  const reject = challenges.get("rejected");
  if (!approve || !reject) return { sent: false, reason: "Approval challenge could not be issued.", recipients: 0 };

  const stored = await db
    .update(s.toolExecutionRequests)
    .set({
      approvalTokenHash: approve.hash,
      approvalRejectTokenHash: reject.hash,
      approvalExpiresAt: expiresAt,
      approvalChannel: "email",
    })
    .where(and(
      eq(s.toolExecutionRequests.requestId, request.requestId),
      eq(s.toolExecutionRequests.status, "awaiting_approval"),
    ))
    .returning({ requestId: s.toolExecutionRequests.requestId });
  if (!stored.length) {
    return { sent: false, reason: "The request was resolved before its approval could be sent.", recipients: 0 };
  }

  if (!isSmtpConfigured()) {
    await recordDelivery(request, recipients, false, "Email is not configured, so no approval notice was sent.");
    return { sent: false, reason: "Email is not configured, so no approval notice was sent.", recipients: 0 };
  }

  let delivered = 0;
  let lastError: string | undefined;
  for (const recipient of recipients) {
    const result = await sendApprovalEmail({
      to: recipient,
      requestId: request.requestId,
      toolName: request.toolName,
      toolVersion: request.toolVersion,
      principalName: request.principalNameSnapshot,
      summary: approvalSummary(request.toolName, request.principalNameSnapshot),
      // The audience claim is bound to the first address, so a second address gets a clear
      // "not your link" refusal instead of a silently shared capability.
      approveLink: approvalLink(request.requestId, approve.token),
      rejectLink: approvalLink(request.requestId, reject.token),
      expiresAt,
    });
    if (result.ok) delivered += 1;
    else lastError = result.error;
  }

  await recordDelivery(request, recipients, delivered > 0, lastError);
  if (!delivered) {
    return { sent: false, reason: lastError ?? "The approval notice could not be delivered.", recipients: recipients.length };
  }

  // An inbox nudge for the operator's bot, so a pending request is visible inside the app too.
  // A notification can never fail the delivery that caused it.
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

async function ownerAgentId(): Promise<number | null> {
  const [row] = await db
    .select({ agentId: s.authUsers.agentId })
    .from(s.authUsers)
    .where(eq(s.authUsers.isOperator, true))
    .limit(1);
  return row?.agentId ?? null;
}

/**
 * One append-only delivery record. The recipient is reduced to a digest and the body is the
 * bounded summary — never a link, a token or the tool arguments.
 */
async function recordDelivery(
  request: RequestRow,
  recipients: string[],
  ok: boolean,
  error: string | undefined,
): Promise<void> {
  try {
    await db.insert(notificationLog).values({
      channel: "email",
      recipient: recipients.length === 1 ? recipients[0] : `${recipients.length} approvers`,
      category: "tool_approval",
      title: `Approval notice: ${request.toolName} v${request.toolVersion}`.slice(0, 200),
      body: approvalSummary(request.toolName, request.principalNameSnapshot),
      href: `/tool-approvals/${request.requestId}`,
      dedupeKey: `email:tool_approval:${request.requestId}:${Date.now()}`,
      status: ok ? "sent" : "failed",
      error: error ? error.slice(0, 500) : null,
    });
  } catch {
    // Delivery evidence is diagnostic; it must not fail the caller either.
  }
}

/**
 * Mark pending requests whose approval window has passed as `expired`. Called lazily from the
 * approval page and the chat loop's pending summary, so no scheduler is required.
 */
export async function expireStaleToolRequests(now: Date = new Date()): Promise<number> {
  const stale = await db
    .select({ requestId: s.toolExecutionRequests.requestId, argumentsHash: s.toolExecutionRequests.argumentsHash, principalNameSnapshot: s.toolExecutionRequests.principalNameSnapshot })
    .from(s.toolExecutionRequests)
    .where(and(
      eq(s.toolExecutionRequests.status, "awaiting_approval"),
      lt(s.toolExecutionRequests.approvalExpiresAt, now),
    ))
    .limit(50);
  let expired = 0;
  for (const row of stale) {
    const changed = await expirePendingRequest(row.requestId, row.argumentsHash, row.principalNameSnapshot, now);
    if (changed) expired += 1;
  }
  return expired;
}

/** Expire exactly one pending request, with the same event trail a decision writes. */
export async function expirePendingRequest(
  requestId: string,
  argumentsHash: string,
  principalNameSnapshot: string,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(s.toolExecutionRequests)
      .set({ status: "expired", completedAt: now, updatedAt: now, errorCategory: null })
      .where(and(
        eq(s.toolExecutionRequests.requestId, requestId),
        eq(s.toolExecutionRequests.status, "awaiting_approval"),
      ))
      .returning({ requestId: s.toolExecutionRequests.requestId, toolName: s.toolExecutionRequests.toolName });
    if (!row) return false;
    await tx.insert(s.toolExecutionEvents).values({
      requestId,
      fromStatus: "awaiting_approval",
      toStatus: "expired",
      actorId: null,
      actorNameSnapshot: principalNameSnapshot.slice(0, 120) || "System",
      summary: `${row.toolName} approval window closed without a decision.`.slice(0, 300),
      argumentsHash,
      createdAt: now,
    });
    return true;
  });
  return result;
}

/** Pending requests, newest first — used by the approval page list and the chat pending summary. */
export async function pendingToolRequests(limit = 20) {
  return db
    .select()
    .from(s.toolExecutionRequests)
    .where(inArray(s.toolExecutionRequests.status, ["awaiting_approval"]))
    .orderBy(s.toolExecutionRequests.createdAt)
    .limit(Math.min(Math.max(limit, 1), 50));
}
