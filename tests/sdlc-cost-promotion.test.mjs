import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const COST_ON = { SDLC_MODEL_COST_ENABLED: "true", SDLC_COST_BUDGETS_ENABLED: undefined };
const COST_OFF = { SDLC_MODEL_COST_ENABLED: undefined, SDLC_COST_BUDGETS_ENABLED: undefined };

function appendOnlySpy(db) {
  const touched = [];
  const proxied = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "update" || prop === "delete") {
        touched.push(String(prop));
        return () => {
          throw new Error(`append-only violation: ${String(prop)}`);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { db: proxied, touched };
}

test("promotion into finance_entries is idempotent and finance-gated", async (t) => {
  await withScratchDatabase(async ({ db, schema }) => {
    const promote = await import("@/lib/sdlc-harness/cost/promote");
    const { setCostAuditSink } = await import("@/lib/sdlc-harness/cost/audit");
    const events = [];
    setCostAuditSink((line) => events.push(JSON.parse(line)));
    try {
      await db.insert(schema.projects).values({ id: 1, code: "PROMO", name: "Promo", startDate: "2026-01-01", dueDate: "2027-01-01" });
      await db.insert(schema.agentCostPostings).values([
        {
          postingKey: "call-1:ratih-obs-estimate.v1:p1",
          entryKind: "cost",
          callId: "call-1",
          projectId: 1,
          provider: "openai",
          modelId: "gpt-test",
          pricingId: 1,
          amountMinor: 42_000,
          method: "ratih-obs-estimate.v1",
          confidence: "provider-usage-staff-pricing",
        },
        {
          postingKey: "call-scopedless:ratih-obs-estimate.v1:p1",
          entryKind: "cost",
          callId: "call-scopedless",
          projectId: null,
          provider: "openai",
          modelId: "gpt-test",
          pricingId: 1,
          amountMinor: 7_000,
          method: "ratih-obs-estimate.v1",
          confidence: "provider-usage-staff-pricing",
        },
      ]);

      await t.test("flag off ⇒ disabled before any database access", async () => {
        await withEnv(COST_OFF, async () => {
          const spy = appendOnlySpy(db);
          const result = await promote.promoteCostPosting(spy.db, {
            postingKey: "call-1:ratih-obs-estimate.v1:p1",
            actorName: "CEO",
            financeWriteAllowed: true,
          });
          assert.deepEqual(result, { ok: false, code: "disabled" });
          assert.deepEqual(spy.touched, [], "zero db reads while the flag is off");
          assert.equal((await db.select().from(schema.financeEntries)).length, 0);
        });
      });

      await withEnv(COST_ON, async () => {
        await t.test("first promotion writes exactly one finance row and one marker (D-E8)", async () => {
          const result = await promote.promoteCostPosting(db, {
            postingKey: "call-1:ratih-obs-estimate.v1:p1",
            actorName: "CEO",
            actorId: null,
            financeWriteAllowed: true,
          });
          assert.equal(result.ok, true);
          if (!result.ok) return;
          const entries = await db.select().from(schema.financeEntries);
          assert.equal(entries.length, 1);
          assert.equal(entries[0].projectId, 1);
          assert.equal(entries[0].amountMinor, 42_000);
          assert.equal(entries[0].createdByName, "CEO");
          assert.match(entries[0].description, /call-1:ratih-obs-estimate\.v1:p1/);

          const markers = await db.select().from(schema.agentCostPostings).where(eq(schema.agentCostPostings.entryKind, "promotion"));
          assert.equal(markers.length, 1);
          assert.equal(markers[0].promotesPostingKey, "call-1:ratih-obs-estimate.v1:p1");
          assert.equal(markers[0].amountMinor, null, "promotion markers carry no amount");
          assert.equal(markers[0].method, "ratih-promotion.v1");

          // The source cost row is untouched — append, never a revision.
          const [costRow] = await db.select().from(schema.agentCostPostings).where(eq(schema.agentCostPostings.postingKey, "call-1:ratih-obs-estimate.v1:p1"));
          assert.equal(costRow.amountMinor, 42_000);
          assert.equal(costRow.entryKind, "cost");

          const promoted = events.filter((event) => event.event === "sdlc.cost.promoted");
          assert.equal(promoted.length, 1);
          assert.equal(promoted[0].finance_entry_id, result.financeEntryId);
        });

        await t.test("repeat promotion ⇒ already_promoted, still exactly one pair (§8.5 row 3)", async () => {
          const again = await promote.promoteCostPosting(db, {
            postingKey: "call-1:ratih-obs-estimate.v1:p1",
            actorName: "CEO",
            financeWriteAllowed: true,
          });
          assert.deepEqual(again, { ok: false, code: "already_promoted" });
          assert.equal((await db.select().from(schema.financeEntries)).length, 1);
          const markers = await db.select().from(schema.agentCostPostings).where(eq(schema.agentCostPostings.entryKind, "promotion"));
          assert.equal(markers.length, 1);
          assert.equal(events.filter((event) => event.event === "sdlc.cost.promoted").length, 1);
        });

        await t.test("refusals: unknown key, unscoped posting, and a failed finance gate", async () => {
          const unknown = await promote.promoteCostPosting(db, {
            postingKey: "no-such-key",
            actorName: "CEO",
            financeWriteAllowed: true,
          });
          assert.deepEqual(unknown, { ok: false, code: "not_found" });

          // D-E3: no project scope ⇒ refuse (finance_entries.project_id is NOT NULL).
          const unscoped = await promote.promoteCostPosting(db, {
            postingKey: "call-scopedless:ratih-obs-estimate.v1:p1",
            actorName: "CEO",
            financeWriteAllowed: true,
          });
          assert.deepEqual(unscoped, { ok: false, code: "no_project" });

          // D-E9 defence in depth: even a valid posting refuses without the caller's gate.
          const forbidden = await promote.promoteCostPosting(db, {
            postingKey: "call-1:ratih-obs-estimate.v1:p1",
            actorName: "CEO",
            financeWriteAllowed: false,
          });
          assert.deepEqual(forbidden, { ok: false, code: "forbidden" });

          assert.equal((await db.select().from(schema.financeEntries)).length, 1, "no refusal wrote a row");
          const markers = await db.select().from(schema.agentCostPostings).where(eq(schema.agentCostPostings.entryKind, "promotion"));
          assert.equal(markers.length, 1);
        });

        await t.test("promotion never changes cost totals (entry_kind filter)", async () => {
          const { projectSpendMinor } = await import("@/lib/sdlc-harness/cost/budget");
          assert.equal(await projectSpendMinor(db, 1), 42_000, "markers are excluded from spend");
        });

        await t.test("staff action shell composes the existing finance gate (D-E9)", async () => {
          const source = await readFile(new URL("../src/app/actions.ts", import.meta.url), "utf8");
          const start = source.indexOf("export async function promoteCostPostingAction");
          assert.ok(start > 0, "promotion action exists");
          const body = source.slice(start);
          assert.match(body, /await requireStaffAccess\(\)/);
          assert.match(body, /access\.mode !== "session"/);
          assert.match(body, /await getFinanceView\(\)/);
          assert.match(body, /financeAccess\(view\)\.canWrite/);
          assert.match(body, /botForView\(workspace, view\)/);
          assert.match(body, /import\("@\/lib\/sdlc-harness\/cost\/promote"\)/);
          assert.match(body, /revalidatePath\("\/finance"\)/);
          assert.match(body, /revalidatePath\("\/audit"\)/);
        });
      });
    } finally {
      setCostAuditSink(null);
    }
  });
});
