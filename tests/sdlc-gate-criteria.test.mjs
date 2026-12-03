import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GATE_VERDICTS, SDLC_PHASES, phaseMeta } from "@/lib/sdlc";
import { GATE_CRITERIA, GATE_CRITERIA_METHOD, criteriaForPhase, isGatePhase } from "@/lib/sdlc-harness/gates/criteria";

const root = fileURLToPath(new URL("../", import.meta.url));
const reviewFocus = {
  planning: "Is the scope small enough to deliver, and does the plan name its risks?",
  analysis: "Are the requirements complete, testable and agreed by the sponsor?",
  design: "Does the design meet the requirements without adding unnecessary parts?",
  coding: "Is the code complete against the design, and is anything silently blocked?",
  testing: "Do the test results support a release decision, and who signs it off?",
  deployment: "Is the release reversible, observed and communicated to its users?",
  maintenance: "Are the fixes reaching production, and is the cost of ownership known?",
};

test("typed criteria cover all seven phases and preserve reviewFocus verbatim", () => {
  assert.equal(SDLC_PHASES.length, 7);
  assert.equal(GATE_CRITERIA_METHOD, "ratih-phase-gate-criteria.v1");
  for (const phase of SDLC_PHASES) {
    const criteria = criteriaForPhase(phase.key);
    assert.ok(criteria.length >= 4);
    assert.equal(phase.reviewFocus, reviewFocus[phase.key]);
    assert.equal(criteria[0].reviewFocus, phaseMeta(phase.key).reviewFocus);
    assert.ok(criteria.some((criterion) => criterion.id === `${phase.key}.verification-verdict`));
    assert.ok(criteria.some((criterion) => criterion.id === `${phase.key}.staff-decision` && criterion.mode === "human"));
    assert.ok(criteria.some((criterion) => criterion.id === `${phase.key}.deliverable-published` && criterion.mode === "deterministic"));
    assert.equal(isGatePhase(phase.key), true);
    const verdict = criteria.find((criterion) => criterion.id === `${phase.key}.verification-verdict`);
    assert.deepEqual([...verdict.blockingVerdicts].sort(), [...GATE_VERDICTS].sort());
    assert.equal(verdict.requiresHumanRiskAcceptance, true);
  }
  assert.equal(GATE_CRITERIA.length, 29);
  assert.ok(criteriaForPhase("testing").some((criterion) => criterion.id === "testing.execution-traceability"));
});

test("criteria and SDLC modules stay pure: no DB, provider, cache, or network imports", async () => {
  for (const file of ["src/lib/sdlc.ts", "src/lib/sdlc-harness/gates/criteria.ts"]) {
    const source = await readFile(path.join(root, file), "utf8");
    const imports = source.split("\n").filter((line) => /^import\b/.test(line.trim())).join("\n");
    assert.ok(!/@\/db|next\/cache|provider|fetch/.test(imports), `${file} imports must stay pure`);
  }
});
