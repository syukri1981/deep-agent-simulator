import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { VerifiedChatChallenge } from "./chat-challenge";
import type { ToolPrincipal } from "./policy";
import { createRadofMcpServer, newMcpRequestScope, type McpToolAccess } from "./mcp-server";

export interface InProcessMcpClient {
  client: Client;
  close(): Promise<void>;
}

/**
 * Give each bot turn its own real MCP client/server pair. The immutable access closure binds the
 * caller to that bot; fresh pairs avoid carrying identity or challenge state across turns.
 */
export async function connectInProcessMcpClient(input: {
  principal: ToolPrincipal;
  allowedToolNames?: ReadonlySet<string>;
  turnId: string;
  directChallenge?: VerifiedChatChallenge | null;
}): Promise<InProcessMcpClient> {
  const access: McpToolAccess = {
    principal: input.principal,
    allowedToolNames: input.allowedToolNames,
    idempotencyScope: newMcpRequestScope(`chat:${input.turnId}`),
    directChallenge: input.directChallenge ?? null,
  };
  const server = createRadofMcpServer(async () => access);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({
    name: `radof-bot-${input.principal.agentId ?? "system"}`,
    version: "1.0.0",
  }, { capabilities: {} });

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return {
      client,
      async close() {
        await Promise.allSettled([client.close(), server.close()]);
      },
    };
  } catch (error) {
    await Promise.allSettled([client.close(), server.close()]);
    throw error;
  }
}
