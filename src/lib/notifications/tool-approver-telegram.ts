/**
 * Telegram approver identity and harness callback references (M3).
 *
 * Dependency-free on purpose — environment variables and `node:crypto` only — so the identity and
 * callback rules can be unit-tested without a database, a bot token or a network call. The server
 * ingress and the outbound delivery module both read the same configuration.
 *
 * Identity is a *numeric* Telegram user id, never a username, a display name or a chat title.
 * `TOOL_APPROVER_TELEGRAM_IDS` is a comma/semicolon/space separated allowlist; one malformed
 * entry invalidates the whole mapping rather than silently narrowing it.
 */
import { randomBytes } from "node:crypto";
import { sha256Hex } from "../tooling/contracts.ts";

/** Callback data prefix that marks a harness button, distinct from the legacy `approve:<token>`. */
export const TELEGRAM_CALLBACK_PREFIX = "th1";

/** Telegram callback_data is limited to 64 bytes; a 16-byte hex reference keeps the button small. */
const CALLBACK_REF_RE = /^[a-f\d]{32}$/;
const CALLBACK_DATA_RE = /^(approve|reject):th1:([a-f\d]{32})$/;
const TELEGRAM_ID_RE = /^[1-9]\d{0,19}$/;
const MAX_TELEGRAM_ID = 9_007_199_254_740_991;

/**
 * Parse the configured Telegram approver ids. An empty list means "no Telegram approver"; a list
 * with any non-numeric token is invalid as a whole, so a typo cannot silently drop one approver
 * and leave the rest authorised.
 */
export function parseApproverTelegramIds(raw: string | undefined): string[] {
  const tokens = (raw ?? "")
    .split(/[,;\s]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (!tokens.length) return [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (!TELEGRAM_ID_RE.test(token)) return [];
    const numeric = Number(token);
    if (!Number.isSafeInteger(numeric) || numeric <= 0 || numeric > MAX_TELEGRAM_ID) return [];
    seen.add(token);
  }
  return [...seen];
}

/** The configured numeric Telegram approver ids, read fresh from the environment. */
export function toolApproverTelegramIds(): string[] {
  return parseApproverTelegramIds(process.env.TOOL_APPROVER_TELEGRAM_IDS);
}

/** True only when the supplied numeric id is explicitly configured. */
export function isConfiguredTelegramApprover(id: unknown): boolean {
  const value = typeof id === "number" ? (Number.isSafeInteger(id) && id > 0 ? String(id) : "") : id;
  if (typeof value !== "string" || !TELEGRAM_ID_RE.test(value)) return false;
  return toolApproverTelegramIds().includes(value);
}

/** A fresh 128-bit opaque callback reference. Only its hash is ever stored. */
export function generateTelegramCallbackRef(): string {
  return randomBytes(16).toString("hex");
}

/** SHA-256 of the callback reference, domain-separated from approval bearer hashes. */
export function telegramCallbackRefHash(ref: string): string {
  return sha256Hex(`tool-telegram-callback:${ref}`);
}

/** Build the callback_data for one decision button. */
export function buildTelegramHarnessCallbackData(
  decision: "approved" | "rejected",
  ref: string,
): string {
  const verb = decision === "approved" ? "approve" : "reject";
  return `${verb}:${TELEGRAM_CALLBACK_PREFIX}:${ref}`;
}

/**
 * Parse a harness callback. Anything that is not exactly one of the two buttons this module
 * builds returns null, including the legacy `approve:<signed token>` shape.
 */
export function parseTelegramHarnessCallbackData(data: unknown): { decision: "approved" | "rejected"; ref: string } | null {
  if (typeof data !== "string" || data.length > 64) return null;
  const match = CALLBACK_DATA_RE.exec(data);
  if (!match) return null;
  if (!CALLBACK_REF_RE.test(match[2])) return null;
  return { decision: match[1] === "approve" ? "approved" : "rejected", ref: match[2] };
}
