import assert from "node:assert/strict";
import { test } from "node:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const ENABLED = { SDLC_ASYNC_TASKS_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };

const SECRET_CANARIES = [
  "sk-proj-canarySecretToken1234567890",
  "ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56",
  "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.signatureCanary",
  "password=superSecretPassword99",
  "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
];

test("async audit enforces append-only events, redaction canaries, closed codes, and static boundaries", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const tasks = await import("@/lib/sdlc-harness/async/tasks");
    const runner = await import("@/lib/sdlc-harness/async/runner");
    const audit = await import("@/lib/sdlc-harness/async/audit");

    const statements = [];
    db.session.options.logger = { logQuery: (query) => statements.push(query) };

    const capturedLines = [];
    audit.setAsyncAuditSink((line) => capturedLines.push(line));

    try {
      await db.insert(schema.agents).values([
        { id: 1, name: "Audit Manager", title: "Manager", rank: "manager", tier: "management", room: "office" },
        { id: 2, name: "Audit Staff", title: "Staff", rank: "staff", tier: "employee", room: "office" },
      ]);
      await db.insert(schema.projects).values({
        id: 1,
        code: "AUD3C",
        name: "Audit Async",
        startDate: "2026-01-01",
        dueDate: "2027-01-01",
      });
      await db.insert(schema.projectMembers).values([
        { projectId: 1, agentId: 1 },
        { projectId: 1, agentId: 2 },
      ]);

      await withEnv(ENABLED, async () => {
        await t.test("driver-level statement spy proves zero UPDATE/DELETE on agent_async_task_events", async () => {
          assert.equal(await tasks.resumeBackgroundTasks(), true);
          const admitted = await tasks.admitTask({
            parentKey: "audit-p1",
            launchKey: "audit-l1",
            idempotencyKey: "audit-i1",
            bodyHash: "hash-audit",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
          });
          assert.equal(admitted.ok, true);
          const claimed = await tasks.claimTask(admitted.taskId);
          assert.equal(claimed.ok, true);
          const done = await tasks.completeTask(admitted.taskId, claimed.token, claimed.attempt, "succeeded");
          assert.equal(done.ok, true);
          const resumed = await runner.consumePendingResumptions(async () => ({ applied: true }));
          assert.equal(resumed.resumed, 1);

          // Pause, cancel, sweep, and resume to exercise every state-mutating code path.
          const second = await tasks.admitTask({
            parentKey: "audit-p1",
            launchKey: "audit-l2",
            idempotencyKey: "audit-i2",
            bodyHash: "hash-audit-2",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
          });
          assert.equal(second.ok, true);
          assert.equal((await tasks.cancelTask(second.taskId)).ok, true);
          assert.equal(await tasks.pauseBackgroundTasks(), true);
          assert.equal(await tasks.resumeBackgroundTasks(), true);
          await tasks.sweepDeadlines({ nowMs: Date.now() + 999_999_999 });

          const eventMutating = statements.filter((q) =>
            /(?:update|delete)\s+(?:from\s+)?["`]?agent_async_task_events/i.test(q),
          );
          assert.deepEqual(eventMutating, [], "agent_async_task_events must be strictly append-only");
          assert.ok(
            statements.some((q) => /insert\s+into\s+["`]?agent_async_task_events/i.test(q)),
            "statement spy observed event appends",
          );
        });

        await t.test("injected event-insert failure rolls back the task CAS cleanly", async () => {
          const t0 = Date.now();
          const admitted = await tasks.admitTask(
            {
              parentKey: "audit-rollback",
              launchKey: "rb-1",
              idempotencyKey: "rb-1",
              bodyHash: "hash-rb",
              projectId: 1,
              parentAgentId: 1,
              childAgentId: 2,
            },
            { nowMs: t0 },
          );
          assert.equal(admitted.ok, true);
          // Pre-occupy sequence 1 so transition CAS fails on event unique constraint and must roll back.
          await db.insert(schema.agentAsyncTaskEvents).values({
            taskId: admitted.taskId,
            sequence: 1,
            event: "sdlc.async.injected_collision",
            detail: "",
            createdAt: t0,
          });
          await assert.rejects(() => tasks.cancelTask(admitted.taskId));
          const [row] = await db.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, admitted.taskId));
          assert.equal(row.status, "queued", "task status rolled back on event-insert failure");
          assert.equal(row.version, 0, "task version rolled back on event-insert failure");
        });

        await t.test("secret canaries are redacted in audit sink lines and persisted event detail", async () => {
          const admitted = await tasks.admitTask({
            parentKey: "audit-redact",
            launchKey: "rd-1",
            idempotencyKey: "rd-1",
            bodyHash: "hash-rd",
            projectId: 1,
            parentAgentId: 1,
            childAgentId: 2,
          });
          assert.equal(admitted.ok, true);

          for (const canary of SECRET_CANARIES) {
            audit.emitAsyncAuditEvent("sdlc.async.canary_check", { note: `leaked ${canary} value` });
          }

          // Write a canary through transitionAsyncTask detail into agent_async_task_events.
          await tasks.runInAsyncTx(async (tx) => {
            const [row] = await tx.select().from(schema.agentAsyncTasks).where(eq(schema.agentAsyncTasks.id, admitted.taskId));
            await tasks.transitionAsyncTask(
              tx,
              row,
              { status: "cancelled", resumeStatus: "pending" },
              "cancelled",
              Date.now(),
              `secret ${SECRET_CANARIES[0]} and ${SECRET_CANARIES[1]}`,
            );
          });

          const persistedEvents = await db
            .select()
            .from(schema.agentAsyncTaskEvents)
            .where(eq(schema.agentAsyncTaskEvents.taskId, admitted.taskId));
          const persistedText = persistedEvents.map((e) => e.detail).join("\n");
          const sinkText = capturedLines.join("\n");

          for (const canary of SECRET_CANARIES) {
            assert.equal(sinkText.includes(canary), false, `audit sink leaked canary: ${canary.slice(0, 12)}`);
            assert.equal(persistedText.includes(canary), false, `event detail leaked canary: ${canary.slice(0, 12)}`);
          }
          assert.ok(persistedText.includes("[redacted]") || !persistedText.includes("sk-proj-"));
        });

        await t.test("audit sink drops unregistered event names and caps field count and value length", () => {
          const before = capturedLines.length;
          audit.emitAsyncAuditEvent("sdlc.other.invalid", { a: "x" });
          audit.emitAsyncAuditEvent("invalid_name", { a: "x" });
          assert.equal(capturedLines.length, before, "unregistered event names dropped");

          const manyFields = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, "v".repeat(800)]));
          audit.emitAsyncAuditEvent("sdlc.async.bounds_check", manyFields);
          const parsed = JSON.parse(capturedLines[capturedLines.length - 1]);
          assert.equal(parsed.event, "sdlc.async.bounds_check");
          assert.equal(Object.keys(parsed).length, 13, "event + at most 12 fields");
          assert.equal(parsed.k0.length, 500, "string values capped at 500 chars");
        });

        await t.test("closed error vocabulary matches known error codes", () => {
          const allowed = new Set(audit.ASYNC_ERROR_CODES);
          for (const code of [
            "disabled",
            "validation",
            "conflict",
            "not_authorized",
            "paused",
            "not_claimable",
            "not_found",
            "deadline",
            "cancelled",
            "stale",
            "executor_failure",
            "unsafe_retry",
            "exhausted",
            "resumption_failed",
          ]) {
            assert.ok(allowed.has(code), `missing closed error code: ${code}`);
          }
        });
      });

      await t.test("static boundary scan: no spawn, fetch, sidecar, chat wiring, or fire-and-forget launch exports", async () => {
        const asyncDir = path.join(root, "src/lib/sdlc-harness/async");
        const files = (await readdir(asyncDir)).filter((f) => f.endsWith(".ts")).sort();
        assert.deepEqual(files, ["audit.ts", "flags.ts", "runner.ts", "tasks.ts"]);

        for (const name of files) {
          const source = await readFile(path.join(asyncDir, name), "utf8");
          assert.doesNotMatch(source, /node:child_process/, `${name}: no child_process`);
          assert.doesNotMatch(source, /\bspawnSync?\s*\(|\bexecSync?\s*\(/, `${name}: no spawn/exec`);
          assert.doesNotMatch(source, /\bfetch\s*\(|globalThis\.fetch/, `${name}: no fetch`);
          assert.doesNotMatch(source, /\bsetInterval\s*\(/, `${name}: no setInterval daemon`);
          assert.doesNotMatch(source, /deepagent-sidecar|enqueueContinuation|agent-swarm|tooling\/executor/, `${name}: no sidecar/chat/executor coupling`);
          assert.doesNotMatch(source, /\.update\s*\(\s*events\b|\.delete\s*\(\s*events\b/, `${name}: no UPDATE/DELETE on events`);
        }

        const forbiddenLaunchExports = ["launchTask", "runBackgroundTask", "dispatchTask", "startWorker", "spawnTask"];
        for (const forbidden of forbiddenLaunchExports) {
          assert.equal(forbidden in tasks, false, `tasks.ts must not export ${forbidden}`);
          assert.equal(forbidden in runner, false, `runner.ts must not export ${forbidden}`);
        }
      });
    } finally {
      audit.setAsyncAuditSink(null);
      delete db.session.options.logger;
    }
  });
});
