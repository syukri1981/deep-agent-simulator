/**
 * Pure rules for explicit, harness-backed decision buttons in chat. No network, no database and
 * no execution: the model may only name a live request, and every marker stays text until the
 * server verifies it against current rows.
 */
export const CHAT_DECISION_MAX_PER_REPLY = 1;
export const CHAT_DECISION_MAX_PROMPT_ITEMS = 5;
export const CHAT_DECISION_KINDS = ["approved", "rejected"] as const;
export type ChatDecisionKind = (typeof CHAT_DECISION_KINDS)[number];

export const DECISION_MARKER_RE = /\[\[decide:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):(approved|rejected)\]\]/gi;

export interface ChatDecisionToken {
  marker: string;
  requestId: string;
  decision: ChatDecisionKind;
}

export interface ChatDecisionPromptItem {
  requestId: string;
  toolName: string;
}

/** Returns every syntactically valid marker, verbatim and lowercased for exact map lookup. */
export function collectChatDecisionTokens(content: string): string[] {
  if (typeof content !== "string") return [];
  return [...content.matchAll(DECISION_MARKER_RE)].map((match) => match[0].toLowerCase());
}

/** Parses one exact marker. A malformed, non-v4 or unknown decision returns null. */
export function parseChatDecisionToken(token: string): ChatDecisionToken | null {
  if (typeof token !== "string") return null;
  const match = DECISION_MARKER_RE.exec(token);
  DECISION_MARKER_RE.lastIndex = 0;
  if (!match || match.index !== 0 || match[0].length !== token.length) return null;
  const decision = match[2].toLowerCase() as ChatDecisionKind;
  if (!CHAT_DECISION_KINDS.includes(decision)) return null;
  return { marker: match[0].toLowerCase(), requestId: match[1].toLowerCase(), decision };
}

export function chatDecisionMarker(requestId: string, decision: ChatDecisionKind): string {
  return `[[decide:${requestId.toLowerCase()}:${decision}]]`;
}

/** Bounded prompt context: only ids and tool names, never arguments, results or actor ids. */
export function chatDecisionPromptLine(pending: readonly ChatDecisionPromptItem[]): string {
  const items = pending.slice(0, CHAT_DECISION_MAX_PROMPT_ITEMS);
  if (!items.length) return "";
  const list = items
    .map((item) => `${item.requestId} = ${item.toolName.slice(0, 60)}`)
    .join("; ");
  return (
    ` Mutating buttons: only when the owner asks to approve or reject one of these live tool requests — ${list} — ` +
    `you may end the reply with exactly one marker [[decide:<request id>:approved]] or [[decide:<request id>:rejected]]. ` +
    "Never invent an id, never ask for a token or argument, and never claim a decision has happened: showing a button changes nothing and only the owner's second confirmation runs the tool once."
  );
}
