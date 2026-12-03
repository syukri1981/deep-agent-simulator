/**
 * Flattened phase-gate criteria catalogue.
 *
 * Pure derivation from `SDLC_PHASES`; no database, provider, cache, or network
 * imports. Any criteria/verdict-policy change must bump GATE_CRITERIA_METHOD so
 * historical decisions remain bound to the method that produced them.
 */

import { SDLC_PHASES, phaseMeta, type SdlcPhaseKey } from "@/lib/sdlc";
import type { PhaseCriterion } from "@/lib/sdlc";

export type Criterion = PhaseCriterion & {
  phase: SdlcPhaseKey;
  /** Copied verbatim from the owning phase entry. */
  reviewFocus: string;
};

export const GATE_CRITERIA_METHOD = "kirin-phase-gate-criteria.v1";

export const GATE_CRITERIA: readonly Criterion[] = SDLC_PHASES.flatMap((phase) =>
  phase.criteria.map((criterion) => ({
    ...criterion,
    phase: phase.key,
    reviewFocus: phase.reviewFocus,
  })),
);

export function criteriaForPhase(phase: SdlcPhaseKey): readonly Criterion[] {
  return GATE_CRITERIA.filter((criterion) => criterion.phase === phase);
}

/** Owner Decision 5: all seven phases are gate phases. */
export function isGatePhase(phase: SdlcPhaseKey): boolean {
  return SDLC_PHASES.some((entry) => entry.key === phase);
}

/** Runtime exhaustiveness helper used by tests and callers. */
export function isKnownCriterion(phase: SdlcPhaseKey, criterionId: string): boolean {
  return criteriaForPhase(phase).some((criterion) => criterion.id === criterionId);
}

export function criterionReviewFocus(phase: SdlcPhaseKey): string {
  return phaseMeta(phase).reviewFocus;
}
