import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const env = { RASQ_BASE_URL: "https://rasq.example", SDLC_PHASE_GATES_ENABLED: "true" };
const counts = { passed: 1, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 };

test("collector is read-only and the digest is deterministic and sensitive to bound evidence", async () => {
  await withScratchDatabase(async ({ db, client, schema }) => {
    const evidence = await import("@/lib/sdlc-harness/gates/evidence");
    const evaluate = await import("@/lib/sdlc-harness/gates/evaluate");
    const now = new Date("2026-12-02T12:00:00Z");
    const statements = [];
    const { drizzle } = await import("drizzle-orm/libsql");
    const loggedDb = drizzle({ client, logger: { logQuery: (query) => statements.push(query) } });
    await db.insert(schema.agents).values({ id: 1, name: "Author", title: "Engineer", rank: "staff", tier: "employee", room: "office" });
    await db.insert(schema.projects).values({ id: 1, code: "P", name: "Project", startDate: "2026-01-01", dueDate: "2027-01-01" });
    await db.insert(schema.projectPhases).values({
      projectId: 1, phase: "planning", position: 1, status: "review",
      updatedAt: new Date("2026-12-02T10:00:00Z"),
    });
    await db.insert(schema.projectReports).values([
      { id: 1, projectId: 1, phase: "planning", kind: "report", body: "deliverable", source: "local", sourceLabel: "SDLC artifact", authorId: null },
      { id: 2, projectId: 1, phase: "planning", kind: "review", body: "review", source: "local", sourceLabel: "local", authorId: null },
    ]);
    await db.insert(schema.sdlcArtifacts).values({
      id: 1, projectId: 1, phase: "planning", path: "planning/plan.md", version: 1,
      content: "plan", contentSha256: "a".repeat(64), byteLength: 4, status: "published",
      authorAgentId: 1, sourceThreadId: "thread", publishedReportId: 1, createdAt: now.getTime(),
    });
    await db.insert(schema.verificationLinks).values({ id: 1, projectId: 1, targetRef: "target", targetName: "Target" });
    await db.insert(schema.verificationSnapshots).values({
      id: 1, linkId: 1, fetchedAt: new Date("2026-12-02T11:00:00Z"), targetRef: "target", targetName: "Target",
      verdict: "verified", verdictMethod: "kirin-verification.v1", evidenceDigest: "b".repeat(64),
    });
    await db.insert(schema.verificationSnapshotRuns).values({
      snapshotId: 1, runRef: "run-1", workflowRef: "wf", executor: "playwright", runVerdict: "passed", statusCountsJson: counts,
    });

    const originalFetch = globalThis.fetch;
    let fetches = 0;
    globalThis.fetch = async () => { fetches += 1; throw new Error("no network"); };
    try {
      await withEnv(env, async () => {
        const first = await evidence.collectGateEvidence(1, "planning", { now, db: loggedDb });
        const second = await evidence.collectGateEvidence(1, "planning", { now, db: loggedDb });
        assert.equal(first.collectionTruncated, false);
        assert.equal(first.verification[0].verdict, "verified");
        assert.equal(first.verification[0].runs.length, 1);
        const digestA = evaluate.gateEvidenceDigest(first);
        const digestB = evaluate.gateEvidenceDigest(second);
        assert.equal(digestA, digestB);
        // Query order does not affect canonical evidence.
        const reordered = {
          ...first,
          artifacts: [...first.artifacts].reverse(),
          reports: [...first.reports].reverse(),
          verification: [...first.verification].reverse(),
        };
        assert.equal(evaluate.gateEvidenceDigest(reordered), digestA);
        // collectedAt is excluded; bound evidence and method changes are included.
        assert.equal(evaluate.gateEvidenceDigest({ ...first, collectedAt: "2026-12-03T00:00:00.000Z" }), digestA);
        assert.notEqual(evaluate.gateEvidenceDigest({ ...first, phaseUpdatedAt: "2026-12-02T11:30:00.000Z" }), digestA);
        assert.notEqual(evaluate.gateEvidenceDigest(first, "kirin-phase-gate-criteria.v2"), digestA);
        assert.equal(evaluate.evaluateGate(first).eligible, true);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(fetches, 0, "collector must not call fetch");
    assert.ok(statements.length > 0);
    assert.ok(statements.every((query) => /^\s*select/i.test(query)), `collector wrote: ${statements.find((q) => !/^\s*select/i.test(q))}`);
  });
});

test("stored/recomputed reconciliation fails closed deterministically", async () => {
  const { evaluateGate } = await import("@/lib/sdlc-harness/gates/evaluate");
  const base = {
    projectId: 1, phase: "planning", phaseStatus: "review", phaseUpdatedAt: null,
    collectionTruncated: false, collectedAt: "2026-12-02T12:00:00.000Z",
    artifacts: [{ id: 1, path: "p", version: 1, contentSha256: "a".repeat(64), byteLength: 1, status: "published", authorAgentId: 1, sourceThreadId: "t", publishedReportId: 1 }],
    reports: [{ id: 1, kind: "report", source: "local", sourceLabel: "SDLC artifact", authorId: 1, createdAt: "2026-12-02T11:00:00.000Z" }],
    authorAgentIds: [1], implementerAgentIds: [1], reviewerCandidates: [],
  };
  const run = (statusCounts) => ({ runRef: "r", workflowRef: "w", executor: "playwright", runVerdict: "x", statusCounts, startedAt: null, finishedAt: null });
  const verification = (stored, statusCounts) => [{
    configured: true, linkId: 1, targetRef: "t", targetName: "T", verdict: stored,
    verdictMethod: "kirin-verification.v1", evidenceDigest: "b".repeat(64), fetchedAt: "2026-12-02T11:00:00.000Z",
    snapshotId: 1, truncated: false, runs: [run(statusCounts)],
  }];
  const failedCounts = { passed: 0, failed: 1, warning: 0, needsReview: 0, skipped: 0, error: 0 };
  const failed = evaluateGate({ ...base, verification: verification("verified", failedCounts) });
  assert.equal(failed.blocking[0].verdict, "failed");
  const discrepancy = evaluateGate({ ...base, verification: verification("failed", counts) });
  assert.equal(discrepancy.blocking[0].verdict, "failed", "stored failed cannot be upgraded by recomputation");
  const inconclusive = evaluateGate({ ...base, verification: verification("verified", { ...counts, passed: 0, needsReview: 1 }) });
  assert.equal(inconclusive.blocking[0].verdict, "inconclusive");
});
