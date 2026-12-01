import { createHmac, timingSafeEqual } from "node:crypto";

export const MCP_AGENT_TOKEN_PREFIX = "rdb1";
export const MCP_AUTH_SECRET_MIN_BYTES = 32;

function isStrongMcpSecret(secret: unknown): secret is string {
  return typeof secret === "string" && Buffer.byteLength(secret, "utf8") >= MCP_AUTH_SECRET_MIN_BYTES;
}

/** HMAC-signed, bot-bound bearer. Rotating MCP_AUTH_SECRET revokes every issued token. */
export function createMcpAgentToken(agentId: number, secret: string): string | null {
  if (!Number.isSafeInteger(agentId) || agentId < 1 || !isStrongMcpSecret(secret)) return null;
  const claims = `${MCP_AGENT_TOKEN_PREFIX}:${agentId}`;
  const signature = createHmac("sha256", secret).update(claims, "utf8").digest("base64url");
  return `${MCP_AGENT_TOKEN_PREFIX}.${agentId}.${signature}`;
}

/** Return only the signed agent id; callers must still resolve its current active row from SQLite. */
export function verifyMcpAgentToken(token: unknown, secret: unknown): number | null {
  if (typeof token !== "string" || token.length > 256 || !isStrongMcpSecret(secret)) return null;
  const match = token.match(/^rdb1\.(\d{1,16})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return null;
  const agentId = Number(match[1]);
  if (!Number.isSafeInteger(agentId) || agentId < 1) return null;
  const expected = createMcpAgentToken(agentId, secret);
  if (!expected) return null;
  const expectedSignature = Buffer.from(expected.slice(expected.lastIndexOf(".") + 1), "base64url");
  const suppliedSignature = Buffer.from(match[2], "base64url");
  if (expectedSignature.length !== suppliedSignature.length || !timingSafeEqual(expectedSignature, suppliedSignature)) return null;
  return agentId;
}

export function mcpAuthSecretConfigured(secret: unknown): secret is string {
  return isStrongMcpSecret(secret);
}
