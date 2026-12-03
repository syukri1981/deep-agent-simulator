import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("gate controls are server-authorized and absent from the legacy flag-off panel", async () => {
  const panel = await readFile(path.join(root, "src/components/dashboard/ProjectLifecyclePanel.tsx"), "utf8");
  assert.match(panel, /gateAvailable = phaseGatesEnabled && gateAuthenticated/);
  assert.match(panel, /gateCanDecide && canMove/);
  const gatePanel = await readFile(path.join(root, "src/components/dashboard/PhaseGatePanel.tsx"), "utf8");
  assert.match(gatePanel, /getPhaseGateDossierAction/);
  assert.match(gatePanel, /recordPhaseGateDecisionAction/);
  assert.match(gatePanel, /acceptPhaseRiskAction/);
  assert.match(gatePanel, /Advisory — not approval/);
  assert.ok(!/writeProjectPhaseStatus/.test(gatePanel), "the browser never calls the phase writer directly");
  const page = await readFile(path.join(root, "src/app/(staff)/dashboard/page.tsx"), "utf8");
  assert.match(page, /access\?\.mode === "session" && role === "manager"/);
  assert.match(page, /riskAcceptanceEnabled\(\)/);
});

test("gate mutations share the staff-session and IT Management authority gate", async () => {
  const actions = await readFile(path.join(root, "src/app/actions.ts"), "utf8");
  const context = actions.slice(actions.indexOf("async function gateMutationContext"));
  const body = context.slice(0, context.indexOf("\n}"));
  assert.match(body, /requireStaffAccess\(\)/);
  assert.match(body, /access\.mode !== "session"/);
  assert.match(body, /canUpdateProjectStatus\(role\)/);
  for (const action of [
    "recordPhaseGateDecisionAction",
    "revokePhaseGateDecisionAction",
    "acceptPhaseRiskAction",
    "revokePhaseRiskAcceptanceAction",
    "recordPhaseAdvisoryGradeAction",
  ]) {
    const start = actions.indexOf(`export async function ${action}`);
    assert.ok(start > 0, `${action} exists`);
    assert.match(actions.slice(start, start + 500), /gateMutationContext\(\)/);
  }
  const dossier = actions.slice(actions.indexOf("export async function getPhaseGateDossierAction"));
  assert.match(dossier.slice(0, 700), /requireStaffAccess\(\)/);
  assert.match(dossier.slice(0, 700), /access\.mode !== "session"/);
});
