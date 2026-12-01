import { randomBytes } from "node:crypto";
import { DEFAULT_USER_AGENT, KEY_SLOTS, PRIMARY_SLOTS, isValidKeySlot, keySlotNameAt } from "./provider-slots";
import type { Provider } from "./types";
import {
  HEADER_VALUE_MODES,
  type HeaderValueMode,
  type ModelHeader,
} from "./types";

// Re-exported so callers only need one module for request shaping.
export { DEFAULT_USER_AGENT, KEY_SLOTS, PRIMARY_SLOTS, isValidKeySlot };

/**
 * Server-only request shaping for provider calls: which API key slot a model uses,
 * which custom headers it sends, and the User-Agent.
 *
 * Keys are never stored in the database. A model only names an environment *slot*
 * (`OPENCODE_API_KEY`, `OPENCODE_API_KEY_2`, …) and this module resolves it server-side.
 */

/** Header names we must never let a stored header override — auth and body framing stay ours. */
const RESERVED_HEADERS = new Set([
  "authorization",
  "content-type",
  "content-length",
  "host",
  "connection",
  "transfer-encoding",
  "cookie",
  "x-api-key",
  "x-goog-api-key",
  "anthropic-version",
]);

export const HEADER_NAME_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const USER_AGENT_MAX = 180;
export const HEADER_VALUE_MAX = 120;
export const HEADER_PREFIX_MAX = 40;
export const MAX_HEADERS_PER_MODEL = 8;

const isMode = (value: unknown): value is HeaderValueMode =>
  typeof value === "string" && (HEADER_VALUE_MODES as readonly string[]).includes(value);

/**
 * Cleans a stored header list. Anything malformed is dropped rather than throwing, so a
 * hand-edited setting can never break a provider call.
 */
export function normalizeHeaders(input: unknown): ModelHeader[] {
  if (!Array.isArray(input)) return [];
  const out: ModelHeader[] = [];
  const seen = new Set<string>();
  for (const entry of input.slice(0, MAX_HEADERS_PER_MODEL)) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim().toLowerCase() : "";
    if (!HEADER_NAME_RE.test(name) || RESERVED_HEADERS.has(name) || seen.has(name)) continue;
    const mode: HeaderValueMode = isMode(record.mode) ? record.mode : "static";
    const prefix = typeof record.prefix === "string" ? record.prefix.trim().slice(0, HEADER_PREFIX_MAX) : "";
    const value = typeof record.value === "string" ? record.value.trim().slice(0, HEADER_VALUE_MAX) : "";
    seen.add(name);
    out.push({ name, mode, prefix, value });
  }
  return out;
}

export function validateHeaders(input: unknown): string | null {
  if (input === undefined) return null;
  if (!Array.isArray(input)) return "Custom headers must be a list.";
  if (input.length > MAX_HEADERS_PER_MODEL) return `Send at most ${MAX_HEADERS_PER_MODEL} custom headers per model.`;
  const seen = new Set<string>();
  for (const entry of input) {
    if (!entry || typeof entry !== "object") return "One of the custom headers is invalid.";
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim().toLowerCase() : "";
    if (!HEADER_NAME_RE.test(name)) return `"${name || "?"}" is not a valid header name. Use lowercase letters, digits and dashes.`;
    if (RESERVED_HEADERS.has(name)) {
      if (name === "x-api-key" || name === "x-goog-api-key" || name === "authorization") {
        return `${name} is set from the API key slot and cannot be overridden.`;
      }
      return `${name} is managed by RADOF-Ai and cannot be overridden.`;
    }
    if (seen.has(name)) return `${name} is listed twice.`;
    seen.add(name);
    if (!isMode(record.mode)) return `Choose how ${name} is filled in.`;
    if (record.mode === "static") {
      const value = typeof record.value === "string" ? record.value.trim() : "";
      if (!value) return `Give ${name} a value.`;
      if (value.length > HEADER_VALUE_MAX) return `${name} is too long.`;
    } else {
      const prefix = typeof record.prefix === "string" ? record.prefix.trim() : "";
      if (prefix.length > HEADER_PREFIX_MAX) return `The prefix for ${name} is too long.`;
    }
  }
  return null;
}

/** Normalizes a User-Agent string; blank means "use the default". */
export function normalizeUserAgent(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.replace(/[\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, USER_AGENT_MAX);
}

export function validateUserAgent(input: unknown): string | null {
  if (input === undefined || input === "") return null;
  if (typeof input !== "string") return "The User-Agent must be text.";
  if (/[\r\n]/.test(input)) return "The User-Agent cannot contain line breaks.";
  const cleaned = normalizeUserAgent(input);
  if (cleaned.length < 2) return "Use at least 2 characters for the User-Agent.";
  if (!/^[A-Za-z0-9._/ +()\-;:,]+$/.test(cleaned)) return "The User-Agent may only use letters, digits and . _ / + ( ) - ; : ,";
  return null;
}

function slotValue(slot: string | null | undefined): string | null {
  if (!slot) return null;
  const value = process.env[slot];
  return value && value.trim() ? value.trim() : null;
}

/**
 * Which key slot a model will actually use: its own slot when that slot has a value,
 * otherwise the provider's primary slot so a model keeps working if the extra key is not set.
 */
type ModelKeySelection = {
  provider: Provider;
  /** Persisted slot name or safe numeric DTO selector; names are server-only. */
  keySlot?: string | null;
  keySlotIndex?: number | null;
};

export function resolveKeySlot(model: ModelKeySelection): string | null {
  const namedSlot = model.keySlot && isValidKeySlot(model.provider, model.keySlot)
    ? model.keySlot
    : model.keySlotIndex === undefined || model.keySlotIndex === null
      ? null
      : keySlotNameAt(model.provider, model.keySlotIndex);
  if (namedSlot && slotValue(namedSlot)) return namedSlot;
  return PRIMARY_SLOTS[model.provider].find((name) => slotValue(name)) ?? null;
}

/** The secret for a model, resolved server-side. Returns null when no slot is filled. */
export function resolveKey(model: ModelKeySelection): string | null {
  const slot = resolveKeySlot(model);
  return slot ? slotValue(slot) : null;
}

/** Whether *any* key slot of a provider is filled — the coarse "provider connected" signal. */
export function providerHasKey(provider: Provider): boolean {
  return KEY_SLOTS[provider].some((name) => slotValue(name)) || PRIMARY_SLOTS[provider].some((name) => slotValue(name));
}

/** Numeric booleans only: environment-slot names never cross into a client DTO. */
export function keySlotStatus(provider: Provider): boolean[] {
  return KEY_SLOTS[provider].map((name) => Boolean(slotValue(name)));
}

/** Which numeric slots are configured, for every provider. Used by the authenticated console. */
export function getKeySlots(): Record<Provider, boolean[]> {
  return {
    openai: keySlotStatus("openai"),
    anthropic: keySlotStatus("anthropic"),
    google: keySlotStatus("google"),
    opencode: keySlotStatus("opencode"),
    opencode_payg: keySlotStatus("opencode_payg"),
  };
}

/**
 * Renders a header value.
 * - `static`: the stored literal.
 * - `prefix-random`: the prefix plus a fresh token, different on every interaction.
 * - `prefix-session`: the prefix plus the interaction's session id, falling back to a fresh token.
 */
function renderHeader(header: ModelHeader, sessionId: string): string | null {
  if (header.mode === "static") return header.value || null;
  const token = randomBytes(12).toString("hex");
  const suffix = header.mode === "prefix-session" && sessionId.trim() ? sessionId.trim() : token;
  const value = `${header.prefix}${suffix}`;
  return value.slice(0, 512);
}

export interface RequestShaping {
  key: string;
  headers: Record<string, string>;
  userAgent: string;
  /** Slots actually in play, for diagnostics that never include the value. */
  keySlot: string | null;
}

/**
 * Builds the key, custom headers and User-Agent for one provider call.
 * Precedence for User-Agent: per-model override, then the workspace default, then `DEFAULT_USER_AGENT`.
 * Custom headers are merged lowercased and win over integration defaults such as
 * `x-opencode-session`; credentials are never overridable.
 */
export function buildRequestShaping(input: {
  model: ModelKeySelection & { headers?: ModelHeader[]; userAgent?: string };
  sessionId: string;
  defaultUserAgent?: string;
  providerHeaders?: Record<string, string>;
}): RequestShaping {
  const key = resolveKey(input.model) ?? "";
  const headers: Record<string, string> = {};
  for (const header of normalizeHeaders(input.model.headers)) {
    const value = renderHeader(header, input.sessionId);
    if (value) headers[header.name] = value;
  }
  // Integration defaults (for example OpenCode's session header) fill in only when the model
  // did not configure that header itself — a custom header always wins over the default.
  // Credentials are applied by `callProvider` after this point and always win.
  for (const [name, value] of Object.entries(input.providerHeaders ?? {})) {
    const key = name.toLowerCase();
    if (!(key in headers)) headers[key] = value;
  }
  const userAgent =
    (input.model.userAgent && normalizeUserAgent(input.model.userAgent)) ||
    (input.defaultUserAgent && normalizeUserAgent(input.defaultUserAgent)) ||
    DEFAULT_USER_AGENT;
  headers["user-agent"] = userAgent;
  return { key, headers, userAgent, keySlot: resolveKeySlot(input.model) };
}
