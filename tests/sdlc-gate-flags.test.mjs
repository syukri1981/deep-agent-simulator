import assert from "node:assert/strict";
import { test } from "node:test";
import { gateDelegationEnabled, gateReviewerResolutionEnabled, phaseGatesEnabled, riskAcceptanceEnabled } from "@/lib/sdlc-harness/gates/flags";

test("phase-gate flags use exact-literal matching and dependency rules", () => {
  for (const value of [undefined, "", "1", "True", "TRUE", " true ", "false", "yes"]) {
    assert.equal(phaseGatesEnabled({ SDLC_PHASE_GATES_ENABLED: value }), false, `phase gates must reject ${String(value)}`);
    assert.equal(riskAcceptanceEnabled({ SDLC_PHASE_GATES_ENABLED: value, SDLC_RISK_ACCEPTANCE_ENABLED: "true" }), false);
  }
  assert.equal(phaseGatesEnabled({ SDLC_PHASE_GATES_ENABLED: "true" }), true);
  assert.equal(riskAcceptanceEnabled({ SDLC_PHASE_GATES_ENABLED: "true", SDLC_RISK_ACCEPTANCE_ENABLED: "true" }), true);
  assert.equal(riskAcceptanceEnabled({ SDLC_PHASE_GATES_ENABLED: "true", SDLC_RISK_ACCEPTANCE_ENABLED: "false" }), false);
  assert.equal(riskAcceptanceEnabled({ SDLC_PHASE_GATES_ENABLED: "false", SDLC_RISK_ACCEPTANCE_ENABLED: "true" }), false);
  assert.equal(gateDelegationEnabled({ SDLC_DELEGATION_ENABLED: "true" }), true);
  assert.equal(gateReviewerResolutionEnabled({ SDLC_PHASE_GATES_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" }), true);
  assert.equal(gateReviewerResolutionEnabled({ SDLC_PHASE_GATES_ENABLED: "true", SDLC_DELEGATION_ENABLED: undefined }), false);
  assert.equal(gateReviewerResolutionEnabled({ SDLC_PHASE_GATES_ENABLED: undefined, SDLC_DELEGATION_ENABLED: "true" }), false);
});
