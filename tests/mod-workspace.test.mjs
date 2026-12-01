import test from "node:test";
import assert from "node:assert/strict";
import { summarizeModWorkspaceTelemetry } from "@/lib/employee/mod-workspace-format";

const now = new Date("2026-11-30T12:00:00.000Z");

test("MOD workspace telemetry groups only known workflows and reports measured provider values", () => {
  const snapshot = summarizeModWorkspaceTelemetry([
    { workflow: "employee_chat", status: "success", latencyMs: 120, totalTokens: 40, createdAt: "2026-11-30T11:40:00.000Z" },
    { workflow: "employee_chat", status: "timeout", latencyMs: 800, totalTokens: null, createdAt: "2026-11-30T11:30:00.000Z" },
    { workflow: "tools", status: "success", latencyMs: 60, totalTokens: 10, createdAt: "2026-11-30T10:00:00.000Z" },
    { workflow: "unlisted-workflow", status: "success", latencyMs: 1, totalTokens: 100, createdAt: "2026-11-30T11:50:00.000Z" },
    { workflow: "chat", status: "success", latencyMs: 1, totalTokens: 1, createdAt: "not-a-date" },
  ], { now, openTasks: 3 });

  const assistant = snapshot.workflows.find((workflow) => workflow.workflow === "employee_chat");
  assert.deepEqual({
    calls24h: assistant.calls24h,
    callsLastHour: assistant.callsLastHour,
    successes: assistant.successes,
    failures: assistant.failures,
    averageLatencyMs: assistant.averageLatencyMs,
    reportedTokens: assistant.reportedTokens,
    tokenReportedCalls: assistant.tokenReportedCalls,
    state: assistant.state,
  }, {
    calls24h: 2,
    callsLastHour: 2,
    successes: 1,
    failures: 1,
    averageLatencyMs: 460,
    reportedTokens: 40,
    tokenReportedCalls: 1,
    state: "attention",
  });
  assert.equal(snapshot.calls24h, 3);
  assert.equal(snapshot.callsLastHour, 2);
  assert.equal(snapshot.openTasks, 3);
  assert.equal(snapshot.reportedTokens, 50);
  assert.equal(snapshot.tokenReportedCalls, 2);
  assert.equal(snapshot.averageLatencyMs, 327);
});

test("MOD workspace shows explicit idle workflows and caps task count", () => {
  const snapshot = summarizeModWorkspaceTelemetry([], { now, openTasks: -20 });
  assert.equal(snapshot.calls24h, 0);
  assert.equal(snapshot.openTasks, 0);
  assert.equal(snapshot.tokenReportedCalls, 0);
  assert.ok(snapshot.workflows.every((workflow) => workflow.state === "idle" && workflow.calls24h === 0));
});
