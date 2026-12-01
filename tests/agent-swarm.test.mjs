import test from "node:test";
import assert from "node:assert/strict";
import {
  AgentSwarmError,
  dispatchSwarmTask,
  listSwarmAgents,
  isSwarmAdvisoryDispatchEnabled,
  updateSwarmAgentModel,
} from "@/lib/agent-swarm";

test("Agent Swarm roster adapter returns only bounded public fields with server-held auth", async (t) => {
  process.env.AGENT_SWARM_API_URL = "http://agent-swarm:3013";
  process.env.AGENT_SWARM_API_KEY = "test-only-secret";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "http://agent-swarm:3013/api/agents?limit=100");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-only-secret");
    return new Response(JSON.stringify({ agents: [
      { id: "worker-1", name: "Worker One", role: "frontend developer", isLead: false, status: "idle", provider: "openai", harnessProvider: "codex", model: "gpt-test", secret: "must-not-leak" },
      { id: "lead-1", name: "Team Lead", role: "engineering manager", isLead: true },
      { id: "bad\nagent", name: "Invalid" },
    ] }), { status: 200 });
  });

  assert.deepEqual(await listSwarmAgents(), [
    {
      id: "worker-1",
      name: "Worker One",
      role: "worker",
      status: "idle",
      provider: "openai",
      harnessProvider: "codex",
      model: "gpt-test",
    },
    {
      id: "lead-1",
      name: "Team Lead",
      role: "lead",
      status: "",
      provider: "",
      harnessProvider: "",
      model: "",
    },
  ]);
});

test("Agent Swarm model update uses only the selected agent and validated harness/model", async (t) => {
  process.env.AGENT_SWARM_API_URL = "https://swarm.example.test";
  process.env.AGENT_SWARM_API_KEY = "test-only-secret";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://swarm.example.test/api/agents/worker%2Fone/runtime");
    assert.equal(init?.method, "PATCH");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-only-secret");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      harness_provider: "claude",
      model: "claude-test-model",
      allow_custom_model: true,
    });
    return new Response("{}", { status: 200 });
  });
  await updateSwarmAgentModel("worker/one", "claude", "claude-test-model");
  await assert.rejects(() => updateSwarmAgentModel("worker-1", "unsupported", "x"));
});

test("Agent Swarm task dispatch is bounded and records only the task id", async (t) => {
  process.env.AGENT_SWARM_API_URL = "https://swarm.example.test";
  process.env.AGENT_SWARM_API_KEY = "test-only-secret";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://swarm.example.test/api/tasks");
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-only-secret");
    assert.deepEqual(JSON.parse(String(init?.body)), { agentId: "worker-1", task: "Summarize the sprint", routingReason: "human_pinned", source: "api" });
    return new Response(JSON.stringify({ id: "task-123" }), { status: 201 });
  });
  assert.equal(await dispatchSwarmTask("worker-1", "  Summarize the sprint  "), "task-123");
  await assert.rejects(() => dispatchSwarmTask("worker-1", "x"));
});

test("advisory dispatch stays disabled unless the operator explicitly enables the read-only runtime policy", () => {
  delete process.env.AGENT_SWARM_ADVISORY_DISPATCH_ENABLED;
  assert.equal(isSwarmAdvisoryDispatchEnabled(), false);
  process.env.AGENT_SWARM_ADVISORY_DISPATCH_ENABLED = "1";
  assert.equal(isSwarmAdvisoryDispatchEnabled(), true);
  process.env.AGENT_SWARM_ADVISORY_DISPATCH_ENABLED = "true";
  assert.equal(isSwarmAdvisoryDispatchEnabled(), false);
  delete process.env.AGENT_SWARM_ADVISORY_DISPATCH_ENABLED;
});

test("Agent Swarm API rejects untrusted plain-HTTP hosts before making a request", async (t) => {
  process.env.AGENT_SWARM_API_URL = "http://public.example.test";
  process.env.AGENT_SWARM_API_KEY = "test-only-secret";
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("fetch should not be called");
  });
  await assert.rejects(listSwarmAgents, (error) => error instanceof AgentSwarmError && error.category === "not_configured");
});
