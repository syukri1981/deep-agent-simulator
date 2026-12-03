import assert from "node:assert/strict";
import { test } from "node:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withEnv, withTempDir } from "./support/tooling-test-utils.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("CR-3F modules obey §8.6 no-spawn, no-fetch, append-only, and zero governance-writer imports", async () => {
  const crDir = path.join(root, "src/lib/sdlc-harness/cr-graph");
  const files = (await readdir(crDir)).filter((f) => f.endsWith(".ts")).sort();
  assert.deepEqual(files, [
    "audit.ts",
    "contracts.ts",
    "controller.ts",
    "flags.ts",
    "ledger.ts",
    "plan.ts",
    "triage.ts",
    "verify.ts",
  ]);

  for (const name of files) {
    const source = await readFile(path.join(crDir, name), "utf8");
    assert.doesNotMatch(source, /node:child_process/, `${name}: no child_process (§8.6)`);
    assert.doesNotMatch(source, /\bspawnSync?\s*\(|\bexecSync?\s*\(/, `${name}: no spawn/exec (§8.6)`);
    assert.doesNotMatch(source, /\bfetch\s*\(|globalThis\.fetch/, `${name}: no outbound fetch`);
    assert.doesNotMatch(source, /\brequire\s*\(/, `${name}: no dynamic require`);
    assert.doesNotMatch(
      source,
      /\b(?:import|from)\s+[^\n]*(?:project-phase-service|\/finance\b|gates\/ledger|cost\/promote|async\/tasks|app\/actions|deepagents|agent-swarm)/,
      `${name}: no forbidden governance/runtime imports`,
    );
    assert.doesNotMatch(source, /\.update\s*\(\s*crWorkflowEvents|\.delete\s*\(\s*crWorkflowEvents/, `${name}: no UPDATE/DELETE on cr_workflow_events`);
    assert.doesNotMatch(source, /submitDirectToolRequest/, `${name}: never bypasses tool approval queue`);
  }

  // Flag contract & .env.example alignment.
  const flagsSource = await readFile(path.join(crDir, "flags.ts"), "utf8");
  assert.match(flagsSource, /process\.env\.SDLC_CR_DOGFOOD_ENABLED === "true"/);
  const envExample = await readFile(path.join(root, ".env.example"), "utf8");
  assert.match(envExample, /^SDLC_CR_DOGFOOD_ENABLED=false$/m);

  // Frozen 21-tool registry untouched (isolated DATABASE_URL so repo-root ratih.db is never created, F-3D-5).
  await withTempDir(async (dir) => {
    await withEnv({ DATABASE_URL: `file:${path.join(dir, "boundaries.db")}` }, async () => {
      const { TOOLS } = await import("@/lib/tooling/registry");
      assert.equal(TOOLS.length, 21, "21-tool registry remains frozen");
    });
  });
});
