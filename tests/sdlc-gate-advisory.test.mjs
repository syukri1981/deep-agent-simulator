import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

const valid = () => ({
  method: "kirin-advisory-grading.v1",
  reviewerAgentId: 2,
  model: { id: 1, provider: "openai", modelId: "gpt-test", keySlot: "OPENAI_API_KEY_2" },
  verdict: "needs_revision",
  criteria: [{
    criterionId: "planning.verification-verdict",
    verdict: "needs_revision",
    gap: "Evidence is missing a current run.",
    evidenceRefs: ["verification-snapshot:1"],
  }],
  provenance: {
    source: "model",
    sourceLabel: "Advisory reviewer",
    contextSha256: "a".repeat(64),
    generatedAt: "2026-12-02T12:00:00.000Z",
  },
  repairsUsed: 0,
});

test("advisory parser is strict, bounded, and never calls a provider", async () => {
  const loaded = await import("@/lib/sdlc-harness/gates/review");
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("no network"); };
  try {
    const parsed = loaded.parseAdvisoryGrade(valid());
    assert.equal(parsed.verdict, "needs_revision");
    assert.equal(parsed.criteria[0].gap, "Evidence is missing a current run.");
    const section = loaded.advisoryToDossierSection(parsed);
    assert.equal(section.label, "advisory");
    assert.match(section.body, /needs_revision/);
    assert.match(section.body, /- "planning\.verification-verdict"/);

    for (const mutate of [
      (value) => { value.approve = true; },
      (value) => { value.acceptRisk = true; },
      (value) => { value.extra = "unknown"; },
      (value) => { value.criteria[0].gap = "x".repeat(1_001); },
      (value) => { value.provenance.contextSha256 = "not-a-hash"; },
      (value) => { value.verdict = "approved"; },
      (value) => { value.repairsUsed = 4; },
      (value) => { value.model = null; },
    ]) {
      const candidate = valid();
      mutate(candidate);
      assert.throws(() => loaded.parseAdvisoryGrade(candidate));
    }
    assert.throws(() => loaded.parseAdvisoryGrade("x".repeat(20_000)));
    assert.throws(() => loaded.parseAdvisoryGrade("{not json"));
    assert.equal(calls, 0, "advisory parsing must not call fetch/provider");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("advisory repair cap is exactly three", async () => {
  const loaded = await import("@/lib/sdlc-harness/gates/review");
  assert.equal(loaded.MAX_ADVISORY_REPAIRS, 3);
  assert.equal(loaded.canAttemptAdvisoryRepair(0), true);
  assert.equal(loaded.canAttemptAdvisoryRepair(2), true);
  assert.equal(loaded.canAttemptAdvisoryRepair(3), false);
  assert.equal(loaded.canAttemptAdvisoryRepair(-1), false);
});

test("advisory model provenance is allowlisted and rendered as data", async () => {
  const loaded = await import("@/lib/sdlc-harness/gates/review");
  const candidate = valid();
  candidate.model = { id: 1, provider: "not-a-provider", modelId: "m", keySlot: null };
  assert.throws(() => loaded.parseAdvisoryGrade(candidate), /provider/);
  const badSlot = valid();
  badSlot.model = { id: 1, provider: "openai", modelId: "m", keySlot: "sk-live-secret" };
  assert.throws(() => loaded.parseAdvisoryGrade(badSlot), /slot/);
  const parsed = loaded.parseAdvisoryGrade(valid());
  const section = loaded.advisoryToDossierSection(parsed);
  assert.match(section.body, /Advisory reviewer/);
});

test("repair credit ignores malformed or mismatched historical advisory rows", async () => {
  const actions = await readFile(path.join(root, "src/app/actions.ts"), "utf8");
  assert.match(actions, /envelope\.method !== ADVISORY_METHOD/);
  assert.match(actions, /parseAdvisoryGrade\(envelope\.grade\)/);
  assert.match(actions, /grade\.reviewerAgentId !== input\.reviewerAgentId/);
});
