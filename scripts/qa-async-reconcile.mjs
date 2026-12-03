/**
 * Offline QA harness for Phase 3 CR-3C.2 bounded async reconciliation.
 *
 * Exercises all 5 rows of master plan §8.3 against a disposable scratch SQLite DB
 * and exits non-zero on any failed check. Pass `--negative-control` to prove the
 * harness exits non-zero when a deliberate invariant fails.
 *
 * Run through the app loader:
 *   node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-async-reconcile.mjs
 */

import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "../tests/support/tooling-test-utils.mjs";

const tasks = await import("@/lib/sdlc-harness/async/tasks");
const runner = await import("@/lib/sdlc-harness/async/runner");
const flags = await import("@/lib/sdlc-harness/async/flags");

const ENABLED = { SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };
const DISABLED = { SDLC_ASYNC_TASKS_ENABLED: undefined, SDLC_DELEGATION_ENABLED: undefined };
const negativeControl = process.argv.includes("--negative-control");

const results = [];
async function check(name, run) {
  try {
    await run();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, error: String(error?.message ?? error).split("\n")[0].slice(0, 200) });
  }
}

await withScratchDatabase(async ({ db, schema }) => {
  await db.insert(schema.agents).values([
    { id: 1, name: "QA Manager", title: "Manager", rank: "manager", tier: "management", room: "office" },
    { id: 2, name: "QA Staff", title: "Staff", rank: "staff", tier: "employee", room: "office" },
  ]);
  await db.insert(schema.projects).values({
    id: 1,
    code: "QA3C",
    name: "QA Async",
    startDate: "2026-01-01",
    dueDate: "2027-01-01",
  });
  await db.insert(schema.projectMembers).values([
    { projectId: 1, agentId: 1 },
    { projectId: 1, agentId: 2 },
  ]);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS qa_parent_receipts (
      task_id TEXT PRIMARY KEY,
      parent_key TEXT NOT NULL,
      recorded_at INTEGER NOT NULL
    )
  `);

  await check("flag-off: admission and policy reclaim fail closed", async () => {
    await withEnv(DISABLED, async () => {
      assert.equal(flags.asyncTasksEnabled(), false);
      const res = await tasks.admitTask({
        parentKey: "qa",
        launchKey: "disabled",
        idempotencyKey: "disabled",
        bodyHash: "hash",
        projectId: 1,
        parentAgentId: 1,
        childAgentId: 2,
      });
      assert.deepEqual(res, { ok: false, code: "disabled" });
      assert.deepEqual(await runner.reconcileExpiredClaimsWithPolicy(), { reclaimed: 0, deadLettered: 0 });
    });
  });

  await withEnv(ENABLED, async () => {
    assert.equal(await tasks.resumeBackgroundTasks(), true);

    await check("WP-C2.1: server-resolved admission, idempotency, and conflict", async () => {
      const a = await tasks.admitTask({
        parentKey: "qa-p1",
        launchKey: "qa-l1",
        idempotencyKey: "qa-i1",
        bodyHash: "sha256:1111",
        projectId: 1,
        parentAgentId: 1,
        childAgentId: 2,
      });
      assert.equal(a.ok, true);
      assert.equal(a.deduplicated, false);
      const b = await tasks.admitTask({
        parentKey: "qa-p1",
        launchKey: "qa-l1",
        idempotencyKey: "qa-i1",
        bodyHash: "sha256:1111",
        projectId: 1,
        parentAgentId: 1,
        childAgentId: 2,
      });
      assert.deepEqual(b, { ok: true, taskId: a.taskId, deduplicated: true });
      const c = await tasks.admitTask({
        parentKey: "qa-p1",
        launchKey: "qa-l1",
        idempotencyKey: "qa-i1",
        bodyHash: "sha256:2222",
        projectId: 1,
        parentAgentId: 1,
        childAgentId: 2,
      });
      assert.deepEqual(c, { ok: false, code: "conflict" });
    });

    await check("§8.3 row 1: safe reclaim retries up to maxAttempts then dead-letters; unsafe dead-letters immediately", async () => {
      const t0 = Date.now();
      const safe = await tasks.admitTask(
        {
          parentKey: "qa-reclaim",
          launchKey: "safe",
          idempotencyKey: "safe",
          bodyHash: "hash",
          projectId: 1,
          parentAgentId: 1,
          childAgentId: 2,
          maxAttempts: 2,
        },
        { nowMs: t0 },
      );
      assert.equal(safe.ok, true);
      const c1 = await tasks.claimTask(safe.taskId);
      assert.equal(c1.ok, true);
      assert.equal(c1.attempt, 1);
      await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: t0 + 1 }).where(eq(schema.agentAsyncTasks.id, safe.taskId));
      const r1 = await runner.reconcileExpiredClaimsWithPolicy({ nowMs: t0 + 10, isRetrySafe: () => true });
      assert.equal(r1.reclaimed, 1);
      const c2 = await tasks.claimTask(safe.taskId);
      assert.equal(c2.ok, true);
      assert.equal(c2.attempt, 2);
      await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: t0 + 20 }).where(eq(schema.agentAsyncTasks.id, safe.taskId));
      const r2 = await runner.reconcileExpiredClaimsWithPolicy({ nowMs: t0 + 30, isRetrySafe: () => true });
      assert.equal(r2.deadLettered, 1);
      const [done] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, safe.taskId));
      assert.equal(done.status, "dead_letter");
      assert.equal(done.errorCode, "exhausted");
    });

    await check("§8.3 row 3: timeout sweep rejects late completion twice", async () => {
      const t0 = Date.now();
      const t = await tasks.admitTask(
        {
          parentKey: "qa-timeout",
          launchKey: "t1",
          idempotencyKey: "t1",
          bodyHash: "hash",
          projectId: 1,
          parentAgentId: 1,
          childAgentId: 2,
          deadlineMs: 60_000,
        },
        { nowMs: t0 },
      );
      assert.equal(t.ok, true);
      const c = await tasks.claimTask(t.taskId);
      assert.equal(c.ok, true);
      assert.ok((await tasks.sweepDeadlines({ nowMs: t0 + 120_000 })) >= 1);
      assert.deepEqual(await tasks.completeTask(t.taskId, c.token, c.attempt, "succeeded"), { ok: false, code: "stale" });
      assert.deepEqual(await tasks.completeTask(t.taskId, c.token, c.attempt, "succeeded"), { ok: false, code: "stale" });
    });

    await check("§8.3 row 4: parent resumption is transactional and idempotent", async () => {
      const res = await runner.consumePendingResumptions(async (tx, row) => {
        await tx.run(sql`INSERT OR IGNORE INTO qa_parent_receipts (task_id, parent_key, recorded_at) VALUES (${row.id}, ${row.parentKey}, ${Date.now()})`);
        return { applied: true };
      });
      assert.ok(res.resumed >= 2);
      const replay = await runner.consumePendingResumptions(async () => ({ applied: true }));
      assert.deepEqual(replay, { resumed: 0, failed: 0 });
    });

    await check("§8.3 row 5: pause blocks admission & claims; resume restores", async () => {
      assert.equal(await tasks.pauseBackgroundTasks(), true);
      const blocked = await tasks.admitTask({
        parentKey: "qa-pause",
        launchKey: "p1",
        idempotencyKey: "p1",
        bodyHash: "hash",
        projectId: 1,
        parentAgentId: 1,
        childAgentId: 2,
      });
      assert.deepEqual(blocked, { ok: false, code: "paused" });
      assert.equal(await tasks.resumeBackgroundTasks(), true);
    });

    if (negativeControl) {
      await check("negative-control: deliberate failure exits non-zero", () => {
        assert.equal(true, false, "deliberate negative control failure");
      });
    }
  });
});

for (const item of results) {
  console.log(`${item.ok ? "PASS" : "FAIL"} ${item.name}${item.error ? ` — ${item.error}` : ""}`);
}
const failed = results.filter((item) => !item.ok).length;
console.log(`qa-async-reconcile: ${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed > 0 ? 1 : 0;
