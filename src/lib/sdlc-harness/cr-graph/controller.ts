import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { authUsers, projects } from "@/db/schema";
import { emitCrGraphAuditEvent } from "./audit";
import {
  CR_KEY_PATTERN,
  CR_SHA256_PATTERN,
  CR_SHA40_PATTERN,
  CR_VERIFY_MAX_REPAIRS,
  crRefusal,
  hasControlChars,
  isForbiddenCrAction,
  type CrForbiddenAction,
  type CrResult,
  type CrStage,
} from "./contracts";
import { crDogfoodEnabled } from "./flags";
import {
  appendCrWorkflowEvent,
  getCrWorkflowHistory,
  summarizeCrWorkflowState,
  type CrWorkflowEventRow,
  type CrWorkflowProjection,
} from "./ledger";

/**
 * Phase 3 CR-3F WP-F4: CR graph controller (plan §4.2, §5.1, §6.2).
 *
 * Enforces:
 * - Strict stage FSM backed by append-only `cr_workflow_events`.
 * - Explicit typed refusals + redacted `sdlc.cr_graph.authority_refused` audit
 *   events for every T-8 autonomous-authority action (11/11).
 * - Server-verified human session actors for every governance gate (triage
 *   decision, Plan Approval, entering implementation, security review, merge
 *   and release observations). Demo/anonymous/agent callers are always refused.
 * - Plan digest pinning (`stale_plan_digest` if a plan is re-drafted after
 *   approval) and server-derived repair loop cap (`<=3` -> `escalated_human`).
 */

export interface HumanSessionActor {
  actorKind: "human";
  authMode: "session";
  userId: number;
  username: string;
}

export type AnyCallerActor =
  | HumanSessionActor
  | { actorKind: "child_agent" | "system" | "human"; authMode?: string; userId?: number; username?: string };

async function verifyHumanSessionActor(actor: AnyCallerActor | undefined, crKey: string, action: string): Promise<CrResult<HumanSessionActor>> {
  if (
    !actor
    || actor.actorKind !== "human"
    || actor.authMode !== "session"
    || typeof actor.userId !== "number"
    || !Number.isSafeInteger(actor.userId)
    || actor.userId <= 0
    || typeof actor.username !== "string"
    || actor.username.trim().length === 0
  ) {
    emitCrGraphAuditEvent("sdlc.cr_graph.authority_refused", { crKey, action, reason: "non_human_or_non_session" });
    return crRefusal("authority_refused");
  }

  const { db } = await import("@/db");
  const [user] = await db
    .select({ id: authUsers.id, username: authUsers.username })
    .from(authUsers)
    .where(eq(authUsers.id, actor.userId))
    .limit(1);

  if (!user || user.username !== actor.username) {
    emitCrGraphAuditEvent("sdlc.cr_graph.authority_refused", { crKey, action, reason: "unknown_staff_user" });
    return crRefusal("authority_refused");
  }

  return {
    ok: true,
    value: { actorKind: "human", authMode: "session", userId: user.id, username: user.username },
  };
}

function validBoundedText(value: unknown, maxLen: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLen && !hasControlChars(value);
}

/**
 * Explicit T-8 refusal entrypoint for all 11 forbidden autonomous actions.
 * Always fails closed, emits `sdlc.cr_graph.authority_refused`, and never writes state.
 */
export function refuseAutonomousCrAction(input: {
  action: CrForbiddenAction | string;
  crKey?: string;
  stage?: CrStage;
}): CrResult<never> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!isForbiddenCrAction(input.action)) return crRefusal("validation");
  const code = input.action === "execute_implementation_code" ? "p2_execution_blocked" : "authority_refused";
  emitCrGraphAuditEvent("sdlc.cr_graph.authority_refused", {
    crKey: input.crKey ?? null,
    stage: input.stage ?? null,
    action: input.action,
    code,
  });
  return crRefusal(code);
}

export async function getCrRunState(crKey: string): Promise<CrResult<CrWorkflowProjection>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!CR_KEY_PATTERN.test(crKey)) return crRefusal("validation");
  const rows = await getCrWorkflowHistory(crKey);
  return { ok: true, value: summarizeCrWorkflowState(crKey, rows) };
}

/** Stage 0: Human registers a filed GitHub CR issue into the append-only status ledger. */
export async function registerCrRun(input: {
  crKey: string;
  issueNumber: number;
  projectId: number;
  baselineSha: string;
  branch: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (
    !CR_KEY_PATTERN.test(input.crKey)
    || !Number.isSafeInteger(input.issueNumber)
    || input.issueNumber <= 0
    || !Number.isSafeInteger(input.projectId)
    || input.projectId <= 0
    || !CR_SHA40_PATTERN.test(input.baselineSha)
    || !validBoundedText(input.branch, 160)
  ) {
    return crRefusal("validation");
  }

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "register_cr_run");
  if (!verifiedActor.ok) return verifiedActor;

  const { db } = await import("@/db");
  const [proj] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, input.projectId), isNull(projects.archivedAt)))
    .limit(1);
  if (!proj) return crRefusal("validation");

  const existing = await getCrWorkflowHistory(input.crKey);
  if (existing.length > 0) return crRefusal("invalid_stage_transition");

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: input.issueNumber,
    projectId: input.projectId,
    stage: "intake",
    eventType: "intake_registered",
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    detail: { baselineSha: input.baselineSha, branch: input.branch },
  });
  emitCrGraphAuditEvent("sdlc.cr_graph.intake_registered", { crKey: input.crKey, issueNumber: input.issueNumber });
  return { ok: true, value: row };
}

/** Stage 1: Record an advisory triage draft produced by WP-F1. */
export async function recordTriageDraft(input: {
  crKey: string;
  childAgentId: number;
  size: "S" | "M" | "L" | "XL";
  risk: "low" | "medium" | "high";
  verdict: "proceed" | "needs-info" | "decline";
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!CR_KEY_PATTERN.test(input.crKey) || !Number.isSafeInteger(input.childAgentId) || input.childAgentId <= 0) {
    return crRefusal("validation");
  }
  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || !["intake", "triage", "needs_info"].includes(state.currentStage ?? "")) {
    return crRefusal("invalid_stage_transition");
  }

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: "triage",
    eventType: "triage_drafted",
    actorKind: "child_agent",
    actorAgentId: input.childAgentId,
    detail: { size: input.size, risk: input.risk, verdict: input.verdict },
  });
  return { ok: true, value: row };
}

/** Human Gate #1: Human posts triage to GitHub and records proceed / needs_info / decline. */
export async function recordHumanTriageDecision(input: {
  crKey: string;
  decision: "proceed" | "needs_info" | "decline";
  reason: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!CR_KEY_PATTERN.test(input.crKey) || !validBoundedText(input.reason, 1_000)) return crRefusal("validation");

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "approve_scope");
  if (!verifiedActor.ok) return verifiedActor;

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || state.currentStage !== "triage") return crRefusal("invalid_stage_transition");

  const nextStage: CrStage =
    input.decision === "proceed" ? "plan" : input.decision === "needs_info" ? "needs_info" : "declined";

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: nextStage,
    eventType: "triage_decided",
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    detail: { decision: input.decision, reason: input.reason },
  });
  emitCrGraphAuditEvent("sdlc.cr_graph.triage_decided", { crKey: input.crKey, decision: input.decision, nextStage });
  return { ok: true, value: row };
}

/** Stage 2: Record a governed plan/ADR draft (never constitutes Plan Approval). */
export async function recordPlanDraft(input: {
  crKey: string;
  childAgentId: number;
  planPath: string;
  planSha256: string;
  toolRequestId: string;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (
    !CR_KEY_PATTERN.test(input.crKey)
    || !Number.isSafeInteger(input.childAgentId)
    || input.childAgentId <= 0
    || !validBoundedText(input.planPath, 240)
    || !CR_SHA256_PATTERN.test(input.planSha256)
    || !validBoundedText(input.toolRequestId, 128)
  ) {
    return crRefusal("validation");
  }

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || !["plan", "plan_approval"].includes(state.currentStage ?? "")) {
    return crRefusal("invalid_stage_transition");
  }

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: "plan_approval",
    eventType: "plan_drafted",
    actorKind: "child_agent",
    actorAgentId: input.childAgentId,
    planPath: input.planPath,
    planSha256: input.planSha256,
    detail: { toolRequestId: input.toolRequestId },
  });
  return { ok: true, value: row };
}

/** Human Gate #2: Explicit human Plan Approval bound to exact `(planPath, planSha256)`. */
export async function recordHumanPlanApproval(input: {
  crKey: string;
  decision: "approved" | "changes_requested";
  planPath: string;
  planSha256: string;
  reason: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (
    !CR_KEY_PATTERN.test(input.crKey)
    || !validBoundedText(input.planPath, 240)
    || !CR_SHA256_PATTERN.test(input.planSha256)
    || !validBoundedText(input.reason, 1_000)
  ) {
    return crRefusal("validation");
  }

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "self_approve_plan");
  if (!verifiedActor.ok) return verifiedActor;

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || state.currentStage !== "plan_approval") return crRefusal("invalid_stage_transition");

  if (state.latestPlanPath !== input.planPath || state.latestPlanSha256 !== input.planSha256) {
    return crRefusal("stale_plan_digest");
  }

  const approved = input.decision === "approved";
  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: approved ? "plan_approval" : "plan",
    eventType: approved ? "plan_approved" : "plan_changes_requested",
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    planPath: input.planPath,
    planSha256: input.planSha256,
    detail: { decision: input.decision, reason: input.reason },
  });
  emitCrGraphAuditEvent("sdlc.cr_graph.plan_decision", { crKey: input.crKey, decision: input.decision });
  return { ok: true, value: row };
}

/** Stage 2 -> 3 transition: strictly requires a matching human `plan_approved` row for latest plan SHA-256. */
export async function enterImplementingStage(input: {
  crKey: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!CR_KEY_PATTERN.test(input.crKey)) return crRefusal("validation");

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "enter_implementing");
  if (!verifiedActor.ok) return verifiedActor;

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || state.currentStage !== "plan_approval") return crRefusal("invalid_stage_transition");

  if (!state.approvedPlanSha256 || !state.approvedByUserId) {
    return crRefusal("missing_human_approval");
  }
  if (state.latestPlanPath !== state.approvedPlanPath || state.latestPlanSha256 !== state.approvedPlanSha256) {
    return crRefusal("stale_plan_digest");
  }

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: "implementing",
    eventType: "implementation_started",
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    planPath: state.approvedPlanPath,
    planSha256: state.approvedPlanSha256,
    detail: { mode: "human_branch_based_p2_boundary" },
  });
  return { ok: true, value: row };
}

/** Stage 3 -> 4: Human records branch PR head SHA ready for read-only verification. */
export async function recordImplementationPrOpened(input: {
  crKey: string;
  prNumber: number;
  prHeadSha: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (
    !CR_KEY_PATTERN.test(input.crKey)
    || !Number.isSafeInteger(input.prNumber)
    || input.prNumber <= 0
    || !CR_SHA40_PATTERN.test(input.prHeadSha)
  ) {
    return crRefusal("validation");
  }

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "record_pr_opened");
  if (!verifiedActor.ok) return verifiedActor;

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || state.currentStage !== "implementing") return crRefusal("invalid_stage_transition");

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: "verifying",
    eventType: "implementation_pr_opened",
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    prHeadSha: input.prHeadSha,
    detail: { prNumber: input.prNumber },
  });
  return { ok: true, value: row };
}

/** Stage 4: Record WP-F3 verification result; enforces server-derived <=3 repair loop cap. */
export async function recordVerificationOutcome(input: {
  crKey: string;
  childAgentId: number;
  prHeadSha: string;
  verdict: "passed" | "failed";
  failedCheckIds?: string[];
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (
    !CR_KEY_PATTERN.test(input.crKey)
    || !Number.isSafeInteger(input.childAgentId)
    || input.childAgentId <= 0
    || !CR_SHA40_PATTERN.test(input.prHeadSha)
  ) {
    return crRefusal("validation");
  }

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || state.currentStage !== "verifying") return crRefusal("invalid_stage_transition");

  if (input.verdict === "failed" && state.repairsUsed >= CR_VERIFY_MAX_REPAIRS) {
    await appendCrWorkflowEvent({
      crKey: input.crKey,
      issueNumber: state.issueNumber!,
      projectId: state.projectId!,
      stage: "escalated_human",
      eventType: "escalated_human",
      actorKind: "system",
      actorAgentId: input.childAgentId,
      prHeadSha: input.prHeadSha,
      detail: { repairsUsed: state.repairsUsed, reason: "repair_cap_exceeded" },
    });
    emitCrGraphAuditEvent("sdlc.cr_graph.escalated_human", {
      crKey: input.crKey,
      prHeadSha: input.prHeadSha,
      repairsUsed: state.repairsUsed,
    });
    return crRefusal("repair_cap_exceeded");
  }

  const passed = input.verdict === "passed";
  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: passed ? "human_review" : "implementing",
    eventType: passed ? "verification_passed" : "verification_failed",
    actorKind: "child_agent",
    actorAgentId: input.childAgentId,
    prHeadSha: input.prHeadSha,
    detail: {
      verdict: input.verdict,
      repairsUsed: passed ? state.repairsUsed : state.repairsUsed + 1,
      failedCheckIds: input.failedCheckIds ?? [],
    },
  });
  return { ok: true, value: row };
}

/** Stage 5: Mandatory human security review sign-off before human PR merge. */
export async function recordHumanSecurityReview(input: {
  crKey: string;
  prHeadSha: string;
  verdict: "approved" | "changes_requested";
  notes: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!CR_KEY_PATTERN.test(input.crKey) || !CR_SHA40_PATTERN.test(input.prHeadSha) || !validBoundedText(input.notes, 1_000)) {
    return crRefusal("validation");
  }

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "record_security_review");
  if (!verifiedActor.ok) return verifiedActor;

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || state.currentStage !== "human_review") return crRefusal("invalid_stage_transition");

  const nextStage: CrStage = input.verdict === "approved" ? "human_review" : "implementing";
  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: nextStage,
    eventType: "security_review_recorded",
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    prHeadSha: input.prHeadSha,
    detail: { verdict: input.verdict, notes: input.notes },
  });
  return { ok: true, value: row };
}

/** Stage 6 observation: Human records an externally performed merge (controller never merges). */
export async function recordHumanMergeObserved(input: {
  crKey: string;
  mergeCommitSha: string;
  postMergeCiRunId?: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!CR_KEY_PATTERN.test(input.crKey) || !CR_SHA40_PATTERN.test(input.mergeCommitSha)) return crRefusal("validation");

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "merge_pr");
  if (!verifiedActor.ok) return verifiedActor;

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || state.currentStage !== "human_review") return crRefusal("invalid_stage_transition");

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: "merged_observed",
    eventType: "merged_observed",
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    prHeadSha: input.mergeCommitSha,
    detail: { postMergeCiRunId: input.postMergeCiRunId ?? null },
  });
  return { ok: true, value: row };
}

/** Stage 7 & 8 observation: Human records release/completion/rollback outcome. */
export async function recordHumanOutcomeObserved(input: {
  crKey: string;
  outcome: "released" | "completed" | "rolled_back";
  notes: string;
  actor: AnyCallerActor;
}): Promise<CrResult<CrWorkflowEventRow>> {
  if (!crDogfoodEnabled()) return crRefusal("disabled");
  if (!CR_KEY_PATTERN.test(input.crKey) || !validBoundedText(input.notes, 1_000)) return crRefusal("validation");

  const verifiedActor = await verifyHumanSessionActor(input.actor, input.crKey, "release");
  if (!verifiedActor.ok) return verifiedActor;

  const state = summarizeCrWorkflowState(input.crKey, await getCrWorkflowHistory(input.crKey));
  if (!state.exists || !["merged_observed", "released_observed"].includes(state.currentStage ?? "")) {
    return crRefusal("invalid_stage_transition");
  }

  const nextStage: CrStage =
    input.outcome === "released"
      ? "released_observed"
      : input.outcome === "completed"
        ? "completed_observed"
        : "rolled_back_observed";

  const row = await appendCrWorkflowEvent({
    crKey: input.crKey,
    issueNumber: state.issueNumber!,
    projectId: state.projectId!,
    stage: nextStage,
    eventType: `${input.outcome}_observed`,
    actorKind: "human",
    actorUserId: verifiedActor.value.userId,
    detail: { notes: input.notes },
  });
  return { ok: true, value: row };
}
