import assert from "node:assert/strict";
import { test } from "node:test";
import { SDLC_PHASES } from "@/lib/sdlc";
import { evaluateGate } from "@/lib/sdlc-harness/gates/evaluate";

const NOW = "2026-12-02T12:00:00.000Z";
const FRESH = "2026-12-02T11:00:00.000Z";
const counts = { passed: 1, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 };
const failedCounts = { passed: 0, failed: 1, warning: 0, needsReview: 0, skipped: 0, error: 0 };

function snapshotFor(phase, verdict) {
  const run = { runRef: `run-${phase}`, workflowRef: "wf", executor: "playwright", runVerdict: "passed", statusCounts: counts, startedAt: FRESH, finishedAt: FRESH };
  const base = {
    projectId: 1,
    phase,
    phaseStatus: "review",
    phaseUpdatedAt: "2026-12-02T10:00:00.000Z",
    collectionTruncated: false,
    collectedAt: NOW,
    artifacts: [{
      id: 1, path: `${phase}/deliverable.md`, version: 1, contentSha256: "a".repeat(64), byteLength: 10,
      status: "published", authorAgentId: 10, sourceThreadId: "thread", publishedReportId: 1,
    }],
    reports: [{ id: 1, kind: "report", source: "local", sourceLabel: "SDLC artifact", authorId: 10, createdAt: FRESH }],
    authorAgentIds: [10],
    implementerAgentIds: [10],
    reviewerCandidates: [],
  };
  if (verdict === "not-configured") {
    return { ...base, verification: [{ configured: false, linkId: null, targetRef: null, targetName: null, verdict, verdictMethod: null, evidenceDigest: null, fetchedAt: null, snapshotId: null, truncated: false, runs: [] }] };
  }
  if (verdict === "unlinked") {
    return { ...base, verification: [{ configured: true, linkId: null, targetRef: null, targetName: null, verdict, verdictMethod: null, evidenceDigest: null, fetchedAt: null, snapshotId: null, truncated: false, runs: [] }] };
  }
  if (verdict === "absent") {
    return { ...base, verification: [{ configured: true, linkId: 1, targetRef: "target", targetName: "Target", verdict, verdictMethod: null, evidenceDigest: null, fetchedAt: null, snapshotId: null, truncated: false, runs: [] }] };
  }
  const stored = verdict === "stale" ? "verified" : verdict;
  const runSet = verdict === "failed" ? [{ ...run, statusCounts: failedCounts, runVerdict: "failed" }]
    : verdict === "inconclusive" ? [{ ...run, executor: "dry_run", runVerdict: "passed" }] : [run];
  return {
    ...base,
    verification: [{
      configured: true, linkId: 1, targetRef: "target", targetName: "Target", verdict: stored,
      verdictMethod: "kirin-verification.v1", evidenceDigest: "b".repeat(64),
      fetchedAt: verdict === "stale" ? "2026-11-01T00:00:00.000Z" : FRESH,
      snapshotId: 1, truncated: false, runs: runSet,
    }],
  };
}

test("all seven verdicts × all seven gate phases follow the approved matrix", () => {
  for (const phase of SDLC_PHASES) {
    for (const verdict of ["verified", "failed", "stale", "absent", "inconclusive", "not-configured", "unlinked"]) {
      const evaluation = evaluateGate(snapshotFor(phase.key, verdict));
      if (verdict === "verified") {
        assert.equal(evaluation.eligible, true, `${phase.key} verified must be eligible`);
      } else {
        assert.equal(evaluation.eligible, false, `${phase.key} ${verdict} must block`);
        const finding = evaluation.findings.find((entry) => entry.criterionId.startsWith(`${phase.key}.verification-verdict`));
        assert.ok(finding, `${phase.key} ${verdict} has a verification finding`);
        assert.equal(finding.ok, false);
        assert.equal(finding.verdict, verdict);
        assert.equal(finding.requiresHumanRiskAcceptance, true, `${phase.key} ${verdict} has a governance risk path`);
      }
    }
  }
});

test("verified still needs published artifacts and testing execution traceability", () => {
  const verified = snapshotFor("testing", "verified");
  assert.equal(evaluateGate(verified).eligible, true);
  const noArtifact = { ...verified, artifacts: [], reports: [] };
  assert.equal(evaluateGate(noArtifact).eligible, false);
  const mockOnly = {
    ...verified,
    verification: [{ ...verified.verification[0], runs: [{ ...verified.verification[0].runs[0], executor: "desktop_mock" }] }],
  };
  assert.equal(evaluateGate(mockOnly).eligible, false);
});

test("unknown verdict strings and method mismatches fail closed as inconclusive", () => {
  const base = snapshotFor("design", "verified");
  const unknown = { ...base, verification: [{ ...base.verification[0], verdict: "approved-by-model" }] };
  assert.equal(evaluateGate(unknown).blocking[0].verdict, "inconclusive");
  const method = { ...base, verification: [{ ...base.verification[0], verdictMethod: "other.v9" }] };
  assert.equal(evaluateGate(method).blocking[0].verdict, "inconclusive");
});

test("collection truncation is an explicit blocking inconclusive finding", () => {
  const base = snapshotFor("planning", "verified");
  const evaluation = evaluateGate({ ...base, collectionTruncated: true });
  assert.equal(evaluation.eligible, false);
  assert.ok(evaluation.blocking.some((finding) => finding.criterionId === "planning.collection-truncated"));
});

test("an unknown phase cannot produce a vacuous eligible evaluation", async () => {
  const loaded = await import("@/lib/sdlc-harness/gates/evaluate");
  const snapshot = {
    projectId: 1,
    phase: "not-a-phase",
    phaseStatus: "review",
    phaseUpdatedAt: null,
    collectionTruncated: false,
    collectedAt: "2026-12-02T12:00:00.000Z",
    artifacts: [],
    reports: [],
    verification: [],
    authorAgentIds: [],
    implementerAgentIds: [],
    reviewerCandidates: [],
  };
  const evaluation = loaded.evaluateGate(snapshot);
  assert.equal(evaluation.gatePhase, false);
  assert.equal(evaluation.eligible, false);
  assert.equal(evaluation.blocking.length, 1);
  assert.equal(evaluation.blocking[0].requiresHumanRiskAcceptance, false);
});
