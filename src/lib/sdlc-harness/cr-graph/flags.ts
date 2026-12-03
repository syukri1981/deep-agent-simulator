import "server-only";
import { delegationEnabled } from "../delegation/flags";

/**
 * Phase 3 CR-3F feature flag helpers (plan §3.5, §7.1, §11 D-F3(a)).
 *
 * Exact-literal `"true"` only; absent, `"false"`, `"1"`, `"TRUE"`, or padded
 * values fail closed. Child stages (WP-F1/WP-F2/WP-F3) are subordinate to the
 * 3A delegation master flag.
 */
export function crDogfoodEnabled(): boolean {
  return process.env.SDLC_CR_DOGFOOD_ENABLED === "true";
}

export function crDogfoodChildStagesEnabled(): boolean {
  return crDogfoodEnabled() && delegationEnabled();
}
