/**
 * Observational cost estimation (plan §6 WP-E2, D4 Option A, issue #23).
 *
 * Pure: no DB, no network, no clock read — the caller supplies tokens, the pricing
 * row (or a reason there is none) and `nowMs`. Integer minor units only: the
 * per-1M product is computed and rounded in integer arithmetic (half-up), never
 * through a float division, so no rounding surprise can enter the ledger. An
 * `unknown` result is always produced when usage or pricing is missing — a guess
 * is never emitted, and no cost/savings percentage is ever derived here.
 */

export const ESTIMATE_METHOD = "kirin-obs-estimate.v1";
export const ESTIMATE_CONFIDENCE = "provider-usage-staff-pricing";

/** The subset of a `model_pricing` row the estimator needs. */
export type PricingInput = {
  id: number;
  inputPerMillionMinor: number;
  outputPerMillionMinor: number;
  currency: string;
};

export type EstimateUnknownReason =
  | "usage_missing"
  | "pricing_absent"
  | "pricing_expired"
  | "pricing_not_yet_active"
  | "scale";

export type CostEstimate =
  | {
      kind: "known";
      amountMinor: number;
      currency: string;
      method: string;
      confidence: string;
      pricingId: number;
    }
  | { kind: "unknown"; method: string; reason: EstimateUnknownReason };

/** Round half-up on an exact integer product of tokens × per-1M price. null ⇒ unsafe input. */
function roundHalfUpPerMillion(tokens: number, perMillion: number): number | null {
  if (!Number.isSafeInteger(tokens) || tokens < 0) return null;
  if (!Number.isSafeInteger(perMillion) || perMillion < 0) return null;
  const product = tokens * perMillion;
  if (!Number.isSafeInteger(product)) return null;
  const quotient = Math.floor(product / 1_000_000);
  const remainder = product % 1_000_000;
  return remainder * 2 >= 1_000_000 ? quotient + 1 : quotient;
}

export function estimateCost(input: {
  usageSource: string;
  inputTokens: number | null;
  outputTokens: number | null;
  pricing: PricingInput | null;
  /** Required only when `pricing` is null; ignored otherwise. */
  pricingStatus?: "absent" | "expired" | "not_yet_active";
}): CostEstimate {
  if (
    input.usageSource !== "provider" ||
    input.inputTokens == null ||
    input.outputTokens == null ||
    !Number.isSafeInteger(input.inputTokens) ||
    !Number.isSafeInteger(input.outputTokens) ||
    input.inputTokens < 0 ||
    input.outputTokens < 0
  ) {
    return { kind: "unknown", method: ESTIMATE_METHOD, reason: "usage_missing" };
  }
  if (!input.pricing) {
    const reason: EstimateUnknownReason =
      input.pricingStatus === "expired"
        ? "pricing_expired"
        : input.pricingStatus === "not_yet_active"
          ? "pricing_not_yet_active"
          : "pricing_absent";
    return { kind: "unknown", method: ESTIMATE_METHOD, reason };
  }
  const inputCost = roundHalfUpPerMillion(input.inputTokens, input.pricing.inputPerMillionMinor);
  const outputCost = roundHalfUpPerMillion(input.outputTokens, input.pricing.outputPerMillionMinor);
  if (inputCost === null || outputCost === null) {
    return { kind: "unknown", method: ESTIMATE_METHOD, reason: "scale" };
  }
  const amountMinor = inputCost + outputCost;
  if (!Number.isSafeInteger(amountMinor)) {
    return { kind: "unknown", method: ESTIMATE_METHOD, reason: "scale" };
  }
  return {
    kind: "known",
    amountMinor,
    currency: input.pricing.currency,
    method: ESTIMATE_METHOD,
    confidence: ESTIMATE_CONFIDENCE,
    pricingId: input.pricing.id,
  };
}
