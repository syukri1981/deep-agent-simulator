export const MOD_WORKSPACE_WORKFLOWS = [
  { id: "employee_chat", label: "Employee assistant", shortLabel: "ASSISTANT", accent: "#55e9ff" },
  { id: "chat", label: "Workspace chat", shortLabel: "CHAT", accent: "#a78bfa" },
  { id: "scrum", label: "Stand-up sync", shortLabel: "SCRUM", accent: "#4fe0b2" },
  { id: "meeting", label: "Meeting brief", shortLabel: "MEETING", accent: "#ffcf71" },
  { id: "sdlc_report", label: "Delivery report", shortLabel: "REPORT", accent: "#ff8eaa" },
  { id: "tools", label: "Tool workflow", shortLabel: "TOOLS", accent: "#84a9ff" },
] as const;

export type ModWorkspaceWorkflowId = (typeof MOD_WORKSPACE_WORKFLOWS)[number]["id"];

export interface ModWorkspaceWorkflowTelemetry {
  workflow: ModWorkspaceWorkflowId;
  calls24h: number;
  callsLastHour: number;
  successes: number;
  failures: number;
  averageLatencyMs: number;
  reportedTokens: number;
  tokenReportedCalls: number;
  latestAt: string | null;
  state: "idle" | "nominal" | "attention";
}

export interface ModWorkspaceTelemetrySnapshot {
  generatedAt: string;
  windowHours: 24;
  calls24h: number;
  callsLastHour: number;
  successes: number;
  failures: number;
  averageLatencyMs: number;
  reportedTokens: number;
  tokenReportedCalls: number;
  truncated: boolean;
  openTasks: number;
  workflows: ModWorkspaceWorkflowTelemetry[];
}

export interface ModWorkspaceCallRow {
  workflow: string;
  status: string;
  latencyMs: number;
  totalTokens: number | null;
  createdAt: Date | string;
}

/** Summarize only measured AI-call rows. Missing provider token counts remain missing, never estimated. */
export function summarizeModWorkspaceTelemetry(
  rows: ModWorkspaceCallRow[],
  options: { now?: Date; truncated?: boolean; openTasks?: number } = {},
): ModWorkspaceTelemetrySnapshot {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const hourAgo = nowMs - 60 * 60 * 1000;
  const byWorkflow = new Map<ModWorkspaceWorkflowId, ModWorkspaceCallRow[]>();
  for (const definition of MOD_WORKSPACE_WORKFLOWS) byWorkflow.set(definition.id, []);
  for (const row of rows) {
    const bucket = byWorkflow.get(row.workflow as ModWorkspaceWorkflowId);
    const date = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
    if (!bucket || !Number.isFinite(date.getTime()) || date.getTime() > nowMs) continue;
    bucket.push({ ...row, createdAt: date });
  }

  const workflows = MOD_WORKSPACE_WORKFLOWS.map(({ id }) => {
    const calls = byWorkflow.get(id) ?? [];
    const successes = calls.filter((call) => call.status === "success").length;
    const failures = calls.length - successes;
    const measuredLatency = calls.filter((call) => Number.isFinite(call.latencyMs) && call.latencyMs >= 0);
    const tokenRows = calls.filter((call) => typeof call.totalTokens === "number" && Number.isFinite(call.totalTokens) && call.totalTokens >= 0);
    const latest = calls.reduce<Date | null>((latestAt, call) => {
      const createdAt = call.createdAt as Date;
      return !latestAt || createdAt > latestAt ? createdAt : latestAt;
    }, null);
    return {
      workflow: id,
      calls24h: calls.length,
      callsLastHour: calls.filter((call) => (call.createdAt as Date).getTime() >= hourAgo).length,
      successes,
      failures,
      averageLatencyMs: measuredLatency.length ? Math.round(measuredLatency.reduce((sum, call) => sum + call.latencyMs, 0) / measuredLatency.length) : 0,
      reportedTokens: tokenRows.reduce((sum, call) => sum + (call.totalTokens as number), 0),
      tokenReportedCalls: tokenRows.length,
      latestAt: latest?.toISOString() ?? null,
      state: calls.length === 0 ? "idle" as const : failures > 0 ? "attention" as const : "nominal" as const,
    };
  });
  const all = workflows.reduce((sum, workflow) => sum + workflow.calls24h, 0);
  const successes = workflows.reduce((sum, workflow) => sum + workflow.successes, 0);
  const failures = workflows.reduce((sum, workflow) => sum + workflow.failures, 0);
  const callsLastHour = workflows.reduce((sum, workflow) => sum + workflow.callsLastHour, 0);
  const measuredLatencyRows = [...byWorkflow.values()].flatMap((calls) =>
    calls.filter((call) => Number.isFinite(call.latencyMs) && call.latencyMs >= 0),
  );
  return {
    generatedAt: now.toISOString(),
    windowHours: 24,
    calls24h: all,
    callsLastHour,
    successes,
    failures,
    averageLatencyMs: measuredLatencyRows.length
      ? Math.round(measuredLatencyRows.reduce((sum, call) => sum + call.latencyMs, 0) / measuredLatencyRows.length)
      : 0,
    reportedTokens: workflows.reduce((sum, workflow) => sum + workflow.reportedTokens, 0),
    tokenReportedCalls: workflows.reduce((sum, workflow) => sum + workflow.tokenReportedCalls, 0),
    truncated: Boolean(options.truncated),
    openTasks: Math.max(0, Math.floor(options.openTasks ?? 0)),
    workflows,
  };
}
