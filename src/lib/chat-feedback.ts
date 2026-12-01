import "server-only";

import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { chatFeedback, chatMessages, chatSessions } from "@/db/schema";
import {
  CHAT_FEEDBACK_MAX_EVENTS_PER_MESSAGE,
  CHAT_FEEDBACK_MAX_ROWS,
  chatFeedbackCutoff,
  buildChatFeedbackSummary,
  emptyChatFeedbackSummary,
  type ChatFeedbackInputDTO,
  type ChatFeedbackSummaryDTO,
} from "./chat-feedback-format";

/** Append-only write. Identity, ownership and the message itself are all resolved on the server. */
export async function recordChatFeedback(
  input: ChatFeedbackInputDTO,
  ownerId: number | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (ownerId === null) return { ok: false, error: "No workspace owner is available." };

  const [message] = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.id, input.messageId))
    .limit(1);
  if (!message || message.role !== "assistant" || message.sessionId !== input.sessionId) {
    return { ok: false, error: "That reply is not in this conversation." };
  }

  const [session] = await db
    .select()
    .from(chatSessions)
    .where(eq(chatSessions.sessionId, input.sessionId))
    .limit(1);
  if (!session || session.ownerId !== ownerId || session.agentId !== message.agentId) {
    return { ok: false, error: "That conversation does not belong to this workspace owner." };
  }
  if (session.archivedAt) return { ok: false, error: "Archived conversations are read-only." };

  const [count] = await db
    .select({ n: sql<number>`count(*)` })
    .from(chatFeedback)
    .where(and(eq(chatFeedback.sessionId, input.sessionId), eq(chatFeedback.messageId, input.messageId)));
  if (Number(count?.n ?? 0) >= CHAT_FEEDBACK_MAX_EVENTS_PER_MESSAGE) {
    return { ok: false, error: "This reply already has enough feedback." };
  }

  await db.insert(chatFeedback).values({
    sessionId: input.sessionId,
    agentId: message.agentId,
    messageId: message.id,
    ownerId,
    kind: input.kind,
    targetKind: input.targetKind,
    targetRef: input.targetRef,
  });
  return { ok: true };
}

/** Owner-scoped aggregate over a bounded number of active events. No per-row queries. */
export async function getChatFeedbackSummary(ownerId: number | null, now = new Date()): Promise<ChatFeedbackSummaryDTO> {
  if (ownerId === null) return emptyChatFeedbackSummary();
  const cutoff = chatFeedbackCutoff(undefined, now);
  const rows = await db
    .select({
      messageId: chatFeedback.messageId,
      kind: chatFeedback.kind,
      targetKind: chatFeedback.targetKind,
      targetRef: chatFeedback.targetRef,
      createdAt: chatFeedback.createdAt,
    })
    .from(chatFeedback)
    .where(and(eq(chatFeedback.ownerId, ownerId), isNull(chatFeedback.archivedAt)))
    .orderBy(desc(chatFeedback.id))
    .limit(CHAT_FEEDBACK_MAX_ROWS);

  const [totals] = await db
    .select({
      active: sql<number>`count(*)`,
      old: sql<number>`sum(case when ${chatFeedback.createdAt} < ${cutoff.getTime()} then 1 else 0 end)`,
    })
    .from(chatFeedback)
    .where(and(eq(chatFeedback.ownerId, ownerId), isNull(chatFeedback.archivedAt)));

  // The bounded slice holds the newest events; flip it back for latest-vote derivation.
  return buildChatFeedbackSummary([...rows].reverse(), {
    now,
    truncated: Number(totals?.active ?? 0) > rows.length,
    candidates: Number(totals?.old ?? 0),
  });
}

/** Marks old events archived in bounded chunks. Never updates a vote and never deletes a row. */
export async function archiveChatFeedbackBefore(cutoff: Date, chunkSize = 500): Promise<number> {
  let hidden = 0;
  for (;;) {
    const rows = await db
      .select({ id: chatFeedback.id })
      .from(chatFeedback)
      .where(and(lt(chatFeedback.createdAt, cutoff), isNull(chatFeedback.archivedAt)))
      .orderBy(asc(chatFeedback.id))
      .limit(chunkSize);
    if (!rows.length) break;
    const updated = await db
      .update(chatFeedback)
      .set({ archivedAt: new Date() })
      .where(and(inArray(chatFeedback.id, rows.map((row) => row.id)), isNull(chatFeedback.archivedAt)))
      .returning({ id: chatFeedback.id });
    hidden += updated.length;
    if (rows.length < chunkSize) break;
  }
  return hidden;
}
