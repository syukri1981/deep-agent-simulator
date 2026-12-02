import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";
import { delegationEnabled } from "@/lib/sdlc-harness/delegation/flags";
import { resolveDelegationPrincipal } from "@/lib/sdlc-harness/delegation/identity";
import { buildDelegationContext } from "@/lib/sdlc-harness/delegation/context";
import { parseDelegationFindings } from "@/lib/sdlc-harness/delegation/contracts";

test("only the exact literal true enables the gate; every other value leaves it off", () =>
  withEnv({ SDLC_DELEGATION_ENABLED: undefined }, async () => {
    for (const value of ["", "1", "0", "True", "TRUE", " true ", "true ", "false", "yes", "on", "2"]) {
      await withEnv({ SDLC_DELEGATION_ENABLED: value }, () => {
        assert.equal(delegationEnabled(), false, JSON.stringify(value));
      });
    }
    await withEnv({ SDLC_DELEGATION_ENABLED: "true" }, () => {
      assert.equal(delegationEnabled(), true, "the exact literal enables");
    });
  }));

test("flag off means zero database reads across the whole substrate", () =>
  withScratchDatabase(async ({ db, schema, client }) => {
    await db.insert(schema.agents).values({
      id: 1, name: "Agent 1", title: "Staff", rank: "staff", tier: "employee", room: "office",
    });
    await db.insert(schema.projects).values({ id: 1, code: "P1", name: "Project One", startDate: "2026-01-01", dueDate: "2026-06-01" });
    await db.insert(schema.projectMembers).values({ projectId: 1, agentId: 1 });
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
      await withEnv({ SDLC_DELEGATION_ENABLED: undefined }, async () => {
        assert.equal((await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 })).code, "disabled");
        assert.equal((await buildDelegationContext({ projectId: 1, childAgentId: 1, brief: "x" })).code, "disabled");
        assert.equal(parseDelegationFindings({ findings: [{ summary: "x" }] }).code, "disabled");
        assert.equal(counters.reads, 0, "the gate must close before any query is issued");
      });
      // Sanity: the counter works — with the gate open, resolution reads the database.
      await withEnv({ SDLC_DELEGATION_ENABLED: "true" }, async () => {
        const resolved = await resolveDelegationPrincipal({ projectId: 1, childAgentId: 1 });
        assert.equal(resolved.ok, true, JSON.stringify(resolved));
        assert.ok(counters.reads > 0, "the query counter must observe enabled reads");
      });
    } finally {
      for (const name of ["execute", "stream", "batch", "transaction"]) client[name] = originals[name];
    }
  }));

test("the frozen 21-tool registry is untouched by the delegation substrate", async () => {
  // Imported dynamically: the registry graph pulls `@/db` in through
  // `adapters/database.ts`, and a static import here would cache the DB client against the
  // ambient environment before the scratch-database test has set its URL.
  const { TOOLS } = await import("@/lib/tooling/registry");
  assert.equal(TOOLS.length, 21);
  assert.equal(Object.isFrozen(TOOLS), true);
  assert.equal(new Set(TOOLS.map((tool) => tool.name)).size, 21);
  for (const tool of TOOLS) assert.ok(!tool.name.includes("delegat"), tool.name);
});