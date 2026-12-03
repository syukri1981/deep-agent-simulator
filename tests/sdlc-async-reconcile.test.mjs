import assert from "node:assert/strict";
import { test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const ENABLED = { SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };
const DISABLED = { SDLC_ASYNC_TASKS_ENABLED: undefined, SDLC_DELEGATION_ENABLED: undefined };

test("bounded runner proves timeout late completion, parent-resume-once, and breaker pause (§8.3 rows 3–5)", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const tasks = await import("@/lib/sdlc-harness/async/tasks");
    const runner = await import("@/lib/sdlc-harness/async/runner");

    assert.equal(runner.RUNNER_MAX_BATCH, 32);
    assert.equal(runner.RUNNER_MAX_CONCURRENCY, 2);
    assert.equal(runner.RUNNER_WALL_BUDGET_MS, 30_000);

    await db.insert(schema.agents).values([
      { id: 1, name: "Manager", title: "Manager", rank: "manager", tier: "management", room: "office" },
      { id: 2, name: "Staff", title: "Staff", rank: "staff", tier: "employee", room: "office" },
    ]);
    await db.insert(schema.projects).values({
      id: 1,
      code: "RECON",
      name: "Reconcile",
      startDate: "2026-01-01",
      dueDate: "2027-01-01",
    });
    await db.insert(schema.projectMembers).values([
      { projectId: 1, agentId: 1 },
      { projectId: 1, agentId: 2 },
    ]);

    // Local parent-receipt fixture table inside the scratch DB only (honours D-C2.3(a) & §12.8).
    await db.run(sql`
      CREATE TABLE IF NOT EXISTS qa_parent_receipts (
        task_id TEXT PRIMARY KEY,
        parent_key TEXT NOT NULL,
        final_status TEXT NOT NULL,
        recorded_at INTEGER NOT NULL
      )
    `);

    await withEnv(ENABLED, async () => {
      assert.equal(await tasks.resumeBackgroundTasks(), true);

      await t.test("§8.3 row 3: timeout sweep rejects duplicate late completions without overwriting state", async () => {
        const t0 = Date.now();
        const admitted = await tasks.admitTask(
          {
            parentKey: "parent-timeout",
            launchKey: "timeout-launch",
            idempotencyKey: "timeout-idemp",
            bodyHash: "hash-timeout",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
            deadlineMs: 60_000,
          },
          { nowMs: t0 },
        );
        assert.equal(admitted.ok, true);
        const claimed = await tasks.claimTask(admitted.taskId);
        assert.equal(claimed.ok, true);

        // Advance injectable clock past the task deadline.
        const swept = await tasks.sweepDeadlines({ nowMs: t0 + 120_000 });
        assert.equal(swept, 1);

        // Late worker submits completeTask twice with the old (token, attempt).
        const firstLate = await tasks.completeTask(admitted.taskId, claimed.token, claimed.attempt, "succeeded");
        const secondLate = await tasks.completeTask(admitted.taskId, claimed.token, claimed.attempt, "succeeded");
        assert.deepEqual(firstLate, { ok: false, code: "stale" });
        assert.deepEqual(secondLate, { ok: false, code: "stale" });

        const [row] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, admitted.taskId));
        assert.equal(row.status, "timed_out");
        assert.equal(row.errorCode, "deadline");
        assert.equal(row.resumeStatus, "pending");

        const evs = await db
          .select()
          .from(schema.agentAsyncTaskEvents)
          .where(eq(schema.agentAsyncTaskEvents.taskId, admitted.taskId));
        assert.equal(evs.filter((e) => e.event === "sdlc.async.timed_out_cleanup_intent").length, 1);
        assert.equal(evs.filter((e) => e.event === "sdlc.async.completion_rejected").length, 2);
      });

      await t.test("§8.3 row 4: parent resumption is transactional and applies exactly once across crashes and replays", async () => {
        const admitted = await tasks.admitTask({
          parentKey: "parent-resume",
          launchKey: "resume-launch",
          idempotencyKey: "resume-idemp",
          bodyHash: "hash-resume",
          projectId: 1,
          parentAgentId: 1,
          childAgentId: 2,
        });
        assert.equal(admitted.ok, true);
        const claimed = await tasks.claimTask(admitted.taskId);
        assert.equal(claimed.ok, true);
        const completed = await tasks.completeTask(admitted.taskId, claimed.token, claimed.attempt, "succeeded");
        assert.equal(completed.ok, true);

        // Drain any earlier pending task first so we isolate the resume task.
        const countReceiptsFor = async (taskId) => {
          const rows = await db.all(sql`SELECT task_id FROM qa_parent_receipts WHERE task_id = ${taskId}`);
          return rows.length;
        };

        // (a) Simulated crash mid-transaction after writing receipt -> full rollback.
        const crashed = await runner.consumePendingResumptions(async (tx, row) => {
          if (row.id !== admitted.taskId) return { applied: false };
          await tx.run(sql`
            INSERT INTO qa_parent_receipts (task_id, parent_key, final_status, recorded_at)
            VALUES (${row.id}, ${row.parentKey}, ${row.status}, ${Date.now()})
          `);
          throw new Error("simulated crash before commit");
        });
        assert.equal(crashed.resumed, 0);
        assert.ok(crashed.failed >= 1);
        assert.equal(await countReceiptsFor(admitted.taskId), 0, "receipt rolled back on mid-tx crash");
        const [afterCrash] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, admitted.taskId));
        assert.equal(afterCrash.resumeStatus, "pending", "resumeStatus stayed pending after rollback");

        // (b) Normal transactional commit applies receipt + CAS pending -> resumed atomically.
        const applied = await runner.consumePendingResumptions(async (tx, row) => {
          await tx.run(sql`
            INSERT OR IGNORE INTO qa_parent_receipts (task_id, parent_key, final_status, recorded_at)
            VALUES (${row.id}, ${row.parentKey}, ${row.status}, ${Date.now()})
          `);
          return { applied: true };
        });
        assert.ok(applied.resumed >= 1);
        assert.equal(applied.failed, 0);
        assert.equal(await countReceiptsFor(admitted.taskId), 1);

        const [afterResume] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, admitted.taskId));
        assert.equal(afterResume.resumeStatus, "resumed");
        const evs = await db
          .select()
          .from(schema.agentAsyncTaskEvents)
          .where(eq(schema.agentAsyncTaskEvents.taskId, admitted.taskId));
        assert.equal(evs.filter((e) => e.event === "sdlc.async.parent_resumed").length, 1);

        // (c) Re-running consumption twice produces zero additional receipts and zero extra events.
        let handlerCalls = 0;
        const replay1 = await runner.consumePendingResumptions(async () => {
          handlerCalls++;
          return { applied: true };
        });
        const replay2 = await runner.consumePendingResumptions(async () => {
          handlerCalls++;
          return { applied: true };
        });
        assert.deepEqual(replay1, { resumed: 0, failed: 0 });
        assert.deepEqual(replay2, { resumed: 0, failed: 0 });
        assert.equal(handlerCalls, 0);
        assert.equal(await countReceiptsFor(admitted.taskId), 1);
      });

      await t.test("§8.3 row 5: breaker pause refuses admission & claims, fences in-flight, sweeps deadlines, preserves foreground", async () => {
        const t0 = Date.now();
        const inFlight = await tasks.admitTask(
          {
            parentKey: "parent-breaker",
            launchKey: "breaker-inflight",
            idempotencyKey: "breaker-inflight",
            bodyHash: "hash-inflight",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
            deadlineMs: 120_000,
          },
          { nowMs: t0 },
        );
        assert.equal(inFlight.ok, true);
        const claimed = await tasks.claimTask(inFlight.taskId);
        assert.equal(claimed.ok, true);

        const queuedSoon = await tasks.admitTask(
          {
            parentKey: "parent-breaker",
            launchKey: "breaker-queued",
            idempotencyKey: "breaker-queued",
            bodyHash: "hash-queued",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
            deadlineMs: 60_000,
          },
          { nowMs: t0 },
        );
        assert.equal(queuedSoon.ok, true);

        // Open breaker via single 3C pause control.
        assert.equal(await tasks.pauseBackgroundTasks(), true);

        // Admission refused while paused (closes CR-3E F-03E-2).
        const refusedAdmit = await tasks.admitTask({
          parentKey: "parent-breaker",
          launchKey: "breaker-new",
          idempotencyKey: "breaker-new",
          bodyHash: "hash-new",
          projectId: 1,
          parentAgentId: 1,
          childAgentId: 2,
        });
        assert.deepEqual(refusedAdmit, { ok: false, code: "paused" });

        // Claim refused while paused; in-flight late completion rejected.
        assert.deepEqual(await tasks.claimTask(queuedSoon.taskId), { ok: false, code: "paused" });
        assert.deepEqual(await tasks.completeTask(inFlight.taskId, claimed.token, claimed.attempt, "succeeded"), { ok: false, code: "stale" });

        // Expired paused task is still swept by deadline maintenance even while paused.
        const sweptPaused = await tasks.sweepDeadlines({ nowMs: t0 + 90_000 });
        assert.equal(sweptPaused, 1);
        const [timedOutRow] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, queuedSoon.taskId));
        assert.equal(timedOutRow.status, "timed_out");

        // Foreground human fixture (agents + aiCalls) remains completely unaffected.
        await db.insert(schema.aiCalls).values({
          callId: "fg-human-call-1",
          provider: "openai",
          modelId: "gpt-4o",
          workflow: "chat",
          actorId: 1,
          actorName: "Manager",
          status: "success",
          inputTokens: 10,
          outputTokens: 5,
          totalTokens: 15,
          usageSource: "provider",
        });
        assert.equal((await db.select().from(schema.agents)).length, 2);
        assert.equal((await db.select().from(schema.aiCalls)).length, 1);

        // Resuming re-enables new admissions and claims.
        assert.equal(await tasks.resumeBackgroundTasks(), true);
        const afterResume = await tasks.admitTask({
          parentKey: "parent-breaker",
          launchKey: "breaker-after-resume",
          idempotencyKey: "breaker-after-resume",
          bodyHash: "hash-after",
          projectId: 1,
          parentAgentId: 1,
          childAgentId: 2,
        });
        assert.equal(afterResume.ok, true);
        const claimedAfter = await tasks.claimTask(afterResume.taskId);
        assert.equal(claimedAfter.ok, true);
      });

      await t.test("runBoundedReconcile orchestrates sweep, policy reclaim, cancellations, and resumptions within bounds", async () => {
        const t0 = Date.now();
        const safe = await tasks.admitTask(
          {
            parentKey: "parent-orch",
            launchKey: "orch-safe",
            idempotencyKey: "orch-safe",
            bodyHash: "hash-safe",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
            deadlineMs: 600_000,
          },
          { nowMs: t0 },
        );
        assert.equal(safe.ok, true);
        const safeClaim = await tasks.claimTask(safe.taskId);
        assert.equal(safeClaim.ok, true);

        const unsafe = await tasks.admitTask(
          {
            parentKey: "parent-orch",
            launchKey: "orch-unsafe",
            idempotencyKey: "orch-unsafe",
            bodyHash: "hash-unsafe",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
            deadlineMs: 600_000,
          },
          { nowMs: t0 },
        );
        assert.equal(unsafe.ok, true);
        const unsafeClaim = await tasks.claimTask(unsafe.taskId);
        assert.equal(unsafeClaim.ok, true);

        // Expire both leases deterministically while keeping deadlines in the future.
        await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: t0 + 1 }).where(eq(schema.agentAsyncTasks.id, safe.taskId));
        await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: t0 + 1 }).where(eq(schema.agentAsyncTasks.id, unsafe.taskId));

        const summary = await runner.runBoundedReconcile({
          nowMs: t0 + 50,
          isRetrySafe: (row) => row.id === safe.taskId,
          onResume: async (tx, row) => {
            await tx.run(sql`
              INSERT OR IGNORE INTO qa_parent_receipts (task_id, parent_key, final_status, recorded_at)
              VALUES (${row.id}, ${row.parentKey}, ${row.status}, ${t0 + 50})
            `);
            return { applied: true };
          },
        });
        assert.equal(summary.reclaimed, 1);
        assert.equal(summary.deadLettered, 1);
        assert.ok(summary.resumed >= 1);

        const [safeRow] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, safe.taskId));
        assert.equal(safeRow.status, "queued");
        const [unsafeRow] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, unsafe.taskId));
        assert.equal(unsafeRow.status, "dead_letter");
        assert.equal(unsafeRow.errorCode, "unsafe_retry");
        assert.equal(unsafeRow.resumeStatus, "resumed");
      });
    });

    await t.test("runBoundedReconcile off-flag drains deadlines only and skips reclaim/cancel/resume", async () => {
      await withEnv(DISABLED, async () => {
        const res = await runner.runBoundedReconcile({ nowMs: Date.now() + 999_999_999 });
        assert.ok(res.timedOut >= 1);
        assert.equal(res.reclaimed, 0);
        assert.equal(res.deadLettered, 0);
        assert.equal(res.cancelled, 0);
        assert.equal(res.resumed, 0);
      });
    });
  });
});
