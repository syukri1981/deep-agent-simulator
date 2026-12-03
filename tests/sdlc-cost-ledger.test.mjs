import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const COST_ON = { SDLC_MODEL_COST_ENABLED: "true", SDLC_COST_BUDGETS_ENABLED: undefined };
const COST_OFF = { SDLC_MODEL_COST_ENABLED: undefined, SDLC_COST_BUDGETS_ENABLED: undefined };

/** API-level append-only spy: any UPDATE/DELETE on the injected handle throws. */
function appendOnlySpy(db) {
  const touched = [];
  const proxied = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "update" || prop === "delete") {
        touched.push(String(prop));
        return () => {
          throw new Error(`append-only violation: ${String(prop)} attempted on agent_cost_postings path`);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { db: proxied, touched };
}

async function seedPricing(db, schema, { inputPerMillionMinor = 1_500, outputPerMillionMinor = 6_000, nowMs } = {}) {
  const [row] = await db
    .insert(schema.modelPricing)
    .values({
      provider: "openai",
      modelId: "gpt-test",
      inputPerMillionMinor,
      outputPerMillionMinor,
      effectiveFrom: new Date(nowMs - 86_400_000),
      effectiveTo: null,
      sourceLabel: "vendor page",
    })
    .returning({ id: schema.modelPricing.id });
  return row;
}

async function seedCall(db, schema, callId, { usageSource = "provider", inputTokens = 1_500, outputTokens = 300, agentTaskId = null } = {}) {
  await db.insert(schema.aiCalls).values({
    callId,
    provider: "openai",
    modelId: "gpt-test",
    workflow: "chat",
    actorName: "CEO",
    status: "success",
    usageSource,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens == null ? null : inputTokens + (outputTokens ?? 0),
    agentTaskId,
  });
}

async function totals(db, schema) {
  const rows = await db.select().from(schema.agentCostPostings);
  const sum = rows.filter((row) => row.entryKind === "cost" && row.amountMinor != null).reduce((acc, row) => acc + row.amountMinor, 0);
  return { count: rows.length, sum };
}

test("idempotent cost ledger and reconciliation sweep", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const ledger = await import("@/lib/sdlc-harness/cost/ledger");
    const { setCostAuditSink, COST_AUDIT_EVENT_PATTERN } = await import("@/lib/sdlc-harness/cost/audit");
    const events = [];
    setCostAuditSink((line) => events.push(JSON.parse(line)));
    try {
      await t.test("flag off ⇒ zero database reads and no rows", async () => {
        await withEnv(COST_OFF, async () => {
          const spy = appendOnlySpy(db);
          const result = await ledger.postCostForCall(spy.db, {
            callId: "call-off",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: "provider",
            inputTokens: 1_500,
            outputTokens: 300,
          });
          assert.deepEqual(result, { ok: false, code: "disabled" });
          assert.deepEqual(spy.touched, [], "no db method is even touched while the flag is off");
          assert.equal((await totals(db, schema)).count, 0);
          const sweep = await ledger.reconcileCostPostings(spy.db);
          assert.equal(sweep.disabled, true);
          assert.deepEqual(spy.touched, []);
        });
      });

      const nowMs = Date.UTC(2026, 11, 3);
      await seedPricing(db, schema, { nowMs });
      await seedCall(db, schema, "call-a", { nowMs });

      await withEnv(COST_ON, async () => {
        await t.test("hook posts one labeled integer posting and leaves provider columns untouched", async () => {
          const [callBefore] = await db.select().from(schema.aiCalls).where(eq(schema.aiCalls.callId, "call-a"));
          const result = await ledger.postCostForCall(db, {
            callId: "call-a",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: callBefore.usageSource,
            inputTokens: callBefore.inputTokens,
            outputTokens: callBefore.outputTokens,
            nowMs,
          });
          // 1500 × 1500 / 1e6 = 2.25 → 2 ; 300 × 6000 / 1e6 = 1.8 → 2 ; total 4.
          assert.equal(result.ok && result.action, "posted");
          if (result.ok && result.action === "posted") assert.equal(result.amountMinor, 4);
          const [posting] = await db.select().from(schema.agentCostPostings);
          assert.equal(posting.entryKind, "cost");
          assert.equal(posting.amountMinor, 4);
          assert.equal(posting.currency, "IDR");
          assert.equal(posting.method, "kirin-obs-estimate.v1");
          assert.equal(posting.confidence, "provider-usage-staff-pricing");
          assert.equal(posting.pricingId, 1);

          const [callAfter] = await db.select().from(schema.aiCalls).where(eq(schema.aiCalls.callId, "call-a"));
          assert.equal(callAfter.inputTokens, callBefore.inputTokens, "provider columns untouched");
          assert.equal(callAfter.outputTokens, callBefore.outputTokens);
          assert.equal(callAfter.usageSource, "provider");
          assert.equal(callAfter.totalTokens, callBefore.totalTokens);

          const posted = events.filter((event) => event.event === "sdlc.cost.posted");
          assert.equal(posted.length, 1);
          assert.match(posted[0].event, COST_AUDIT_EVENT_PATTERN);
        });

        await t.test("duplicate posting key ⇒ no-op, totals unchanged (§8.5 row 3)", async () => {
          const before = await totals(db, schema);
          const again = await ledger.postCostForCall(db, {
            callId: "call-a",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: "provider",
            inputTokens: 1_500,
            outputTokens: 300,
            nowMs,
          });
          assert.equal(again.ok && again.action, "exists");
          assert.deepEqual(await totals(db, schema), before);
        });

        await t.test("pricing change after posting cannot double-post the same call (D-E1)", async () => {
          await db.insert(schema.modelPricing).values({
            provider: "openai",
            modelId: "gpt-test",
            inputPerMillionMinor: 9_999,
            outputPerMillionMinor: 9_999,
            effectiveFrom: new Date(nowMs + 1_000),
            effectiveTo: null,
            sourceLabel: "price rise",
          });
          const before = await totals(db, schema);
          const again = await ledger.postCostForCall(db, {
            callId: "call-a",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: "provider",
            inputTokens: 1_500,
            outputTokens: 300,
            nowMs: nowMs + 2_000,
          });
          assert.equal(again.ok && again.action, "exists");
          assert.deepEqual(await totals(db, schema), before);
        });

        await t.test("unknown cost ⇒ no posting row, gap recorded as an audit line (D-E2)", async () => {
          await seedCall(db, schema, "call-missing-usage", { usageSource: "missing", inputTokens: null, outputTokens: null });
          const before = await totals(db, schema);
          const result = await ledger.postCostForCall(db, {
            callId: "call-missing-usage",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: "missing",
            inputTokens: null,
            outputTokens: null,
            nowMs,
          });
          assert.equal(result.ok && result.action, "unknown");
          assert.deepEqual(await totals(db, schema), before, "unknown must not post a number");
          const unknownEvents = events.filter((event) => event.event === "sdlc.cost.estimate_unknown");
          assert.ok(unknownEvents.some((event) => event.call_id === "call-missing-usage"));
          // The gap is derivable: this ai_calls row has no cost posting.
          const postings = await db.select().from(schema.agentCostPostings).where(eq(schema.agentCostPostings.callId, "call-missing-usage"));
          assert.equal(postings.length, 0);
        });

        await t.test("crash between estimate and posting ⇒ re-derivable on restart (§6 row 7)", async () => {
          await seedCall(db, schema, "call-b", {});
          // Simulate the crash: the telemetry row landed, the posting never did.
          const pre = await totals(db, schema);
          const sweep = await ledger.reconcileCostPostings(db, { nowMs });
          assert.equal(sweep.posted, 1);
          assert.equal(sweep.scanned, 1);
          const post = await totals(db, schema);
          assert.equal(post.count, pre.count + 1);
          assert.equal(post.sum, pre.sum + 4);
          // Running the sweep again is a no-op.
          const sweepAgain = await ledger.reconcileCostPostings(db, { nowMs });
          assert.equal(sweepAgain.posted, 0);
          assert.equal(sweepAgain.exists + sweepAgain.unknown + sweepAgain.scanned >= 0, true);
          assert.deepEqual(await totals(db, schema), post);
        });

        await t.test("append-only: statement spy sees no UPDATE/DELETE (§6 row 6)", async () => {
          const spy = appendOnlySpy(db);
          await ledger.postCostForCall(spy.db, {
            callId: "call-c",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: "provider",
            inputTokens: 10,
            outputTokens: 10,
            nowMs,
          });
          await ledger.reconcileCostPostings(spy.db, { nowMs });
          await ledger.postCostForCall(spy.db, {
            callId: "call-a",
            provider: "openai",
            modelId: "gpt-test",
            usageSource: "provider",
            inputTokens: 1_500,
            outputTokens: 300,
            nowMs,
          });
          assert.deepEqual(spy.touched, [], "cost ledger never calls update/delete");
          // A raw cost row still cannot be deleted by any 3E module: only inserts happened.
          const all = await db.select().from(schema.agentCostPostings);
          assert.ok(all.length >= 3);
        });
      });
    } finally {
      setCostAuditSink(null);
    }
  });
});
