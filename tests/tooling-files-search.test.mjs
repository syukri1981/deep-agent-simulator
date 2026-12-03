import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";
import { FILE_TOOLS } from "@/lib/tooling/adapters/files";
import { decide } from "@/lib/tooling/policy";

const sha = (value) => createHash("sha256").update(value, "utf8").digest("hex");

function getTool(name) {
  const tool = FILE_TOOLS.find((candidate) => candidate.name === name);
  assert.ok(tool, `tool ${name} is registered`);
  return tool;
}

async function runTool(name, rawArgs, toolRoot) {
  const tool = getTool(name);
  const parsed = tool.parseInput(rawArgs);
  return tool.execute(parsed, {
    principal: { agentId: 1, source: "ai" },
    requestId: "test-request",
    correlationId: "test-correlation",
    toolRoot,
  });
}

async function expectCategory(promise, category) {
  await assert.rejects(promise, (error) => error && error.category === category);
}

async function expectInvalid(promise) {
  await assert.rejects(promise, (error) => error && error.name === "InvalidToolArgumentError");
}

async function withToolspace(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), "kirin-files-search-"));
  try {
    await withEnv({ TOOL_FILES_ENABLED: "1", TOOLSPACE_ROOT: root }, () => run(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("AC-A2 files.read_range returns a bounded 1-based window with hash and truncation", async () => {
  await withToolspace(async (root) => {
    const body = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join("\n") + "\n";
    await writeFile(path.join(root, "notes.txt"), body);

    const result = await runTool("files.read_range", { path: "notes.txt", offset: 3, limit: 4 }, root);
    assert.equal(result.content, "line 3\nline 4\nline 5\nline 6");
    assert.equal(result.startLine, 3);
    assert.equal(result.endLine, 6);
    assert.equal(result.totalLines, 10);
    assert.equal(result.truncated, true);
    assert.equal(result.contentHash, sha(body));
    assert.equal(result.bytes, Buffer.byteLength(result.content, "utf8"));

    const tail = await runTool("files.read_range", { path: "notes.txt", offset: 9, limit: 200 }, root);
    assert.equal(tail.endLine, 10);
    assert.equal(tail.truncated, false);

    const beyond = await runTool("files.read_range", { path: "notes.txt", offset: 50 }, root);
    assert.equal(beyond.content, "");
    assert.equal(beyond.totalLines, 10);

    await expectInvalid(runTool("files.read_range", { path: "notes.txt", offset: 0 }, root));
    await expectInvalid(runTool("files.read_range", { path: "notes.txt", offset: 1, limit: 2001 }, root));
  });
});

test("AC-A2 files.read_range refuses binary, non-UTF-8 and oversized files", async () => {
  await withToolspace(async (root) => {
    await writeFile(path.join(root, "bin.dat"), Buffer.from([0x61, 0x00, 0x62]));
    await expectCategory(runTool("files.read_range", { path: "bin.dat" }, root), "validation");
    await writeFile(path.join(root, "bad.txt"), Buffer.from([0xff, 0xfe, 0x61]));
    await expectCategory(runTool("files.read_range", { path: "bad.txt" }, root), "validation");
    await writeFile(path.join(root, "big.txt"), "x".repeat(60_000));
    await expectCategory(runTool("files.read_range", { path: "big.txt" }, root), "validation");
  });
});

test("AC-A3 files.glob and files.grep skip symlinks and reserved locations", async () => {
  await withToolspace(async (root) => {
    await mkdir(path.join(root, "docs"));
    await writeFile(path.join(root, "docs", "a.md"), "hello world\n");
    await writeFile(path.join(root, "docs", "b.txt"), "hello there\n");
    await writeFile(path.join(root, "top.md"), "hello top\n");
    await mkdir(path.join(root, ".git"));
    await writeFile(path.join(root, ".git", "config"), "hello git\n");
    await mkdir(path.join(root, ".trash"));
    await writeFile(path.join(root, ".trash", "old.md"), "hello trash\n");
    await mkdir(path.join(root, ".tooling-locks"));
    await writeFile(path.join(root, ".tooling-locks", "x.lock"), "hello lock\n");
    await symlink(path.join(root, "docs", "a.md"), path.join(root, "link.md"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "kirin-outside-"));
    try {
      await writeFile(path.join(outside, "secret.txt"), "hello secret\n");
      await symlink(path.join(outside, "secret.txt"), path.join(root, "escape.md"));

      const globbed = await runTool("files.glob", { pattern: "**/*.md" }, root);
      const paths = globbed.entries.map((entry) => entry.path);
      assert.ok(paths.includes("docs/a.md"));
      assert.ok(paths.includes("top.md"));
      assert.ok(!paths.some((entry) => entry.startsWith(".git") || entry.startsWith(".trash") || entry.startsWith(".tooling-")));
      assert.ok(!paths.includes("link.md"), "symlink is not followed");
      assert.ok(!paths.includes("escape.md"), "escaping symlink is not followed");

      const grepped = await runTool("files.grep", { pattern: "hello" }, root);
      const matchedPaths = grepped.matches.map((match) => match.path);
      assert.ok(matchedPaths.includes("docs/a.md"));
      assert.ok(!matchedPaths.includes("escape.md"));
      assert.ok(!matchedPaths.some((entry) => entry.startsWith(".git") || entry.startsWith(".trash")));
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test("AC-A3 files.glob and files.grep honour the 5000-entry scan cap and report truncation", async () => {
  await withToolspace(async (root) => {
    const writes = [];
    for (let index = 0; index < 6000; index += 1) {
      writes.push(writeFile(path.join(root, `f${index}.txt`), "needle\n"));
      if (writes.length >= 500) await Promise.all(writes.splice(0));
    }
    await Promise.all(writes);

    const globbed = await runTool("files.glob", { pattern: "*.txt", limit: 200 }, root);
    assert.equal(globbed.truncated, true);
    assert.ok(globbed.entries.length <= 200);

    const grepped = await runTool("files.grep", { pattern: "needle", maxMatches: 500 }, root);
    assert.equal(grepped.truncated, true);
    assert.ok(grepped.matches.length <= 500);
  });
});

test("AC-A4 files.grep matches literals only and spawns no child process", async () => {
  await withToolspace(async (root) => {
    await writeFile(path.join(root, "lit.txt"), "a.b literal\naxb other\naXb third\n");
    const result = await runTool("files.grep", { pattern: "a.b" }, root);
    assert.equal(result.matches.length, 1);
    assert.equal(result.matches[0].line, 1);
    assert.equal(result.matches[0].path, "lit.txt");

    // The search is in-process by construction: the adapter must not spawn processes.
    const source = await readFile(new URL("../src/lib/tooling/adapters/files.ts", import.meta.url), "utf8");
    assert.ok(!/child_process|spawn|execFile|execSync/.test(source));
  });
});

test("AC-A5 files.edit enforces expectedHash, occurrence rules and atomicity", async () => {
  await withToolspace(async (root) => {
    const original = "alpha beta alpha\n";
    await writeFile(path.join(root, "doc.txt"), original);
    const hash = sha(original);

    await expectInvalid(runTool("files.edit", { path: "doc.txt", oldText: "beta", newText: "gamma" }, root));
    await expectCategory(
      runTool("files.edit", { path: "doc.txt", oldText: "beta", newText: "gamma", expectedHash: "0".repeat(64) }, root),
      "conflict",
    );
    await expectCategory(
      runTool("files.edit", { path: "doc.txt", oldText: "missing", newText: "x", expectedHash: hash }, root),
      "conflict",
    );
    await expectCategory(
      runTool("files.edit", { path: "doc.txt", oldText: "alpha", newText: "omega", expectedHash: hash }, root),
      "conflict",
    );
    assert.equal(await readFile(path.join(root, "doc.txt"), "utf8"), original);

    const edited = await runTool(
      "files.edit",
      { path: "doc.txt", oldText: "beta", newText: "gamma", expectedHash: hash },
      root,
    );
    assert.equal(edited.occurrences, 1);
    assert.equal(await readFile(path.join(root, "doc.txt"), "utf8"), "alpha gamma alpha\n");
    assert.equal(edited.contentHash, sha("alpha gamma alpha\n"));

    const editedAll = await runTool(
      "files.edit",
      { path: "doc.txt", oldText: "alpha", newText: "omega", expectedHash: edited.contentHash, replaceAll: true },
      root,
    );
    assert.equal(editedAll.occurrences, 2);
    assert.equal(await readFile(path.join(root, "doc.txt"), "utf8"), "omega gamma omega\n");
  });
});

test("AC-A5 concurrent files.edit writers: exactly one wins", async () => {
  await withToolspace(async (root) => {
    const original = "start\n";
    await writeFile(path.join(root, "race.txt"), original);
    const hash = sha(original);
    const attempt = (text) =>
      runTool("files.edit", { path: "race.txt", oldText: "start", newText: text, expectedHash: hash }, root);
    const results = await Promise.allSettled([attempt("first"), attempt("second")]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.category, "conflict");
    const final = await readFile(path.join(root, "race.txt"), "utf8");
    assert.ok(final === "first\n" || final === "second\n");
  });
});

test("AC-A6 files.edit is write/required and policy demands approval; reads do not", async () => {
  await withEnv({ TOOL_HARNESS_ENABLED: "1", TOOL_FILES_ENABLED: "1" }, async () => {
    const principal = { agentId: 7, source: "ai" };
    const edit = getTool("files.edit");
    assert.equal(edit.risk, "write");
    assert.equal(edit.approval, "required");
    const decision = decide(edit, principal, {});
    assert.equal(decision.allowed, true);
    assert.equal(decision.requiresApproval, true);
    for (const name of ["files.read_range", "files.glob", "files.grep"]) {
      const tool = getTool(name);
      assert.equal(tool.risk, "read");
      assert.equal(tool.approval, "never");
      assert.equal(decide(tool, principal, {}).requiresApproval, false);
    }
  });
});

test("AC-A6 files.edit queues for approval and does not write before a decision", { timeout: 180_000 }, async () => {
  await withScratchDatabase(async ({ db, schema, toolspace }) => {
    const [requester] = await db
      .insert(schema.agents)
      .values({ name: "Edit Requester", title: "Requester Bot", tier: "employee", rank: "staff", room: "test" })
      .returning();
    const original = "before\n";
    await writeFile(path.join(toolspace, "queued.txt"), original);
    await withEnv({ TOOL_HARNESS_ENABLED: "1", TOOL_FILES_ENABLED: "1" }, async () => {
      const orchestrator = await import("@/lib/tooling/orchestrator");
      const result = await orchestrator.submitToolRequest({
        toolName: "files.edit",
        toolVersion: 1,
        arguments: { path: "queued.txt", oldText: "before", newText: "after", expectedHash: sha(original) },
        principal: { agentId: requester.id, source: "ai" },
        source: "ai",
        idempotencyKey: "cr2a-files-edit-approval",
      });
      assert.equal(result.ok, true);
      assert.equal(result.data.status, "awaiting_approval");
      assert.equal(result.data.requiresApproval, true);
      assert.equal(await readFile(path.join(toolspace, "queued.txt"), "utf8"), original);
    });
  });
});

test("AC-A7 files.edit approval preview shows a bounded diff and the expected hash", async () => {
  await withToolspace(async (root) => {
    const original = "line one\nline two\nline three\n";
    await writeFile(path.join(root, "preview.txt"), original);
    await withEnv({ DATABASE_URL: `file:${path.join(root, "preview.db")}` }, async () => {
      const { buildApprovalPreview } = await import("@/lib/tooling/approval-preview");
      const preview = await buildApprovalPreview({
        toolName: "files.edit",
        argumentsJson: {
          path: "preview.txt",
          oldText: "line two",
          newText: "line TWO",
          expectedHash: sha(original),
          replaceAll: false,
        },
      });
      assert.equal(preview.unavailable, null);
      const text = preview.lines.join("\n");
      assert.match(text, /expected:/);
      assert.match(text, /line two/);
      assert.match(text, /line TWO/);
      assert.match(text, /--- current/);
      assert.match(text, /\+\+\+ proposed/);

      const missing = await buildApprovalPreview({
        toolName: "files.edit",
        argumentsJson: { path: "nope.txt", oldText: "a", newText: "b", expectedHash: sha("a") },
      });
      assert.ok(missing.unavailable);
      assert.match(missing.unavailable, /could not be read/);
    });
  });
});

test("AC-A8 all four tools refuse traversal, absolute, reserved and symlinked paths", async () => {
  await withToolspace(async (root) => {
    await writeFile(path.join(root, "ok.txt"), "ok\n");
    const badPaths = ["../escape", "/absolute", "a\\b", "a/./b", "a//b", "CON", ".git/config", ".trash/x", ".tooling-locks/x", "a b"];
    for (const bad of badPaths) {
      await expectInvalid(runTool("files.read_range", { path: bad }, root));
      await expectInvalid(runTool("files.glob", { pattern: "*.txt", path: bad }, root));
      await expectInvalid(runTool("files.grep", { pattern: "x", path: bad }, root));
      await expectInvalid(
        runTool("files.edit", { path: bad, oldText: "a", newText: "b", expectedHash: "0".repeat(64) }, root),
      );
    }
    const outside = await mkdtemp(path.join(os.tmpdir(), "kirin-outside-"));
    try {
      await writeFile(path.join(outside, "secret.txt"), "secret\n");
      await symlink(outside, path.join(root, "linkdir"));
      await expectCategory(runTool("files.read_range", { path: "linkdir/secret.txt" }, root), "denied");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test("AC-A9 all four tools are denied when TOOL_FILES_ENABLED is not exactly 1", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "kirin-files-gate-"));
  try {
    await writeFile(path.join(root, "ok.txt"), "ok\n");
    for (const value of [undefined, "0", "true", ""]) {
      await withEnv({ TOOL_FILES_ENABLED: value, TOOLSPACE_ROOT: root }, async () => {
        await expectCategory(runTool("files.read_range", { path: "ok.txt" }, root), "denied");
        await expectCategory(runTool("files.glob", { pattern: "*.txt" }, root), "denied");
        await expectCategory(runTool("files.grep", { pattern: "ok" }, root), "denied");
        await expectCategory(
          runTool("files.edit", { path: "ok.txt", oldText: "ok", newText: "no", expectedHash: sha("ok\n") }, root),
          "denied",
        );
      });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
