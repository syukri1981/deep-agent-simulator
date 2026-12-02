import { loadSkillPlaybookPointers } from "@/lib/sdlc-harness/skill-pointers";
import { and, asc, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { chatMessages, chatSessions } from "@/db/schema";
import { callProvider, type ChatTurn } from "@/lib/ai";
import { recordNoKeyAiCall } from "@/lib/ai-calls";
import { safeErrorCategory } from "@/lib/ai-call-format";
import { resolveKey } from "@/lib/provider-request";
import { buildSystemPrompt, localAnswer } from "@/lib/assistant";
import { getContextPrompt, getWorkspace } from "@/lib/data";
import { getConversationMemory, getMasterPrompt, refreshConversationMemory } from "@/lib/chat-context";
import { getBotDirective } from "@/lib/chat-sessions";
import { getEmployeeOpenTasks } from "@/lib/employee/workstation";
import { getEmployeeSession, EMPLOYEE_CHAT_SESSION_PATTERN } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import type { ChatMessageDTO } from "@/lib/types";

export const dynamic = "force-dynamic";
const MAX_MESSAGE = 2000;
const MAX_BODY_BYTES = 16_384;

// Small in-memory limiter so one employee session cannot flood a provider.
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

/** Employees never see typed markers — their panel renders plain text only. */
const stripMarkers = (value: string) => value.replace(/\[\[[^\]\n]{0,200}\]\]/g, "").replace(/\n{3,}/g, "\n\n").trim();

function toDTO(row: typeof chatMessages.$inferSelect): ChatMessageDTO {
  return {
    id: row.id,
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
    source: row.source === "model" ? "model" : row.source === "local" ? "local" : "user",
    sourceLabel: row.sourceLabel,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Registers the browser's conversation key the first time it is used, bound to this employee.
 * Returns null when the key already exists but belongs to a different principal.
 */
async function ensureEmployeeChatSession({
  sessionId,
  agentId,
  accountId,
  firstMessage = "",
}: {
  sessionId: string;
  agentId: number;
  accountId: number;
  firstMessage?: string;
}) {
  const existing = await db.select().from(chatSessions).where(eq(chatSessions.sessionId, sessionId)).limit(1);
  if (existing[0]) {
    const row = existing[0];
    // Never adopt a staff thread, and never leak another employee's: bind or refuse.
    if (row.employeeAccountId !== accountId || row.agentId !== agentId || row.ownerId !== null) return null;
    if (!row.title) {
      const title = firstMessage.trim().slice(0, 80) || "Conversation with your assistant";
      const [updated] = await db.update(chatSessions).set({ title, updatedAt: new Date() })
        .where(eq(chatSessions.id, row.id)).returning();
      return updated ?? row;
    }
    await db.update(chatSessions).set({ updatedAt: new Date() }).where(eq(chatSessions.id, row.id));
    return row;
  }
  const title = firstMessage.trim().slice(0, 80) || "Conversation with your assistant";
  try {
    const [row] = await db.insert(chatSessions).values({
      sessionId,
      agentId,
      ownerId: null, // invisible to staff /chats by construction
      employeeAccountId: accountId,
      title,
    }).returning();
    return row;
  } catch {
    // Two tabs registering the same new key at once: the loser reads the winner's row.
    const [again] = await db.select().from(chatSessions).where(eq(chatSessions.sessionId, sessionId)).limit(1);
    return again && again.employeeAccountId === accountId ? again : null;
  }
}

export async function GET(req: Request) {
  if (!isEmployeeViewEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  const session = await getEmployeeSession();
  if (!session) return NextResponse.json({ error: "Sign in to the employee view." }, { status: 401 });

  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId") ?? "";
  if (!EMPLOYEE_CHAT_SESSION_PATTERN.test(sessionId)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    const row = await ensureEmployeeChatSession({ sessionId, agentId: session.bot.id, accountId: session.accountId });
    if (!row) return NextResponse.json({ error: "That conversation does not exist." }, { status: 404 });
    const messages = await db.select().from(chatMessages)
      .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.agentId, session.bot.id)))
      .orderBy(asc(chatMessages.id))
      .limit(200);
    return NextResponse.json({ messages: messages.map(toDTO) });
  } catch (err) {
    console.error("employee chat history failed", err);
    return NextResponse.json({ error: "The conversation could not be loaded." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isEmployeeViewEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  const session = await getEmployeeSession();
  if (!session) return NextResponse.json({ error: "Sign in to the employee view." }, { status: 401 });
  if (session.mustChangePassword) {
    return NextResponse.json({ error: "Set your permanent password first." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "That request body is too large." }, { status: 413 });
    }
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!EMPLOYEE_CHAT_SESSION_PATTERN.test(sessionId)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!message) return NextResponse.json({ error: "Type a question first." }, { status: 400 });
  if (message.length > MAX_MESSAGE) {
    return NextResponse.json({ error: `That message is too long. Keep it under ${MAX_MESSAGE.toLocaleString()} characters.` }, { status: 400 });
  }
  if (!allowed(sessionId)) {
    return NextResponse.json({ error: "You're sending messages very quickly. Wait a moment and try again." }, { status: 429 });
  }

  try {
    const ws = await getWorkspace();
    const agent = ws.agents.find((candidate) => candidate.id === session.bot.id);
    if (!agent) {
      return NextResponse.json({ error: "Your assistant is no longer in the office." }, { status: 404 });
    }

    const conversation = await ensureEmployeeChatSession({ sessionId, agentId: agent.id, accountId: session.accountId, firstMessage: message });
    if (!conversation) {
      return NextResponse.json({ error: "That conversation does not exist." }, { status: 404 });
    }

    // Read-only facts about the pair's shared open work, labelled so the model treats them as context.
    const openTasks = await getEmployeeOpenTasks(agent.id);
    const tasksBlock = openTasks.length
      ? [
          "",
          "READ-ONLY FACT — open tasks assigned to you (this assistant), which the employee may ask about. You cannot change them; if asked to update one, say a workspace operator or manager must do it:",
          ...openTasks.map((task) => `- [${task.projectCode}] ${task.title} — ${task.status}, ${task.points} story points`),
        ].join("\n")
      : "";

    const history = (
      await db
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.agentId, agent.id)))
        .orderBy(desc(chatMessages.id))
        .limit(12)
    ).reverse();

    const recentHistory = history.slice(-8);
    const agedTurns = history.slice(0, Math.max(0, history.length - 8)).map((h) => ({
      role: h.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: h.content,
    }));
    try {
      await refreshConversationMemory(sessionId, agent.id, agedTurns);
    } catch (memoryError) {
      console.error("employee chat memory update failed", memoryError);
    }
    const memory = await getConversationMemory(sessionId, agent.id);
    const masterPrompt = await getMasterPrompt();
    // The bot's owner-set directive still shapes its behaviour; employee identity never widens scope.
    const directive = await getBotDirective(agent.id);
    const contextBlock = await getContextPrompt(ws, agent.rank);

    let reply = "";
    let source: "model" | "local" = "local";
    let sourceLabel = "Local assistant";
    let notice: string | null = null;

    const model = ws.models.find((m) => m.id === agent.modelId) ?? null;
    const prompt = buildSystemPrompt(agent, ws, undefined, message, memory, masterPrompt, contextBlock, "", directive, null, await loadSkillPlaybookPointers(agent.id, agent.rank)) + tasksBlock;
    const promptComponents = {
      systemChars: prompt.length,
      contextChars: contextBlock.length,
      historyChars: recentHistory.reduce((sum, h) => sum + h.content.length, 0),
      userTurnChars: message.length,
      totalChars: prompt.length + recentHistory.reduce((sum, h) => sum + h.content.length, message.length),
    };

    if (model && resolveKey(model)) {
      const turns: ChatTurn[] = [
        ...recentHistory.map((h) => ({ role: h.role === "assistant" ? ("assistant" as const) : ("user" as const), content: h.content })),
        { role: "user", content: message },
      ];
      try {
        reply = await callProvider(model, model.modelId, prompt, turns, sessionId, {
          workflow: "employee_chat",
          actorId: agent.id,
          actorName: agent.name,
          promptComponents,
        });
        source = "model";
        sourceLabel = model.label;
      } catch (err) {
        console.error(`employee chat provider call failed (${model.provider}/${model.modelId}: ${safeErrorCategory(err)})`);
        notice = `${model.label} did not respond, so the local assistant answered from the workspace records.`;
      }
    } else if (model) {
      notice = `No API key is configured for your assistant's model, so the local assistant answered from the workspace records.`;
      void recordNoKeyAiCall({
        provider: model.provider,
        modelId: model.modelId,
        workflow: "employee_chat",
        actorId: agent.id,
        actorName: agent.name,
        promptComponents: { contextChars: contextBlock.length, userTurnChars: message.length },
      });
    } else {
      notice = "No model is assigned to your assistant, so the local assistant answered from the workspace records.";
    }

    if (source === "local") reply = localAnswer(message, ws, agent, undefined, null);
    reply = stripMarkers(reply);
    if (!reply) reply = "I don't know yet — ask me about your projects, tasks, meetings or the office.";

    const saved = await db
      .insert(chatMessages)
      .values([
        { sessionId, agentId: agent.id, role: "user", content: message, source: "user", sourceLabel: "" },
        { sessionId, agentId: agent.id, role: "assistant", content: reply, source, sourceLabel },
      ])
      .returning();
    const current = await ensureEmployeeChatSession({ sessionId, agentId: agent.id, accountId: session.accountId, firstMessage: message });

    return NextResponse.json({ messages: saved.map(toDTO), notice, session: current ? { sessionId: current.sessionId, title: current.title } : null });
  } catch (err) {
    console.error("employee chat failed", err);
    return NextResponse.json({ error: "The message could not be sent. Please try again." }, { status: 500 });
  }
}
