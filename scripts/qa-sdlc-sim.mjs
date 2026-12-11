/**
 * Operator QA for the SDLC governance simulator.
 *
 * Drives every shipped scenario (plus the reviewer paths a human can take) through the real
 * state machine and prints the resulting gate sequence, artifacts and evidence pack. This is
 * the script to run when a routing edge or an artifact changes.
 *
 *   npm run qa:sdlc-sim
 *   npm run qa:sdlc-sim -- --scenario=scenario-c
 */
import { SdlcSimulator } from "@/lib/sdlc-sim/engine";
import { SCENARIOS, SCENARIOS_BY_ID, buildCustomScenario } from "@/lib/sdlc-sim/scenarios";
import { DEFAULT_MODEL_ENDPOINT } from "@/lib/sdlc-sim/types";

const DEFAULTS = { gate1: "APPROVE", gate2: "APPROVE", gate3: "APPROVE", gate4: "APPROVE", shellGate: "ALLOW_ONCE" };

const scenarioArg = process.argv.find((arg) => arg.startsWith("--scenario="))?.split("=")[1];
const selected = scenarioArg ? [SCENARIOS_BY_ID.get(scenarioArg)].filter(Boolean) : SCENARIOS;

async function run(scenario, label, decisions = {}) {
  const sim = new SdlcSimulator({ scenario, config: DEFAULT_MODEL_ENDPOINT, speed: 2, selfHealing: true, manual: true });
  sim.subscribe(() => {});
  sim.play();

  const gates = [];
  const queue = Object.fromEntries(Object.entries(decisions).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));

  for (let i = 0; i < 400; i += 1) {
    const snapshot = sim.getSnapshot();
    if (snapshot.status === "complete" || snapshot.status === "halted") break;
    if (snapshot.status === "awaiting_human") {
      const gate = snapshot.pending.gate;
      gates.push(gate);
      const planned = queue[gate] ?? DEFAULTS[gate];
      const decision = Array.isArray(planned) ? planned.shift() ?? DEFAULTS[gate] : planned;
      await sim.resume(decision, `qa harness decision ${decision} for ${gate}`);
      sim.play();
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const snapshot = sim.getSnapshot();
  const artifacts = sim.getVfsFiles();
  console.log(`\n━ ${label} · ${scenario.input.ticketId} ${"━".repeat(Math.max(0, 52 - label.length))}`);
  console.log(`  status      ${snapshot.status}`);
  console.log(`  gates       ${gates.join(" → ") || "none"}`);
  console.log(`  routing     ${snapshot.state.routingDecision}${snapshot.state.escalationReason ? " (ScopeGuard escalation)" : ""}`);
  console.log(`  revisions   r${snapshot.state.revisionCount + 1}${snapshot.state.adr ? ` · ADR ${snapshot.state.adr.status} @ ${snapshot.state.adr.commitSha?.slice(0, 10) ?? "uncommitted"}` : " · no ADR (fast-track)"}`);
  console.log(`  verify      ${snapshot.state.verifications.map((v) => `#${v.attempt}:${v.status}`).join(", ") || "not run"}`);
  console.log(`  approvals   ${snapshot.state.approvals.map((a) => `${a.gate}:${a.decision}`).join(", ") || "none"}`);
  console.log(`  artifacts   ${artifacts.map((f) => f.path).join(", ") || "none"}`);
  console.log(`  change      ${snapshot.state.changeRecord?.number ?? "not packaged"} · spans ${snapshot.spans.length} · checkpoints ${snapshot.checkpoints.length}`);
  return snapshot;
}

for (const scenario of selected) {
  await run(scenario, scenario.label);
}

if (!scenarioArg) {
  await run(SCENARIOS[0], "A · Gate 2 remediation then exception", { gate2: ["REQUEST_REMEDIATION", "GRANT_EXCEPTION"] });
  await run(SCENARIOS[0], "A · Gate 3 send-back then merge", { gate3: ["REQUEST_REMEDIATION", "APPROVE"] });
  await run(SCENARIOS[1], "B · Gate 1 override to full", { gate1: "ESCALATE_TO_FULL" });
  await run(SCENARIOS[2], "C · reviewer halts at Gate 3", { gate3: "HALT" });
  await run(SCENARIOS[3], "D · ShellGate denied", { shellGate: "HALT" });

  const custom = buildCustomScenario({
    ticketId: "PRT-9001",
    title: "Add SAML SSO with a schema migration",
    body: "Touches the auth middleware, an external identity provider and a Prisma migration.",
    requester: "QA Operator",
    businessUnit: "Platform",
    targetRepo: "kirin/customer-portal",
  });
  await run(custom, "Custom · auth + schema ticket");
}

console.log("\nQA complete.");
