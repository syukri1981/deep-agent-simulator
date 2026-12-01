import { createHash } from "node:crypto";

export type ToolRisk = "read" | "write" | "destructive";
export type ToolApproval = "never" | "required" | "policy";
export type ToolSource = "ai" | "mcp" | "email" | "telegram" | "system";
export const TOOL_SOURCES = ["ai", "mcp", "email", "telegram", "system"] as const satisfies readonly ToolSource[];

export type ToolRequestStatus =
  | "received"
  | "awaiting_approval"
  | "approved"
  | "running"
  | "succeeded"
  | "failed"
  | "denied"
  | "rejected"
  | "expired";

export const TOOL_REQUEST_STATUSES = [
  "received",
  "awaiting_approval",
  "approved",
  "running",
  "succeeded",
  "failed",
  "denied",
  "rejected",
  "expired",
] as const satisfies readonly ToolRequestStatus[];

export const TOOL_TERMINAL_STATUSES = ["succeeded", "failed", "denied", "rejected", "expired"] as const satisfies readonly ToolRequestStatus[];

export type ToolErrorCategory = "http_4xx" | "denied" | "timeout" | "validation" | "not_found" | "conflict" | "internal";

export type JsonSchema = {
  type: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null"
    | readonly ("object" | "array" | "string" | "number" | "integer" | "boolean" | "null")[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: readonly (string | number | boolean | null)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  additionalProperties?: false;
};

export interface ToolExecutionContext {
  principal: { agentId: number | null; source: ToolSource };
  requestId: string;
  correlationId: string;
  /** Absolute, server-configured root; it never comes from tool arguments. */
  toolRoot: string;
  /** Set by the orchestrator when the per-tool execution budget expires. */
  signal?: AbortSignal;
}

/** The identity an authorization predicate may inspect. It is always server-resolved. */
export interface ToolAuthorizationPrincipal {
  agentId: number | null;
  source: ToolSource;
}

/** A bounded, user-readable verdict. A refusal reason never carries a value from the request. */
export type ToolAuthorizationVerdict = { ok: true } | { ok: false; reason: string };

export interface RegisteredTool<Args, Result> {
  name: string;
  version: number;
  description: string;
  inputJsonSchema: JsonSchema;
  parseInput(value: unknown): Args;
  capability: string;
  risk: ToolRisk;
  approval: ToolApproval;
  timeoutMs: number;
  maxResultBytes: number;
  execute(args: Args, context: ToolExecutionContext): Promise<Result>;
  /**
   * Optional, read-only authorization predicate, checked twice: before a request may enter the
   * human approval queue and again immediately before execution.
   *
   * `args === undefined` means *principal-level precheck only* (is this bot ever allowed to ask
   * for this tool at all?) and is what advertisement uses. A concrete argument object adds the
   * row-level checks: project participation, rank and assignee. It reads, never writes.
   */
  authorize?(args: unknown, principal: ToolAuthorizationPrincipal): Promise<ToolAuthorizationVerdict>;
}

/** Type-erased form used only by the static registry and dispatcher. */
export interface RegisteredToolEntry extends Omit<RegisteredTool<unknown, unknown>, "execute"> {
  execute(args: unknown, context: ToolExecutionContext): Promise<unknown>;
}

export const MAX_ARGUMENTS_BYTES = 100_000;

export class InvalidToolArgumentError extends Error {
  constructor(detail: string) {
    super(`Invalid argument: ${detail}`);
    this.name = "InvalidToolArgumentError";
  }
}

function assertJsonValue(value: unknown, ancestors: Set<object>): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new InvalidToolArgumentError("numbers must be finite");
    return;
  }
  if (typeof value !== "object") throw new InvalidToolArgumentError("expected JSON-compatible values");
  if (ancestors.has(value)) throw new InvalidToolArgumentError("cyclic values are not allowed");
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertJsonValue(item, ancestors);
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new InvalidToolArgumentError("expected a plain JSON object");
    }
    for (const [key, item] of Object.entries(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        throw new InvalidToolArgumentError("reserved object keys are not allowed");
      }
      if (item === undefined) throw new InvalidToolArgumentError("undefined values are not allowed");
      assertJsonValue(item, ancestors);
    }
  }
  ancestors.delete(value);
}

/** Validate JSON-serialisability and the hard request-byte budget before tool-specific parsing. */
export function assertArgumentBudget(value: unknown): void {
  try {
    assertJsonValue(value, new Set<object>());
    const json = JSON.stringify(value);
    if (typeof json !== "string") throw new InvalidToolArgumentError("expected a JSON value");
    if (Buffer.byteLength(json, "utf8") > MAX_ARGUMENTS_BYTES) {
      throw new InvalidToolArgumentError(`payload exceeds ${MAX_ARGUMENTS_BYTES} bytes`);
    }
  } catch (error) {
    if (error instanceof InvalidToolArgumentError) throw error;
    throw new InvalidToolArgumentError("expected a JSON-compatible value");
  }
}

/** Read a plain input object and reject all unrecognised keys. */
export function argumentObject(value: unknown, allowedKeys: readonly string[]): Record<string, unknown> {
  assertArgumentBudget(value);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new InvalidToolArgumentError("expected an object");
  }
  const object = value as Record<string, unknown>;
  const allowed = new Set(allowedKeys);
  const extra = Object.keys(object).find((key) => !allowed.has(key));
  if (extra) throw new InvalidToolArgumentError(`unexpected field ${extra}`);
  return object;
}

/** Stable recursive JSON representation used for SHA-256 request binding. */
export function canonicalJson(value: unknown): string {
  assertArgumentBudget(value);
  const sort = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sort);
    if (item !== null && typeof item === "object") {
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(item).sort()) result[key] = sort((item as Record<string, unknown>)[key]);
      return result;
    }
    return item;
  };
  return JSON.stringify(sort(value));
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Keep the registry generic while giving the orchestrator one type-safe dispatch surface. */
export function eraseRegisteredTool<Args, Result>(tool: RegisteredTool<Args, Result>): RegisteredToolEntry {
  return {
    name: tool.name,
    version: tool.version,
    description: tool.description,
    inputJsonSchema: tool.inputJsonSchema,
    parseInput: (value) => tool.parseInput(value),
    capability: tool.capability,
    risk: tool.risk,
    approval: tool.approval,
    ...(tool.authorize ? { authorize: tool.authorize } : {}),
    timeoutMs: tool.timeoutMs,
    maxResultBytes: tool.maxResultBytes,
    execute: (args, context) => tool.execute(args as Args, context),
  };
}
