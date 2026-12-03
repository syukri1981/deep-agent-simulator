import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { eq } from "drizzle-orm";
import { spawnTestTimeout, withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";
import { readJsonLine, readJsonLines } from "./support/child-json-line.mjs";

const flags = { SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };

// This test spawns a second Node process that boots the loader and the DB before asserting, so its
// budget is scaled from the environment instead of a flat 30 s that contention alone can blow.
test("real killed claimant is fenced after simulated expiry; two processes race a claim", { timeout: spawnTestTimeout(30_000) }, async () => {
  await withScratchDatabase(async ({ db, schema, databaseUrl }) => withEnv(flags, async () => {
    const loaded = await import("@/lib/sdlc-harness/async/tasks");
    const runner = await import("@/lib/sdlc-harness/async/runner");
    await db.insert(schema.agents).values([
      { id: 1, name: "Parent", title: "Manager", rank: "manager", tier: "management", room: "office" },
      { id: 2, name: "Child", title: "Staff", rank: "staff", tier: "employee", room: "office" },
    ]);
    await db.insert(schema.projects).values({ id: 1, code: "RESTART", name: "Restart", startDate: "2026-01-01", dueDate: "2027-01-01" });
    await db.insert(schema.projectMembers).values([{ projectId: 1, agentId: 1 }, { projectId: 1, agentId: 2 }]);
    await db.insert(schema.agentAsyncTasks).values({ id: "crash", parentKey: "parent", launchKey: "crash", idempotencyKey: "crash", bodyHash: "hash", projectId: 1, parentAgentId: 1, childAgentId: 2, status: "queued", deadlineAt: Date.now() + 600000, createdAt: Date.now(), updatedAt: Date.now() });
    assert.equal(await loaded.resumeBackgroundTasks(), true);
    const env = { ...process.env, ...flags, DATABASE_URL: databaseUrl };
    delete env.TURSO_DATABASE_URL;
    delete env.TURSO_AUTH_TOKEN;
    delete env.DATABASE_AUTH_TOKEN;
    const child = spawn(process.execPath, ["--conditions=react-server", "--import", "./scripts/register-app-loader.mjs", "tests/support/sdlc-async-claim-child.mjs", "crash"], { env, stdio: ["ignore", "pipe", "pipe"] });
    try {
      // Bounded, stderr-drained read: a silent or stderr-blocked child now fails in 20 s with the
      // child's own output in the message, instead of holding the file process open past its budget.
      const { result: claim } = await readJsonLine(child, { label: "claimant(crash)" });
      assert.equal(claim.ok, true);
      const exited = once(child, "exit");
      assert.equal(child.kill("SIGKILL"), true);
      const [, signal] = await exited;
      assert.equal(signal, "SIGKILL");
      // The process really died; manipulating the lease makes the expiry deterministic.
      await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: 1 }).where(eq(schema.agentAsyncTasks.id, "crash"));
      assert.equal(await loaded.reconcileExpiredClaims(), 1);
      const [row] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "crash"));
      assert.equal(row.attempt, 1);
      assert.equal(row.status, "dead_letter");
      assert.equal(row.errorCode, "unsafe_retry");
      assert.equal((await loaded.completeTask("crash", claim.token, claim.attempt, "succeeded")).code, "stale");
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }

    // §8.3 row 1 (safe-retry reclaim path): real SIGKILL on attempt 1 -> deterministic simulated
    // lease expiry -> safe reclaim (running -> queued) -> attempt 2 -> attempt 3 -> exhausted dead_letter.
    const admittedSafe = await loaded.admitTask({
      parentKey: "parent",
      launchKey: "safe-crash",
      idempotencyKey: "safe-crash",
      bodyHash: "hash-safe",
      projectId: 1,
      parentAgentId: 1,
      childAgentId: 2,
      maxAttempts: 3,
    });
    assert.equal(admittedSafe.ok, true);
    const safeChild = spawn(process.execPath, ["--conditions=react-server", "--import", "./scripts/register-app-loader.mjs", "tests/support/sdlc-async-claim-child.mjs", admittedSafe.taskId], { env, stdio: ["ignore", "pipe", "pipe"] });
    try {
      const { result: claim1 } = await readJsonLine(safeChild, { label: "claimant(safe-crash)" });
      assert.equal(claim1.ok, true);
      assert.equal(claim1.attempt, 1);
      const exitedSafe = once(safeChild, "exit");
      assert.equal(safeChild.kill("SIGKILL"), true);
      const [, signalSafe] = await exitedSafe;
      assert.equal(signalSafe, "SIGKILL");

      // Deterministic simulated lease expiry after real SIGKILL.
      await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: 1 }).where(eq(schema.agentAsyncTasks.id, admittedSafe.taskId));
      const r1 = await runner.reconcileExpiredClaimsWithPolicy({ isRetrySafe: (row) => row.id === admittedSafe.taskId });
      assert.deepEqual(r1, { reclaimed: 1, deadLettered: 0 });
      assert.equal((await loaded.completeTask(admittedSafe.taskId, claim1.token, claim1.attempt, "succeeded")).code, "stale");

      // Attempt 2 -> simulated expiry -> reclaimed back to queued.
      const claim2 = await loaded.claimTask(admittedSafe.taskId);
      assert.equal(claim2.ok, true);
      assert.equal(claim2.attempt, 2);
      await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: 1 }).where(eq(schema.agentAsyncTasks.id, admittedSafe.taskId));
      const r2 = await runner.reconcileExpiredClaimsWithPolicy({ isRetrySafe: (row) => row.id === admittedSafe.taskId });
      assert.deepEqual(r2, { reclaimed: 1, deadLettered: 0 });

      // Attempt 3 (= maxAttempts) -> simulated expiry -> dead_letter (exhausted).
      const claim3 = await loaded.claimTask(admittedSafe.taskId);
      assert.equal(claim3.ok, true);
      assert.equal(claim3.attempt, 3);
      await db.update(schema.agentAsyncTasks).set({ claimExpiresAt: 1 }).where(eq(schema.agentAsyncTasks.id, admittedSafe.taskId));
      const r3 = await runner.reconcileExpiredClaimsWithPolicy({ isRetrySafe: (row) => row.id === admittedSafe.taskId });
      assert.deepEqual(r3, { reclaimed: 0, deadLettered: 1 });

      const [finalSafe] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, admittedSafe.taskId));
      assert.equal(finalSafe.status, "dead_letter");
      assert.equal(finalSafe.attempt, 3);
      assert.equal(finalSafe.errorCode, "exhausted");
      assert.equal(finalSafe.resumeStatus, "pending");
      const safeEvents = await db.select().from(schema.agentAsyncTaskEvents).where(eq(schema.agentAsyncTaskEvents.taskId, admittedSafe.taskId));
      assert.equal(safeEvents.filter((event) => event.event === "sdlc.async.reclaimed").length, 2);
      assert.equal(safeEvents.filter((event) => event.event === "sdlc.async.dead_letter_escalation").length, 1);
    } finally {
      if (safeChild.exitCode === null && safeChild.signalCode === null) safeChild.kill("SIGKILL");
    }

    await db.insert(schema.agentAsyncTasks).values({ id: "race", parentKey: "parent", launchKey: "race", idempotencyKey: "race", bodyHash: "hash", projectId: 1, parentAgentId: 1, childAgentId: 2, status: "queued", deadlineAt: Date.now() + 600000, createdAt: Date.now(), updatedAt: Date.now() });
    const racers = [1, 2].map(() => spawn(process.execPath, ["--conditions=react-server", "--import", "./scripts/register-app-loader.mjs", "tests/support/sdlc-async-claim-child.mjs", "race"], { env, stdio: ["ignore", "pipe", "pipe"] }));
    try {
      const results = await readJsonLines(racers, { label: "claimant(race)" });
      // The invariant is "exactly one winner, and the other process did not claim" — not "the
      // other process lost on the CAS". Two independent processes on one SQLite file can also lose
      // on lock contention, which is reported as { ok: false, code: "busy" } by the child harness.
      // Both are refusals; anything else is a bug and still fails here.
      assert.equal(results.filter((result) => result.ok).length, 1);
      assert.equal(results.filter((result) => !result.ok).length, 1);
      assert.ok(["not_claimable", "busy"].includes(results.find((result) => !result.ok).code),
        `unexpected loser outcome: ${JSON.stringify(results.find((result) => !result.ok))}`);
      const [race] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, "race"));
      assert.equal(race.attempt, 1);
      const events = await db.select().from(schema.agentAsyncTaskEvents).where(eq(schema.agentAsyncTaskEvents.taskId, "race"));
      assert.equal(events.filter((event) => event.event === "sdlc.async.claimed").length, 1);
    } finally {
      for (const racer of racers) if (racer.exitCode === null && racer.signalCode === null) racer.kill("SIGKILL");
    }
  }));
});
