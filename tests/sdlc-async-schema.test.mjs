import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { withScratchDatabase } from "./support/tooling-test-utils.mjs";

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
