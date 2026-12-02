import { loadModelPlaybook } from "@/lib/sdlc-harness/model-context";
import { loadSkillPlaybookPointers } from "@/lib/sdlc-harness/skill-pointers";
import { and, asc, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { chatMessages } from "@/db/schema";
import { callProvider, type ChatTurn } from "@/lib/ai";
import { recordNoKeyAiCall } from "@/lib/ai-calls";
import { safeErrorCategory } from "@/lib/ai-call-format";
import { resolveKey } from "@/lib/provider-request";
import { buildSystemPrompt, localAnswer } from "@/lib/assistant";
import { getConversationMemory, getMasterPrompt, refreshConversationMemory } from "@/lib/chat-context";
import {
  SESSION_RE,
  ensureChatSession,
  getBotDirective,
  getOwnerId,
  listChatSessions,
} from "@/lib/chat-sessions";
import { requireStaffAccess } from "@/lib/auth/session";
import { providerFamily } from "@/lib/tooling/ai-adapters";
import { resolveAvailableChatTools, runChatToolLoop } from "@/lib/tooling/chat-loop";
import { getGrantedChatToolNamesForRank } from "@/lib/tooling/chat-tool-gates";
import { verifyAndConsumeChatChallenge } from "@/lib/tooling/chat-challenge";
import {
  preferredToolPromptHint,
  suggestChatTools,
  toolSuggestionPromptHint,
  type ChatAvailableTool,
  type ChatSuggestedTool,
} from "@/lib/tooling/chat-tool-suggestions";
import { toolHarnessFlags } from "@/lib/tooling/loop-contract";
import { describeToolOutcomes, type ToolLoopOutcome } from "@/lib/tooling/loop-contract";
import { hasNoToolsDirective } from "@/lib/prompt-layers";
import { getContextPrompt, getWorkspace } from "@/lib/data";
import { collectChatDeepLinkTokens, resolveChatDeepLinks } from "@/lib/chat-deep-links";
import type { ChatVerifiedActions } from "@/lib/chat-inline-actions";
import type { ChatMessageDTO, ChatVerifiedDecision, Workspace } from "@/lib/types";
import { chatDecisionContext } from "@/lib/chat-decision-access";
import { resolveChatDecisions } from "@/lib/chat-decision-actions";
import { PROVIDER_LABEL } from "@/lib/types";

export const dynamic = "force-dynamic";

// Small in-memory limiter so one browser session cannot flood a provider.
const hits = new Map<string, number[]>();
function allowed(session: string): boolean {
  const now = Date.now();
  const recent = (hits.get(session) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 20) {
    hits.set(session, recent);
    return false;
  }
  recent.push(now);
  hits.set(session, recent);
  if (hits.size > 2000) hits.clear();
  return true;
}

function toDTO(
  row: typeof chatMessages.$inferSelect,
  verifiedActions?: ChatVerifiedActions,
  verifiedDecisions?: Record<string, ChatVerifiedDecision>,
): ChatMessageDTO {
  return {
    id: row.id,
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
    source: row.source === "model" ? "model" : row.source === "local" ? "local" : "user",
    sourceLabel: row.sourceLabel,
    createdAt: row.createdAt.toISOString(),
    ...(verifiedActions && Object.keys(verifiedActions).length ? { verifiedActions } : {}),
    ...(verifiedDecisions && Object.keys(verifiedDecisions).length ? { verifiedDecisions } : {}),
  };
}

/**
 * Resolves record-specific markers from live rows for this owner and bot. Only called when a reply
 * actually contains a typed marker; the map is never accepted from a request body.
 */
async function verifiedActionsFor({
  contents,
  workspace,
  agentId,
  ownerId,
}: {
  contents: string[];
  workspace: Workspace;
  agentId: number;
  ownerId: number | null;
}): Promise<Record<number, ChatVerifiedActions>> {
  if (!contents.some((content) => collectChatDeepLinkTokens(content).length > 0)) return {};
  const agent = workspace.agents.find((candidate) => candidate.id === agentId) ?? null;
  const sessions = await listChatSessions(ownerId, agentId);
  const result: Record<number, ChatVerifiedActions> = {};
  contents.forEach((content, index) => {
    result[index] = resolveChatDeepLinks({ content, workspace, sessions, agent });
  });
  return result;
}

/**
 * Loads one conversation and the list the panel switches between. Asking for a key that has no
 * session row yet registers it — that is how the thread written before sessions existed becomes a
 * titled, resumable conversation instead of an orphan.
 */
export async function GET(req: Request) {
  const access = await requireStaffAccess();
  const url = new URL(req.url);
  const agentId = Number(url.searchParams.get("agentId"));
  const sessionId = url.searchParams.get("sessionId") ?? "";
  if (!Number.isInteger(agentId)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (sessionId && !SESSION_RE.test(sessionId)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    const ownerId = await getOwnerId();
    const session = sessionId
      ? await ensureChatSession({ sessionId, agentId, ownerId })
      : null;
    const sessions = await listChatSessions(ownerId, agentId);
    const rows = sessionId
      ? await db
          .select()
          .from(chatMessages)
          .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.agentId, agentId)))
          .orderBy(asc(chatMessages.id))
          .limit(200)
      : [];
    const workspace = await getWorkspace();
    const decisionContext = await chatDecisionContext({
      access, workspace, ownerId, agentId, sessionOwnerId: session?.ownerId,
    });
    const verified = workspace
      ? await verifiedActionsFor({
          contents: rows.map((row) => row.content),
          workspace,
          agentId,
          ownerId,
        })
      : {};
    const decisions = await resolveChatDecisions({
      contents: rows.map((row) => row.content),
      agentId,
      canDecide: decisionContext.canDecide,
    });
    return NextResponse.json({
      session,
      sessions,
      decisionContext,
      messages: rows.map((row, index) => toDTO(row, verified[index], decisions[index])),
    });
  } catch (err) {
    console.error("chat history failed", err);
    return NextResponse.json({ error: "The conversation could not be loaded." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const access = await requireStaffAccess();
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const agentId = Number(body.agentId);
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const visitorName = typeof body.visitorName === "string" ? body.visitorName.trim().slice(0, 80) : "";
  const useToolsRequested = body.useTools === true;
  const preferredToolRaw = typeof body.preferredTool === "string" ? body.preferredTool.trim().slice(0, 40) : "";

  if (!Number.isInteger(agentId) || !SESSION_RE.test(sessionId)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!message) return NextResponse.json({ error: "Type a question first." }, { status: 400 });
  if (message.length > 2000) {
    return NextResponse.json({ error: "That message is too long. Keep it under 2,000 characters." }, { status: 400 });
  }
  if (!allowed(sessionId)) {
    return NextResponse.json({ error: "You're sending messages very quickly. Wait a moment and try again." }, { status: 429 });
  }

  try {
    const ws = await getWorkspace();
    const ownerId = await getOwnerId();
    const agent = ws.agents.find((a) => a.id === agentId);
    if (!agent) return NextResponse.json({ error: "That bot is no longer in the office." }, { status: 404 });

    const session = await ensureChatSession({
      sessionId,
      agentId,
      ownerId,
      firstMessage: message,
    });
    if (session?.archived) {
      return NextResponse.json(
        { error: "This conversation is archived. Restore it to keep talking.", archived: true },
        { status: 409 },
      );
    }
    const decisionContext = await chatDecisionContext({
      access, workspace: ws, ownerId, agentId, sessionOwnerId: session?.ownerId,
    });

    const model = ws.models.find((m) => m.id === agent.modelId) ?? null;

    const history = (
      await db
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.agentId, agentId)))
        .orderBy(desc(chatMessages.id))
        .limit(12)
    ).reverse();

    const recentHistory = history.slice(-8);
    const agedTurns = history.slice(0, Math.max(0, history.length - 8)).map((h) => ({
      role: h.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: h.content,
    }));
    try {
      await refreshConversationMemory(sessionId, agentId, agedTurns);
    } catch (memoryError) {
      console.error("chat memory update failed", memoryError);
    }
    const memory = await getConversationMemory(sessionId, agentId);
    const masterPrompt = await getMasterPrompt();
    // The two editable layers, read fresh on every message so a cleared steer applies immediately.
    const steer = session?.steer ?? "";
    const directive = await getBotDirective(agentId);
    // The shared context and the documents this bot's rank may read, on every model call.
    const contextBlock = await getContextPrompt(ws, agent.rank);

    let reply = "";
    let source: "model" | "local" = "local";
    let sourceLabel = "Local assistant";
    let notice: string | null = null;
    /** Bounded per-call outcomes of this turn; the client shows a line, never the payloads. */
    let toolOutcomes: ToolLoopOutcome[] = [];
    let availableTools: ChatAvailableTool[] = [];
    let suggestedTools: ChatSuggestedTool[] = [];
    let ranToolLoop = false;
    const isCtoChat = agent.rank === "cto";
    const ctoWantsRasqLink = isCtoChat && (/\btest\b/i.test(message) || /\brasq[- ]?ai\b/i.test(message));
    const noToolsActive = hasNoToolsDirective(steer, directive, message);

    if (model && resolveKey(model)) {
      const turns: ChatTurn[] = [
        ...recentHistory.map((h) => ({ role: h.role === "assistant" ? ("assistant" as const) : ("user" as const), content: h.content })),
        { role: "user", content: message },
      ];
      const baseSystemPrompt = buildSystemPrompt(agent, ws, visitorName || undefined, message, memory, masterPrompt, contextBlock, steer, directive, decisionContext, await loadSkillPlaybookPointers(agent.id, agent.rank));

      // Agent chat runs text inference first by default. Tools are advertised only when the user
      // explicitly opts in (`useTools: true`) or confirms a pending one-time challenge token, and
      // never when "no tools" is present in the steer, directive, or user message.
      const flags = toolHarnessFlags(process.env);
      try {
        if (noToolsActive) {
          if (useToolsRequested) {
            notice = 'Tools were skipped because "no tools" is active for this conversation.';
          }
        } else if (flags.harness && flags.aiToolCalls) {
          const isOperatorDirectChat = (agent.rank === "ceo" && agent.isOwner === true) || isCtoChat;
          const rankGrantedToolNames = isOperatorDirectChat
            ? null
            : [...(await getGrantedChatToolNamesForRank(agent.rank))];
          const hasToolPermission = isOperatorDirectChat || (rankGrantedToolNames?.length ?? 0) > 0;
          if (hasToolPermission && providerFamily(model.provider) !== null) {
            availableTools = await resolveAvailableChatTools({
              agentId: agent.id,
              trustTier: isOperatorDirectChat ? "operator_direct" : "standard",
              ...(rankGrantedToolNames ? { grantedToolNames: rankGrantedToolNames } : {}),
            });
          }

          const verifiedChallenge = hasToolPermission
            ? verifyAndConsumeChatChallenge(sessionId, message)
            : null;
          const challengeForBot = verifiedChallenge?.agentId === agent.id ? verifiedChallenge : null;
          const shouldRunTools = availableTools.length > 0 && (useToolsRequested || challengeForBot !== null);
          const preferredTool = availableTools.some((tool) => tool.name === preferredToolRaw) ? preferredToolRaw : "";

          if (shouldRunTools) {
            ranToolLoop = true;
            const toolSystemPrompt = preferredTool
              ? `${baseSystemPrompt}\n${preferredToolPromptHint(preferredTool)}`
              : baseSystemPrompt;
            const loopInput = {
              model,
              systemPrompt: toolSystemPrompt,
              turns,
              sessionId,
              agentId: agent.id,
              agentName: agent.name,
              defaultUserAgent: ws.requestOptions.defaultUserAgent,
              promptComponents: {
                systemChars: toolSystemPrompt.length,
                contextChars: contextBlock.length,
                historyChars: recentHistory.reduce((sum, h) => sum + h.content.length, 0),
                userTurnChars: message.length,
                totalChars: toolSystemPrompt.length + turns.reduce((sum, turn) => sum + turn.content.length, 0),
              },
              trustTier: isOperatorDirectChat ? ("operator_direct" as const) : ("standard" as const),
              verifiedChallenge: challengeForBot,
              ...(rankGrantedToolNames ? { grantedToolNames: rankGrantedToolNames } : {}),
            };
            const loop = await runChatToolLoop(loopInput);
            if (loop.ok) {
              reply = loop.reply;
              toolOutcomes = loop.outcomes;
              source = "model";
              sourceLabel = model.label;
              // A pending approval or an exhausted budget is stated to the user in its own line,
              // separate from the model's answer.
              notice = loop.notice;
            } else if (loop.reason === "provider_error") {
              // Provider failure inside the tool loop falls back to the local assistant.
              throw new Error(loop.notice);
            } else {
              // Tools were unavailable before calling the provider; fall through to plain text inference.
              ranToolLoop = false;
              notice = loop.notice;
            }
          }
        }
        if (source === "local") {
          const textPromptHint = !ranToolLoop && availableTools.length > 0
            ? toolSuggestionPromptHint(availableTools)
            : "";
          const textSystemPrompt = textPromptHint
            ? `${baseSystemPrompt}\n${textPromptHint}`
            : baseSystemPrompt;
          const excerpt = !noToolsActive && !ranToolLoop && !useToolsRequested && !visitorName
            ? await loadModelPlaybook({ message, agent, threadId: sessionId, sessionOwnerId: session?.ownerId,
              staffAgentId: access.mode === "session" ? access.session.agent.id : null })
            : null;
          const textTurns = excerpt ? [...turns.slice(0, -1), { role: "user" as const, content: message + excerpt }] : turns;
          // Character counts per layer, so a large prompt can be traced to the block that grew it.
          // Estimates for diagnostics — token counts come from the provider only.
          const promptComponents = {
            systemChars: textSystemPrompt.length,
            contextChars: contextBlock.length,
            historyChars: recentHistory.reduce((sum, h) => sum + h.content.length, 0),
            userTurnChars: message.length + (excerpt?.length ?? 0),
            totalChars: textSystemPrompt.length + textTurns.reduce((sum, turn) => sum + turn.content.length, 0),
          };
          reply = await callProvider(
            model,
            model.modelId,
            textSystemPrompt,
            textTurns,
            sessionId,
            {
              defaultUserAgent: ws.requestOptions.defaultUserAgent,
              workflow: "chat",
              actorId: agent.id,
              actorName: agent.name,
              promptComponents,
            },
          );
          source = "model";
          sourceLabel = model.label;
          if (!ranToolLoop && availableTools.length > 0) {
            suggestedTools = suggestChatTools({ message, reply, availableTools });
          }
        }
      } catch (err) {
        // Only a category: the provider's own message can echo the request or internal detail.
        console.error(`chat provider call failed (${model.provider}/${model.modelId}: ${safeErrorCategory(err)})`);
        notice = `${model.label} did not respond, so the local assistant answered from the workspace records.`;
      }
    } else if (model) {
      notice = `No ${PROVIDER_LABEL[model.provider]} API key is configured, so the local assistant answered from the workspace records.`;
      // The call never left the building, but the assignment is real, so it is still recorded:
      // a bot pointing at an unreachable model is an operational fact, not a silent no-op.
      void recordNoKeyAiCall({
        provider: model.provider,
        modelId: model.modelId,
        workflow: "chat",
        actorId: agent.id,
        actorName: agent.name,
        promptComponents: { contextChars: contextBlock.length, userTurnChars: message.length },
      });
    } else {
      notice = "No model is assigned to this bot, so the local assistant answered from the workspace records.";
    }

    if (source === "local") reply = localAnswer(message, ws, agent, visitorName || undefined, decisionContext);

    if (ctoWantsRasqLink) {
      const rasqEndpoint = process.env.TOOL_RASQ_AI_ENDPOINT?.trim();
      if (rasqEndpoint) {
        reply = `${reply}\n\nRASQ-AI web apps: ${rasqEndpoint}`;
      }
    }

    const verifiedForReply = collectChatDeepLinkTokens(reply).length
      ? (await verifiedActionsFor({ contents: [reply], workspace: ws, agentId, ownerId }))[0] ?? {}
      : {};
    const decisionForReply = (
      await resolveChatDecisions({ contents: [reply], agentId, canDecide: decisionContext.canDecide })
    )[0] ?? {};
    const saved = await db
      .insert(chatMessages)
      .values([
        { sessionId, agentId, role: "user", content: message, source: "user", sourceLabel: "" },
        { sessionId, agentId, role: "assistant", content: reply, source, sourceLabel },
      ])
      .returning();
    // Bumps the session's last-activity stamp and titles an untitled conversation.
    const current = await ensureChatSession({ sessionId, agentId, ownerId, firstMessage: message });
    const showToolSuggestions = source === "model" && !ranToolLoop && !noToolsActive && availableTools.length > 0;
    return NextResponse.json({
      messages: saved.map((row) =>
        toDTO(row, row.role === "assistant" ? verifiedForReply : undefined, row.role === "assistant" ? decisionForReply : undefined),
      ),
      decisionContext,
      notice,
      session: current,
      // Names, statuses and request ids only. Arguments and results never leave the server.
      tools: toolOutcomes.map((outcome) => ({
        name: outcome.name,
        status: outcome.status,
        ...(outcome.requestId ? { requestId: outcome.requestId } : {}),
        ...(outcome.error ? { error: outcome.error } : {}),
      })),
      toolSummary: describeToolOutcomes(toolOutcomes),
      canUseTools: showToolSuggestions,
      availableTools: showToolSuggestions ? availableTools : [],
      suggestedTools: showToolSuggestions ? suggestedTools : [],
    });
  } catch (err) {
    console.error("chat failed", err);
    return NextResponse.json({ error: "The message could not be sent. Please try again." }, { status: 500 });
  }
}
