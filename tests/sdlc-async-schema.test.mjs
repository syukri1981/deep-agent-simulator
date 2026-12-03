import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@libsql/client";
import { withScratchDatabase, withTempDir } from "./support/tooling-test-utils.mjs";

test("async ledger migration is additive, repeatable and enforces task/event keys", async () => {
  await withScratchDatabase(async ({ db, schema, databaseUrl }) => {
    const env = { ...process.env, DATABASE_URL: databaseUrl };
    delete env.TURSO_DATABASE_URL;
    delete env.TURSO_AUTH_TOKEN;
    delete env.DATABASE_AUTH_TOKEN;
    const again = spawnSync("npm", ["run", "db:migrate"], { env, encoding: "utf8", timeout: 120000 });
    assert.equal(again.status, 0, again.stderr || again.stdout);
    const task = { id: "task-1", parentKey: "parent-1", launchKey: "launch-1", idempotencyKey: "key-1", bodyHash: "hash", status: "queued", deadlineAt: 1000, createdAt: 1, updatedAt: 1 };
    await db.insert(schema.agentAsyncTasks).values(task);
    await assert.rejects(() => db.insert(schema.agentAsyncTasks).values({ ...task, id: "task-2", idempotencyKey: "key-2" }));
    await assert.rejects(() => db.insert(schema.agentAsyncTasks).values({ ...task, id: "task-2", launchKey: "launch-2" }));
    await db.insert(schema.agentAsyncTaskEvents).values({ taskId: task.id, sequence: 0, event: "sdlc.async.created", createdAt: 1 });
    await assert.rejects(() => db.insert(schema.agentAsyncTaskEvents).values({ taskId: task.id, sequence: 0, event: "sdlc.async.created", createdAt: 1 }));
    assert.equal((await db.select().from(schema.agentAsyncTasks)).length, 1);
    assert.equal((await db.select().from(schema.agentAsyncTaskEvents)).length, 1);
  });
});

test("WP-C1 compatibility: flag-off works when async tables are absent and SQLite backup/restore preserves rows", async () => {
  await withScratchDatabase(async ({ databaseUrl }) => {
    await withTempDir(async (dir) => {
      const sourcePath = databaseUrl.replace(/^file:/, "");

      // 1. Backup & restore smoke on a clean SQLite copy (checkpoint WAL first so a single-file backup is self-consistent).
      const livePath = path.join(dir, "live.db");
      const backupPath = path.join(dir, "backup.db");
      const restoredPath = path.join(dir, "restored.db");
      await copyFile(sourcePath, livePath);

      const liveClient = createClient({ url: `file:${livePath}` });
      try {
        await liveClient.execute("INSERT INTO agents (id, name, title, rank, tier, room) VALUES (91, 'Backup Agent', 'Staff', 'staff', 'employee', 'office')");
        await liveClient.execute(
          "INSERT INTO agent_async_tasks (id, kind, parent_key, launch_key, idempotency_key, body_hash, status, deadline_at, created_at, updated_at) VALUES ('bk-1', 'task', 'p', 'l-bk', 'i-bk', 'h-bk', 'queued', 9999999999999, 1, 1)",
        );
        await liveClient.execute(
          "INSERT INTO agent_async_task_events (task_id, sequence, event, detail, created_at) VALUES ('bk-1', 0, 'sdlc.async.created', '', 1)",
        );
        await liveClient.execute("PRAGMA wal_checkpoint(TRUNCATE)");
      } finally {
        liveClient.close();
      }

      await copyFile(livePath, backupPath);

      // Simulate post-backup loss on live copy.
      const mutClient = createClient({ url: `file:${livePath}` });
      try {
        await mutClient.execute("DELETE FROM agent_async_task_events WHERE task_id = 'bk-1'");
        await mutClient.execute("DELETE FROM agent_async_tasks WHERE id = 'bk-1'");
        await mutClient.execute("DELETE FROM agents WHERE id = 91");
      } finally {
        mutClient.close();
      }

      // Restore from backup and assert exact rows return intact.
      await copyFile(backupPath, restoredPath);
      const restoredClient = createClient({ url: `file:${restoredPath}` });
      try {
        const restoredAgents = await restoredClient.execute("SELECT id, name FROM agents WHERE id = 91");
        const restoredTasks = await restoredClient.execute("SELECT id, status FROM agent_async_tasks WHERE id = 'bk-1'");
        const restoredEvents = await restoredClient.execute("SELECT task_id, event FROM agent_async_task_events WHERE task_id = 'bk-1'");
        assert.equal(restoredAgents.rows.length, 1);
        assert.equal(restoredTasks.rows.length, 1);
        assert.equal(restoredEvents.rows.length, 1);
      } finally {
        restoredClient.close();
      }

      // 2. New-code / old-schema compatibility: drop async tables and verify off-flag code runs with zero errors.
      const oldSchemaPath = path.join(dir, "old-schema.db");
      await copyFile(sourcePath, oldSchemaPath);
      const oldClient = createClient({ url: `file:${oldSchemaPath}` });
      try {
        await oldClient.execute("DROP TABLE IF EXISTS agent_async_task_events");
        await oldClient.execute("DROP TABLE IF EXISTS agent_async_tasks");
        const checkTables = await oldClient.execute(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agent_async_tasks', 'agent_async_task_events')",
        );
        assert.equal(checkTables.rows.length, 0, "async tables removed to simulate pre-3C schema");
      } finally {
        oldClient.close();
      }

      const env = { ...process.env, DATABASE_URL: `file:${oldSchemaPath}` };
      delete env.TURSO_DATABASE_URL;
      delete env.TURSO_AUTH_TOKEN;
      delete env.DATABASE_AUTH_TOKEN;
      delete env.SDLC_ASYNC_TASKS_ENABLED;
      delete env.SDLC_DELEGATION_ENABLED;

      const probe = spawnSync(
        process.execPath,
        [
          "--conditions=react-server",
          "--import",
          "./scripts/register-app-loader.mjs",
          "-e",
          `
            import assert from "node:assert/strict";
            const { db } = await import("@/db");
            const { agents } = await import("@/db/schema");
            const tasks = await import("@/lib/sdlc-harness/async/tasks");
            const runner = await import("@/lib/sdlc-harness/async/runner");
            await db.select().from(agents).limit(1);
            assert.deepEqual(await tasks.admitTask({ parentKey: "p", launchKey: "l", idempotencyKey: "i", bodyHash: "h", projectId: 1, parentAgentId: 1, childAgentId: 2 }), { ok: false, code: "disabled" });
            assert.deepEqual(await tasks.claimTask("x"), { ok: false, code: "disabled" });
            assert.deepEqual(await runner.reconcileExpiredClaimsWithPolicy(), { reclaimed: 0, deadLettered: 0 });
            assert.deepEqual(await runner.consumePendingResumptions(async () => ({ applied: true })), { resumed: 0, failed: 0 });
            console.log("OLD_SCHEMA_FLAG_OFF_OK");
          `,
        ],
        { env, encoding: "utf8", timeout: 60_000 },
      );
      assert.equal(probe.status, 0, probe.stderr || probe.stdout);
      assert.match(probe.stdout, /OLD_SCHEMA_FLAG_OFF_OK/);
    }, "radof-async-compat-");
  });
});
