/**
 * Phase 3 CR-3B (issue #20), WP-B3: compose a phase **review** from bounded child findings.
 *
 * This module is pure composition on purpose. It imports no `@/db`, no `next/cache` and exports
 * no server action, so it cannot write a `project_reports` row: the only persistence in the
 * phase-artifact path stays the staff-owned action `generateProjectPhaseReports`
 * (`src/app/actions.ts`), which is guarded by `requireStaffAccess()`. A test asserts both the
 * import shape and the absence of writes.
 *
 * What it will not do:
 * - It never emits a transcript or a report body from raw model text. Inputs are already
 *   validated findings (`parseDelegationFindings`) plus DB-resolved child identities.
 * - It never lets a finding speak as an authority. Sections are labelled advisory and are
 *   quoted as data, so instruction-like content inside a finding cannot become an instruction
 *   to the reader or to any downstream model (T-7).
 * - It never claims a model wrote something it did not: `sourceLabel` is a fixed composite
 *   label, and `source: "model"` is only meaningful when at least one child produced findings.
 */

import type { GeneratedPhaseArtifact } from "@/lib/sdlc-reports";
import type { DelegationFindings } from "./contracts";
import type { DelegationChildOutcome } from "./dispatch";

/** Fixed, honest label for a multi-child artifact. Never a single model's name (plan D-B5). */
export const FANOUT_SOURCE_LABEL = "Sub-agent review panel";

/** Bounds for the composed body. The legacy `splitAnswer` caps stay the outer limit. */
export const FANOUT_SECTION_MAX_CHARS = 600;
export const FANOUT_SUMMARY_MAX_CHARS = 240;
export const FANOUT_MAX_SECTIONS = 3;

/** Single-line bound: collapses whitespace. For prose that is one field (a summary, a risk). */
const truncate = (text: string, max: number): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

/** Multi-line bound: keeps the structure a composed body depends on. */
const truncateBlock = (text: string, max: number): string => {
  const clean = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

/**
 * A finding rendered as inert, quoted data: one line, bounded, with its severity when known.
 * The model's words are wrapped in quotes and every Markdown heading marker is neutralised, so a
 * finding that starts with `##` or a fake `SYSTEM:` line cannot read as document structure or as
 * an instruction to whoever (or whatever) reads the review next (T-7).
 */
const renderFinding = (finding: { summary: string; severity?: string }): string => {
  const severity = finding.severity ? ` [${finding.severity}]` : "";
  const quoted = truncate(finding.summary, FANOUT_SECTION_MAX_CHARS).replace(/^#+\s*/, "");
  return `- "${quoted}"${severity}`;
};

export interface FanoutReviewInput {
  phaseLabel: string;
  /** Admitted child outcomes, from `dispatchDelegation`. Order is the admission order. */
  children: readonly DelegationChildOutcome[];
}

/**
 * Renders the advisory review body. Returns `null` when no child produced validated findings,
 * which is the caller's signal to keep the legacy local artifact (plan D-B4: zero survivors ⇒
 * legacy fallback, never a half-model document).
 */
export function composeFanoutReview(input: FanoutReviewInput): { summary: string; body: string; sourceLabel: string } | null {
  const withFindings = input.children.filter(
    (child): child is DelegationChildOutcome & { findings: DelegationFindings } =>
      child.code === "completed" && child.findings !== null && child.findings.findings.length > 0,
  );
  if (!withFindings.length) return null;

  const missing = input.children.filter((child) => child.code !== "completed" || !child.findings?.findings.length);
  const totalFindings = withFindings.reduce((sum, child) => sum + child.findings.findings.length, 0);

  const summary = truncate(
    `${input.phaseLabel} review: ${withFindings.length} of ${input.children.length} delegated reviewers returned findings (${totalFindings} total). Advisory only — a human decides the gate.`,
    FANOUT_SUMMARY_MAX_CHARS,
  );

  const sections = withFindings.slice(0, FANOUT_MAX_SECTIONS).map((child) => {
    const lines = child.findings.findings.slice(0, 5).map(renderFinding);
    const risks = child.findings.risks
      .slice(0, 3)
      .map((risk) => `- Risk: "${truncate(risk.description, FANOUT_SECTION_MAX_CHARS).replace(/^#+\s*/, "")}"`);
    const provenance = [
      `Reviewer: ${truncate(child.name, 120)} (${child.rank})`,
      child.modelLabel ? `Model: ${truncate(child.modelLabel, 120)}` : "Model: unattributed",
      child.truncated ? "Payload was truncated to the allowed size." : "",
    ].filter(Boolean);
    return [
      `## ${child.name} — advisory`,
      provenance.join(" · "),
      ...lines,
      ...risks,
    ].join("\n");
  });

  const footer = [
    missing.length
      ? `Reviewers without usable findings: ${missing
          .map((child) => `${truncate(child.name, 120)} (${child.code})`)
          .join(", ")}.`
      : "",
    "Advisory evidence only: this review cannot approve, complete or advance the phase, accept risk, or authorise a merge or release.",
  ].filter(Boolean);

  const body = truncateBlock(
    [...sections, `## Provenance`, ...footer].join("\n\n"),
    3 * FANOUT_SECTION_MAX_CHARS + 800,
  );
  return { summary, body, sourceLabel: FANOUT_SOURCE_LABEL };
}

/**
 * Replaces the review half of a legacy pair with the fan-in, keeping the report untouched
 * (plan D-B7: review fans in, report keeps the single-author path).
 *
 * `source` becomes `"model"` only when the composed review actually carries child findings;
 * otherwise the legacy local artifact is returned unchanged, label and all.
 */
export function applyFanoutReview(
  legacy: { review: GeneratedPhaseArtifact; report: GeneratedPhaseArtifact },
  input: FanoutReviewInput,
): { review: GeneratedPhaseArtifact; report: GeneratedPhaseArtifact } {
  const composed = composeFanoutReview(input);
  if (!composed) return legacy;
  return {
    review: {
      kind: "review",
      summary: composed.summary,
      body: composed.body,
      source: "model",
      sourceLabel: composed.sourceLabel,
    },
    report: legacy.report,
  };
}
