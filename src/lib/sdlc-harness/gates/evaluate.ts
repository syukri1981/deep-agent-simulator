/**
 * Pure, deterministic phase-gate evaluation.
 *
 * `evaluateGate` is a function of its evidence snapshot: it never reads the
 * ambient clock, a database, a provider, or the network. The only runtime
 * imports are Node's SHA-256 implementation and pure criteria/verdict helpers.
 */

import { createHash } from "node:crypto";
import type { SdlcPhaseKey } from "@/lib/sdlc";
import { GATE_VERDICTS } from "@/lib/sdlc";
import { projectVerdict, verdictRank, VERDICT_METHOD, type VerificationVerdict } from "@/lib/verification/verdict";
import { STALE_AFTER_HOURS } from "@/lib/verification/policy";
import type { StatusCounts } from "@/lib/verification/types";
import { criteriaForPhase, GATE_CRITERIA_METHOD, isGatePhase, type Criterion } from "./criteria";
import { GATE_MAX_SCOPE_REFS } from "./constants";
import type { GateEvidenceSnapshot } from "./evidence";

export type GateFinding = {
  criterionId: string;
  phase: SdlcPhaseKey;
  ok: boolean;
  verdict?: VerificationVerdict;
  reason: string;
  evidenceRefs: string[];
  /** True only for deterministic/RASQ blocks; never for human/advisory/separation findings. */
  requiresHumanRiskAcceptance: boolean;
};

export type GateEvaluation = {
  phase: SdlcPhaseKey;
  gatePhase: boolean;
  eligible: boolean;
  findings: GateFinding[];
  blocking: GateFinding[];
  evaluatedAt: string;
  evidenceDigest: string;
  method: string;
};

const REASON_MAX = 500;
const reason = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, REASON_MAX);
const refs = (values: (string | null | undefined)[]): string[] =>
  [...new Set(values.filter((value): value is string => typeof value === "string" && value.length > 0))].slice(0, GATE_MAX_SCOPE_REFS);

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const item = source[key];
      if (item === undefined) continue;
      sorted[key] = canonicalize(item);
    }
    return sorted;
  }
  return value;
}

function canonicalEvidence(snapshot: GateEvidenceSnapshot, criteriaMethod: string): string {
  const artifacts = [...snapshot.artifacts]
    .sort((a, b) => a.path.localeCompare(b.path) || a.version - b.version || a.id - b.id)
    .map((artifact) => ({
      id: artifact.id,
      path: artifact.path,
      version: artifact.version,
      contentSha256: artifact.contentSha256,
      byteLength: artifact.byteLength,
      status: artifact.status,
      authorAgentId: artifact.authorAgentId,
      sourceThreadId: artifact.sourceThreadId,
      publishedReportId: artifact.publishedReportId,
    }));
  const reports = [...snapshot.reports]
    .sort((a, b) => a.id - b.id)
    .map((report) => ({
      id: report.id,
      kind: report.kind,
      source: report.source,
      sourceLabel: report.sourceLabel,
      authorId: report.authorId,
      createdAt: report.createdAt,
    }));
  const verification = [...snapshot.verification]
    .sort((a, b) => (a.linkId ?? -1) - (b.linkId ?? -1))
    .map((entry) => ({
      configured: entry.configured,
      linkId: entry.linkId,
      targetRef: entry.targetRef,
      targetName: entry.targetName,
      verdict: entry.verdict,
      verdictMethod: entry.verdictMethod,
      evidenceDigest: entry.evidenceDigest,
      fetchedAt: entry.fetchedAt,
      snapshotId: entry.snapshotId,
      truncated: entry.truncated,
      runs: [...entry.runs]
        .sort((a, b) => a.runRef.localeCompare(b.runRef) || a.workflowRef.localeCompare(b.workflowRef))
        .map((run) => ({
          runRef: run.runRef,
          workflowRef: run.workflowRef,
          executor: run.executor,
          runVerdict: run.runVerdict,
          statusCounts: run.statusCounts,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
        })),
    }));
  return JSON.stringify(canonicalize({
    projectId: snapshot.projectId,
    phase: snapshot.phase,
    phaseStatus: snapshot.phaseStatus,
    phaseUpdatedAt: snapshot.phaseUpdatedAt,
    collectionTruncated: snapshot.collectionTruncated,
    artifacts,
    reports,
    verification,
    criteriaMethod,
  }));
}

/** Deterministic canonical JSON for the bounded evidence refs. */
export function canonicalGateEvidence(snapshot: GateEvidenceSnapshot): string {
  return canonicalEvidence(snapshot, GATE_CRITERIA_METHOD);
}

/** SHA-256 hex of canonical evidence plus the criteria method. */
export function gateEvidenceDigest(
  snapshot: GateEvidenceSnapshot,
  criteriaMethod: string = GATE_CRITERIA_METHOD,
): string {
  return createHash("sha256").update(canonicalEvidence(snapshot, criteriaMethod)).digest("hex");
}

function isKnownVerdict(value: string): value is VerificationVerdict {
  return (GATE_VERDICTS as readonly string[]).includes(value);
}

type Reconciled = {
  effective: VerificationVerdict;
  stored: string;
  recomputed: VerificationVerdict | null;
  reason: string;
};

function reconcileVerification(
  entry: GateEvidenceSnapshot["verification"][number],
  phaseUpdatedAt: string | null,
  nowMs: number,
): Reconciled {
  if (!entry.configured) {
    return { effective: "not-configured", stored: entry.verdict, recomputed: null, reason: "RASQ is not configured; gate phases fail closed." };
  }
  if (entry.linkId === null) {
    return { effective: "unlinked", stored: entry.verdict, recomputed: null, reason: "No active verification link; gate phases fail closed." };
  }
  if (entry.snapshotId === null) {
    return { effective: "absent", stored: entry.verdict, recomputed: null, reason: "The active verification link has no snapshot." };
  }
  if (!entry.verdictMethod || entry.verdictMethod !== VERDICT_METHOD) {
    return { effective: "inconclusive", stored: entry.verdict, recomputed: null, reason: "Snapshot verdict method is missing or unknown; it cannot be reinterpreted." };
  }
  if (!isKnownVerdict(entry.verdict)) {
    return { effective: "inconclusive", stored: entry.verdict, recomputed: null, reason: "Stored verdict is outside the seven-value contract; failing closed." };
  }
  const runs = entry.runs.map((run) => ({
    executor: run.executor,
    statusCounts: run.statusCounts as StatusCounts,
  }));
  const recomputed = projectVerdict(runs, entry.truncated, {
    phaseUpdatedAt,
    fetchedAt: entry.fetchedAt ?? new Date(0).toISOString(),
    staleAfterHours: STALE_AFTER_HOURS,
    nowMs,
  });
  let effective: VerificationVerdict;
  if (entry.verdict === recomputed) effective = recomputed;
  else if (recomputed === "stale") effective = "stale";
  else effective = verdictRank(entry.verdict) >= verdictRank(recomputed) ? entry.verdict : recomputed;
  const detail = entry.verdict === recomputed
    ? `Stored and recomputed verdict agree: ${effective}.`
    : `Stored ${entry.verdict} reconciled with recomputed ${recomputed}: ${effective}.`;
  return { effective, stored: entry.verdict, recomputed, reason: detail };
}

function verificationFinding(
  criterion: Criterion,
  entry: GateEvidenceSnapshot["verification"][number],
  reconciled: Reconciled,
): GateFinding {
  const ok = reconciled.effective === "verified";
  const criterionId = entry.linkId === null
    ? criterion.id
    : `${criterion.id}:${entry.linkId}`;
  return {
    criterionId,
    phase: criterion.phase,
    ok,
    verdict: reconciled.effective,
    reason: reason(ok
      ? "Verified evidence is current for this phase."
      : `${reconciled.reason} Blocking verdict: ${reconciled.effective}.`),
    evidenceRefs: refs([
      entry.linkId !== null ? `verification-link:${entry.linkId}` : null,
      entry.linkId === null ? `gate-state:${reconciled.effective}` : null,
      entry.snapshotId !== null ? `verification-snapshot:${entry.snapshotId}` : null,
      entry.evidenceDigest ? `verification-evidence:${entry.evidenceDigest}` : null,
      ...entry.runs.map((run) => `verification-run:${run.runRef}`),
    ]),
    // The approved matrix permits a governance human-risk path for every
    // non-Verified deterministic RASQ block; it never covers human/advisory findings.
    requiresHumanRiskAcceptance: !ok,
  };
}

function artifactFinding(criterion: Criterion, snapshot: GateEvidenceSnapshot): GateFinding {
  const matching = snapshot.artifacts.find((artifact) => {
    if (artifact.status !== "published" || artifact.publishedReportId === null) return false;
    if (artifact.version <= 0 || artifact.byteLength <= 0) return false;
    if (!/^[a-f0-9]{64}$/.test(artifact.contentSha256)) return false;
    if (!artifact.path || artifact.path.startsWith("gate-advisory/")) return false;
    const report = snapshot.reports.find((entry) => entry.id === artifact.publishedReportId);
    return Boolean(report && report.kind === "report" && report.sourceLabel.length > 0);
  });
  return {
    criterionId: criterion.id,
    phase: criterion.phase,
    ok: Boolean(matching),
    reason: matching
      ? "Published same-phase SDLC artifact and project report provenance match."
      : "No published same-phase SDLC artifact with matching provenance.",
    evidenceRefs: matching
      ? refs([`sdlc-artifact:${matching.id}`, `project-report:${matching.publishedReportId}`])
      : [],
    requiresHumanRiskAcceptance: false,
  };
}

function traceabilityFinding(criterion: Criterion, snapshot: GateEvidenceSnapshot): GateFinding {
  const executionRuns = snapshot.verification.flatMap((entry) =>
    entry.runs
      .filter((run) => run.executor === "playwright" || run.executor === "desktop_robotjs")
      .map((run) => ({ entry, run })),
  );
  const ok = executionRuns.length > 0;
  return {
    criterionId: criterion.id,
    phase: criterion.phase,
    ok,
    reason: ok
      ? "At least one real Playwright or desktop execution run is present."
      : "Mock or dry-run-only evidence is insufficient for testing.",
    evidenceRefs: refs(executionRuns.flatMap(({ entry, run }) => [
      entry.snapshotId !== null ? `verification-snapshot:${entry.snapshotId}` : null,
      `verification-run:${run.runRef}`,
    ])),
    requiresHumanRiskAcceptance: false,
  };
}

function humanDecisionFinding(criterion: Criterion): GateFinding {
  return {
    criterionId: criterion.id,
    phase: criterion.phase,
    ok: false,
    reason: "Awaiting an authenticated staff decision; evaluated separately by the guard.",
    evidenceRefs: [],
    requiresHumanRiskAcceptance: false,
  };
}

function advisoryFinding(criterion: Criterion): GateFinding {
  return {
    criterionId: criterion.id,
    phase: criterion.phase,
    ok: true,
    reason: "Advisory review is non-authoritative and does not affect eligibility.",
    evidenceRefs: [],
    requiresHumanRiskAcceptance: false,
  };
}

function syntheticInconclusive(phase: SdlcPhaseKey, criterionId: string, text: string): GateFinding {
  const state = criterionId.slice(criterionId.lastIndexOf(".") + 1);
  return {
    criterionId,
    phase,
    ok: false,
    verdict: "inconclusive",
    reason: reason(text),
    evidenceRefs: [`gate-state:${state}`],
    requiresHumanRiskAcceptance: true,
  };
}

/**
 * Evaluate deterministic evidence for one phase. `eligible` deliberately excludes
 * the human decision and advisory output: the guard requires the former separately
 * and the latter can never change the result.
 */
export function evaluateGate(
  snapshot: GateEvidenceSnapshot,
  criteria: readonly Criterion[] = criteriaForPhase(snapshot.phase),
): GateEvaluation {
  const parsedClock = Date.parse(snapshot.collectedAt);
  const clockValid = Number.isFinite(parsedClock);
  const nowMs = clockValid ? parsedClock : 0;
  const findings: GateFinding[] = [];

  // An unknown/non-gate phase must never produce a vacuous eligible result.
  if (!isGatePhase(snapshot.phase) || criteria.length === 0) {
    findings.push({
      criterionId: `${snapshot.phase}.gate-phase`,
      phase: snapshot.phase,
      ok: false,
      verdict: "inconclusive",
      reason: "The phase is not a configured gate phase; failing closed.",
      evidenceRefs: ["gate-state:not-a-gate-phase"],
      requiresHumanRiskAcceptance: false,
    });
    return {
      phase: snapshot.phase,
      gatePhase: false,
      eligible: false,
      findings,
      blocking: findings,
      evaluatedAt: clockValid ? new Date(parsedClock).toISOString() : new Date(0).toISOString(),
      evidenceDigest: gateEvidenceDigest(snapshot),
      method: GATE_CRITERIA_METHOD,
    };
  }

  for (const criterion of criteria) {
    if (criterion.id === `${snapshot.phase}.verification-verdict`) {
      for (const entry of snapshot.verification) {
        findings.push(verificationFinding(criterion, entry, reconcileVerification(entry, snapshot.phaseUpdatedAt, nowMs)));
      }
      if (snapshot.verification.length === 0) {
        findings.push(verificationFinding(criterion, {
          configured: true,
          linkId: null,
          targetRef: null,
          targetName: null,
          verdict: "absent",
          verdictMethod: null,
          evidenceDigest: null,
          fetchedAt: null,
          snapshotId: null,
          truncated: false,
          runs: [],
        }, { effective: "absent", stored: "absent", recomputed: null, reason: "No verification evidence was collected." }));
      }
      continue;
    }
    if (criterion.id === `${snapshot.phase}.deliverable-published`) {
      findings.push(artifactFinding(criterion, snapshot));
      continue;
    }
    if (criterion.id === "testing.execution-traceability") {
      findings.push(traceabilityFinding(criterion, snapshot));
      continue;
    }
    if (criterion.id === `${snapshot.phase}.staff-decision`) {
      findings.push(humanDecisionFinding(criterion));
      continue;
    }
    if (criterion.id === `${snapshot.phase}.advisory-review`) {
      findings.push(advisoryFinding(criterion));
      continue;
    }
    findings.push({
      criterionId: criterion.id,
      phase: criterion.phase,
      ok: false,
      reason: "Unknown criterion; failing closed.",
      evidenceRefs: [],
      requiresHumanRiskAcceptance: false,
    });
  }

  if (!clockValid) {
    findings.push(syntheticInconclusive(snapshot.phase, `${snapshot.phase}.collection-clock`, "Evidence collection clock is invalid; failing closed."));
  }
  if (snapshot.collectionTruncated) {
    findings.push(syntheticInconclusive(snapshot.phase, `${snapshot.phase}.collection-truncated`, "Bounded evidence collection was truncated; eligibility cannot be proven."));
  }

  // Human criteria are reported but are not part of deterministic eligibility.
  const humanCriterionIds = new Set(
    criteria.filter((criterion) => criterion.mode === "human").map((criterion) => criterion.id),
  );
  const blocking = findings.filter((finding) => !finding.ok && !humanCriterionIds.has(finding.criterionId));
  return {
    phase: snapshot.phase,
    gatePhase: true,
    eligible: blocking.length === 0,
    findings,
    blocking,
    evaluatedAt: clockValid ? new Date(parsedClock).toISOString() : new Date(0).toISOString(),
    evidenceDigest: gateEvidenceDigest(snapshot),
    method: GATE_CRITERIA_METHOD,
  };
}

/** Worst-case helper for mixed links; `verified` is the only positive verdict. */
export function isBlockingVerdict(verdict: VerificationVerdict): boolean {
  return verdict !== "verified";
}
