import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";

import {
  canonicalRequest,
  canonicalResponse,
  hmacBase64Url,
  sha256Base64Url,
} from "@/lib/tooling/sidecar/contracts";
import {
  isDeepAgentSidecarEnabled,
  loadSidecarClientConfig,
  parseSidecarKeyring,
} from "@/lib/tooling/sidecar/flags";
import {
  checkSidecarHealth,
  checkSidecarReady,
  runSidecarNoop,
  SidecarError,
} from "@/lib/tooling/sidecar/client";

const KEY = Buffer.alloc(32, 7);
const KEY_B64 = KEY.toString("base64url");
const savedEnv = { ...process.env };

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
}

function configure(url) {
  process.env.DEEPAGENT_SIDECAR_ENABLED = "true";
  process.env.DEEPAGENT_SIDECAR_URL = url;
  process.env.DEEPAGENT_SIDECAR_AUTH_KEYRING = `k1:${KEY_B64}`;
  process.env.DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID = "k1";
  process.env.DEEPAGENT_SIDECAR_TIMEOUT_MS = "1000";
  delete process.env.NODE_ENV;
}

async function withServer(handler, run) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;
  try {
    return await run(url);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

function signedResponse({ body, keyId = "k1", requestId, requestHash, key = KEY, bodyHashOverride }) {
  const bodyHash = bodyHashOverride ?? sha256Base64Url(body);
  const signature = hmacBase64Url(
    key,
    canonicalResponse({ keyId, requestId, requestHash, bodySha256: bodyHash }),
  );
  return {
    "Content-Type": "application/json",
    "X-Sidecar-Contract-Version": "sidecar.v1",
    "X-Sidecar-Service-Version": "0.1.0",
    "X-Sidecar-Key-Id": keyId,
    "X-Sidecar-Body-SHA256": bodyHash,
    "X-Sidecar-Signature": signature,
  };
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function json(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function healthBody(requestId) {
  return {
    contractVersion: "sidecar.v1",
    service: "deepagent-sidecar",
    serviceVersion: "0.1.0",
    requestId,
    traceId: "0123456789abcdef0123456789abcdef",
    status: "ok",
    time: new Date().toISOString(),
    uptimeSeconds: 1,
  };
}

function readyBody(requestId, ready = true) {
  return {
    contractVersion: "sidecar.v1",
    service: "deepagent-sidecar",
    serviceVersion: "0.1.0",
    requestId,
    traceId: "0123456789abcdef0123456789abcdef",
    status: ready ? "ready" : "not_ready",
    checks: { runtime: true, auth: true },
    time: new Date().toISOString(),
  };
}

function executeBody({ requestId, requestHash, traceId, agentId, replayed = false }) {
  return {
    contractVersion: "sidecar.v1",
    service: "deepagent-sidecar",
    serviceVersion: "0.1.0",
    requestId,
    executionId: "exec-test",
    traceId,
    operation: "noop",
    status: "succeeded",
    principal: { agentId, source: agentId === 0 ? "control-plane" : "ai" },
    requestHash,
    result: {
      noop: true,
      payloadSha256: sha256Base64Url("payload"),
      payloadBytes: 7,
      acceptedAt: new Date().toISOString(),
    },
    idempotency: { keyHash: "0123456789abcdef", replayed },
    timing: {
      receivedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      durationMs: 1,
    },
  };
}

test("sidecar flags are literal and default off", () => {
  restoreEnv();
  delete process.env.DEEPAGENT_SIDECAR_ENABLED;
  assert.equal(isDeepAgentSidecarEnabled(), false);
  for (const value of ["1", "TRUE", "yes", " true", ""]) {
    process.env.DEEPAGENT_SIDECAR_ENABLED = value;
    assert.equal(isDeepAgentSidecarEnabled(), false, value);
  }
  process.env.DEEPAGENT_SIDECAR_ENABLED = "true";
  assert.equal(isDeepAgentSidecarEnabled(), true);
  assert.equal(loadSidecarClientConfig().ok, false);
  restoreEnv();
});

test("keyring parsing rejects weak, duplicate, and malformed entries", () => {
  assert.equal(parseSidecarKeyring("").size, 0);
  assert.equal(parseSidecarKeyring(`a:${KEY_B64}`).get("a").length, 32);
  assert.throws(() => parseSidecarKeyring("a:short"), /weak/);
  assert.throws(() => parseSidecarKeyring(`a:${KEY_B64},a:${KEY_B64}`), /invalid/);
  assert.throws(() => parseSidecarKeyring(`a:${KEY_B64}:extra`), /invalid/);
  assert.throws(() => parseSidecarKeyring(`BAD!:${KEY_B64}`), /invalid/);
});

test("client is inert and fails closed when the sidecar is disabled", async () => {
  restoreEnv();
  delete process.env.DEEPAGENT_SIDECAR_ENABLED;
  await assert.rejects(
    () => runSidecarNoop({ agentId: 0, payload: {} }),
    (error) => error instanceof SidecarError && error.code === "sidecar_disabled",
  );
  restoreEnv();
});

test("authenticated health, readiness, and signed noop round trip", async () => {
  restoreEnv();
  const seen = [];
  await withServer(async (req, res) => {
    const body = await readBody(req);
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (req.url === "/v1/health") {
      const requestId = req.headers["x-sidecar-request-id"];
      const requestHash = sha256Base64Url(body);
      const payload = healthBody(requestId);
      json(res, 200, signedResponse({ body: Buffer.from(JSON.stringify(payload)), requestId, requestHash }), payload);
      return;
    }
    if (req.url === "/v1/ready") {
      const requestId = req.headers["x-sidecar-request-id"];
      const requestHash = sha256Base64Url(body);
      const payload = readyBody(requestId);
      json(res, 200, signedResponse({ body: Buffer.from(JSON.stringify(payload)), requestId, requestHash }), payload);
      return;
    }
    const requestId = req.headers["x-sidecar-request-id"];
    const requestHash = sha256Base64Url(body);
    const traceparent = req.headers.traceparent;
    const traceId = traceparent.split("-")[1];
    const payload = executeBody({ requestId, requestHash, traceId, agentId: 0 });
    json(res, 200, signedResponse({ body: Buffer.from(JSON.stringify(payload)), requestId, requestHash }), payload);
  }, async (url) => {
    configure(url);
    const health = await checkSidecarHealth({ agentId: 0 });
    assert.equal(health.status, "ok");
    const ready = await checkSidecarReady({ agentId: 0 });
    assert.equal(ready.status, "ready");
    const result = await runSidecarNoop({
      agentId: 0,
      payload: { message: "secret-payload", attributes: [{ key: "a", value: "b" }] },
    });
    assert.equal(result.status, "succeeded");
    assert.equal(result.requestHash, sha256Base64Url(seen[2].body));
  });

  const execute = seen.find((entry) => entry.url === "/v1/execute");
  assert.equal(execute.method, "POST");
  assert.equal(execute.headers.cookie, undefined);
  assert.equal(execute.headers.authorization.startsWith("Sidecar-HMAC-SHA256 "), true);
  assert.equal(execute.headers["x-forwarded-for"], undefined);
  assert.equal(execute.headers["x-sidecar-agent-id"], "0");
  assert.equal(execute.headers["x-sidecar-body-sha256"], sha256Base64Url(execute.body));
  assert.equal(execute.headers["x-sidecar-contract-version"], "sidecar.v1");
  assert.equal(execute.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(execute.body.toString()).payload.attributes, [{ key: "a", value: "b" }]);
  restoreEnv();
});

test("non-ready readiness is a typed result, not a transport failure", async () => {
  restoreEnv();
  await withServer(async (req, res) => {
    const body = await readBody(req);
    const requestId = req.headers["x-sidecar-request-id"];
    const requestHash = sha256Base64Url(body);
    const payload = readyBody(requestId, false);
    json(res, 503, signedResponse({ body: Buffer.from(JSON.stringify(payload)), requestId, requestHash }), payload);
  }, async (url) => {
    configure(url);
    const ready = await checkSidecarReady({ agentId: 0 });
    assert.equal(ready.status, "not_ready");
  });
  restoreEnv();
});

test("bounded sidecar error envelopes are surfaced as typed errors", async () => {
  restoreEnv();
  await withServer(async (req, res) => {
    const body = await readBody(req);
    const requestId = req.headers["x-sidecar-request-id"];
    const requestHash = sha256Base64Url(body);
    const payload = {
      contractVersion: "sidecar.v1",
      service: "deepagent-sidecar",
      requestId,
      traceId: null,
      status: "error",
      error: { code: "schema_invalid", message: "The sidecar request failed validation.", retryable: false, details: [] },
    };
    json(res, 422, signedResponse({ body: Buffer.from(JSON.stringify(payload)), requestId, requestHash }), payload);
  }, async (url) => {
    configure(url);
    await assert.rejects(
      () => runSidecarNoop({ agentId: 1, payload: {} }),
      (error) =>
        error instanceof SidecarError &&
        error.code === "schema_invalid" &&
        error.httpStatus === 422 &&
        error.retryable === false,
    );
  });
  restoreEnv();
});

test("tampered or unsigned responses fail closed", async () => {
  restoreEnv();
  let tamper = true;
  await withServer(async (req, res) => {
    const body = await readBody(req);
    const requestId = req.headers["x-sidecar-request-id"];
    const requestHash = sha256Base64Url(body);
    const payload = healthBody(requestId);
    const headers = signedResponse({ body: Buffer.from(JSON.stringify(payload)), requestId, requestHash });
    if (tamper) headers["X-Sidecar-Signature"] = `${headers["X-Sidecar-Signature"].slice(0, -2)}xx`;
    else delete headers["X-Sidecar-Signature"];
    json(res, 200, headers, payload);
  }, async (url) => {
    configure(url);
    await assert.rejects(
      () => checkSidecarHealth({ agentId: 0 }),
      (error) => error instanceof SidecarError && error.code === "sidecar_unauthentic",
    );
    tamper = false;
    await assert.rejects(
      () => checkSidecarHealth({ agentId: 0 }),
      (error) => error instanceof SidecarError && error.code === "sidecar_unauthentic",
    );
  });
  restoreEnv();
});

test("redirects and cross-contract responses fail closed", async () => {
  restoreEnv();
  await withServer((req, res) => {
    res.writeHead(302, { Location: "http://127.0.0.1:1/v1/health" });
    res.end();
  }, async (url) => {
    configure(url);
    await assert.rejects(
      () => checkSidecarHealth({ agentId: 0 }),
      (error) => error instanceof SidecarError && error.code === "sidecar_unauthentic",
    );
  });
  await withServer(async (req, res) => {
    const body = await readBody(req);
    const requestId = req.headers["x-sidecar-request-id"];
    const requestHash = sha256Base64Url(body);
    const payload = { ...healthBody(requestId), contractVersion: "sidecar.v2" };
    const headers = signedResponse({ body: Buffer.from(JSON.stringify(payload)), requestId, requestHash });
    headers["X-Sidecar-Contract-Version"] = "sidecar.v2";
    json(res, 200, headers, payload);
  }, async (url) => {
    configure(url);
    await assert.rejects(
      () => checkSidecarHealth({ agentId: 0 }),
      (error) => error instanceof SidecarError && error.code === "sidecar_unauthentic",
    );
  });
  restoreEnv();
});

test("server response-body cap is enforced before JSON parsing", async () => {
  restoreEnv();
  await withServer(async (req, res) => {
    await readBody(req);
    const body = Buffer.alloc(9000, 0x61);
    res.writeHead(200, {
      "Content-Type": "application/json",
      "X-Sidecar-Contract-Version": "sidecar.v1",
      "X-Sidecar-Service-Version": "0.1.0",
      "X-Sidecar-Key-Id": "k1",
      "X-Sidecar-Body-SHA256": sha256Base64Url(body),
      "X-Sidecar-Signature": "invalid",
    });
    res.end(body);
  }, async (url) => {
    configure(url);
    await assert.rejects(
      () => checkSidecarHealth({ agentId: 0 }),
      (error) => error instanceof SidecarError && error.code === "sidecar_unauthentic",
    );
  });
  restoreEnv();
});

test("client deadline aborts a slow sidecar", async () => {
  restoreEnv();
  await withServer(async (req, res) => {
    await readBody(req);
    const timer = setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    }, 1500);
    timer.unref();
  }, async (url) => {
    configure(url);
    process.env.DEEPAGENT_SIDECAR_TIMEOUT_MS = "100";
    await assert.rejects(
      () => checkSidecarHealth({ agentId: 0 }),
      (error) => error instanceof SidecarError && error.code === "sidecar_timeout" && error.retryable,
    );
  });
  restoreEnv();
});

test("invalid production sidecar origin is rejected", () => {
  restoreEnv();
  const previous = process.env.NODE_ENV;
  try {
    process.env.DEEPAGENT_SIDECAR_ENABLED = "true";
    process.env.DEEPAGENT_SIDECAR_AUTH_KEYRING = `k1:${KEY_B64}`;
    process.env.DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID = "k1";
    process.env.DEEPAGENT_SIDECAR_URL = "http://evil.example:8080";
    process.env.NODE_ENV = "production";
    assert.equal(loadSidecarClientConfig().ok, false);
    process.env.DEEPAGENT_SIDECAR_URL = "http://deepagent-sidecar:8080/path";
    assert.equal(loadSidecarClientConfig().ok, false);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    restoreEnv();
  }
});

test("cross-language canonical request and response vectors", () => {
  const key = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
  const body = Buffer.from('{"contractVersion":"sidecar.v1"}');
  const bodyHash = sha256Base64Url(body);
  assert.equal(bodyHash, "0QrMwmUQWZ8uHci4s1WEVFIC2uv70SkjEuv-3Is6xbY");
  const requestCanonical = canonicalRequest({
    keyId: "k1",
    timestamp: "1764655200",
    nonce: "bm5ubm5ubm5ubm5ubm5ubg",
    method: "POST",
    path: "/v1/execute",
    contractVersion: "sidecar.v1",
    requestId: "req-0000000000000001",
    agentId: "0",
    idempotencyKey: "idem-vector-1",
    bodySha256: bodyHash,
  });
  assert.equal(
    hmacBase64Url(key, requestCanonical),
    "oncj20e55hUOZ9CJ1zmQaaqdQ54nZeyqYwvVQmgl_Xg",
  );
  const responseCanonical = canonicalResponse({
    keyId: "k1",
    requestId: "req-0000000000000001",
    requestHash: "k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg",
    bodySha256: "kJDyWOrPhXf5Aif_9-4qThv7hucqWBS_z1KLeWqtrBU",
  });
  assert.equal(
    hmacBase64Url(key, responseCanonical),
    "QyxfmUsoD2x1p1n1o2v-U3m4QVV0bKPGYExRudKHO_0",
  );
});