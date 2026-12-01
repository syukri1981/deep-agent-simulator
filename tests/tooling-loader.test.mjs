import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const EXPECTED_TOOLS = [
  "files.list",
  "files.read",
  "files.create",
  "files.update",
  "files.move",
  "files.archive",
  "db.projects.list",
  "db.projects.get",
  "db.tasks.list",
  "db.tasks.create",
  "db.tasks.update",
  "db.phases.update",
  "cli.run",
  "http.browse",
  "http.request",
  "media.render_chart",
  "media.generate_image",
];

const probe = String.raw`
const registry = await import("@/lib/tooling/registry");
const orchestrator = await import("@/lib/tooling/orchestrator");
await import("@/lib/tooling/adapters/http");
await import("@/lib/tooling/adapters/cli");
await import("server-only");
console.log(JSON.stringify({
  tools: registry.TOOLS.map((tool) => tool.name),
  frozen: Object.isFrozen(registry.TOOLS),
  orchestrator: typeof orchestrator.submitToolRequest,
  serverOnly: "ok",
}));
`;

test("app loader imports the tooling graph and real server-only boundary", async () => {
  const registry = await import("@/lib/tooling/registry");
  const orchestrator = await import("@/lib/tooling/orchestrator");
  const http = await import("@/lib/tooling/adapters/http");
  const cli = await import("@/lib/tooling/adapters/cli");
  await import("server-only");

  assert.equal(typeof orchestrator.submitToolRequest, "function");
  assert.equal(http.HTTP_TOOLS.length, 2);
  assert.equal(cli.cliRunTool.name, "cli.run");
});

test("frozen registry retains the exact 17-tool manifest and safety metadata", async () => {
  const { TOOLS } = await import("@/lib/tooling/registry");
  assert.deepEqual(TOOLS.map((tool) => tool.name), EXPECTED_TOOLS);
  assert.equal(new Set(TOOLS.map((tool) => `${tool.name}@${tool.version}`)).size, 17);
  assert.equal(Object.isFrozen(TOOLS), true);
  for (const tool of TOOLS) {
    assert.ok(["read", "write", "destructive"].includes(tool.risk), tool.name);
    assert.ok(["never", "required", "policy"].includes(tool.approval), tool.name);
    assert.ok(Number.isSafeInteger(tool.timeoutMs) && tool.timeoutMs > 0, tool.name);
    assert.ok(Number.isSafeInteger(tool.maxResultBytes) && tool.maxResultBytes > 0, tool.name);
  }
});

test("MCP loader resolves the same nested imports and src/db/index.ts", () => {
  const env = { ...process.env, DATABASE_URL: "file:/tmp/radof-loader-probe.db" };
  delete env.TURSO_DATABASE_URL;
  delete env.TURSO_AUTH_TOKEN;
  delete env.DATABASE_AUTH_TOKEN;
  const child = spawnSync(process.execPath, [
    "--conditions=react-server",
    "--loader",
    "./scripts/radof-mcp-loader.mjs",
    "--input-type=module",
    "--eval",
    probe,
  ], {
    cwd: repositoryRoot,
    env,
    encoding: "utf8",
    timeout: 30_000,
  });

  assert.equal(child.status, 0, child.stderr || child.stdout);
  const lines = child.stdout.trim().split("\n");
  const result = JSON.parse(lines.at(-1));
  assert.deepEqual(result.tools, EXPECTED_TOOLS);
  assert.equal(result.frozen, true);
  assert.equal(result.orchestrator, "function");
  assert.equal(result.serverOnly, "ok");
});
