import { CHAT_ACTION_MAX, chatActionForHref, type ChatActionLink } from "./chat-actions";
import {
  CHAT_DECISION_MAX_PER_REPLY,
  DECISION_MARKER_RE,
  parseChatDecisionToken,
} from "./chat-decisions";

/**
 * Pure, dependency-free rendering rules for a chat reply. The stored `content` stays untouched;
 * this module only turns it into typed segments for the React renderer. It never returns markup,
 * event handlers or a URL that has not passed validation.
 */
export type ChatContentSegment =
  | { kind: "text"; text: string }
  | ({ kind: "action" } & ChatActionLink)
  | { kind: "link"; href: string; label: string }
  | {
      kind: "decision";
      requestId: string;
      decision: "approved" | "rejected";
      toolName: string;
      principalName: string;
      expiresAt: string | null;
    };

/** Server-derived only; a client-supplied map is never an authority for an action. */
export type ChatVerifiedActions = Record<string, ChatActionLink>;

/** Structural DTO: the server derives it from a live harness row, never from a request body. */
export interface ChatVerifiedDecisionDTO {
  requestId: string;
  decision: "approved" | "rejected";
  toolName: string;
  principalName: string;
  expiresAt: string | null;
}
export type ChatVerifiedDecisions = Record<string, ChatVerifiedDecisionDTO>;

export interface ChatParsedContent {
  segments: ChatContentSegment[];
  actions: string[];
  links: string[];
}

/** A reply longer than this is cut for display only, with a visible note; storage is unchanged. */
export const CHAT_RENDER_MAX_CHARS = 20_000;
export const CHAT_LINK_MAX_CHARS = 300;
export const CHAT_LINK_LABEL_MAX_CHARS = 120;

const MARKER_RE = /\[\[open:([^\]\r\n]{1,120})\]\]/g;
// The lookbehind keeps a URL that is part of another scheme (`javascript:https://…`) as text.
const URL_RE = /(?<![:\w/])https?:\/\/[^\s<>"'\[\]]+/gi;
// Bounds mirror CHAT_LINK_LABEL_MAX_CHARS and CHAT_LINK_MAX_CHARS above.
const MARKDOWN_LINK_RE = /\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)]{1,300})\)/g;
const TRAILING_PUNCTUATION = ".,;:!?";

/** Drops sentence punctuation and unmatched closing brackets without cutting a real URL. */
function trimUrlTail(raw: string): string {
  let value = raw;
  while (value.length > 1 && TRAILING_PUNCTUATION.includes(value[value.length - 1])) {
    value = value.slice(0, -1);
  }
  for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
    // A closing bracket with no opener of its own inside the URL is sentence punctuation.
    if (value.endsWith(close) && !value.includes(open)) value = value.slice(0, -1);
  }
  return value;
}

/** Returns a safe external href, or null when the text must stay plain. */
export function safeChatLink(raw: string): string | null {
  const href = trimUrlTail(raw);
  if (!href || href.length > CHAT_LINK_MAX_CHARS) return null;
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname || parsed.username || parsed.password) return null;
  return href;
}

/** Verified record actions are internal paths only, even when the map came from JSON. */
export function isInternalChatHref(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    value.length <= CHAT_LINK_MAX_CHARS &&
    !/[\s<>"'\\]/.test(value) &&
    !value.includes("://")
  );
}

/**
 * Splits a reply into text, safe external links and allowlisted page buttons.
 *
 * Unknown or excess `[[open:…]]` markers are emitted as literal text — they are never turned into
 * links, never executed and never silently dropped. At most `CHAT_ACTION_MAX` chips are produced.
 * Typed record markers (`project:` / `chat:`) are chips only when the server-derived map contains
 * that exact token.
 */
export function parseChatContent(
  content: string,
  verifiedActions: ChatVerifiedActions = {},
  verifiedDecisions: ChatVerifiedDecisions = {},
): ChatParsedContent {
  const source = typeof content === "string" ? content : "";
  const truncated = source.length > CHAT_RENDER_MAX_CHARS;
  const body = truncated ? source.slice(0, CHAT_RENDER_MAX_CHARS) : source;
  const segments: ChatContentSegment[] = [];
  const actions: string[] = [];
  const links: string[] = [];

  function pushText(text: string) {
    if (!text) return;
    const previous = segments[segments.length - 1];
    if (previous?.kind === "text") previous.text += text;
    else segments.push({ kind: "text", text });
  }

  function pushBareLinks(text: string) {
    if (!text) return;
    let cursor = 0;
    for (const match of text.matchAll(URL_RE)) {
      const raw = match[0];
      const href = safeChatLink(raw);
      if (!href) continue;
      const at = match.index ?? 0;
      pushText(text.slice(cursor, at));
      segments.push({ kind: "link", href, label: href });
      links.push(href);
      cursor = at + raw.length;
    }
    pushText(text.slice(cursor));
  }

  function pushLinkedText(text: string) {
    if (!text) return;
    let cursor = 0;
    for (const match of text.matchAll(MARKDOWN_LINK_RE)) {
      const at = match.index ?? 0;
      pushBareLinks(text.slice(cursor, at));
      const label = match[1].trim();
      const href = safeChatLink(match[2]);
      if (label && href) {
        segments.push({ kind: "link", href, label });
        links.push(href);
      } else {
        pushText(match[0]);
      }
      cursor = at + match[0].length;
    }
    pushBareLinks(text.slice(cursor));
  }

  function pushOrdinary(text: string) {
    let cursor = 0;
    for (const match of text.matchAll(MARKER_RE)) {
      const at = match.index ?? 0;
      pushLinkedText(text.slice(cursor, at));
      const token = match[1];
      const verified = Object.prototype.hasOwnProperty.call(verifiedActions, token) ? verifiedActions[token] : null;
      const action =
        actions.length < CHAT_ACTION_MAX
          ? verified && isInternalChatHref(verified.href)
            ? verified
            : chatActionForHref(token)
          : null;
      if (action) {
        segments.push({ kind: "action", ...action });
        actions.push(action.href);
      } else {
        // Unrecognised paths, unverified record references and markers beyond the cap stay visible.
        pushText(match[0]);
      }
      cursor = at + match[0].length;
    }
    pushLinkedText(text.slice(cursor));
  }

  // Decision markers are handled before page markers. Only one exact, live request may become a
  // button; every other marker remains visible text and never triggers a write on its own.
  let cursor = 0;
  let decisions = 0;
  for (const match of body.matchAll(DECISION_MARKER_RE)) {
    const at = match.index ?? 0;
    pushOrdinary(body.slice(cursor, at));
    const marker = match[0].toLowerCase();
    const parsed = parseChatDecisionToken(marker);
    const verified = Object.prototype.hasOwnProperty.call(verifiedDecisions, marker)
      ? verifiedDecisions[marker]
      : null;
    if (
      decisions < CHAT_DECISION_MAX_PER_REPLY &&
      parsed &&
      verified &&
      verified.requestId === parsed.requestId &&
      verified.decision === parsed.decision
    ) {
      segments.push({
        kind: "decision",
        requestId: verified.requestId.slice(0, 36),
        decision: verified.decision,
        toolName: verified.toolName.slice(0, 60),
        principalName: verified.principalName.slice(0, 120),
        expiresAt: typeof verified.expiresAt === "string" ? verified.expiresAt.slice(0, 30) : null,
      });
      decisions += 1;
    } else {
      pushText(match[0]);
    }
    cursor = at + match[0].length;
  }
  pushOrdinary(body.slice(cursor));
  if (truncated) {
    // A separate segment so the cut is visible as its own note, not merged into the reply text.
    segments.push({ kind: "text", text: "\n[This reply was cut for display; the full text is kept in the conversation.]" });
  }

  return { segments, actions, links };
}
