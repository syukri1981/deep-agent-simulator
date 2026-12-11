import { guardSdlcEndpoint } from "./endpoint-guard";
import type { ModelEndpointConfig, ScenarioDefinition } from "./types";

/**
 * Live reasoning adapter.
 *
 * Simulation mode never touches this file. In live mode the engine asks the configured
 * Gemini endpoint to rewrite the "thinking" narration, while every structured artifact
 * (diffs, ADR prose, SAST output, evidence pack) stays deterministic — a model should never
 * be allowed to invent a compliance artifact in a governance demo.
 *
 * Two transports exist because sandboxes differ:
 *  - `proxy`  → this app's same-origin route; the key never crosses a third-party CORS path.
 *  - `direct` → straight from the browser to Gemini, for hosts that have no outbound egress
 *               but whose user does. The host allow-list is enforced before every call.
 */

export interface LiveReasoningRequest {
  config: ModelEndpointConfig;
  key: string;
  scenario: ScenarioDefinition;
  fallback: string;
}

export interface EndpointProbeResult {
  ok: boolean;
  detail: string;
}

const SYSTEM_PROMPT = [
  "You are a node inside an enterprise SDLC governance graph built on LangChain, LangGraph, DeepAgents and LangSmith.",
  "Rewrite the supplied draft narration as 2-4 sentences of first-person reasoning from the agent named in the draft.",
  "Stay strictly factual about the ticket and the draft. Never invent tickets, IDs, SHAs, findings or approvers.",
  "No markdown headings, no bullet lists, no code fences. Plain prose only, under 700 characters.",
].join(" ");

const TIMEOUT_MS = 20_000;

export async function requestLiveReasoning({ config, key, scenario, fallback }: LiveReasoningRequest): Promise<string> {
  return callEndpoint({
    config,
    apiKey: key,
    system: SYSTEM_PROMPT,
    ticket: {
      id: scenario.input.ticketId,
      title: scenario.input.title,
      changeType: scenario.classification.classifiedChangeType,
      riskTier: scenario.classification.riskTier,
    },
    draft: fallback,
    maxTokens: 320,
  });
}

export async function probeEndpoint(config: ModelEndpointConfig, apiKey: string): Promise<EndpointProbeResult> {
  try {
    const text = await callEndpoint({
      config,
      apiKey,
      system: "You are an endpoint health probe. Answer with exactly one word.",
      draft: "Reply with the single word READY.",
      maxTokens: 16,
    });
    return { ok: true, detail: text.slice(0, 90) };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Unknown error" };
  }
}

async function callEndpoint(input: {
  config: ModelEndpointConfig;
  apiKey: string;
  system: string;
  draft: string;
  ticket?: { id: string; title: string; changeType: string; riskTier: string };
  maxTokens: number;
}): Promise<string> {
  const { config, apiKey } = input;
  if (!apiKey.trim()) throw new Error("No API key configured for live mode.");

  if (config.transport === "proxy") {
    const res = await fetch("/api/sdlc-sim/reason", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey,
        temperature: config.temperature,
        system: input.system,
        draft: input.draft,
        ticket: input.ticket,
        probe: input.maxTokens <= 16,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
    if (!res.ok || data.error) throw new Error(data.error ?? `Proxy returned HTTP ${res.status}`);
    if (!data.text) throw new Error("Endpoint returned an empty completion.");
    return data.text;
  }

  const guard = guardSdlcEndpoint(config.baseUrl);
  if (!guard.ok) throw new Error(guard.reason);
  const ticketLine = input.ticket
    ? `Ticket ${input.ticket.id} · ${input.ticket.title} · ${input.ticket.changeType} · risk ${input.ticket.riskTier}.`
    : "";
  const userText = [ticketLine, input.draft].filter(Boolean).join("\n\n").slice(0, 7000);

  const res = await fetch(`${guard.normalizedBase}/models/${encodeURIComponent(config.model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: input.system }] },
      contents: [{ role: "user", parts: [{ text: userText }] }],
      generationConfig: { temperature: config.temperature, maxOutputTokens: input.maxTokens, topP: 0.9 },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300).replace(apiKey, "[redacted]");
    throw new Error(`Gemini returned ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  const payload = (await res.json().catch(() => null)) as
    | { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
    | null;
  const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim() ?? "";
  if (!text) throw new Error("Gemini returned an empty completion.");
  return text;
}
