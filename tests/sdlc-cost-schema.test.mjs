import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { withScratchDatabase } from "./support/tooling-test-utils.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("3E cost schema migration is additive, repeatable and enforces ledger keys", async () => {
  await withScratchDatabase(async ({ db, schema, databaseUrl }) => {
    // Applied twice ⇒ no-op: the same proof the async schema test uses.
    const env = { ...process.env, DATABASE_URL: databaseUrl };
    delete env.TURSO_DATABASE_URL;
    delete env.TURSO_AUTH_TOKEN;
    delete env.DATABASE_AUTH_TOKEN;
    const again = spawnSync("npm", ["run", "db:migrate"], { env, encoding: "utf8", timeout: 120_000 });
    assert.equal(again.status, 0, again.stderr || again.stdout);

    // The migration that created the 3E objects must be additive only.
    const drizzleDir = path.join(root, "drizzle");
    const dirs = await readdir(drizzleDir);
    const creator = [];
    for (const dir of dirs) {
      const file = path.join(drizzleDir, dir, "migration.sql");
      const sqlText = await readFile(file, "utf8").catch(() => null);
      if (sqlText && sqlText.includes("CREATE TABLE `agent_cost_postings`")) creator.push({ dir, sqlText });
    }
    assert.equal(creator.length, 1, "exactly one migration creates agent_cost_postings");
    assert.doesNotMatch(creator[0].sqlText, /\b(DROP|RENAME)\b/i, "no DROP/RENAME in the 3E migration");
    assert.doesNotMatch(creator[0].sqlText, /\b(UPDATE|DELETE\s+FROM)\b/i, "no row rewrite in the 3E migration");
    assert.match(creator[0].sqlText, /ALTER TABLE `ai_calls` ADD `agent_task_id`/);

    // Correlation columns are nullable pass-throughs on ai_calls; the provider-reported
    // contract columns are untouched and stay null when no usage was reported.
    await db.insert(schema.aiCalls).values({
      callId: "call-1",
      provider: "openai",
      modelId: "gpt-test",
      agentTaskId: "task-1",
      runId: "run-1",
      delegationRunId: "del-1",
    });
    const [call] = await db.select().from(schema.aiCalls).where(eq(schema.aiCalls.callId, "call-1"));
    assert.equal(call.agentTaskId, "task-1");
    assert.equal(call.runId, "run-1");
    assert.equal(call.delegationRunId, "del-1");
    assert.equal(call.usageSource, "missing");
    assert.equal(call.inputTokens, null);
    assert.equal(call.outputTokens, null);
    assert.equal(call.totalTokens, null);

    // Unique posting key: duplicate rejected, distinct key accepted.
    const posting = {
      postingKey: "call-1:ratih-obs-estimate.v1:p1",
      callId: "call-1",
      provider: "openai",
      modelId: "gpt-test",
      pricingId: 1,
      amountMinor: 12_345,
      method: "ratih-obs-estimate.v1",
      confidence: "provider-usage-staff-pricing",
    };
    await db.insert(schema.agentCostPostings).values(posting);
    await assert.rejects(
      () => db.insert(schema.agentCostPostings).values({ ...posting, amountMinor: 999 }),
      "duplicate posting key must be rejected",
    );
    await db.insert(schema.agentCostPostings).values({ ...posting, postingKey: "call-2:ratih-obs-estimate.v1:p1", callId: "call-2" });

    // Promotion markers: exactly one per source posting; cost rows carry NULL promotes key
    // (two cost rows above already prove many NULLs are allowed by the unique index).
    await db.insert(schema.agentCostPostings).values({
      postingKey: "promote:call-1:ratih-obs-estimate.v1:p1",
      entryKind: "promotion",
      promotesPostingKey: "call-1:ratih-obs-estimate.v1:p1",
      callId: "call-1",
      provider: "openai",
      modelId: "gpt-test",
      method: "ratih-promotion.v1",
      confidence: "staff-action",
      amountMinor: null,
    });
    await assert.rejects(
      () => db.insert(schema.agentCostPostings).values({
        postingKey: "promote:call-1:ratih-obs-estimate.v1:p1:dup",
        entryKind: "promotion",
        promotesPostingKey: "call-1:ratih-obs-estimate.v1:p1",
        callId: "call-1",
        provider: "openai",
        modelId: "gpt-test",
        method: "ratih-promotion.v1",
        confidence: "staff-action",
        amountMinor: null,
      }),
      "a second promotion marker for the same source posting must be rejected",
    );

    // Pricing rows are staff-shaped integers with an optional expiry.
    await db.insert(schema.modelPricing).values({
      provider: "openai",
      modelId: "gpt-test",
      inputPerMillionMinor: 1_500,
      outputPerMillionMinor: 6_000,
      effectiveFrom: new Date("2026-01-01T00:00:00Z"),
      effectiveTo: null,
      sourceLabel: "vendor page",
    });
    const prices = await db.select().from(schema.modelPricing);
    assert.equal(prices.length, 1);
    assert.equal(prices[0].effectiveTo, null);
    assert.equal(prices[0].currency, "IDR");
  });
});
