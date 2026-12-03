import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(absolute)));
    else if (/\.tsx?$/.test(entry.name)) files.push(absolute);
  }
  return files;
}

test("no advisory, gate, or model module reaches the phase writer", async () => {
  const gateFiles = await sourceFiles(path.join(root, "src/lib/sdlc-harness/gates"));
  for (const file of gateFiles) {
    const source = await readFile(file, "utf8");
    assert.ok(!/project-phase-service|writeProjectPhaseStatus/.test(source), `${path.relative(root, file)} must not reach the writer`);
  }
  for (const relative of [
    "src/lib/poc-approval-review.ts",
    "src/lib/sdlc-harness/delegation/reports.ts",
    "src/lib/sdlc-harness/delegation/reports-reviewers.ts",
    "src/lib/sdlc-harness/gates/review.ts",
  ]) {
    const source = await readFile(path.join(root, relative), "utf8");
    assert.ok(!/project-phase-service|writeProjectPhaseStatus/.test(source), `${relative} must not reach the writer`);
  }
});

test("only the staff action and approval-required tool adapter call the writer", async () => {
  const callers = [];
  for (const file of await sourceFiles(path.join(root, "src"))) {
    const source = await readFile(file, "utf8");
    if (/writeProjectPhaseStatus\(/.test(source)) callers.push(path.relative(root, file));
  }
  assert.deepEqual(callers.sort(), [
    "src/app/actions.ts",
    "src/lib/project-phase-service.ts",
    "src/lib/tooling/adapters/database.ts",
  ]);
  const adapter = await readFile(path.join(root, "src/lib/tooling/adapters/database.ts"), "utf8");
  const entry = adapter.slice(adapter.indexOf('name: "db.phases.update"'));
  assert.match(entry.slice(0, 400), /approval: "required"/);
});

test("advisory labeling is opt-in so the flag-off legacy panel is unchanged", async () => {
  const component = await readFile(path.join(root, "src/components/tool-approvals/PocAdvisoryReviews.tsx"), "utf8");
  assert.match(component, /gateLabeled = false/);
  assert.match(component, /Advisory — not approval/);
  const panel = await readFile(path.join(root, "src/components/dashboard/ProjectLifecyclePanel.tsx"), "utf8");
  assert.match(panel, /phaseGatesEnabled = false/);
  assert.match(panel, /gateLabeled=\{phaseGatesEnabled\}/);
});
