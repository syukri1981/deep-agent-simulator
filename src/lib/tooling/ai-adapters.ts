/**
 * Provider-native tool-call adapters (M2).
 *
 * This module is deliberately dependency-free: it imports nothing from the database, the
 * network or `server-only`, so every translation rule can be unit-tested from a fixture.
 *
 * Three rules are enforced here and nowhere else:
 *   1. Only a provider's **native** tool-call envelope is read. Assistant prose is never
 *      parsed, so text that merely looks like `{"name":"files.read"}` cannot run anything.
 *   2. `arguments` is normalised to a JSON value. A malformed argument string becomes a
 *      failed call carrying a bounded error — it never throws and never reaches a handler.
 *   3. Nothing the model sends can set the principal, the source, the session or the
 *      idempotency key; those come from the server (see `chat-loop.ts`).
 */
import type { JsonSchema } from "./contracts.ts";

export type ToolProviderFamily = "openai" | "anthropic" | "google";

/** Every provider the app supports maps onto one of the three wire formats we translate. */
export function providerFamily(provider: string): ToolProviderFamily | null {
  if (provider === "openai" || provider === "opencode" || provider === "opencode_payg") return "openai";
  if (provider === "anthropic") return "anthropic";
  if (provider === "google") return "google";
  return null;
}

export const TOOL_NAME_PATTERN = /^[a-z]+(?:\.[a-z_]+){1,2}$/;
export const MAX_TOOL_NAME_LENGTH = 40;
export const MAX_TOOL_DESCRIPTION_LENGTH = 200;
export const MAX_TOOL_ERROR_LENGTH = 300;

/** One native call, normalised. `arguments` is already parsed JSON. */
export interface NormalizedToolCall {
  callId: string;
  name: string;
  arguments: unknown;
}

/**
 * The per-call outcome. A provider can return a syntactically valid envelope whose
 * arguments are broken; that is a `failed` call, not an exception and not a retry loop.
 */
export type NormalizedToolCallOutcome =
  | { ok: true; call: NormalizedToolCall }
  | { ok: false; callId: string; name: string; error: string; errorCategory: "validation" };

export interface NormalizedAssistantTurn {
  /** Assistant text with tool-call scaffolding removed. May be empty on a tool-only turn. */
  text: string;
  calls: NormalizedToolCallOutcome[];
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A tool definition the server is willing to advertise, already reduced to its wire shape. */
export interface AdvertisedTool {
  name: string;
  description: string;
  inputJsonSchema: JsonSchema;
}

/**
 * Tool descriptions are truncated rather than rejected so one long description cannot break a
 * whole turn; the name is validated because it is the only key the model can call.
 */
export function advertisedTool(tool: AdvertisedTool): AdvertisedTool | null {
  if (!TOOL_NAME_PATTERN.test(tool.name) || tool.name.length > MAX_TOOL_NAME_LENGTH) return null;
  const description = tool.description.trim().slice(0, MAX_TOOL_DESCRIPTION_LENGTH);
  if (description.length < 3) return null;
  return { name: tool.name, description, inputJsonSchema: tool.inputJsonSchema };
}

/**
 * The provider-facing function declarations. Each provider nests the same JSON Schema
 * differently; the schema object itself is passed through unchanged so the constraints a
 * provider shows the model are exactly the constraints the server enforces with `parseInput`.
 */
export function formatToolDefinitions(provider: string, tools: AdvertisedTool[]): Record<string, unknown>[] {
  const family = providerFamily(provider);
  const safe = tools.map(advertisedTool).filter((tool): tool is AdvertisedTool => tool !== null);
  if (!family || !safe.length) return [];
  if (family === "anthropic") {
    return safe.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputJsonSchema }));
  }
  if (family === "google") {
    return safe.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.inputJsonSchema,
    }));
  }
  return safe.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.inputJsonSchema },
  }));
}

function failure(callId: unknown, name: unknown, error: string): NormalizedToolCallOutcome {
  return {
    ok: false,
    callId: typeof callId === "string" ? callId.slice(0, 120) : "",
    name: typeof name === "string" ? name.slice(0, MAX_TOOL_NAME_LENGTH) : "",
    error: error.slice(0, MAX_TOOL_ERROR_LENGTH),
    errorCategory: "validation",
  };
}

/** Parse one call's name/ids/arguments. Shared by all three wire formats. */
function buildCall(callId: unknown, name: unknown, rawArguments: unknown): NormalizedToolCallOutcome {
  const nameText = typeof name === "string" ? name.trim() : "";
  const idText = typeof callId === "string" ? callId.trim() : "";
  if (!idText) return failure(callId, name, "Invalid tool call: missing call id.");
  if (!TOOL_NAME_PATTERN.test(nameText) || nameText.length > MAX_TOOL_NAME_LENGTH) {
    return failure(callId, name, "Invalid tool call: unknown tool name.");
  }
  if (rawArguments === undefined || rawArguments === null || rawArguments === "") {
    return { ok: true, call: { callId: idText.slice(0, 120), name: nameText, arguments: {} } };
  }
  if (typeof rawArguments === "string") {
    // An empty string is the common "no arguments" encoding; anything else must be JSON.
    const text = rawArguments.trim();
    if (!text) return { ok: true, call: { callId: idText.slice(0, 120), name: nameText, arguments: {} } };
    try {
      return { ok: true, call: { callId: idText.slice(0, 120), name: nameText, arguments: JSON.parse(text) as unknown } };
    } catch {
      return failure(callId, name, "Invalid argument: tool arguments are not valid JSON.");
    }
  }
  return { ok: true, call: { callId: idText.slice(0, 120), name: nameText, arguments: rawArguments } };
}

/** OpenAI / OpenCode: `choices[0].message.tool_calls[].function.{name,arguments}`. */
function readOpenAi(rawResponse: unknown): NormalizedAssistantTurn {
  const message = asRecord(asRecord(asArray(asRecord(rawResponse).choices)[0]).message);
  const text = asText(message.content);
  const calls = asArray(message.tool_calls).map((entry) => {
    const call = asRecord(entry);
    const fn = asRecord(call.function);
    return buildCall(call.id, fn.name, fn.arguments);
  });
  return { text, calls };
}

/** Anthropic: `content[].type === "tool_use"` with a parsed `input` object. */
function readAnthropic(rawResponse: unknown): NormalizedAssistantTurn {
  const text: string[] = [];
  const calls: NormalizedToolCallOutcome[] = [];
  for (const part of asArray(asRecord(rawResponse).content)) {
    const block = asRecord(part);
    if (block.type === "text" && typeof block.text === "string") text.push(block.text);
    if (block.type === "tool_use") calls.push(buildCall(block.id, block.name, block.input));
  }
  return { text: text.join("").trim(), calls };
}

/** Google: `candidates[0].content.parts[].functionCall.{name,args}`. */
function readGoogle(rawResponse: unknown): NormalizedAssistantTurn {
  const content = asRecord(asRecord(asArray(asRecord(rawResponse).candidates)[0]).content);
  const text: string[] = [];
  const calls: NormalizedToolCallOutcome[] = [];
  for (const part of asArray(content.parts)) {
    const block = asRecord(part);
    if (typeof block.text === "string") text.push(block.text);
    if (block.functionCall) {
      const call = asRecord(block.functionCall);
      // Google has no call id on `functionCall`; a stable per-turn id keeps results addressable.
      const id = typeof call.id === "string" && call.id.trim()
        ? call.id
        : `google-${calls.length + 1}-${typeof call.name === "string" ? call.name : "unknown"}`;
      calls.push(buildCall(id, call.name, call.args));
    }
  }
  return { text: text.join("").trim(), calls };
}

/**
 * Translate one raw provider response into the single internal shape. An unsupported
 * provider yields no calls and no text — it is never fed to a tool handler.
 */
export function normalizeToolCalls(provider: string, rawResponse: unknown): NormalizedAssistantTurn {
  const family = providerFamily(provider);
  if (!family) return { text: "", calls: [] };
  if (family === "anthropic") return readAnthropic(rawResponse);
  if (family === "google") return readGoogle(rawResponse);
  return readOpenAi(rawResponse);
}

/** Only the successfully parsed calls, for callers that do not need the failures. */
export function successfulCalls(turn: NormalizedAssistantTurn): NormalizedToolCall[] {
  return turn.calls.flatMap((outcome) => (outcome.ok ? [outcome.call] : []));
}

/** One bounded tool result, after the orchestrator returned. */
export interface ToolResultForProvider {
  callId: string;
  name: string;
  /** Serialised JSON, already capped by the caller. */
  content: string;
  isError: boolean;
}

export function boundResultContent(content: string, maxBytes: number): string {
  if (Buffer.byteLength(content, "utf8") <= maxBytes) return content;
  let cut = content;
  while (cut.length > 0 && Buffer.byteLength(cut, "utf8") > maxBytes) {
    cut = cut.slice(0, Math.floor(cut.length * 0.9));
  }
  return cut;
}

/**
 * The provider-native messages that carry the tool results back to the model. The assistant
 * turn is echoed first where the protocol requires it (OpenAI and Anthropic both do), so a
 * provider never sees a result that refers to a call it did not just make.
 */
export interface ProviderToolExchange {
  /** Appended chat messages (OpenAI chat-completions / Anthropic messages shapes). */
  messages?: Record<string, unknown>[];
  /** Appended Google `contents` entries. */
  contents?: Record<string, unknown>[];
}

export function formatToolResults(
  provider: string,
  results: ToolResultForProvider[],
): ProviderToolExchange {
  const family = providerFamily(provider);
  if (!family || !results.length) return {};
  if (family === "anthropic") {
    return {
      messages: [{
        role: "user",
        content: results.map((result) => ({
          type: "tool_result",
          tool_use_id: result.callId,
          content: result.content,
          ...(result.isError ? { is_error: true } : {}),
        })),
      }],
    };
  }
  if (family === "google") {
    return {
      contents: [{
        role: "user",
        parts: results.map((result) => ({
          functionResponse: {
            name: result.name,
            response: result.isError ? { error: result.content } : { result: result.content },
          },
        })),
      }],
    };
  }
  return {
    messages: results.map((result) => ({
      role: "tool",
      tool_call_id: result.callId,
      content: result.content,
    })),
  };
}

/** The assistant turn as the provider must see it next, before the results are appended. */
export function formatAssistantToolTurn(
  provider: string,
  text: string,
  calls: NormalizedToolCall[],
): ProviderToolExchange {
  const family = providerFamily(provider);
  if (!family || !calls.length) return {};
  if (family === "anthropic") {
    return {
      messages: [{
        role: "assistant",
        content: [
          ...(text ? [{ type: "text", text }] : []),
          ...calls.map((call) => ({ type: "tool_use", id: call.callId, name: call.name, input: call.arguments })),
        ],
      }],
    };
  }
  if (family === "google") {
    return {
      contents: [{
        role: "model",
        parts: [
          ...(text ? [{ text }] : []),
          ...calls.map((call) => ({ functionCall: { name: call.name, args: call.arguments } })),
        ],
      }],
    };
  }
  return {
    messages: [{
      role: "assistant",
      content: text || null,
      tool_calls: calls.map((call) => ({
        id: call.callId,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
      })),
    }],
  };
}

/** Assistant turn + results in one call; this is what the loop appends to its transcript. */
export function formatToolExchange(
  provider: string,
  turn: { text: string; calls: NormalizedToolCall[]; results: ToolResultForProvider[] },
): ProviderToolExchange {
  const assistant = formatAssistantToolTurn(provider, turn.text, turn.calls);
  const results = formatToolResults(provider, turn.results);
  return {
    ...(assistant.messages || results.messages
      ? { messages: [...(assistant.messages ?? []), ...(results.messages ?? [])] }
      : {}),
    ...(assistant.contents || results.contents
      ? { contents: [...(assistant.contents ?? []), ...(results.contents ?? [])] }
      : {}),
  };
}
