import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const ENABLED = { SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };

test("admitTask enforces server-resolved bindings, bounds, idempotency, and concurrency", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const loaded = await import("@/lib/sdlc-harness/async/tasks");
    const statements = [];
    db.session.options.logger = { logQuery: (query) => statements.push(query) };

    const baseInput = {
      parentKey: "parent-alpha",
      launchKey: "launch-01",
      idempotencyKey: "idemp-01",
      bodyHash: "sha256:abcdef0123456789",
      projectId: 1,
      parentAgentId: 1,
      childAgentId: 2,
    };

    await t.test("flag off refuses before any database read", async () => {
      for (const override of [
        { SDLC_ASYNC_TASKS_ENABLED: undefined, SDLC_DELEGATION_ENABLED: "true" },
        { SDLC_ASYNC_TASKS_ENABLED: "false", SDLC_DELEGATION_ENABLED: "true" },
        { SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: "false" },
      ]) {
        await withEnv(override, async () => {
          const before = statements.length;
          const result = await loaded.admitTask(baseInput);
          assert.deepEqual(result, { ok: false, code: "disabled" });
          assert.equal(statements.length, before, "zero DB reads when disabled");
        });
      }
    });

    await db.insert(schema.agents).values([
      { id: 1, name: "Manager", title: "Manager", rank: "manager", tier: "management", room: "office" },
      { id: 2, name: "Staff", title: "Staff", rank: "staff", tier: "employee", room: "office" },
      { id: 3, name: "Retired Staff", title: "Staff", rank: "staff", tier: "employee", room: "office", isRetired: true },
      { id: 4, name: "Outsider", title: "Staff", rank: "staff", tier: "employee", room: "office" },
      { id: 5, name: "Second Staff", title: "Staff", rank: "staff", tier: "employee", room: "office" },
    ]);
    await db.insert(schema.projects).values([
      { id: 1, code: "ACTV", name: "Active Project", startDate: "2026-01-01", dueDate: "2027-01-01" },
      { id: 2, code: "ARCH", name: "Archived Project", startDate: "2026-01-01", dueDate: "2027-01-01", archivedAt: Date.now() },
    ]);
    await db.insert(schema.projectMembers).values([
      { projectId: 1, agentId: 1 },
      { projectId: 1, agentId: 2 },
      { projectId: 1, agentId: 3 },
      { projectId: 1, agentId: 5 },
      { projectId: 2, agentId: 1 },
      { projectId: 2, agentId: 2 },
    ]);

    await withEnv(ENABLED, async () => {
      await t.test("validation rejects malformed keys, control chars, sentinel key, and non-finite bounds", async () => {
        for (const bad of [
          { ...baseInput, parentKey: "" },
          { ...baseInput, launchKey: "bad\nkey" },
          { ...baseInput, idempotencyKey: "__sdlc_async_pause_control__" },
          { ...baseInput, bodyHash: "x".repeat(129) },
          { ...baseInput, projectId: 0 },
          { ...baseInput, deadlineMs: Number.NaN },
          { ...baseInput, maxAttempts: Number.POSITIVE_INFINITY },
        ]) {
          assert.deepEqual(await loaded.admitTask(bad), { ok: false, code: "validation" });
        }
      });

      await t.test("missing or paused control refuses admission", async () => {
        assert.deepEqual(await loaded.admitTask(baseInput), { ok: false, code: "paused" });
        assert.equal(await loaded.pauseBackgroundTasks(), true);
        assert.deepEqual(await loaded.admitTask(baseInput), { ok: false, code: "paused" });
        assert.equal(await loaded.resumeBackgroundTasks(), true);
      });

      await t.test("server-resolved bindings reject self, inverted rank, non-member, retired, and archived project", async () => {
        const cases = [
          { ...baseInput, parentAgentId: 1, childAgentId: 1 },
          { ...baseInput, parentAgentId: 2, childAgentId: 1 },
          { ...baseInput, parentAgentId: 1, childAgentId: 4 },
          { ...baseInput, parentAgentId: 1, childAgentId: 3 },
          { ...baseInput, projectId: 2, parentAgentId: 1, childAgentId: 2 },
        ];
        for (const input of cases) {
          assert.deepEqual(await loaded.admitTask(input), { ok: false, code: "not_authorized" });
        }
      });

      await t.test("deadline and maxAttempts are clamped server-side", async () => {
        const fixedNow = 1_700_000_000_000;
        const low = await loaded.admitTask(
          { ...baseInput, launchKey: "clamp-low", idempotencyKey: "clamp-low", deadlineMs: 1_000, maxAttempts: 0 },
          { nowMs: fixedNow },
        );
        assert.equal(low.ok, true);
        const [lowRow] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, low.taskId));
        assert.equal(lowRow.deadlineAt, fixedNow + loaded.ASYNC_DEADLINE_MIN_MS);
        assert.equal(lowRow.maxAttempts, 1);

        const high = await loaded.admitTask(
          { ...baseInput, launchKey: "clamp-high", idempotencyKey: "clamp-high", deadlineMs: 999_999_999, maxAttempts: 99 },
          { nowMs: fixedNow },
        );
        assert.equal(high.ok, true);
        const [highRow] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, high.taskId));
        assert.equal(highRow.deadlineAt, fixedNow + loaded.ASYNC_DEADLINE_MAX_MS);
        assert.equal(highRow.maxAttempts, loaded.ASYNC_MAX_ATTEMPTS_DEFAULT);

        const def = await loaded.admitTask(
          { ...baseInput, launchKey: "clamp-def", idempotencyKey: "clamp-def" },
          { nowMs: fixedNow },
        );
        assert.equal(def.ok, true);
        const [defRow] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, def.taskId));
        assert.equal(defRow.deadlineAt, fixedNow + loaded.ASYNC_DEADLINE_DEFAULT_MS);
        assert.equal(defRow.maxAttempts, loaded.ASYNC_MAX_ATTEMPTS_DEFAULT);
      });

      await t.test("idempotent duplicates return existing taskId while hash or key mismatches conflict", async () => {
        const first = await loaded.admitTask(baseInput);
        assert.equal(first.ok, true);
        assert.equal(first.deduplicated, false);

        const sameAll = await loaded.admitTask(baseInput);
        assert.deepEqual(sameAll, { ok: true, taskId: first.taskId, deduplicated: true });

        const sameLaunch = await loaded.admitTask({ ...baseInput, idempotencyKey: "idemp-alt" });
        assert.deepEqual(sameLaunch, { ok: true, taskId: first.taskId, deduplicated: true });

        const sameIdemp = await loaded.admitTask({ ...baseInput, launchKey: "launch-alt" });
        assert.deepEqual(sameIdemp, { ok: true, taskId: first.taskId, deduplicated: true });

        const hashMismatch = await loaded.admitTask({ ...baseInput, bodyHash: "sha256:different" });
        assert.deepEqual(hashMismatch, { ok: false, code: "conflict" });

        const childMismatch = await loaded.admitTask({ ...baseInput, childAgentId: 5 });
        assert.deepEqual(childMismatch, { ok: false, code: "conflict" });

        // Distinct second task, then cross-key collision combining task 1 launchKey + task 2 idempotencyKey.
        const second = await loaded.admitTask({
          ...baseInput,
          launchKey: "launch-02",
          idempotencyKey: "idemp-02",
        });
        assert.equal(second.ok, true);
        assert.notEqual(second.taskId, first.taskId);
        const crossCollision = await loaded.admitTask({
          ...baseInput,
          launchKey: "launch-01",
          idempotencyKey: "idemp-02",
        });
        assert.deepEqual(crossCollision, { ok: false, code: "conflict" });

        const createdEvents = await db
          .select()
          .from(schema.agentAsyncTaskEvents)
          .where(eq(schema.agentAsyncTaskEvents.taskId, first.taskId));
        assert.equal(createdEvents.length, 1);
        assert.equal(createdEvents[0].sequence, 0);
        assert.equal(createdEvents[0].event, "sdlc.async.created");
      });

      await t.test("10 concurrent identical admissions produce exactly one task and one created event", async () => {
        const concurrentInput = {
          ...baseInput,
          parentKey: "parent-concurrent",
          launchKey: "launch-conc",
          idempotencyKey: "idemp-conc",
        };
        const results = await Promise.all(Array.from({ length: 10 }, () => loaded.admitTask(concurrentInput)));
        assert.equal(results.every((item) => item.ok), true, JSON.stringify(results));
        const taskIds = new Set(results.map((item) => item.taskId));
        assert.equal(taskIds.size, 1, "all 10 concurrent callers resolve to the same taskId");
        assert.equal(results.filter((item) => item.deduplicated === false).length, 1);
        assert.equal(results.filter((item) => item.deduplicated === true).length, 9);

        const [onlyId] = [...taskIds];
        const rows = await db
          .select()
          .from(schema.agentAsyncTasks)
          .where(eq(schema.agentAsyncTasks.parentKey, "parent-concurrent"));
        assert.equal(rows.length, 1);
        assert.equal(rows[0].id, onlyId);
        const events = await db
          .select()
          .from(schema.agentAsyncTaskEvents)
          .where(eq(schema.agentAsyncTaskEvents.taskId, onlyId));
        assert.equal(events.length, 1);
        assert.equal(events[0].event, "sdlc.async.created");
      });

      await t.test("revoked membership immediately blocks new admission", async () => {
        await db.delete(schema.projectMembers).where(eq(schema.projectMembers.agentId, 5));
        const revoked = await loaded.admitTask({
          ...baseInput,
          launchKey: "launch-revoked",
          idempotencyKey: "idemp-revoked",
          childAgentId: 5,
        });
        assert.deepEqual(revoked, { ok: false, code: "not_authorized" });
      });
    });

    delete db.session.options.logger;
  });
});
