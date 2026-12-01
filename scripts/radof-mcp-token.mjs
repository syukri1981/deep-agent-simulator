// Generate one signed, bot-bound bearer. The token is printed once to stdout; never commit or log it.
process.env.DOTENV_CONFIG_QUIET ??= "true";
await import("dotenv/config");

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--agent-id" || !/^\d{1,10}$/.test(args[1] ?? "")) {
  process.stderr.write("Usage: npm run mcp:token -- --agent-id <active-bot-id>\n");
  process.exit(2);
}

const agentId = Number(args[1]);
if (!Number.isSafeInteger(agentId) || agentId < 1) {
  process.stderr.write("The bot id is invalid.\n");
  process.exit(2);
}

try {
  const { activeMcpAgent } = await import("@/lib/tooling/mcp-auth");
  const { createMcpAgentToken, mcpAuthSecretConfigured } = await import("@/lib/tooling/mcp-token");
  const secret = process.env.MCP_AUTH_SECRET;
  if (!mcpAuthSecretConfigured(secret)) {
    process.stderr.write("MCP_AUTH_SECRET must contain at least 32 random bytes.\n");
    process.exit(3);
  }
  const agent = await activeMcpAgent(agentId);
  if (!agent) {
    process.stderr.write("No active bot has that id.\n");
    process.exit(4);
  }
  const token = createMcpAgentToken(agent.id, secret);
  if (!token) {
    process.stderr.write("A token could not be generated.\n");
    process.exit(1);
  }
  process.stdout.write(`${token}\n`);
} catch {
  process.stderr.write("The MCP token could not be generated. Check the database and runtime configuration.\n");
  process.exitCode = 1;
}
