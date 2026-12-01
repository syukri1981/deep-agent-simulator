import "server-only";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { getGrantedChatToolNamesForRank } from "./chat-tool-gates";
import { activeMcpAgent, authenticateMcpAgentToken } from "./mcp-auth";
import { createRadofMcpServer, newMcpRequestScope } from "./mcp-server";

/** Start a local stdio server bound to the bot in MCP_AGENT_TOKEN. */
export async function startMcpStdioFromEnvironment(): Promise<void> {
  const authentication = await authenticateMcpAgentToken(process.env.MCP_AGENT_TOKEN);
  if (!authentication.ok) {
    throw new Error(authentication.reason === "not_configured" ? "MCP_AUTH_SECRET is not configured." : "MCP_AGENT_TOKEN is invalid or inactive.");
  }

  const agentId = authentication.agent.id;
  const requestScope = newMcpRequestScope(`stdio:${agentId}`);
  const server = createRadofMcpServer(async () => {
    const agent = await activeMcpAgent(agentId).catch(() => null);
    if (!agent) return null;
    const allowedToolNames = await getGrantedChatToolNamesForRank(agent.rank).catch(() => new Set<string>());
    return {
      principal: { agentId: agent.id, source: "mcp", trustTier: "standard" },
      allowedToolNames,
      idempotencyScope: requestScope,
    };
  });

  await server.connect(new StdioServerTransport());
}
