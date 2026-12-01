import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { RANKS, type Rank } from "@/lib/hierarchy";
import { TOOLS } from "./registry";

export const CHAT_TOOL_GATES_SETTING_KEY = "chat_tool_gates";

export interface ChatToolGateGrant {
  /** Rank that receives the grant. */
  rank: Rank;
  /** Registered tool names allowed through the chat challenge-token gate. */
  toolNames: string[];
}

export interface ChatToolGateConfig {
  grants: ChatToolGateGrant[];
}

export const EMPTY_CHAT_TOOL_GATE_CONFIG: ChatToolGateConfig = { grants: [] };

const KNOWN_TOOL_NAMES = new Set(TOOLS.map((tool) => tool.name));
const RANK_SET = new Set<string>(RANKS);

function normaliseToolNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (!name || !KNOWN_TOOL_NAMES.has(name) || out.includes(name)) continue;
    out.push(name);
  }
  return out.sort();
}

export function parseChatToolGateConfig(raw: string | null | undefined): ChatToolGateConfig {
  if (!raw) return EMPTY_CHAT_TOOL_GATE_CONFIG;
  try {
    const parsed = JSON.parse(raw) as { grants?: unknown };
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.grants)) {
      return EMPTY_CHAT_TOOL_GATE_CONFIG;
    }
    const byRank = new Map<Rank, string[]>();
    for (const entry of parsed.grants) {
      if (!entry || typeof entry !== "object") continue;
      const rank = (entry as { rank?: unknown }).rank;
      if (typeof rank !== "string" || !RANK_SET.has(rank)) continue;
      const toolNames = normaliseToolNames((entry as { toolNames?: unknown }).toolNames);
      if (!toolNames.length) continue;
      const existing = byRank.get(rank as Rank) ?? [];
      for (const name of toolNames) {
        if (!existing.includes(name)) existing.push(name);
      }
      existing.sort();
      byRank.set(rank as Rank, existing);
    }
    const grants = [...byRank.entries()]
      .map(([rank, toolNames]) => ({ rank, toolNames }))
      .sort((a, b) => RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank));
    return { grants };
  } catch {
    return EMPTY_CHAT_TOOL_GATE_CONFIG;
  }
}

export function validateChatToolGateConfig(input: unknown): string | null {
  if (!input || typeof input !== "object") return "Invalid config.";
  const grants = (input as { grants?: unknown }).grants;
  if (!Array.isArray(grants)) return "Invalid grants.";
  for (const entry of grants) {
    if (!entry || typeof entry !== "object") return "Invalid grant entry.";
    const rank = (entry as { rank?: unknown }).rank;
    if (typeof rank !== "string" || !RANK_SET.has(rank)) return "Unknown rank in grant.";
    const toolNames = (entry as { toolNames?: unknown }).toolNames;
    if (!Array.isArray(toolNames)) return "Invalid tool names.";
    for (const name of toolNames) {
      if (typeof name !== "string" || !KNOWN_TOOL_NAMES.has(name)) return `Unknown tool: ${String(name)}`;
    }
  }
  return null;
}

export async function getChatToolGateConfig(): Promise<ChatToolGateConfig> {
  const [row] = await db
    .select({ value: s.assistantSettings.value })
    .from(s.assistantSettings)
    .where(eq(s.assistantSettings.key, CHAT_TOOL_GATES_SETTING_KEY))
    .limit(1);
  return parseChatToolGateConfig(row?.value);
}

export async function saveChatToolGateConfig(input: ChatToolGateConfig): Promise<string | null> {
  const problem = validateChatToolGateConfig(input);
  if (problem) return problem;
  const normalized = parseChatToolGateConfig(JSON.stringify(input));
  const value = JSON.stringify(normalized);
  await db
    .insert(s.assistantSettings)
    .values({ key: CHAT_TOOL_GATES_SETTING_KEY, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: s.assistantSettings.key,
      set: { value, updatedAt: new Date() },
    });
  return null;
}

/** Tool names granted to this rank by the chat tool gate config. */
export async function getGrantedChatToolNamesForRank(rank: Rank): Promise<Set<string>> {
  const config = await getChatToolGateConfig();
  const grant = config.grants.find((g) => g.rank === rank);
  return new Set(grant?.toolNames ?? []);
}

/** True when the rank has any chat tool gate grant. */
export async function rankHasChatToolGrants(rank: Rank): Promise<boolean> {
  const names = await getGrantedChatToolNamesForRank(rank);
  return names.size > 0;
}
