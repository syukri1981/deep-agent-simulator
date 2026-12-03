import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const gates = {
  SDLC_PHASE_GATES_ENABLED: "true",
  SDLC_RISK_ACCEPTANCE_ENABLED: "true",
  SDLC_DELEGATION_ENABLED: "true",
  RASQ_BASE_URL: "https://rasq.example",
};

const counts = { passed: 1, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 };
const failedCounts = { passed: 0, failed: 1, warning: 0, needsReview: 0, skipped: 0, error: 0 };

async function seedProject(db, schema, { projectId, verdict, now }) {
  const authorId = projectId * 10 + 3;
  const reviewerId = projectId * 10 + 2;
  const ceoId = 1;
  const leadId = authorId;
  await db.insert(schema.aiModels).values({ id: 1, label: "CEO", provider: "openai", modelId: "ceo", keySlot: null }).onConflictDoNothing();
  await db.insert(schema.agents).values({
    id: ceoId, name: "CEO", title: "CEO", rank: "ceo", tier: "c_level", room: "office", modelId: 1, isOwner: true,
  }).onConflictDoNothing();
  await db.insert(schema.authUsers).values({
    id: 1, agentId: ceoId, username: "owner", passwordHash: "hash", passwordSalt: "salt",
    isActive: true, isOperator: true,
  }).onConflictDoNothing();
  await db.insert(schema.aiModels).values([
    { id: projectId * 10 + 2, label: "Reviewer", provider: "anthropic", modelId: "reviewer", keySlot: null },
    { id: projectId * 10 + 3, label: "Author", provider: "google", modelId: "author", keySlot: "GEMINI_API_KEY" },
  ]);
  await db.insert(schema.agents).values([
    { id: reviewerId, name: `Reviewer ${projectId}`, title: "Reviewer", rank: "manager", tier: "management", room: "office", modelId: projectId * 10 + 2 },
    { id: authorId, name: `Author ${projectId}`, title: "Lead", rank: "manager", tier: "management", room: "office", modelId: projectId * 10 + 3 },
  ]);
  await db.insert(schema.projects).values({
    id: projectId, code: `P${projectId}`, name: `Project ${projectId}`,
    startDate: "2026-01-01", dueDate: "2027-01-01", leadId,
  });
  await db.insert(schema.projectMembers).values([
    { projectId, agentId: ceoId },
    { projectId, agentId: reviewerId },
    { projectId, agentId: authorId },
  ]);
  await db.insert(schema.projectPhases).values({
    projectId, phase: "planning", position: 1, status: "review", ownerId: authorId,
    updatedAt: new Date(now.getTime() - 60_000),
  });
  await db.insert(schema.projectReports).values({
    id: projectId, projectId, phase: "planning", kind: "report", body: "deliverable",
    source: "local", sourceLabel: "SDLC artifact", authorId,
  });
  await db.insert(schema.sdlcArtifacts).values({
    id: projectId, projectId, phase: "planning", path: "planning/plan.md", version: 1,
    content: "plan", contentSha256: "a".repeat(64), byteLength: 4, status: "published",
    authorAgentId: authorId, sourceThreadId: "thread", publishedReportId: projectId, createdAt: now.getTime(),
  });
  await db.insert(schema.verificationLinks).values({
    id: projectId, projectId, targetRef: `target-${projectId}`, targetName: "Target",
  });
  await db.insert(schema.verificationSnapshots).values({
    id: projectId, linkId: projectId, fetchedAt: new Date(now.getTime() - 30_000),
    targetRef: `target-${projectId}`, targetName: "Target", verdict,
    verdictMethod: "kirin-verification.v1", evidenceDigest: "b".repeat(64),
  });
  await db.insert(schema.verificationSnapshotRuns).values({
    snapshotId: projectId, runRef: `run-${projectId}`, workflowRef: "wf", executor: "playwright",
    runVerdict: verdict === "verified" ? "passed" : "failed",
    statusCountsJson: verdict === "verified" ? counts : failedCounts,
  });
  return { authorId, reviewerId, ceoId };
}

async function decide(db, schema, ledger, evidence, evaluate, { projectId, phase = "planning", now }) {
  const snapshot = await evidence.collectGateEvidence(projectId, phase, { now });
  const evaluation = evaluate.evaluateGate(snapshot);
  const ids = await seedDecisionIds(db, schema, projectId);
  const row = await ledger.appendGateDecision(db, {
    projectId,
    phase,
    decision: "approved",
    evidenceDigest: evaluation.evidenceDigest,
    criteriaMethod: evaluation.method,
    evaluationJson: ledger.decisionEvaluationJson(evaluation),
    reviewerAgentId: ids.reviewerId,
    reviewerName: `Reviewer ${projectId}`,
    reviewerModelJson: { id: projectId * 10 + 2, provider: "anthropic", modelId: "reviewer", keySlot: null },
    actor: { userId: 1, agentId: ids.ceoId, username: "owner", name: "CEO" },
    reason: "Reviewed the current evidence.",
    createdAt: now,
    expiresAt: null,
  });
  return { snapshot, evaluation, decision: row, ...ids };
}

async function seedDecisionIds(_db, _schema, projectId) {
  return { reviewerId: projectId * 10 + 2, ceoId: 1 };
}

test("phase gate guard", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
  await t.test("guard completes the phase and starts the next one in one transaction", async () => {
    const loaded = await import("@/lib/project-phase-service");
    const ledger = await import("@/lib/sdlc-harness/gates/ledger");
    const evidence = await import("@/lib/sdlc-harness/gates/evidence");
    const evaluate = await import("@/lib/sdlc-harness/gates/evaluate");
    const now = new Date();
    const ids = await seedProject(db, schema, { projectId: 1, verdict: "verified", now });
    await withEnv(gates, async () => {
      const { evaluation } = await decide(db, schema, ledger, evidence, evaluate, { projectId: 1, now });
      assert.equal(evaluation.eligible, true);
      const result = await loaded.writeProjectPhaseStatus({
        projectId: 1, phase: "planning", status: "completed", actorId: ids.ceoId, actorName: "CEO 1",
        gate: { kind: "staff-session", userId: 1, agentId: ids.ceoId, username: "owner", actingRole: "manager" },
      });
      assert.equal(result.status, "completed");
      const phases = await db.select().from(schema.projectPhases).where(eq(schema.projectPhases.projectId, 1));
      assert.equal(phases.find((row) => row.phase === "planning").status, "completed");
      assert.equal(phases.find((row) => row.phase === "analysis").status, "in_progress");
      const activity = await db.select().from(schema.projectActivity).where(eq(schema.projectActivity.projectId, 1));
      assert.ok(activity.some((row) => row.detail.includes("Planning moved to completed")));
      assert.ok(activity.some((row) => row.detail.includes("Analysis started")));
      const decisions = await db.select().from(schema.phaseGateDecisions);
      assert.equal(decisions.length, 1);
      assert.equal(decisions[0].decision, "approved");
    });
  });

  await t.test("failed evidence blocks without risk acceptance and succeeds with exact acceptance", async () => {
    const loaded = await import("@/lib/project-phase-service");
    const ledger = await import("@/lib/sdlc-harness/gates/ledger");
    const evidence = await import("@/lib/sdlc-harness/gates/evidence");
    const evaluate = await import("@/lib/sdlc-harness/gates/evaluate");
    const now = new Date();
    const ids = await seedProject(db, schema, { projectId: 2, verdict: "failed", now });
    await withEnv(gates, async () => {
      const { evaluation } = await decide(db, schema, ledger, evidence, evaluate, { projectId: 2, now });
      assert.equal(evaluation.eligible, false);
      const finding = evaluation.blocking.find((entry) => entry.criterionId === "planning.verification-verdict:2");
      assert.ok(finding);
      const gate = { kind: "staff-session", userId: 1, agentId: ids.ceoId, username: "owner", actingRole: "manager" };
      await assert.rejects(
        () => loaded.writeProjectPhaseStatus({ projectId: 2, phase: "planning", status: "completed", actorId: ids.ceoId, actorName: "CEO 2", gate }),
        /not eligible/,
      );
      await ledger.appendRiskAcceptance(db, {
        projectId: 2, phase: "planning", evidenceDigest: evaluation.evidenceDigest, verdict: "failed",
        criterionId: finding.criterionId, scope: { linkIds: [2] },
        actor: { userId: 1, agentId: ids.ceoId, username: "owner", name: "CEO" },
        reason: "Accepted for the exact failed run.", createdAt: now,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      });
      const result = await loaded.writeProjectPhaseStatus({ projectId: 2, phase: "planning", status: "completed", actorId: ids.ceoId, actorName: "CEO 2", gate });
      assert.equal(result.status, "completed");
    });
  });

  await t.test("flag-off completion preserves the legacy writer without gate rows", async () => {
    const loaded = await import("@/lib/project-phase-service");
    const now = new Date();
    await seedProject(db, schema, { projectId: 3, verdict: "failed", now });
    await db.insert(schema.projectStatusRequests).values({ projectId: 3, note: "refresh", status: "open" });
    await withEnv({ SDLC_PHASE_GATES_ENABLED: undefined, SDLC_DELEGATION_ENABLED: undefined, RASQ_BASE_URL: undefined }, async () => {
      const result = await loaded.writeProjectPhaseStatus({
        projectId: 3, phase: "planning", status: "completed", actorId: null, actorName: "Legacy",
      });
      assert.equal(result.projectId, 3);
      assert.equal(result.phase, "planning");
      assert.equal(result.status, "completed");
      assert.ok(result.startedAt);
      assert.ok(result.completedAt);
      assert.ok(result.updatedAt);
      const phases = await db.select().from(schema.projectPhases).where(eq(schema.projectPhases.projectId, 3));
      assert.equal(phases.find((row) => row.phase === "planning").status, "completed");
      assert.equal(phases.find((row) => row.phase === "analysis").status, "in_progress");
      const activity = await db.select().from(schema.projectActivity).where(eq(schema.projectActivity.projectId, 3));
      assert.ok(activity.some((row) => row.action === "phase_status" && row.detail.includes("Planning moved to completed")));
      assert.ok(activity.some((row) => row.action === "phase_status" && row.detail.includes("Analysis started")));
      assert.ok(activity.some((row) => row.action === "status_request_resolved"));
      const requests = await db.select().from(schema.projectStatusRequests).where(eq(schema.projectStatusRequests.projectId, 3));
      assert.equal(requests[0].status, "done");
      const decisions = await db.select().from(schema.phaseGateDecisions).where(eq(schema.phaseGateDecisions.projectId, 3));
      const risks = await db.select().from(schema.phaseRiskAcceptances).where(eq(schema.phaseRiskAcceptances.projectId, 3));
      assert.equal(decisions.length, 0);
      assert.equal(risks.length, 0);
    });
  });

  await t.test("concurrent guarded completion has one winner and one conflict", async () => {
    const loaded = await import("@/lib/project-phase-service");
    const ledger = await import("@/lib/sdlc-harness/gates/ledger");
    const evidence = await import("@/lib/sdlc-harness/gates/evidence");
    const evaluate = await import("@/lib/sdlc-harness/gates/evaluate");
    const now = new Date();
    const ids = await seedProject(db, schema, { projectId: 4, verdict: "verified", now });
    await withEnv(gates, async () => {
      await decide(db, schema, ledger, evidence, evaluate, { projectId: 4, now });
      const gate = { kind: "staff-session", userId: 1, agentId: ids.ceoId, username: "owner", actingRole: "manager" };
      const write = () => loaded.writeProjectPhaseStatus({
        projectId: 4, phase: "planning", status: "completed", actorId: ids.ceoId, actorName: "CEO 4", gate,
      });
      const results = await Promise.allSettled([write(), write()]);
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
      assert.equal(results.filter((result) => result.status === "rejected").length, 1);
      const phases = await db.select().from(schema.projectPhases).where(eq(schema.projectPhases.projectId, 4));
      assert.equal(phases.filter((row) => row.status === "completed").length, 1);
      assert.equal(phases.filter((row) => row.status === "in_progress").length, 1);
    });
  });

  await t.test("reviewer model primary-slot aliases remain the same provenance family", async () => {
    const loaded = await import("@/lib/project-phase-service");
    const ledger = await import("@/lib/sdlc-harness/gates/ledger");
    const evidence = await import("@/lib/sdlc-harness/gates/evidence");
    const evaluate = await import("@/lib/sdlc-harness/gates/evaluate");
    const now = new Date();
    const ids = await seedProject(db, schema, { projectId: 5, verdict: "verified", now });
    await withEnv(gates, async () => {
      await decide(db, schema, ledger, evidence, evaluate, { projectId: 5, now });
      await db.update(schema.aiModels)
        .set({ keySlot: "ANTHROPIC_API_KEY" })
        .where(eq(schema.aiModels.id, 52));
      const result = await loaded.writeProjectPhaseStatus({
        projectId: 5,
        phase: "planning",
        status: "completed",
        actorId: ids.ceoId,
        actorName: "CEO",
        gate: { kind: "staff-session", userId: 1, agentId: ids.ceoId, username: "owner", actingRole: "manager" },
      });
      assert.equal(result.status, "completed");
    });
  });
});
});

test("guard fails closed when called while disabled or outside the gate phases", async () => {
  const loaded = await import("@/lib/sdlc-harness/gates/guard");
  const disabled = await loaded.guardPhaseCompletion(null, {
    projectId: 1,
    phase: "planning",
    status: "completed",
    actor: { id: 1, kind: "human", role: "manager", source: "session", name: "Manager" },
    now: new Date(),
  });
  assert.deepEqual(disabled, { ok: false, code: "disabled", message: "Phase gates are disabled." });
  await withEnv({ SDLC_PHASE_GATES_ENABLED: "true" }, async () => {
    const invalidPhase = await loaded.guardPhaseCompletion(null, {
      projectId: 1,
      phase: "unknown-phase",
      status: "completed",
      actor: { id: 1, kind: "human", role: "manager", source: "session", name: "Manager" },
      now: new Date(),
    });
    assert.equal(invalidPhase.ok, false);
    assert.equal(invalidPhase.code, "phase");
  });
});
