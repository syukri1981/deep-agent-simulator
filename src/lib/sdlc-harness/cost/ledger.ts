import "server-only";
import { and, asc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { agentAsyncTasks, agentCostPostings, aiCalls, modelPricing } from "@/db/schema";
import type { db as defaultDb } from "@/db";
import { costBudgetsEnabled, modelCostEnabled } from "./flags";
import { enforceProjectBudget } from "./budget";
import { findApplicablePricing } from "./pricing";
import { estimateCost } from "./estimate";
import { emitCostAuditEvent } from "./audit";

/**
 * Idempotent append-only agent cost ledger (plan §6 WP-E3, D4/D-E1, issue #23).
 *
 * The module only inserts and reads — no UPDATE or DELETE ever touches
 * `agent_cost_postings` (proved by a statement spy and a source scan). One `cost`
 * row per provider call when provider usage and unexpired staff pricing both exist;
 * `unknown` cost produces no row (D-E2: the gap is derivable from `ai_calls`).
 * Re-running the hook or the sweep is a no-op keyed by posting key / call id.
 */

type DbLike = Pick<typeof defaultDb, "select" | "insert">;

export type PostCostInput = {
  callId: string;
  provider: string;
  modelId: string;
  usageSource: string;
  inputTokens: number | null;
  outputTokens: number | null;
  correlation?: {
    delegationRunId?: string | null;
    agentTaskId?: string | null;
    runId?: string | null;
  } | null;
  /** Explicit clock for tests; defaults to the wall clock. */
  nowMs?: number;
};

export type PostCostResult =
  | { ok: false; code: "disabled" }
  | { ok: true; action: "posted"; postingKey: string; amountMinor: number; projectId: number | null }
  | { ok: true; action: "exists"; postingKey: string | null }
  | { ok: true; action: "unknown"; reason: string };

/** Deterministic unique key: call + method + the pricing row the estimate used (D-E1). */
export function costPostingKey(callId: string, method: string, pricingId: number): string {
  return `${callId}:${method}:p${pricingId}`;
}

async function resolveProjectId(db: DbLike, agentTaskId?: string | null): Promise<number | null> {
  if (!agentTaskId) return null;
  const rows = await db
    .select({ projectId: agentAsyncTasks.projectId })
    .from(agentAsyncTasks)
    .where(eq(agentAsyncTasks.id, agentTaskId))
    .limit(1);
  return rows[0]?.projectId ?? null;
}

async function existingCostRow(db: DbLike, callId: string): Promise<{ postingKey: string } | null> {
  const rows = await db
    .select({ postingKey: agentCostPostings.postingKey })
    .from(agentCostPostings)
    .where(and(eq(agentCostPostings.callId, callId), eq(agentCostPostings.entryKind, "cost")))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Estimate and post one provider call. The flag check runs before any database
 * access, so with `SDLC_MODEL_COST_ENABLED` off this function performs zero reads
 * (asserted by a query-count test) and the telemetry path is byte-identical.
 */
export async function postCostForCall(db: DbLike, input: PostCostInput): Promise<PostCostResult> {
  if (!modelCostEnabled()) return { ok: false, code: "disabled" };
  const nowMs = input.nowMs ?? Date.now();

  // One row per call: an existing cost row wins even if pricing changed since (D-E1).
  const existing = await existingCostRow(db, input.callId);
  if (existing) return { ok: true, action: "exists", postingKey: existing.postingKey };

  const lookup = await findApplicablePricing(db, input.provider, input.modelId, nowMs);
  const pricing = lookup.status === "active" ? lookup.pricing : null;
  const estimate = estimateCost({
    usageSource: input.usageSource,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    pricing,
    pricingStatus: lookup.status === "active" ? undefined : lookup.status,
  });

  if (estimate.kind === "unknown") {
    emitCostAuditEvent("sdlc.cost.estimate_unknown", {
      call_id: input.callId,
      reason: estimate.reason,
      method: estimate.method,
    });
    return { ok: true, action: "unknown", reason: estimate.reason };
  }

  const postingKey = costPostingKey(input.callId, estimate.method, estimate.pricingId);
  const projectId = await resolveProjectId(db, input.correlation?.agentTaskId);
  const inserted = await db
    .insert(agentCostPostings)
    .values({
      postingKey,
      entryKind: "cost",
      callId: input.callId,
      projectId,
      agentTaskId: input.correlation?.agentTaskId ?? null,
      runId: input.correlation?.runId ?? null,
      delegationRunId: input.correlation?.delegationRunId ?? null,
      provider: input.provider,
      modelId: input.modelId,
      pricingId: estimate.pricingId,
      amountMinor: estimate.amountMinor,
      currency: estimate.currency,
      method: estimate.method,
      confidence: estimate.confidence,
      createdAt: new Date(nowMs),
    })
    .onConflictDoNothing({ target: agentCostPostings.postingKey })
    .returning({ postingKey: agentCostPostings.postingKey });
  if (inserted.length === 0) {
    // Concurrent duplicate won the unique key — totals stay single-counted.
    return { ok: true, action: "exists", postingKey };
  }

  emitCostAuditEvent("sdlc.cost.posted", {
    call_id: input.callId,
    posting_key: postingKey,
    amount_minor: estimate.amountMinor,
    currency: estimate.currency,
    project_id: projectId,
  });
  // WP-E4: evaluate the project budget only after the posting landed, only when a
  // project is resolved, and only when the budgets gate is on (D-E6 subordinate).
  if (projectId !== null && costBudgetsEnabled()) {
    await enforceProjectBudget(db, projectId);
  }
  return { ok: true, action: "posted", postingKey, amountMinor: estimate.amountMinor, projectId };
}

export type ReconcileResult = {
  disabled: boolean;
  scanned: number;
  posted: number;
  unknown: number;
  exists: number;
};

/**
 * Restart-safe sweep (WP-E3): re-derives postings for provider-usage calls that have
 * an applicable pricing row but no cost posting yet — the crash-between-estimate-and-
 * posting case. Rows with missing usage or no active pricing are permanent gaps (D-E2)
 * and are never candidates, so they cannot starve the bounded batch.
 */
export async function reconcileCostPostings(
  db: DbLike,
  options: { limit?: number; nowMs?: number } = {},
): Promise<ReconcileResult> {
  if (!modelCostEnabled()) return { disabled: true, scanned: 0, posted: 0, unknown: 0, exists: 0 };
  const nowMs = options.nowMs ?? Date.now();
  const limit = options.limit ?? 32;
  const nowDate = new Date(nowMs);

  const candidates = await db
    .select({
      callId: aiCalls.callId,
      provider: aiCalls.provider,
      modelId: aiCalls.modelId,
      usageSource: aiCalls.usageSource,
      inputTokens: aiCalls.inputTokens,
      outputTokens: aiCalls.outputTokens,
      agentTaskId: aiCalls.agentTaskId,
      runId: aiCalls.runId,
      delegationRunId: aiCalls.delegationRunId,
    })
    .from(aiCalls)
    .innerJoin(
      modelPricing,
      and(
        eq(modelPricing.provider, aiCalls.provider),
        eq(modelPricing.modelId, aiCalls.modelId),
        lte(modelPricing.effectiveFrom, nowDate),
        or(isNull(modelPricing.effectiveTo), gt(modelPricing.effectiveTo, nowDate)),
      ),
    )
    .leftJoin(
      agentCostPostings,
      and(eq(agentCostPostings.callId, aiCalls.callId), eq(agentCostPostings.entryKind, "cost")),
    )
    .where(and(isNull(agentCostPostings.id), eq(aiCalls.usageSource, "provider")))
    .orderBy(asc(aiCalls.createdAt), asc(aiCalls.id))
    .limit(limit);

  const seen = new Set<string>();
  const result: ReconcileResult = { disabled: false, scanned: 0, posted: 0, unknown: 0, exists: 0 };
  for (const row of candidates) {
    if (seen.has(row.callId)) continue;
    seen.add(row.callId);
    result.scanned += 1;
    const outcome = await postCostForCall(db, { ...row, nowMs });
    if (!outcome.ok) continue;
    if (outcome.action === "posted") result.posted += 1;
    else if (outcome.action === "unknown") result.unknown += 1;
    else result.exists += 1;
  }
  return result;
}
