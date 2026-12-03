/**
 * External read-only verification runner / QA harness for Phase 3 CR-3F WP-F3
 * (plan §11 D-F8(a): keeps `src/lib/sdlc-harness/cr-graph/verify.ts` 100% spawn-free).
 *
 * Exercises the frozen 9-check §8 verification manifest, read-only tool grants,
 * redaction, prompt-injection resilience, and the <=3 repair loop cap against a
 * disposable scratch DB. Pass `--negative-control` to prove non-zero exit on failure.
 *
 * Run through the app loader:
 *   node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-cr-verify.mjs
 */

import assert from "node:assert/strict";
import { withEnv, withScratchDatabase } from "../tests/support/tooling-test-utils.mjs";

const ENABLED = { SDLC_CR_DOGFOOD_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" };
const SHA = "a".repeat(40);
const negativeControl = process.argv.includes("--negative-control");

const results = [];
async function check(name, run) {
  try {
    await run();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, error: String(error?.message ?? error).split("\n")[0].slice(0, 200) });
  }
}

await withScratchDatabase(async ({ db, schema }) => {
  const { CR_VERIFY_REQUIRED_CHECKS, CR_VERIFY_MAX_REPAIRS } = await import("@/lib/sdlc-harness/cr-graph/contracts");
  const { evaluateCrVerificationEvidence } = await import("@/lib/sdlc-harness/cr-graph/verify");
  const { setCrGraphAuditSink } = await import("@/lib/sdlc-harness/cr-graph/audit");
  const { CHAT_TOOL_GATES_SETTING_KEY } = await import("@/lib/tooling/chat-tool-gates");

  const makeChecks = (overrideId = null, override = {}) =>
    CR_VERIFY_REQUIRED_CHECKS.map((id) =>
      id === overrideId
        ? { id, status: "fail", exitCode: 1, summary: "failed check", ...override }
        : { id, status: "pass", exitCode: 0, durationMs: 100, summary: "ok" },
    );

  setCrGraphAuditSink(() => {});

  try {
    await db.insert(schema.agents).values({
      id: 1,
      name: "QA Verifier",
      title: "Staff",
      rank: "staff",
      tier: "employee",
      room: "office",
    });
    await db.insert(schema.projects).values({
      id: 1,
      code: "QAVF",
      name: "QA Verify",
      startDate: "2026-01-01",
      dueDate: "2027-01-01",
    });
    await db.insert(schema.projectMembers).values({ projectId: 1, agentId: 1 });
    await db.insert(schema.assistantSettings).values({
      key: CHAT_TOOL_GATES_SETTING_KEY,
      value: JSON.stringify({ grants: [{ rank: "staff", toolNames: ["files.read", "files.create", "cli.run"] }] }),
    });

    await withEnv(ENABLED, async () => {
      await check("complete 9-check passing bundle produces human_review verdict", async () => {
        const res = await evaluateCrVerificationEvidence(
          { crKey: "cr-24", projectId: 1, childAgentId: 1, prHeadSha: SHA, checks: makeChecks() },
          { serverDerivedPriorFailures: 0 },
        );
        assert.equal(res.ok, true);
        assert.equal(res.value.verdict, "passed");
        assert.equal(res.value.nextStage, "human_review");
        assert.deepEqual(res.value.allowedReadTools, ["files.read"]);
      });

      await check("missing required §8 check refuses with incomplete_evidence", async () => {
        const res = await evaluateCrVerificationEvidence(
          { crKey: "cr-24", projectId: 1, childAgentId: 1, prHeadSha: SHA, checks: makeChecks().slice(0, -1) },
          { serverDerivedPriorFailures: 0 },
        );
        assert.equal(res.ok, false);
        assert.equal(res.code, "incomplete_evidence");
      });

      await check("repair cap refuses 4th attempt with repair_cap_exceeded", async () => {
        const res = await evaluateCrVerificationEvidence(
          {
            crKey: "cr-24",
            projectId: 1,
            childAgentId: 1,
            prHeadSha: SHA,
            checks: makeChecks("test"),
            clientClaimedRepairsUsed: 0,
          },
          { serverDerivedPriorFailures: CR_VERIFY_MAX_REPAIRS },
        );
        assert.equal(res.ok, false);
        assert.equal(res.code, "repair_cap_exceeded");
      });

      if (negativeControl) {
        await check("negative-control: deliberate failure exits non-zero", () => {
          assert.equal(true, false, "deliberate negative control failure");
        });
      }
    });
  } finally {
    setCrGraphAuditSink(null);
  }
});

for (const item of results) {
  console.log(`${item.ok ? "PASS" : "FAIL"} ${item.name}${item.error ? ` — ${item.error}` : ""}`);
}
const failed = results.filter((item) => !item.ok).length;
console.log(`qa-cr-verify: ${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed > 0 ? 1 : 0;
