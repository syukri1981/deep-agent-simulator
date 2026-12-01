import "server-only";
import { randomUUID } from "node:crypto";
import type { ModelDTO } from "@/lib/types";
import { callProviderTurn, toolExchangeEntries, type ChatTurn, type ProviderTranscriptContent, type ProviderTranscriptMessage } from "@/lib/ai";
import type { AiCallPromptComponents } from "@/lib/ai-call-format";
import { advertisedTool, providerFamily, type AdvertisedTool, type ToolResultForProvider } from "./ai-adapters";
import { isKnownToolSource, type ToolPrincipal } from "./policy";
import { decide } from "./policy";
import { listTools } from "./registry";
import { canonicalJson, type JsonSchema, type RegisteredToolEntry } from "./contracts";
import { issueChatChallenge, type VerifiedChatChallenge } from "./chat-challenge";
import { registerPendingApprovalChat } from "./approval-chat-resume";
import { connectInProcessMcpClient, type InProcessMcpClient } from "./mcp-client";
import type { ChatAvailableTool } from "./chat-tool-suggestions";
import {
  MAX_PROVIDER_ROUNDS,
  MAX_TOOL_CALLS_PER_TURN,
  MAX_TOOL_RESULT_BYTES,
  budgetExceededNotice,
  pendingApprovalNotice,
  toolHarnessFlags,
  type ToolLoopOutcome,
} from "./loop-contract";

/**
 * The bounded provider/tool loop for one chat message (M2).
 *
 * Guarantees, all enforced here rather than by prompt wording:
 *   - Tools are advertised only when `TOOL_HARNESS_ENABLED=1` **and** `AI_TOOL_CALLS_ENABLED=1`
 *     and the provider speaks a supported wire format. Otherwise this module is never called.
 *   - A tool is only offered if the static policy allows it *and* it is risk `read`, or it is a
 *     mutation the policy allows behind approval. Denied capabilities are never advertised.
 *   - The principal is the bot loaded by the route from the database. Nothing from the model
 *     (name, id, source, session) is ever copied into a request.
 *   - At most `MAX_PROVIDER_ROUNDS` provider requests and `MAX_TOOL_CALLS_PER_TURN` tool calls.
 *     A budget that runs out returns a readable sentence, never an open-ended retry.
 *   - A malformed native call is refused in memory: it becomes a `failed` outcome, is reported
 *     back to the model as an error result where the turn has results to send, is never executed
 *     and is never persisted as a tool request (there is no request id to attach). Prose is never
 *     parsed into a call.
 *   - A mutation becomes `awaiting_approval`. The turn tells the user what is pending; the model
 *     turn is *not* resumed after a human approves.
 */

/** A fixed sentence: a provider failure never repeats the provider's own text. */
const PROVIDER_FAILURE_NOTICE =
  "Tool calling stopped because the provider did not respond; the answer is incomplete.";

export interface ChatToolLoopSuccess {
  ok: true;
  /** Assistant text for the final round. */
  reply: string;
  /** A readable sentence about approvals or budget limits, when there is one. */
  notice: string | null;
  outcomes: ToolLoopOutcome[];
  /** Provider calls made, including the final text-only round. */
  rounds: number;
}

export type ChatToolLoopFailureReason =
  | "disabled"
  | "unsupported_provider"
  | "no_tools"
  | "mcp_error"
  | "provider_error";

export interface ChatToolLoopFailure {
  ok: false;
  /** Bounded message for the user; the provider's own error is not repeated verbatim. */
  notice: string;
  reason: ChatToolLoopFailureReason;
  outcomes: ToolLoopOutcome[];
}

export type ChatToolLoopResult = ChatToolLoopSuccess | ChatToolLoopFailure;

/**
 * Resolves the tools an agent can actually invoke in chat without opening an MCP session.
 * Used after text-first inference to decide whether tool suggestions should be offered.
 */
export async function resolveAvailableChatTools(input: {
  agentId: number;
  trustTier?: ToolPrincipal["trustTier"];
  grantedToolNames?: readonly string[];
}): Promise<ChatAvailableTool[]> {
  const flags = toolHarnessFlags(process.env);
  if (!flags.harness || !flags.aiToolCalls) return [];

  const principal: ToolPrincipal = {
    agentId: input.agentId,
    source: "ai",
    ...(input.trustTier ? { trustTier: input.trustTier } : {}),
  };
  const grantedSet = input.grantedToolNames ? new Set(input.grantedToolNames) : null;
  const available: ChatAvailableTool[] = [];

  for (const tool of listTools()) {
    if (grantedSet && !grantedSet.has(tool.name)) continue;
    const decision = decide(tool, principal, {});
    if (!decision.allowed) continue;
    if (tool.authorize) {
      const verdict = await tool.authorize(undefined, principal).catch(() => ({ ok: false as const, reason: "unavailable" }));
      if (!verdict.ok) continue;
    }
    const candidate = advertisedTool({
      name: tool.name,
      description: tool.description,
      inputJsonSchema: tool.inputJsonSchema,
    });
    if (!candidate) continue;
    available.push({
      name: tool.name,
      capability: tool.capability,
      risk: tool.risk,
      description: candidate.description,
    });
  }
  return available;
}

/**
 * The tools this bot may be offered at all.
 *
 * A tool is advertised only when the static policy allows it **and** its own authorization
 * predicate accepts this principal at the principal level (`args === undefined`). Tools the bot
 * could never actually run are therefore never dangled in front of the model.
 */
export async function advertiseToolsFor(principal: ToolPrincipal): Promise<AdvertisedTool[]> {
  const advertised: AdvertisedTool[] = [];
  for (const tool of listTools()) {
    const decision = decide(tool, principal, {});
    if (!decision.allowed) continue;
    if (tool.authorize) {
      const verdict = await tool.authorize(undefined, principal).catch(() => ({ ok: false as const, reason: "unavailable" }));
      if (!verdict.ok) continue;
    }
    // Approval-gated mutations are advertised too: the model may ask, the human decides.
    const candidate = advertisedTool({
      name: tool.name,
      description: tool.description,
      inputJsonSchema: tool.inputJsonSchema,
    });
    if (candidate) advertised.push(candidate);
  }
  return advertised;
}

/** A bounded JSON body for one tool result, so one call cannot exhaust the model's context. */
function resultContent(payload: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(payload);
  } catch {
    text = JSON.stringify({ error: "The tool result could not be serialised." });
  }
  if (typeof text !== "string") text = JSON.stringify({ error: "The tool returned no JSON result." });
  if (Buffer.byteLength(text, "utf8") <= MAX_TOOL_RESULT_BYTES) return text;
  return JSON.stringify({ truncated: true, note: `Result exceeded ${MAX_TOOL_RESULT_BYTES} bytes and was cut.` });
}

export interface RunChatToolLoopInput {
  model: ModelDTO;
  systemPrompt: string;
  turns: ChatTurn[];
  sessionId: string;
  agentId: number;
  agentName: string;
  defaultUserAgent?: string;
  promptComponents?: AiCallPromptComponents | null;
  /** Server-derived trust tier for owner-CEO direct chat. */
  trustTier?: ToolPrincipal["trustTier"];
  /** A consumed single-use token, bound to one bot, tool version and exact argument object. */
  verifiedChallenge?: VerifiedChatChallenge | null;
  /**
   * Tool names granted to this chat by the configurable chat tool gate. These tools get the same
   * challenge-token guardrail as operator-direct chat, without granting blanket operator-direct access.
   */
  grantedToolNames?: readonly string[];
  /** Injected for tests; production always uses the real provider call. */
  callTurn?: typeof callProviderTurn;
  /** Budget override, used by probes only. */
  budget?: { rounds?: number; calls?: number };
}

/**
 * Run the loop. Returns either the final assistant text plus a notice, or a bounded failure the
 * chat route turns into a local-assistant answer.
 */
export async function runChatToolLoop(input: RunChatToolLoopInput): Promise<ChatToolLoopResult> {
  const flags = toolHarnessFlags(process.env);
  if (!flags.harness || !flags.aiToolCalls) {
    return { ok: false, reason: "disabled", notice: "Tool calling is disabled for this workspace.", outcomes: [] };
  }
  const family = providerFamily(input.model.provider);
  if (!family) {
    return { ok: false, reason: "unsupported_provider", notice: `${input.model.label} does not support native tool calls, so this bot answered without tools.`, outcomes: [] };
  }

  const principal: ToolPrincipal = {
    agentId: input.agentId,
    source: "ai",
    ...(input.trustTier ? { trustTier: input.trustTier } : {}),
  };
  const turnId = randomUUID().replace(/-/g, "").slice(0, 24);
  const grantedToolNames = input.grantedToolNames ? new Set(input.grantedToolNames) : undefined;
  const verifiedChallenge = input.verifiedChallenge?.agentId === input.agentId ? input.verifiedChallenge : null;

  let mcp: InProcessMcpClient;
  try {
    mcp = await connectInProcessMcpClient({
      principal,
      allowedToolNames: grantedToolNames,
      turnId,
      directChallenge: verifiedChallenge,
    });
  } catch {
    return { ok: false, reason: "mcp_error", notice: "The MCP tool session could not be opened; no tool ran.", outcomes: [] };
  }

  try {
    const catalog = await mcp.client.listTools();
    const tools = catalog.tools
      .map((tool) => advertisedTool({
        name: tool.name,
        description: tool.description ?? "",
        inputJsonSchema: tool.inputSchema as JsonSchema,
      }))
      .filter((tool): tool is AdvertisedTool => tool !== null);
    if (!tools.length) {
      return { ok: false, reason: "no_tools", notice: "No tool capability is enabled for this workspace.", outcomes: [] };
    }
    return await runConnectedChatToolLoop({
      input,
      principal,
      mcp,
      tools,
      grantedToolNames: new Set(grantedToolNames ?? []),
      verifiedChallenge,
    });
  } catch {
    return { ok: false, reason: "mcp_error", notice: "The MCP tool session stopped safely; no additional tool ran.", outcomes: [] };
  } finally {
    await mcp.close().catch(() => undefined);
  }
}

async function runConnectedChatToolLoop(input: {
  input: RunChatToolLoopInput;
  principal: ToolPrincipal;
  mcp: InProcessMcpClient;
  tools: AdvertisedTool[];
  grantedToolNames: ReadonlySet<string>;
  verifiedChallenge: VerifiedChatChallenge | null;
}): Promise<ChatToolLoopResult> {
  const { input: loopInput, principal, mcp, tools, grantedToolNames, verifiedChallenge } = input;
  const rounds = Math.max(1, Math.min(loopInput.budget?.rounds ?? MAX_PROVIDER_ROUNDS, MAX_PROVIDER_ROUNDS));
  const callBudget = Math.max(1, Math.min(loopInput.budget?.calls ?? MAX_TOOL_CALLS_PER_TURN, MAX_TOOL_CALLS_PER_TURN));
  const callTurn = loopInput.callTurn ?? callProviderTurn;
  const outcomes: ToolLoopOutcome[] = [];
  const extraMessages: ProviderTranscriptMessage[] = [];
  const extraContents: ProviderTranscriptContent[] = [];
  let toolCalls = 0;
  let text = "";
  let roundsUsed = 0;

  for (let round = 0; round < rounds; round++) {
    roundsUsed = round + 1;
    let result: Awaited<ReturnType<typeof callTurn>>;
    try {
      result = await callTurn({
        target: loopInput.model,
        modelId: loopInput.model.modelId,
        system: loopInput.systemPrompt,
        turns: loopInput.turns,
        sessionId: loopInput.sessionId,
        tools,
        extraMessages: extraMessages.length ? extraMessages : undefined,
        extraContents: extraContents.length ? extraContents : undefined,
        options: {
          defaultUserAgent: loopInput.defaultUserAgent,
          workflow: "chat",
          actorId: loopInput.agentId,
          actorName: loopInput.agentName,
          promptComponents: loopInput.promptComponents,
        },
      });
    } catch {
      // The provider's own error text is never repeated to the user or the log: it can echo the
      // request, internal detail or a secret. `ProviderCallError.responseBody` stays available to
      // opt-in telemetry only.
      return {
        ok: false,
        reason: "provider_error",
        notice: PROVIDER_FAILURE_NOTICE,
        outcomes,
      };
    }

    if (result.text) text = result.text;
    // Malformed calls are refused here, before any handler sees them.
    for (const malformed of result.turn.calls.filter((c) => !c.ok)) {
      if (!malformed.ok) outcomes.push({ name: malformed.name || "unknown", status: "failed", error: malformed.error });
    }
    if (!result.calls.length) {
      // No native tool call this round: the text is the answer, even if it looks like JSON.
      return {
        ok: true,
        reply: text,
        notice: outcomes.some((o) => o.status === "awaiting_approval" || o.status === "pending")
          ? pendingSummaryNotice(outcomes)
          : null,
        outcomes,
        rounds: roundsUsed,
      };
    }

    const resultsForProvider: ToolResultForProvider[] = [];
    let budgetBlocked = false;
    for (const call of result.calls) {
      if (toolCalls >= callBudget) {
        budgetBlocked = true;
        break;
      }
      toolCalls += 1;
      const outcome = await runOneCall({
        call,
        principal,
        mcp,
        sessionId: loopInput.sessionId,
        outcomes,
        grantedToolNames,
        verifiedChallenge,
      });
      resultsForProvider.push({
        callId: call.callId,
        name: call.name,
        content: resultContent(outcome.payload),
        isError: outcome.isError,
      });
    }

    if (budgetBlocked) {
      outcomes.push({ name: "budget", status: "failed", error: budgetExceededNotice("calls") });
      return {
        ok: true,
        reply: `${text ? `${text}\n\n` : ""}${budgetExceededNotice("calls")}`.trim(),
        notice: budgetExceededNotice("calls"),
        outcomes,
        rounds: roundsUsed,
      };
    }

    // Feed the calls and their outcomes back to the same conversation. `toolExchangeEntries`
    // delegates to `formatToolExchange` in `ai-adapters.ts`, so each provider's wire shape is
    // defined in exactly one module and the loop never re-implements it.
    const exchange = toolExchangeEntries(loopInput.model.provider, { text, calls: result.calls }, resultsForProvider);
    extraMessages.push(...exchange.messages);
    extraContents.push(...exchange.contents);
    if (round === rounds - 1) {
      // The last permitted round only allowed provider requests; there is no room for another.
      return {
        ok: true,
        reply: `${text ? `${text}\n\n` : ""}${budgetExceededNotice("rounds")}`.trim(),
        notice: budgetExceededNotice("rounds"),
        outcomes,
        rounds: roundsUsed,
      };
    }
  }

  return {
    ok: true,
    reply: text || budgetExceededNotice("rounds"),
    notice: budgetExceededNotice("rounds"),
    outcomes,
    rounds: roundsUsed,
  };
}

function pendingSummaryNotice(outcomes: ToolLoopOutcome[]): string {
  const pending = outcomes.find((o) => o.status === "awaiting_approval" || o.status === "pending");
  if (!pending) return "";
  return pendingApprovalNotice(
    `${pending.name} is waiting for the workspace operator.`,
    pending.requestId ?? "",
    Boolean(pending.approvalEmailSent || pending.approvalTelegramSent),
  );
}

/**
 * Submit one call through the orchestrator and report a bounded outcome.
 *
 * A read runs inline (the orchestrator executes it). A mutation is persisted as
 * `awaiting_approval` and returns a `pending_approval` payload to the model; the request is then
 * mailed to the configured approvers.
 */
function mcpResponsePayload(response: Awaited<ReturnType<InProcessMcpClient["client"]["callTool"]>>): Record<string, unknown> {
  const structured = response.structuredContent;
  if (structured !== null && typeof structured === "object" && !Array.isArray(structured)) {
    return structured as Record<string, unknown>;
  }
  const contentBlocks = Array.isArray(response.content) ? response.content : [];
  const textBlock = contentBlocks
    .map((item) => item !== null && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {})
    .find((item) => item.type === "text");
  const text = textBlock?.text;
  if (typeof text === "string") {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // The fixed fallback below never forwards arbitrary MCP prose as a successful result.
    }
  }
  return { status: "error", error: "The MCP tool returned an invalid result." };
}

function challengeMatchesCall(
  challenge: VerifiedChatChallenge | null,
  principal: ToolPrincipal,
  tool: RegisteredToolEntry,
  args: unknown,
): boolean {
  if (!challenge || challenge.agentId !== principal.agentId || challenge.toolName !== tool.name || challenge.toolVersion !== tool.version) {
    return false;
  }
  try {
    return canonicalJson(challenge.args) === canonicalJson(args);
  } catch {
    return false;
  }
}

/** Submit one native provider call through the bot's MCP client and the shared orchestrator. */
async function runOneCall(input: {
  call: { callId: string; name: string; arguments: unknown };
  principal: ToolPrincipal;
  mcp: InProcessMcpClient;
  sessionId: string;
  outcomes: ToolLoopOutcome[];
  grantedToolNames: ReadonlySet<string>;
  verifiedChallenge: VerifiedChatChallenge | null;
}): Promise<{ payload: unknown; isError: boolean }> {
  const { call, principal, mcp, sessionId, outcomes, grantedToolNames, verifiedChallenge } = input;
  const tool = listTools().find((entry) => entry.name === call.name);
  if (!tool) {
    outcomes.push({ name: call.name, status: "denied", error: "That tool is not registered." });
    return { payload: { status: "error", error: "That tool is not registered." }, isError: true };
  }
  if (!isKnownToolSource(principal.source)) {
    return { payload: { status: "error", error: "The caller source is not valid." }, isError: true };
  }
  if (call.arguments === null || typeof call.arguments !== "object" || Array.isArray(call.arguments)) {
    outcomes.push({ name: call.name, status: "failed", error: "Invalid argument: expected a JSON object." });
    return { payload: { status: "error", error: "Invalid argument: expected a JSON object." }, isError: true };
  }

  const isDirectForTool = principal.trustTier === "operator_direct" || grantedToolNames.has(call.name);
  const exactChallenge = challengeMatchesCall(verifiedChallenge, principal, tool, call.arguments);
  if (isDirectForTool && tool.risk !== "read" && !exactChallenge) {
    const { token } = issueChatChallenge({
      chatSessionId: sessionId,
      agentId: principal.agentId ?? 0,
      toolName: tool.name,
      toolVersion: tool.version,
      args: call.arguments,
    });
    outcomes.push({ name: call.name, status: "awaiting_approval" });
    return {
      payload: {
        status: "confirmation_required",
        token,
        message: `EXECUTION_PAUSED: Ask the user to paste confirmation token ${token} to execute ${tool.name}.`,
      },
      isError: false,
    };
  }

  let response: Awaited<ReturnType<InProcessMcpClient["client"]["callTool"]>>;
  try {
    response = await mcp.client.callTool({
      name: call.name,
      arguments: call.arguments as Record<string, unknown>,
    });
  } catch {
    outcomes.push({ name: call.name, status: "failed", error: "The MCP tool request could not be completed." });
    return { payload: { status: "error", error: "The MCP tool request could not be completed." }, isError: true };
  }

  const payload = mcpResponsePayload(response);
  const status = typeof payload.status === "string" ? payload.status : "error";
  const requestId = typeof payload.requestId === "string" ? payload.requestId : undefined;
  if (status === "awaiting_approval") {
    if (requestId && principal.agentId !== null) {
      registerPendingApprovalChat({ requestId, sessionId, agentId: principal.agentId });
    }
    outcomes.push({
      name: call.name,
      status: "awaiting_approval",
      ...(requestId ? { requestId } : {}),
      approvalEmailSent: payload.approvalEmailSent === true,
      approvalTelegramSent: payload.approvalTelegramSent === true,
    });
    return {
      payload: {
        status: "pending_approval",
        ...(requestId ? { requestId } : {}),
        summary: "awaiting operator approval — nothing has run",
      },
      isError: false,
    };
  }

  if (status === "succeeded") {
    outcomes.push({ name: call.name, status: "succeeded", ...(requestId ? { requestId } : {}) });
    return { payload: { status: "succeeded", result: payload.result ?? null }, isError: false };
  }

  const error = typeof payload.error === "string" ? payload.error.slice(0, 300) : `The tool did not finish (${status}).`;
  outcomes.push({
    name: call.name,
    status: status === "denied" ? "denied" : "failed",
    ...(requestId ? { requestId } : {}),
    error,
  });
  return { payload: { status: "error", error }, isError: response.isError === true || status !== "succeeded" };
}

export type { ToolLoopOutcome, RegisteredToolEntry };
