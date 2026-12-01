import type { ChatContentSegment } from "./chat-inline-actions";

/**
 * Pure validation and DTO rules for chat feedback. No database, no identity and no network: the
 * route and the chat panel both use these bounds so a client cannot smuggle an actor, body or URL
 * into the measurement trail.
 */
export const CHAT_FEEDBACK_KINDS = ["helpful", "not_helpful", "clear_vote", "click"] as const;
export type ChatFeedbackKind = (typeof CHAT_FEEDBACK_KINDS)[number];

export const CHAT_FEEDBACK_TARGET_KINDS = ["page", "link"] as const;
export type ChatFeedbackTargetKind = (typeof CHAT_FEEDBACK_TARGET_KINDS)[number];

/** Fixed, archive-only rule. There is deliberately no "keep everything" option here. */
export const CHAT_FEEDBACK_RETENTION_DAYS = 180;
export const CHAT_FEEDBACK_MAX_ROWS = 5_000;
export const CHAT_FEEDBACK_MAX_TARGET_CHARS = 120;
export const CHAT_FEEDBACK_MAX_EVENTS_PER_MESSAGE = 40;
export const CHAT_FEEDBACK_RATE_LIMIT = 30;

const SESSION_RE = /^[A-Za-z0-9_-]{8,64}$/;
const HOST_RE = /^[A-Za-z0-9.-]{1,253}$/;

export interface ChatFeedbackInputDTO {
  sessionId: string;
  messageId: number;
  kind: ChatFeedbackKind;
  targetKind: ChatFeedbackTargetKind | "";
  targetRef: string;
}

export type ChatFeedbackParseResult =
  | { ok: true; data: ChatFeedbackInputDTO }
  | { ok: false; error: string };

const isKind = (value: unknown): value is ChatFeedbackKind =>
  typeof value === "string" && (CHAT_FEEDBACK_KINDS as readonly string[]).includes(value);

const isTargetKind = (value: unknown): value is ChatFeedbackTargetKind =>
  typeof value === "string" && (CHAT_FEEDBACK_TARGET_KINDS as readonly string[]).includes(value);

/** Accepts only the fields the event needs; every other key is ignored, never trusted. */
export function parseChatFeedbackInput(input: Record<string, unknown>): ChatFeedbackParseResult {
  const sessionId = input.sessionId;
  const messageId = input.messageId;
  const kind = input.kind;
  if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) {
    return { ok: false, error: "Invalid conversation." };
  }
  if (typeof messageId !== "number" || !Number.isInteger(messageId) || messageId <= 0) {
    return { ok: false, error: "Invalid message." };
  }
  if (!isKind(kind)) return { ok: false, error: "Invalid feedback type." };

  if (kind === "click") {
    if (!isTargetKind(input.targetKind)) return { ok: false, error: "Invalid target type." };
    if (
      typeof input.targetRef !== "string" ||
      !input.targetRef.trim() ||
      input.targetRef.length > CHAT_FEEDBACK_MAX_TARGET_CHARS
    ) {
      return { ok: false, error: "Invalid target." };
    }
    const ref = input.targetRef.trim();
    // The client sends a redacted pathname or hostname; refuse anything that could carry a
    // record id, token, credentials or a full URL, even when a client tries to send one.
    const safe =
      input.targetKind === "page"
        ? ref.startsWith("/") && !ref.startsWith("//") && !/[?#\s]/.test(ref)
        : HOST_RE.test(ref);
    if (!safe) return { ok: false, error: "Invalid target." };
    return { ok: true, data: { sessionId, messageId, kind, targetKind: input.targetKind, targetRef: ref } };
  }
  // Votes carry no target at all, even if a hand-edited client sends one.
  return { ok: true, data: { sessionId, messageId, kind, targetKind: "", targetRef: "" } };
}

/** UTC cutoff for the archive-only window. */
export function chatFeedbackCutoff(days: number = CHAT_FEEDBACK_RETENTION_DAYS, now = new Date()): Date {
  const safeDays = Number.isFinite(days) && days > 0 ? days : CHAT_FEEDBACK_RETENTION_DAYS;
  return new Date(now.getTime() - safeDays * 86_400_000);
}

/** Internal chips contribute a pathname only; external links contribute a hostname only. */
export function feedbackTargetForSegment(
  segment: ChatContentSegment,
): { kind: ChatFeedbackTargetKind; ref: string } {
  if (segment.kind === "link") {
    try {
      const hostname = new URL(segment.href).hostname;
      return { kind: "link", ref: (hostname || "invalid").slice(0, CHAT_FEEDBACK_MAX_TARGET_CHARS) };
    } catch {
      return { kind: "link", ref: "invalid" };
    }
  }
  if (segment.kind === "action") {
    const [path] = segment.href.split(/[?#]/, 1);
    const safe = path && path.startsWith("/") && !path.startsWith("//") ? path : "/";
    return { kind: "page", ref: safe.slice(0, CHAT_FEEDBACK_MAX_TARGET_CHARS) };
  }
  return { kind: "page", ref: "unknown" };
}

export interface ChatFeedbackRowLike {
  messageId: number | null;
  kind: string;
  targetKind: string;
  targetRef: string;
  createdAt: Date | number | string;
}

export interface ChatFeedbackTargetCount {
  kind: ChatFeedbackTargetKind | "";
  ref: string;
  count: number;
}

export interface ChatFeedbackSummaryDTO {
  totalEvents: number;
  helpful: number;
  notHelpful: number;
  helpfulRate: number | null;
  clicks: number;
  topTargets: ChatFeedbackTargetCount[];
  candidates: number;
  truncated: boolean;
  retentionDays: number;
}

function timeOf(value: Date | number | string): number {
  if (typeof value === "number") return value;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Derives the latest vote per message from an append-only event list. Rows must be chronological;
 * a `clear_vote` event removes the earlier vote without editing it.
 */
export function buildChatFeedbackSummary(
  rows: readonly ChatFeedbackRowLike[],
  options: { now?: Date; truncated?: boolean; candidates?: number } = {},
): ChatFeedbackSummaryDTO {
  const now = options.now ?? new Date();
  const cutoff = chatFeedbackCutoff(CHAT_FEEDBACK_RETENTION_DAYS, now).getTime();
  const votes = new Map<number, ChatFeedbackKind>();
  const targets = new Map<string, ChatFeedbackTargetCount>();
  let clicks = 0;
  let candidates = 0;

  for (const row of rows) {
    if (timeOf(row.createdAt) < cutoff) candidates += 1;
    if (row.kind === "helpful" || row.kind === "not_helpful" || row.kind === "clear_vote") {
      if (row.messageId === null) continue;
      if (row.kind === "clear_vote") votes.delete(row.messageId);
      else votes.set(row.messageId, row.kind);
      continue;
    }
    if (row.kind !== "click") continue;
    clicks += 1;
    const key = `${row.targetKind}:${row.targetRef}`;
    const current = targets.get(key) ?? { kind: row.targetKind as ChatFeedbackTargetCount["kind"], ref: row.targetRef, count: 0 };
    current.count += 1;
    targets.set(key, current);
  }

  let helpful = 0;
  let notHelpful = 0;
  for (const vote of votes.values()) {
    if (vote === "helpful") helpful += 1;
    else if (vote === "not_helpful") notHelpful += 1;
  }
  const total = helpful + notHelpful;
  return {
    totalEvents: rows.length,
    helpful,
    notHelpful,
    helpfulRate: total ? Math.round((100 * helpful) / total) : null,
    clicks,
    topTargets: [...targets.values()].sort((a, b) => b.count - a.count || a.ref.localeCompare(b.ref)).slice(0, 5),
    candidates: options.candidates ?? candidates,
    truncated: options.truncated ?? false,
    retentionDays: CHAT_FEEDBACK_RETENTION_DAYS,
  };
}

export const emptyChatFeedbackSummary = (): ChatFeedbackSummaryDTO => ({
  totalEvents: 0,
  helpful: 0,
  notHelpful: 0,
  helpfulRate: null,
  clicks: 0,
  topTargets: [],
  candidates: 0,
  truncated: false,
  retentionDays: CHAT_FEEDBACK_RETENTION_DAYS,
});
