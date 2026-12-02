/**
 * QA harness for the Phase 3 CR-3A delegation identity & context substrate (issue #19).
 *
 * It runs the whole substrate against a disposable scratch database (unique temp file,
 * `npm run db:migrate`, closed afterwards) and exits non-zero on ANY failed check — a
 * refusal that did not fire, a bound that was violated, a secret that was not masked, or
 * a registry inventory change. Fixture canaries are secret-shaped on purpose; every
 * failure line is masked before it is printed, so the harness itself never leaks.
 *
 * Run through the app loader:
 *   npm run qa:delegation
 *
 * No .env is loaded: every gate value is set explicitly by the checks, so ambient
 * developer credentials or flags cannot change the outcome.
 */

import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "../tests/support/tooling-test-utils.mjs";

const { delegationEnabled } = await import("@/lib/sdlc-harness/delegation/flags");
const { resolveDelegationPrincipal } = await import("@/lib/sdlc-harness/delegation/identity");
const { buildDelegationContext, DELEGATION_BRIEF_MAX_BYTES, DELEGATION_CONTEXT_BODY_MAX_BYTES, DELEGATION_CONTEXT_TOTAL_MAX_BYTES, DELEGATION_CONTEXT_DOC_MAX, DELEGATION_SKILL_MAX } = await import("@/lib/sdlc-harness/delegation/context");
const { parseDelegationFindings, delegationToolPrincipal, delegationToolContext, DELEGATION_RAW_MAX_BYTES } = await import("@/lib/sdlc-harness/delegation/contracts");
const { setDelegationAuditSink } = await import("@/lib/sdlc-harness/delegation/audit");
const { RANKS } = await import("@/lib/hierarchy");

const ENABLED = { SDLC_DELEGATION_ENABLED: "true" };
const DISABLED = { SDLC_DELEGATION_ENABLED: undefined };

const maskSecrets = (text) => String(text).replace(
  /\b(?:Bearer\s+\S+|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA)[\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi,
  "[masked]",
);

const results = [];
async function check(name, run) {
  try {
    await run();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, error: maskSecrets(error?.message ?? error).split("\n")[0].slice(0, 200) });
  }
}

const makeAgent = (id, rank, extra = {}) => ({
  id,
  name: `Agent ${id}`,
  title: `Rank ${rank}`,
  rank,
  tier: "employee",
  room: "office",
  ...extra,
});

await check("flag: only the exact literal true enables the gate", () =>
  withEnv(DISABLED, async () => {
    assert.equal(delegationEnabled(), false, "absent");
    for (const value of ["", "1", "0", "True", "TRUE", " true ", "false", "yes", "on"]) {
      await withEnv({ SDLC_DELEGATION_ENABLED: value }, () => {
        assert.equal(delegationEnabled(), false, JSON.stringify(value));
      });
    }
    await withEnv(ENABLED, () => assert.equal(delegationEnabled(), true));
  }));

await withScratchDatabase(async ({ db, schema, client }) => {
  // --- Fixtures (canaries are secret-shaped on purpose). ---
  await db.insert(schema.agents).values([
    ...RANKS.map((rank, index) => makeAgent(index + 1, rank)),
    makeAgent(11, "staff", { isRetired: true, name: "Retired Secret Name" }),
    makeAgent(12, "bogus-rank"),
    makeAgent(13, "staff"),
    makeAgent(14, "staff", { name: "Drifter Secret Name" }),
    makeAgent(15, "officer", { name: "Leaky ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56" }),
  ]);
  await db.insert(schema.projects).values([
    { id: 1, code: "P1", name: "Project One", startDate: "2026-01-01", dueDate: "2026-06-01" },
    { id: 2, code: "P2", name: "Project Two", startDate: "2026-01-01", dueDate: "2026-06-01", archivedAt: Date.now() },
  ]);
  await db.insert(schema.projectMembers).values([
    ...RANKS.map((_rank, index) => ({ projectId: 1, agentId: index + 1 })),
    { projectId: 1, agentId: 11 },
    { projectId: 1, agentId: 12 },
    { projectId: 1, agentId: 15 },
    { projectId: 2, agentId: 13 },
  ]);
  await db.insert(schema.aiModels).values({ id: 1, label: "QA Model", provider: "openai", modelId: "qa-model", keySlot: "OPENCODE_API_KEY_2" });
  // Agent 1 (ceo rung) carries the model; every other ladder member has none.
  await db.update(schema.agents).set({ modelId: 1 }).where(eq(schema.agents.id, 1));
  await db.insert(schema.contextDocuments).values([
    { id: 1, title: "Staff note", audience: "staff", body: "Staff-visible guidance." },
    { id: 2, title: "Manager note", audience: "manager", body: "Manager-only token ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56" },
    { id: 3, title: "CEO note", audience: "ceo", body: "Executive-only guidance." },
    { id: 10, title: "Huge", audience: "staff", body: "x".repeat(19_000) },
  ]);
  await db.insert(schema.skills).values([
    { id: 1, name: "Alpha", slug: "alpha", definition: "Do alpha things." },
    { id: 2, name: "Beta", slug: "beta", definition: "beta key ghp_mm11nn22bb33cc44dd55ee66ff77gg88hh" },
  ]);
  // Skills belong to agent 10 (the staff rung), the child used by the context checks below.
  await db.insert(schema.agentSkills).values([{ agentId: 10, skillId: 1 }, { agentId: 10, skillId: 2 }]);

  // --- Flag-off: every entry point refuses and touches no table. ---
  const counters = { reads: 0 };
  const originals = {};
  for (const name of ["execute", "stream", "batch", "transaction"]) {
    originals[name] = client[name];
    if (typeof client[name] === "function") {
      const originalFn = client[name];
      client[name] = function counted(...args) {
        counters.reads += 1;
        return originalFn.apply(client, args);
      };
    }
  }
  try {
    await check("flag off: zero database reads across the substrate", () =>
      withEnv(DISABLED, async () => {
        assert.equal((await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 })).code, "disabled");
        assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 1, brief: "x" })).code, "disabled");
        assert.equal(parseDelegationFindings({ findings: [{ summary: "x" }] }).code, "disabled");
        assert.equal(counters.reads, 0, "the gate must close before any query is issued");
      }));

    await withEnv(ENABLED, async () => {
      // Counter sanity: the enabled path must be observable.
      const before = counters.reads;
      assert.equal((await resolveDelegationPrincipal({ projectId: 1, childAgentId: 2 })).ok, true);
      assert.ok(counters.reads > before, "the query counter must observe enabled reads");

      await check("identity: every rung of the 10-rank ladder resolves with its own rank", async () => {
        assert.equal(RANKS.length, 10);
        for (const [index, rank] of RANKS.entries()) {
          const resolved = await resolveDelegationPrincipal({ projectId: 1, childAgentId: index + 1 });
          assert.equal(resolved.ok, true, `${rank}: ${JSON.stringify(resolved)}`);
          assert.equal(resolved.child.rank, rank);
        }
      });

      await check("identity: model-slot resolution travels by reference, never by value", async () => {
        const withModel = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 });
        assert.equal(withModel.ok, true);
        assert.deepEqual(withModel.child.model, { id: 1, label: "QA Model", provider: "openai", modelId: "qa-model", keySlot: "OPENCODE_API_KEY_2" });
        const withoutModel = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 2 });
        assert.equal(withoutModel.child.model, null);
        // A dangling reference degrades to "no model attached" — never an error. Runs last
        // because it mutates the fixture the assertions above rely on.
        await db.delete(schema.aiModels).where(eq(schema.aiModels.id, 1));
        const dangling = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 });
        assert.equal(dangling.ok, true);
        assert.equal(dangling.child.model, null);
      });

      await check("identity: typed refusals are bounded and carry no child content", async () => {
        const cases = [
          [{ projectId: 1, childAgentId: 11 }, "retired_agent"],
          [{ projectId: 2, childAgentId: 13 }, "non_member"],
          [{ projectId: 1, childAgentId: 13 }, "non_member"],
          [{ projectId: 1, childAgentId: 14 }, "non_member"],
          [{ projectId: 1, childAgentId: 12 }, "unknown_rank"],
          [{ projectId: 1, childAgentId: 999 }, "unknown_agent"],
        ];
        for (const [input, code] of cases) {
          const refused = await resolveDelegationPrincipal(input);
          assert.equal(refused.ok, false, JSON.stringify(input));
          assert.equal(refused.code, code);
          assert.ok(refused.message.length <= 300, refused.message);
          assert.ok(!refused.message.includes("Secret Name"), refused.message);
        }
        for (const bad of [{ projectId: 0, childAgentId: 1 }, { projectId: 1, childAgentId: "1" }, null]) {
          assert.equal((await resolveDelegationPrincipal(bad)).code, "validation");
        }
      });

      await check("identity: roster text is redacted at the boundary", async () => {
        const leaky = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 15 });
        assert.equal(leaky.ok, true);
        assert.ok(leaky.child.name.includes("[masked]"));
        assert.ok(!leaky.child.name.includes("ghp_"));
      });

      await check("context: rank isolation holds (staff cannot see manager-audience context)", async () => {
        // Agent 10 is the staff rung; agent 8 is the manager rung of the ladder fixture.
        const staff = await buildDelegationContext({ projectId: 1, childAgentId: 10, brief: "Run deploy token ghp_zz11yy22xx33ww44vv55uu66tt77ss88qq." });
        assert.equal(staff.ok, true, JSON.stringify(staff));
        const ids = staff.value.documents.map((document) => document.id);
        assert.ok(ids.includes(1), "staff-audience context is included");
        assert.ok(!ids.includes(2) && !ids.includes(3), "manager/ceo context leaks to staff");
        assert.ok(!staff.value.promptBlock.includes("Manager-only") && !staff.value.promptBlock.includes("Executive-only"));
        assert.ok(staff.value.promptBlock.includes("[masked]"));
        assert.ok(!staff.value.promptBlock.includes("ghp_"), "promptBlock leaks a token");
        assert.ok(staff.value.skills.length === 2, "the staff child carries its assigned skills");
        const manager = await buildDelegationContext({ projectId: 1, childAgentId: 8, brief: "Coordinate." });
        assert.equal(manager.ok, true);
        assert.ok(manager.value.documents.some((document) => document.id === 2), "manager child sees manager context");
        assert.ok(!manager.value.promptBlock.includes("ghp_"));
      });

      await check("context: cross-project, archived-project and retired refusals", async () => {
        assert.equal((await buildDelegationContext({ projectId: 2, childAgentId: 10, brief: "x" })).code, "non_member");
        assert.equal((await buildDelegationContext({ projectId: 2, childAgentId: 13, brief: "x" })).code, "non_member");
        assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 11, brief: "x" })).code, "retired_agent");
        assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 999, brief: "x" })).code, "unknown_agent");
        assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 10, brief: "a".repeat(DELEGATION_BRIEF_MAX_BYTES + 1) })).code, "oversized");
      });

      await check("context: byte caps truncate explicitly and never grow", async () => {
        const built = await buildDelegationContext({ projectId: 1, childAgentId: 10, brief: "summarise" });
        assert.equal(built.ok, true);
        assert.equal(built.value.truncated, true, "the huge fixture body must set the explicit flag");
        const huge = built.value.documents.find((document) => document.id === 10);
        assert.ok(huge);
        assert.ok(Buffer.byteLength(huge.body) <= DELEGATION_CONTEXT_BODY_MAX_BYTES);
        assert.ok(huge.body.includes("…[truncated]"));
        assert.ok(built.value.documents.length <= DELEGATION_CONTEXT_DOC_MAX);
        assert.ok(built.value.skills.length <= DELEGATION_SKILL_MAX);
        assert.ok(built.value.bytes <= DELEGATION_CONTEXT_TOTAL_MAX_BYTES);
      });

      await check("context: isolation — no transcript, memory, scratch or artifact reads", async () => {
        const seen = [];
        const original = client.execute.bind(client);
        client.execute = async (...args) => {
          const sql = typeof args[0] === "string" ? args[0] : args[0]?.sql;
          if (typeof sql === "string") seen.push(sql);
          return original(...args);
        };
        try {
          assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 2, brief: "isolation" })).ok, true);
        } finally {
          client.execute = original;
        }
        assert.ok(seen.some((sql) => sql.includes("context_documents")));
        assert.ok(seen.some((sql) => sql.includes("agent_skills")));
        for (const table of ["chat_messages", "chat_memories", "agent_long_term_memories", "agent_scratch_files", "tool_execution_requests", "sdlc_artifacts"]) {
          assert.ok(!seen.some((sql) => sql.includes(table)), `must not read ${table}`);
        }
      });

      await check("contracts: bounds, truncation, redaction and fixed refusal messages", async () => {
        const minimal = parseDelegationFindings({ findings: [{ summary: "ok" }] });
        assert.equal(minimal.ok, true, JSON.stringify(minimal));
        assert.deepEqual(minimal.value, { findings: [{ summary: "ok", evidence: [] }], risks: [], evidence: [] });
        const capped = parseDelegationFindings({
          findings: Array.from({ length: 60 }, (_v, index) => ({ summary: `f${index}` })),
        });
        assert.equal(capped.ok, true);
        assert.equal(capped.value.findings.length, 50);
        assert.equal(capped.truncated, true);
        const leaky = parseDelegationFindings({ findings: [{ summary: "found ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56" }] });
        assert.equal(leaky.ok, true);
        assert.ok(!JSON.stringify(leaky.value).includes("ghp_"));
        const oversized = parseDelegationFindings({ findings: [{ summary: "a".repeat(DELEGATION_RAW_MAX_BYTES + 1_000) }] });
        assert.equal(oversized.code, "oversized");
        assert.ok(oversized.message.length <= 300);
        const cyclic = { findings: [{ summary: "HOSTILE-MARKER" }] };
        cyclic.findings.push(cyclic);
        for (const hostile of [cyclic, { findings: [{ summary: "x\u0000y" }] }, { findings: [{ summary: "x", extra: 1 }] }, { findings: [{ summary: 42 }] }, [1], null]) {
          const refused = parseDelegationFindings(hostile);
          assert.equal(refused.ok, false);
          assert.equal(refused.code, "invalid");
          assert.ok(!refused.message.includes("HOSTILE-MARKER"));
        }
      });

      await check("contracts: the child principal is the unchanged orchestrator shape", () => {
        assert.deepEqual(delegationToolPrincipal(7), { agentId: 7, source: "ai" });
        assert.throws(() => delegationToolPrincipal(0), TypeError);
        const context = delegationToolContext({ agentId: 7, requestId: "req-1", correlationId: "corr-1", toolRoot: "/srv/root" });
        assert.deepEqual(context.principal, { agentId: 7, source: "ai" });
        assert.throws(() => delegationToolContext({ agentId: 7, requestId: "req-1", correlationId: "corr-1", toolRoot: "relative" }), TypeError);
      });

      await check("audit: sdlc.delegation.* events are bounded, registered and secret-free", async () => {
        const lines = [];
        setDelegationAuditSink((line) => lines.push(line));
        try {
          await resolveDelegationPrincipal({ projectId: 1, childAgentId: 2 });
          await buildDelegationContext({ projectId: 1, childAgentId: 2, brief: "audit" });
          await resolveDelegationPrincipal({ projectId: 1, childAgentId: 999 });
        } finally {
          setDelegationAuditSink(null);
        }
        assert.ok(lines.length >= 3);
        for (const line of lines) {
          assert.match(JSON.parse(line).event, /^sdlc\.delegation\.[a-z0-9_]+$/);
          assert.ok(line.length <= 2000);
          assert.ok(!line.includes("ghp_"));
        }
      });
    });
  } finally {
    for (const name of ["execute", "stream", "batch", "transaction"]) client[name] = originals[name];
  }
});

await check("registry: still exactly 21 frozen tools, none delegation-related", async () => {
  // Dynamic on purpose: the registry graph pulls `@/db` in through `adapters/database.ts`,
  // and importing it before the scratch environment is set would cache the DB client
  // against the ambient environment.
  const { TOOLS } = await import("@/lib/tooling/registry");
  assert.equal(TOOLS.length, 21);
  assert.equal(Object.isFrozen(TOOLS), true);
  for (const tool of TOOLS) assert.ok(!tool.name.includes("delegat"), tool.name);
});

const failed = results.filter((result) => !result.ok);
const summary = {
  ok: failed.length === 0,
  harness: "qa-delegation",
  cr: "cr-3a",
  node: process.version,
  checks: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  failures: failed,
};
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);