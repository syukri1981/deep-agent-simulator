import assert from "node:assert/strict";
import { test } from "node:test";
import { projectVerdict } from "@/lib/verification/verdict";
import { evaluateGate } from "@/lib/sdlc-harness/gates/evaluate";

const counts = { passed: 1, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 };
const runs = [{ executor: "playwright", statusCounts: counts }];
const HOUR = 60 * 60 * 1000;

test("projectVerdict uses an explicit nowMs and preserves the 336h boundary", () => {
  const fetchedAt = new Date(Date.parse("2026-12-02T00:00:00.000Z")).toISOString();
  const base = { phaseUpdatedAt: null, fetchedAt, staleAfterHours: 336 };
  const now = Date.parse(fetchedAt);
  assert.equal(projectVerdict(runs, false, { ...base, nowMs: now + 336 * HOUR }), "verified");
  assert.equal(projectVerdict(runs, false, { ...base, nowMs: now + 336 * HOUR + 1 }), "stale");
});

test("evaluateGate is a pure function of collectedAt and fails closed on an invalid clock", () => {
  const base = {
    projectId: 1, phase: "planning", phaseStatus: "review", phaseUpdatedAt: null,
    collectionTruncated: false, collectedAt: "2026-12-02T12:00:00.000Z",
    artifacts: [{ id: 1, path: "p.md", version: 1, contentSha256: "a".repeat(64), byteLength: 1, status: "published", authorAgentId: 1, sourceThreadId: "t", publishedReportId: 1 }],
    reports: [{ id: 1, kind: "report", source: "local", sourceLabel: "SDLC artifact", authorId: 1, createdAt: "2026-12-02T11:00:00.000Z" }],
    verification: [{
      configured: true, linkId: 1, targetRef: "t", targetName: "T", verdict: "verified",
      verdictMethod: "radof-verification.v1", evidenceDigest: "b".repeat(64), fetchedAt: "2026-12-02T11:00:00.000Z",
      snapshotId: 1, truncated: false,
      runs: [{ runRef: "r", workflowRef: "w", executor: "playwright", runVerdict: "passed", statusCounts: counts, startedAt: null, finishedAt: null }],
    }],
    authorAgentIds: [1], implementerAgentIds: [1], reviewerCandidates: [],
  };
  const first = evaluateGate(base);
  const second = evaluateGate({ ...base });
  assert.deepEqual(first, second);
  assert.equal(first.eligible, true);
  const invalid = evaluateGate({ ...base, collectedAt: "not-a-date" });
  assert.equal(invalid.eligible, false);
  assert.ok(invalid.blocking.some((finding) => finding.criterionId === "planning.collection-clock"));
});
