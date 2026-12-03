import "server-only";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getGrantedChatToolNamesForRank } from "./chat-tool-gates";
import { activeMcpAgent, authenticateMcpAuthorizationHeader } from "./mcp-auth";
import { createRadofMcpServer, newMcpRequestScope } from "./mcp-server";

const MAX_MCP_REQUEST_BYTES = 150_000;

function authFailure(reason: "not_configured" | "unauthorized"): Response {
  if (reason === "not_configured") {
    return Response.json({ error: "MCP authentication is not configured." }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  return Response.json({ error: "A valid MCP bearer token is required." }, {
    status: 401,
    headers: {
      "Cache-Control": "no-store",
      "WWW-Authenticate": 'Bearer realm="kirin-mcp"',
    },
  });
}

function methodNotAllowed(): Response {
  return new Response(JSON.stringify({
    jsonrpc: "2.0",
    error: { code: -32000, message: "This stateless MCP endpoint accepts POST requests only." },
    id: null,
  }), {
    status: 405,
    headers: { "Allow": "POST", "Cache-Control": "no-store", "Content-Type": "application/json" },
  });
}

/** Authenticated, stateless Streamable HTTP ingress. The signed token—not a caller ID—selects a bot. */
export async function handleMcpHttpRequest(request: Request): Promise<Response> {
  const authentication = await authenticateMcpAuthorizationHeader(request.headers.get("authorization"));
  if (!authentication.ok) return authFailure(authentication.reason);
  if (request.method !== "POST") return methodNotAllowed();

  const agentId = authentication.agent.id;
  const requestScope = newMcpRequestScope(`http:${agentId}`);
  const server = createRadofMcpServer(async () => {
    // Rank, retirement and the rank-wide chat grant are re-read for each JSON-RPC request.
    const agent = await activeMcpAgent(agentId).catch(() => null);
    if (!agent) return null;
    const allowedToolNames = await getGrantedChatToolNamesForRank(agent.rank).catch(() => new Set<string>());
    return {
      principal: { agentId: agent.id, source: "mcp", trustTier: "standard" },
      allowedToolNames,
      idempotencyScope: requestScope,
      rateLimitAgentId: agent.id,
    };
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    // Stateless mode: one fresh SDK transport per HTTP request; no process-local MCP session map.
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
    keepAliveMs: 0,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch {
    return Response.json({ error: "The MCP request could not be processed." }, {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  } finally {
    await server.close().catch(() => undefined);
  }
}
