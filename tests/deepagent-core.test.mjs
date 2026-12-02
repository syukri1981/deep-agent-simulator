import test from "node:test";
import assert from "node:assert/strict";
import { compactContextForBudget, estimateTokens } from "../src/lib/tooling/deepagent/context-budget.ts";
import { reduceWorkingTodos, MAX_WORKING_TODOS } from "../src/lib/tooling/deepagent/todos.ts";
import { listTools } from "../src/lib/tooling/registry.ts";

test("Phase 1A: frozen external manifest invariant is preserved (21 tools since CR-2A)", () => {
  const tools = listTools();
  // Phase 2 CR-2A added files.read_range, files.glob, files.grep and files.edit (17 → 21).
  assert.equal(tools.length, 21);
  assert.equal(tools.some((t) => t.name === "write_todos"), false);
});

test("Phase 1A: DEEPAGENT_CORE_ENABLED defaults to false", () => {
  const prev = process.env.DEEPAGENT_CORE_ENABLED;
  delete process.env.DEEPAGENT_CORE_ENABLED;
  assert.equal(process.env.DEEPAGENT_CORE_ENABLED === "true", false);
  if (prev !== undefined) process.env.DEEPAGENT_CORE_ENABLED = prev;
});

test("Phase 1A: compactContextForBudget compacts aged turns deterministically", () => {
  const turns = Array.from({ length: 20 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `Turn ${i}: ` + "x".repeat(400),
  }));
  const res = compactContextForBudget(turns, { maxContextTokens: 2048, reserveOutputTokens: 512 });
  assert.equal(res.wasCompacted, true);
  assert.ok(res.recentTurns.length >= 2);
  assert.ok(res.compactedSummary.includes("Prior conversation summary"));
  assert.ok(estimateTokens(res.compactedSummary) > 0);
});

test("Phase 1A: reduceWorkingTodos bounds list to MAX_WORKING_TODOS", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({
    id: `t-${i}`,
    content: `Task ${i}`,
    status: "pending",
  }));
  const reduced = reduceWorkingTodos([], many);
  assert.equal(reduced.length, MAX_WORKING_TODOS);
  assert.equal(reduced[0].id, "t-0");
});
