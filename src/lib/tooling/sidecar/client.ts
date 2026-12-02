import "server-only";

import { randomBytes } from "node:crypto";
import { Agent, fetch as undiciFetch, type Dispatcher, type Response as UndiciResponse } from "undici";
import { z } from "zod";
import {
  SIDECAR_CONTRACT_VERSION,
  SIDECAR_SERVICE_VERSION,
  type SidecarClientConfig,
  loadSidecarClientConfig,
} from "./flags";
import {
  SidecarProtocolError,
  buildExecuteRequest,
  errorResponseSchema,
  executeResultSchema,
  healthResponseSchema,
  newIdempotencyKey,
  newRequestId,
  newTraceparent,
  readyResponseSchema,
  sha256Base64Url,
  signRequestHeaders,
  verifyResponseSignature,
  type ExecuteResult,
  type HealthResponse,
  type ReadyResponse,
} from "./contracts";
import { logSidecarClient } from "./telemetry";

const MAX_RESPONSE_BYTES = 8_192;
const CONNECT_TIMEOUT_MS = 500;

export class SidecarError extends Error {
  readonly code: string;
  readonly httpStatus: number | null;
  readonly retryable: boolean;
  readonly requestId: string | undefined;

  constructor(code: string, message: string, httpStatus: number | null, retryable: boolean, requestId?: string) {
    super(message);
    this.name = "SidecarError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
    this.requestId = requestId;
  }
}

export interface SidecarDependencies {
  fetchImpl?: typeof undiciFetch;
  dispatcherFactory?: (connectTimeoutMs: number) => Dispatcher;
}

export interface SidecarCallContext {
  agentId: number;
  requestId?: string;
  idempotencyKey?: string;
  traceparent?: string;
  tracestate?: string;
}

export interface NoopCallContext extends SidecarCallContext {
  payload: { message?: string; attributes?: { key: string; value: string }[] };
}

interface CallOptions {
  method: "GET" | "POST";
  path: "/v1/health" | "/v1/ready" | "/v1/execute";
  body: string;
  agentId: number;
  requestId: string;
  idempotencyKey: string;
  traceparent: string;
  tracestate?: string;
  acceptStatuses: number[];
}

function requireConfig(): SidecarClientConfig {
  const result = loadSidecarClientConfig();
  if (result.ok) return result.config;
  throw new SidecarError(
    result.reason === "disabled" ? "sidecar_disabled" : "sidecar_invalid_config",
    result.message,
    null,
    false,
  );
}

function traceIdOf(traceparent: string): string {
  const parts = traceparent.split("-");
  return parts.length === 4 ? parts[1] : "";
}

async function readBounded(response: UndiciResponse, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new SidecarProtocolError("sidecar response exceeded the byte cap");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function callSidecar<T>(
  options: CallOptions,
  schema: z.ZodType<T>,
  dependencies: SidecarDependencies = {},
): Promise<T> {
  const config = requireConfig();
  const requestHash = sha256Base64Url(options.body);
  const headers = signRequestHeaders({
    config,
    method: options.method,
    path: options.path,
    body: options.body,
    requestId: options.requestId,
    agentId: options.agentId,
    idempotencyKey: options.idempotencyKey,
    traceparent: options.traceparent,
    tracestate: options.tracestate,
  });

  const fetchImpl = dependencies.fetchImpl ?? undiciFetch;
  const dispatcher = dependencies.dispatcherFactory
    ? dependencies.dispatcherFactory(Math.min(CONNECT_TIMEOUT_MS, config.timeoutMs))
    : new Agent({ connect: { timeout: Math.min(CONNECT_TIMEOUT_MS, config.timeoutMs) } });
  const ownsDispatcher = !dependencies.dispatcherFactory;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, config.timeoutMs);

  try {
    const response = await fetchImpl(`${config.baseUrl.origin}${options.path}`, {
      method: options.method,
      headers,
      body: options.method === "GET" ? undefined : options.body,
      redirect: "manual",
      dispatcher,
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      throw new SidecarProtocolError("sidecar redirects are not allowed");
    }
    const body = await readBounded(response, MAX_RESPONSE_BYTES);
    verifyResponseSignature({
      config,
      headers: response.headers,
      body,
      requestId: options.requestId,
      requestHash,
    });
    if (response.headers.get("x-sidecar-contract-version") !== SIDECAR_CONTRACT_VERSION) {
      throw new SidecarProtocolError("sidecar contract version mismatch");
    }
    if (response.headers.get("x-sidecar-service-version") !== SIDECAR_SERVICE_VERSION) {
      throw new SidecarProtocolError("sidecar service version mismatch");
    }

    let json: unknown;
    try {
      json = JSON.parse(body.toString("utf8"));
    } catch {
      throw new SidecarProtocolError("sidecar returned invalid JSON");
    }

    if (!options.acceptStatuses.includes(response.status)) {
      const parsedError = errorResponseSchema.safeParse(json);
      if (!parsedError.success) throw new SidecarProtocolError("sidecar returned an invalid error envelope");
      throw new SidecarError(
        parsedError.data.error.code,
        parsedError.data.error.message,
        response.status,
        parsedError.data.error.retryable,
        parsedError.data.requestId ?? options.requestId,
      );
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new SidecarProtocolError("sidecar response failed schema validation");
    return parsed.data;
  } catch (error) {
    if (error instanceof SidecarError) throw error;
    if (error instanceof SidecarProtocolError) {
      throw new SidecarError("sidecar_unauthentic", error.message, null, false, options.requestId);
    }
    if (timedOut || (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))) {
      throw new SidecarError("sidecar_timeout", "The sidecar request exceeded its deadline.", null, true, options.requestId);
    }
    throw new SidecarError(
      "sidecar_unavailable",
      "The sidecar could not be reached safely.",
      null,
      true,
      options.requestId,
    );
  } finally {
    clearTimeout(timer);
    if (ownsDispatcher) await dispatcher.close().catch(() => undefined);
  }
}

export async function checkSidecarHealth(
  context: SidecarCallContext = { agentId: 0 },
  dependencies: SidecarDependencies = {},
): Promise<HealthResponse> {
  const requestId = context.requestId ?? newRequestId();
  const traceparent = context.traceparent ?? newTraceparent();
  try {
    const result = await callSidecar(
      {
        method: "GET",
        path: "/v1/health",
        body: "",
        agentId: context.agentId,
        requestId,
        idempotencyKey: "",
        traceparent,
        tracestate: context.tracestate,
        acceptStatuses: [200],
      },
      healthResponseSchema,
      dependencies,
    );
    if (result.requestId !== requestId) throw new SidecarProtocolError("health request id mismatch");
    return result;
  } catch (error) {
    logSidecarClient("sidecar.client.failed", {
      operation: "health",
      requestId,
      traceId: traceIdOf(traceparent),
      errorCode: error instanceof SidecarError ? error.code : "sidecar_unauthentic",
    });
    throw error;
  }
}

export async function checkSidecarReady(
  context: SidecarCallContext = { agentId: 0 },
  dependencies: SidecarDependencies = {},
): Promise<ReadyResponse> {
  const requestId = context.requestId ?? newRequestId();
  const traceparent = context.traceparent ?? newTraceparent();
  try {
    const result = await callSidecar(
      {
        method: "GET",
        path: "/v1/ready",
        body: "",
        agentId: context.agentId,
        requestId,
        idempotencyKey: "",
        traceparent,
        tracestate: context.tracestate,
        acceptStatuses: [200, 503],
      },
      readyResponseSchema,
      dependencies,
    );
    if (result.requestId !== requestId) throw new SidecarProtocolError("ready request id mismatch");
    return result;
  } catch (error) {
    logSidecarClient("sidecar.client.failed", {
      operation: "ready",
      requestId,
      traceId: traceIdOf(traceparent),
      errorCode: error instanceof SidecarError ? error.code : "sidecar_unauthentic",
    });
    throw error;
  }
}

export async function runSidecarNoop(
  context: NoopCallContext,
  dependencies: SidecarDependencies = {},
): Promise<ExecuteResult> {
  const requestId = context.requestId ?? newRequestId();
  const idempotencyKey = context.idempotencyKey ?? newIdempotencyKey();
  const traceparent = context.traceparent ?? newTraceparent();
  const traceId = traceIdOf(traceparent);
  const started = Date.now();
  try {
    if (!Number.isSafeInteger(context.agentId) || context.agentId < 0 || context.agentId > 2_147_483_647) {
      throw new SidecarError("invalid_request", "The subordinate agent id is invalid.", null, false, requestId);
    }
    const request = buildExecuteRequest({
      requestId,
      agentId: context.agentId,
      payload: context.payload,
    });
    const body = JSON.stringify(request);
    const result = await callSidecar(
      {
        method: "POST",
        path: "/v1/execute",
        body,
        agentId: context.agentId,
        requestId,
        idempotencyKey,
        traceparent,
        tracestate: context.tracestate,
        acceptStatuses: [200],
      },
      executeResultSchema,
      dependencies,
    );
    if (
      result.requestId !== requestId ||
      result.requestHash !== sha256Base64Url(body) ||
      result.traceId !== traceId ||
      result.principal.agentId !== context.agentId
    ) {
      throw new SidecarProtocolError("sidecar result binding mismatch");
    }
    logSidecarClient("sidecar.client.completed", {
      operation: "noop",
      requestId,
      traceId,
      principal: `agent:${context.agentId}`,
      status: result.status,
      httpStatus: 200,
      latencyMs: Date.now() - started,
      idempotencyKeyHash: sha256Base64Url(idempotencyKey).slice(0, 16),
      replayed: result.idempotency.replayed,
    });
    return result;
  } catch (error) {
    logSidecarClient("sidecar.client.failed", {
      operation: "noop",
      requestId,
      traceId,
      principal: `agent:${context.agentId}`,
      latencyMs: Date.now() - started,
      errorCode: error instanceof SidecarError ? error.code : "sidecar_unauthentic",
    });
    throw error;
  }
}

export function sidecarKeyFingerprint(key: Buffer): string {
  return sha256Base64Url(key).slice(0, 16);
}