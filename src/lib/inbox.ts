/**
 * Server side of the inbox: which bot's inbox is open, what is unread, and the rows the
 * page renders.
 *
 * Staff pages now require the shared workspace session. Within that staff workspace, "whose
 * inbox" remains a simulated bot view held in a cookie — the same pattern as project and
 * finance views. Everything the page writes is scoped on the server to the selected bot, and
 * the mark-all action is bounded so one click can never rewrite an unbounded table.
 */
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { agents, notifications, projects } from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import type { InboxFilter, NotificationCategory, NotificationDTO } from "./types";
import { NOTIFICATION_CATEGORIES } from "./types";

export const INBOX_AGENT_COOKIE = "radof-inbox-bot";

/** How many rows "mark all read" may touch in one call. */
export const MARK_ALL_LIMIT = 200;

export interface InboxSummary {
  agentId: number;
  agentName: string;
  agentTitle: string;
  unread: number;
}

export interface InboxCounts {
  unread: number;
  read: number;
  dismissed: number;
  total: number;
}

const categoryOf = (value: string): NotificationCategory =>
  (NOTIFICATION_CATEGORIES as readonly string[]).includes(value) ? (value as NotificationCategory) : "status_request";

/** The bot whose inbox is open: the cookie when valid, otherwise the workspace owner. */
export async function getInboxAgentId(): Promise<number | null> {
  const jar = await cookies();
  const stored = Number(jar.get(INBOX_AGENT_COOKIE)?.value);
  if (Number.isInteger(stored) && stored > 0) {
    const [row] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, stored), eq(agents.isRetired, false))).limit(1);
    if (row) return row.id;
  }
  const [owner] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.isOwner, true), eq(agents.isRetired, false)))
    .limit(1);
  if (owner) return owner.id;
  const [first] = await db.select({ id: agents.id }).from(agents).where(eq(agents.isRetired, false)).orderBy(agents.id).limit(1);
  return first?.id ?? null;
}

/** Persists the simulated inbox view. Called from a server action only. */
export async function saveInboxAgent(agentId: number): Promise<boolean> {
  const [row] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, agentId), eq(agents.isRetired, false))).limit(1);
  if (!row) return false;
  const jar = await cookies();
  jar.set(INBOX_AGENT_COOKIE, String(agentId), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    secure: process.env.NODE_ENV === "production",
  });
  return true;
}

export async function getInboxCounts(agentId: number): Promise<InboxCounts> {
  const rows = await db
    .select({ readAt: notifications.readAt, dismissedAt: notifications.dismissedAt })
    .from(notifications)
    .where(eq(notifications.agentId, agentId))
    .limit(2000);
  return rows.reduce(
    (acc, row) => {
      acc.total += 1;
      if (row.dismissedAt) acc.dismissed += 1;
      else if (row.readAt) acc.read += 1;
      else acc.unread += 1;
      return acc;
    },
    { unread: 0, read: 0, dismissed: 0, total: 0 },
  );
}

/** The summary the app shell needs for its badge, without loading the inbox page. */
export async function getInboxSummary(): Promise<InboxSummary | null> {
  // The shell renders before any page, so make sure migrations and the demo seed have run.
  await ensureSeed();
  const agentId = await getInboxAgentId();
  if (agentId === null) return null;
  const [agent] = await db
    .select({ id: agents.id, name: agents.name, title: agents.title })
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);
  if (!agent) return null;
  const counts = await getInboxCounts(agentId);
  return { agentId: agent.id, agentName: agent.name, agentTitle: agent.title, unread: counts.unread };
}

const filterWhere = (agentId: number, filter: InboxFilter) => {
  const base = eq(notifications.agentId, agentId);
  if (filter === "dismissed") return and(base, isNotNull(notifications.dismissedAt));
  if (filter === "read") return and(base, isNull(notifications.dismissedAt), isNotNull(notifications.readAt));
  if (filter === "unread") return and(base, isNull(notifications.dismissedAt), isNull(notifications.readAt));
  return and(base, isNull(notifications.dismissedAt));
};

/** Newest first, joined to the project code so a row can link to the board. */
export async function getInbox(
  agentId: number,
  filter: InboxFilter = "all",
  limit = 100,
): Promise<{ items: NotificationDTO[]; counts: InboxCounts }> {
  const [rows, counts] = await Promise.all([
    db
      .select({
        id: notifications.id,
        agentId: notifications.agentId,
        category: notifications.category,
        title: notifications.title,
        body: notifications.body,
        href: notifications.href,
        projectId: notifications.projectId,
        projectCode: projects.code,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
        dismissedAt: notifications.dismissedAt,
      })
      .from(notifications)
      .leftJoin(projects, eq(projects.id, notifications.projectId))
      .where(filterWhere(agentId, filter))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(Math.min(Math.max(limit, 1), 300)),
    getInboxCounts(agentId),
  ]);

  return {
    counts,
    items: rows.map((row) => ({
      id: row.id,
      agentId: row.agentId,
      category: categoryOf(row.category),
      title: row.title,
      body: row.body,
      href: row.href,
      projectId: row.projectId,
      projectCode: row.projectCode ?? null,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt ? row.readAt.toISOString() : null,
      dismissedAt: row.dismissedAt ? row.dismissedAt.toISOString() : null,
    })),
  };
}

/** Ids the current bot may mark read, capped so the action stays bounded. */
export async function unreadIdsFor(agentId: number, limit = MARK_ALL_LIMIT): Promise<number[]> {
  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.agentId, agentId), isNull(notifications.dismissedAt), isNull(notifications.readAt)))
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(Math.max(limit, 1), MARK_ALL_LIMIT));
  return rows.map((row) => row.id);
}

/** Used by the guide and the shell to show how much the inbox holds. */
export async function notificationCount(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(notifications);
  return Number(row?.n ?? 0);
}
