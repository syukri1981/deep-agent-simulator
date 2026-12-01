import { rankLevel, RANK_META, isRank } from "./hierarchy";
import type { ChatActionLink } from "./chat-actions";
import type { AgentDTO, ChatSessionDTO, Workspace } from "./types";

/**
 * Server-side resolution for record-specific chat buttons. The model may name a project code or a
 * conversation key in a reply, but this module decides — from live rows already loaded by the
 * route — whether that reference becomes a chip. It never imports the database and never writes.
 */
export interface ChatDeepLinkToken {
  kind: "project" | "chat";
  ref: string;
}

export const CHAT_DEEP_LINK_MAX_TOKENS = 12;
const TOKEN_RE = /^(project|chat):([A-Za-z0-9_-]{1,64})$/;
const MARKER_RE = /\[\[open:([^\]\r\n]{1,120})\]\]/g;

export function parseChatDeepLinkToken(token: string): ChatDeepLinkToken | null {
  if (typeof token !== "string" || token.length > 80) return null;
  const match = TOKEN_RE.exec(token);
  if (!match) return null;
  return { kind: match[1] as ChatDeepLinkToken["kind"], ref: match[2] };
}

/** Only typed markers are collected; M1's exact page paths are handled by the formatter. */
export function collectChatDeepLinkTokens(content: string): string[] {
  const tokens: string[] = [];
  const source = typeof content === "string" ? content : "";
  for (const match of source.matchAll(MARKER_RE)) {
    const token = match[1];
    if (!parseChatDeepLinkToken(token) || tokens.includes(token)) continue;
    tokens.push(token);
    if (tokens.length >= CHAT_DEEP_LINK_MAX_TOKENS) break;
  }
  return tokens;
}

/**
 * The project-audience rule already used for status requests: manager or above, never a front-of-
 * house bot. It is deliberately reused here rather than inventing a second rank policy.
 */
export function canOfferProjectDeepLink(agent: AgentDTO | null | undefined): boolean {
  if (!agent || agent.tier === "concierge" || agent.tier === "security") return false;
  if (!isRank(agent.rank)) return false;
  return rankLevel(agent.rank) <= RANK_META.manager.level;
}

function boundLabel(value: string, max: number, fallback: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : fallback;
}

export interface ResolveChatDeepLinksInput {
  content: string;
  workspace: Workspace;
  /** Already filtered by owner and bot by `listChatSessions` — never supplied by the client. */
  sessions: ChatSessionDTO[];
  agent: AgentDTO | null;
}

/**
 * Returns only verified actions, keyed by the exact marker token. All values are internal paths
 * built from stored ids; nothing here trusts a label, id or href from the reply text.
 */
export function resolveChatDeepLinks({
  content,
  workspace,
  sessions,
  agent,
}: ResolveChatDeepLinksInput): Record<string, ChatActionLink> {
  const result: Record<string, ChatActionLink> = {};
  if (!agent) return result;

  for (const token of collectChatDeepLinkTokens(content)) {
    const parsed = parseChatDeepLinkToken(token);
    if (!parsed) continue;
    if (parsed.kind === "project") {
      if (!canOfferProjectDeepLink(agent)) continue;
      const project = workspace.projects.find(
        (p) => !p.archivedAt && p.code.toUpperCase() === parsed.ref.toUpperCase(),
      );
      if (!project) continue;
      result[token] = {
        href: `/dashboard?project=${project.id}`,
        label: `Open ${boundLabel(project.name, 60, project.code)}`,
        hint: `Project ${project.code}`,
      };
      continue;
    }
    const session = sessions.find(
      (s) => !s.archived && s.agentId === agent.id && s.sessionId === parsed.ref,
    );
    if (!session) continue;
    result[token] = {
      href: `/?panel=chat&agent=${session.agentId}&chat=${encodeURIComponent(session.sessionId)}`,
      label: `Open ${boundLabel(session.title, 60, "conversation")}`,
      hint: `Saved conversation with ${boundLabel(agent.name, 40, "this bot")}`,
    };
  }
  return result;
}
