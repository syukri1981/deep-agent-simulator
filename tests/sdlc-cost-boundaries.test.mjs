import assert from "node:assert/strict";
import { test } from "node:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else out.push(full);
  }
  return out;
}

test("cost modules are observational: no spawn, no fetch, no outbound path (§8.1 row 2)", async () => {
  const costDir = path.join(root, "src/lib/sdlc-harness/cost");
  const files = (await walk(costDir)).filter((file) => file.endsWith(".ts"));
  assert.ok(files.length >= 5, "cost modules exist to scan");
  for (const file of files) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /node:child_process/, `${file}: no child_process`);
    assert.doesNotMatch(source, /\bspawnSync?\s*\(|\bexecSync?\s*\(/, `${file}: no spawn/exec`);
    assert.doesNotMatch(source, /\bfetch\s*\(|globalThis\.fetch/, `${file}: no fetch`);
    assert.doesNotMatch(source, /require\s*\(/, `${file}: no require`);
  }
});

test("cost ledger never rewrites rows and ai_calls provider columns stay read-only", async () => {
  const costDir = path.join(root, "src/lib/sdlc-harness/cost");
  for (const file of await walk(costDir)) {
    if (!file.endsWith(".ts")) continue;
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /\.update\s*\(/, `${file}: no UPDATE`);
    assert.doesNotMatch(source, /\.delete\s*\(/, `${file}: no DELETE`);
  }

  // The ai_calls contract: provider-reported columns exist and no estimate/cost column
  // was ever added to that table (additive schema lives in model_pricing/postings only).
  const schemaSource = await readFile(path.join(root, "src/db/schema.ts"), "utf8");
  const start = schemaSource.indexOf("export const aiCalls = sqliteTable");
  assert.ok(start > 0);
  const end = schemaSource.indexOf("export const agentCostPostings", start);
  const block = schemaSource.slice(start, end);
  for (const column of ["inputTokens", "outputTokens", "totalTokens", "usageSource"]) {
    assert.ok(block.includes(column), `ai_calls keeps ${column}`);
  }
  assert.doesNotMatch(
    block,
    /:\s*(integer|text|boolean|real)\(\s*"[^"]*(estimate|budget|cost|minor)[^"]*"/i,
    "no cost-estimate column on ai_calls",
  );
  // The migration that grew ai_calls is ADD-only (checked against every migration file).
  const drizzleDir = path.join(root, "drizzle");
  for (const dir of await readdir(drizzleDir)) {
    const migration = await readFile(path.join(drizzleDir, dir, "migration.sql"), "utf8").catch(() => null);
    if (!migration || !migration.includes("`ai_calls`")) continue;
    const rewritten = migration
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => /alter\s+table\s+`ai_calls`/i.test(statement))
      .filter((statement) => !/^alter\s+table\s+`ai_calls`\s+add\b/i.test(statement));
    assert.deepEqual(rewritten, [], `only ADD COLUMN touches ai_calls (${dir})`);
  }
});

test("the breaker uses 3C's pause/resume exports and nothing else (R10, §8.1 row 5)", async () => {
  const files = (await walk(path.join(root, "src"))).filter((file) => file.endsWith(".ts"));
  const pauseCallers = [];
  const resumeCallers = [];
  const controlReferences = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    if (/pauseBackgroundTasks\s*\(/.test(source)) pauseCallers.push(path.relative(root, file));
    if (/resumeBackgroundTasks\s*\(/.test(source)) resumeCallers.push(path.relative(root, file));
    if (source.includes("__sdlc_async_pause_control__")) controlReferences.push(path.relative(root, file));
  }
  assert.deepEqual(pauseCallers.sort(), [
    "src/lib/sdlc-harness/async/tasks.ts",
    "src/lib/sdlc-harness/cost/budget.ts",
  ], "single pause path: definition in 3C, one caller in the breaker");
  assert.deepEqual(resumeCallers.sort(), [
    "src/lib/sdlc-harness/async/tasks.ts",
    "src/lib/sdlc-harness/cost/budget.ts",
  ], "single resume path: definition in 3C, one caller in the breaker");
  assert.deepEqual(controlReferences, ["src/lib/sdlc-harness/async/tasks.ts"], "the control sentinel is private to 3C");
});

test("cost flags are exact-literal, default false, and documented (R4, D-E1…D-E10)", async () => {
  const flagsSource = await readFile(path.join(root, "src/lib/sdlc-harness/cost/flags.ts"), "utf8");
  assert.match(flagsSource, /process\.env\.SDLC_MODEL_COST_ENABLED === "true"/);
  assert.match(flagsSource, /process\.env\.SDLC_COST_BUDGETS_ENABLED === "true"/);

  const envExample = await readFile(path.join(root, ".env.example"), "utf8");
  assert.match(envExample, /^SDLC_MODEL_COST_ENABLED=false$/m);
  assert.match(envExample, /^SDLC_COST_BUDGETS_ENABLED=false$/m);

  const readme = await readFile(path.join(root, "README.md"), "utf8");
  assert.ok(readme.includes("SDLC_MODEL_COST_ENABLED"), "README documents the master flag");
  assert.ok(readme.includes("SDLC_COST_BUDGETS_ENABLED"), "README documents the budgets flag");
});

test("3E staff actions exist as session-gated server actions with no UI import", async () => {
  const actionsSource = await readFile(path.join(root, "src/app/actions.ts"), "utf8");
  for (const name of ["resumeCostBreakerAction", "promoteCostPostingAction"]) {
    const start = actionsSource.indexOf(`export async function ${name}`);
    assert.ok(start > 0, `${name} exists`);
    const body = actionsSource.slice(start, start + 2_400);
    assert.match(body, /await requireStaffAccess\(\)/, `${name} requires staff access`);
    assert.match(body, /access\.mode !== "session"/, `${name} refuses non-session mode`);
  }
  // No UI surface: no client component imports either action.
  const clientFiles = (await walk(path.join(root, "src/app"))).filter((file) => file.endsWith(".tsx"));
  for (const file of clientFiles) {
    const source = await readFile(file, "utf8");
    if (!source.includes('"use client"')) continue;
    assert.ok(!source.includes("resumeCostBreakerAction"), `${file} must not wire resumeCostBreakerAction`);
    assert.ok(!source.includes("promoteCostPostingAction"), `${file} must not wire promoteCostPostingAction`);
  }
});
