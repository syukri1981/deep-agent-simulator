import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const env = { SDLC_PHASE_GATES_ENABLED: "true", SDLC_RISK_ACCEPTANCE_ENABLED: "true" };
const actor = { userId: 1, agentId: 1, username: "owner", name: "CEO" };
const digest = "a".repeat(64);

test("append-only decision and risk ledgers enforce expiry, revocation, and exact scope", async () => {
  await withScratchDatabase(async ({ db, schema }) => {
    const ledger = await import("@/lib/sdlc-harness/gates/ledger");
    // `@/db` is an ESM singleton, so every withScratchDatabase in one file shares the first
    // scratch connection; idempotent fixtures keep this test order-independent.
    await db.insert(schema.aiModels).values({ id: 1, label: "M", provider: "openai", modelId: "m", keySlot: null }).onConflictDoNothing();
    await db.insert(schema.agents).values({ id: 1, name: "CEO", title: "CEO", rank: "ceo", tier: "c_level", room: "office", modelId: 1, isOwner: true }).onConflictDoNothing();
    await db.insert(schema.authUsers).values({ id: 1, agentId: 1, username: "owner", passwordHash: "h", passwordSalt: "s", isActive: true, isOperator: true }).onConflictDoNothing();
    await db.insert(schema.projects).values({ id: 1, code: "P", name: "Project", startDate: "2026-01-01", dueDate: "2027-01-01" }).onConflictDoNothing();

    await withEnv(env, async () => {
      const now = new Date("2026-12-02T12:00:00Z");
      const evaluation = {
        phase: "planning", gatePhase: true, eligible: false, findings: [], blocking: [],
        evaluatedAt: now.toISOString(), evidenceDigest: digest, method: "ratih-phase-gate-criteria.v1",
      };
      const approved = await ledger.appendGateDecision(db, {
        projectId: 1, phase: "planning", decision: "approved", evidenceDigest: digest,
        criteriaMethod: evaluation.method, evaluationJson: ledger.decisionEvaluationJson(evaluation),
        reviewerAgentId: null, reviewerName: null, reviewerModelJson: null, actor,
        reason: "Approved.", createdAt: now, expiresAt: null,
      });
      assert.equal(ledger.usableApproval([approved], { projectId: 1, phase: "planning", evidenceDigest: digest, nowMs: now.getTime() })?.id, approved.id);

      const revoked = await ledger.revokeGateDecision(db, { target: approved, actor, reason: "Withdrawn.", createdAt: new Date(now.getTime() + 1) });
      const original = await db.select().from(schema.phaseGateDecisions).where(eq(schema.phaseGateDecisions.id, approved.id));
      assert.equal(original[0].decision, "approved", "revocation must not mutate the original row");
      assert.equal(revoked.decision, "revoked");
      assert.equal(ledger.usableApproval([approved, revoked], { projectId: 1, phase: "planning", evidenceDigest: digest, nowMs: now.getTime() + 2 }), null);
      await assert.rejects(() => ledger.revokeGateDecision(db, { target: revoked, actor, reason: "again", createdAt: now }), /cannot be revoked/);

      const later = await ledger.appendGateDecision(db, {
        projectId: 1, phase: "planning", decision: "approved", evidenceDigest: digest,
        criteriaMethod: evaluation.method, evaluationJson: ledger.decisionEvaluationJson(evaluation),
        reviewerAgentId: null, reviewerName: null, reviewerModelJson: null, actor,
        reason: "Re-approved after new review.", createdAt: new Date(now.getTime() + 10), expiresAt: null,
      });
      assert.equal(ledger.usableApproval([approved, revoked, later], { projectId: 1, phase: "planning", evidenceDigest: digest, nowMs: now.getTime() + 11 })?.id, later.id);

      const expiring = await ledger.appendGateDecision(db, {
        projectId: 1, phase: "planning", decision: "approved", evidenceDigest: digest,
        criteriaMethod: evaluation.method, evaluationJson: ledger.decisionEvaluationJson(evaluation),
        reviewerAgentId: null, reviewerName: null, reviewerModelJson: null, actor,
        reason: "Short approval.", createdAt: now, expiresAt: new Date(now.getTime() + 1_000),
      });
      assert.equal(ledger.usableApproval([expiring], { projectId: 1, phase: "planning", evidenceDigest: digest, nowMs: now.getTime() + 1_000 }), null);

      const finding = {
        criterionId: "planning.verification-verdict:1", phase: "planning", ok: false, verdict: "failed",
        reason: "failed", evidenceRefs: ["verification-link:1", "verification-run:r"],
        requiresHumanRiskAcceptance: true,
      };
      const scope = ledger.parseGateScope({ linkIds: [1], runRefs: ["r"] });
      assert.ok(scope);
      assert.equal(ledger.scopeCoversFinding(scope, finding), true);
      assert.equal(ledger.parseGateScope({ linkIds: [2] }).linkIds[0], 2);
      assert.equal(ledger.scopeCoversFinding({ linkIds: [2] }, finding), false);
      assert.equal(ledger.parseGateScope({}), null);
      assert.equal(ledger.parseGateScope({ linkIds: [1], extra: true }), null);

      const acceptance = await ledger.appendRiskAcceptance(db, {
        projectId: 1, phase: "planning", evidenceDigest: digest, verdict: "failed",
        criterionId: finding.criterionId, scope, actor, reason: "Accepted exact run.",
        createdAt: now, expiresAt: new Date(now.getTime() + 60_000),
      });
      const rows = [acceptance];
      assert.equal(ledger.acceptanceForFinding(rows, {
        projectId: 1, phase: "planning", evidenceDigest: digest, finding, nowMs: now.getTime(),
      })?.id, acceptance.id);
      const revokedRisk = await ledger.revokeRiskAcceptance(db, {
        target: acceptance, actor, reason: "No longer accepted.", createdAt: new Date(now.getTime() + 1),
      });
      assert.equal(ledger.riskAcceptanceRevoked([acceptance, revokedRisk], acceptance.id), true);
      assert.equal(ledger.acceptanceForFinding([acceptance, revokedRisk], {
        projectId: 1, phase: "planning", evidenceDigest: digest, finding, nowMs: now.getTime() + 2,
      }), null);
      assert.equal(ledger.usableRiskAcceptances([acceptance, revokedRisk], {
        projectId: 1, phase: "planning", evidenceDigest: digest, nowMs: now.getTime() + 2,
      }).length, 0);
      const originalRisk = await db.select().from(schema.phaseRiskAcceptances).where(eq(schema.phaseRiskAcceptances.id, acceptance.id));
      assert.equal(originalRisk[0].entryType, "acceptance", "revocation must not mutate the grant");
      await assert.rejects(() => ledger.revokeRiskAcceptance(db, {
        target: revokedRisk, actor, reason: "again", createdAt: now,
      }), /Only an acceptance/);

      // Owner-ratified TTL caps (CR-3D decisions 3 and 4, 2026-12-03): 48h for decisions,
      // 72h for risk acceptances. Inclusive at the cap, refused one minute over, so a later
      // widening has to be an explicit decision instead of an edit to a constant.
      const HOUR = 60 * 60 * 1000;
      assert.equal(ledger.GATE_DECISION_MAX_TTL_MS, 48 * HOUR);
      assert.equal(ledger.GATE_RISK_MAX_TTL_MS, 72 * HOUR);
      const ttlDecision = (ttlMs) => ledger.appendGateDecision(db, {
        projectId: 1, phase: "planning", decision: "approved", evidenceDigest: digest,
        criteriaMethod: evaluation.method, evaluationJson: ledger.decisionEvaluationJson(evaluation),
        reviewerAgentId: null, reviewerName: null, reviewerModelJson: null, actor,
        reason: "Bounded decision.", createdAt: now, expiresAt: new Date(now.getTime() + ttlMs),
      });
      await ttlDecision(48 * HOUR);
      await ttlDecision(6 * HOUR);
      await assert.rejects(() => ttlDecision(48 * HOUR + 60_000), /exceeds the approved maximum/);
      await assert.rejects(() => ttlDecision(72 * HOUR), /exceeds the approved maximum/,
        "the pre-decision 72h allowance must no longer be accepted");
      await ledger.appendRiskAcceptance(db, {
        projectId: 1, phase: "planning", evidenceDigest: digest, verdict: "failed",
        criterionId: finding.criterionId, scope, actor, reason: "Exact finding, long window.",
        createdAt: now, expiresAt: new Date(now.getTime() + 72 * HOUR),
      });
      await assert.rejects(() => ledger.appendRiskAcceptance(db, {
        projectId: 1, phase: "planning", evidenceDigest: digest, verdict: "failed",
        criterionId: "planning.verification-verdict:2", scope: { linkIds: [2] }, actor,
        reason: "Too long.", createdAt: now, expiresAt: new Date(now.getTime() + 72 * HOUR + 60_000),
      }), /exceeds the approved maximum/);
      // Expiry is optional: the fence against stale evidence is the guard recomputing the
      // digest, so a digest change invalidates an unexpired decision by itself.
      const unbounded = await ledger.appendGateDecision(db, {
        projectId: 1, phase: "planning", decision: "approved", evidenceDigest: digest,
        criteriaMethod: evaluation.method, evaluationJson: ledger.decisionEvaluationJson(evaluation),
        reviewerAgentId: null, reviewerName: null, reviewerModelJson: null, actor,
        reason: "Digest-bound, no TTL.", createdAt: now, expiresAt: null,
      });
      assert.equal(unbounded.expiresAt, null);
      assert.equal(ledger.usableApproval([unbounded], {
        projectId: 1, phase: "planning", evidenceDigest: "b".repeat(64), nowMs: now.getTime() + 60_000,
      }), null, "a changed digest must not authorize an unexpired decision");
      assert.equal(ledger.usableApproval([unbounded], {
        projectId: 1, phase: "planning", evidenceDigest: digest, nowMs: now.getTime() + 60_000,
      })?.id, unbounded.id);
    });

    await withEnv({ ...env, SDLC_RISK_ACCEPTANCE_ENABLED: undefined }, async () => {
      await assert.rejects(() => ledger.appendRiskAcceptance(db, {
        projectId: 1, phase: "planning", evidenceDigest: digest, verdict: "failed",
        criterionId: "planning.verification-verdict:1", scope: { linkIds: [1] }, actor,
        reason: "disabled", createdAt: new Date(), expiresAt: new Date(Date.now() + 1000),
      }), /disabled/);
    });
  });
});

test("ledger source is append-only and bounds evaluation payloads", async () => {
  const source = await readFile(path.join(root, "src/lib/sdlc-harness/gates/ledger.ts"), "utf8");
  assert.ok(!/\.update\(|\.delete\(/.test(source), "ledger must not issue updates or deletes");
  const { decisionEvaluationJson, GATE_EVALUATION_MAX_BYTES } = await import("@/lib/sdlc-harness/gates/ledger");
  const huge = {
    phase: "planning", gatePhase: true, eligible: false, evaluatedAt: "2026-12-02T12:00:00.000Z",
    evidenceDigest: "a".repeat(64), method: "m",
    findings: Array.from({ length: 100 }, (_, index) => ({
      criterionId: `c${index}`, phase: "planning", ok: false, reason: "x".repeat(500),
      evidenceRefs: Array.from({ length: 32 }, (_, ref) => `ref-${index}-${ref}`),
      requiresHumanRiskAcceptance: true,
    })),
    blocking: [],
  };
  assert.throws(() => decisionEvaluationJson(huge), /exceeds/);
  assert.ok(GATE_EVALUATION_MAX_BYTES === 16_384);
});

test("state-scoped risk acceptance covers only the exact emitted no-row finding", async () => {
  const ledger = await import("@/lib/sdlc-harness/gates/ledger");
  const finding = {
    criterionId: "planning.verification-verdict",
    phase: "planning",
    ok: false,
    verdict: "not-configured",
    reason: "not configured",
    evidenceRefs: ["gate-state:not-configured"],
    requiresHumanRiskAcceptance: true,
  };
  const scope = ledger.parseGateScope({ stateRefs: ["not-configured"] });
  assert.ok(scope);
  assert.equal(ledger.scopeCoversFinding(scope, finding), true);
  assert.equal(ledger.scopeCoversFinding({ stateRefs: ["unlinked"] }, finding), false);
  assert.equal(ledger.scopeCoversFinding({ linkIds: [1] }, finding), false);
  assert.equal(ledger.parseGateScope({ stateRefs: ["NOT CONFIGURED"] }), null);
  assert.equal(ledger.parseGateScope({ stateRefs: ["x".repeat(65)] }), null);
});

test("ledger rejects non-canonical decisions and exports the scope bound", async () => {
  const ledger = await import("@/lib/sdlc-harness/gates/ledger");
  assert.equal(ledger.GATE_MAX_SCOPE_REFS, 32);
  assert.equal(ledger.boundedGateReason("x".repeat(1_000)).length, 1_000);
  assert.equal(ledger.boundedGateReason("x".repeat(1_001)), null);
  assert.equal(ledger.boundedGateReason("   "), null);
  await withScratchDatabase(async (ctx) => {
    await assert.rejects(
      () => ledger.appendGateDecision(ctx.db, {
        projectId: 1,
        phase: "planning",
        decision: "pending",
        evidenceDigest: "a".repeat(64),
        criteriaMethod: "ratih-phase-gate-criteria.v1",
        evaluationJson: {},
        reviewerAgentId: null,
        reviewerName: null,
        reviewerModelJson: null,
        actor: { userId: 1, agentId: 1, username: "owner", name: "CEO" },
        reason: "r",
        createdAt: new Date(),
        expiresAt: null,
      }),
      /decision/i,
    );

    // The rejections above throw before any query, so they would still pass against a dead
    // connection. Prove the scratch database is live and that this file shares one database per
    // process (the row written by the first test in this file is visible here).
    const live = await ctx.db.select().from(ctx.schema.phaseGateDecisions);
    assert.ok(live.length > 0, "expected the first block's decision rows to be visible in this file");
    assert.equal(live[0].decision, "approved");
  });
});
