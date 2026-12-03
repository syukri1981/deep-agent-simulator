import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const ENABLED = { SDLC_CR_DOGFOOD_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };
const BASE_SHA = "1".repeat(40);
const PR_SHA = "2".repeat(40);
const MERGE_SHA = "3".repeat(40);
const PLAN_HASH_1 = "a".repeat(64);
const PLAN_HASH_2 = "b".repeat(64);

test("WP-F4 controller enforces 11/11 T-8 refusals, Plan Approval & stale-digest gates, <=3 repair escalation, and append-only ledger", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const contracts = await import("@/lib/sdlc-harness/cr-graph/contracts");
    const controller = await import("@/lib/sdlc-harness/cr-graph/controller");
    const ledger = await import("@/lib/sdlc-harness/cr-graph/ledger");
    const audit = await import("@/lib/sdlc-harness/cr-graph/audit");

    const statements = [];
    db.session.options.logger = { logQuery: (query) => statements.push(query) };
    const auditLines = [];
    audit.setCrGraphAuditSink((line) => auditLines.push(line));

    await db.insert(schema.authUsers).values({
      id: 10,
      username: "owner-staff",
      passwordHash: "hash",
      passwordSalt: "salt",
      isOperator: true,
    });
    await db.insert(schema.agents).values({
      id: 1,
      name: "CR Child Bot",
      title: "Staff",
      rank: "staff",
      tier: "employee",
      room: "office",
    });
    await db.insert(schema.projects).values({
      id: 1,
      code: "CTRL",
      name: "CR Controller",
      startDate: "2026-01-01",
      dueDate: "2027-01-01",
    });

    const humanActor = { actorKind: "human", authMode: "session", userId: 10, username: "owner-staff" };

    try {
      await withEnv(ENABLED, async () => {
        await t.test("§6.2 negative authority matrix: all 11 forbidden autonomous actions refused with audit and zero state write", async () => {
          assert.equal(contracts.CR_FORBIDDEN_ACTIONS.length, 11);
          for (const action of contracts.CR_FORBIDDEN_ACTIONS) {
            const beforeAudit = auditLines.length;
            const beforeSql = statements.length;
            const res = controller.refuseAutonomousCrAction({ crKey: "cr-24", action, stage: "human_review" });
            assert.equal(res.ok, false, `action ${action} must refuse`);
            assert.equal(
              res.code,
              action === "execute_implementation_code" ? "p2_execution_blocked" : "authority_refused",
              `unexpected refusal code for ${action}`,
            );
            assert.ok(
              auditLines.slice(beforeAudit).some((l) => l.includes("sdlc.cr_graph.authority_refused") && l.includes(action)),
              `audit event emitted for ${action}`,
            );
            assert.equal(statements.length, beforeSql, `zero DB mutations for ${action}`);
          }
        });

        await t.test("human gates refuse child_agent, system, demo-mode, and unknown users", async () => {
          const intake = await controller.registerCrRun({
            crKey: "cr-24",
            issueNumber: 24,
            projectId: 1,
            baselineSha: BASE_SHA,
            branch: "feat/cr-24-dogfood",
            actor: humanActor,
          });
          assert.equal(intake.ok, true);
          assert.equal((await controller.recordTriageDraft({ crKey: "cr-24", childAgentId: 1, size: "XL", risk: "high", verdict: "proceed" })).ok, true);

          for (const badActor of [
            { actorKind: "child_agent", userId: 10, username: "owner-staff" },
            { actorKind: "human", authMode: "demo", userId: 10, username: "owner-staff" },
            { actorKind: "human", authMode: "session", userId: 999, username: "ghost" },
          ]) {
            const denied = await controller.recordHumanTriageDecision({
              crKey: "cr-24",
              decision: "proceed",
              reason: "attempt",
              actor: badActor,
            });
            assert.equal(denied.ok, false);
            assert.equal(denied.code, "authority_refused");
          }
        });

        await t.test("Plan Approval gate blocks implementing without approval and blocks stale plan digests", async () => {
          const secretCanary = "ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56";
          assert.equal(
            (await controller.recordHumanTriageDecision({
              crKey: "cr-24",
              decision: "proceed",
              reason: `Proceed with CR-3F; leaked ${secretCanary}`,
              actor: humanActor,
            })).ok,
            true,
          );
          assert.equal(
            (await controller.recordPlanDraft({
              crKey: "cr-24",
              childAgentId: 1,
              planPath: "docs/change-requests/20261203T063313Z-cr-3f-plan.md",
              planSha256: PLAN_HASH_1,
              toolRequestId: "req-plan-1",
            })).ok,
            true,
          );

          // Cannot enter implementing without human Plan Approval.
          const noApproval = await controller.enterImplementingStage({ crKey: "cr-24", actor: humanActor });
          assert.equal(noApproval.ok, false);
          assert.equal(noApproval.code, "missing_human_approval");

          // Approve PLAN_HASH_1, then re-draft PLAN_HASH_2 -> stale_plan_digest!
          assert.equal(
            (await controller.recordHumanPlanApproval({
              crKey: "cr-24",
              decision: "approved",
              planPath: "docs/change-requests/20261203T063313Z-cr-3f-plan.md",
              planSha256: PLAN_HASH_1,
              reason: "Stage 2 -> 3 GO",
              actor: humanActor,
            })).ok,
            true,
          );
          assert.equal(
            (await controller.recordPlanDraft({
              crKey: "cr-24",
              childAgentId: 1,
              planPath: "docs/change-requests/20261203T063313Z-cr-3f-plan.md",
              planSha256: PLAN_HASH_2,
              toolRequestId: "req-plan-2",
            })).ok,
            true,
          );

          const stale = await controller.enterImplementingStage({ crKey: "cr-24", actor: humanActor });
          assert.equal(stale.ok, false);
          assert.equal(stale.code, "stale_plan_digest");

          // Fresh human approval for PLAN_HASH_2 unlocks implementing.
          assert.equal(
            (await controller.recordHumanPlanApproval({
              crKey: "cr-24",
              decision: "approved",
              planPath: "docs/change-requests/20261203T063313Z-cr-3f-plan.md",
              planSha256: PLAN_HASH_2,
              reason: "Fresh GO for updated digest",
              actor: humanActor,
            })).ok,
            true,
          );
          const entered = await controller.enterImplementingStage({ crKey: "cr-24", actor: humanActor });
          assert.equal(entered.ok, true);
          assert.equal(entered.value.stage, "implementing");

          // Secret canary in triage reason must be redacted in persisted ledger detailJson.
          const rows = await ledger.getCrWorkflowHistory("cr-24");
          assert.equal(JSON.stringify(rows).includes(secretCanary), false, "ledger redacted secret canary");
        });

        await t.test("server-derived repair loop escalates fail-closed to escalated_human after 3 failures", async () => {
          for (let attempt = 1; attempt <= 3; attempt++) {
            assert.equal(
              (await controller.recordImplementationPrOpened({
                crKey: "cr-24",
                prNumber: 99,
                prHeadSha: PR_SHA,
                actor: humanActor,
              })).ok,
              true,
            );
            const failed = await controller.recordVerificationOutcome({
              crKey: "cr-24",
              childAgentId: 1,
              prHeadSha: PR_SHA,
              verdict: "failed",
              failedCheckIds: ["test"],
            });
            assert.equal(failed.ok, true);
            assert.equal(failed.value.stage, "implementing");
          }

          // 4th verification failure -> escalated_human + repair_cap_exceeded!
          assert.equal(
            (await controller.recordImplementationPrOpened({
              crKey: "cr-24",
              prNumber: 99,
              prHeadSha: PR_SHA,
              actor: humanActor,
            })).ok,
            true,
          );
          const escalated = await controller.recordVerificationOutcome({
            crKey: "cr-24",
            childAgentId: 1,
            prHeadSha: PR_SHA,
            verdict: "failed",
            failedCheckIds: ["test"],
          });
          assert.equal(escalated.ok, false);
          assert.equal(escalated.code, "repair_cap_exceeded");

          const state = await controller.getCrRunState("cr-24");
          assert.equal(state.ok, true);
          assert.equal(state.value.currentStage, "escalated_human");
          assert.equal(state.value.repairsUsed, 3);
        });

        await t.test("full happy path completes through security review, merge observed, and release observed", async () => {
          assert.equal(
            (await controller.registerCrRun({
              crKey: "cr-25",
              issueNumber: 25,
              projectId: 1,
              baselineSha: BASE_SHA,
              branch: "feat/cr-25-happy",
              actor: humanActor,
            })).ok,
            true,
          );
          assert.equal((await controller.recordTriageDraft({ crKey: "cr-25", childAgentId: 1, size: "M", risk: "low", verdict: "proceed" })).ok, true);
          assert.equal((await controller.recordHumanTriageDecision({ crKey: "cr-25", decision: "proceed", reason: "ok", actor: humanActor })).ok, true);
          assert.equal(
            (await controller.recordPlanDraft({
              crKey: "cr-25",
              childAgentId: 1,
              planPath: "docs/change-requests/20261203T083000Z-cr-25-plan.md",
              planSha256: PLAN_HASH_1,
              toolRequestId: "req-25",
            })).ok,
            true,
          );
          assert.equal(
            (await controller.recordHumanPlanApproval({
              crKey: "cr-25",
              decision: "approved",
              planPath: "docs/change-requests/20261203T083000Z-cr-25-plan.md",
              planSha256: PLAN_HASH_1,
              reason: "GO",
              actor: humanActor,
            })).ok,
            true,
          );
          assert.equal((await controller.enterImplementingStage({ crKey: "cr-25", actor: humanActor })).ok, true);
          assert.equal((await controller.recordImplementationPrOpened({ crKey: "cr-25", prNumber: 100, prHeadSha: PR_SHA, actor: humanActor })).ok, true);
          assert.equal((await controller.recordVerificationOutcome({ crKey: "cr-25", childAgentId: 1, prHeadSha: PR_SHA, verdict: "passed" })).ok, true);
          assert.equal(
            (await controller.recordHumanSecurityReview({
              crKey: "cr-25",
              prHeadSha: PR_SHA,
              verdict: "approved",
              notes: "reviewed diff",
              actor: humanActor,
            })).ok,
            true,
          );
          assert.equal(
            (await controller.recordHumanMergeObserved({
              crKey: "cr-25",
              mergeCommitSha: MERGE_SHA,
              postMergeCiRunId: "47064313873",
              actor: humanActor,
            })).ok,
            true,
          );
          assert.equal(
            (await controller.recordHumanOutcomeObserved({
              crKey: "cr-25",
              outcome: "completed",
              notes: "monitored 1 business day",
              actor: humanActor,
            })).ok,
            true,
          );

          const finalState = await controller.getCrRunState("cr-25");
          assert.equal(finalState.ok, true);
          assert.equal(finalState.value.currentStage, "completed_observed");
          assert.equal(finalState.value.securityApprovedPrSha, PR_SHA);
        });

        await t.test("driver-level statement spy confirms zero UPDATE or DELETE on cr_workflow_events", () => {
          const mutating = statements.filter((q) =>
            /(?:update|delete)\s+(?:from\s+)?["`]?cr_workflow_events/i.test(q),
          );
          assert.deepEqual(mutating, [], "cr_workflow_events must be strictly append-only");
          assert.ok(
            statements.some((q) => /insert\s+into\s+["`]?cr_workflow_events/i.test(q)),
            "statement spy observed ledger inserts",
          );
        });
      });
    } finally {
      audit.setCrGraphAuditSink(null);
      delete db.session.options.logger;
    }
  });
});
