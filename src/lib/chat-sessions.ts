import { and, asc, count, desc, eq, like, max } from "drizzle-orm";
import { db } from "@/db";
import { agents, assistantSettings, chatMessages, chatSessions } from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import { DIRECTIVE_MAX, STEER_MAX, cleanSteerText, steerRejection, titleFromMessage } from "@/lib/prompt-layers";
import type { ChatSessionDTO } from "@/lib/types";

/** The same shape the chat endpoint accepts, so a listed session can always be resumed. */
export const SESSION_RE = /^[A-Za-z0-9_-]{8,64}$/;

const DIRECTIVE_PREFIX = "bot_directive:";
const directiveKey = (agentId: number) => `${DIRECTIVE_PREFIX}${agentId}`;

type SessionRow = typeof chatSessions.$inferSelect;

function toDTO(row: SessionRow, agentName: string, messageCount = 0, lastActivityAt: Date | null = null): ChatSessionDTO {
  return {
    sessionId: row.sessionId,
    agentId: row.agentId,
    agentName,
    ownerId: row.ownerId,
    title: row.title,
    steer: row.steer,
    archived: row.archivedAt !== null,
    messageCount,
    lastActivityAt: lastActivityAt ? lastActivityAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The CEO is the owner of the office, so the CEO bot is the owner of every conversation. */
export async function getOwnerId(): Promise<number | null> {
  await ensureSeed();
  const [row] = await db.select({ id: agents.id }).from(agents).where(eq(agents.isOwner, true)).limit(1);
  return row?.id ?? null;
}

async function agentName(agentId: number): Promise<string> {
  const [row] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, agentId)).limit(1);
  return row?.name ?? "this bot";
}

/**
 * The sessions of one owner, newest activity first, with the message count and last activity joined
 * in. Archived conversations are included and marked, so one list can show both tabs.
 */
export async function listChatSessions(ownerId: number | null, agentId?: number): Promise<ChatSessionDTO[]> {
  await ensureSeed();
  const where = agentId === undefined
    ? ownerId === null ? undefined : eq(chatSessions.ownerId, ownerId)
    : ownerId === null
      ? eq(chatSessions.agentId, agentId)
      : and(eq(chatSessions.ownerId, ownerId), eq(chatSessions.agentId, agentId));

  const rows = await db
    .select({
      session: chatSessions,
      name: agents.name,
      messages: count(chatMessages.id),
      last: max(chatMessages.createdAt),
    })
    .from(chatSessions)
    .innerJoin(agents, eq(agents.id, chatSessions.agentId))
    .leftJoin(chatMessages, and(eq(chatMessages.sessionId, chatSessions.sessionId), eq(chatMessages.agentId, chatSessions.agentId)))
    .where(where)
    .groupBy(chatSessions.id)
    .orderBy(desc(max(chatMessages.createdAt)), desc(chatSessions.updatedAt));

  return rows.map((row) =>
    toDTO(row.session, row.name, Number(row.messages ?? 0), row.last ? new Date(Number(row.last)) : null),
  );
}

export async function getChatSession(sessionId: string): Promise<ChatSessionDTO | null> {
  if (!SESSION_RE.test(sessionId)) return null;
  const [row] = await db
    .select({ session: chatSessions, name: agents.name })
    .from(chatSessions)
    .innerJoin(agents, eq(agents.id, chatSessions.agentId))
    .where(eq(chatSessions.sessionId, sessionId))
    .limit(1);
  if (!row) return null;
  const [stats] = await db
    .select({ messages: count(chatMessages.id), last: max(chatMessages.createdAt) })
    .from(chatMessages)
    .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.agentId, row.session.agentId)));
  return toDTO(row.session, row.name, Number(stats?.messages ?? 0), stats?.last ? new Date(Number(stats.last)) : null);
}

/**
 * Registers a conversation the first time the browser touches it. This is also how the older
 * thread (written before sessions existed) is adopted: it keeps its key and gets titled from its
 * first message, so it shows up in the list and can be resumed, renamed and archived like any other.
 */
export async function ensureChatSession({
  sessionId,
  agentId,
  ownerId,
  firstMessage = "",
}: {
  sessionId: string;
  agentId: number;
  ownerId: number | null;
  firstMessage?: string;
}): Promise<ChatSessionDTO | null> {
  if (!SESSION_RE.test(sessionId)) return null;
  await ensureSeed();

  const existing = await db.select().from(chatSessions).where(eq(chatSessions.sessionId, sessionId)).limit(1);
  if (existing[0]) {
    const row = existing[0];
    const patch: Partial<typeof chatSessions.$inferInsert> = { updatedAt: new Date() };
    if (!row.title) patch.title = await deriveTitle(sessionId, row.agentId, firstMessage);
    const [updated] = Object.keys(patch).length > 1
      ? await db.update(chatSessions).set(patch).where(eq(chatSessions.id, row.id)).returning()
      : [row];
    const name = await agentName(row.agentId);
    const session = await getChatSession(updated.sessionId);
    return session ?? toDTO(updated, name);
  }

  const title = await deriveTitle(sessionId, agentId, firstMessage);
  const name = await agentName(agentId);
  try {
    const [row] = await db
      .insert(chatSessions)
      .values({ sessionId, agentId, ownerId, title })
      .returning();
    return toDTO(row, name);
  } catch {
    // Two tabs opening the same new conversation at once: the loser just reads the winner's row.
    const again = await db.select().from(chatSessions).where(eq(chatSessions.sessionId, sessionId)).limit(1);
    return again[0] ? toDTO(again[0], await agentName(again[0].agentId)) : null;
  }
}

/** The title is the first thing the user actually asked, not a generated summary. */
async function deriveTitle(sessionId: string, agentId: number, firstMessage: string): Promise<string> {
  const fallback = `Conversation with ${await agentName(agentId)}`;
  const [row] = await db
    .select({ content: chatMessages.content })
    .from(chatMessages)
    .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.agentId, agentId), eq(chatMessages.role, "user")))
    .orderBy(asc(chatMessages.id))
    .limit(1);
  return titleFromMessage(row?.content ?? firstMessage, fallback);
}

export async function renameChatSession(sessionId: string, title: string): Promise<{ ok: true; session: ChatSessionDTO } | { ok: false; error: string }> {
  const clean = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  if (!clean) return { ok: false, error: "Give the conversation a name first." };
  if (clean.length > 80) return { ok: false, error: "Keep the name under 80 characters." };
  const [row] = await db
    .update(chatSessions)
    .set({ title: clean, updatedAt: new Date() })
    .where(eq(chatSessions.sessionId, sessionId))
    .returning();
  if (!row) return { ok: false, error: "That conversation is no longer in the office." };
  const session = await getChatSession(sessionId);
  return session ? { ok: true, session } : { ok: false, error: "That conversation is no longer in the office." };
}

/** Archive, never delete: the row and every message stay, the list just stops showing it. */
export async function setChatSessionArchived(
  sessionId: string,
  archived: boolean,
): Promise<{ ok: true; session: ChatSessionDTO } | { ok: false; error: string }> {
  const [row] = await db
    .update(chatSessions)
    .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
    .where(eq(chatSessions.sessionId, sessionId))
    .returning();
  if (!row) return { ok: false, error: "That conversation is no longer in the office." };
  const session = await getChatSession(sessionId);
  return session ? { ok: true, session } : { ok: false, error: "That conversation is no longer in the office." };
}

/**
 * Saves "how this conversation should go". An empty string clears it, and because the chat
 * endpoint reads the steer from this row on every message, clearing it applies to the next reply.
 */
export async function setChatSessionSteer(
  sessionId: string,
  steer: string,
): Promise<{ ok: true; session: ChatSessionDTO } | { ok: false; error: string; field?: string }> {
  const clean = cleanSteerText(steer);
  const rejection = steerRejection(clean, STEER_MAX);
  if (rejection) return { ok: false, error: rejection, field: "steer" };
  const [row] = await db
    .update(chatSessions)
    .set({ steer: clean, updatedAt: new Date() })
    .where(eq(chatSessions.sessionId, sessionId))
    .returning();
  if (!row) return { ok: false, error: "That conversation is no longer in the office." };
  const session = await getChatSession(sessionId);
  return session ? { ok: true, session } : { ok: false, error: "That conversation is no longer in the office." };
}

/** The CEO's standing directive for one bot, stored in `assistant_settings`. */
export async function getBotDirective(agentId: number): Promise<string> {
  await ensureSeed();
  const [row] = await db
    .select({ value: assistantSettings.value })
    .from(assistantSettings)
    .where(eq(assistantSettings.key, directiveKey(agentId)))
    .limit(1);
  return row?.value ?? "";
}

/** Every directive, keyed by bot, for the agents console. */
export async function getBotDirectives(): Promise<Record<number, string>> {
  await ensureSeed();
  const rows = await db
    .select({ key: assistantSettings.key, value: assistantSettings.value })
    .from(assistantSettings)
    .where(like(assistantSettings.key, `${DIRECTIVE_PREFIX}%`));
  const out: Record<number, string> = {};
  for (const row of rows) {
    const id = Number(row.key.slice(DIRECTIVE_PREFIX.length));
    if (Number.isInteger(id) && row.value) out[id] = row.value;
  }
  return out;
}

export async function saveBotDirective(
  agentId: number,
  directive: string,
): Promise<{ ok: true; value: string } | { ok: false; error: string; field?: string }> {
  const clean = cleanSteerText(directive);
  const rejection = steerRejection(clean, DIRECTIVE_MAX);
  if (rejection) return { ok: false, error: rejection, field: "directive" };
  const [bot] = await db.select({ id: agents.id }).from(agents).where(eq(agents.id, agentId)).limit(1);
  if (!bot) return { ok: false, error: "That bot is no longer in the office." };
  if (!clean) {
    await db.delete(assistantSettings).where(eq(assistantSettings.key, directiveKey(agentId)));
    return { ok: true, value: "" };
  }
  await db
    .insert(assistantSettings)
    .values({ key: directiveKey(agentId), value: clean, updatedAt: new Date() })
    .onConflictDoUpdate({ target: assistantSettings.key, set: { value: clean, updatedAt: new Date() } });
  return { ok: true, value: clean };
}
