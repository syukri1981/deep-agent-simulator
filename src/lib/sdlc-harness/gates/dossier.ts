/**
 * Advisory-only gate dossier read model.
 *
 * Deterministic for the same evidence and injected clock. It separates
 * deterministic findings, advisory output, and human authority. It has no
 * ability to approve, complete, accept risk, or advance a phase.
 */

import type { PhaseStatus, SdlcPhaseKey } from "@/lib/sdlc";
import { reviewPhaseDecision, type AdvisoryReview } from "@/lib/poc-approval-review";
import type { GateEvidenceSnapshot } from "./evidence";
import type { GateEvaluation } from "./evaluate";

export const ADVISORY_LABEL = "Advisory — not approval" as const;

export type DossierAdvisorySection = {
  label: typeof ADVISORY_LABEL;
  body: string;
};

export type DossierAdvisoryItem = {
  source: "poc" | "local" | "fanout" | "model";
  label: typeof ADVISORY_LABEL;
  reportId: number | null;
  body: string;
};

export type GateHumanStatus = "none" | "approved" | "rejected" | "revoked";

export type GateDossier = {
  authority: "staff-only";
  projectId: number;
  phase: GateEvidenceSnapshot["phase"];
  phaseStatus: PhaseStatus | null;
  evaluation: GateEvaluation;
  deterministic: {
    eligible: boolean;
    method: string;
    evidenceDigest: string;
    evaluatedAt: string;
    findings: GateEvaluation["findings"];
    blocking: GateEvaluation["blocking"];
  };
  advisory: {
    label: typeof ADVISORY_LABEL;
    reviews: AdvisoryReview[];
    sections: DossierAdvisorySection[];
    /** Plan-compatible flat advisory list; every item is non-authoritative. */
    items: DossierAdvisoryItem[];
  };
  human: {
    decisions: readonly unknown[];
    riskAcceptances: readonly unknown[];
    decisionId: number | null;
    status: GateHumanStatus;
  };
  generatedAt: string;
};

const boundedLine = (value: string, max = 1_000): string =>
  value.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Quote advisory text as inert list data; never preserve Markdown headings. */
export function advisoryText(value: string, max = 1_000): string {
  return `- "${boundedLine(value, max).replace(/"/g, "'")}"`;
}

function decisionStatus(value: unknown): GateHumanStatus {
  if (!value || typeof value !== "object") return "none";
  const decision = (value as { decision?: unknown }).decision;
  return decision === "approved" || decision === "rejected" || decision === "revoked" ? decision : "none";
}

function decisionId(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const id = (value as { id?: unknown }).id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function buildGateDossier(input: {
  snapshot: GateEvidenceSnapshot;
  evaluation: GateEvaluation;
  advisorySections?: readonly DossierAdvisorySection[];
  advisoryItems?: readonly DossierAdvisoryItem[];
  decisions?: readonly unknown[];
  riskAcceptances?: readonly unknown[];
  decisionId?: number | null;
  decisionStatus?: GateHumanStatus;
  generatedAt?: string;
}): GateDossier {
  const { snapshot, evaluation } = input;
  const reviews = reviewPhaseDecision(
    snapshot.phaseStatus ?? "pending",
    "completed",
    {
      reviews: snapshot.reports.filter((report) => report.kind === "review").length,
      reports: snapshot.reports.filter((report) => report.kind === "report").length,
    },
  );
  const sections = (input.advisorySections ?? []).map((section) => ({
    label: ADVISORY_LABEL,
    body: boundedLine(section.body, 16_384),
  }));
  const pocItems: DossierAdvisoryItem[] = reviews.map((review) => ({
    source: "poc",
    label: ADVISORY_LABEL,
    reportId: null,
    body: boundedLine(`${review.role} · ${review.recommendation}: ${review.reason}`),
  }));
  const sectionItems: DossierAdvisoryItem[] = sections.map((section) => ({
    source: "local",
    label: ADVISORY_LABEL,
    reportId: null,
    body: section.body,
  }));
  const decisions = (input.decisions ?? []).slice(0, 32);
  const latest = decisions[0] ?? null;
  return {
    authority: "staff-only",
    projectId: snapshot.projectId,
    phase: snapshot.phase,
    phaseStatus: snapshot.phaseStatus,
    evaluation,
    deterministic: {
      eligible: evaluation.eligible,
      method: evaluation.method,
      evidenceDigest: evaluation.evidenceDigest,
      evaluatedAt: evaluation.evaluatedAt,
      findings: evaluation.findings,
      blocking: evaluation.blocking,
    },
    advisory: {
      label: ADVISORY_LABEL,
      reviews,
      sections,
      items: input.advisoryItems?.length ? [...input.advisoryItems] : [...pocItems, ...sectionItems],
    },
    human: {
      decisions,
      riskAcceptances: (input.riskAcceptances ?? []).slice(0, 32),
      decisionId: input.decisionId ?? decisionId(latest),
      status: input.decisionStatus ?? decisionStatus(latest),
    },
    generatedAt: input.generatedAt ?? evaluation.evaluatedAt,
  };
}

/**
 * Compose the staff-only dossier from current rows. Kept separate from the
 * pure builder so tests can construct a dossier from a supplied snapshot.
 */
export async function composeGateDossier(
  projectId: number,
  phase: SdlcPhaseKey,
  opts: { now?: Date } = {},
): Promise<GateDossier> {
  const now = opts.now ?? new Date();
  const [{ db }, evidence, evaluate, ledger, schema, { and, desc, eq }, review, constants] = await Promise.all([
    import("@/db"),
    import("./evidence"),
    import("./evaluate"),
    import("./ledger"),
    import("@/db/schema"),
    import("drizzle-orm"),
    import("./review"),
    import("./constants"),
  ]);
  const snapshot = await evidence.collectGateEvidence(projectId, phase, { now });
  const evaluation = evaluate.evaluateGate(snapshot);
  const [decisions, riskRows, advisoryRows] = await Promise.all([
    ledger.readDecisionRows(db, projectId, phase),
    ledger.readRiskRows(db, projectId, phase),
    db.select({
      id: schema.projectReports.id,
      body: schema.projectReports.body,
      createdAt: schema.projectReports.createdAt,
    }).from(schema.projectReports)
      .where(and(
        eq(schema.projectReports.projectId, projectId),
        eq(schema.projectReports.phase, phase),
        eq(schema.projectReports.sourceLabel, constants.ADVISORY_METHOD),
      ))
      .orderBy(desc(schema.projectReports.id))
      .limit(32),
  ]);
  const advisoryItems: DossierAdvisoryItem[] = [];
  for (const row of advisoryRows) {
    try {
      const envelope = JSON.parse(row.body) as { grade?: unknown };
      if (!envelope.grade) continue;
      const grade = review.parseAdvisoryGrade(envelope.grade);
      const section = review.advisoryToDossierSection(grade);
      advisoryItems.push({
        source: grade.provenance.source,
        label: ADVISORY_LABEL,
        reportId: row.id,
        body: boundedLine(section.body, 16_384),
      });
    } catch {
      // A malformed historical advisory row is never rendered or credited.
    }
  }
  const latest = ledger.latestApplicableDecision(decisions, {
    projectId,
    phase,
    evidenceDigest: evaluation.evidenceDigest,
  });
  const currentRisk = ledger.usableRiskAcceptances(riskRows, {
    projectId,
    phase,
    evidenceDigest: evaluation.evidenceDigest,
    nowMs: now.getTime(),
  });
  return buildGateDossier({
    snapshot,
    evaluation,
    advisoryItems,
    advisorySections: advisoryItems.map((item) => ({ label: ADVISORY_LABEL, body: item.body })),
    decisions: latest ? [latest] : [],
    riskAcceptances: currentRisk,
    decisionId: latest?.id ?? null,
    decisionStatus: latest?.decision ?? "none",
    generatedAt: now.toISOString(),
  });
}
