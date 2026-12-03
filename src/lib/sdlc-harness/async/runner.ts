import "server-only";
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { agentAsyncTasks as tasks } from "@/db/schema";
import { emitAsyncAuditEvent } from "./audit";
import { asyncTasksEnabled } from "./flags";
import {
  ASYNC_TERMINAL_STATUSES,
  readAsyncNow,
  runInAsyncTx,
  settleCancellations,
  sweepDeadlines,
  transitionAsyncTask,
  type AsyncTaskRow,
  type AsyncTx,
} from "./tasks";

/** Bounded reconciliation pass limits (ADR-0005 Decision 2 & CR-3C plan §5 WP-C2.2). */
export const RUNNER_MAX_BATCH = 32;
export const RUNNER_MAX_CONCURRENCY = 2;
export const RUNNER_WALL_BUDGET_MS = 30_000;

export interface ReconcileOptions {
  /** Injectable deterministic clock (epoch ms) for tests/offline QA; defaults to SQLite DB clock. */
  nowMs?: number;
  /** Explicit retry-safety classifier; defaults to fail-closed `() => false` (D-C2.2). */
  isRetrySafe?: (row: AsyncTaskRow) => boolean;
  /** Wall-clock budget for this pass, clamped to `<= RUNNER_WALL_BUDGET_MS`. */
  budgetMs?: number;
  /** Max rows to inspect per pass, clamped to `<= RUNNER_MAX_BATCH`. */
  limit?: number;
}

export type ParentResumptionHandler = (
  tx: AsyncTx,
  row: AsyncTaskRow,
) => Promise<{ applied: boolean }>;

const ROLLBACK_RESUMPTION = Symbol("rollback_resumption");

function clampLimit(limit?: number): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return RUNNER_MAX_BATCH;
  return Math.min(RUNNER_MAX_BATCH, Math.max(1, Math.trunc(limit)));
}

function clampBudgetMs(budgetMs?: number): number {
  if (typeof budgetMs !== "number" || !Number.isFinite(budgetMs)) return RUNNER_WALL_BUDGET_MS;
  return Math.min(RUNNER_WALL_BUDGET_MS, Math.max(1, Math.trunc(budgetMs)));
}

function validClock(nowMs?: number): nowMs is number {
  return typeof nowMs === "number" && Number.isSafeInteger(nowMs) && nowMs > 0;
}

/**
 * Reconciles expired running claims within a single bounded pass.
 *
 * Only tasks explicitly classified retry-safe by `isRetrySafe` with remaining attempts
 * (`attempt < maxAttempts`) are reclaimed (`running -> queued`); unknown/default or
 * exhausted tasks escalate to `dead_letter`.
 */
export async function reconcileExpiredClaimsWithPolicy(
  opts?: ReconcileOptions,
): Promise<{ reclaimed: number; deadLettered: number }> {
  if (!asyncTasksEnabled()) return { reclaimed: 0, deadLettered: 0 };
  const limit = clampLimit(opts?.limit);
  const wallDeadline = Date.now() + clampBudgetMs(opts?.budgetMs);
  const isRetrySafe = typeof opts?.isRetrySafe === "function" ? opts.isRetrySafe : () => false;

  return runInAsyncTx(async (tx) => {
    const at = validClock(opts?.nowMs) ? opts.nowMs : await readAsyncNow(tx);
    const rows = await tx
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.kind, "task"),
          eq(tasks.status, "running"),
          lte(tasks.claimExpiresAt, at),
          gt(tasks.deadlineAt, at),
        ),
      )
      .limit(limit);

    let reclaimed = 0;
    let deadLettered = 0;

    for (const row of rows) {
      if (Date.now() > wallDeadline) break;
      const safe = Boolean(isRetrySafe(row));
      if (safe && row.attempt < row.maxAttempts) {
        const won = await transitionAsyncTask(
          tx,
          row,
          { status: "queued", claimToken: null, claimExpiresAt: null, errorCode: null },
          "reclaimed",
          at,
        );
        if (won) {
          reclaimed++;
          emitAsyncAuditEvent("sdlc.async.reclaimed", { taskId: row.id, attempt: row.attempt, maxAttempts: row.maxAttempts });
        }
      } else {
        const errorCode = safe ? "exhausted" : "unsafe_retry";
        const won = await transitionAsyncTask(
          tx,
          row,
          { status: "dead_letter", claimToken: null, claimExpiresAt: null, errorCode, resumeStatus: "pending" },
          "dead_letter_escalation",
          at,
        );
        if (won) {
          deadLettered++;
          emitAsyncAuditEvent("sdlc.async.dead_letter_escalation", { taskId: row.id, attempt: row.attempt, errorCode });
        }
      }
    }

    return { reclaimed, deadLettered };
  });
}

/**
 * Delivers pending terminal parent resumptions transactionally and at most once per task.
 *
 * Each candidate task runs inside one `BEGIN IMMEDIATE` transaction that performs the CAS
 * `resumeStatus: "pending" -> "resumed"`, appends `sdlc.async.parent_resumed`, and invokes
 * the caller's idempotent local receipt `handler(tx, row)`. If the handler throws or returns
 * `{ applied: false }`, the entire transaction rolls back and `resumeStatus` remains `"pending"`.
 */
export async function consumePendingResumptions(
  handler: ParentResumptionHandler,
  opts?: { nowMs?: number; limit?: number; budgetMs?: number },
): Promise<{ resumed: number; failed: number }> {
  if (!asyncTasksEnabled() || typeof handler !== "function") return { resumed: 0, failed: 0 };
  const limit = clampLimit(opts?.limit);
  const wallDeadline = Date.now() + clampBudgetMs(opts?.budgetMs);

  const candidates = await runInAsyncTx(async (tx) =>
    tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.kind, "task"),
          inArray(tasks.status, [...ASYNC_TERMINAL_STATUSES]),
          eq(tasks.resumeStatus, "pending"),
        ),
      )
      .limit(limit),
  );

  let resumed = 0;
  let failed = 0;

  for (const candidate of candidates) {
    if (Date.now() > wallDeadline) break;
    try {
      const outcome = await runInAsyncTx(async (tx) => {
        const [row] = await tx.select().from(tasks).where(eq(tasks.id, candidate.id)).limit(1);
        if (!row || row.kind !== "task" || row.resumeStatus !== "pending") return "skipped" as const;
        if (!(ASYNC_TERMINAL_STATUSES as readonly string[]).includes(row.status)) return "skipped" as const;

        const at = validClock(opts?.nowMs) ? opts.nowMs : await readAsyncNow(tx);
        const won = await transitionAsyncTask(tx, row, { resumeStatus: "resumed" }, "parent_resumed", at);
        if (!won) return "skipped" as const;

        const handled = await handler(tx, row);
        if (!handled || handled.applied !== true) {
          throw ROLLBACK_RESUMPTION;
        }
        return "resumed" as const;
      });
      if (outcome === "resumed") {
        resumed++;
        emitAsyncAuditEvent("sdlc.async.parent_resumed", { taskId: candidate.id });
      }
    } catch {
      failed++;
      emitAsyncAuditEvent("sdlc.async.resumption_failed", { taskId: candidate.id, errorCode: "resumption_failed" });
    }
  }

  return { resumed, failed };
}

/**
 * Bounded reconciliation orchestration pass.
 *
 * Always awaits every step (no detached promises, no timers, no subprocesses).
 * Deadline sweeping stays callable when flags are off for operator drain;
 * claim reclaim, cancellation settlement, and parent resumption require both flags on.
 */
export async function runBoundedReconcile(
  opts?: ReconcileOptions & { onResume?: ParentResumptionHandler },
): Promise<{
  timedOut: number;
  reclaimed: number;
  deadLettered: number;
  cancelled: number;
  resumed: number;
}> {
  const clockOpt = validClock(opts?.nowMs) ? { nowMs: opts.nowMs } : undefined;
  const timedOut = await sweepDeadlines(clockOpt);
  if (!asyncTasksEnabled()) {
    return { timedOut, reclaimed: 0, deadLettered: 0, cancelled: 0, resumed: 0 };
  }

  const wallDeadline = Date.now() + clampBudgetMs(opts?.budgetMs);
  const remaining = () => Math.max(1, wallDeadline - Date.now());

  const { reclaimed, deadLettered } = await reconcileExpiredClaimsWithPolicy({
    ...opts,
    budgetMs: remaining(),
  });
  const cancelled = Date.now() <= wallDeadline ? await settleCancellations(clockOpt) : 0;
  let resumed = 0;
  if (typeof opts?.onResume === "function" && Date.now() <= wallDeadline) {
    const result = await consumePendingResumptions(opts.onResume, {
      nowMs: opts.nowMs,
      limit: opts.limit,
      budgetMs: remaining(),
    });
    resumed = result.resumed;
  }

  return { timedOut, reclaimed, deadLettered, cancelled, resumed };
}
