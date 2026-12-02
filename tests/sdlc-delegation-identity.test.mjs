import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";
import {
  DELEGATION_REFUSAL_CODES,
  DELEGATION_REFUSAL_MAX_CHARS,
  resolveDelegationPrincipal,
} from "@/lib/sdlc-harness/delegation/identity";
import { setDelegationAuditSink } from "@/lib/sdlc-harness/delegation/audit";
import { RANKS } from "@/lib/hierarchy";

const enabled = { SDLC_DELEGATION_ENABLED: "true" };
const disabled = { SDLC_DELEGATION_ENABLED: undefined };
const makeAgent = (id, rank, extra = {}) => ({
  id,
  name: `Agent ${id}`,
  title: `Rank ${rank}`,
  rank,
  tier: "employee",
  room: "office",
  ...extra,
});

test("the delegation gate is off without the exact literal true", () =>
  withEnv(disabled, async () => {
    const { delegationEnabled } = await import("@/lib/sdlc-harness/delegation/flags");
    assert.equal(delegationEnabled(), false);
    const result = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 });
    assert.equal(result.ok, false);
    assert.equal(result.code, "disabled");
    assert.ok(result.message.length <= DELEGATION_REFUSAL_MAX_CHARS);
  }));

// One scratch database per test file: the DB client is cached process-wide, exactly like
// the other sdlc-harness suites.
test("child principals are DB-verified, refusals are typed, audit events are bounded", () =>
  withScratchDatabase(async ({ db, schema }) => {
    assert.equal(RANKS.length, 10, "the ladder fixture must cover all ten ranks");
    await db.insert(schema.agents).values([
      // One member per rung of the ladder, ids 1..10.
      ...RANKS.map((rank, index) => makeAgent(index + 1, rank)),
      // 11: retired member — retirement outranks membership in the refusal order.
      makeAgent(11, "staff", { isRetired: true, name: "Retired Secret Name" }),
      // 12: member with a rank string outside the closed ladder.
      makeAgent(12, "bogus-rank"),
      // 13: member only of an archived project.
      makeAgent(13, "staff", { name: "Outsider Secret Name" }),
      // 14: not a member of any project.
      makeAgent(14, "staff", { name: "Drifter Secret Name" }),
      // 15: roster fields carrying a secret canary — the DTO must mask it.
      makeAgent(15, "officer", { name: "Leaky ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56", department: "Ops token=sk-abcdefghijklmnopqrstuvwxyz" }),
      // 16/17: audit-sink fixtures (kept apart from the ladder ids above).
      makeAgent(16, "manager"),
      makeAgent(17, "staff", { isRetired: true, name: "Ghost Audit Canary ghp_zz99yy88xx77ww66vv55uu44tt33ss22rr" }),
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
      { projectId: 1, agentId: 16 },
      { projectId: 1, agentId: 17 },
      { projectId: 2, agentId: 13 },
    ]);
    await db.insert(schema.aiModels).values({
      id: 1,
      label: "Test Model",
      provider: "openai",
      modelId: "test-model-x",
      keySlot: "OPENCODE_API_KEY_2",
    });
    await db.update(schema.agents).set({ modelId: 1 }).where(eq(schema.agents.id, 1));

    await withEnv(enabled, async () => {
      // Every rung of the ladder resolves with its own rank — never an inherited one.
      for (const [index, rank] of RANKS.entries()) {
        const resolved = await resolveDelegationPrincipal({ projectId: 1, childAgentId: index + 1 });
        assert.equal(resolved.ok, true, `${rank}: ${JSON.stringify(resolved)}`);
        assert.equal(resolved.child.rank, rank);
        assert.equal(resolved.child.agentId, index + 1);
      }
      // Model-slot resolution: the slot reference travels, the key value never does.
      const withModel = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 });
      assert.deepEqual(withModel.child.model, {
        id: 1,
        label: "Test Model",
        provider: "openai",
        modelId: "test-model-x",
        keySlot: "OPENCODE_API_KEY_2",
      });
      const withoutModel = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 2 });
      assert.equal(withoutModel.child.model, null);
      // A dangling model reference degrades to "no model attached", never an error.
      await db.delete(schema.aiModels).where(eq(schema.aiModels.id, 1));
      const dangling = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 });
      assert.equal(dangling.ok, true);
      assert.equal(dangling.child.model, null);

      // Roster text is redacted and bounded at the identity boundary.
      const leaky = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 15 });
      assert.equal(leaky.ok, true);
      assert.ok(leaky.child.name.includes("[masked]"), leaky.child.name);
      assert.ok(!leaky.child.name.includes("ghp_"));
      assert.ok(leaky.child.department.includes("[masked]"), leaky.child.department);
      assert.ok(leaky.child.name.length <= 120 && leaky.child.department.length <= 120);

      // Typed refusals: retired, non-member (incl. archived project), unknown rank, unknown agent.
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
        assert.ok(DELEGATION_REFUSAL_CODES.includes(refused.code));
        assert.ok(refused.message.length <= DELEGATION_REFUSAL_MAX_CHARS, refused.message);
        // Refusal text never carries child content (names/personas) — only the fixed message.
        assert.ok(!refused.message.includes("Secret Name"), refused.message);
      }

      // Identifier validation precedes every database read.
      for (const input of [
        { projectId: 0, childAgentId: 1 },
        { projectId: 1, childAgentId: -1 },
        { projectId: 1.5, childAgentId: 1 },
        { projectId: 1, childAgentId: "1" },
        { projectId: 1, childAgentId: Number.NaN },
        null,
      ]) {
        const refused = await resolveDelegationPrincipal(input);
        assert.equal(refused.ok, false, JSON.stringify(input));
        assert.equal(refused.code, "validation");
      }

      // Audit events: bounded, registered names only, secrets never appear in the line.
      const lines = [];
      setDelegationAuditSink((line) => lines.push(line));
      try {
        assert.equal((await resolveDelegationPrincipal({ projectId: 1, childAgentId: 16 })).ok, true);
        assert.equal((await resolveDelegationPrincipal({ projectId: 1, childAgentId: 17 })).code, "retired_agent");
        assert.equal((await resolveDelegationPrincipal({ projectId: 1, childAgentId: 999 })).code, "unknown_agent");
      } finally {
        setDelegationAuditSink(null);
      }
      assert.equal(lines.length, 3);
      for (const line of lines) {
        const parsed = JSON.parse(line);
        assert.match(parsed.event, /^sdlc\.delegation\.identity_(resolved|refused)$/);
        assert.ok(line.length <= 2000, "audit lines stay bounded");
        assert.ok(!line.includes("ghp_zz99"), "audit lines never carry secrets");
      }
      const resolved = JSON.parse(lines[0]);
      assert.equal(resolved.childAgentId, 16);
      assert.equal(resolved.projectId, 1);
      assert.equal(resolved.rank, "manager");
      const refused = JSON.parse(lines[1]);
      assert.equal(refused.code, "retired_agent");
      assert.equal(refused.childAgentId, 17);
    });
  }));