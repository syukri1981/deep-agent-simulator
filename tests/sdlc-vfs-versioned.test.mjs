import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";
import { createCompositeBackend } from "@/lib/sdlc-harness/composite-backend";
import { publishArtifactForStaff } from "@/lib/sdlc-harness/publish-artifact";

const flags = { SDLC_VFS_ENABLED: "true", SDLC_VFS_MEMORIES_ENABLED: "true", SDLC_VFS_ARTIFACTS_ENABLED: "true" };
const ranks = ["manager", "officer", "staff", "cto", "manager"];

test("versioned memories and artifacts enforce scope, rank, quotas and staff publish invariants", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => withEnv(flags, async () => {
    await db.insert(schema.agents).values(ranks.map((rank, i) => ({ id: i + 1, rank, name: `Agent ${i + 1}`, title: rank, tier: "employee", room: "office", department: i === 3 ? "" : " Engineering " })));
    await db.insert(schema.projects).values([{ id: 1, code: "PRJ", name: "Project", startDate: "2026-01-01", dueDate: "2026-02-01" }, { id: 2, code: "OTHER", name: "Other", startDate: "2026-01-01", dueDate: "2026-02-01" }]);
    await db.insert(schema.projectMembers).values([1, 2, 3, 4].map((agentId) => ({ projectId: 1, agentId })));
    const open = (id, scope = { type: "project", projectId: 1 }) => createCompositeBackend({ agentId: id, rank: ranks[id - 1], department: "forged", threadId: `thread-${id}`, sessionId: "staff", projectIds: [] }, { memoryScope: scope });
    await t.test("append-only memory and secret masking", async () => {
      const log = t.mock.method(console, "info", () => {});
      const statements = [];
      db.session.options.logger = { logQuery: (sql) => statements.push(sql) };
      const { backend, dispatch } = open(1);
      const path = "/memories/notes";
      const canary = "ghp_TestCanaryDoNotPersist";
      const first = await backend.write(path, JSON.stringify({ token: canary, note: "original" }));
      assert.equal(first.value.version, 1);
      assert.equal((await backend.edit(path, { expectedHash: first.value.contentHash, oldText: "original", newText: "revised" })).value.version, 2);
      for (const id of [2, 3]) {
        assert.equal((await open(id).backend.read(path)).code, "not_found");
        assert.deepEqual((await open(id).backend.grep("/memories", "revised")).value.matches, []);
      }
      assert.match((await open(4).backend.read(path)).value.content, /revised/);
      assert.equal((await open(5).backend.read(path)).code, "denied");
      assert.equal((await open(4, { type: "project_department", projectId: 1 }).backend.read(path)).code, "denied");
      assert.equal((await open(1, { type: "project", projectId: 100 }).backend.read(path)).code, "denied");
      assert.equal((await dispatch("delete", path)).value.version, 3);
      assert.equal((await backend.read(path)).code, "not_found");
      const rows = await db.select().from(schema.agentLongTermMemories).orderBy(schema.agentLongTermMemories.version);
      assert.deepEqual(rows.map(({ version, deleted }) => [version, deleted]), [[1, false], [2, false], [3, true]]);
      for (const row of rows) assert.doesNotMatch(JSON.stringify(row), new RegExp(canary));
      assert.match(rows[0].content, /\[masked\]/);
      assert.doesNotMatch(JSON.stringify(log.mock.calls.map((call) => call.arguments)), new RegExp(canary));
      assert.equal((await backend.write(`/memories/${canary}`, "value")).code, "validation");
      assert.equal((await backend.write("/memories/big", "x".repeat(32769))).code, "quota_exceeded");
      for (let i = 0; i < 20; i++) assert.equal((await backend.write("/memories/versions", "x")).ok, true);
      assert.equal((await backend.write("/memories/versions", "x")).code, "quota_exceeded");
      const personal = open(1, { type: "agent" }).backend;
      for (let i = 0; i < 16; i++) assert.equal((await personal.write(`/memories/b${i}`, "x".repeat(32768))).ok, true);
      assert.equal((await personal.write("/memories/over", "x")).code, "quota_exceeded");
      const tableWrites = statements.filter((sql) => /^(insert|update|delete)\b/i.test(sql) && /agent_long_term_memories/.test(sql));
      assert.equal(tableWrites.length, 39);
      assert.ok(tableWrites.every((sql) => /^insert\b/i.test(sql)));
      delete db.session.options.logger;
      log.mock.restore();
    });
    await t.test("artifact drafts and exactly-once publishing", async () => {
      const path = "/artifacts/PRJ/design/decision.md";
      const { backend } = open(1);
      assert.equal((await open(5).backend.write(path, "outside")).code, "not_found");
      assert.equal((await backend.write("/artifacts/UNKNOWN/design/decision.md", "x")).code, "not_found");
      assert.equal((await backend.write("/artifacts/PRJ/unknown/decision.md", "x")).code, "not_found");
      const write = await backend.write(path, "approved decision");
      assert.equal(write.ok, true, JSON.stringify(write));
      assert.equal((await backend.read(path)).value.content, "approved decision");
      assert.equal((await open(2).backend.read(path)).code, "not_found");
      assert.deepEqual((await open(2).backend.ls("/artifacts/PRJ/design")).value.paths, []);
      assert.equal((await backend.ls("/artifacts/PRJ/design")).value.paths.length, 1);
      const [draft] = await db.select().from(schema.sdlcArtifacts);
      assert.equal((await publishArtifactForStaff(5, 1, draft.id, write.value.contentHash)).ok, false);
      assert.equal((await publishArtifactForStaff(1, 2, draft.id, write.value.contentHash)).ok, false);
      assert.equal((await publishArtifactForStaff(1, 1, draft.id, "0".repeat(64))).ok, false);
      assert.equal((await publishArtifactForStaff(1, 1, draft.id, write.value.contentHash)).ok, true);
      assert.equal((await publishArtifactForStaff(1, 1, draft.id, write.value.contentHash)).ok, false);
      assert.equal((await db.select().from(schema.projectReports)).length, 1);
      assert.equal((await db.select().from(schema.projectActivity)).length, 1);
      assert.equal((await db.select().from(schema.projectPhases)).length, 0);
      const { TOOLS } = await import("@/lib/tooling/registry");
      assert.equal(TOOLS.length, 21);
      assert.equal(TOOLS.some(({ name }) => /artifact|memor/i.test(name)), false);
    });
  }));
});
