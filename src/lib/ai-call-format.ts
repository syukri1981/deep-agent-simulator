/**
 * AI-call telemetry — pure helpers, DTOs and validation.
 *
 * This module is deliberately dependency-free (no database, no `server-only`, no runtime
 * imports) so `node --test` can exercise the redaction, usage-normalisation and validation
 * rules directly. `src/lib/ai-calls.ts` holds the database side and imports from here.
 *
 * The rules implemented here are the security boundary for telemetry:
 *   • a credential header value is never returned, on either side of the wire;
 *   • a token count is either provider-reported or absent — never estimated;
 *   • a body is captured only when the operator opts in, and then only up to a hard cap.
 */

/** Mirror of `Provider` in `./types`. Type-only, so this module stays import-free at runtime. */
type ProviderName = "openai" | "anthropic" | "google" | "opencode" | "opencode_payg";

/* ---------- vocabulary ---------- */

export const AI_CALL_WORKFLOWS = ["chat", "scrum", "meeting", "sdlc_report", "tools", "employee_chat"] as const;
export type AiCallWorkflow = (typeof AI_CALL_WORKFLOWS)[number];

export const AI_CALL_WORKFLOW_LABEL: Record<AiCallWorkflow, string> = {
  chat: "Chat",
  scrum: "Stand-up",
  meeting: "Meeting",
  sdlc_report: "SDLC document",
  tools: "Tool run",
  employee_chat: "Employee chat",
};

export const AI_CALL_STATUSES = ["success", "error", "timeout", "malformed", "empty"] as const;
export type AiCallStatus = (typeof AI_CALL_STATUSES)[number];

export const AI_CALL_STATUS_LABEL: Record<AiCallStatus, string> = {
  success: "Success",
  error: "Error",
  timeout: "Timeout",
  malformed: "Malformed reply",
  empty: "Empty reply",
};

/** Safe failure classes. Raw provider text is logged server-side and never stored. */
export const AI_CALL_ERROR_CATEGORIES = [
  "http_4xx",
  "http_5xx",
  "timeout",
  "network",
  "malformed",
  "empty_reply",
  "no_key",
] as const;
export type AiCallErrorCategory = (typeof AI_CALL_ERROR_CATEGORIES)[number];

export const AI_CALL_ERROR_CATEGORY_LABEL: Record<AiCallErrorCategory, string> = {
  http_4xx: "Provider rejected the request",
  http_5xx: "Provider error",
  timeout: "Timed out",
  network: "Network failure",
  malformed: "Unreadable response",
  empty_reply: "Empty reply",
  no_key: "No API key",
};

/**
 * Where the counts came from. `provider` is authoritative; `missing` means the provider
 * reported nothing usable. There is no `estimated` on purpose — an estimate never reaches a
 * token column, so a number in one is always a measurement.
 */
export const AI_CALL_USAGE_SOURCES = ["provider", "missing"] as const;
export type AiCallUsageSource = (typeof AI_CALL_USAGE_SOURCES)[number];

/** Archived-state filter, mirroring `AuditState`. */
export const AI_CALL_STATES = ["active", "archived", "all"] as const;
export type AiCallState = (typeof AI_CALL_STATES)[number];

export const AI_CALL_PAGE_SIZE = 25;
export const AI_CALL_PAGE_SIZE_MAX = 100;

/** Body-capture ceilings, enforced server-side. */
export const AI_CALL_MAX_BODY_CHARS = 20_000;
export const AI_CALL_DEFAULT_BODY_CHARS = 8_000;
export const AI_CALL_MAX_RETENTION_DAYS = 3_650;
export const AI_CALL_DEFAULT_RETENTION_DAYS = 365;
/** A telemetry insert that has not settled by now is abandoned so the reply is not delayed. */
export const AI_CALL_WRITE_BUDGET_MS = 2_000;
/** Stored header values are capped; a provider cannot bloat a row through a header. */
export const AI_CALL_HEADER_VALUE_MAX = 300;

/* ---------- DTOs ---------- */

/** Prompt-layer character counts. Estimates for diagnostics; never token counts. */
export interface AiCallPromptComponents {
  systemChars?: number;
  contextChars?: number;
  skillsChars?: number;
  historyChars?: number;
  userTurnChars?: number;
  totalChars?: number;
}

/** What the console lists: enough to triage, never a body or a header. */
export interface AiCallSummaryDTO {
  id: number;
  callId: string;
  /** ISO-8601 UTC. */
  createdAt: string;
  provider: ProviderName;
  modelId: string;
  workflow: AiCallWorkflow;
  actorId: number | null;
  actorName: string;
  status: AiCallStatus;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  usageSource: AiCallUsageSource;
  requestBytes: number;
  responseBytes: number;
  archived: boolean;
}

/** One call in full: redacted headers, opt-in bodies, prompt sizes and the raw usage object. */
export interface AiCallDetailDTO extends AiCallSummaryDTO {
  errorCategory: AiCallErrorCategory | null;
  providerRequestId: string | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  requestHash: string;
  requestHeaders: Record<string, string> | null;
  responseHeaders: Record<string, string> | null;
  requestBody: string | null;
  responseBody: string | null;
  bodyCaptured: boolean;
  bodyTruncated: boolean;
  promptComponents: AiCallPromptComponents | null;
  usageRaw: Record<string, unknown> | null;
  archivedAt: string | null;
}

/** One `GROUP BY provider, model, workflow` row for the token/latency visualiser. */
export interface AiCallAggregateDTO {
  provider: ProviderName;
  modelId: string;
  workflow: AiCallWorkflow;
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** Calls in this group that reported usage; the token sums cover only these. */
  reported: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
}

export interface AiCallFilters {
  /** Inclusive YYYY-MM-DD day bounds; empty means unbounded. */
  from: string;
  to: string;
  provider: ProviderName | "all";
  /** Free-text model match; empty means any. */
  modelId: string;
  workflow: AiCallWorkflow | "all";
  actorId: number | null;
  status: AiCallStatus | "all";
  archived: AiCallState;
  page: number;
  pageSize: number;
}

export interface AiCallPageDTO {
  rows: AiCallSummaryDTO[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

/** Stored in `assistant_settings.ai_call_observability`. */
export interface AiCallObservabilitySettingsDTO {
  /** Off by default: a body carries prompts, rank-scoped context and organization records. */
  captureBodies: boolean;
  maxBodyChars: number;
  retentionDays: number;
}

export const AI_CALL_SETTINGS_DEFAULT: AiCallObservabilitySettingsDTO = {
  captureBodies: false,
  maxBodyChars: AI_CALL_DEFAULT_BODY_CHARS,
  retentionDays: AI_CALL_DEFAULT_RETENTION_DAYS,
};

/* ---------- narrowing ---------- */

export function isAiCallWorkflow(value: unknown): value is AiCallWorkflow {
  return typeof value === "string" && (AI_CALL_WORKFLOWS as readonly string[]).includes(value);
}

export function isAiCallStatus(value: unknown): value is AiCallStatus {
  return typeof value === "string" && (AI_CALL_STATUSES as readonly string[]).includes(value);
}

export function isAiCallErrorCategory(value: unknown): value is AiCallErrorCategory {
  return typeof value === "string" && (AI_CALL_ERROR_CATEGORIES as readonly string[]).includes(value);
}

export function isAiCallUsageSource(value: unknown): value is AiCallUsageSource {
  return value === "provider" || value === "missing";
}

export function isAiCallState(value: unknown): value is AiCallState {
  return typeof value === "string" && (AI_CALL_STATES as readonly string[]).includes(value);
}

const PROVIDER_NAMES: readonly ProviderName[] = ["openai", "anthropic", "google", "opencode", "opencode_payg"];
const asProvider = (value: string): ProviderName => (PROVIDER_NAMES as readonly string[]).includes(value) ? (value as ProviderName) : "openai";

/* ---------- usage normalisation ---------- */

export interface AiCallUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  totalTokens: number | null;
  usageSource: AiCallUsageSource;
  /** The provider's own object, kept verbatim so a field native to one provider is not lost. */
  usageRaw: Record<string, unknown> | null;
  providerRequestId: string | null;
}

const EMPTY_USAGE: AiCallUsage = {
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheCreationTokens: null,
  totalTokens: null,
  usageSource: "missing",
  usageRaw: null,
  providerRequestId: null,
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** A provider count, or null. Fractions and negatives are not counts, so they are dropped. */
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Normalises the token usage each provider reports, without discarding the provider's own
 * fields. Counts are only ever the provider's; when it reports nothing usable the result says
 * `missing` rather than inventing an estimate.
 *
 *   openai / opencode : usage.prompt_tokens · completion_tokens · total_tokens
 *   anthropic         : usage.input_tokens · output_tokens · cache_read_input_tokens ·
 *                       cache_creation_input_tokens
 *   google            : usageMetadata.promptTokenCount · candidatesTokenCount ·
 *                       cachedContentTokenCount · totalTokenCount
 */
export function extractUsage(provider: ProviderName | string, body: unknown): AiCallUsage {
  const json = isObject(body) ? body : {};
  const id = typeof json.id === "string" && json.id.trim() ? json.id.trim() : null;
  const providerRequestId =
    id ?? (typeof json.responseId === "string" && json.responseId.trim() ? json.responseId.trim() : null);

  let raw: Record<string, unknown> | null = null;
  let input: number | null = null;
  let output: number | null = null;
  let cacheRead: number | null = null;
  let cacheCreation: number | null = null;
  let total: number | null = null;

  if (provider === "anthropic") {
    raw = isObject(json.usage) ? json.usage : null;
    if (raw) {
      input = count(raw.input_tokens);
      output = count(raw.output_tokens);
      cacheRead = count(raw.cache_read_input_tokens);
      cacheCreation = count(raw.cache_creation_input_tokens);
      // Anthropic has no total field; a total is only stated when both halves are known.
      total = input !== null && output !== null ? input + output : null;
    }
  } else if (provider === "google") {
    raw = isObject(json.usageMetadata) ? json.usageMetadata : null;
    if (raw) {
      input = count(raw.promptTokenCount);
      output = count(raw.candidatesTokenCount);
      cacheRead = count(raw.cachedContentTokenCount);
      total = count(raw.totalTokenCount);
    }
  } else {
    raw = isObject(json.usage) ? json.usage : null;
    if (raw) {
      input = count(raw.prompt_tokens);
      output = count(raw.completion_tokens);
      total = count(raw.total_tokens);
    }
  }

  if (input === null && output === null && cacheRead === null && cacheCreation === null && total === null) {
    return { ...EMPTY_USAGE, providerRequestId };
  }
  if (total === null && input !== null && output !== null) total = input + output;

  return {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheCreationTokens: cacheCreation,
    totalTokens: total,
    usageSource: "provider",
    usageRaw: raw,
    providerRequestId,
  };
}

/* ---------- redaction ---------- */

/** Names whose values are secrets or session material, on either side of the wire. */
const CREDENTIAL_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "x-goog-api-key",
  "api-key",
  "cookie",
  "set-cookie",
]);

/** Request headers whose value carries no secret and helps diagnose a call. */
const REQUEST_ALLOWED = new Set(["content-type", "user-agent", "anthropic-version", "x-opencode-session", "accept"]);

/** Response headers worth keeping; rate-limit headers are matched by prefix below. */
const RESPONSE_ALLOWED = new Set(["content-type", "x-request-id", "request-id", "date", "server"]);

export const AI_CALL_REDACTED = "[redacted]";

/**
 * Reduces a header map to what is safe to persist and display.
 *
 * Credential names are always redacted even if they somehow reach the allowlist. Custom
 * request headers are redacted by default: a stored header can carry a token, and the
 * allowlist is the only way a value survives. A blank value stays blank rather than claiming
 * to have redacted something.
 */
export function redactHeaders(
  headers: Record<string, string> | null | undefined,
  side: "request" | "response",
): Record<string, string> | null {
  if (!headers) return null;
  const out: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    const value = typeof rawValue === "string" ? rawValue : String(rawValue ?? "");
    const allowed =
      side === "request"
        ? REQUEST_ALLOWED.has(name)
        : RESPONSE_ALLOWED.has(name) || name.startsWith("x-ratelimit-");
    out[name] =
      CREDENTIAL_HEADERS.has(name) || !allowed
        ? AI_CALL_REDACTED
        : value.slice(0, AI_CALL_HEADER_VALUE_MAX);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/* ---------- failure classification ---------- */

/**
 * Maps any thrown value (plus an HTTP status when one is known) onto a safe category.
 *
 * Classification never inspects the provider's message text for its *content* — only for
 * stable markers (abort, fetch failure, JSON parse) — so no provider prose can leak into a
 * stored row. An unrecognised failure is reported as `network`: the call never produced a
 * usable provider response, which is what that category means here.
 */
export function safeErrorCategory(err: unknown, status?: number | null): AiCallErrorCategory {
  if (typeof status === "number" && Number.isFinite(status)) {
    if (status >= 400 && status < 500) return "http_4xx";
    if (status >= 500 && status < 600) return "http_5xx";
  }
  const name = isObject(err) && typeof err.name === "string" ? err.name : "";
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const code = isObject(err) && typeof err.code === "string" ? err.code : "";

  if (name === "TimeoutError" || name === "AbortError" || /\btimed?\s?out\b/i.test(message)) return "timeout";
  if (/no api key/i.test(message)) return "no_key";
  if (/empty reply/i.test(message)) return "empty_reply";
  if (name === "SyntaxError" || /unexpected (token|end of json)|malformed|invalid json/i.test(message)) return "malformed";
  if (/^(ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR)/.test(code) || /fetch failed|network|socket/i.test(message)) {
    return "network";
  }
  return "network";
}

/* ---------- bodies ---------- */

/**
 * SHA-256, implemented here in plain JavaScript.
 *
 * A hash identifies a request without storing it, so it is needed even when body capture is
 * off — but it must not drag `node:crypto` into a module the tests and the DTO layer both
 * import. This is the standard FIPS 180-4 construction, verified against the published
 * `"abc"` vector in `tests/ai-calls.test.mjs`.
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (value: number, bits: number): number => (value >>> bits) | (value << (32 - bits));

function sha256Bytes(input: Uint8Array): Uint8Array {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLength = input.length * 8;
  // Message + 0x80 + zero padding + 64-bit big-endian length, rounded to 64-byte blocks.
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const message = new Uint8Array(paddedLength);
  message.set(input);
  message[input.length] = 0x80;
  const view = new DataView(message.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x1_0000_0000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const digest = new Uint8Array(32);
  const outView = new DataView(digest.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i], false);
  return digest;
}

/** SHA-256 hex of the serialised request body, so identical prompts can be compared. */
export function hashBody(body: string): string {
  const bytes = new TextEncoder().encode(body);
  return Array.from(sha256Bytes(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function byteSize(text: string | null | undefined): number {
  return text ? Buffer.byteLength(text, "utf8") : 0;
}

/**
 * Applies the operator's cap. `truncated` is true whenever anything was dropped, including the
 * `maxChars = 0` case, so a reader can never mistake a cut body for a complete one.
 */
export function truncateBody(
  body: string | null | undefined,
  maxChars: number,
): { text: string | null; truncated: boolean } {
  if (body === null || body === undefined) return { text: null, truncated: false };
  const cap = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 0;
  if (cap === 0) return { text: "", truncated: body.length > 0 };
  if (body.length <= cap) return { text: body, truncated: false };
  return { text: body.slice(0, cap), truncated: true };
}

/* ---------- settings ---------- */

/**
 * Returns a readable problem, or null when the input is fine. Bounds are enforced here and
 * again by the server action, never only in the UI.
 */
export function validateAiCallSettings(input: unknown): string | null {
  if (!isObject(input)) return "The observability settings are missing.";
  if (typeof input.captureBodies !== "boolean") return "Choose whether call bodies may be stored.";
  const maxBodyChars = input.maxBodyChars;
  if (typeof maxBodyChars !== "number" || !Number.isInteger(maxBodyChars) || maxBodyChars < 0 || maxBodyChars > AI_CALL_MAX_BODY_CHARS) {
    return `Keep each stored body to between 0 and ${AI_CALL_MAX_BODY_CHARS.toLocaleString("en-US")} characters.`;
  }
  const retentionDays = input.retentionDays;
  if (typeof retentionDays !== "number" || !Number.isInteger(retentionDays) || retentionDays < 0 || retentionDays > AI_CALL_MAX_RETENTION_DAYS) {
    return `Keep call records for between 0 and ${AI_CALL_MAX_RETENTION_DAYS.toLocaleString("en-US")} days.`;
  }
  return null;
}

/** Reads the stored JSON row, falling back to the safe defaults for anything malformed. */
export function parseAiCallSettings(raw: string | null | undefined): AiCallObservabilitySettingsDTO {
  if (!raw) return { ...AI_CALL_SETTINGS_DEFAULT };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      // Anything but an explicit `true` leaves capture off — a corrupt row must never start
      // persisting prompt content.
      captureBodies: parsed.captureBodies === true,
      maxBodyChars:
        typeof parsed.maxBodyChars === "number" &&
        Number.isInteger(parsed.maxBodyChars) &&
        parsed.maxBodyChars >= 0 &&
        parsed.maxBodyChars <= AI_CALL_MAX_BODY_CHARS
          ? parsed.maxBodyChars
          : AI_CALL_DEFAULT_BODY_CHARS,
      retentionDays:
        typeof parsed.retentionDays === "number" &&
        Number.isInteger(parsed.retentionDays) &&
        parsed.retentionDays >= 0 &&
        parsed.retentionDays <= AI_CALL_MAX_RETENTION_DAYS
          ? parsed.retentionDays
          : AI_CALL_DEFAULT_RETENTION_DAYS,
    };
  } catch {
    return { ...AI_CALL_SETTINGS_DEFAULT };
  }
}

/* ---------- filters ---------- */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

const asInt = (raw: string): number | null => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Turns raw query parameters into a validated filter. Unknown or malformed values fall back to
 * "any" instead of throwing, so a hand-edited URL only ever narrows what it names.
 */
export function parseAiCallFilters(params: Record<string, string | string[] | undefined>): AiCallFilters {
  const provider = first(params.provider);
  const workflow = first(params.workflow);
  const status = first(params.status);
  const archived = first(params.archived);
  const from = first(params.from);
  const to = first(params.to);
  const page = asInt(first(params.page)) ?? 1;
  const pageSize = Math.min(AI_CALL_PAGE_SIZE_MAX, asInt(first(params.pageSize)) ?? AI_CALL_PAGE_SIZE);
  return {
    from: DAY_RE.test(from) ? from : "",
    to: DAY_RE.test(to) ? to : "",
    provider: (PROVIDER_NAMES as readonly string[]).includes(provider) ? (provider as ProviderName) : "all",
    modelId: first(params.model).trim().slice(0, 120),
    workflow: isAiCallWorkflow(workflow) ? workflow : "all",
    actorId: asInt(first(params.actor)),
    status: isAiCallStatus(status) ? status : "all",
    archived: isAiCallState(archived) ? archived : "active",
    page,
    pageSize,
  };
}

/* ---------- row mapping ---------- */

/** The columns a summary needs. Structural, so this module never imports the schema. */
export interface AiCallSummaryRow {
  id: number;
  callId: string;
  createdAt: Date;
  provider: string;
  modelId: string;
  workflow: string;
  actorId: number | null;
  actorName: string;
  status: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  usageSource: string;
  requestBytes: number;
  responseBytes: number;
  archivedAt: Date | null;
}

export interface AiCallDetailRow extends AiCallSummaryRow {
  errorCategory: string | null;
  providerRequestId: string | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  requestHash: string;
  requestHeadersJson: Record<string, string> | null;
  responseHeadersJson: Record<string, string> | null;
  requestBody: string | null;
  responseBody: string | null;
  bodyCaptured: boolean;
  bodyTruncated: boolean;
  promptComponentsJson: AiCallPromptComponents | null;
  usageRawJson: Record<string, unknown> | null;
}

/**
 * The list projection. Bodies and headers are dropped here, not in the component, so a page
 * that forgets to filter still cannot ship prompt content to the browser.
 */
export function toSummaryDTO(row: AiCallSummaryRow): AiCallSummaryDTO {
  return {
    id: row.id,
    callId: row.callId,
    createdAt: row.createdAt.toISOString(),
    provider: asProvider(row.provider),
    modelId: row.modelId,
    workflow: isAiCallWorkflow(row.workflow) ? row.workflow : "chat",
    actorId: row.actorId,
    actorName: row.actorName,
    status: isAiCallStatus(row.status) ? row.status : "error",
    latencyMs: row.latencyMs,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    totalTokens: row.totalTokens,
    usageSource: isAiCallUsageSource(row.usageSource) ? row.usageSource : "missing",
    requestBytes: row.requestBytes,
    responseBytes: row.responseBytes,
    archived: row.archivedAt !== null,
  };
}

/** The detail projection: everything above plus the optional, already-redacted extras. */
export function toDetailDTO(row: AiCallDetailRow): AiCallDetailDTO {
  return {
    ...toSummaryDTO(row),
    errorCategory: isAiCallErrorCategory(row.errorCategory) ? row.errorCategory : null,
    providerRequestId: row.providerRequestId,
    cacheReadTokens: row.cacheReadTokens,
    cacheCreationTokens: row.cacheCreationTokens,
    requestHash: row.requestHash,
    requestHeaders: row.requestHeadersJson ?? null,
    responseHeaders: row.responseHeadersJson ?? null,
    requestBody: row.requestBody ?? null,
    responseBody: row.responseBody ?? null,
    bodyCaptured: row.bodyCaptured,
    bodyTruncated: row.bodyTruncated,
    promptComponents: row.promptComponentsJson ?? null,
    usageRaw: row.usageRawJson ?? null,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

/* ---------- retention ---------- */

/** Null when the window keeps everything. Mirrors `retentionCutoff` for the audit trail. */
export function aiCallArchiveCutoff(days: number, now = new Date()): Date | null {
  if (!Number.isFinite(days) || days <= 0) return null;
  return new Date(now.getTime() - days * 86_400_000);
}

/* ---------- write isolation ---------- */

/**
 * Runs a telemetry write so that it can never fail the operation it observes (ADR-04).
 *
 * The write is abandoned after `timeoutMs` and every failure is swallowed to a boolean — the
 * caller keeps the provider's answer and its own control flow. Only the error *name* is
 * logged: a message could quote a response body.
 */
export async function guardWrite(
  write: () => Promise<unknown>,
  options: { timeoutMs?: number; label?: string; onProblem?: (message: string) => void } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? AI_CALL_WRITE_BUDGET_MS;
  const label = options.label ?? "ai-calls";
  const onProblem = options.onProblem ?? ((message: string) => console.error(message));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const settled = write().then(
      () => "done" as const,
      (err: unknown) => {
        onProblem(`[${label}] telemetry write failed (${err instanceof Error ? err.name : typeof err})`);
        return "failed" as const;
      },
    );
    const expired = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    const outcome = await Promise.race([settled, expired]);
    if (outcome === "timeout") {
      onProblem(`[${label}] telemetry write abandoned after ${timeoutMs} ms`);
      return false;
    }
    return outcome === "done";
  } catch (err) {
    onProblem(`[${label}] telemetry write failed (${err instanceof Error ? err.name : typeof err})`);
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
