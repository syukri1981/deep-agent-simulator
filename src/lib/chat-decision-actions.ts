import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { toolApprovals, toolExecutionRequests } from "@/db/schema";
import {
  CHAT_DECISION_MAX_PER_REPLY,
  CHAT_DECISION_MAX_PROMPT_ITEMS,
  collectChatDecisionTokens,
  parseChatDecisionToken,
} from "./chat-decisions";
import type { ChatVerifiedDecision } from "./types";

export type ChatVerifiedDecisions = Record<string, ChatVerifiedDecision>;

export interface ChatDecisionRow {
  requestId: string;
  toolName: string;
  principalName: string;
  expiresAt: Date | null;
}

/**
 * Live pending tool requests raised by this bot. Only the caller that already proved owner-CEO
 * authority should pass `canDecide`; otherwise no marker map and no request metadata leaves here.
 */
export async function pendingChatDecisions(
  agentId: number,
  canDecide: boolean,
): Promise<ChatDecisionRow[]> {
  if (!canDecide || !Number.isInteger(agentId) || agentId < 1) return [];
  const rows = await db
    .select({
      requestId: toolExecutionRequests.requestId,
      toolName: toolExecutionRequests.toolName,
      principalName: toolExecutionRequests.principalNameSnapshot,
      expiresAt: toolExecutionRequests.approvalExpiresAt,
      hasChallenge: toolExecutionRequests.approvalTokenHash,
      decidedAt: toolApprovals.decidedAt,
    })
    .from(toolExecutionRequests)
    .leftJoin(toolApprovals, eq(toolApprovals.requestId, toolExecutionRequests.requestId))
    .where(and(
      eq(toolExecutionRequests.status, "awaiting_approval"),
      eq(toolExecutionRequests.principalAgentId, agentId),
    ))
    .orderBy(asc(toolExecutionRequests.id))
    .limit(CHAT_DECISION_MAX_PROMPT_ITEMS);
  const now = Date.now();
  return rows
    .filter((row) => row.hasChallenge && !row.decidedAt && (!row.expiresAt || row.expiresAt.getTime() > now))
    .map((row) => ({
      requestId: row.requestId.toLowerCase(),
      toolName: row.toolName.slice(0, 60),
      principalName: row.principalName.slice(0, 120),
      expiresAt: row.expiresAt,
    }));
}

/**
 * Turns exact model markers into server-verified decision DTOs. A request can be offered only once
 * per reply; unknown, malformed, expired, already-decided and foreign-bot requests stay text.
 */
export async function resolveChatDecisions({
  contents,
  agentId,
  canDecide,
}: {
  contents: string[];
  agentId: number;
  canDecide: boolean;
}): Promise<Record<number, ChatVerifiedDecisions>> {
  if (!canDecide) return {};
  if (!contents.some((content) => collectChatDecisionTokens(content).length > 0)) return {};
  const rows = await pendingChatDecisions(agentId, true);
  if (!rows.length) return {};
  const live = new Map(rows.map((row) => [row.requestId, row]));
  const result: Record<number, ChatVerifiedDecisions> = {};

  contents.forEach((content, index) => {
    const seen = new Set<string>();
    const verified: ChatVerifiedDecisions = {};
    for (const token of collectChatDecisionTokens(content)) {
      const parsed = parseChatDecisionToken(token);
      if (!parsed || seen.has(parsed.marker)) continue;
      seen.add(parsed.marker);
      if (Object.keys(verified).length >= CHAT_DECISION_MAX_PER_REPLY) continue;
      const row = live.get(parsed.requestId);
      if (!row) continue;
      verified[parsed.marker] = {
        requestId: parsed.requestId,
        decision: parsed.decision,
        toolName: row.toolName,
        principalName: row.principalName,
        expiresAt: row.expiresAt?.toISOString() ?? null,
      };
    }
    if (Object.keys(verified).length) result[index] = verified;
  });
  return result;
}
