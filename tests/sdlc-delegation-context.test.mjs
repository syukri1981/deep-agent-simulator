import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";
import {
  DELEGATION_BRIEF_MAX_BYTES,
  DELEGATION_CONTEXT_BODY_MAX_BYTES,
  DELEGATION_CONTEXT_DOC_MAX,
  DELEGATION_CONTEXT_TOTAL_MAX_BYTES,
  DELEGATION_SKILL_MAX,
  buildDelegationContext,
} from "@/lib/sdlc-harness/delegation/context";
import { setDelegationAuditSink } from "@/lib/sdlc-harness/delegation/audit";

const enabled = { SDLC_DELEGATION_ENABLED: "true" };
const makeAgent = (id, rank, extra = {}) => ({
  id,
  name: `Agent ${id}`,
  title: `Rank ${rank}`,
  rank,
  tier: "employee",
  room: "office",
  ...extra,
});

test("child context is off without the exact literal true and reads nothing", () =>
  withEnv({ SDLC_DELEGATION_ENABLED: undefined }, async () => {
    const result = await buildDelegationContext({ projectId: 1, childAgentId: 1, brief: "hello" });
    assert.equal(result.ok, false);
    assert.equal(result.code, "disabled");
    assert.ok(result.message.length <= 300);
  }));

// One scratch database per test file: the DB client is cached process-wide.
test("child context is rank-filtered, isolated, redacted and byte-capped", () =>
  withScratchDatabase(async ({ db, schema, client }) => {
    await db.insert(schema.agents).values([
      makeAgent(1, "staff"),
      makeAgent(2, "manager"),
      makeAgent(3, "staff"),
      makeAgent(4, "staff", { isRetired: true }),
      makeAgent(5, "staff"),
      makeAgent(6, "officer"),
    ]);
    await db.insert(schema.projects).values([
      { id: 1, code: "P1", name: "Project One", startDate: "2026-01-01", dueDate: "2026-06-01" },
      { id: 2, code: "P2", name: "Project Two", startDate: "2026-01-01", dueDate: "2026-06-01", archivedAt: Date.now() },
    ]);
    await db.insert(schema.projectMembers).values([
      { projectId: 1, agentId: 1 },
      { projectId: 1, agentId: 2 },
      { projectId: 1, agentId: 4 },
      { projectId: 1, agentId: 5 },
      { projectId: 1, agentId: 6 },
      { projectId: 2, agentId: 3 },
    ]);
    await db.insert(schema.contextDocuments).values([
      { id: 1, title: "Staff note", audience: "staff", body: "Staff-visible guidance." },
      { id: 2, title: "Manager note", audience: "manager", body: "Manager-only guidance token ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56" },
      { id: 3, title: "CEO note", audience: "ceo", body: "Executive-only guidance." },
      { id: 4, title: "Officer note", audience: "officer", body: "Officer guidance." },
      { id: 5, title: "Staff canary", audience: "staff", body: "Deploy key ghp_zz99yy88xx77ww66vv55uu44tt33ss22rr in the runbook" },
    ]);
    await db.insert(schema.skills).values([
      { id: 1, name: "Alpha", slug: "alpha", definition: "Do alpha things." },
      { id: 2, name: "Beta", slug: "beta", definition: "beta key ghp_mm11nn22bb33cc44dd55ee66ff77gg88hh" },
      { id: 3, name: "Gamma", slug: "gamma", definition: "Manager-side skill.", playbookAudience: "manager" },
      { id: 4, name: "Bad Slug", slug: "Bad Slug", definition: "" },
    ]);
    await db.insert(schema.agentSkills).values([
      { agentId: 1, skillId: 1 },
      { agentId: 1, skillId: 2 },
      { agentId: 1, skillId: 4 },
      { agentId: 2, skillId: 3 },
    ]);

    await withEnv(enabled, async () => {
      // --- Clean fixture: the staff child sees staff-audience context only. ---
      const staffBuild = await buildDelegationContext({
        projectId: 1,
        childAgentId: 1,
        brief: "Run deploy token ghp_zz11yy22xx33ww44vv55uu66tt77ss88qq against staging.",
      });
      assert.equal(staffBuild.ok, true, JSON.stringify(staffBuild));
      const staff = staffBuild.value;
      assert.equal(staff.rank, "staff");
      assert.deepEqual(staff.documents.map((document) => document.id).sort((a, b) => a - b), [1, 5]);
      assert.ok(!staff.documents.some((document) => [2, 3, 4].includes(document.id)), "manager/ceo/officer context leaks to staff");
      assert.ok(!staff.promptBlock.includes("Manager-only") && !staff.promptBlock.includes("Executive-only") && !staff.promptBlock.includes("Officer guidance"));
      assert.ok(staff.promptBlock.includes("Staff-visible guidance."));
      // Redaction: the injected block never carries a secret-shaped token.
      assert.ok(staff.promptBlock.includes("[masked]"));
      assert.ok(!staff.promptBlock.includes("ghp_"), "promptBlock leaks a token");
      assert.ok(staff.brief.includes("[masked]"));
      assert.match(staff.promptBlock, /## Your assignment/);
      assert.match(staff.promptBlock, /## Workspace context \(written for Staff or below\)/);
      assert.match(staff.promptBlock, /## Your skills/);
      // Assigned skills: bounded brief lines, invalid slug neutralised, canary masked.
      assert.equal(staff.skills.length, 3);
      assert.deepEqual(staff.skills.find((skill) => skill.name === "Alpha"), { name: "Alpha", slug: "alpha", brief: "Alpha — Do alpha things." });
      const beta = staff.skills.find((skill) => skill.name === "Beta");
      assert.ok(beta.brief.includes("[masked]"), beta.brief);
      assert.ok(!beta.brief.includes("ghp_"));
      assert.deepEqual(staff.skills.find((skill) => skill.name === "Bad Slug"), { name: "Bad Slug", slug: null, brief: "Bad Slug" });
      assert.ok(staff.bytes === Buffer.byteLength(staff.promptBlock));
      assert.ok(staff.bytes <= DELEGATION_CONTEXT_TOTAL_MAX_BYTES);
      assert.equal(staff.truncated, false);

      // --- A manager child additionally sees manager- and officer-audience context. ---
      const managerBuild = await buildDelegationContext({ projectId: 1, childAgentId: 2, brief: "Coordinate the release." });
      assert.equal(managerBuild.ok, true);
      assert.equal(managerBuild.value.rank, "manager");
      assert.deepEqual(managerBuild.value.documents.map((document) => document.id).sort((a, b) => a - b), [1, 2, 4, 5]);
      assert.ok(managerBuild.value.promptBlock.includes("Manager-only guidance"));
      assert.ok(managerBuild.value.promptBlock.includes("[masked]"));
      assert.ok(!managerBuild.value.promptBlock.includes("ghp_"));
      assert.ok(!managerBuild.value.promptBlock.includes("Executive-only"));
      assert.deepEqual(managerBuild.value.skills.map((skill) => skill.name), ["Gamma"]);

      // --- Typed refusals: cross-project, archived project, retired, unknown, oversized, validation. ---
      const refusals = [
        [{ projectId: 2, childAgentId: 1, brief: "x" }, "non_member"],
        [{ projectId: 2, childAgentId: 3, brief: "x" }, "non_member"],
        [{ projectId: 1, childAgentId: 4, brief: "x" }, "retired_agent"],
        [{ projectId: 1, childAgentId: 999, brief: "x" }, "unknown_agent"],
        [{ projectId: 1, childAgentId: 1, brief: "a".repeat(DELEGATION_BRIEF_MAX_BYTES + 1) }, "oversized"],
        [{ projectId: 1, childAgentId: 1, brief: "nul\0brief" }, "validation"],
        [{ projectId: 0, childAgentId: 1, brief: "x" }, "validation"],
      ];
      for (const [input, code] of refusals) {
        const refused = await buildDelegationContext(input);
        assert.equal(refused.ok, false, JSON.stringify(code));
        assert.equal(refused.code, code);
        assert.ok(refused.message.length <= 300, refused.message);
        assert.ok(!refused.message.includes("ghp_"));
      }

      // --- Audit events: bounded, registered names, no secrets in the line. ---
      const lines = [];
      setDelegationAuditSink((line) => lines.push(line));
      try {
        assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 6, brief: "file the report" })).ok, true);
        assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 1, brief: "a".repeat(DELEGATION_BRIEF_MAX_BYTES + 1) })).code, "oversized");
        assert.equal((await buildDelegationContext({ projectId: 2, childAgentId: 1, brief: "x" })).code, "non_member");
      } finally {
        setDelegationAuditSink(null);
      }
      // The officer build emits identity_resolved (inside WP-A1) followed by context_built;
      // the oversized build emits context_refused; the cross-project build propagates the
      // identity refusal without adding a context-level event.
      assert.equal(lines.length, 4);
      for (const line of lines) {
        const parsed = JSON.parse(line);
        assert.match(parsed.event, /^sdlc\.delegation\.(context_built|context_refused|identity_resolved|identity_refused)$/);
        assert.ok(line.length <= 2000);
        assert.ok(!line.includes("ghp_"));
      }
      assert.equal(JSON.parse(lines[0]).event, "sdlc.delegation.identity_resolved");
      const built = JSON.parse(lines[1]);
      assert.equal(built.event, "sdlc.delegation.context_built");
      assert.equal(built.childAgentId, 6);
      assert.equal(built.rank, "officer");
      assert.equal(JSON.parse(lines[2]).event, "sdlc.delegation.context_refused");
      assert.equal(JSON.parse(lines[3]).code, "non_member");

      // --- Bounds: oversized bodies truncate with an explicit marker; counts cap. ---
      await db.insert(schema.contextDocuments).values([
        { id: 10, title: "Huge", audience: "staff", body: "x".repeat(19_000) },
        ...Array.from({ length: 30 }, (_value, index) => ({ id: 20 + index, title: `Bulk ${index}`, audience: "staff", body: "bulk" })),
      ]);
      await db.insert(schema.skills).values(
        Array.from({ length: 30 }, (_value, index) => ({
          id: 10 + index,
          name: `Cap Skill ${String(index).padStart(2, "0")}`,
          slug: `cap-skill-${String(index).padStart(2, "0")}`,
          definition: "capped",
        })),
      );
      await db.insert(schema.agentSkills).values(
        Array.from({ length: 30 }, (_value, index) => ({ agentId: 1, skillId: 10 + index })),
      );
      const capped = await buildDelegationContext({ projectId: 1, childAgentId: 1, brief: "summarise" });
      assert.equal(capped.ok, true);
      assert.equal(capped.value.documents.length, DELEGATION_CONTEXT_DOC_MAX);
      assert.equal(capped.value.skills.length, DELEGATION_SKILL_MAX);
      assert.equal(capped.value.truncated, true);
      const huge = capped.value.documents.find((document) => document.id === 10);
      assert.ok(huge, "the capped run must include the truncated big body");
      assert.ok(Buffer.byteLength(huge.body) <= DELEGATION_CONTEXT_BODY_MAX_BYTES);
      assert.ok(huge.body.includes("…[truncated]"));
      assert.ok(capped.value.bytes <= DELEGATION_CONTEXT_TOTAL_MAX_BYTES);

      // --- Isolation: the build never reads transcripts, memories, scratch files or tools. ---
      const seen = [];
      const original = client.execute.bind(client);
      client.execute = async (...args) => {
        const sql = typeof args[0] === "string" ? args[0] : args[0]?.sql;
        if (typeof sql === "string") seen.push(sql);
        return original(...args);
      };
      try {
        const isolated = await buildDelegationContext({ projectId: 1, childAgentId: 2, brief: "isolation check" });
        assert.equal(isolated.ok, true);
      } finally {
        client.execute = original;
      }
      assert.ok(seen.some((sql) => sql.includes("context_documents")), "spy must observe the context read");
      assert.ok(seen.some((sql) => sql.includes("agent_skills")), "spy must observe the skills read");
      for (const table of ["chat_messages", "chat_memories", "agent_long_term_memories", "agent_scratch_files", "tool_execution_requests", "sdlc_artifacts"]) {
        assert.ok(!seen.some((sql) => sql.includes(table)), `context build must not read ${table}`);
      }
    });
  }));