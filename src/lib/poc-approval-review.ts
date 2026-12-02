import type { PhaseStatus } from "./sdlc";

export type AdvisoryReview = { role: "CTO" | "COO"; recommendation: "Proceed to human review" | "Hold"; reason: string };
const review = (role: AdvisoryReview["role"], ready: boolean, reason: string): AdvisoryReview => ({
  role, recommendation: ready ? "Proceed to human review" : "Hold", reason,
});

/** Metadata only: never pass request arguments, tokens, previews or file contents here. */
export function reviewToolRequest(risk: string | undefined, hasPreview: boolean): AdvisoryReview[] {
  const bounded = (risk === "read" || risk === "write") && hasPreview;
  return [
    review("CTO", bounded, bounded ? "Check the bounded preview against the requested scope." : "Review the technical scope manually before proceeding."),
    review("COO", risk === "read" && hasPreview, risk === "read" && hasPreview ? "Confirm the request has a clear operational purpose." : "Confirm ownership, impact, and recovery before authorizing a change."),
  ];
}

export function reviewPhaseDecision(current: PhaseStatus, proposed: PhaseStatus, evidence: { reviews: number; reports: number }): AdvisoryReview[] {
  if (current === proposed) return [review("CTO", false, "No phase change is proposed."), review("COO", false, "No phase change is proposed.")];
  const closing = proposed === "completed";
  const exceptional = (closing && current !== "review") || current === "completed";
  return [
    review("CTO", !exceptional && (!closing || evidence.reviews > 0), "Verify technical evidence and unresolved risks before changing phase status."),
    review("COO", !exceptional && (!closing || evidence.reports > 0), "Verify handoff, ownership, and the phase report before changing phase status."),
  ];
}
