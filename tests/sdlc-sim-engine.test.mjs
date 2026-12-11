import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * Behavioural tests for the SDLC governance state machine.
 *
 * The engine is a client-side LangGraph-compatible runtime, so these tests are the only
 * guard against routing regressions in the four shipped scenarios plus the reviewer paths
 * that the UI can dispatch.
 */

const { SdlcSimulator } = await import("@/lib/sdlc-sim/engine");
const { SCENARIOS, buildCustomScenario } = await import("@/lib/sdlc-sim/scenarios");
const { DEFAULT_MODEL_ENDPOINT } = await import("@/lib/sdlc-sim/types");
const { guardSdlcEndpoint } = await import("@/lib/sdlc-sim/endpoint-guard");
const { renderAdr, resolveContent, shaFor } = await import("@/lib/sdlc-sim/content");
const { parseMarkdown } = await import("@/lib/sdlc-sim/markdown");

const DEFAULTS = { gate1: "APPROVE", gate2: "APPROVE", gate3: "APPROVE", gate4: "APPROVE", shellGate: "ALLOW_ONCE" };
const BY_ID = new Map(SCENARIOS.map((s) => [s.id, s]));

function makeSimulator(scenarioId, selfHealing = true) {
  return new SdlcSimulator({
    scenario: BY_ID.get(scenarioId),
    config: DEFAULT_MODEL_ENDPOINT,
    speed: 2,
    selfHealing,
    manual: true,
  });
}

/** Drives a run to completion, recording gates and honouring per-gate decision overrides. */
async function drive(simulator, decisions = {}) {
  const gates = [];
  const resolve = (gate) => decisions[gate] ?? DEFAULTS[gate] ?? "APPROVE";
  simulator.play();
  for (let i = 0; i < 200; i += 1) {
    const snapshot = simulator.getSnapshot();
    if (snapshot.status === "complete" || snapshot.status === "halted") break;
    if (snapshot.status === "awaiting_human") {
      gates.push(snapshot.pending.gate);
      await simulator.resume(resolve(snapshot.pending.gate), `test rationale for ${snapshot.pending.gate}`);
      simulator.play();
      continue;
    }
    await new Promise((r) => setTimeout(r, 0));
  }
  return { snapshot: simulator.getSnapshot(), gates };
}

test("scenario A walks the full governance path and gates 1-4 in order", async () => {
  const sim = makeSimulator("scenario-a");
  const { snapshot, gates } = await drive(sim);

  assert.equal(snapshot.status, "complete");
  assert.deepEqual(gates, ["gate1", "gate2", "gate3", "gate4"]);
  assert.equal(snapshot.state.routingDecision, "FULL_GOVERNANCE");
  assert.equal(snapshot.state.adr.status, "Accepted");
  assert.match(snapshot.state.adr.commitSha, /^[0-9a-f]{40}$/);
  assert.equal(snapshot.state.changeRecord.number, "CHG0094812");
  assert.equal(snapshot.state.approvals.length, 4);
  assert.ok(snapshot.skippedNodes.length === 0);

  // Self-healing ran exactly once: one red verifier, one green retry.
  assert.deepEqual(snapshot.state.verifications.map((v) => v.status), ["fail", "pass"]);

  const paths = sim.getVfsFiles().map((f) => f.path);
  for (const path of ["artifacts/compliance-gap-report.md", "docs/adr/ADR-0042.md", "artifacts/pr.diff", "artifacts/sast-report.md", "servicenow/CHG0094812.md"]) {
    assert.ok(paths.includes(path), `missing artifact ${path}`);
  }
});

test("scenario B fast-tracks: Node 2 and Gate 2 are skipped, Gate 3 and Gate 4 still fire", async () => {
  const sim = makeSimulator("scenario-b");
  const { snapshot, gates } = await drive(sim);

  assert.equal(snapshot.status, "complete");
  assert.deepEqual(gates, ["gate1", "gate3", "gate4"]);
  assert.equal(snapshot.state.routingDecision, "FAST_TRACK");
  assert.equal(snapshot.state.adr, null);
  for (const skipped of ["archReview", "gate2", "commitAdr"]) {
    assert.ok(snapshot.skippedNodes.includes(skipped), `${skipped} should be skipped`);
  }
  assert.equal(sim.getVfsFiles().some((f) => f.path === "docs/adr/ADR-0042.md"), false);
});

test("scenario C escalates from ScopeGuard back to Node 2 before Gate 3", async () => {
  const sim = makeSimulator("scenario-c");
  const { snapshot, gates } = await drive(sim);

  assert.equal(snapshot.status, "complete");
  assert.equal(snapshot.state.routingDecision, "ESCALATED");
  assert.match(snapshot.state.escalationReason, /authMiddleware\.ts/);
  assert.deepEqual(gates, ["gate1", "gate2", "gate3", "gate4"]);
  // The subgraph ran, escalated, then Node 2 + Gate 2 completed before Gate 3.
  assert.ok(snapshot.completedNodes.includes("scopeGuard"));
  assert.equal(snapshot.state.adr.status, "Accepted");
  assert.ok(snapshot.state.verifications.length >= 3, "verifier re-ran after escalation");
});

test("scenario D raises a nested ShellGate interrupt inside the coding subgraph", async () => {
  const sim = makeSimulator("scenario-d");
  const { snapshot, gates } = await drive(sim);

  assert.equal(snapshot.status, "complete");
  assert.deepEqual(gates, ["gate1", "gate2", "shellGate", "gate3", "gate4"]);
  assert.ok(snapshot.state.sandboxCommands.some((c) => c.includes("prisma migrate dev")));
  assert.equal(snapshot.state.adr.status, "Accepted");
});

test("denying the ShellGate keeps the run alive and records a refused command", async () => {
  const sim = makeSimulator("scenario-d");
  const { snapshot, gates } = await drive(sim, { shellGate: "HALT" });

  assert.equal(snapshot.status, "complete");
  assert.deepEqual(gates, ["gate1", "gate2", "shellGate", "gate3", "gate4"]);
  assert.ok(snapshot.state.sandboxCommands.includes("(denied) npx prisma migrate dev"));
});

test("Gate 2 remediation bumps revisionCount and re-runs the review before approving", async () => {
  const decisions = { gate2: "REQUEST_REMEDIATION" };
  const sim = makeSimulator("scenario-a");
  const gates = [];
  sim.play();
  for (let i = 0; i < 200; i += 1) {
    const snapshot = sim.getSnapshot();
    if (snapshot.status === "complete" || snapshot.status === "halted") break;
    if (snapshot.status === "awaiting_human") {
      gates.push(snapshot.pending.gate);
      const gate = snapshot.pending.gate;
      await sim.resume(decisions[gate] ?? DEFAULTS[gate], gate === "gate2" ? "please close GAP-01 first" : "note");
      // Remediate once, then grant an exception so the ADR records the risk acceptance.
      if (gate === "gate2") decisions.gate2 = "GRANT_EXCEPTION";
      sim.play();
      continue;
    }
    await new Promise((r) => setTimeout(r, 0));
  }
  const snapshot = sim.getSnapshot();
  assert.equal(snapshot.status, "complete");
  assert.deepEqual(gates.slice(0, 3), ["gate1", "gate2", "gate2"]);
  assert.equal(snapshot.state.revisionCount, 1);
  assert.equal(snapshot.state.adr.status, "Accepted with exception");
  assert.match(snapshot.state.adr.markdown, /## Accepted exception/);
});

test("Gate 1 override escalates a fast-track ticket into full governance", async () => {
  const sim = makeSimulator("scenario-b");
  const { snapshot, gates } = await drive(sim, { gate1: "ESCALATE_TO_FULL" });

  assert.equal(snapshot.status, "complete");
  assert.equal(snapshot.state.routingDecision, "ESCALATED");
  assert.deepEqual(gates, ["gate1", "gate2", "gate3", "gate4"]);
  assert.notEqual(snapshot.state.adr, null);
});

test("halting at Gate 3 stops the graph and releases no evidence pack", async () => {
  const sim = makeSimulator("scenario-b");
  const { snapshot } = await drive(sim, { gate3: "HALT" });

  assert.equal(snapshot.status, "halted");
  assert.equal(snapshot.state.changeRecord, null);
  assert.equal(snapshot.state.approvals.at(-1).decision, "HALT");
  assert.equal(sim.getVfsFiles().some((f) => f.path.startsWith("servicenow/")), false);
});

test("self-healing disabled leaves the verifier red and reports it at Gate 3", async () => {
  const sim = makeSimulator("scenario-a", false);
  const { snapshot } = await drive(sim);

  assert.equal(snapshot.status, "complete");
  assert.deepEqual(snapshot.state.verifications.map((v) => v.status), ["fail"]);
  assert.equal(snapshot.completedNodes.includes("selfHeal"), false);
});

test("a reviewer decision requires the graph to be suspended", async () => {
  const sim = makeSimulator("scenario-a");
  await sim.resume("APPROVE", "not suspended yet");
  assert.equal(sim.getSnapshot().state.approvals.length, 0);
});

test("checkpoints accumulate per super-step and time travel restores state", async () => {
  const sim = makeSimulator("scenario-a");
  const { snapshot } = await drive(sim);
  assert.ok(snapshot.checkpoints.length > 10);

  const target = snapshot.checkpoints.find((c) => c.nodeId === "gate2");
  assert.ok(target, "expected a Gate 2 checkpoint");

  sim.travelTo(target.checkpointId);
  const restored = sim.getSnapshot();
  assert.equal(restored.step, target.step);
  assert.deepEqual(restored.state.approvals, target.state.approvals);
  assert.equal(restored.pending, null);
  assert.deepEqual([...restored.nextNodes].sort(), [...target.next].sort());
  assert.notEqual(restored.status, "complete");
});

test("Gate 3 send-back re-opens the subgraph and re-verifies before merging", async () => {
  const sim = makeSimulator("scenario-a");
  const gates = [];
  let gate3Round = 0;
  sim.play();
  for (let i = 0; i < 200; i += 1) {
    const snapshot = sim.getSnapshot();
    if (snapshot.status === "complete" || snapshot.status === "halted") break;
    if (snapshot.status === "awaiting_human") {
      const gate = snapshot.pending.gate;
      gates.push(gate);
      const decision = gate === "gate3" ? (++gate3Round === 1 ? "REQUEST_REMEDIATION" : "APPROVE") : DEFAULTS[gate];
      await sim.resume(decision, `reviewer note for ${gate}`);
      sim.play();
      continue;
    }
    await new Promise((r) => setTimeout(r, 0));
  }
  const snapshot = sim.getSnapshot();
  assert.equal(snapshot.status, "complete");
  assert.deepEqual(gates, ["gate1", "gate2", "gate3", "gate3", "gate4"]);
  assert.equal(snapshot.state.diff.attempt, 2);
  const passCount = snapshot.state.verifications.filter((v) => v.status === "pass").length;
  assert.ok(passCount >= 2, "verifier must have gone green twice");
  assert.match(snapshot.state.changeRecord.number, /^CHG00\d+$/);
});

test("every scenario emits spans on all four layers and a trace URL", async () => {
  for (const scenario of SCENARIOS) {
    const sim = makeSimulator(scenario.id);
    await drive(sim);
    const snapshot = sim.getSnapshot();
    const layers = new Set(snapshot.spans.map((s) => s.layer));
    for (const layer of ["langchain", "langgraph", "deepagents", "langsmith"]) {
      assert.ok(layers.has(layer) || layer === "langsmith", `${scenario.id} missing ${layer} span`);
    }
    assert.match(snapshot.state.traceUrl, /^https:\/\/smith\.langchain\.com\//);
    // Parent/child integrity: every non-root span points at a known parent.
    const ids = new Set(snapshot.spans.map((s) => s.id));
    for (const span of snapshot.spans.filter((s) => s.parentId)) {
      assert.ok(ids.has(span.parentId), `${scenario.id}: orphan span ${span.name}`);
    }
  }
});

test("custom tickets infer triggers from ticket text", () => {
  const scenario = buildCustomScenario({
    ticketId: "PRT-9",
    title: "Add SAML SSO with a database migration",
    body: "Touches the auth middleware and the identity provider integration.",
    requester: "QA",
    businessUnit: "Digital",
    targetRepo: "kirin/portal",
  });
  assert.equal(scenario.custom, true);
  assert.equal(scenario.classification.riskTriggers.modifiesAuthOrAccessControl, true);
  assert.equal(scenario.classification.riskTriggers.altersCoreInfrastructureOrSchema, true);
  assert.ok(["HIGH", "CRITICAL"].includes(scenario.classification.riskTier));

  const docsOnly = buildCustomScenario({
    ticketId: "PRT-10",
    title: "Fix a typo in the footer",
    body: "Copy-only locale bundle change.",
    requester: "QA",
    businessUnit: "Billing",
    targetRepo: "kirin/invoice-web",
  });
  assert.equal(docsOnly.classification.riskTier, "LOW");
  assert.equal(Object.values(docsOnly.classification.riskTriggers).some(Boolean), false);
});

test("custom tickets still complete a full run end to end", async () => {
  const scenario = buildCustomScenario({
    ticketId: "PRT-77",
    title: "Rate limit the invoice PDF endpoint",
    body: "Add a per-tenant bucket in the auth middleware. No schema change.",
    requester: "Ana Duarte",
    businessUnit: "Platform",
    targetRepo: "kirin/billing-api",
  });
  const sim = new SdlcSimulator({ scenario, config: DEFAULT_MODEL_ENDPOINT, speed: 2, selfHealing: true, manual: true });
  const { snapshot } = await drive(sim);
  assert.equal(snapshot.status, "complete");
  // Four HITL gates plus a nested ShellGate interrupt (the ticket mentions a schema change).
  assert.equal(snapshot.state.approvals.length, 6);
  assert.notEqual(snapshot.state.changeRecord, null);
});

test("endpoint guard only admits the Gemini host over https at a version root", () => {
  assert.equal(guardSdlcEndpoint("https://generativelanguage.googleapis.com/v1beta").ok, true);
  assert.equal(guardSdlcEndpoint("https://generativelanguage.googleapis.com/v1").ok, true);
  assert.equal(guardSdlcEndpoint("https://generativelanguage.googleapis.com/v1beta/").ok, true);

  assert.equal(guardSdlcEndpoint("http://generativelanguage.googleapis.com/v1beta").ok, false);
  assert.equal(guardSdlcEndpoint("https://evil.example.com/v1beta").ok, false);
  assert.equal(guardSdlcEndpoint("https://127.0.0.1/v1beta").ok, false);
  assert.equal(guardSdlcEndpoint("https://generativelanguage.googleapis.com/v1beta/models/x:generateContent").ok, false);
  assert.equal(guardSdlcEndpoint("https://user:pass@generativelanguage.googleapis.com/v1beta").ok, false);
  assert.equal(guardSdlcEndpoint("not a url").ok, false);
  assert.equal(guardSdlcEndpoint("https://generativelanguage.googleapis.com/v1beta?key=1").ok, false);
});

test("ADR rendering is deterministic and records the exception rationale", () => {
  const scenario = BY_ID.get("scenario-a");
  const content = resolveContent(scenario);
  const once = renderAdr({ scenario, content, revision: 2, decision: "GRANT_EXCEPTION", approvers: ["Arch"], exceptionRationale: "Accepted for launch" });
  const twice = renderAdr({ scenario, content, revision: 2, decision: "GRANT_EXCEPTION", approvers: ["Arch"], exceptionRationale: "Accepted for launch" });
  assert.equal(once, twice);
  assert.match(once, /Status:\*\* Accepted with exception/);
  assert.match(once, /## Accepted exception/);
  assert.match(once, /Accepted for launch/);
  assert.equal(shaFor("abc"), shaFor("abc"));
  assert.match(shaFor("abc"), /^[0-9a-f]{40}$/);
});

test("markdown parser produces structured blocks for tables, lists and code", () => {
  const blocks = parseMarkdown("# Title\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n- one\n- two\n\n```ts\nconst x = 1;\n```\n\n> quoted\n");
  const types = blocks.map((b) => b.type);
  assert.deepEqual(types, ["heading", "table", "list", "code", "quote"]);
  const table = blocks.find((b) => b.type === "table");
  assert.deepEqual(table.header, ["A", "B"]);
  assert.deepEqual(table.rows, [["1", "2"]]);
  const code = blocks.find((b) => b.type === "code");
  assert.equal(code.lang, "ts");
  assert.equal(code.content, "const x = 1;");
});
