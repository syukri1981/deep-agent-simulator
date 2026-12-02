import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash, createHmac } from "node:crypto";
import { once } from "node:events";
import { executeSandboxTransportOnce } from "@/lib/sdlc-harness/sandbox-transport";

const key = Buffer.alloc(32, 3);
const keyB64 = key.toString("base64url");
const saved = { ...process.env };
function restore() {
  for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
  Object.assign(process.env, saved);
}
function sign(fields, body) {
  const hash = createHash("sha256").update(body).digest("hex");
  return createHmac("sha256", key).update([...fields, hash].join("\n"), "ascii").digest("base64url");
}
function success() {
  return { contractVersion: "sandbox.v1", requestId: "request_id_for_client_001", status: "succeeded", exitCode: 0,
    signal: null, stdout: "1 2 12  input.txt\n", stderr: "", truncated: { stdout: false, stderr: false },
    durationMs: 2, artifacts: [], workspace: { id: "job-x", cleanedUp: true } };
}
async function withServer(handler, fn) {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  try { return await fn(`http://127.0.0.1:${server.address().port}`, server); }
  finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
}
function configure(url) {
  process.env.SANDBOX_ENABLED = "true";
  process.env.SANDBOX_WORKER_URL = url;
  process.env.SANDBOX_AUTH_KEYRING = `test:${keyB64}`;
  process.env.SANDBOX_AUTH_ACTIVE_KEY_ID = "test";
  process.env.SANDBOX_ALLOWED_PROJECTS = "7";
  process.env.SANDBOX_ALLOWED_COMMANDS = "wc,sha256sum";
  delete process.env.NODE_ENV;
}
const request = { requestId: "request_id_for_client_001", contractVersion: "sandbox.v1",
  principal: { agentId: 2, projectId: 7 }, command: { executable: "wc" } };

test("one-shot client validates a signed worker response", async () => {
  try {
    await withServer(async (req, res) => {
      const chunks = [];
      for await (const part of req) chunks.push(part);
      const body = Buffer.from(JSON.stringify(success()));
      const fields = ["sandbox.v1", "response", "POST", "/v1/execute", req.headers["x-sandbox-key-id"], "test",
        req.headers["x-sandbox-request-id"], req.headers["x-sandbox-trace-id"], req.headers["x-sandbox-nonce"], "200"];
      res.writeHead(200, { "content-type": "application/json", "x-sandbox-key-id": "test",
        "x-sandbox-request-id": req.headers["x-sandbox-request-id"], "x-sandbox-trace-id": req.headers["x-sandbox-trace-id"],
        "x-sandbox-body-sha256": createHash("sha256").update(body).digest("hex"),
        "x-sandbox-signature": sign(fields, body) });
      res.end(body);
    }, async (url) => {
      configure(url);
      const result = await executeSandboxTransportOnce({ request });
      assert.equal(result.status, "succeeded");
    });
  } finally { restore(); }
});

test("unsigned response fails closed without retry or local fallback", async () => {
  let calls = 0;
  try {
    await withServer((req, res) => { calls++; res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(success())); }, async (url) => {
      configure(url);
      await assert.rejects(executeSandboxTransportOnce({ request }), (error) => error.code === "sandbox_unauthentic");
      assert.equal(calls, 1);
    });
  } finally { restore(); }
});

test("oversized response is bounded and never retried", async () => {
  let calls = 0;
  try {
    await withServer((req, res) => { calls++; res.writeHead(200, { "content-type": "application/json" }); res.end("x".repeat(300_000)); }, async (url) => {
      configure(url);
      await assert.rejects(executeSandboxTransportOnce({ request }), (error) => error.code === "sandbox_unauthentic");
      assert.equal(calls, 1);
    });
  } finally { restore(); }
});

test("production client only targets the internal worker service", async () => {
  try {
    configure("http://localhost:8080");
    process.env.NODE_ENV = "production";
    await assert.rejects(executeSandboxTransportOnce({ request }), (error) => error.code === "sandbox_unavailable");
  } finally { restore(); }
});
