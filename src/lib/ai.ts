import { randomUUID } from "node:crypto";
import { buildRequestShaping, providerHasKey } from "./provider-request";
import { isOpenCodeProvider, resolveProviderEndpoint } from "./opencode-models";
import {
  AI_CALL_DEFAULT_WORKFLOW,
  recordAiCall,
  type AiCallAttempt,
} from "./ai-calls";
import { safeErrorCategory, type AiCallErrorCategory, type AiCallPromptComponents, type AiCallStatus, type AiCallWorkflow } from "./ai-call-format";
import type { ModelDTO, Provider } from "./types";
import {
  formatToolDefinitions,
  formatToolExchange,
  normalizeToolCalls,
  providerFamily,
  successfulCalls,
  type AdvertisedTool,
  type NormalizedAssistantTurn,
  type NormalizedToolCall,
  type ToolResultForProvider,
} from "./tooling/ai-adapters";

/**
 * Server-only provider layer. API keys are read from the environment here and never
 * returned to the browser; the client only ever learns whether a provider is connected
 * and which key slot names are filled, never their values.
 */
export function getConnections(): Record<Provider, boolean> {
  return {
    openai: providerHasKey("openai"),
    anthropic: providerHasKey("anthropic"),
    google: providerHasKey("google"),
    opencode: providerHasKey("opencode"),
    opencode_payg: providerHasKey("opencode_payg"),
  };
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** Providers expect alternating turns that start with the user. */
export function normaliseTurns(turns: ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of turns) {
    if (!t.content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += `\n\n${t.content}`;
    else out.push({ role: t.role, content: t.content });
  }
  while (out.length && out[0].role !== "user") out.shift();

  // Bound the serialized chat history independently of provider/model context windows.
  // Preserve the newest user request and recent context; older turns are summarized in chat memory.
  let budget = 6000;
  for (let i = out.length - 1; i >= 0; i--) {
    if (budget <= 0) {
      out.splice(0, i + 1);
      break;
    }
    if (out[i].content.length > budget) {
      out[i].content = out[i].content.slice(-budget);
      budget = 0;
    } else {
      budget -= out[i].content.length;
    }
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

/**
 * A failed provider attempt, carrying what telemetry needs without exposing it to callers.
 * The message is unchanged from the original implementation so every existing local fallback
 * and log line behaves exactly as before.
 */
export class ProviderCallError extends Error {
  readonly httpStatus: number | null;
  readonly responseHeaders: Record<string, string>;
  readonly responseBody: string | null;
  readonly category: AiCallErrorCategory;

  constructor(
    message: string,
    detail: { httpStatus: number | null; responseHeaders?: Record<string, string>; responseBody?: string | null; category: AiCallErrorCategory },
  ) {
    super(message);
    this.name = "ProviderCallError";
    this.httpStatus = detail.httpStatus;
    this.responseHeaders = detail.responseHeaders ?? {};
    this.responseBody = detail.responseBody ?? null;
    this.category = detail.category;
  }
}

interface ProviderResponse {
  json: unknown;
  status: number;
  headers: Record<string, string>;
  bodyText: string;
}

/**
 * Sends one request and returns the diagnostics alongside the payload.
 *
 * The 30 s timeout, `no-store` cache and error message shape are unchanged; what is new is
 * that the status, headers and raw body survive a failure, so a timeout, an HTTP error and a
 * malformed body are all recorded with real evidence instead of only a message.
 */
async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<ProviderResponse> {
  // A timeout or a refused connection never produces a response. The thrown value is left
  // exactly as the runtime raised it (same message, same identity), so existing logs and local
  // fallbacks behave as before; `statusForError` classifies it on the way into telemetry.
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });

  const responseHeaders = Object.fromEntries(response.headers.entries());
  const bodyText = await response.text().catch(() => "");
  if (!response.ok) {
    throw new ProviderCallError(`Provider responded ${response.status}: ${bodyText.slice(0, 300)}`, {
      httpStatus: response.status,
      responseHeaders,
      responseBody: bodyText,
      category: safeErrorCategory(null, response.status),
    });
  }
  try {
    return { json: bodyText ? JSON.parse(bodyText) : {}, status: response.status, headers: responseHeaders, bodyText };
  } catch {
    throw new ProviderCallError("Provider returned a response that was not valid JSON", {
      httpStatus: response.status,
      responseHeaders,
      responseBody: bodyText,
      category: "malformed",
    });
  }
}

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * The model a provider call is shaped by. `callProvider` uses its API key slot, custom
 * headers and User-Agent; the provider and model id come from the same record.
 */
export interface ProviderModel {
  provider: Provider;
  modelId: string;
  keySlot?: string | null;
  keySlotIndex?: number | null;
  headers?: ModelDTO["headers"];
  userAgent?: string;
}

/**
 * What the harness knows about a call beyond the prompt itself. Every field is optional so the
 * provider contract stays backward compatible; telemetry fills a gap rather than failing a call.
 */
export interface CallProviderOptions {
  defaultUserAgent?: string;
  /** Which harness path is calling. Defaults to `chat` only as a defensive fallback. */
  workflow?: AiCallWorkflow;
  /** The bot on whose behalf the call is made; null for system work. */
  actorId?: number | null;
  /** Snapshotted at write time, so a rename or a deletion cannot rewrite the record. */
  actorName?: string;
  /** Character counts per prompt layer, for the component breakdown. */
  promptComponents?: AiCallPromptComponents | null;
}

/** Pulls the char counts the caller gave us into one bound, so one shape reaches the writer. */
function resolveComponents(options?: CallProviderOptions, system?: string): AiCallPromptComponents | null {
  const given = options?.promptComponents;
  if (!given) return system ? { systemChars: system.length, totalChars: system.length } : null;
  const known = Object.entries(given).filter(([, value]) => typeof value === "number" && Number.isFinite(value)) as [string, number][];
  if (!known.length) return system ? { systemChars: system.length, totalChars: system.length } : null;
  return Object.fromEntries(known) as AiCallPromptComponents;
}

/**
 * Calls the model attached to a bot. Throws if the provider is not configured or the request fails.
 *
 * `model` carries the request shaping (key slot, custom headers, User-Agent). A bare provider
 * string is still accepted for callers that only know the provider; it then uses the provider's
 * primary key slot, no custom headers and the default User-Agent.
 *
 * Every attempt — success, HTTP error, timeout, malformed body, empty reply — is recorded by
 * `recordAiCall`, which is best-effort: it cannot throw, cannot change the returned text, and
 * cannot replace the thrown error. The host, path, timeout and error messages are unchanged.
 */
export async function callProvider(
  target: ProviderModel | Provider,
  modelId: string,
  system: string,
  turns: ChatTurn[],
  sessionId?: string,
  options?: CallProviderOptions,
): Promise<string> {
  const model: ProviderModel = typeof target === "string" ? { provider: target, modelId } : { ...target, modelId: target.modelId || modelId };
  const provider = model.provider;
  const shaping = buildRequestShaping({
    model: {
      provider,
      keySlot: model.keySlot ?? null,
      keySlotIndex: model.keySlotIndex ?? null,
      headers: model.headers ?? [],
      userAgent: model.userAgent ?? "",
    },
    sessionId: sessionId?.trim() || randomUUID(),
    defaultUserAgent: options?.defaultUserAgent,
  });
  const key = shaping.key;
  if (!key) throw new Error("No API key configured");

  const messages = normaliseTurns(turns);
  if (!messages.length) throw new Error("Nothing to send");

  const startedAt = Date.now();
  const base = {
    provider,
    modelId: model.modelId,
    workflow: options?.workflow ?? AI_CALL_DEFAULT_WORKFLOW,
    actorId: options?.actorId ?? null,
    actorName: options?.actorName ?? "",
    promptComponents: resolveComponents(options, system),
  };

  // The attempt is assembled here and recorded in exactly one place below, so a new provider
  // path cannot be added without either recording it or clearing the evidence on purpose.
  const attempt: Omit<AiCallAttempt, "status" | "latencyMs"> = { ...base };
  let status: AiCallStatus = "success";
  let text = "";

  try {
    if (provider === "openai" || isOpenCodeProvider(provider)) {
      const openCode = isOpenCodeProvider(provider);
      // Custom headers and the User-Agent come from the model's request shaping; the
      // integration's own headers below always win on conflict.
      const headers: Record<string, string> = { ...shaping.headers, authorization: `Bearer ${key}` };
      if (openCode && !headers["x-opencode-session"]) {
        // OpenCode asks clients to send a stable per-conversation ID (required for Go and
        // recommended for Console prompt caching). A model that configures its own
        // x-opencode-session header (for example `ses_` + a fresh token) keeps it instead.
        headers["x-opencode-session"] = sessionId?.trim() || randomUUID();
      }
      const payload = { model: model.modelId, messages: [{ role: "system", content: system }, ...messages] };
      attempt.requestHeaders = headers;
      attempt.requestBody = JSON.stringify(payload);
      const response = await postJson(
        resolveProviderEndpoint(provider, model.modelId),
        headers,
        payload,
      );
      attempt.responseHeaders = response.headers;
      attempt.responseBody = response.bodyText;
      attempt.responseJson = response.json;
      const data = asObj(response.json);
      const message = asObj(asObj(asArr(data.choices)[0]).message);
      text = typeof message.content === "string" ? message.content : "";
    } else if (provider === "anthropic") {
      const headers = { ...shaping.headers, "x-api-key": key, "anthropic-version": "2023-06-01" };
      const payload = { model: model.modelId, max_tokens: 1024, system, messages };
      attempt.requestHeaders = headers;
      attempt.requestBody = JSON.stringify(payload);
      const response = await postJson("https://api.anthropic.com/v1/messages", headers, payload);
      attempt.responseHeaders = response.headers;
      attempt.responseBody = response.bodyText;
      attempt.responseJson = response.json;
      const data = asObj(response.json);
      text = asArr(data.content)
        .map((part) => {
          const p = asObj(part);
          return p.type === "text" && typeof p.text === "string" ? p.text : "";
        })
        .join("");
    } else {
      const headers = { ...shaping.headers, "x-goog-api-key": key };
      const payload = {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
      };
      attempt.requestHeaders = headers;
      attempt.requestBody = JSON.stringify(payload);
      const response = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.modelId)}:generateContent`,
        headers,
        payload,
      );
      attempt.responseHeaders = response.headers;
      attempt.responseBody = response.bodyText;
      attempt.responseJson = response.json;
      const data = asObj(response.json);
      const content = asObj(asObj(asArr(data.candidates)[0]).content);
      text = asArr(content.parts)
        .map((part) => {
          const p = asObj(part);
          return typeof p.text === "string" ? p.text : "";
        })
        .join("");
    }

    text = text.trim();
    if (!text) {
      status = "empty";
      throw new Error("Provider returned an empty reply");
    }
    return text;
  } catch (err) {
    if (status === "success") status = statusForError(err);
    if (err instanceof ProviderCallError) {
      attempt.error = err;
      attempt.httpStatus = err.httpStatus;
      attempt.errorCategory = err.category;
      attempt.responseHeaders = attempt.responseHeaders ?? err.responseHeaders;
      attempt.responseBody = attempt.responseBody ?? err.responseBody ?? undefined;
    } else {
      attempt.error = err;
      attempt.errorCategory = status === "empty" ? "empty_reply" : status === "timeout" ? "timeout" : undefined;
    }
    throw err;
  } finally {
    // Fire-and-forget by contract: `recordAiCall` never rejects, and it is not awaited so a
    // slow write cannot delay the reply. `void` documents that on purpose.
    void recordAiCall({ ...attempt, status, latencyMs: Date.now() - startedAt });
  }
}

/* ------------------------------------------------------------------------------------------------
 * Tool-aware provider calls (M2)
 *
 * `callProvider` above keeps its text-only contract: it is what every existing caller uses and
 * its behaviour is unchanged. A chat turn that is allowed to use tools calls `callProviderTurn`
 * instead, which returns the normalised assistant turn (text plus native tool calls) and the
 * transcript entries the next request must carry.
 * ---------------------------------------------------------------------------------------------- */

/** One extra message the model must see on the next request (OpenAI/Anthropic shape). */
export interface ProviderTranscriptMessage {
  role: "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: unknown;
  tool_call_id?: string;
}

/** One extra Google `contents` entry. */
export interface ProviderTranscriptContent {
  role: string;
  parts: unknown[];
}

/** A tool definition the server has already decided to advertise. */
export type ToolAdvert = AdvertisedTool;

export interface CallProviderTurnInput {
  target: ProviderModel | Provider;
  modelId: string;
  system: string;
  turns: ChatTurn[];
  sessionId?: string;
  options?: CallProviderOptions;
  /** Empty or absent means: advertise no tools, behave exactly like the text-only path. */
  tools?: ToolAdvert[];
  /** Transcript entries from earlier rounds of the same turn (already provider-shaped). */
  extraMessages?: ProviderTranscriptMessage[];
  extraContents?: ProviderTranscriptContent[];
}

export interface CallProviderTurnResult {
  /** True when the request advertised tools at all. */
  toolAware: boolean;
  /** Assistant text, trimmed. Empty on a tool-only turn. */
  text: string;
  /** Normalised calls, including malformed ones (which are refused, never executed). */
  turn: NormalizedAssistantTurn;
  calls: ReturnType<typeof successfulCalls>;
}

/**
 * Build the provider payload for one request. Exported so a fixture test can assert its shape.
 *
 * `extra.messages` / `extra.contents` carry the earlier rounds of a tool turn. Anthropic
 * associates a result with its call by the `tool_use` id inside those entries, and Google by the
 * `functionCall` name; both are written by `formatToolExchange`, so the association is made where
 * the shapes are defined rather than here.
 */
export function buildToolPayload(
  provider: string,
  modelId: string,
  system: string,
  messages: ChatTurn[],
  tools: ToolAdvert[],
  extra: { messages?: ProviderTranscriptMessage[]; contents?: ProviderTranscriptContent[] } = {},
): Record<string, unknown> {
  const family = providerFamily(provider);
  const definitions = formatToolDefinitions(provider, tools);
  if (family === "anthropic") {
    return {
      model: modelId,
      // A tool-aware turn needs room for the call plus the final answer; the text-only path
      // keeps its original 1,024-token ceiling.
      max_tokens: 2048,
      system,
      messages: [
        ...messages.map((message) => ({ role: message.role, content: message.content })),
        ...(extra.messages ?? []),
      ],
      ...(definitions.length ? { tools: definitions } : {}),
    };
  }
  if (family === "google") {
    return {
      systemInstruction: { parts: [{ text: system }] },
      contents: [
        ...messages.map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [{ text: message.content }],
        })),
        ...(extra.contents ?? []),
      ],
      ...(definitions.length ? { tools: [{ functionDeclarations: definitions }] } : {}),
    };
  }
  return {
    model: modelId,
    messages: [
      { role: "system", content: system },
      ...messages.map((message) => ({ role: message.role, content: message.content })),
      ...(extra.messages ?? []),
    ],
    ...(definitions.length ? { tools: definitions, tool_choice: "auto" } : {}),
  };
}

/**
 * One tool-aware provider request. Telemetry is recorded exactly as `callProvider` records it,
 * with the same workflow/actor fields, so `/ai-calls` shows tool turns in the normal list.
 */
export async function callProviderTurn(input: CallProviderTurnInput): Promise<CallProviderTurnResult> {
  const model: ProviderModel = typeof input.target === "string"
    ? { provider: input.target, modelId: input.modelId }
    : { ...input.target, modelId: input.target.modelId || input.modelId };
  const provider = model.provider;
  const tools = (input.tools ?? []).filter((tool) => tool.name && tool.inputJsonSchema);
  const shaped = buildRequestShaping({
    model: {
      provider,
      keySlot: model.keySlot ?? null,
      keySlotIndex: model.keySlotIndex ?? null,
      headers: model.headers ?? [],
      userAgent: model.userAgent ?? "",
    },
    sessionId: input.sessionId?.trim() || randomUUID(),
    defaultUserAgent: input.options?.defaultUserAgent,
  });
  const key = shaped.key;
  if (!key) throw new Error("No API key configured");

  // The same deterministic history bound as the text-only path, exported as `normaliseTurns`.
  const messages = normaliseTurns(input.turns);
  if (!messages.length) throw new Error("Nothing to send");

  const startedAt = Date.now();
  const base = {
    provider,
    modelId: model.modelId,
    workflow: input.options?.workflow ?? AI_CALL_DEFAULT_WORKFLOW,
    actorId: input.options?.actorId ?? null,
    actorName: input.options?.actorName ?? "",
    promptComponents: resolveComponents(input.options, input.system),
  };
  const attempt: Omit<AiCallAttempt, "status" | "latencyMs"> = { ...base };
  let status: AiCallStatus = "success";

  try {
    const headers: Record<string, string> = provider === "anthropic"
      ? { ...shaped.headers, "x-api-key": key, "anthropic-version": "2023-06-01" }
      : provider === "google"
        ? { ...shaped.headers, "x-goog-api-key": key }
        : { ...shaped.headers, authorization: `Bearer ${key}` };
    if (isOpenCodeProvider(provider) && !headers["x-opencode-session"]) {
      headers["x-opencode-session"] = input.sessionId?.trim() || randomUUID();
    }
    const payload = buildToolPayload(provider, model.modelId, input.system, messages, tools, {
      messages: input.extraMessages,
      contents: input.extraContents,
    });
    attempt.requestHeaders = headers;
    attempt.requestBody = JSON.stringify(payload);
    const url = resolveProviderEndpoint(provider, model.modelId);
    const response = await postJson(url, headers, payload);
    attempt.responseHeaders = response.headers;
    attempt.responseBody = response.bodyText;
    attempt.responseJson = response.json;

    const turn = normalizeToolCalls(provider, response.json);
    // A provider that sent neither text nor a native call has said nothing we can use.
    if (!turn.text && !turn.calls.length) {
      status = "empty";
      throw new Error("Provider returned an empty reply");
    }
    return { toolAware: tools.length > 0, text: turn.text, turn, calls: successfulCalls(turn) };
  } catch (err) {
    if (status === "success") status = statusForError(err);
    if (err instanceof ProviderCallError) {
      attempt.error = err;
      attempt.httpStatus = err.httpStatus;
      attempt.errorCategory = err.category;
      attempt.responseHeaders = attempt.responseHeaders ?? err.responseHeaders;
      attempt.responseBody = attempt.responseBody ?? err.responseBody ?? undefined;
    } else {
      attempt.error = err;
      attempt.errorCategory = status === "empty" ? "empty_reply" : status === "timeout" ? "timeout" : undefined;
    }
    throw err;
  } finally {
    void recordAiCall({ ...attempt, status, latencyMs: Date.now() - startedAt });
  }
}

/**
 * The transcript entries that carry one round's assistant calls and their results back to the
 * provider. Delegates to `formatToolExchange`, so the wire shape is defined in exactly one module.
 */
export function toolExchangeEntries(
  provider: string,
  turn: { text: string; calls: NormalizedToolCall[] },
  results: ToolResultForProvider[],
): { messages: ProviderTranscriptMessage[]; contents: ProviderTranscriptContent[] } {
  const exchange = formatToolExchange(provider, { text: turn.text, calls: turn.calls, results });
  return {
    messages: (exchange.messages ?? []) as unknown as ProviderTranscriptMessage[],
    contents: (exchange.contents ?? []) as unknown as ProviderTranscriptContent[],
  };
}

/**
 * The status a failure maps to. A malformed body and a timeout are distinct from a 4xx/5xx so
 * the console can separate "the provider said no" from "the provider broke the syntax".
 */
function statusForError(err: unknown): AiCallStatus {
  if (err instanceof ProviderCallError) {
    if (err.category === "malformed") return "malformed";
    if (err.category === "timeout") return "timeout";
    return "error";
  }
  const category = safeErrorCategory(err, null);
  if (category === "timeout") return "timeout";
  if (category === "malformed") return "malformed";
  if (category === "empty_reply") return "empty";
  return "error";
}
