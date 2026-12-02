import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const VERSION = "sandbox.v1";
const PATH = "/v1/execute";
const ID = /^[A-Za-z0-9_-]{16,64}$/;

export class SandboxClientError extends Error {
  constructor(readonly code: "sandbox_unavailable" | "sandbox_unauthentic") {
    super(code === "sandbox_unauthentic" ? "Sandbox response rejected." : "Sandbox unavailable.");
    this.name = "SandboxClientError";
  }
}
const b64 = (data: Buffer) => data.toString("base64url");
const canonical = (fields: string[], body: Buffer) => Buffer.from([...fields, createHash("sha256").update(body).digest("hex")].join("\n"), "ascii");

async function readBounded(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("response too large");
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

function keysFromEnv() {
  const raw = process.env.SANDBOX_AUTH_KEYRING ?? "";
  const active = process.env.SANDBOX_AUTH_ACTIVE_KEY_ID ?? "";
  if (!raw || raw.length > 2048 || !/^[a-z0-9_-]{1,32}$/.test(active)) throw new SandboxClientError("sandbox_unavailable");
  const keys = new Map<string, Buffer>();
  for (const entry of raw.split(",")) {
    const [id, secret, extra] = entry.split(":");
    if (extra !== undefined || !/^[a-z0-9_-]{1,32}$/.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(secret) || keys.has(id)) throw new SandboxClientError("sandbox_unavailable");
    const decoded = Buffer.from(secret, "base64url");
    if (decoded.length !== 32 || b64(decoded) !== secret) throw new SandboxClientError("sandbox_unavailable");
    keys.set(id, decoded);
  }
  if (!keys.has(active)) throw new SandboxClientError("sandbox_unavailable");
  return { keys, active };
}

/** Internal transport primitive: one shot, signed response only, no retries or local fallback. */
export async function executeSandboxTransportOnce(input: {
  request: Record<string, unknown> & { requestId: string };
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  if (!ID.test(input.request.requestId)) throw new SandboxClientError("sandbox_unavailable");
  const base = process.env.SANDBOX_WORKER_URL;
  if (process.env.SANDBOX_ENABLED !== "true" || !base) throw new SandboxClientError("sandbox_unavailable");
  const origin = new URL(base);
  const url = new URL(PATH, origin);
  const localTestHost = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(origin.hostname);
  const productionWorker = origin.hostname === "sandbox-worker" && origin.port === "8080";
  if (origin.protocol !== "http:" || origin.username || origin.password || origin.search || origin.hash
    || !(localTestHost || productionWorker)) throw new SandboxClientError("sandbox_unavailable");
  const principal = input.request.principal;
  const command = input.request.command;
  const allowedProjects = new Set((process.env.SANDBOX_ALLOWED_PROJECTS ?? "").split(",").filter(Boolean).map((id) => Number(id)));
  if (!principal || typeof principal !== "object" || !Number.isSafeInteger((principal as Record<string, unknown>).agentId)
    || !Number.isSafeInteger((principal as Record<string, unknown>).projectId)
    || !allowedProjects.has((principal as Record<string, number>).projectId)
    || !command || typeof command !== "object"
    || !["wc", "sha256sum"].includes(String((command as Record<string, unknown>).executable))
    || !(process.env.SANDBOX_ALLOWED_COMMANDS ?? "").split(",").includes(String((command as Record<string, unknown>).executable))) throw new SandboxClientError("sandbox_unavailable");
  const { keys, active } = keysFromEnv();
  const secret = keys.get(active)!;
  const body = Buffer.from(JSON.stringify(input.request));
  if (body.length > 1_572_864) throw new SandboxClientError("sandbox_unavailable");
  const trace = b64(randomBytes(18));
  const nonce = b64(randomBytes(18));
  const stamp = String(Math.floor(Date.now() / 1000));
  const signHeaders = (path: string, method: string, requestId: string, reqTrace: string, reqNonce: string, timestamp: string, payload: Buffer) => {
    const mac = b64(createHmac("sha256", secret).update(canonical([VERSION, "request", method, path, active, requestId, reqTrace, reqNonce, timestamp], payload)).digest());
    return { "content-type": "application/json", "x-sandbox-key-id": active,
      "x-sandbox-request-id": requestId, "x-sandbox-trace-id": reqTrace,
      "x-sandbox-nonce": reqNonce, "x-sandbox-timestamp": timestamp,
      authorization: `Sandbox-HMAC-SHA256 ${mac}` };
  };
  const timeoutMs = input.timeoutMs ?? 130_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 130_000) throw new SandboxClientError("sandbox_unavailable");
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  input.signal?.addEventListener("abort", abortFromCaller, { once: true });
  if (input.signal?.aborted) controller.abort();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  let bytes: Buffer;
  let responseReceived = false;
  try {
    response = await fetch(url, { method: "POST", headers: signHeaders(PATH, "POST", input.request.requestId, trace, nonce, stamp, body),
      body, signal: controller.signal, cache: "no-store", redirect: "error" });
    responseReceived = true;
    bytes = await readBounded(response, 262_144);
  } catch {
    // A timeout/cancel sends one best-effort authenticated cancel. Execution is never retried or run locally.
    if (controller.signal.aborted) {
      const cancelBody = Buffer.from(JSON.stringify({ requestId: input.request.requestId }));
      const cancelTrace = b64(randomBytes(18));
      const cancelNonce = b64(randomBytes(18));
      const cancelStamp = String(Math.floor(Date.now() / 1000));
      try {
        await fetch(new URL("/v1/cancel", base), { method: "POST", headers: signHeaders("/v1/cancel", "POST", input.request.requestId, cancelTrace, cancelNonce, cancelStamp, cancelBody),
          body: cancelBody, signal: AbortSignal.timeout(1000), cache: "no-store", redirect: "error" });
      } catch { /* bounded best effort; the worker's own deadline still applies */ }
    }
    if (responseReceived && !controller.signal.aborted) throw new SandboxClientError("sandbox_unauthentic");
    throw new SandboxClientError("sandbox_unavailable");
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abortFromCaller);
  }
  if (bytes.length > 262_144) throw new SandboxClientError("sandbox_unauthentic");
  const keyId = response.headers.get("x-sandbox-key-id") ?? "";
  const responseKey = keys.get(keyId);
  const responseTrace = response.headers.get("x-sandbox-trace-id") ?? "";
  const responseRequest = response.headers.get("x-sandbox-request-id") ?? "";
  const bodyHash = createHash("sha256").update(bytes).digest("hex");
  const advertisedHash = response.headers.get("x-sandbox-body-sha256") ?? "";
  const mac = response.headers.get("x-sandbox-signature") ?? "";
  if (!responseKey || responseTrace !== trace || responseRequest !== input.request.requestId || bodyHash !== advertisedHash || !/^[A-Za-z0-9_-]{43}$/.test(mac)) throw new SandboxClientError("sandbox_unauthentic");
  const responseFields = [VERSION, "response", "POST", PATH, active, keyId, input.request.requestId, trace, nonce, String(response.status)];
  const expected = createHmac("sha256", responseKey).update(canonical(responseFields, bytes)).digest();
  const received = Buffer.from(mac, "base64url");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new SandboxClientError("sandbox_unauthentic");
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString("utf8")); } catch { throw new SandboxClientError("sandbox_unauthentic"); }
  if (response.status !== 200 || !parsed || typeof parsed !== "object") throw new SandboxClientError("sandbox_unauthentic");
  const result = parsed as Record<string, unknown>;
  const expectedKeys = ["artifacts", "contractVersion", "durationMs", "exitCode", "requestId", "signal", "status", "stderr", "stdout", "truncated", "workspace"];
  if (Object.keys(result).sort().join(",") !== expectedKeys.sort().join(",") || result.contractVersion !== VERSION
    || result.requestId !== input.request.requestId || !["succeeded", "failed", "cancelled", "timed_out"].includes(String(result.status))
    || !(result.exitCode === null || Number.isInteger(result.exitCode)) || result.signal !== null
    || typeof result.stdout !== "string" || typeof result.stderr !== "string"
    || Buffer.byteLength(result.stdout) > 262_144 || Buffer.byteLength(result.stderr) > 262_144
    || !Number.isInteger(result.durationMs) || (result.durationMs as number) < 0
    || !Array.isArray(result.artifacts) || result.artifacts.length !== 0
    || !result.truncated || typeof result.truncated !== "object"
    || Object.keys(result.truncated).sort().join(",") !== "stderr,stdout"
    || typeof (result.truncated as Record<string, unknown>).stdout !== "boolean"
    || typeof (result.truncated as Record<string, unknown>).stderr !== "boolean"
    || !result.workspace || typeof result.workspace !== "object"
    || typeof (result.workspace as Record<string, unknown>).id !== "string"
    || (result.workspace as Record<string, unknown>).cleanedUp !== true) throw new SandboxClientError("sandbox_unauthentic");
  return result;
}
