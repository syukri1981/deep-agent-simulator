import test from "node:test";
import assert from "node:assert/strict";
import { decide, isKnownToolSource } from "../src/lib/tooling/policy.ts";
import { withEnv } from "./support/tooling-test-utils.mjs";

const principal = { agentId: 7, source: "ai" };
const flagFor = {
  files: "TOOL_FILES_ENABLED",
  database: "TOOL_DATABASE_ENABLED",
  cli: "TOOL_CLI_ENABLED",
  http: "TOOL_HTTP_ENABLED",
  media: "TOOL_MEDIA_ENABLED",
};
const allFlags = Object.values(flagFor);

function tool(capability = "files", risk = "read") {
  return { name: `${capability}.example`, version: 1, capability, risk };
}

function env(overrides = {}) {
  return Object.fromEntries([
    ["TOOL_HARNESS_ENABLED", undefined],
    ...allFlags.map((key) => [key, undefined]),
    ...Object.entries(overrides),
  ]);
}

test("harness off denies unknown and known tools before capability or risk", async () => {
  await withEnv(env(), async () => {
    assert.deepEqual(decide(undefined, principal, {}), {
      allowed: false,
      requiresApproval: false,
      reason: "Tool harness disabled.",
    });
    assert.equal(decide(tool(), principal, {}).allowed, false);
  });
});

test("every capability requires the exact value 1", async () => {
  for (const [capability, flag] of Object.entries(flagFor)) {
    for (const value of [undefined, "", "0", "true", "01", " 1"]) {
      await withEnv(env({ TOOL_HARNESS_ENABLED: "1", [flag]: value }), async () => {
        const result = decide(tool(capability), principal, {});
        assert.equal(result.allowed, false, `${capability} accepted ${String(value)}`);
        assert.equal(result.requiresApproval, false);
      });
    }
    await withEnv(env({ TOOL_HARNESS_ENABLED: "1", [flag]: "1" }), async () => {
      assert.deepEqual(decide(tool(capability), principal, {}), {
        allowed: true,
        requiresApproval: false,
        reason: "Read capability granted.",
      });
    });
  }
});

test("unknown tool and capability deny even with the harness enabled", async () => {
  await withEnv(env({ TOOL_HARNESS_ENABLED: "1", TOOL_FILES_ENABLED: "1" }), async () => {
    assert.equal(decide(undefined, principal, {}).reason, "Tool not found.");
    const unknown = decide(tool("mystery"), principal, {});
    assert.equal(unknown.allowed, false);
    assert.equal(unknown.reason, "Tool capability disabled.");
  });
});

test("read requires no approval; write and destructive risk require it for ordinary principals", async () => {
  await withEnv(env({ TOOL_HARNESS_ENABLED: "1", TOOL_FILES_ENABLED: "1" }), async () => {
    const read = decide(tool("files", "read"), principal, {});
    assert.equal(read.allowed, true);
    assert.equal(read.requiresApproval, false);
    for (const risk of ["write", "destructive"]) {
      const result = decide(tool("files", risk), principal, {});
      assert.equal(result.allowed, true);
      assert.equal(result.requiresApproval, true);
      assert.equal(result.reason, "Mutation requires operator approval.");
    }
  });
});

test("operator_direct preserves its explicit no-queue behavior for mutations only", async () => {
  await withEnv(env({ TOOL_HARNESS_ENABLED: "1", TOOL_FILES_ENABLED: "1" }), async () => {
    const operator = { ...principal, trustTier: "operator_direct" };
    for (const risk of ["write", "destructive"]) {
      const result = decide(tool("files", risk), operator, {});
      assert.equal(result.allowed, true);
      assert.equal(result.requiresApproval, false);
      assert.match(result.reason, /challenge-token gate/);
    }
    assert.equal(decide(tool("files", "read"), operator, {}).reason, "Read capability granted.");
  });
});

test("tool source recognition is a closed set", () => {
  for (const source of ["ai", "mcp", "email", "telegram", "system"]) {
    assert.equal(isKnownToolSource(source), true);
  }
  for (const source of [undefined, null, "", "AI", "browser", "operator", 1, {}, []]) {
    assert.equal(isKnownToolSource(source), false);
  }
});
