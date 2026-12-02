import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";
import { createCompositeBackend } from "@/lib/sdlc-harness/composite-backend";
import { parseVirtualPath } from "@/lib/sdlc-harness/virtual-path";

const principal = { agentId: 1, rank: "staff", department: "", threadId: "thread-1", sessionId: "session-1", projectIds: [] };

test("virtual paths route by segment and never decode", () => {
  for (const mount of ["scratch", "contexts", "toolspace", "skills", "artifacts", "memories"]) {
    assert.deepEqual(parseVirtualPath(`/${mount}/x`), { mount, relativePath: "x" });
  }
  for (const input of ["/", "/scratchy/x", "/scratch/..", "/scratch/.", "/scratch/a//b", "/scratch/a\\b", "/scratch/a\0", "/scratch/NUL.txt", "/scratch/foo ", "/scratch/.tooling-x", `/scratch/${"x".repeat(65)}`, `/scratch${"/a".repeat(8)}`]) {
    assert.equal(parseVirtualPath(input), null, input);
  }
  assert.equal(parseVirtualPath("/scratch/%2e%2e").relativePath, "%2e%2e");
  assert.deepEqual(parseVirtualPath("/scratch/e\u0301"), parseVirtualPath("/scratch/é"));
});

test("nonliteral master flag returns disabled", () => withEnv({ SDLC_VFS_ENABLED: "1", SDLC_VFS_SCRATCH_ENABLED: "true" }, () => {
  assert.equal(createCompositeBackend(principal).code, "disabled");
}));

test("scratch lifecycle, context rank scope, and governed toolspace reads", () => withScratchDatabase(async ({ db, schema, toolspace, root }) => {
  const makeAgent = (id, rank, isRetired = false) => ({ id, name: rank, rank, title: rank, tier: "employee", room: "office", isRetired });
  await db.insert(schema.agents).values([makeAgent(1, "staff"), makeAgent(2, "manager"), makeAgent(3, "cto"), makeAgent(4, "staff", true)]);
  await db.insert(schema.contextDocuments).values([{ id: 1, title: "Staff", audience: "staff", body: "visible" }, { id: 2, title: "Manager", audience: "manager", body: "restricted" }]);
  await writeFile(join(toolspace, "safe.txt"), "safe");
  await writeFile(join(root, "outside.txt"), "outside secret");
  await symlink(join(root, "outside.txt"), join(toolspace, "link.txt"));
  await withEnv({ SDLC_VFS_ENABLED: "true", SDLC_VFS_SCRATCH_ENABLED: "true", SDLC_VFS_CONTEXTS_ENABLED: "true", SDLC_VFS_TOOLSPACE_READ_ENABLED: "true", TOOL_FILES_ENABLED: "1" }, async () => {
    const open = (overrides) => createCompositeBackend({ ...principal, ...overrides }, { toolRoot: toolspace });
    const { backend, dispatch } = open();
    const written = await backend.write("/scratch/log", "alpha");
    assert.equal(written.ok, true, JSON.stringify(written));
    assert.equal((await backend.read("/scratch/log")).value.content, "alpha");
    assert.equal((await open({ threadId: "other" }).backend.read("/scratch/log")).code, "not_found");
    assert.equal((await backend.edit("/scratch/log", { expectedHash: "stale", oldText: "alpha", newText: "beta" })).code, "conflict");
    assert.equal((await backend.edit("/scratch/log", { expectedHash: written.value.contentHash, oldText: "alpha", newText: "beta" })).ok, true);
    assert.equal((await backend.write("/scratch/large", "a".repeat(65537))).code, "quota");
    const byteBudget = open({ threadId: "budget" }).backend;
    for (let i = 0; i < 16; i++) assert.equal((await byteBudget.write(`/scratch/b${i}`, "a".repeat(65536))).ok, true);
    assert.equal((await byteBudget.write("/scratch/overflow", "a")).code, "quota");
    const pathBudget = open({ threadId: "paths" }).backend;
    for (let i = 0; i < 256; i++) assert.equal((await pathBudget.write(`/scratch/p${i}`, "a")).ok, true);
    assert.equal((await pathBudget.write("/scratch/overflow", "a")).code, "quota");
    await db.update(schema.agentScratchFiles).set({ expiresAt: 0 });
    assert.equal((await backend.read("/scratch/log")).code, "not_found");
    assert.equal((await backend.write("/scratch/next", "ok")).ok, true);
    assert.equal((await db.select().from(schema.agentScratchFiles)).length, 210);
    assert.equal((await backend.read("/contexts/manager-2.md")).code, "not_found");
    assert.deepEqual((await backend.grep("/contexts", "restricted")).value.matches, []);
    assert.deepEqual((await backend.glob("/contexts", "*.md")).value.paths, ["staff-1.md"]);
    for (const [agentId, rank] of [[2, "manager"], [3, "cto"]]) {
      assert.equal((await open({ agentId, rank }).backend.read("/contexts/manager-2.md")).value.content, "restricted");
    }
    for (const override of [{ agentId: 999 }, { agentId: 4 }, { rank: "bogus" }, { threadId: "" }]) {
      assert.equal((await open(override).backend.read("/scratch/log")).code, "denied");
    }
    assert.equal((await backend.read("/toolspace/safe.txt")).value.content, "safe");
    assert.equal((await backend.read("/toolspace/link.txt")).ok, false);
    assert.equal((await createCompositeBackend(principal, { toolRoot: root }).backend.read("/toolspace/safe.txt")).code, "denied");
    assert.equal((await backend.write("/toolspace/safe.txt", "unsafe")).code, "use_governed_tool");
    assert.equal((await dispatch("delete", "/toolspace/safe.txt")).code, "use_governed_tool");
    assert.equal((await dispatch("execute", "/scratch/log")).code, "unsupported_operation");
    assert.equal((await dispatch("delete", "/scratch/log")).code, "unsupported_operation");
    assert.equal((await backend.read("/toolspace/safe.txt")).value.content, "safe");
    for (const mount of ["memories", "artifacts", "skills"]) assert.equal((await backend.read(`/${mount}/x`)).code, "disabled");
  });
}));
