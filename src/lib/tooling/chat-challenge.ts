import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { constantTimeTextEqual } from "@/lib/constant-time";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export interface PendingChatChallenge {
  tokenHash: string;
  agentId: number;
  toolName: string;
  toolVersion: number;
  args: unknown;
  expiresAt: number;
}

export interface VerifiedChatChallenge {
  agentId: number;
  toolName: string;
  toolVersion: number;
  args: unknown;
}

const globalStore = globalThis as typeof globalThis & {
  __radofChatChallenges?: Map<string, PendingChatChallenge>;
};

function getStore(): Map<string, PendingChatChallenge> {
  if (!globalStore.__radofChatChallenges) {
    globalStore.__radofChatChallenges = new Map();
  }
  return globalStore.__radofChatChallenges;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token.trim().toUpperCase()).digest("hex");
}

export function issueChatChallenge(input: {
  chatSessionId: string;
  agentId: number;
  toolName: string;
  toolVersion: number;
  args: unknown;
}): { token: string; expiresAt: number } {
  const token = randomBytes(4).toString("hex").toUpperCase();
  const expiresAt = Date.now() + CHALLENGE_TTL_MS;
  getStore().set(input.chatSessionId, {
    tokenHash: hashToken(token),
    agentId: input.agentId,
    toolName: input.toolName,
    toolVersion: input.toolVersion,
    args: input.args,
    expiresAt,
  });
  return { token, expiresAt };
}

export function verifyAndConsumeChatChallenge(
  chatSessionId: string,
  candidateMessage: string,
): VerifiedChatChallenge | null {
  const store = getStore();
  const entry = store.get(chatSessionId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(chatSessionId);
    return null;
  }
  const candidateHash = hashToken(candidateMessage);
  if (!constantTimeTextEqual(candidateHash, entry.tokenHash)) {
    return null;
  }
  store.delete(chatSessionId);
  return {
    agentId: entry.agentId,
    toolName: entry.toolName,
    toolVersion: entry.toolVersion,
    args: entry.args,
  };
}

export function clearChatChallenge(chatSessionId: string): void {
  getStore().delete(chatSessionId);
}
