import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cliRunTool } from "@/lib/tooling/adapters/cli";

const ENV_KEYS = [
  "TOOLSPACE_ROOT",
  "TOOL_CLI_ALLOWLIST",
  "PATH",
  "HOME",
  "LANG",
  "TZ",
  "OPENAI_API_KEY",
  "APPROVAL_TOKEN_SECRET",
  "MCP_AUTH_SECRET",
  "DATABASE_URL",
  "NPM_TOKEN",
];
const originalEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function toolspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "kirin-cli-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.TOOLSPACE_ROOT = root;
  process.env.TOOL_CLI_ALLOWLIST = "node";
  return root;
}

async function executeJson(args, cwd) {
  const result = await cliRunTool.execute({
    command: "node",
    args: ["-e", `process.stdout.write(JSON.stringify(${args}))`],
    ...(cwd === undefined ? {} : { cwd }),
  });
  return { result, value: JSON.parse(result.stdout) };
}

test("unset, blank, whitespace, and comma-only allowlists deny before spawn", async (t) => {
  await toolspace(t);
  for (const value of [undefined, "", "   ", ", , ,"]) {
    if (value === undefined) delete process.env.TOOL_CLI_ALLOWLIST;
    else process.env.TOOL_CLI_ALLOWLIST = value;
    assert.equal((await cliRunTool.authorize({ command: "node" })).ok, false);
    assert.equal((await cliRunTool.authorize(undefined)).ok, false);
    await assert.rejects(
      cliRunTool.execute({ command: "node", args: ["-e", "process.stdout.write('bad')"] }),
      (error) => error.category === "denied",
    );
  }
});

test("allowlist matching is exact and principal precheck succeeds only when configured", async (t) => {
  await toolspace(t);
  process.env.TOOL_CLI_ALLOWLIST = " node , git ";
  assert.equal((await cliRunTool.authorize(undefined)).ok, true);
  assert.equal((await cliRunTool.authorize({ command: "node" })).ok, true);
  assert.equal((await cliRunTool.authorize({ command: "git" })).ok, true);
  for (const command of ["Node", "node;id", process.execPath, "nodejs"]) {
    assert.equal((await cliRunTool.authorize({ command })).ok, false, command);
  }
});

test("omitted and dot cwd use the toolspace, never the application repository", async (t) => {
  const root = await toolspace(t);
  for (const cwd of [undefined, "."]) {
    const { result, value } = await executeJson("({cwd:process.cwd(),home:process.env.HOME})", cwd);
    assert.equal(value.cwd, root);
    assert.equal(value.home, root);
    assert.equal(result.cwd, ".");
  }
});

test("nested relative cwd is confined and reported relative to the toolspace", async (t) => {
  const root = await toolspace(t);
  await mkdir(path.join(root, "nested"));
  const { result, value } = await executeJson("process.cwd()", "nested");
  assert.equal(value, path.join(root, "nested"));
  assert.equal(result.cwd, "nested");
});

test("absolute, escaping, missing, file, and prefix-confusion cwd values deny", async (t) => {
  const root = await toolspace(t);
  await writeFile(path.join(root, "plain-file"), "x");
  const escapedRoot = `${root}-other`;
  for (const cwd of [root, "..", "../outside", "missing", "plain-file", path.relative(root, escapedRoot)]) {
    assert.equal((await cliRunTool.authorize({ command: "node", cwd })).ok, false, cwd);
    await assert.rejects(
      cliRunTool.execute({ command: "node", args: ["-e", ""], cwd }),
      (error) => error.category === "denied",
      cwd,
    );
  }
});

test("a symlinked cwd cannot escape the real toolspace root", async (t) => {
  const root = await toolspace(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), "kirin-cli-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, path.join(root, "escape"), "dir");
  assert.equal((await cliRunTool.authorize({ command: "node", cwd: "escape" })).ok, false);
  await assert.rejects(
    cliRunTool.execute({ command: "node", args: ["-e", ""], cwd: "escape" }),
    (error) => error.category === "denied",
  );
});

test("a missing configured root denies cleanly", async (t) => {
  const root = await toolspace(t);
  process.env.TOOLSPACE_ROOT = path.join(root, "does-not-exist");
  assert.equal((await cliRunTool.authorize({ command: "node" })).ok, false);
  await assert.rejects(
    cliRunTool.execute({ command: "node", args: ["-e", ""] }),
    (error) => error.category === "denied",
  );
});

test("child environment contains only PATH HOME LANG TZ and no secret sentinels", async (t) => {
  const root = await toolspace(t);
  process.env.LANG = "C";
  process.env.TZ = "UTC";
  process.env.HOME = "/control-plane-home";
  process.env.OPENAI_API_KEY = "synthetic-openai";
  process.env.APPROVAL_TOKEN_SECRET = "synthetic-approval";
  process.env.MCP_AUTH_SECRET = "synthetic-mcp";
  process.env.DATABASE_URL = "file:/synthetic/database.db";
  process.env.NPM_TOKEN = "synthetic-npm";
  const { value } = await executeJson("({keys:Object.keys(process.env).sort(),home:process.env.HOME,secrets:[process.env.OPENAI_API_KEY,process.env.APPROVAL_TOKEN_SECRET,process.env.MCP_AUTH_SECRET,process.env.DATABASE_URL,process.env.NPM_TOKEN]})");
  assert.deepEqual(value.keys, ["HOME", "LANG", "PATH", "TZ"]);
  assert.equal(value.home, root);
  assert.deepEqual(value.secrets, [null, null, null, null, null]);
});

test("shell metacharacters remain literal arguments", async (t) => {
  const root = await toolspace(t);
  const marker = path.join(root, "should-not-exist");
  const literal = `;touch ${marker}`;
  const { result, value } = await executeJson("process.argv.slice(1)", undefined);
  assert.deepEqual(value, []);
  const executed = await cliRunTool.execute({ command: "node", args: ["-e", "process.stdout.write(process.argv[1])", literal] });
  assert.equal(executed.stdout, literal);
  await assert.rejects(readFile(marker));
  assert.equal(result.exitCode, 0);
});

test("an allowlisted missing executable maps to not_found", async (t) => {
  await toolspace(t);
  process.env.TOOL_CLI_ALLOWLIST = "definitely-not-a-real-kirin-binary";
  await assert.rejects(
    cliRunTool.execute({ command: "definitely-not-a-real-kirin-binary" }),
    (error) => error.category === "not_found" && !error.message.includes("kirin-binary"),
  );
});

test("stdout truncation remains bounded", async (t) => {
  await toolspace(t);
  const result = await cliRunTool.execute({
    command: "node",
    args: ["-e", "process.stdout.write('x'.repeat(20000))"],
  });
  assert.equal(Buffer.byteLength(result.stdout), 16_384);
  assert.equal(result.stdoutTruncated, true);
});

test("command timeout still kills the direct child and reports timedOut", async (t) => {
  await toolspace(t);
  const result = await cliRunTool.execute({
    command: "node",
    args: ["-e", "setTimeout(() => {}, 10000)"],
    timeoutMs: 500,
  });
  assert.equal(result.timedOut, true);
  assert.equal(result.signal, "SIGKILL");
});
