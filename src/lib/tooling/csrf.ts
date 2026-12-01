import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";

/**
 * CSRF protection for the tool-approval confirmation form (M2).
 *
 * A page render may not set a cookie (`cookies().set` is only allowed in a Server Action or a
 * Route Handler), so this is a stateless, server-signed token instead of a double-submit cookie:
 *
 *   radof-csrf-v1.<expiresAtMs>.<random>.<hex HMAC-SHA256>
 *
 * The token is minted by the server for one page load, carries its own expiry (10 minutes) and is
 * only verifiable with `APPROVAL_TOKEN_SECRET`, which lives in the server environment. An
 * attacker's cross-site form cannot produce a valid token, because it cannot read the page that
 * contains one and cannot sign another. The staff session cookie is `SameSite=Lax` as a second,
 * independent barrier, and the request's own compare-and-set makes a replayed token harmless.
 *
 * This module is dependency-free (`node:crypto` and the environment only) so its rules can be
 * unit-tested without a database, and it fails closed when the signing secret is absent.
 */
export const TOOL_CSRF_FIELD = "csrf_token";
export const TOOL_CSRF_HEADER = "x-csrf-token";
const PREFIX = "radof-csrf-v1";
export const TOOL_CSRF_TTL_MS = 10 * 60 * 1000;

function secret(): string | null {
  const value = process.env.APPROVAL_TOKEN_SECRET;
  if (typeof value === "string" && value.length >= 32) return value;
  return null;
}

function sign(key: string, body: string): string {
  return createHmac("sha256", key).update(`${PREFIX}.${body}`, "utf8").digest("hex");
}

function constantTimeHexEqual(left: string, right: string): boolean {
  if (!/^[a-f\d]{64}$/.test(left) || !/^[a-f\d]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

/**
 * Mint a token for one page load. Returns an empty string when the signing secret is missing, so
 * the form renders disabled rather than shipping a token that cannot be verified.
 */
export function issueToolCsrfToken(now: number = Date.now()): string {
  const key = secret();
  if (!key) return "";
  const expiresAt = now + TOOL_CSRF_TTL_MS;
  const body = `${expiresAt}.${randomBytes(16).toString("base64url")}`;
  return `${PREFIX}.${body}.${sign(key, body)}`;
}

/** Verify signature, shape and expiry. A missing, forged or stale token fails closed. */
export function verifyToolCsrfToken(submitted: unknown, now: number = Date.now()): boolean {
  const key = secret();
  if (!key) return false;
  if (typeof submitted !== "string" || submitted.length < 60 || submitted.length > 400) return false;
  const parts = submitted.split(".");
  if (parts.length !== 4) return false;
  const [prefix, expiresText, random, signature] = parts;
  if (prefix !== PREFIX) return false;
  if (!/^\d{13}$/.test(expiresText) || !/^[A-Za-z0-9_-]{20,24}$/.test(random)) return false;
  if (!constantTimeHexEqual(sign(key, `${expiresText}.${random}`), signature)) return false;
  const expiresAt = Number(expiresText);
  return Number.isFinite(expiresAt) && expiresAt > now;
}
