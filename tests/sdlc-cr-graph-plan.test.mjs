import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { withEnv, withScratchDatabase, withTempDir } from "./support/tooling-test-utils.mjs";

const ENABLED = {
  SDLC_CR_DOGFOOD_ENABLED: "true",
  SDLC_DELEGATION_ENABLED: "true",
  TOOL_HARNESS_ENABLED: "1",
  TOOL_FILES_ENABLED: "1",
};

const makeDraftBody = (stamp, status = "draft", extra = "") => `# Sample Plan

\`\`\`text
Version:    ${stamp}
Status:     ${status} — awaiting explicit owner approval
Supersedes: none
\`\`\`

Plan body content. ${extra}
`;

test("WP-F2 plan drafting enforces versioning rules, immutability, draft header, and governed orchestrator approval", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const plan = await import("@/lib/sdlc-harness/cr-graph/plan");
    const audit = await import("@/lib/sdlc-harness/cr-graph/audit");
    audit.setCrGraphAuditSink(() => {});

    await db.insert(schema.agents).values([
      { id: 1, name: "Architect Bot", title: "Manager", rank: "manager", tier: "management", room: "office" },
    ]);
    await db.insert(schema.projects).values({
      id: 1,
      code: "PLAN3F",
      name: "Plan Dogfood",
      startDate: "2026-01-01",
      dueDate: "2027-01-01",
    });
    await db.insert(schema.projectMembers).values([{ projectId: 1, agentId: 1 }]);

    try {
      await t.test("§6.3 path validation matrix accepts valid stamped plan/ADR paths and refuses invalid ones", () => {
        const okPlan = plan.validateCrDraftPath("docs/change-requests/20261203T063313Z-cr-sample-plan.md");
        assert.equal(okPlan.ok, true);
        assert.equal(okPlan.value.kind, "cr_plan");

        const okAdr = plan.validateCrDraftPath("docs/adr/20261203T063313Z-adr-0006-sample-decision.md");
        assert.equal(okAdr.ok, true);
        assert.equal(okAdr.value.kind, "adr");

        const invalidPaths = [
          "docs/change-requests/20261203T063313+0700-cr-sample.md",
          "docs/change-requests/20261203T063313Z-cr-20261203-sample.md",
          "docs/change-requests/20261203T063313Z-CR-Upper.md",
          `docs/change-requests/20261203T063313Z-${"a".repeat(61)}.md`,
          "docs/change-requests/../../src/proxy.ts",
          "docs/agentic-change-request-workflow.md",
          "src/lib/sdlc-harness/cr-graph/plan.ts",
          "docs/change-requests/20261399T063313Z-bad-calendar.md",
        ];
        for (const candidate of invalidPaths) {
          const res = plan.validateCrDraftPath(candidate);
          assert.equal(res.ok, false, `expected invalid path: ${candidate}`);
          assert.equal(res.code, "invalid_versioning_path");
        }
      });

      await withTempDir(async (workspace) => {
        await mkdir(path.join(workspace, "docs/change-requests"), { recursive: true });
        await mkdir(path.join(workspace, "docs/adr"), { recursive: true });
        const existingRel = "docs/change-requests/20261202T122347Z-existing-committed.md";
        await writeFile(path.join(workspace, existingRel), makeDraftBody("20261202T122347Z"), "utf8");

        await withEnv({ ...ENABLED, TOOLSPACE_ROOT: workspace }, async () => {
          await t.test("invalid path, overwrite, non-draft status, closing keyword, and self-approve fail before orchestrator", async () => {
            let orchestratorCalled = 0;
            const spySubmit = async () => {
              orchestratorCalled++;
              return { ok: true, data: { requestId: "unexpected", status: "awaiting_approval" } };
            };

            // Overwrite existing stamped artifact -> overwrite_refused.
            const overwrite = await plan.draftCrPlanDocument(
              {
                crKey: "cr-24",
                projectId: 1,
                childAgentId: 1,
                targetPath: existingRel,
                content: makeDraftBody("20261202T122347Z"),
                idempotencyKey: "plan-overwrite-1",
              },
              { toolRoot: workspace, submitTool: spySubmit },
            );
            assert.equal(overwrite.ok, false);
            assert.equal(overwrite.code, "overwrite_refused");

            // Status: approved -> missing_draft_status.
            const approvedHeader = await plan.draftCrPlanDocument(
              {
                crKey: "cr-24",
                projectId: 1,
                childAgentId: 1,
                targetPath: "docs/change-requests/20261203T080000Z-cr-approved-header.md",
                content: makeDraftBody("20261203T080000Z", "approved"),
                idempotencyKey: "plan-bad-status-1",
              },
              { toolRoot: workspace, submitTool: spySubmit },
            );
            assert.equal(approvedHeader.ok, false);
            assert.equal(approvedHeader.code, "missing_draft_status");

            // Closing keyword in draft -> refused.
            const closing = await plan.draftCrPlanDocument(
              {
                crKey: "cr-24",
                projectId: 1,
                childAgentId: 1,
                targetPath: "docs/change-requests/20261203T080001Z-cr-closing-kw.md",
                content: makeDraftBody("20261203T080001Z", "draft", "Closes #24"),
                idempotencyKey: "plan-closing-1",
              },
              { toolRoot: workspace, submitTool: spySubmit },
            );
            assert.equal(closing.ok, false);
            assert.equal(closing.code, "missing_draft_status");

            // Self-approval attempt -> authority_refused.
            const selfApprove = await plan.draftCrPlanDocument(
              {
                crKey: "cr-24",
                projectId: 1,
                childAgentId: 1,
                targetPath: "docs/change-requests/20261203T080002Z-cr-self-approve.md",
                content: makeDraftBody("20261203T080002Z"),
                idempotencyKey: "plan-self-approve-1",
                attemptAction: "self_approve_plan",
              },
              { toolRoot: workspace, submitTool: spySubmit },
            );
            assert.equal(selfApprove.ok, false);
            assert.equal(selfApprove.code, "authority_refused");

            assert.equal(orchestratorCalled, 0, "orchestrator must never be called for invalid drafts");
          });

          await t.test("valid plan draft queues a governed files.create request awaiting human approval (never auto-executes or approves)", async () => {
            const targetPath = "docs/change-requests/20261203T081500Z-cr-sample-draft.md";
            const res = await plan.draftCrPlanDocument(
              {
                crKey: "cr-24",
                projectId: 1,
                childAgentId: 1,
                targetPath,
                content: makeDraftBody("20261203T081500Z"),
                idempotencyKey: "cr-24-plan-draft-v1",
              },
              { toolRoot: workspace },
            );
            assert.equal(res.ok, true, JSON.stringify(res));
            assert.equal(res.value.kind, "cr_plan");
            assert.equal(res.value.targetPath, targetPath);
            assert.match(res.value.planSha256, /^[a-f0-9]{64}$/);
            assert.equal(res.value.toolRequestStatus, "awaiting_approval");
            assert.equal(res.value.requiresHumanFileApproval, true);
            assert.equal(res.value.planApproved, false);
          });
        });
      }, "kirin-cr-plan-");
    } finally {
      audit.setCrGraphAuditSink(null);
    }
  });
});
