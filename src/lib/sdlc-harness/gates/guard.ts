/**
 * Server-only phase-gate guard.
 *
 * Called inside the write-serialized (`BEGIN IMMEDIATE`) guarded writer
 * transaction. Re-reads authority, evidence, decisions, risk acceptances, and
 * phase rows; recomputes the deterministic evaluation; and conditionally
 * authorizes completion plus next-phase auto-start.
 */

import "server-only";
import { and, eq } from "drizzle-orm";
import { db as defaultDb } from "@/db";
import {
  agents,
  authUsers,
  projectPhases,
  projects,
  toolApprovals,
  toolExecutionRequests,
} from "@/db/schema";
import { nextPhaseKey, type PhaseStatus, type SdlcPhaseKey } from "@/lib/sdlc";
import { isGatePhase } from "./criteria";
import { isRank } from "@/lib/hierarchy";
import { canUpdateProjectStatus } from "@/lib/project-policy";
import { canonicalJson, sha256Hex } from "@/lib/tooling/contracts";
import { collectGateEvidence } from "./evidence";
import { evaluateGate, type GateEvaluation } from "./evaluate";
import { phaseGatesEnabled, riskAcceptanceEnabled } from "./flags";
import {
  acceptanceForFinding,
  decisionEvaluationJson,
  readDecisionRows,
  readRiskRows,
  usableApproval,
  type GateDecisionRow,
} from "./ledger";
import { canonicalModelSlot, resolveReviewerSeparation } from "./review";

export type PhaseGateAuthority =
  | {
      kind: "staff-session";
      userId: number;
      agentId: number;
      username: string;
      actingRole: "manager" | "cto";
    }
  | { kind: "approved-tool"; requestId: string; agentId: number };

export type GuardInput = {
  projectId: number;
  phase: SdlcPhaseKey;
  status: PhaseStatus;
  authority: PhaseGateAuthority;
  now?: Date;
};

export type GuardResult =
  | {
      ok: true;
      evaluation: GateEvaluation;
      decision: GateDecisionRow;
      riskAcceptanceIds: number[];
      now: Date;
    }
  | { ok: false; code: string; message: string };

type GuardDb = Pick<typeof defaultDb, "select" | "insert" | "update">;

const refusal = (code: string, message: string): GuardResult => ({ ok: false, code, message });

async function verifyStaffAuthority(
  db: GuardDb,
  authority: Extract<PhaseGateAuthority, { kind: "staff-session" }>,
  decision: GateDecisionRow,
  nowMs: number,
): Promise<GuardResult | null> {
  if (!canUpdateProjectStatus(authority.actingRole).ok) {
    return refusal("forbidden", "Only IT Management may complete a gated phase.");
  }
  const [user] = await db
    .select({
      id: authUsers.id,
      agentId: authUsers.agentId,
      isActive: authUsers.isActive,
      isOperator: authUsers.isOperator,
    })
    .from(authUsers)
    .where(eq(authUsers.id, authority.userId))
    .limit(1);
  if (!user || !user.isActive || !user.isOperator || user.agentId !== authority.agentId) {
    return refusal("authority", "The staff authority is no longer active.");
  }
  const [agent] = await db
    .select({ id: agents.id, isRetired: agents.isRetired, isOwner: agents.isOwner, rank: agents.rank })
    .from(agents)
    .where(eq(agents.id, authority.agentId))
    .limit(1);
  if (!agent || agent.isRetired || !agent.isOwner || agent.rank !== "ceo") {
    return refusal("authority", "The staff authority is no longer valid.");
  }
  if (decision.actorUserId !== authority.userId || decision.actorAgentId !== authority.agentId) {
    return refusal("decision-authority", "The gate decision belongs to a different staff session.");
  }
  if (decision.expiresAt && decision.expiresAt.getTime() <= nowMs) {
    return refusal("decision-expired", "The gate decision has expired.");
  }
  return null;
}

async function verifyToolAuthority(
  db: GuardDb,
  authority: Extract<PhaseGateAuthority, { kind: "approved-tool" }>,
  input: GuardInput,
  nowMs: number,
): Promise<GuardResult | null> {
  const [request] = await db
    .select({
      requestId: toolExecutionRequests.requestId,
      toolName: toolExecutionRequests.toolName,
      toolVersion: toolExecutionRequests.toolVersion,
      argumentsJson: toolExecutionRequests.argumentsJson,
      argumentsHash: toolExecutionRequests.argumentsHash,
      principalAgentId: toolExecutionRequests.principalAgentId,
      status: toolExecutionRequests.status,
    })
    .from(toolExecutionRequests)
    .where(eq(toolExecutionRequests.requestId, authority.requestId))
    .limit(1);
  if (!request || request.toolName !== "db.phases.update" || request.toolVersion !== 1) {
    return refusal("tool-authority", "The approved tool request is not valid for this phase write.");
  }
  if (request.status !== "running" || request.principalAgentId !== authority.agentId) {
    return refusal("tool-authority", "The approved tool request is not running for this agent.");
  }
  const expectedArgs = { projectId: input.projectId, phase: input.phase, status: input.status };
  const canonical = canonicalJson(expectedArgs);
  if (canonicalJson(request.argumentsJson) !== canonical || request.argumentsHash !== sha256Hex(canonical)) {
    return refusal("tool-authority", "The approved tool request arguments do not match this phase write.");
  }
  const [approval] = await db
    .select({
      decision: toolApprovals.decision,
      argumentsHash: toolApprovals.argumentsHashAtDecision,
      expiresAt: toolApprovals.expiresAt,
    })
    .from(toolApprovals)
    .where(eq(toolApprovals.requestId, authority.requestId))
    .limit(1);
  if (!approval || approval.decision !== "approved" || approval.argumentsHash !== request.argumentsHash) {
    return refusal("tool-authority", "The tool approval is missing or no longer valid.");
  }
  if (approval.expiresAt.getTime() <= nowMs) {
    return refusal("tool-authority", "The tool approval has expired.");
  }
  const [actor] = await db
    .select({ id: agents.id, rank: agents.rank, isRetired: agents.isRetired })
    .from(agents)
    .where(eq(agents.id, authority.agentId))
    .limit(1);
  if (!actor || actor.isRetired || !isRank(actor.rank) || !["manager", "gm", "vp"].includes(actor.rank)) {
    return refusal("tool-authority", "The tool principal no longer holds phase-write authority.");
  }
  return null;
}

async function verifyDecisionActorStillValid(db: GuardDb, decision: GateDecisionRow): Promise<GuardResult | null> {
  const [user] = await db
    .select({ id: authUsers.id, agentId: authUsers.agentId, isActive: authUsers.isActive, isOperator: authUsers.isOperator })
    .from(authUsers)
    .where(eq(authUsers.id, decision.actorUserId))
    .limit(1);
  if (!user || !user.isActive || !user.isOperator || user.agentId !== decision.actorAgentId) {
    return refusal("decision-authority", "The staff actor for the gate decision is no longer active.");
  }
  const [agent] = await db
    .select({ id: agents.id, isRetired: agents.isRetired, isOwner: agents.isOwner, rank: agents.rank })
    .from(agents)
    .where(eq(agents.id, decision.actorAgentId))
    .limit(1);
  if (!agent || agent.isRetired || !agent.isOwner || agent.rank !== "ceo") {
    return refusal("decision-authority", "The staff actor for the gate decision is no longer valid.");
  }
  return null;
}

function reviewerModelMatches(
  decision: GateDecisionRow,
  model: { id: number; provider: string; modelId: string; keySlot: string | null } | null,
): boolean {
  if (!model || !decision.reviewerModelJson) return false;
  const stored = decision.reviewerModelJson as Record<string, unknown>;
  if (stored.id !== model.id || stored.provider !== model.provider || stored.modelId !== model.modelId) return false;
  if (stored.keySlot !== null && typeof stored.keySlot !== "string") return false;
  // Null and explicit primary-slot aliases are one configured family. Compare
  // the canonical family so a metadata alias does not invalidate a decision,
  // while a real provider/slot change still fails closed.
  const storedSlot = stored.keySlot;
  const storedFamily = canonicalModelSlot({ provider: String(stored.provider), keySlot: storedSlot });
  const currentFamily = canonicalModelSlot(model);
  return storedFamily !== null && storedFamily === currentFamily;
}

/**
 * Guard a completed-phase write. Callers must invoke this inside a
 * `behavior: "immediate"` transaction and perform their writes in that same
 * transaction only when the result is ok.
 */
export async function guardPhaseCompletion(db: GuardDb, input: GuardInput): Promise<GuardResult> {
  if (!phaseGatesEnabled()) return refusal("disabled", "Phase gates are disabled.");
  if (!isGatePhase(input.phase)) return refusal("phase", "That phase is not gated.");
  if (input.status !== "completed") return refusal("not-completed", "The gate guard only applies to completion.");
  const now = input.now ?? new Date();
  const nowMs = now.getTime();

  const [project] = await db
    .select({ id: projects.id, archivedAt: projects.archivedAt })
    .from(projects)
    .where(eq(projects.id, input.projectId))
    .limit(1);
  if (!project) return refusal("project", "That project no longer exists.");
  if (project.archivedAt) return refusal("project-archived", "Restore the project before updating its status.");

  const phaseRows = await db.select().from(projectPhases).where(eq(projectPhases.projectId, input.projectId));
  const current = phaseRows.find((row) => row.phase === input.phase);
  if (current?.status === "completed") {
    return refusal("already-completed", "That phase is already complete.");
  }

  const snapshot = await collectGateEvidence(input.projectId, input.phase, { db, now });
  const evaluation = evaluateGate(snapshot);
  const decisions = await readDecisionRows(db, input.projectId, input.phase);
  const decision = usableApproval(decisions, {
    projectId: input.projectId,
    phase: input.phase,
    evidenceDigest: evaluation.evidenceDigest,
    nowMs,
  });
  if (!decision) return refusal("decision-required", "A current approved staff gate decision is required.");
  if (decision.criteriaMethod !== evaluation.method) {
    return refusal("decision-method", "The gate decision was recorded under a different criteria method.");
  }

  if (input.authority.kind === "staff-session") {
    const authorityFailure = await verifyStaffAuthority(db, input.authority, decision, nowMs);
    if (authorityFailure) return authorityFailure;
  } else {
    const authorityFailure = await verifyToolAuthority(db, input.authority, input, nowMs);
    if (authorityFailure) return authorityFailure;
    const actorFailure = await verifyDecisionActorStillValid(db, decision);
    if (actorFailure) return actorFailure;
  }

  // Independent review is mandatory for an approved phase decision. The
  // reviewer is re-resolved from current DB state inside this transaction.
  if (decision.reviewerAgentId === null) {
    return refusal("reviewer-required", "An independent reviewer is required for gate approval.");
  }
  const separation = await resolveReviewerSeparation(
    { projectId: input.projectId, phase: input.phase, reviewerAgentId: decision.reviewerAgentId },
    { db, now },
  );
  if (!separation.ok) return refusal(`reviewer-${separation.reason}`, "Reviewer separation could not be proven.");
  if (separation.reviewer.agentId !== decision.reviewerAgentId) {
    return refusal("reviewer-mismatch", "The recorded reviewer does not match the resolved reviewer.");
  }
  if (!reviewerModelMatches(decision, separation.reviewer.model)) {
    return refusal("reviewer-model-changed", "The reviewer model-slot provenance changed after the decision.");
  }

  const riskRows = await readRiskRows(db, input.projectId, input.phase);
  const acceptancesAllowed = riskAcceptanceEnabled();
  const riskAcceptanceIds: number[] = [];
  for (const finding of evaluation.blocking) {
    const acceptance = acceptancesAllowed
      ? acceptanceForFinding(riskRows, {
          projectId: input.projectId,
          phase: input.phase,
          evidenceDigest: evaluation.evidenceDigest,
          finding,
          nowMs,
        })
      : null;
    if (!acceptance) {
      return refusal(
        "evidence-blocked",
        `Gate evidence is not eligible: ${finding.criterionId} (${finding.verdict ?? "blocking"}).`,
      );
    }
    riskAcceptanceIds.push(acceptance.id);
  }

  const nextKey = nextPhaseKey(input.phase);
  const nextPhase = nextKey ? phaseRows.find((row) => row.phase === nextKey) : undefined;
  if (nextPhase && nextPhase.status !== "pending") {
    return refusal("next-phase-active", "The next phase must be pending before it can start.");
  }
  const otherActive = phaseRows.some((row) => row.phase !== input.phase && row.status === "in_progress");
  if (otherActive) return refusal("phase-active", "Another phase is already in progress.");

  return { ok: true, evaluation, decision, riskAcceptanceIds, now };
}

/** Build the bounded evaluation envelope stored with the human decision. */
export function gateDecisionEnvelope(
  evaluation: GateEvaluation,
  separation?: { authorIds: number[]; implementerIds: number[]; reviewerAgentId: number | null; reviewerName: string | null; slotCompared: boolean },
): Record<string, unknown> {
  return decisionEvaluationJson(evaluation, separation);
}

/** Test-only helper: canonical approved tool arguments. */
export function canonicalPhaseToolArguments(projectId: number, phase: SdlcPhaseKey, status: PhaseStatus): string {
  return canonicalJson({ projectId, phase, status });
}
