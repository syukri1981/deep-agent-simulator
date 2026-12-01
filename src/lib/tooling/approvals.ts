import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import {
  canonicalJson,
  sha256Hex,
  type ToolRequestStatus,
  type ToolSource,
} from "./contracts";
import type { ToolExecutionRequestRow } from "./persistence";

export const TOOL_APPROVAL_MAX_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Identity assertion from a trusted ingress, not proof of authentication. This module
 * re-resolves the operator in the database but does not authenticate the caller.
 */
export interface AuthenticatedToolApprover {
  id: number;
  name: string;
  isOperator: boolean;
}

export interface ToolApprovalDecisionInput {
  requestId: string;
  decision: "approved" | "rejected";
  authenticatedApprover: AuthenticatedToolApprover;
  /**
   * SHA-256 of an opaque bearer. Format/uniqueness are checked here, but the bearer is
   * not verified against an issued challenge; a trusted ingress must verify it first.
   */
  tokenHash: string;
  /** Hash from the one-request challenge, supplied only after ingress verification. */
  argumentsHashAtDecision: string;
  channelEvidence: { source: ToolSource; channelRef?: string };
  expiresAt: Date;
}

export interface ResolvedToolApprover {
  id: number;
  name: string;
  isOperator: true;
}

export interface ApprovalTransitionInput {
  request: ToolExecutionRequestRow;
  decision: "approved" | "rejected" | "expired";
  toStatus: Extract<ToolRequestStatus, "approved" | "rejected" | "expired">;
  tokenHash: string;
  argumentsHashAtDecision: string;
  approver: ResolvedToolApprover;
  channelEvidence: { source: ToolSource; channelRef?: string };
  expiresAt: Date;
  now: Date;
}

export function validateToolApprovalInput(value: ToolApprovalDecisionInput): string | null {
  if (!value || typeof value !== "object") return "Approval decision is invalid.";
  if (value.decision !== "approved" && value.decision !== "rejected") return "Approval decision is invalid.";
  if (!/^[a-f\d]{64}$/i.test(value.tokenHash)) return "Approval token hash is invalid.";
  if (!/^[a-f\d]{64}$/i.test(value.argumentsHashAtDecision)) return "Approval arguments hash is invalid.";
  if (!(value.expiresAt instanceof Date) || !Number.isFinite(value.expiresAt.getTime())) return "Approval expiry is invalid.";
  if (value.channelEvidence?.source !== "ai" && value.channelEvidence?.source !== "mcp" && value.channelEvidence?.source !== "email" && value.channelEvidence?.source !== "telegram" && value.channelEvidence?.source !== "system") {
    return "Approval channel evidence is invalid.";
  }
  if (value.channelEvidence.channelRef !== undefined && (typeof value.channelEvidence.channelRef !== "string" || value.channelEvidence.channelRef.length > 256)) {
    return "Approval channel reference is invalid.";
  }
  if (!Number.isSafeInteger(value.authenticatedApprover?.id) || value.authenticatedApprover.id < 1 || value.authenticatedApprover.isOperator !== true) {
    return "Only the active workspace operator may approve tool requests.";
  }
  if (typeof value.authenticatedApprover.name !== "string" || value.authenticatedApprover.name.length > 120) {
    return "Approver identity is invalid.";
  }
  return null;
}

/** Re-resolve the active operator and owner-CEO link from current database rows. */
export async function resolveActiveToolApprover(claim: AuthenticatedToolApprover): Promise<ResolvedToolApprover | null> {
  const operators = await db
    .select({ agentId: s.authUsers.agentId, isActive: s.authUsers.isActive })
    .from(s.authUsers)
    .where(eq(s.authUsers.isOperator, true))
    .limit(2);
  if (operators.length !== 1 || !operators[0].isActive || operators[0].agentId !== claim.id) return null;
  const [agent] = await db
    .select({ id: s.agents.id, name: s.agents.name, rank: s.agents.rank, isOwner: s.agents.isOwner, isRetired: s.agents.isRetired })
    .from(s.agents)
    .where(eq(s.agents.id, claim.id))
    .limit(1);
  if (!agent || agent.isRetired || !agent.isOwner || agent.rank !== "ceo") return null;
  return { id: agent.id, name: agent.name.slice(0, 120), isOperator: true };
}

/**
 * Resolve the single configured owner-operator from live rows, without a caller-supplied claim.
 *
 * Used by channel ingresses (Telegram) that authenticate a transport and a numeric allowlist but
 * do not have a web session. Exactly one active `auth_users.is_operator` row may exist, and it
 * must link to the active owner-CEO; otherwise there is no approver to act as and the caller
 * must fail closed.
 */
export async function resolveConfiguredToolApprover(): Promise<ResolvedToolApprover | null> {
  const operators = await db
    .select({ agentId: s.authUsers.agentId, isActive: s.authUsers.isActive })
    .from(s.authUsers)
    .where(eq(s.authUsers.isOperator, true))
    .limit(2);
  if (operators.length !== 1 || !operators[0].isActive || !operators[0].agentId) return null;
  return resolveActiveToolApprover({ id: operators[0].agentId, name: "", isOperator: true });
}

function safeEvidence(evidence: { source: ToolSource; channelRef?: string }): { source: ToolSource; channelRef?: string } {
  if (!evidence.channelRef) return { source: evidence.source };
  // The reference is evidence only; store a digest rather than a raw channel identifier.
  return { source: evidence.source, channelRef: sha256Hex(evidence.channelRef).slice(0, 32) };
}

/** CAS + approval row + transition event are atomic, so a retry cannot dispatch twice. */
export async function commitApprovalTransition(input: ApprovalTransitionInput): Promise<ToolExecutionRequestRow | null> {
  if (input.decision !== input.toStatus || input.request.status !== "awaiting_approval") {
    throw new Error("Illegal tool approval transition.");
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(s.toolExecutionRequests)
      .set({ status: input.toStatus, updatedAt: input.now, completedAt: input.toStatus === "expired" || input.toStatus === "rejected" ? input.now : null })
      .where(and(
        eq(s.toolExecutionRequests.requestId, input.request.requestId),
        eq(s.toolExecutionRequests.status, "awaiting_approval"),
      ))
      .returning();
    if (!row) return null;

    await tx.insert(s.toolApprovals).values({
      requestId: row.requestId,
      tokenHash: input.tokenHash.toLowerCase(),
      decision: input.decision,
      authenticatedApproverId: input.approver.id,
      approverNameSnapshot: input.approver.name,
      channelEvidence: safeEvidence(input.channelEvidence),
      expiresAt: input.expiresAt,
      decidedAt: input.now,
      argumentsHashAtDecision: input.argumentsHashAtDecision.toLowerCase(),
    });
    await tx.insert(s.toolExecutionEvents).values({
      requestId: row.requestId,
      fromStatus: "awaiting_approval",
      toStatus: input.toStatus,
      actorId: input.approver.id,
      actorNameSnapshot: input.approver.name,
      summary: `${row.toolName} ${input.decision} by the workspace operator.`.slice(0, 300),
      argumentsHash: row.argumentsHash,
      createdAt: input.now,
    });
    return row;
  });
}

/**
 * Canonical challenge payload for later adapters to sign/verify. This function does not
 * issue or verify a token and must not be treated as an authorization check.
 */
export function approvalChallengeBinding(requestId: string, decision: string, argumentsHash: string, expiresAt: Date): string {
  return canonicalJson({ requestId, decision, argumentsHash, expiresAt: expiresAt.toISOString() });
}
