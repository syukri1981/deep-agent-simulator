/**
 * Inbox rules: who is told about an event, and how the page words it.
 *
 * Recipients are never invented here — they come from the same two authorities the rest
 * of the app uses. `chainOfCommand` in `src/lib/hierarchy.ts` decides a bot's manager, and
 * `RANK_META` decides how far an escalation runs (a blocked task climbs to the General
 * Manager, not to the C-suite). Context documents use the visibility rule from
 * `src/lib/contexts.ts`: everyone at or above the audience reads it, so everyone who can
 * read it is notified.
 *
 * Pure functions only, so the inbox UI can label categories and the server can fan out
 * without importing the database.
 */
import { chainOfCommand, rankLevel, RANK_META, toHierarchyAgent } from "./hierarchy";
import type { Rank } from "./hierarchy";
import type { AgentDTO, NotificationCategory } from "./types";

/** Escalation stops above the General Manager: manager → GM, then no further. */
export const ESCALATION_TOP_LEVEL = RANK_META.gm.level;

/**
 * Everyone who should hear about an incident on a project: the lead, the team, and the
 * lead's management chain up to and including the General Manager. Duplicates collapse.
 */
export function incidentRecipients(
  leadId: number | null,
  memberIds: number[],
  roster: AgentDTO[],
): number[] {
  const ids = new Set<number>();
  if (leadId !== null) ids.add(leadId);
  for (const id of memberIds) ids.add(id);

  if (leadId !== null) {
    const managers = chainOfCommand(roster.map(toHierarchyAgent));
    const seen = new Set<number>([leadId]);
    let current: number | null = leadId;
    // Walk the reporting line until it leaves Manager/GM territory.
    while (current !== null && seen.size < roster.length + 1) {
      const managerId: number | null = managers.get(current) ?? null;
      if (managerId === null || seen.has(managerId)) break;
      const manager = roster.find((agent) => agent.id === managerId);
      if (!manager || rankLevel(manager.rank) < ESCALATION_TOP_LEVEL) break;
      ids.add(manager.id);
      seen.add(managerId);
      current = managerId;
    }
  }
  return [...ids];
}

/** Every bot that can read a document written for `audience`, using the context rule. */
export function contextRecipients(audience: Rank, roster: AgentDTO[]): number[] {
  const allowed = rankLevel(audience);
  return roster.filter((agent) => rankLevel(agent.rank) <= allowed).map((agent) => agent.id);
}

/** The inbox link for a project, deep-linked to the board. */
export const projectHref = (projectId: number) => `/dashboard?project=${projectId}`;

/** Short label used in chips and the guide. */
export const notificationTone: Record<NotificationCategory, "neutral" | "mint" | "lake" | "plum" | "clay" | "sun"> = {
  status_request: "lake",
  blocked_task: "clay",
  sprint_closed: "neutral",
  sprint_overrun: "sun",
  gate_closed: "mint",
  meeting_summon: "plum",
  context_published: "mint",
  delivery_risk: "clay",
  verification_result: "mint",
  approval_request: "sun",
  remote_execution: "sun",
  tool_approval: "sun",
};

/** "3 unread" / "1 unread" / "No unread". */
export function unreadLabel(count: number): string {
  if (count === 0) return "No unread";
  return `${count} unread`;
}

/** "12 Nov, 09:30" for inbox rows; deterministic in UTC so server and client agree. */
export function inboxTimestamp(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}
