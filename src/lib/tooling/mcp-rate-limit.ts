const WINDOW_MS = 60_000;
export const MCP_TOOL_CALLS_PER_MINUTE = 30;

const hits = new Map<number, number[]>();

/** Small process-local abuse guard for authenticated HTTP tool calls; not a cluster-wide quota. */
export function takeMcpToolCallSlot(agentId: number, now = Date.now()): boolean {
  if (!Number.isSafeInteger(agentId) || agentId < 1 || !Number.isFinite(now)) return false;
  const recent = (hits.get(agentId) ?? []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MCP_TOOL_CALLS_PER_MINUTE) {
    hits.set(agentId, recent);
    return false;
  }
  recent.push(now);
  hits.set(agentId, recent);
  if (hits.size > 2_000) {
    for (const [key, entries] of hits) {
      if (!entries.some((time) => now - time < WINDOW_MS)) hits.delete(key);
    }
  }
  return true;
}

/** Test-only process reset without exposing or retaining the limiter's map. */
export function clearMcpToolCallLimits(): void {
  hits.clear();
}
