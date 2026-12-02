import "server-only";
import type { ChatTurn } from "@/lib/ai";

export interface ContextBudgetOptions {
  maxContextTokens?: number;
  reserveOutputTokens?: number;
}

export interface BudgetedContext {
  recentTurns: ChatTurn[];
  compactedSummary: string;
  estimatedTokens: number;
  wasCompacted: boolean;
}

const DEFAULT_MAX_TOKENS = 16_000;
const DEFAULT_RESERVE_TOKENS = 2_048;

export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, "utf8") / 4);
}

/**
 * Deterministically compacts aged turns into a bounded summary when approaching
 * the model token budget, while keeping raw `chat_messages` authoritative in DB.
 */
export function compactContextForBudget(
  turns: ChatTurn[],
  options?: ContextBudgetOptions,
): BudgetedContext {
  const maxTokens = options?.maxContextTokens ?? DEFAULT_MAX_TOKENS;
  const reserve = options?.reserveOutputTokens ?? DEFAULT_RESERVE_TOKENS;
  const budget = Math.max(1024, maxTokens - reserve);

  const recentTurns: ChatTurn[] = [];
  const agedTurns: ChatTurn[] = [];
  let runningTokens = 0;

  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    const cost = estimateTokens(t.content) + 12;
    if (runningTokens + cost <= budget || recentTurns.length < 2) {
      recentTurns.unshift(t);
      runningTokens += cost;
    } else {
      agedTurns.unshift(t);
    }
  }

  if (agedTurns.length === 0) {
    return {
      recentTurns,
      compactedSummary: "",
      estimatedTokens: runningTokens,
      wasCompacted: false,
    };
  }

  const lines = agedTurns.slice(-16).map((t) => {
    const clean = t.content.replace(/\s+/g, " ").trim().slice(0, 200);
    return `- ${t.role === "user" ? "User" : "Assistant"}: ${clean}`;
  });
  const compactedSummary = `Prior conversation summary (${agedTurns.length} earlier turns):\n${lines.join("\n")}`.slice(0, 2400);

  return {
    recentTurns,
    compactedSummary,
    estimatedTokens: runningTokens + estimateTokens(compactedSummary),
    wasCompacted: true,
  };
}
