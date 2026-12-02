import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const enabled = { SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };

test("inert async controls fence claims and record every mutation atomically", async (t) => {
  await withScratchDatabase(async ({ db, schema, client }) => {
    const loaded = await import("@/lib/sdlc-harness/async/tasks");
    const flags = await import("@/lib/sdlc-harness/async/flags");
    const statements = [];
    db.session.options.logger = { logQuery: (query) => statements.push(query) };
    await t.test("exact gates fail closed before database activity", async () => {
      for (const value of [undefined, "", "1", "True", " true ", "false"]) {
        await withEnv({ ...enabled, SDLC_ASYNC_TASKS_ENABLED: value }, async () => {
          const before = statements.length;
          assert.equal(flags.asyncTasksEnabled(), false);
          assert.equal((await loaded.claimTask("task-a")).code, "disabled");
          assert.equal(statements.length, before);
        });
      }
      await withEnv({ ...enabled, SDLC_DELEGATION_ENABLED: undefined }, () => assert.equal(flags.asyncTasksEnabled(), false));
    });
    await db.insert(schema.agents).values([
      { id: 1, name: "Parent", title: "Manager", rank: "manager", tier: "management", room: "office" },
      { id: 2, name: "Child", title: "Staff", rank: "staff", tier: "employee", room: "office" },
    ]);
    await db.insert(schema.projects).values({ id: 1, code: "ASYNC", name: "Async", startDate: "2026-01-01", dueDate: "2027-01-01" });
    await db.insert(schema.projectMembers).values([{ projectId: 1, agentId: 1 }, { projectId: 1, agentId: 2 }]);
    const make = (id, extra = {}) => ({ id, kind: "task", parentKey: "p", launchKey: id, idempotencyKey: id, bodyHash: "hash", status: "queued", projectId: 1, parentAgentId: 1, childAgentId: 2, createdAt: Date.now(), updatedAt: Date.now(), deadlineAt: Date.now() + 600000, ...extra });
    await db.insert(schema.agentAsyncTasks).values([make("task-a"), make("task-b"), make("task-timeout", { deadlineAt: 1 })]);
    await withEnv(enabled, async () => {
      await t.test("missing control refuses, pause remains durable, and foreground rows are unaffected", async () => {
        assert.equal((await loaded.claimTask("task-a")).code, "paused");
        assert.equal(await loaded.pauseBackgroundTasks(), true);
        assert.equal((await loaded.claimTask("task-a")).code, "paused");
        const [a] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "task-a"));
        assert.equal(a.status, "paused");
        assert.equal((await db.select().from(schema.agents)).length, 2);
        assert.equal(await loaded.resumeBackgroundTasks(), true);
      });
      await t.test("claim increments attempt once and cancellation fences the token", async () => {
        const result = await loaded.claimTask("task-a");
        assert.equal(result.ok, true);
        assert.equal(result.attempt, 1);
        assert.equal((await loaded.claimTask("task-a")).code, "not_claimable");
        assert.equal((await loaded.cancelTask("task-a")).code, "cancel_requested");
        const [row] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "task-a"));
        assert.equal(row.claimToken, null);
        assert.equal((await loaded.cancelTask("task-a")).code, "noop");
        assert.equal((await loaded.completeTask("task-a", result.token, result.attempt, "succeeded")).code, "stale");
        assert.equal(await loaded.settleCancellations(), 1);
        assert.equal((await loaded.cancelTask("task-a")).code, "noop");
        assert.equal((await loaded.completeTask("task-a", result.token, result.attempt, "succeeded")).code, "stale");
        const [done] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "task-a"));
        assert.equal(done.status, "cancelled");
        assert.equal(done.resumeStatus, "pending");
      });
      await t.test("pause fences in-flight work and dead-letters unsafe resume", async () => {
        const claimed = await loaded.claimTask("task-b");
        assert.equal(claimed.ok, true);
        assert.equal(await loaded.pauseBackgroundTasks(), true);
        assert.equal((await loaded.completeTask("task-b", claimed.token, claimed.attempt, "succeeded")).code, "stale");
        assert.equal(await loaded.resumeBackgroundTasks(), true);
        const [row] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "task-b"));
        assert.equal(row.status, "dead_letter");
        assert.equal(row.errorCode, "unsafe_retry");
      });
      await t.test("revoked membership refuses a claim", async () => {
        await db.insert(schema.agentAsyncTasks).values(make("task-revoked"));
        await db.delete(schema.projectMembers).where(eq(schema.projectMembers.agentId, 2));
        assert.equal((await loaded.claimTask("task-revoked")).code, "not_authorized");
      });
    });
    await t.test("deadline maintenance remains available with flags off", async () => {
      await withEnv({ SDLC_ASYNC_TASKS_ENABLED: undefined, SDLC_DELEGATION_ENABLED: undefined }, async () => {
        assert.equal(await loaded.sweepDeadlines(), 1);
        assert.equal(await loaded.sweepDeadlines(), 0);
      });
      const [row] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "task-timeout"));
      assert.equal(row.status, "timed_out");
      const history = await db.select().from(schema.agentAsyncTaskEvents).where(eq(schema.agentAsyncTaskEvents.taskId, row.id));
      assert.equal(history[0].event, "sdlc.async.timed_out_cleanup_intent");
    });
    await t.test("event failure rolls back the task CAS", async () => {
      await db.insert(schema.agentAsyncTasks).values(make("collision"));
      await db.insert(schema.agentAsyncTaskEvents).values({ taskId: "collision", sequence: 1, event: "sdlc.async.test", createdAt: 1 });
      await withEnv(enabled, async () => assert.rejects(() => loaded.cancelTask("collision")));
      const [row] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "collision"));
      assert.equal(row.status, "queued");
      assert.equal(row.version, 0);
    });
    assert.ok(statements.some((query) => /update\s+["`]?agent_async_tasks/i.test(query)));
    assert.ok(statements.some((query) => /insert\s+into\s+["`]?agent_async_task_events/i.test(query)));
    delete db.session.options.logger;
    assert.ok(client);
  });
});
