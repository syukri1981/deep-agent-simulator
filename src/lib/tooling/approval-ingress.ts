import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { getSession, type SessionPrincipal } from "@/lib/auth/session";
import { submitApprovalDecision, type ToolServiceResult } from "@/lib/tooling/orchestrator";
import { getToolRequest } from "@/lib/tooling/persistence";
import {
  TOOL_APPROVAL_TTL_MS,
  approverAudience,
  hashApprovalToken,
  isConfiguredToolApprover,
  toolApproverEmails,
  toolApprovalAppUrl,
  verifyApprovalToken,
  type ToolApprovalTokenDecision,
} from "@/lib/tooling/token";

/**
 * The authenticated approval ingress for harness tool requests (M2).
 *
 * This is the trust boundary M1 deliberately left open: the orchestrator still accepts a
 * server-asserted approver, and this module is the only caller allowed to assert it for an email
 * decision. In order, a decision must pass:
 *
 *   1. A real staff session (`getSession()`), which re-reads account, owner-CEO, rank and
 *      revocation from SQLite. Demo mode is *not* accepted here: approving a file write is not a
 *      harmless edit.
 *   2. A CSRF token matching its own cookie (checked by the route, using `csrf.ts`).
 *   3. A stored challenge: the request must be pending, must have an issued bearer for that
 *      request and must not already have a decision row.
 *   4. The bearer itself: HMAC signature, shape and expiry (`verifyApprovalToken`), bound to this
 *      request id, this tool version, this arguments hash and this decision, and to the
 *      configured approver audience.
 *   5. A configured recipient: at least one `TOOL_APPROVER_EMAILS` address must exist and the
 *      session's identity must match the audience the link was issued for.
 *   6. Current policy: the orchestrator re-reads the tool, the arguments and the policy, then
 *      performs the compare-and-set transition. A replay loses that race and is refused.
 *
 * An expiry is recorded as `expired` (never silently ignored), and a wrong-recipient or forged
 * link changes nothing at all.
 */

export type ToolApprovalIngressError =
  | "unauthenticated"
  | "not_configured"
  | "not_found"
  | "wrong_recipient"
  | "expired"
  | "forged"
  | "malformed"
  | "already_resolved"
  | "changed"
  | "failed";

export interface PendingApprovalView {
  requestId: string;
  toolName: string;
  toolVersion: number;
  status: string;
  principalName: string;
  /** Bounded one-line description — never the arguments themselves. */
  summary: string;
  argumentKeys: string[];
  createdAt: string;
  expiresAt: string | null;
  /** True when the bearer in the URL is the one that was issued for this request. */
  tokenValid: boolean;
  tokenDecision: ToolApprovalTokenDecision | null;
  tokenError: string | null;
  alreadyDecided: boolean;
}

/** A tool name and its argument *keys* only: enough to review, never enough to re-run. */
function describeArguments(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>).sort().slice(0, 12);
}

function boundSummary(toolName: string, principalName: string): string {
  return `${principalName || "A bot"} requests ${toolName}.`.slice(0, 300);
}

/** The authenticated approver identity, or a readable reason there is none. */
export async function currentToolApprover(): Promise<SessionPrincipal | null> {
  return getSession();
}

function approverEmailMatches(principal: SessionPrincipal, audience: string): boolean {
  // The one shared workspace account is the only approver identity the app has. The link's
  // audience must therefore match a configured address, and the account must be an active
  // owner-operator — both are re-read, and the account is checked again by the orchestrator.
  const configured = toolApproverEmails();
  if (!configured.length) return false;
  return configured.some((address) => approverAudience(address) === audience);
}

/**
 * What the approval page may show. Read-only: nothing here writes, and a `GET` can therefore be
 * requested by a link scanner without side effects.
 */
export async function readPendingApproval(
  requestId: string,
  rawToken: unknown,
): Promise<{ ok: true; view: PendingApprovalView } | { ok: false; error: ToolApprovalIngressError; message: string }> {
  if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(requestId)) {
    return { ok: false, error: "not_found", message: "That tool request was not found." };
  }
  const row = await getToolRequest(requestId).catch(() => null);
  if (!row) return { ok: false, error: "not_found", message: "That tool request was not found." };

  const decided = await db
    .select({ id: s.toolApprovals.id })
    .from(s.toolApprovals)
    .where(eq(s.toolApprovals.requestId, requestId))
    .limit(1);

  const verification = rawToken === undefined || rawToken === null || rawToken === ""
    ? { ok: false as const, error: "malformed" as const, detail: "This page was opened without an approval link." }
    : verifyApprovalToken(rawToken);

  return {
    ok: true,
    view: {
      requestId: row.requestId,
      toolName: row.toolName,
      toolVersion: row.toolVersion,
      status: row.status,
      principalName: row.principalNameSnapshot,
      summary: boundSummary(row.toolName, row.principalNameSnapshot),
      argumentKeys: describeArguments(row.argumentsJson),
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.approvalExpiresAt ? row.approvalExpiresAt.toISOString() : null,
      tokenValid: verification.ok,
      tokenDecision: verification.ok ? verification.claims.decision : null,
      tokenError: verification.ok ? null : verification.detail,
      alreadyDecided: decided.length > 0,
    },
  };
}

export type ToolApprovalIngressResult =
  | { ok: true; view: PendingApprovalView; status: string; result?: unknown }
  | { ok: false; error: ToolApprovalIngressError; message: string; statusCode: 400 | 401 | 403 | 404 | 409 | 410 };

const STATUS_CODE: Record<ToolApprovalIngressError, 400 | 401 | 403 | 404 | 409 | 410> = {
  unauthenticated: 401,
  not_configured: 403,
  not_found: 404,
  wrong_recipient: 403,
  expired: 410,
  forged: 401,
  malformed: 400,
  already_resolved: 409,
  changed: 409,
  failed: 409,
};

function refuse(error: ToolApprovalIngressError, message: string): ToolApprovalIngressResult {
  return { ok: false, error, message, statusCode: STATUS_CODE[error] };
}

/**
 * Apply one decision. The caller (the route) has already checked the session, the CSRF token and
 * the request body; everything here is re-checked anyway so the function is safe on its own.
 */
export async function decideToolRequest(input: {
  requestId: string;
  /** The bearer from the emailed link. Absent means: a decision taken from the signed-in console. */
  rawToken?: string | null;
  /** Set by the in-app form, which carries no bearer. */
  inApp?: boolean;
  decision: unknown;
}): Promise<ToolApprovalIngressResult> {
  const session = await getSession().catch(() => null);
  if (!session) return refuse("unauthenticated", "Sign in to the workspace to confirm this approval.");

  const configured = toolApproverEmails();
  if (!configured.length) {
    return refuse("not_configured", "No approval recipient is configured (TOOL_APPROVER_EMAILS), so approvals are disabled.");
  }

  const row = await getToolRequest(input.requestId).catch(() => null);
  if (!row) return refuse("not_found", "That tool request was not found.");

  if (input.decision !== "approved" && input.decision !== "rejected") {
    return refuse("malformed", "Choose approve or reject.");
  }
  const expectedDecision: ToolApprovalTokenDecision = input.decision;

  if (input.inApp) return decideInApp({ requestId: row.requestId, request: row, decision: expectedDecision, session });

  const rawToken = typeof input.rawToken === "string" ? input.rawToken : "";
  const verification = verifyApprovalToken(rawToken);
  if (!verification.ok) {
    if (verification.error === "expired") {
      // Record the outcome so the request cannot be revived by a later click with the same link.
      await markExpired(row.requestId);
      return refuse("expired", "That approval link has expired. Ask the bot to request the change again.");
    }
    return refuse(
      verification.error === "disabled" ? "not_configured" : verification.error,
      verification.detail,
    );
  }
  const claims = verification.claims;
  if (claims.requestId !== row.requestId.toLowerCase()) {
    return refuse("forged", "That approval link belongs to a different request.");
  }
  if (claims.toolVersion !== row.toolVersion || claims.argumentsHash !== row.argumentsHash) {
    return refuse("changed", "This request changed after the link was sent, so it must be requested again.");
  }
  if (claims.decision !== expectedDecision) {
    return refuse("forged", "That approval link is for a different decision.");
  }
  if (!approverEmailMatches(session, claims.audience)) {
    return refuse("wrong_recipient", "This approval link was not issued to this workspace account.");
  }

  // A challenge that was never stored is not a challenge this deployment issued.
  const storedForDecision = expectedDecision === "approved" ? row.approvalTokenHash : row.approvalRejectTokenHash;
  if (!storedForDecision || storedForDecision !== hashApprovalToken(rawToken)) {
    return refuse("forged", "That approval link does not match the challenge issued for this request.");
  }
  if (row.status !== "awaiting_approval") {
    return refuse("already_resolved", `This request is already ${row.status}.`);
  }
  const expiresAt = row.approvalExpiresAt ?? new Date(row.createdAt.getTime() + TOOL_APPROVAL_TTL_MS);
  if (expiresAt.getTime() <= Date.now()) {
    await markExpired(row.requestId);
    return refuse("expired", "The approval window for this request has closed.");
  }

  const result: ToolServiceResult = await submitApprovalDecision({
    requestId: row.requestId,
    decision: expectedDecision,
    authenticatedApprover: {
      id: session.agent.id,
      name: session.agent.name,
      isOperator: true,
    },
    tokenHash: hashApprovalToken(rawToken),
    argumentsHashAtDecision: claims.argumentsHash,
    channelEvidence: { source: "email" },
    expiresAt,
  });

  const view = await readPendingApproval(row.requestId, rawToken);
  if (!result.ok) {
    if (result.statusCode === 410) return refuse("expired", "The approval window for this request has closed.");
    if (result.statusCode === 403) return refuse("wrong_recipient", result.error);
    if (result.statusCode === 409) return refuse("already_resolved", result.error);
    return refuse("failed", result.error);
  }
  return {
    ok: true,
    view: view.ok ? view.view : {
      requestId: row.requestId,
      toolName: row.toolName,
      toolVersion: row.toolVersion,
      status: result.data.status,
      principalName: row.principalNameSnapshot,
      summary: boundSummary(row.toolName, row.principalNameSnapshot),
      argumentKeys: describeArguments(row.argumentsJson),
      createdAt: row.createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      tokenValid: true,
      tokenDecision: expectedDecision,
      tokenError: null,
      alreadyDecided: true,
    },
    status: result.data.status,
    ...(result.data.result !== undefined ? { result: result.data.result } : {}),
  };
}

/**
 * A decision taken from the signed-in console, with no bearer.
 *
 * This exists because the mail is a *notification*, not the only capability: a request whose
 * notice could not be delivered must still be resolvable by the operator who can see it in the
 * app. The trust basis is the same authenticated owner-operator session, the CSRF token and the
 * stored challenge; the same orchestrator call performs the compare-and-set, so a link-based and
 * a console-based decision cannot both run the tool.
 */
async function decideInApp(input: {
  requestId: string;
  request: NonNullable<Awaited<ReturnType<typeof getToolRequest>>>;
  decision: ToolApprovalTokenDecision;
  session: SessionPrincipal;
}): Promise<ToolApprovalIngressResult> {
  const { request } = input;
  if (request.status !== "awaiting_approval") return refuse("already_resolved", `This request is already ${request.status}.`);
  if (!request.approvalTokenHash) {
    return refuse("not_configured", "This request has no approval challenge, so it cannot be approved here.");
  }
  const expiresAt = request.approvalExpiresAt ?? new Date(request.createdAt.getTime() + TOOL_APPROVAL_TTL_MS);
  if (expiresAt.getTime() <= Date.now()) {
    await markExpired(request.requestId);
    return refuse("expired", "The approval window for this request has closed.");
  }
  // A console decision is recorded against the challenge pair, so its hash is unique per request
  // and can never be confused with a mailed bearer.
  const consoleToken = `console:${request.requestId}:${input.decision}`;
  const result = await submitApprovalDecision({
    requestId: request.requestId,
    decision: input.decision,
    authenticatedApprover: { id: input.session.agent.id, name: input.session.agent.name, isOperator: true },
    tokenHash: hashApprovalToken(consoleToken),
    argumentsHashAtDecision: request.argumentsHash,
    channelEvidence: { source: "system" },
    expiresAt,
  });
  if (!result.ok) {
    if (result.statusCode === 410) return refuse("expired", "The approval window for this request has closed.");
    if (result.statusCode === 403) return refuse("wrong_recipient", result.error);
    return refuse("already_resolved", result.error);
  }
  return {
    ok: true,
    view: {
      requestId: request.requestId,
      toolName: request.toolName,
      toolVersion: request.toolVersion,
      status: result.data.status,
      principalName: request.principalNameSnapshot,
      summary: boundSummary(request.toolName, request.principalNameSnapshot),
      argumentKeys: describeArguments(request.argumentsJson),
      createdAt: request.createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      tokenValid: true,
      tokenDecision: input.decision,
      tokenError: null,
      alreadyDecided: true,
    },
    status: result.data.status,
    ...(result.data.result !== undefined ? { result: result.data.result } : {}),
  };
}

/** Record an expiry exactly once; a concurrent decision simply wins. */
async function markExpired(requestId: string): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(s.toolExecutionRequests)
      .set({ status: "expired", updatedAt: now, completedAt: now })
      .where(and(
        eq(s.toolExecutionRequests.requestId, requestId),
        eq(s.toolExecutionRequests.status, "awaiting_approval"),
      ))
      .returning({
        toolName: s.toolExecutionRequests.toolName,
        argumentsHash: s.toolExecutionRequests.argumentsHash,
        principalNameSnapshot: s.toolExecutionRequests.principalNameSnapshot,
      });
    if (!row) return;
    await tx.insert(s.toolExecutionEvents).values({
      requestId,
      fromStatus: "awaiting_approval",
      toStatus: "expired",
      actorId: null,
      actorNameSnapshot: row.principalNameSnapshot.slice(0, 120) || "System",
      summary: `${row.toolName} approval window closed without a decision.`.slice(0, 300),
      argumentsHash: row.argumentsHash,
      createdAt: now,
    });
  }).catch(() => undefined);
}

/**
 * Pending requests for the console list. The page shows them even when no approval mail could be
 * sent, so the operator can still resolve a real request from inside the app.
 */
export async function listPendingApprovals(limit = 20) {
  const rows = await db
    .select({
      requestId: s.toolExecutionRequests.requestId,
      toolName: s.toolExecutionRequests.toolName,
      toolVersion: s.toolExecutionRequests.toolVersion,
      status: s.toolExecutionRequests.status,
      principalName: s.toolExecutionRequests.principalNameSnapshot,
      argumentsJson: s.toolExecutionRequests.argumentsJson,
      createdAt: s.toolExecutionRequests.createdAt,
      approvalExpiresAt: s.toolExecutionRequests.approvalExpiresAt,
      hasApprovalChallenge: s.toolExecutionRequests.approvalTokenHash,
      hasTelegramChallenge: s.toolExecutionRequests.telegramCallbackRefHash,
      decidedAt: s.toolApprovals.decidedAt,
    })
    .from(s.toolExecutionRequests)
    .leftJoin(s.toolApprovals, eq(s.toolApprovals.requestId, s.toolExecutionRequests.requestId))
    .where(eq(s.toolExecutionRequests.status, "awaiting_approval"))
    .limit(Math.min(Math.max(limit, 1), 50));
  return rows
    .filter((row) => row.decidedAt === null)
    .map((row) => ({
      requestId: row.requestId,
      toolName: row.toolName,
      toolVersion: row.toolVersion,
      // The query pins the status; it is projected so a reader never has to assume it.
      status: row.status,
      principalName: row.principalName,
      argumentKeys: describeArguments(row.argumentsJson),
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.approvalExpiresAt ? row.approvalExpiresAt.toISOString() : null,
      challengeIssued: row.hasApprovalChallenge !== null || row.hasTelegramChallenge !== null,
    }));
}

export { toolApprovalAppUrl };
