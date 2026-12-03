import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const COST_OFF = { SDLC_MODEL_COST_ENABLED: undefined, SDLC_COST_BUDGETS_ENABLED: undefined };

test("observational cost estimation matrix", async (t) => {
  const estimate = await import("@/lib/sdlc-harness/cost/estimate");

  await t.test("missing usage ⇒ unknown, never a number", () => {
    for (const usageSource of ["missing", "provider", "bogus"]) {
      const result = estimate.estimateCost({
        usageSource,
        inputTokens: usageSource === "provider" ? null : 100,
        outputTokens: null,
        pricing: { id: 1, inputPerMillionMinor: 1_000, outputPerMillionMinor: 2_000, currency: "IDR" },
      });
      assert.equal(result.kind, "unknown");
      if (result.kind === "unknown") assert.equal(result.reason, "usage_missing");
    }
    const malformed = estimate.estimateCost({
      usageSource: "provider",
      inputTokens: 10.5,
      outputTokens: 5,
      pricing: { id: 1, inputPerMillionMinor: 1_000, outputPerMillionMinor: 2_000, currency: "IDR" },
    });
    assert.equal(malformed.kind, "unknown");
  });

  await t.test("pricing absent/expired/not-yet-active ⇒ unknown, no fallback guess", () => {
    for (const pricingStatus of ["absent", "expired", "not_yet_active"]) {
      const result = estimate.estimateCost({
        usageSource: "provider",
        inputTokens: 1_000,
        outputTokens: 500,
        pricing: null,
        pricingStatus,
      });
      assert.equal(result.kind, "unknown");
      if (result.kind === "unknown") {
        assert.equal(result.reason, pricingStatus === "absent" ? "pricing_absent" : pricingStatus === "expired" ? "pricing_expired" : "pricing_not_yet_active");
      }
    }
    // A pricing row must never be invented when the lookup failed.
    const noStatus = estimate.estimateCost({ usageSource: "provider", inputTokens: 1_000, outputTokens: 500, pricing: null });
    assert.deepEqual(noStatus, { kind: "unknown", method: estimate.ESTIMATE_METHOD, reason: "pricing_absent" });
  });

  await t.test("both present ⇒ labeled integer estimate in minor units", () => {
    const result = estimate.estimateCost({
      usageSource: "provider",
      inputTokens: 1_500,
      outputTokens: 300,
      pricing: { id: 7, inputPerMillionMinor: 1_500, outputPerMillionMinor: 6_000, currency: "IDR" },
    });
    assert.equal(result.kind, "known");
    if (result.kind === "known") {
      // 1500 × 1500 / 1e6 = 2.25 → 2 ; 300 × 6000 / 1e6 = 1.8 → 2 ; total 4.
      assert.equal(result.amountMinor, 4);
      assert.equal(Number.isInteger(result.amountMinor), true);
      assert.equal(result.currency, "IDR");
      assert.equal(result.method, estimate.ESTIMATE_METHOD);
      assert.equal(result.confidence, estimate.ESTIMATE_CONFIDENCE);
      assert.equal(result.pricingId, 7);
    }
  });

  await t.test("half-up rounding is exact integer arithmetic at the boundary", () => {
    // 1_500_000 tokens × 1 minor/1M = exactly 1.5 → half-up 2.
    const oneAndAHalf = estimate.estimateCost({
      usageSource: "provider",
      inputTokens: 1_500_000,
      outputTokens: 0,
      pricing: { id: 1, inputPerMillionMinor: 1, outputPerMillionMinor: 1, currency: "IDR" },
    });
    assert.equal(oneAndAHalf.kind === "known" && oneAndAHalf.amountMinor, 2);
    // 500_000 × 1 / 1e6 = exactly 0.5 → half-up 1.
    const half = estimate.estimateCost({
      usageSource: "provider",
      inputTokens: 500_000,
      outputTokens: 0,
      pricing: { id: 1, inputPerMillionMinor: 1, outputPerMillionMinor: 1, currency: "IDR" },
    });
    assert.equal(half.kind === "known" && half.amountMinor, 1);
    // Below the boundary stays down.
    const justUnder = estimate.estimateCost({
      usageSource: "provider",
      inputTokens: 499_999,
      outputTokens: 0,
      pricing: { id: 1, inputPerMillionMinor: 1, outputPerMillionMinor: 1, currency: "IDR" },
    });
    assert.equal(justUnder.kind === "known" && justUnder.amountMinor, 0);
  });

  await t.test("unsafe scale ⇒ unknown, never a float or wrapped integer", () => {
    const result = estimate.estimateCost({
      usageSource: "provider",
      inputTokens: Number.MAX_SAFE_INTEGER,
      outputTokens: 0,
      pricing: { id: 1, inputPerMillionMinor: 1_000_000, outputPerMillionMinor: 1, currency: "IDR" },
    });
    assert.equal(result.kind, "unknown");
    if (result.kind === "unknown") assert.equal(result.reason, "scale");
  });
});

test("pricing lookup reuses the gate-ledger expiry semantics", async () => {
  await withScratchDatabase(async ({ db, schema }) => {
    const pricing = await import("@/lib/sdlc-harness/cost/pricing");
    const { isExpired } = await import("@/lib/sdlc-harness/gates/ledger");
    const nowMs = Date.UTC(2026, 5, 1);

    // Shared semantics, pinned here instead of re-derived (D-E5 / R12).
    assert.equal(isExpired(null, nowMs), false, "null expiry never expires");
    assert.equal(isExpired(nowMs, nowMs), true, "expiry equal to now is expired (inclusive)");
    assert.equal(isExpired(nowMs - 1, nowMs), true, "a past expiry is expired");
    assert.equal(isExpired(nowMs + 1, nowMs), false, "a future expiry is not expired");

    await db.insert(schema.modelPricing).values([
      { provider: "openai", modelId: "active-model", inputPerMillionMinor: 1_000, outputPerMillionMinor: 2_000, effectiveFrom: new Date(nowMs - 86_400_000), effectiveTo: null, sourceLabel: "vendor" },
      { provider: "openai", modelId: "ended-model", inputPerMillionMinor: 1_000, outputPerMillionMinor: 2_000, effectiveFrom: new Date(nowMs - 86_400_000), effectiveTo: new Date(nowMs - 1_000), sourceLabel: "vendor" },
      { provider: "openai", modelId: "boundary-model", inputPerMillionMinor: 1_000, outputPerMillionMinor: 2_000, effectiveFrom: new Date(nowMs - 1_000), effectiveTo: new Date(nowMs), sourceLabel: "vendor" },
      { provider: "openai", modelId: "future-model", inputPerMillionMinor: 1_000, outputPerMillionMinor: 2_000, effectiveFrom: new Date(nowMs + 1_000), effectiveTo: null, sourceLabel: "vendor" },
      { provider: "openai", modelId: "overlap-model", inputPerMillionMinor: 1, outputPerMillionMinor: 1, effectiveFrom: new Date(nowMs - 86_400_000), effectiveTo: null, sourceLabel: "old" },
      { provider: "openai", modelId: "overlap-model", inputPerMillionMinor: 9, outputPerMillionMinor: 9, effectiveFrom: new Date(nowMs - 3_600_000), effectiveTo: null, sourceLabel: "new" },
    ]);

    assert.equal((await pricing.findApplicablePricing(db, "openai", "active-model", nowMs)).status, "active");
    assert.equal((await pricing.findApplicablePricing(db, "openai", "ended-model", nowMs)).status, "expired");
    assert.equal((await pricing.findApplicablePricing(db, "openai", "boundary-model", nowMs)).status, "expired", "effectiveTo == now is expired, matching isExpired");
    assert.equal((await pricing.findApplicablePricing(db, "openai", "future-model", nowMs)).status, "not_yet_active");
    assert.equal((await pricing.findApplicablePricing(db, "openai", "no-such-model", nowMs)).status, "absent");

    // Latest effectiveFrom wins among overlapping active rows.
    const overlap = await pricing.findApplicablePricing(db, "openai", "overlap-model", nowMs);
    assert.equal(overlap.status, "active");
    if (overlap.status === "active") assert.equal(overlap.pricing.inputPerMillionMinor, 9);

    // A model with pricing but missing usage still yields unknown at the estimator.
    const { estimateCost, ESTIMATE_METHOD } = await import("@/lib/sdlc-harness/cost/estimate");
    const unknown = estimateCost({ usageSource: "provider", inputTokens: 10, outputTokens: 10, pricing: null, pricingStatus: "expired" });
    assert.deepEqual(unknown, { kind: "unknown", method: ESTIMATE_METHOD, reason: "pricing_expired" });
  });
});

test("ai_calls correlation columns pass through and flags stay off by default", async () => {
  await withScratchDatabase(async ({ db, schema }) => {
    const { recordAiCall, recordNoKeyAiCall } = await import("@/lib/ai-calls");
    const { modelCostEnabled } = await import("@/lib/sdlc-harness/cost/flags");

    // Flag-off identity: both flags absent ⇒ disabled, and this is the default state.
    await withEnv(COST_OFF, async () => {
      assert.equal(modelCostEnabled(), false);
      assert.equal(process.env.SDLC_MODEL_COST_ENABLED, undefined);
    });

    // recordAiCall with provider usage and correlation: correlation lands, usage contract intact.
    await recordAiCall({
      provider: "openai",
      modelId: "gpt-test",
      workflow: "chat",
      actorId: null,
      actorName: "CEO",
      status: "success",
      latencyMs: 5,
      responseJson: { usage: { prompt_tokens: 1_500, completion_tokens: 300 } },
      correlation: { agentTaskId: "task-9", runId: "run-9", delegationRunId: "del-9" },
    });
    const rows = await db.select().from(schema.aiCalls);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].agentTaskId, "task-9");
    assert.equal(rows[0].runId, "run-9");
    assert.equal(rows[0].delegationRunId, "del-9");
    assert.equal(rows[0].usageSource, "provider");
    assert.equal(rows[0].inputTokens, 1_500);
    assert.equal(rows[0].outputTokens, 300);

    // Existing callers supply no correlation ⇒ the new columns stay null (byte-identical legacy).
    await recordNoKeyAiCall({
      provider: "openai",
      modelId: "gpt-test",
      workflow: "chat",
      actorId: null,
      actorName: "CEO",
    });
    const rows2 = await db.select().from(schema.aiCalls);
    assert.equal(rows2.length, 2);
    assert.equal(rows2[1].agentTaskId, null);
    assert.equal(rows2[1].runId, null);
    assert.equal(rows2[1].delegationRunId, null);
    assert.equal(rows2[1].usageSource, "missing");
    assert.equal(rows2[1].inputTokens, null);

    // No 3E cost rows exist: estimation storage lands in WP-E3, and flags are off anyway.
    const postings = await db.select().from(schema.agentCostPostings);
    assert.equal(postings.length, 0);
  });
});
