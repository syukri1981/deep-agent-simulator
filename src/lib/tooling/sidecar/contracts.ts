import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  SIDECAR_CONTRACT_VERSION,
  SIDECAR_SERVICE_NAME,
  SIDECAR_SERVICE_VERSION,
  type SidecarClientConfig,
} from "./flags";

const REQUEST_ID = /^[A-Za-z0-9_-]{16,64}$/;
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,128}$/;
const CONTROL = /[\x00-\x1f\x7f]/;

export const principalSchema = z
  .object({
    agentId: z.number().int().min(0).max(2_147_483_647),
    source: z.enum(["control-plane", "ai"]),
  })
  .strict()
  .refine((value) => value.source === (value.agentId === 0 ? "control-plane" : "ai"), {
    message: "principal source does not match agentId",
  });

export const payloadAttributeSchema = z
  .object({
    key: z.string().min(1).max(32).refine((value) => !CONTROL.test(value)),
    value: z.string().max(128).refine((value) => !CONTROL.test(value)),
  })
  .strict();

export const noopPayloadSchema = z
  .object({
    message: z.string().max(1024).optional(),
    attributes: z.array(payloadAttributeSchema).max(8).default([]),
  })
  .strict()
  .refine(
    (value) => new Set(value.attributes.map((attribute) => attribute.key)).size === value.attributes.length,
    { message: "duplicate attribute key" },
  );

export const executeRequestSchema = z
  .object({
    contractVersion: z.literal(SIDECAR_CONTRACT_VERSION),
    requestId: z.string().regex(REQUEST_ID),
    operation: z.literal("noop"),
    principal: principalSchema,
    payload: noopPayloadSchema,
  })
  .strict();

export const executeResultSchema = z
  .object({
    contractVersion: z.literal(SIDECAR_CONTRACT_VERSION),
    service: z.literal(SIDECAR_SERVICE_NAME),
    serviceVersion: z.literal(SIDECAR_SERVICE_VERSION),
    requestId: z.string().regex(REQUEST_ID),
    executionId: z.string().min(1).max(128),
    traceId: z.string().regex(/^[0-9a-f]{32}$/),
    operation: z.literal("noop"),
    status: z.literal("succeeded"),
    principal: principalSchema,
    requestHash: z.string().min(1).max(64),
    result: z
      .object({
        noop: z.literal(true),
        payloadSha256: z.string().min(1).max(128),
        payloadBytes: z.number().int().min(0).max(65_536),
        acceptedAt: z.string().min(1).max(64),
      })
      .passthrough(),
    idempotency: z
      .object({
        keyHash: z.string().length(16),
        replayed: z.boolean(),
      })
      .passthrough(),
    timing: z
      .object({
        receivedAt: z.string().min(1).max(64),
        completedAt: z.string().min(1).max(64),
        durationMs: z.number().int().min(0).max(60_000),
      })
      .passthrough(),
  })
  .passthrough();

export const errorResponseSchema = z
  .object({
    contractVersion: z.literal(SIDECAR_CONTRACT_VERSION),
    service: z.literal(SIDECAR_SERVICE_NAME),
    requestId: z.string().nullable(),
    traceId: z.string().nullable(),
    status: z.literal("error"),
    error: z
      .object({
        code: z.string().min(1).max(64),
        message: z.string().min(1).max(256),
        retryable: z.boolean(),
        details: z.array(z.object({ field: z.string().max(128), issue: z.string().max(128) }).passthrough()).max(8),
      })
      .passthrough(),
  })
  .passthrough();

export const healthResponseSchema = z
  .object({
    contractVersion: z.literal(SIDECAR_CONTRACT_VERSION),
    service: z.literal(SIDECAR_SERVICE_NAME),
    serviceVersion: z.literal(SIDECAR_SERVICE_VERSION),
    requestId: z.string(),
    traceId: z.string(),
    status: z.literal("ok"),
    time: z.string(),
    uptimeSeconds: z.number().int().min(0),
  })
  .passthrough();

export const readyResponseSchema = z
  .object({
    contractVersion: z.literal(SIDECAR_CONTRACT_VERSION),
    service: z.literal(SIDECAR_SERVICE_NAME),
    serviceVersion: z.literal(SIDECAR_SERVICE_VERSION),
    requestId: z.string(),
    traceId: z.string(),
    status: z.enum(["ready", "not_ready"]),
    checks: z.record(z.string(), z.boolean()),
    time: z.string(),
  })
  .passthrough();

export type ExecuteRequest = z.infer<typeof executeRequestSchema>;
export type ExecuteResult = z.infer<typeof executeResultSchema>;
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ReadyResponse = z.infer<typeof readyResponseSchema>;

export class SidecarProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SidecarProtocolError";
  }
}

export function sha256Base64Url(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("base64url");
}

export function hmacBase64Url(key: Buffer, canonical: string): string {
  return createHmac("sha256", key).update(canonical, "utf8").digest("base64url");
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface RequestCanonicalFields {
  keyId: string;
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  contractVersion: string;
  requestId: string;
  agentId: string;
  idempotencyKey: string;
  bodySha256: string;
}

export function canonicalRequest(fields: RequestCanonicalFields): string {
  return [
    "sidecar-request-v1",
    fields.keyId,
    fields.timestamp,
    fields.nonce,
    fields.method,
    fields.path,
    fields.contractVersion,
    fields.requestId,
    fields.agentId,
    fields.idempotencyKey,
    fields.bodySha256,
  ].join("\n");
}

export interface ResponseCanonicalFields {
  keyId: string;
  requestId: string;
  requestHash: string;
  bodySha256: string;
}

export function canonicalResponse(fields: ResponseCanonicalFields): string {
  return [
    "sidecar-response-v1",
    fields.keyId,
    fields.requestId,
    fields.requestHash,
    fields.bodySha256,
  ].join("\n");
}

export function buildExecuteRequest(input: {
  requestId: string;
  agentId: number;
  payload: { message?: string; attributes?: { key: string; value: string }[] };
}): ExecuteRequest {
  return executeRequestSchema.parse({
    contractVersion: SIDECAR_CONTRACT_VERSION,
    requestId: input.requestId,
    operation: "noop",
    principal: { agentId: input.agentId, source: input.agentId === 0 ? "control-plane" : "ai" },
    payload: {
      ...(input.payload.message !== undefined ? { message: input.payload.message } : {}),
      attributes: input.payload.attributes ?? [],
    },
  });
}

export function newRequestId(): string {
  return `req-${randomBytes(16).toString("hex")}`;
}

export function newIdempotencyKey(): string {
  return randomBytes(24).toString("base64url");
}

export function newTraceparent(): string {
  return `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-01`;
}

export function signRequestHeaders(input: {
  config: SidecarClientConfig;
  method: "GET" | "POST";
  path: string;
  body: string;
  requestId: string;
  agentId: number;
  idempotencyKey: string;
  traceparent?: string;
  tracestate?: string;
}): Record<string, string> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(24).toString("base64url");
  const bodySha256 = sha256Base64Url(input.body);
  const canonical = canonicalRequest({
    keyId: input.config.activeKeyId,
    timestamp,
    nonce,
    method: input.method,
    path: input.path,
    contractVersion: SIDECAR_CONTRACT_VERSION,
    requestId: input.requestId,
    agentId: String(input.agentId),
    idempotencyKey: input.idempotencyKey,
    bodySha256,
  });
  const key = input.config.keyring.get(input.config.activeKeyId);
  if (!key) throw new SidecarProtocolError("active sidecar key is unavailable");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Sidecar-Contract-Version": SIDECAR_CONTRACT_VERSION,
    "X-Sidecar-Key-Id": input.config.activeKeyId,
    "X-Sidecar-Timestamp": timestamp,
    "X-Sidecar-Nonce": nonce,
    "X-Sidecar-Request-Id": input.requestId,
    "X-Sidecar-Agent-Id": String(input.agentId),
    "X-Sidecar-Body-SHA256": bodySha256,
    Authorization: `Sidecar-HMAC-SHA256 ${hmacBase64Url(key, canonical)}`,
  };
  if (input.idempotencyKey) headers["Idempotency-Key"] = input.idempotencyKey;
  if (input.traceparent) headers.traceparent = input.traceparent;
  if (input.tracestate) headers.tracestate = input.tracestate;
  return headers;
}

export function verifyResponseSignature(input: {
  config: SidecarClientConfig;
  headers: { get(name: string): string | null };
  body: Buffer;
  requestId: string;
  requestHash: string;
}): void {
  const keyId = input.headers.get("x-sidecar-key-id");
  const bodyHash = input.headers.get("x-sidecar-body-sha256");
  const signature = input.headers.get("x-sidecar-signature");
  if (!keyId || !bodyHash || !signature) throw new SidecarProtocolError("unsigned sidecar response");
  const key = input.config.keyring.get(keyId);
  if (!key) throw new SidecarProtocolError("unknown sidecar response key");
  const actualBodyHash = sha256Base64Url(input.body);
  if (!constantTimeEqual(bodyHash, actualBodyHash)) throw new SidecarProtocolError("sidecar body hash mismatch");
  const expected = hmacBase64Url(
    key,
    canonicalResponse({
      keyId,
      requestId: input.requestId,
      requestHash: input.requestHash,
      bodySha256: bodyHash,
    }),
  );
  if (!constantTimeEqual(signature, expected)) throw new SidecarProtocolError("sidecar signature mismatch");
}

export { IDEMPOTENCY_KEY, REQUEST_ID };