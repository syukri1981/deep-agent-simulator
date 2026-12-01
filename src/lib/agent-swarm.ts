import "server-only";

export interface SwarmAgent {
  id: string;
  name: string;
  role: string;
  status: string;
  provider: string;
  harnessProvider: string;
  model: string;
}

export class AgentSwarmError extends Error {
  constructor(readonly category: "not_configured" | "unavailable" | "rejected" | "invalid_response") {
    super(category);
    this.name = "AgentSwarmError";
  }
}

function swarmConfig(): { base: URL; apiKey: string } {
  const raw = process.env.AGENT_SWARM_API_URL?.trim();
  const apiKey = process.env.AGENT_SWARM_API_KEY?.trim() ?? "";
  if (!raw || !apiKey) throw new AgentSwarmError("not_configured");
  let base: URL;
  try {
    base = new URL(raw);
  } catch {
    throw new AgentSwarmError("not_configured");
  }
  const localHttpHosts = new Set(["localhost", "127.0.0.1", "::1", "agent-swarm"]);
  if (
    !(["http:", "https:"].includes(base.protocol)) ||
    (base.protocol === "http:" && !localHttpHosts.has(base.hostname) && !base.hostname.endsWith(".local")) ||
    base.username || base.password || base.search || base.hash
  ) {
    throw new AgentSwarmError("not_configured");
  }
  base.pathname = base.pathname.replace(/\/+$/, "");
  return { base, apiKey };
}

async function swarmFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const { base, apiKey } = swarmConfig();
  const url = new URL(path, base);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3_000);
  try {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    });
    const reader = response.body?.getReader();
    if (!reader) throw new AgentSwarmError("invalid_response");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1_048_576) {
          await reader.cancel();
          throw new AgentSwarmError("invalid_response");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const text = new TextDecoder().decode(bytes);
    if (!response.ok) throw new AgentSwarmError(response.status === 401 || response.status === 403 ? "rejected" : "unavailable");
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AgentSwarmError("invalid_response");
    }
  } catch (error) {
    if (error instanceof AgentSwarmError) throw error;
    throw new AgentSwarmError("unavailable");
  } finally {
    clearTimeout(timeout);
  }
}

const safeString = (value: unknown, cap = 160) => typeof value === "string" ? value.slice(0, cap) : "";

/** Reads only the minimum public agent fields; never returns credentials or task contents. */
export async function listSwarmAgents(): Promise<SwarmAgent[]> {
  const result = await swarmFetch("/api/agents?limit=100");
  if (!result || typeof result !== "object" || !Array.isArray((result as { agents?: unknown }).agents)) {
    throw new AgentSwarmError("invalid_response");
  }
  return ((result as { agents: unknown[] }).agents).slice(0, 100).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const id = safeString(row.id, 120);
    if (!id || /[\x00-\x1f]/.test(id)) return [];
    return [{
      id,
      name: safeString(row.name, 120) || "Unnamed agent",
      // The upstream `role` field is free-form job metadata (for example "frontend dev");
      // `isLead` is the actual Agent Swarm lead/worker discriminator.
      role: row.isLead === true ? "lead" : "worker",
      status: safeString(row.status, 40),
      provider: safeString(row.provider, 40),
      harnessProvider: safeString(row.harnessProvider ?? row.harness_provider, 40),
      model: safeString(row.model, 120),
    }];
  });
}

export function isSwarmAdvisoryDispatchEnabled(): boolean {
  return process.env.AGENT_SWARM_ADVISORY_DISPATCH_ENABLED === "1";
}

const ALLOWED_HARNESSES = new Set(["claude", "codex", "pi", "opencode", "acp", "dsh", "amp", "cursor", "grok", "fx"]);

export async function updateSwarmAgentModel(agentId: string, harnessProvider: string, model: string): Promise<void> {
  if (!agentId || agentId.length > 120 || /[\x00-\x1f]/.test(agentId)) throw new AgentSwarmError("rejected");
  if (!ALLOWED_HARNESSES.has(harnessProvider) || !model.trim() || model.trim().length > 120) {
    throw new AgentSwarmError("rejected");
  }
  await swarmFetch(`/api/agents/${encodeURIComponent(agentId)}/runtime`, {
    method: "PATCH",
    body: JSON.stringify({ harness_provider: harnessProvider, model: model.trim(), allow_custom_model: true }),
  });
}

export async function dispatchSwarmTask(agentId: string, task: string): Promise<string> {
  if (!agentId || agentId.length > 120 || /[\x00-\x1f]/.test(agentId) || !task.trim() || task.length > 1000) {
    throw new AgentSwarmError("rejected");
  }
  const result = await swarmFetch("/api/tasks", {
    method: "POST",
    body: JSON.stringify({ agentId, task: task.trim(), routingReason: "human_pinned", source: "api" }),
  });
  if (!result || typeof result !== "object") throw new AgentSwarmError("invalid_response");
  const record = result as Record<string, unknown>;
  const nested = record.task && typeof record.task === "object" ? record.task as Record<string, unknown> : {};
  const id = safeString(record.id ?? record.taskId ?? nested.id, 160);
  if (!id) throw new AgentSwarmError("invalid_response");
  return id;
}
