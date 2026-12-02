import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv } from "./support/tooling-test-utils.mjs";
import {
  DELEGATION_EVIDENCE_MAX,
  DELEGATION_FINDINGS_MAX,
  DELEGATION_FINDING_SUMMARY_MAX_CHARS,
  DELEGATION_RAW_MAX_BYTES,
  DELEGATION_RISKS_MAX,
  delegationToolContext,
  delegationToolPrincipal,
  parseDelegationFindings,
} from "@/lib/sdlc-harness/delegation/contracts";
import { setDelegationAuditSink } from "@/lib/sdlc-harness/delegation/audit";

const enabled = { SDLC_DELEGATION_ENABLED: "true" };

test("findings parsing is off without the exact literal true", () =>
  withEnv({ SDLC_DELEGATION_ENABLED: undefined }, () => {
    const refused = parseDelegationFindings({ findings: [{ summary: "x" }] });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "disabled");
    assert.ok(refused.message.length <= 300);
  }));

test("bounded findings: valid payloads normalize, caps truncate explicitly, secrets mask", () =>
  withEnv(enabled, () => {
    // Minimal payload: collections default to empty, nothing truncated.
    const minimal = parseDelegationFindings({ findings: [{ summary: "ok" }] });
    assert.equal(minimal.ok, true, JSON.stringify(minimal));
    assert.deepEqual(minimal.value, { findings: [{ summary: "ok", evidence: [] }], risks: [], evidence: [] });
    assert.equal(minimal.truncated, false);

    // Full payload: severities, evidence refs, notes all survive.
    const full = parseDelegationFindings({
      findings: [{
        summary: "Staging deploy verified",
        detail: "All checks green.",
        severity: "low",
        evidence: [{ kind: "artifact", ref: "P1/architecture/x.md", note: "published" }],
      }],
      risks: [{ description: "Rollback window is short", severity: "medium" }],
      evidence: [{ kind: "report", ref: "P1/reports/y" }],
    });
    assert.equal(full.ok, true, JSON.stringify(full));
    assert.equal(full.value.findings[0].severity, "low");
    assert.equal(full.value.findings[0].evidence[0].kind, "artifact");
    assert.equal(full.value.risks[0].severity, "medium");
    assert.equal(full.truncated, false);

    // Cap hits truncate with the explicit flag; oversized raw payloads are refused.
    const longSummary = "s".repeat(DELEGATION_FINDING_SUMMARY_MAX_CHARS + 100);
    const capped = parseDelegationFindings({ findings: [{ summary: longSummary }] });
    assert.equal(capped.ok, true);
    assert.equal(capped.value.findings[0].summary.length, DELEGATION_FINDING_SUMMARY_MAX_CHARS);
    assert.equal(capped.truncated, true);

    const manyFindings = parseDelegationFindings({
      findings: Array.from({ length: DELEGATION_FINDINGS_MAX + 10 }, (_v, index) => ({ summary: `f${index}` })),
    });
    assert.equal(manyFindings.ok, true);
    assert.equal(manyFindings.value.findings.length, DELEGATION_FINDINGS_MAX);
    assert.equal(manyFindings.truncated, true);

    const manyRisks = parseDelegationFindings({
      findings: [],
      risks: Array.from({ length: DELEGATION_RISKS_MAX + 5 }, (_v, index) => ({ description: `r${index}` })),
    });
    assert.equal(manyRisks.value.risks.length, DELEGATION_RISKS_MAX);
    assert.equal(manyRisks.truncated, true);

    const manyEvidence = parseDelegationFindings({
      findings: [],
      evidence: Array.from({ length: DELEGATION_EVIDENCE_MAX + 5 }, (_v, index) => ({ kind: "other", ref: `e${index}` })),
    });
    assert.equal(manyEvidence.value.evidence.length, DELEGATION_EVIDENCE_MAX);
    assert.equal(manyEvidence.truncated, true);

    const oversized = parseDelegationFindings({ findings: [{ summary: "a".repeat(DELEGATION_RAW_MAX_BYTES + 1_000) }] });
    assert.equal(oversized.ok, false);
    assert.equal(oversized.code, "oversized");
    assert.ok(oversized.message.length <= 300);

    // Redaction: secret-shaped tokens never survive into the parsed value.
    const leaky = parseDelegationFindings({
      findings: [{ summary: "found ghp_ab12cd34ef56gh78ij90kl12mn34op34qr56 in logs", detail: "token=sk-abcdefghijklmnopqrstuvwxyz" }],
    });
    assert.equal(leaky.ok, true);
    assert.ok(leaky.value.findings[0].summary.includes("[masked]"));
    assert.ok(!JSON.stringify(leaky.value).includes("ghp_"));
    assert.ok(!JSON.stringify(leaky.value).includes("sk-abcdefghijklmnopqrstuvwxyz"));
  }));

test("hostile payloads are refused with fixed messages that never echo the input", () =>
  withEnv(enabled, () => {
    const cyclic = { findings: [{ summary: "HOSTILE-MARKER-cyclic" }] };
    cyclic.findings.push(cyclic);
    const deep = { summary: "HOSTILE-MARKER-deep" };
    let nested = deep;
    for (let i = 0; i < 16; i++) nested = { a: nested };
    const cases = [
      { findings: [{ summary: "ok\u0000bad" }] },               // control characters
      { findings: [{ summary: "ok\u001b[31mred" }] },            // ANSI escape
      cyclic,                                                     // cyclic structure
      { findings: [{ summary: () => "HOSTILE-MARKER-fn" }] },     // function value
      { findings: [{ summary: "x", extra: "HOSTILE-MARKER-key" }] }, // unknown key (strict)
      { findings: [{ summary: 42 }] },                            // wrong type
      { findings: "HOSTILE-MARKER-notarray" },                    // collection not an array
      { findings: [{ summary: "x", severity: "apocalyptic" }] },  // enum violation
      { findings: [{ summary: "x", evidence: [{ kind: "chat", ref: "r" }] }] },
      { findings: [{ summary: "" }] },                            // empty required string
      [1, 2, 3],                                                  // top-level array
      null,
      "HOSTILE-MARKER-string",
      { findings: [nested] },                                     // over-deep nesting
    ];
    for (const [index, raw] of cases.entries()) {
      const refused = parseDelegationFindings(raw);
      assert.equal(refused.ok, false, `hostile case ${index}`);
      assert.equal(refused.code, "invalid");
      assert.ok(refused.message.length <= 300);
      assert.ok(!refused.message.includes("HOSTILE-MARKER"), "refusals never echo payload content");
    }
  }));

test("the child tool principal is exactly the unchanged orchestrator shape", () => {
  assert.deepEqual(delegationToolPrincipal(7), { agentId: 7, source: "ai" });
  for (const bad of [0, -1, 1.5, Number.NaN, "7", null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => delegationToolPrincipal(bad), TypeError);
  }
  const context = delegationToolContext({
    agentId: 7,
    requestId: "req-1234567890",
    correlationId: "corr-1234567890",
    toolRoot: "/srv/ratih/toolspace",
  });
  assert.deepEqual(context, {
    principal: { agentId: 7, source: "ai" },
    requestId: "req-1234567890",
    correlationId: "corr-1234567890",
    toolRoot: "/srv/ratih/toolspace",
  });
  const controller = new AbortController();
  const withSignal = delegationToolContext({
    agentId: 7,
    requestId: "req-1",
    correlationId: "corr-1",
    toolRoot: "/srv/ratih/toolspace",
    signal: controller.signal,
  });
  assert.equal(withSignal.signal, controller.signal);
  // toolRoot never comes from arguments that are not server-configured absolute paths.
  for (const bad of [
    { toolRoot: "relative/root" },
    { toolRoot: "" },
    { toolRoot: "/srv\0/root" },
    { toolRoot: `/${"a".repeat(4_096)}` },
  ]) {
    assert.throws(() => delegationToolContext({ agentId: 7, requestId: "req-1", correlationId: "corr-1", ...bad }), TypeError);
  }
  for (const bad of [
    { requestId: "bad id" },
    { requestId: "req\n1" },
    { requestId: `r${"x".repeat(128)}` },
    { correlationId: "" },
  ]) {
    assert.throws(() => delegationToolContext({
      agentId: 7, requestId: "req-1", correlationId: "corr-1", toolRoot: "/srv/root", ...bad,
    }), TypeError);
  }
  assert.throws(() => delegationToolContext({ agentId: 0, requestId: "req-1", correlationId: "corr-1", toolRoot: "/srv/root" }), TypeError);
});

test("findings parsing emits bounded audit events without secrets", () =>
  withEnv(enabled, () => {
    const lines = [];
    setDelegationAuditSink((line) => lines.push(line));
    try {
      assert.equal(parseDelegationFindings({ findings: [{ summary: "canary ghp_zz99yy88xx77ww66vv55uu44tt33ss22rr" }] }).ok, true);
      assert.equal(parseDelegationFindings({ findings: "nope" }).code, "invalid");
    } finally {
      setDelegationAuditSink(null);
    }
    assert.equal(lines.length, 2);
    const accepted = JSON.parse(lines[0]);
    assert.equal(accepted.event, "sdlc.delegation.findings_accepted");
    assert.equal(accepted.findings, 1);
    assert.equal(accepted.truncated, false);
    const refused = JSON.parse(lines[1]);
    assert.equal(refused.event, "sdlc.delegation.findings_refused");
    assert.equal(refused.code, "invalid");
    for (const line of lines) {
      assert.ok(line.length <= 2000);
      assert.ok(!line.includes("ghp_"));
    }
  }));