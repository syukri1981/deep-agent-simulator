import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const enabled = {
  SDLC_ASYNC_TASKS_ENABLED: "true",
  SDLC_DELEGATION_ENABLED: "true",
  SDLC_MODEL_COST_ENABLED: "true",
  SDLC_COST_BUDGETS_ENABLED: "true",
};

test("cost budgets open the 3C breaker and resume only by recorded decision", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const budget = await import("@/lib/sdlc-harness/cost/budget");
    const flags = await import("@/lib/sdlc-harness/cost/flags");
    const ledger = await import("@/lib/sdlc-harness/cost/ledger");
    const tasks = await import("@/lib/sdlc-harness/async/tasks");
    const { setCostAuditSink } = await import("@/lib/sdlc-harness/cost/audit");
    const { recordAiCall } = await import("@/lib/ai-calls");

    const events = [];
    setCostAuditSink((line) => events.push(JSON.parse(line)));
    const statements = [];
    db.session.options.logger = { logQuery: (query) => statements.push(String(query)) };

    try {
      // Seed mirrors the async-controls fixture: parent/child agents, one project, two tasks.
      await db.insert(schema.agents).values([
        { id: 1, name: "Parent", title: "Manager", rank: "manager", tier: "management", room: "office" },
        { id: 2, name: "Child", title: "Staff", rank: "staff", tier: "employee", room: "office" },
      ]);
      await db.insert(schema.projects).values({ id: 1, code: "COSTBRK", name: "Cost Breaker", startDate: "2026-01-01", dueDate: "2027-01-01" });
      await db.insert(schema.projectMembers).values([{ projectId: 1, agentId: 1 }, { projectId: 1, agentId: 2 }]);
      const make = (id) => ({
        id, kind: "task", parentKey: "p", launchKey: id, idempotencyKey: id, bodyHash: "hash",
        status: "queued", projectId: 1, parentAgentId: 1, childAgentId: 2,
        createdAt: Date.now(), updatedAt: Date.now(), deadlineAt: Date.now() + 600_000,
      });
      await db.insert(schema.agentAsyncTasks).values([make("task-1"), make("task-2"), make("task-3")]);
      await db.insert(schema.projectBudgets).values({ projectId: 1, budgetMinor: 2 }); // tiny: any real posting breaches
      await db.insert(schema.modelPricing).values({
        provider: "openai", modelId: "gpt-test",
        inputPerMillionMinor: 1_500, outputPerMillionMinor: 6_000,
        effectiveFrom: new Date(Date.now() - 86_400_000), effectiveTo: null, sourceLabel: "vendor",
      });
      await db.insert(schema.aiCalls).values({
        callId: "call-breach", provider: "openai", modelId: "gpt-test", workflow: "chat",
        actorName: "CEO", status: "success", usageSource: "provider",
        inputTokens: 1_500, outputTokens: 300, totalTokens: 1_800, agentTaskId: "task-2",
      });

      await withEnv(enabled, async () => {
        await t.test("flag matrix: budgets are subordinate to the master (D-E6)", () => {
          assert.equal(flags.costBudgetsEnabled({ SDLC_MODEL_COST_ENABLED: "true", SDLC_COST_BUDGETS_ENABLED: "true" }), true);
          assert.equal(flags.costBudgetsEnabled({ SDLC_MODEL_COST_ENABLED: undefined, SDLC_COST_BUDGETS_ENABLED: "true" }), false);
          assert.equal(flags.costBudgetsEnabled({ SDLC_MODEL_COST_ENABLED: "true", SDLC_COST_BUDGETS_ENABLED: undefined }), false);
          assert.equal(flags.modelCostEnabled({ SDLC_COST_BUDGETS_ENABLED: "true" }), false);
          assert.equal(flags.costBudgetsEnabled({ SDLC_MODEL_COST_ENABLED: "1", SDLC_COST_BUDGETS_ENABLED: "true" }), false, "exact literal only");
        });

        await t.test("no budget row ⇒ no limit and no pause, whatever the spend (D-E3)", async () => {
          await db.insert(schema.agentCostPostings).values({
            postingKey: "nobudget:1", entryKind: "cost", callId: "call-nobudget", projectId: 2,
            provider: "openai", modelId: "gpt-test", pricingId: 1, amountMinor: 999_999_999,
            method: "kirin-obs-estimate.v1", confidence: "provider-usage-staff-pricing",
          });
          const status = await budget.checkProjectBudget(db, 2);
          assert.equal(status.ok && status.scope, "no_budget");
          assert.equal(status.ok && status.spentMinor, 999_999_999);
          const breaches = events.filter((event) => event.event === "sdlc.cost.breach").length;
          assert.equal(breaches, 0);
        });

        await t.test("baseline: claims work while the control is resumed", async () => {
          assert.equal(await tasks.resumeBackgroundTasks(), true);
          const claim = await tasks.claimTask("task-1");
          assert.equal(claim.ok, true);
          assert.equal((await tasks.completeTask("task-1", claim.token, claim.attempt, "succeeded")).ok, true);
        });

        await t.test("over-budget posting opens the breaker through the existing 3C control", async () => {
          const result = await ledger.postCostForCall(db, {
            callId: "call-breach",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: "provider",
            inputTokens: 1_500,
            outputTokens: 300,
            correlation: { agentTaskId: "task-2" },
          });
          assert.equal(result.ok && result.action, "posted");
          if (result.ok && result.action === "posted") assert.equal(result.projectId, 1);

          const breaches = events.filter((event) => event.event === "sdlc.cost.breach");
          assert.equal(breaches.length, 1);
          assert.equal(breaches[0].budget_minor, 2);
          assert.ok(breaches[0].spent_minor > breaches[0].budget_minor);

          // Background is fenced: the claim sees the opened control (§7 row 3 / §8.5 row 5).
          assert.equal((await tasks.claimTask("task-2")).code, "paused");
          // E-3 detector part 1: cost breach ⇔ the 3C paused control event exists.
          const controlEvents = await db
            .select()
            .from(schema.agentAsyncTaskEvents)
            .where(eq(schema.agentAsyncTaskEvents.taskId, "__sdlc_async_pause_control__"));
          assert.ok(controlEvents.some((event) => event.event === "sdlc.async.paused"));

          // The same posting again is a no-op and must not re-open or re-count.
          const again = await ledger.postCostForCall(db, {
            callId: "call-breach", provider: "openai", modelId: "gpt-test",
            usageSource: "provider", inputTokens: 1_500, outputTokens: 300,
            correlation: { agentTaskId: "task-2" },
          });
          assert.equal(again.ok && again.action, "exists");
          assert.equal(events.filter((event) => event.event === "sdlc.cost.breach").length, 1);
        });

        await t.test("budgets gate off (master on) ⇒ posting lands but never pauses", async () => {
          await withEnv({ ...enabled, SDLC_COST_BUDGETS_ENABLED: undefined }, async () => {
            const before = events.filter((event) => event.event === "sdlc.cost.breach").length;
            await db.insert(schema.aiCalls).values({
              callId: "call-budgets-off", provider: "openai", modelId: "gpt-test", workflow: "chat",
              actorName: "CEO", status: "success", usageSource: "provider",
              inputTokens: 1_500, outputTokens: 300, totalTokens: 1_800, agentTaskId: "task-2",
            });
            const result = await ledger.postCostForCall(db, {
              callId: "call-budgets-off", provider: "openai", modelId: "gpt-test",
              usageSource: "provider", inputTokens: 1_500, outputTokens: 300,
              correlation: { agentTaskId: "task-2" },
            });
            assert.equal(result.ok && result.action, "posted");
            assert.equal(events.filter((event) => event.event === "sdlc.cost.breach").length, before);
            assert.equal((await tasks.claimTask("task-2")).code, "paused", "still paused from the earlier breach — budget-off never resumes");
          });
        });

        await t.test("foreground human work is never blocked while the breaker is open", async () => {
          // The breaker must fence only background claims. Foreground telemetry…
          const before = (await db.select().from(schema.aiCalls)).length;
          await recordAiCall({
            provider: "openai", modelId: "gpt-test", workflow: "chat", actorId: null,
            actorName: "CEO", status: "success", latencyMs: 3,
            responseJson: { usage: { prompt_tokens: 10, completion_tokens: 5 } },
          });
          assert.equal((await db.select().from(schema.aiCalls)).length, before + 1);
          // …and a staff finance-ledger write (the addFinanceEntry path is a plain insert).
          await db.insert(schema.financeEntries).values({
            projectId: 1, category: "other", description: "foreground fixture",
            amountMinor: 1_000, incurredOn: "2026-12-03", createdByName: "CEO",
          });
          assert.equal((await db.select().from(schema.financeEntries)).length, 1);
          // Background stays fenced throughout.
          assert.equal((await tasks.claimTask("task-2")).code, "paused");
        });

        await t.test("resume requires a reason and records the decision before the flip (§8.5 row 5)", async () => {
          const refused = await budget.recordBreakerResume({ actor: "CEO", reason: "   " });
          assert.equal(refused.ok, false);
          assert.equal((await tasks.claimTask("task-2")).code, "paused", "no recorded decision ⇒ still paused");

          const resumed = await budget.recordBreakerResume({ actor: "CEO", reason: "budget row corrected" });
          assert.equal(resumed.ok && resumed.resumed, true);

          const decisions = events.filter((event) => event.event === "sdlc.cost.resume_decision");
          assert.equal(decisions.length, 1);
          assert.equal(decisions[0].actor, "CEO");
          assert.equal(decisions[0].reason, "budget row corrected");
          const decisionIndex = events.findIndex((event) => event.event === "sdlc.cost.resume_decision");
          const appliedIndex = events.findIndex((event) => event.event === "sdlc.cost.resume_applied");
          assert.ok(decisionIndex >= 0 && decisionIndex < appliedIndex, "decision is recorded before the control flip");

          // Background claims work again, and exactly one claim wins.
          const claim = await tasks.claimTask("task-2");
          assert.equal(claim.ok, true);
          assert.equal((await tasks.claimTask("task-2")).code, "not_claimable", "the winner holds the claim");
          const first = await tasks.claimTask("task-3");
          const second = await tasks.claimTask("task-3");
          assert.equal(first.ok, true);
          assert.equal(second.ok, false, "exactly one winner per task");
          assert.equal(second.code, "not_claimable");
        });

        await t.test("append-only SQL across the whole breaker flow", () => {
          const violations = statements.filter((query) => /update\s|delete\s/i.test(query) && /agent_cost_postings/i.test(query));
          assert.deepEqual(violations, [], "no UPDATE/DELETE ever touches agent_cost_postings");
        });
      });
    } finally {
      setCostAuditSink(null);
    }
  });
});
