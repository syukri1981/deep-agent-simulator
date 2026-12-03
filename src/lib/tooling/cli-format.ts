/**
 * Pure helpers for the read-only operator CLI (PR D).
 *
 * No imports at all: no database, no filesystem, no `@/` alias, no `server-only`. That keeps the
 * argument parser, the redaction rules, the DTO allowlists and the output envelope testable in
 * isolation, and it makes it visible in review that this module cannot reach a tool, a request
 * writer or a network client.
 *
 * The CLI is an inspection adapter. Every DTO below is built by naming its fields explicitly —
 * never by spreading a row — so a new column cannot leak by accident.
 */

export const CLI_SCHEMA_VERSION = 1;

/** Exit codes are part of the contract; `health` always exits `ok`. */
export const CLI_EXIT = { ok: 0, internal: 1, usage: 2, notConfigured: 3, notFound: 4 } as const;
export type CliExitCode = (typeof CLI_EXIT)[keyof typeof CLI_EXIT];

export const DEFAULT_REQUEST_LIMIT = 20;
export const MIN_REQUEST_LIMIT = 1;
export const MAX_REQUEST_LIMIT = 50;
export const MAX_SUMMARY_CHARS = 160;
export const MAX_IDENTITY_CHARS = 200;

/** A masked value reveals nothing: not the value, not its length, not its type. */
export const CLI_MASK = "[masked]";

export const CLI_USAGE =
  "Usage: kirin-tool <health | tools list | requests list | request show <id> | audit show <id>> [--json] [--limit N]";
export const CLI_DISABLED_MESSAGE = "Tool harness disabled.";
export const CLI_INTERNAL_MESSAGE = "The command failed. Nothing was changed.";
export const CLI_NOT_FOUND_MESSAGE = "No tool request with that id.";
export const CLI_IDENTITY_MESSAGE = "This CLI never accepts a caller identity.";
export const CLI_READ_ONLY_MESSAGE = "This CLI is read-only; that command is not available.";
export const CLI_UNKNOWN_OPTION_MESSAGE = "Unknown option.";
export const CLI_BAD_LIMIT_MESSAGE = "--limit must be a whole number.";
export const CLI_BAD_REQUEST_ID_MESSAGE = "That is not a request id.";

export type CliCommand = "health" | "tools list" | "requests list" | "request show" | "audit show";

export interface CliInvocation {
  command: CliCommand;
  json: boolean;
  /** Already clamped to 1…50; only meaningful for `requests list`. */
  limit: number;
  requestId: string | null;
}

export type CliErrorCode = "usage" | "disabled" | "not_found" | "internal";

/** Commands a read-only inspector must refuse by name, not by accident. */
const REJECTED_COMMANDS = new Set([
  "mcp",
  "serve",
  "listen",
  "approve",
  "reject",
  "decide",
  "run",
  "exec",
  "execute",
  "submit",
  "apply",
  "write",
  "cancel",
]);

/** Options that would let a caller claim an identity. The CLI has no identity to claim. */
const IDENTITY_OPTIONS = ["--actor-id", "--principal", "--as", "--email", "--telegram-id"];

const REQUEST_ID_SHAPE = /^[A-Za-z0-9._:-]{4,128}$/;

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

function usage(message: string): CliUsageError {
  return new CliUsageError(message);
}

function requireRequestId(value: string | undefined): string {
  if (!value || !REQUEST_ID_SHAPE.test(value)) throw usage(CLI_BAD_REQUEST_ID_MESSAGE);
  return value;
}

function requireNoExtra(extra: readonly string[]): void {
  if (extra.length > 0) throw usage(CLI_USAGE);
}

/**
 * Parse `process.argv.slice(2)`. Throws `CliUsageError` for anything this CLI does not do:
 * unknown commands and options, identity options, and every mutating verb.
 */
export function parseCliArgs(argv: readonly string[]): CliInvocation {
  const positional: string[] = [];
  let json = false;
  let limit: number | null = null;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--limit" || arg.startsWith("--limit=")) {
      const raw = arg === "--limit" ? argv[index + 1] : arg.slice("--limit=".length);
      if (arg === "--limit") index += 1;
      if (raw === undefined || raw === "") throw usage(CLI_BAD_LIMIT_MESSAGE);
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed)) throw usage(CLI_BAD_LIMIT_MESSAGE);
      limit = parsed;
      continue;
    }
    if (IDENTITY_OPTIONS.some((option) => arg === option || arg.startsWith(`${option}=`))) {
      throw usage(CLI_IDENTITY_MESSAGE);
    }
    if (arg.startsWith("-")) throw usage(CLI_UNKNOWN_OPTION_MESSAGE);
    positional.push(arg);
  }

  const [first, second, third, ...rest] = positional;
  if (!first) throw usage(CLI_USAGE);
  if (REJECTED_COMMANDS.has(first.toLowerCase())) throw usage(CLI_READ_ONLY_MESSAGE);

  let command: CliCommand;
  let requestId: string | null = null;

  if (first === "health") {
    requireNoExtra([second, third, ...rest].filter((part): part is string => part !== undefined));
    command = "health";
  } else if (first === "tools" && second === "list") {
    requireNoExtra([third, ...rest].filter((part): part is string => part !== undefined));
    command = "tools list";
  } else if (first === "requests" && second === "list") {
    requireNoExtra([third, ...rest].filter((part): part is string => part !== undefined));
    command = "requests list";
  } else if (first === "request" && second === "show") {
    requestId = requireRequestId(third);
    requireNoExtra(rest);
    command = "request show";
  } else if (first === "audit" && second === "show") {
    requestId = requireRequestId(third);
    requireNoExtra(rest);
    command = "audit show";
  } else {
    throw usage(CLI_USAGE);
  }

  if (limit !== null && command !== "requests list") throw usage(CLI_USAGE);
  const clamped = Math.min(Math.max(limit ?? DEFAULT_REQUEST_LIMIT, MIN_REQUEST_LIMIT), MAX_REQUEST_LIMIT);

  return { command, json, limit: clamped, requestId };
}

/* ------------------------------------------------------------------ envelope */

export interface CliSuccess<T> {
  schemaVersion: number;
  command: CliCommand;
  ok: true;
  data: T;
  warnings: string[];
}

export interface CliFailure {
  schemaVersion: number;
  command: CliCommand | null;
  ok: false;
  error: { code: CliErrorCode; message: string };
  warnings: string[];
}

export function successEnvelope<T>(command: CliCommand, data: T, warnings: string[] = []): CliSuccess<T> {
  return { schemaVersion: CLI_SCHEMA_VERSION, command, ok: true, data, warnings: [...warnings] };
}

export function failureEnvelope(
  command: CliCommand | null,
  code: CliErrorCode,
  message: string,
  warnings: string[] = [],
): CliFailure {
  return { schemaVersion: CLI_SCHEMA_VERSION, command, ok: false, error: { code, message }, warnings: [...warnings] };
}

/* ------------------------------------------------------------------ redaction */

export const SECRET_SHAPED_KEY = /pass(word|wd|phrase)?|secret|token|key|auth|credential|cookie|bearer/i;

const BEARER_RUN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const SECRET_PAIR = /\b(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|credential|cookie|bearer)\b\s*[:=]\s*("[^"]*"|'[^']*'|\S+)/gi;
const LONG_HEX = /\b[0-9a-fA-F]{32,}\b/g;
const LONG_BASE64 = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40,}={0,2}(?![A-Za-z0-9+/=])/g;

/**
 * Mask anything secret-shaped inside free text: a bearer credential, a `key: value` pair, or a
 * long hex/base64 run (an API key, a token, a signature). Applied to every free-text field the CLI
 * prints, so a bot name or an event summary cannot smuggle a credential into a terminal.
 */
export function redactCliText(text: string): string {
  if (!text) return text;
  return text
    .replace(BEARER_RUN, `Bearer ${CLI_MASK}`)
    .replace(SECRET_PAIR, (match) => {
      const separator = match.search(/[:=]/);
      return separator < 0 ? CLI_MASK : `${match.slice(0, separator)}: ${CLI_MASK}`;
    })
    .replace(LONG_HEX, CLI_MASK)
    .replace(LONG_BASE64, CLI_MASK);
}

/** Deep-mask an arbitrary value: secret-shaped keys and secret-shaped text, bounded in depth. */
export function redactCliValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return CLI_MASK;
  if (typeof value === "string") return redactCliText(value);
  if (Array.isArray(value)) return value.map((item) => redactCliValue(item, depth + 1));
  if (value && typeof value === "object") {
    const masked: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      masked[key] = SECRET_SHAPED_KEY.test(key) ? CLI_MASK : redactCliValue(item, depth + 1);
    }
    return masked;
  }
  return value;
}

/** Only a well-formed SHA-256 fingerprint is ever printed as a hash; anything else is masked. */
export function boundedHash(value: unknown): string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value) ? value.toLowerCase() : CLI_MASK;
}

function boundedIdentity(value: unknown): string {
  if (typeof value !== "string") return "";
  return redactCliText(value).slice(0, MAX_IDENTITY_CHARS);
}

/** ISO-8601 for a stored timestamp, or `null` when the field is absent. */
export function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/* ------------------------------------------------------------------ DTOs */

export interface CliHealthDTO {
  harness: boolean;
  aiToolCalls: boolean;
  files: boolean;
  database: boolean;
  telegramConfigured: boolean;
  telegramReason: string | null;
}

/** `health` prints booleans and the safe reason code only — never an id, URL, path or value. */
export function safeHealthDTO(
  flags: { harness: boolean; aiToolCalls: boolean; files: boolean; database: boolean },
  telegram: { ok: boolean; reason?: string },
): CliHealthDTO {
  return {
    harness: Boolean(flags.harness),
    aiToolCalls: Boolean(flags.aiToolCalls),
    files: Boolean(flags.files),
    database: Boolean(flags.database),
    telegramConfigured: Boolean(telegram.ok),
    telegramReason: telegram.ok ? null : (telegram.reason ?? null),
  };
}

export interface CliToolDTO {
  name: string;
  version: number;
  capability: string;
  risk: string;
  requiresApproval: boolean;
  advertised: boolean;
  reason: string;
}

/**
 * `advertised` is the policy projection for a principal with no identity, which is the only
 * principal this CLI can honestly present. Per-agent authorization is deliberately not evaluated:
 * the CLI has no caller identity and must never invent one.
 */
export function safeToolDTO(
  tool: { name: string; version: number; capability: string; risk: string },
  decision: { allowed: boolean; requiresApproval: boolean; reason: string },
): CliToolDTO {
  return {
    name: String(tool.name),
    version: Number(tool.version),
    capability: String(tool.capability),
    risk: String(tool.risk),
    requiresApproval: Boolean(decision.requiresApproval),
    advertised: Boolean(decision.allowed),
    reason: redactCliText(String(decision.reason ?? "")).slice(0, MAX_SUMMARY_CHARS),
  };
}

export interface CliRequestListDTO {
  requestId: string;
  toolName: string;
  toolVersion: number;
  requester: string;
  status: string;
  createdAt: string | null;
  expiresAt: string | null;
  challengeIssued: boolean;
}

export function safeRequestListDTO(row: {
  requestId: string;
  toolName: string;
  toolVersion: number;
  principalName?: string | null;
  status: string;
  createdAt: Date | string;
  expiresAt?: Date | string | null;
  challengeIssued?: boolean;
}): CliRequestListDTO {
  return {
    requestId: redactCliText(String(row.requestId)).slice(0, MAX_IDENTITY_CHARS),
    toolName: String(row.toolName),
    toolVersion: Number(row.toolVersion),
    requester: boundedIdentity(row.principalName),
    status: String(row.status),
    createdAt: toIsoString(row.createdAt),
    expiresAt: toIsoString(row.expiresAt),
    challengeIssued: Boolean(row.challengeIssued),
  };
}

export interface CliRequestShowDTO {
  requestId: string;
  toolName: string;
  toolVersion: number;
  status: string;
  requester: string;
  argumentsHash: string;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  errorCategory: string | null;
}

/**
 * The narrow projection of a request row. `argumentsJson`, `resultJson`, `errorDetail`, the token
 * hashes, the Telegram callback reference, the approval channel and the numeric principal id are
 * all absent by construction, not by redaction.
 */
export function safeRequestShowDTO(row: {
  requestId: string;
  toolName: string;
  toolVersion: number;
  status: string;
  principalNameSnapshot?: string | null;
  argumentsHash: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  completedAt?: Date | string | null;
  errorCategory?: string | null;
}): CliRequestShowDTO {
  return {
    requestId: redactCliText(String(row.requestId)).slice(0, MAX_IDENTITY_CHARS),
    toolName: String(row.toolName),
    toolVersion: Number(row.toolVersion),
    status: String(row.status),
    requester: boundedIdentity(row.principalNameSnapshot),
    argumentsHash: boundedHash(row.argumentsHash),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
    completedAt: toIsoString(row.completedAt),
    errorCategory: row.errorCategory ? String(row.errorCategory) : null,
  };
}

export interface CliEventDTO {
  fromStatus: string | null;
  toStatus: string;
  actorName: string;
  summary: string;
  createdAt: string | null;
}

/** One audit row: the bounded summary is redacted and cut, and no hash is printed at all. */
export function safeEventDTO(row: {
  fromStatus?: string | null;
  toStatus: string;
  /** The persistence reader's field name; `actorNameSnapshot` is accepted for the raw column. */
  actorName?: string | null;
  actorNameSnapshot?: string | null;
  summary?: string | null;
  createdAt: Date | string;
}): CliEventDTO {
  return {
    fromStatus: row.fromStatus ? String(row.fromStatus) : null,
    toStatus: String(row.toStatus),
    actorName: boundedIdentity(row.actorName ?? row.actorNameSnapshot),
    summary: redactCliText(String(row.summary ?? "")).slice(0, MAX_SUMMARY_CHARS),
    createdAt: toIsoString(row.createdAt),
  };
}

/* ------------------------------------------------------------------ text mode */

function describeInline(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "-";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(describeInline).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${key}=${describeInline(item)}`)
      .join("  ");
  }
  return String(value);
}

/** The same fields as `--json`, as `label: value` lines, one row per list entry. */
export function formatCliText(data: unknown): string[] {
  if (Array.isArray(data)) {
    if (data.length === 0) return ["(no rows)"];
    return data.map((item, index) => `${index + 1}. ${describeInline(item)}`);
  }
  if (data && typeof data === "object") {
    return Object.entries(data as Record<string, unknown>).map(([key, value]) => `${key}: ${describeInline(value)}`);
  }
  return [describeInline(data)];
}
