import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { agentAsyncTasks as tasks, agentAsyncTaskEvents as events, agents, projectMembers, projects } from "@/db/schema";
import type { db as database } from "@/db";
import { isRank, rankLevel } from "@/lib/hierarchy";
import { sanitizeAsyncDetail, type AsyncErrorCode } from "./audit";
import { asyncTasksEnabled } from "./flags";

export type AsyncTx = Parameters<Parameters<typeof database.transaction>[0]>[0];
export type AsyncTaskRow = typeof tasks.$inferSelect;
type Tx = AsyncTx;
type Row = AsyncTaskRow;

export const ASYNC_DEADLINE_DEFAULT_MS = 15 * 60_000;
export const ASYNC_DEADLINE_MIN_MS = 60_000;
export const ASYNC_DEADLINE_MAX_MS = 60 * 60_000;
export const ASYNC_MAX_ATTEMPTS_DEFAULT = 3;

export interface AsyncAdmissionInput {
  parentKey: string;
  launchKey: string;
  idempotencyKey: string;
  bodyHash: string;
  projectId: number;
  parentAgentId: number;
  childAgentId: number;
  deadlineMs?: number;
  maxAttempts?: number;
  externalTaskId?: string | null;
}

export type AsyncAdmissionResult =
  | { ok: true; taskId: string; deduplicated: boolean }
  | { ok: false; code: AsyncErrorCode };

const CONTROL_ID = "__sdlc_async_pause_control__";
export const ASYNC_TERMINAL_STATUSES = ["succeeded", "failed", "cancelled", "timed_out", "dead_letter"] as const;
const TERMINAL: readonly string[] = ASYNC_TERMINAL_STATUSES;
const BATCH_SIZE = 32;
const LEASE_MS = 30_000;
const BUSY_RETRIES = 10;

// Database clock, not an individual runner's wall clock, governs leases and deadlines.
async function now(tx: Tx): Promise<number> {
  const row = await tx.get<{ value: number }>(sql`select cast((julianday('now') - 2440587.5) * 86400000 as integer) as value`);
  if (!row || !Number.isSafeInteger(row.value)) throw new Error("async database clock unavailable");
  return row.value;
}

/** Change a task using its version as a CAS; event and row commit or roll back together. */
async function transition(tx: Tx, row: Row, patch: Partial<typeof tasks.$inferInsert>, event: string, at: number, detail = ""): Promise<boolean> {
  const changed = await tx.update(tasks).set({ ...patch, version: row.version + 1, updatedAt: at })
    .where(and(eq(tasks.id, row.id), eq(tasks.version, row.version), eq(tasks.status, row.status)))
    .returning({ id: tasks.id });
  if (!changed.length) return false;
  await tx.insert(events).values({ taskId: row.id, sequence: row.version + 1, event: `sdlc.async.${event}`, detail: sanitizeAsyncDetail(detail), createdAt: at });
  return true;
}

export async function readAsyncNow(tx: Tx): Promise<number> { return now(tx); }
export async function transitionAsyncTask(tx: Tx, row: Row, patch: Partial<typeof tasks.$inferInsert>, event: string, at: number, detail = ""): Promise<boolean> {
  return transition(tx, row, patch, event, at, detail);
}
export async function runInAsyncTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> { return withTx(fn); }

async function getTask(tx: Tx, id: string): Promise<Row | undefined> {
  const [row] = await tx.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  return row;
}
function validId(id: string): boolean {
  return typeof id === "string" && id.length > 0 && id.length <= 160 && id !== CONTROL_ID && !/[\x00-\x1f]/.test(id);
}
async function withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const { db } = await import("@/db");
  return db.transaction(fn, { behavior: "immediate" });
}

/** A control row must exist and say resumed: missing or corrupt control fails closed. */
async function isResumed(tx: Tx): Promise<boolean> {
  const control = await getTask(tx, CONTROL_ID);
  return control?.kind === "control" && control.status === "resumed";
}

// Revalidate both stored identities within the admission or claim transaction. An unset or forged
// binding is refused; the inactive seam has no public API that accepts parent bindings.
async function validBindings(tx: Tx, row: Pick<Row, "projectId" | "parentAgentId" | "childAgentId">): Promise<boolean> {
  if (!row.projectId || !row.parentAgentId || !row.childAgentId || row.parentAgentId === row.childAgentId) return false;
  const members = await tx.select({ id: agents.id, rank: agents.rank }).from(agents)
    .innerJoin(projectMembers, eq(projectMembers.agentId, agents.id))
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(and(eq(projects.id, row.projectId), isNull(projects.archivedAt), eq(agents.isRetired, false), inArray(agents.id, [row.parentAgentId, row.childAgentId])));
  const parent = members.find((member) => member.id === row.parentAgentId);
  const child = members.find((member) => member.id === row.childAgentId);
  return !!parent && !!child && isRank(parent.rank) && isRank(child.rank) && rankLevel(parent.rank) <= rankLevel(child.rank);
}

function isRetryableSqliteError(error: unknown): boolean {
  const code = typeof error === "object" && error !== null ? (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code : undefined;
  if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED" || code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT") return true;
  const msg = error instanceof Error ? error.message : String(error);
  return /SQLITE_BUSY|database is locked|UNIQUE constraint failed/i.test(msg);
}

function positiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Internal server-only admission seam (no HTTP route, no model tool, never runs a task).
 * Resolves authorization and idempotency server-side inside BEGIN IMMEDIATE. */
export async function admitTask(input: AsyncAdmissionInput, opts?: { nowMs?: number }): Promise<AsyncAdmissionResult> {
  if (!asyncTasksEnabled()) return { ok: false, code: "disabled" };
  if (
    !input
    || !validId(input.parentKey)
    || !validId(input.launchKey)
    || !validId(input.idempotencyKey)
    || !validId(input.bodyHash)
    || input.bodyHash.length > 128
    || !positiveInt(input.projectId)
    || !positiveInt(input.parentAgentId)
    || !positiveInt(input.childAgentId)
    || (input.externalTaskId !== undefined && input.externalTaskId !== null && !validId(input.externalTaskId))
    || (input.deadlineMs !== undefined && !Number.isFinite(input.deadlineMs))
    || (input.maxAttempts !== undefined && !Number.isFinite(input.maxAttempts))
    || (opts?.nowMs !== undefined && !positiveInt(opts.nowMs))
  ) {
    return { ok: false, code: "validation" };
  }

  const deadlineMs = input.deadlineMs === undefined
    ? ASYNC_DEADLINE_DEFAULT_MS
    : Math.min(ASYNC_DEADLINE_MAX_MS, Math.max(ASYNC_DEADLINE_MIN_MS, Math.trunc(input.deadlineMs)));
  const maxAttempts = input.maxAttempts === undefined
    ? ASYNC_MAX_ATTEMPTS_DEFAULT
    : Math.min(ASYNC_MAX_ATTEMPTS_DEFAULT, Math.max(1, Math.trunc(input.maxAttempts)));
  const externalTaskId = input.externalTaskId ?? null;

  for (let attempt = 0; attempt <= BUSY_RETRIES; attempt++) {
    try {
      return await withTx(async (tx): Promise<AsyncAdmissionResult> => {
        if (!await isResumed(tx)) return { ok: false, code: "paused" };
        if (!await validBindings(tx, input)) return { ok: false, code: "not_authorized" };

        const keyClauses = [
          and(eq(tasks.parentKey, input.parentKey), eq(tasks.launchKey, input.launchKey)),
          and(eq(tasks.parentKey, input.parentKey), eq(tasks.idempotencyKey, input.idempotencyKey)),
        ];
        if (externalTaskId !== null) keyClauses.push(eq(tasks.externalTaskId, externalTaskId));
        const matches = await tx.select().from(tasks).where(or(...keyClauses));
        if (matches.length > 1) return { ok: false, code: "conflict" };
        if (matches.length === 1) {
          const existing = matches[0];
          const same = existing.kind === "task"
            && existing.bodyHash === input.bodyHash
            && existing.projectId === input.projectId
            && existing.parentAgentId === input.parentAgentId
            && existing.childAgentId === input.childAgentId;
          return same ? { ok: true, taskId: existing.id, deduplicated: true } : { ok: false, code: "conflict" };
        }

        const at = opts?.nowMs ?? await now(tx);
        const taskId = randomUUID();
        await tx.insert(tasks).values({
          id: taskId,
          kind: "task",
          parentKey: input.parentKey,
          launchKey: input.launchKey,
          idempotencyKey: input.idempotencyKey,
          bodyHash: input.bodyHash,
          projectId: input.projectId,
          parentAgentId: input.parentAgentId,
          childAgentId: input.childAgentId,
          externalTaskId,
          status: "queued",
          version: 0,
          attempt: 0,
          maxAttempts,
          deadlineAt: at + deadlineMs,
          resumeStatus: "none",
          createdAt: at,
          updatedAt: at,
        });
        await tx.insert(events).values({
          taskId,
          sequence: 0,
          event: "sdlc.async.created",
          detail: "",
          createdAt: at,
        });
        return { ok: true, taskId, deduplicated: false };
      });
    } catch (error) {
      if (attempt < BUSY_RETRIES && isRetryableSqliteError(error)) {
        await new Promise((resolve) => setTimeout(resolve, 5 + attempt * 5));
        continue;
      }
      throw error;
    }
  }
  return { ok: false, code: "conflict" };
}

/** Trusted server-only seam: no endpoint invokes it in this CR. Never runs a task. */
export async function claimTask(id: string): Promise<{ ok: true; token: string; attempt: number } | { ok: false; code: string }> {
  if (!asyncTasksEnabled()) return { ok: false, code: "disabled" };
  if (!validId(id)) return { ok: false, code: "validation" };
  return withTx(async (tx) => {
    if (!await isResumed(tx)) return { ok: false, code: "paused" };
    const row = await getTask(tx, id);
    if (!row || row.kind !== "task" || row.status !== "queued") return { ok: false, code: "not_claimable" };
    if (!await validBindings(tx, row)) return { ok: false, code: "not_authorized" };
    const at = await now(tx);
    if (row.deadlineAt <= at) return { ok: false, code: "deadline" };
    if (row.attempt >= row.maxAttempts) return { ok: false, code: "exhausted" };
    const token = randomUUID();
    const won = await transition(tx, row, { status: "running", attempt: row.attempt + 1, claimToken: token, claimExpiresAt: Math.min(row.deadlineAt, at + LEASE_MS) }, "claimed", at);
    return won ? { ok: true, token, attempt: row.attempt + 1 } : { ok: false, code: "conflict" };
  });
}

/** Cancel never asserts that an unabortable external effect has stopped. */
export async function cancelTask(id: string): Promise<{ ok: boolean; code: string }> {
  if (!asyncTasksEnabled()) return { ok: false, code: "disabled" };
  if (!validId(id)) return { ok: false, code: "validation" };
  return withTx(async (tx) => {
    const row = await getTask(tx, id);
    if (!row || row.kind !== "task") return { ok: false, code: "not_found" };
    if (TERMINAL.includes(row.status) || row.status === "cancel_requested") return { ok: true, code: "noop" };
    if (!["queued", "running", "paused"].includes(row.status)) return { ok: false, code: "conflict" };
    const at = await now(tx);
    const status = row.status === "running" ? "cancel_requested" : "cancelled";
    return { ok: await transition(tx, row, { status, claimToken: null, claimExpiresAt: null, ...(status === "cancelled" ? { resumeStatus: "pending" } : {}) }, status, at), code: status };
  });
}

/** Completion is accepted only for the current, live, unfenced claim. Results are
 * deliberately not accepted here: no production executor or parent adapter exists. */
export async function completeTask(id: string, token: string, attempt: number, outcome: "succeeded" | "failed"): Promise<{ ok: boolean; code: string }> {
  if (!asyncTasksEnabled()) return { ok: false, code: "disabled" };
  if (!validId(id) || typeof token !== "string" || token.length > 64 || !Number.isSafeInteger(attempt) || attempt < 1 || !["succeeded", "failed"].includes(outcome)) return { ok: false, code: "validation" };
  return withTx(async (tx) => {
    const row = await getTask(tx, id);
    if (!row || row.kind !== "task") return { ok: false, code: "not_found" };
    const at = await now(tx);
    if (!await isResumed(tx) || row.status !== "running" || row.attempt !== attempt || row.claimToken !== token || row.deadlineAt <= at || row.claimExpiresAt === null || row.claimExpiresAt <= at) {
      await transition(tx, row, {}, "completion_rejected", at);
      return { ok: false, code: "stale" };
    }
    const success = await transition(tx, row, { status: outcome, claimToken: null, claimExpiresAt: null, resumeStatus: "pending", ...(outcome === "failed" ? { errorCode: "executor_failure" } : {}) }, outcome, at);
    return { ok: success, code: success ? outcome : "conflict" };
  });
}

/** Finish cancellation as a ledger checkpoint; it does not certify external abort. */
export async function settleCancellations(opts?: { nowMs?: number }): Promise<number> {
  if (!asyncTasksEnabled()) return 0;
  return withTx(async (tx) => {
    const at = positiveInt(opts?.nowMs) ? opts.nowMs : await now(tx);
    const rows = await tx.select().from(tasks).where(and(eq(tasks.kind, "task"), eq(tasks.status, "cancel_requested"), gt(tasks.deadlineAt, at))).limit(BATCH_SIZE);
    let count = 0;
    for (const row of rows) {
      if (await transition(tx, row, { status: "cancelled", resumeStatus: "pending" }, "cancelled_cleanup_intent", at)) count++;
    }
    return count;
  });
}

/** A bounded maintenance pass; no work executor and no detached promises. */
export async function reconcileBatch(): Promise<{ timedOut: number; expired: number; cancelled: number }> {
  const timedOut = await sweepDeadlines();
  if (!asyncTasksEnabled()) return { timedOut, expired: 0, cancelled: 0 };
  const expired = await reconcileExpiredClaims();
  const cancelled = await settleCancellations();
  return { timedOut, expired, cancelled };
}

/** Bounded deadline-only maintenance: trusted operators must authorize invocation externally.
 * Unlike claims, it remains available with flags off for draining existing rows. */
export async function sweepDeadlines(opts?: { nowMs?: number }): Promise<number> {
  return withTx(async (tx) => {
    const at = positiveInt(opts?.nowMs) ? opts.nowMs : await now(tx);
    const rows = await tx.select().from(tasks).where(and(eq(tasks.kind, "task"), inArray(tasks.status, ["queued", "running", "paused", "cancel_requested"]), lte(tasks.deadlineAt, at))).limit(BATCH_SIZE);
    let count = 0;
    for (const row of rows) {
      // Cleanup is an intent, not proof that an external process stopped.
      if (await transition(tx, row, { status: "timed_out", claimToken: null, claimExpiresAt: null, errorCode: "deadline", resumeStatus: "pending" }, "timed_out_cleanup_intent", at)) count++;
    }
    return count;
  });
}

/** Expired claims are not replayed: without an idempotent executor outcome is unknown. */
export async function reconcileExpiredClaims(): Promise<number> {
  if (!asyncTasksEnabled()) return 0;
  return withTx(async (tx) => {
    const at = await now(tx);
    const rows = await tx.select().from(tasks).where(and(eq(tasks.kind, "task"), eq(tasks.status, "running"), lte(tasks.claimExpiresAt, at), gt(tasks.deadlineAt, at))).limit(BATCH_SIZE);
    let count = 0;
    for (const row of rows) {
      if (await transition(tx, row, { status: "dead_letter", claimToken: null, claimExpiresAt: null, errorCode: "unsafe_retry", resumeStatus: "pending" }, "dead_letter_escalation", at)) count++;
    }
    return count;
  });
}

/** Global refusal is durable even for an empty task set; missing control is paused. */
async function setControl(status: "paused" | "resumed"): Promise<boolean> {
  if (!asyncTasksEnabled()) return false;
  return withTx(async (tx) => {
    const at = await now(tx);
    const control = await getTask(tx, CONTROL_ID);
    if (!control) {
      await tx.insert(tasks).values({ id: CONTROL_ID, kind: "control", parentKey: CONTROL_ID, launchKey: CONTROL_ID, idempotencyKey: CONTROL_ID, bodyHash: "control", status, deadlineAt: 0, createdAt: at, updatedAt: at });
      await tx.insert(events).values({ taskId: CONTROL_ID, sequence: 0, event: `sdlc.async.${status}`, createdAt: at });
    } else {
      if (control.kind !== "control") return false;
      if (control.status !== status && !await transition(tx, control, { status }, status, at)) return false;
    }
    // Every call processes at most one batch; the sentinel refuses claims even while
    // an operator repeats the call to fence all outstanding work.
    const from = status === "paused" ? ["queued", "running"] : ["paused"];
    const rows = await tx.select().from(tasks).where(and(eq(tasks.kind, "task"), inArray(tasks.status, from), gt(tasks.deadlineAt, at))).limit(BATCH_SIZE);
    for (const row of rows) {
      // A running claim may have produced an external effect. It must not be retried.
      const target = status === "paused" ? "paused" : row.attempt > 0 ? "dead_letter" : "queued";
      await transition(tx, row, { status: target, claimToken: null, claimExpiresAt: null, ...(target === "dead_letter" ? { errorCode: "unsafe_retry", resumeStatus: "pending" } : {}) }, target === "dead_letter" ? "dead_letter_escalation" : target, at);
    }
    return true;
  });
}

export async function pauseBackgroundTasks(): Promise<boolean> { return setControl("paused"); }
export async function resumeBackgroundTasks(): Promise<boolean> { return setControl("resumed"); }
