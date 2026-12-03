import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const INVALID_LITERALS = [undefined, "", "false", "0", "1", "True", "TRUE", " true ", "yes", "on"];

test("all async operations fail closed with zero DB reads and zero fetch calls when flags are off", async () => {
  await withScratchDatabase(async ({ db }) => {
    const flags = await import("@/lib/sdlc-harness/async/flags");
    const tasks = await import("@/lib/sdlc-harness/async/tasks");
    const runner = await import("@/lib/sdlc-harness/async/runner");

    const statements = [];
    db.session.options.logger = { logQuery: (query) => statements.push(query) };

    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error("unexpected fetch in async harness");
    };

    const sampleInput = {
      parentKey: "flag-parent",
      launchKey: "flag-launch",
      idempotencyKey: "flag-idemp",
      bodyHash: "hash-flag",
      projectId: 1,
      parentAgentId: 1,
      childAgentId: 2,
    };

    try {
      const matrices = [
        ...INVALID_LITERALS.map((value) => ({ SDLC_ASYNC_TASKS_ENABLED: value, SDLC_DELEGATION_ENABLED: "true" })),
        ...INVALID_LITERALS.map((value) => ({ SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: value })),
      ];

      for (const envCase of matrices) {
        await withEnv(envCase, async () => {
          const beforeQueries = statements.length;
          assert.equal(flags.asyncTasksEnabled(), false, JSON.stringify(envCase));
          assert.deepEqual(await tasks.admitTask(sampleInput), { ok: false, code: "disabled" });
          assert.deepEqual(await tasks.claimTask("task-1"), { ok: false, code: "disabled" });
          assert.deepEqual(await tasks.cancelTask("task-1"), { ok: false, code: "disabled" });
          assert.deepEqual(await tasks.completeTask("task-1", "tok", 1, "succeeded"), { ok: false, code: "disabled" });
          assert.equal(await tasks.settleCancellations(), 0);
          assert.equal(await tasks.reconcileExpiredClaims(), 0);
          assert.equal(await tasks.pauseBackgroundTasks(), false);
          assert.equal(await tasks.resumeBackgroundTasks(), false);
          assert.deepEqual(await runner.reconcileExpiredClaimsWithPolicy(), { reclaimed: 0, deadLettered: 0 });
          assert.deepEqual(await runner.consumePendingResumptions(async () => ({ applied: true })), { resumed: 0, failed: 0 });
          assert.equal(statements.length, beforeQueries, `expected 0 DB reads for ${JSON.stringify(envCase)}`);
          assert.equal(fetchCalls, 0);
        });
      }

      // sweepDeadlines remains callable off-flag for operator drain, still with zero fetch calls.
      await withEnv({ SDLC_ASYNC_TASKS_ENABLED: undefined, SDLC_DELEGATION_ENABLED: undefined }, async () => {
        assert.equal(await tasks.sweepDeadlines(), 0);
        assert.equal(fetchCalls, 0);
      });
    } finally {
      globalThis.fetch = originalFetch;
      delete db.session.options.logger;
    }
  });
});
