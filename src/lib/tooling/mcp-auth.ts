import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { agents } from "@/db/schema";
import { isRank, type Rank } from "@/lib/hierarchy";
import { mcpAuthSecretConfigured, verifyMcpAgentToken } from "./mcp-token";

export interface McpAgentIdentity {
  id: number;
  name: string;
  rank: Rank;
}

export type McpAuthentication =
  | { ok: true; agent: McpAgentIdentity }
  | { ok: false; reason: "not_configured" | "unauthorized" };

/** Resolve only a current, non-retired bot. A signed id is never sufficient on its own. */
export async function activeMcpAgent(agentId: number): Promise<McpAgentIdentity | null> {
  if (!Number.isSafeInteger(agentId) || agentId < 1) return null;
  const [agent] = await db
    .select({ id: agents.id, name: agents.name, rank: agents.rank, isRetired: agents.isRetired })
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);
  if (!agent || agent.isRetired || !isRank(agent.rank)) return null;
  return { id: agent.id, name: agent.name, rank: agent.rank };
}

/** HTTP and stdio both resolve bot identity from a signed server-issued credential. */
export async function authenticateMcpAgentToken(token: unknown): Promise<McpAuthentication> {
  const secret = process.env.MCP_AUTH_SECRET;
  if (!mcpAuthSecretConfigured(secret)) return { ok: false, reason: "not_configured" };
  const agentId = verifyMcpAgentToken(token, secret);
  if (agentId === null) return { ok: false, reason: "unauthorized" };
  const agent = await activeMcpAgent(agentId).catch(() => null);
  if (!agent) return { ok: false, reason: "unauthorized" };
  return { ok: true, agent };
}

export async function authenticateMcpAuthorizationHeader(header: string | null): Promise<McpAuthentication> {
  const secret = process.env.MCP_AUTH_SECRET;
  if (!mcpAuthSecretConfigured(secret)) return { ok: false, reason: "not_configured" };
  if (typeof header !== "string" || header.length > 512) return { ok: false, reason: "unauthorized" };
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  if (!match) return { ok: false, reason: "unauthorized" };
  return authenticateMcpAgentToken(match[1]);
}
