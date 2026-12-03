import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { agentCostPostings, projectBudgets } from "@/db/schema";
import type { db as defaultDb } from "@/db";
import { costBudgetsEnabled } from "./flags";
import { emitCostAuditEvent } from "./audit";
import { pauseBackgroundTasks, resumeBackgroundTasks } from "../async/tasks";

/**
 * Budgets and the cost circuit breaker (plan §6 WP-E4, D4/§8.5 row 5, D-E3/D-E4,
 * issue #23).
 *
 * The breaker drives **3C's existing pause control and nothing else**: it calls the
 * exported `pauseBackgroundTasks()` to open and `resumeBackgroundTasks()` after a
 * recorded human decision to close. There is no second pause path, no scoped pause,
 * and no edit to the async control module. Foreground human-initiated work never
 * routes through this module (proved by a negative test).
 *
 * Budget source is the existing staff-owned `project_budgets` row (scope = project;
 * an absent row or `budgetMinor = 0` means no limit — D-E3). Agent/run scopes have no
 * approved storage in CR-3E and therefore never limit anything.
 */

type DbLike = Pick<typeof defaultDb, "select">;

export type BudgetStatus =
  | { ok: false; code: "disabled" }
  | { ok: true; scope: "no_budget"; projectId: number; spentMinor: number }
  | { ok: true; scope: "within_budget"; projectId: number; spentMinor: number; budgetMinor: number }
  | { ok: true; scope: "breached"; projectId: number; spentMinor: number; budgetMinor: number };

/** Sum of `cost` postings for one project — promotion markers carry NULL amounts and are excluded. */
export async function projectSpendMinor(db: DbLike, projectId: number): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${agentCostPostings.amountMinor}), 0)` })
    .from(agentCostPostings)
    .where(and(eq(agentCostPostings.projectId, projectId), eq(agentCostPostings.entryKind, "cost")));
  return Number(row?.total ?? 0);
}

/**
 * Evaluate one project's budget. Breach is strictly `spent > budget` — at-budget is
 * still within. `disabled` is returned before any read when the flag pair is not on.
 */
export async function checkProjectBudget(db: DbLike, projectId: number): Promise<BudgetStatus> {
  if (!costBudgetsEnabled()) return { ok: false, code: "disabled" };
  const spentMinor = await projectSpendMinor(db, projectId);
  const rows = await db
    .select({ budgetMinor: projectBudgets.budgetMinor })
    .from(projectBudgets)
    .where(eq(projectBudgets.projectId, projectId))
    .limit(1);
  const budgetMinor = rows[0]?.budgetMinor ?? 0;
  if (budgetMinor <= 0) return { ok: true, scope: "no_budget", projectId, spentMinor };
  return spentMinor > budgetMinor
    ? { ok: true, scope: "breached", projectId, spentMinor, budgetMinor }
    : { ok: true, scope: "within_budget", projectId, spentMinor, budgetMinor };
}

export type EnforceResult =
  | { ok: false; code: "disabled" }
  | { ok: true; breached: boolean; pauseApplied: boolean };

/**
 * Called by the posting path after a successful append. On breach it records the
 * `sdlc.cost.breach` event and opens the breaker through the single 3C control.
 * Best-effort: a failure here never invalidates the posting that already landed.
 */
export async function enforceProjectBudget(db: DbLike, projectId: number): Promise<EnforceResult> {
  if (!costBudgetsEnabled()) return { ok: false, code: "disabled" };
  try {
    const status = await checkProjectBudget(db, projectId);
    if (!status.ok || status.scope !== "breached") return { ok: true, breached: false, pauseApplied: false };
    emitCostAuditEvent("sdlc.cost.breach", {
      project_id: status.projectId,
      spent_minor: status.spentMinor,
      budget_minor: status.budgetMinor,
    });
    // R10/D-E4: the only pause path — global via the existing control sentinel.
    const pauseApplied = await pauseBackgroundTasks();
    emitCostAuditEvent("sdlc.cost.breaker_open", {
      project_id: status.projectId,
      pause_applied: pauseApplied,
    });
    return { ok: true, breached: true, pauseApplied };
  } catch {
    emitCostAuditEvent("sdlc.cost.budget_check_failed", { project_id: projectId });
    return { ok: true, breached: false, pauseApplied: false };
  }
}

export type ResumeResult =
  | { ok: false; code: "reason_required" }
  | { ok: true; code: "recorded"; resumed: boolean };

/**
 * Resume only by a recorded human decision (§8.5 row 5). The decision event is
 * appended **before** the control flip, so every resume has a durable reason and
 * actor. Unlike the breaker-open path this seam is deliberately available even when
 * the cost flags are off — it is the recovery path after a flag-off rollback left
 * the control paused, and it reads no cost table.
 */
export async function recordBreakerResume(input: { actor: string; reason: string }): Promise<ResumeResult> {
  const reason = (input.reason ?? "").trim().slice(0, 500);
  if (!reason) return { ok: false, code: "reason_required" };
  emitCostAuditEvent("sdlc.cost.resume_decision", {
    actor: (input.actor ?? "unknown").slice(0, 120),
    reason,
  });
  const resumed = await resumeBackgroundTasks();
  emitCostAuditEvent("sdlc.cost.resume_applied", { resumed });
  return { ok: true, code: "recorded", resumed };
}
