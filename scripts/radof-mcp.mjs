// Stdio MCP server entrypoint. MCP protocol messages use stdout; diagnostics go to stderr only.
process.env.DOTENV_CONFIG_QUIET ??= "true";
await import("dotenv/config");

try {
  const { startMcpStdioFromEnvironment } = await import("@/lib/tooling/mcp-stdio");
  await startMcpStdioFromEnvironment();
} catch {
  process.stderr.write("RADOF-Ai MCP stdio server could not start. Check MCP_AUTH_SECRET, MCP_AGENT_TOKEN, the database and the selected bot.\n");
  process.exitCode = 1;
}
