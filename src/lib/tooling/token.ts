import { createHmac, timingSafeEqual } from "node:crypto";
import { sha256Hex } from "./contracts.ts";

/**
 * Signed, single-use approval challenges for harness tool requests (M2).
 *
 * The challenge is an opaque bearer for exactly one decision:
 *
 *   approval-v1:<base64url(claims)>.<hex HMAC-SHA256>
 *
 * `.audience` is the SHA-256 of the configured approver address the link was mailed to, so a
 * link cannot be redeemed by a different (also configured) recipient, and the raw address never
 * travels inside the URL. Only `hashApprovalToken(raw)` is ever persisted; the bearer itself is
 * returned once from `signApprovalToken` and is never stored, logged or put in a DTO.
 *
 * The secret is `APPROVAL_TOKEN_SECRET` behind the existing `getTokenSecret` guard: missing or
 * shorter than 32 characters disables the feature with one safe diagnostic and no fallback.
 *
 * This module is dependency-free (environment variables and `node:crypto` only) so the signing
 * and verification rules can be unit-tested without a database. It must still be imported from
 * server code only.
 */

export const TOOL_APPROVAL_TOKEN_PREFIX = "approval-v1";
export const TOOL_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_SECRET_LENGTH = 32;

export type ToolApprovalTokenDecision = "approved" | "rejected";

export interface ToolApprovalTokenClaims {
  v: 1;
  requestId: string;
  decision: ToolApprovalTokenDecision;
  toolVersion: number;
  argumentsHash: string;
  expiresAt: number;
  audience: string;
}

export type VerifyToolApprovalTokenResult =
  | { ok: true; claims: ToolApprovalTokenClaims }
  | { ok: false; error: "disabled" | "forged" | "expired" | "malformed"; detail: string };

const REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH_RE = /^[a-f\d]{64}$/i;
const reportedMissingSecret = { done: false };

/**
 * The signing secret, or null when approval links must fail closed. The diagnostic names the
 * setting only — never a value, a length or a fragment of one.
 */
export function toolApprovalSecret(): string | null {
  const value = process.env.APPROVAL_TOKEN_SECRET;
  const secret = typeof value === "string" ? value : "";
  if (secret.length >= MIN_SECRET_LENGTH) return secret;
  if (!reportedMissingSecret.done) {
    reportedMissingSecret.done = true;
    console.warn(
      `[tool-approval] APPROVAL_TOKEN_SECRET is missing or shorter than ${MIN_SECRET_LENGTH} characters; tool approval links are disabled.`,
    );
  }
  return null;
}

export function isToolApprovalConfigured(): boolean {
  return toolApprovalSecret() !== null;
}

function signature(secret: string, encodedPayload: string): string {
  return createHmac("sha256", secret).update(`${TOOL_APPROVAL_TOKEN_PREFIX}.${encodedPayload}`, "utf8").digest("hex");
}

function constantTimeHexEqual(left: string, right: string): boolean {
  if (!HASH_RE.test(left) || !HASH_RE.test(right)) return false;
  return timingSafeEqual(Buffer.from(left.toLowerCase(), "hex"), Buffer.from(right.toLowerCase(), "hex"));
}

/** `audience` for a configured approver address: deterministic and non-reversible. */
export function approverAudience(address: string): string {
  return sha256Hex(`tool-approver:${address.trim().toLowerCase()}`).slice(0, 32);
}

/** SHA-256 of the bearer. This, and only this, is written to `tool_approvals.token_hash`. */
export function hashApprovalToken(raw: string): string {
  return sha256Hex(raw);
}

export interface SignToolApprovalTokenInput {
  requestId: string;
  decision: ToolApprovalTokenDecision;
  toolVersion: number;
  argumentsHash: string;
  expiresAt: Date;
  approverEmail: string;
}

/** Issue one bearer. Returns null when the capability is not configured (fail closed). */
export function signApprovalToken(input: SignToolApprovalTokenInput): string | null {
  const secret = toolApprovalSecret();
  if (!secret) return null;
  if (!REQUEST_ID_RE.test(input.requestId)) return null;
  if (input.decision !== "approved" && input.decision !== "rejected") return null;
  if (!Number.isSafeInteger(input.toolVersion) || input.toolVersion < 1) return null;
  if (!HASH_RE.test(input.argumentsHash)) return null;
  if (!Number.isSafeInteger(input.expiresAt.getTime())) return null;
  if (!input.approverEmail.trim()) return null;

  const claims: ToolApprovalTokenClaims = {
    v: 1,
    requestId: input.requestId.toLowerCase(),
    decision: input.decision,
    toolVersion: input.toolVersion,
    argumentsHash: input.argumentsHash.toLowerCase(),
    expiresAt: input.expiresAt.getTime(),
    audience: approverAudience(input.approverEmail),
  };
  const encoded = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${TOOL_APPROVAL_TOKEN_PREFIX}:${encoded}.${signature(secret, encoded)}`;
}

function parseClaims(value: unknown): ToolApprovalTokenClaims | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.v !== 1) return null;
  if (typeof record.requestId !== "string" || !REQUEST_ID_RE.test(record.requestId)) return null;
  if (record.decision !== "approved" && record.decision !== "rejected") return null;
  if (!Number.isSafeInteger(record.toolVersion) || (record.toolVersion as number) < 1) return null;
  if (typeof record.argumentsHash !== "string" || !HASH_RE.test(record.argumentsHash)) return null;
  if (!Number.isSafeInteger(record.expiresAt)) return null;
  if (typeof record.audience !== "string" || !/^[a-f\d]{32}$/.test(record.audience)) return null;
  return {
    v: 1,
    requestId: record.requestId.toLowerCase(),
    decision: record.decision,
    toolVersion: record.toolVersion as number,
    argumentsHash: record.argumentsHash.toLowerCase(),
    expiresAt: record.expiresAt as number,
    audience: record.audience,
  };
}

/**
 * Verify a bearer's signature, shape and expiry. It does **not** check single use: the row in
 * `tool_approvals.token_hash` is the use record and the orchestrator checks it inside its
 * compare-and-set, so a replay is refused there.
 */
export function verifyApprovalToken(raw: unknown, now: number = Date.now()): VerifyToolApprovalTokenResult {
  const secret = toolApprovalSecret();
  if (!secret) {
    return { ok: false, error: "disabled", detail: "Approval links are disabled: APPROVAL_TOKEN_SECRET is not configured." };
  }
  if (typeof raw !== "string" || raw.length < 40 || raw.length > 2_048) {
    return { ok: false, error: "malformed", detail: "That approval link is not valid." };
  }
  const separator = raw.indexOf(":");
  if (separator !== TOOL_APPROVAL_TOKEN_PREFIX.length) {
    return { ok: false, error: "forged", detail: "That approval link is not valid." };
  }
  if (raw.slice(0, separator) !== TOOL_APPROVAL_TOKEN_PREFIX) {
    return { ok: false, error: "forged", detail: "That approval link is not valid." };
  }
  const dot = raw.lastIndexOf(".");
  const encoded = dot > separator + 1 ? raw.slice(separator + 1, dot) : "";
  const provided = dot > separator + 1 ? raw.slice(dot + 1) : "";
  if (!encoded || !provided) return { ok: false, error: "malformed", detail: "That approval link is not valid." };
  if (!constantTimeHexEqual(signature(secret, encoded), provided)) {
    return { ok: false, error: "forged", detail: "That approval link is not valid." };
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
  } catch {
    return { ok: false, error: "malformed", detail: "That approval link is not valid." };
  }
  const claims = parseClaims(decoded);
  if (!claims) return { ok: false, error: "malformed", detail: "That approval link is not valid." };
  if (claims.expiresAt <= now) return { ok: false, error: "expired", detail: "That approval link has expired." };
  return { ok: true, claims };
}

export { parseApproverEmails, isConfiguredToolApprover, toolApproverEmails } from "../notifications/tool-approver.ts";

/** Public app origin used to build links. Never carries a credential, path or query. */
export function toolApprovalAppUrl(): string {
  const configured = (process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (/^https?:\/\/[^\s/]+$/.test(configured)) return configured;
  return "http://localhost:3000";
}
