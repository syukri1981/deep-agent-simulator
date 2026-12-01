/**
 * Audit retention: the policy, the counts it applies to, and the candidate set.
 *
 * Retention hides, it never deletes. The policy is one window (30/90/180/365 days, or
 * "keep everything") stored in `assistant_settings.audit_retention`. Rows are aged by the
 * timestamp the log displays for them, so a reader can verify the cutoff by eye:
 *
 *   project_activity.created_at · project_status_requests.created_at · scrum_notes.held_at
 *   meetings.created_at · context_documents.updated_at · finance_entries.created_at
 *   revenue_entries.created_at · ai_calls.created_at
 *
 * A `project_status_requests` row produces two log entries (opened, answered) and one mark,
 * so archiving the request hides both of them. That is stated on the page.
 *
 * AI-call telemetry is the one trail that carries its own archive flag: a mark would have to
 * name a `source` the audit loader never consults, so `ai_calls.archived_at` *is* the mark.
 * It is aged by `created_at`, counted here, and archived by `archiveAiCallsBefore` — still
 * additive, still reversible by the same rule (there is no un-archive path).
 */
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import {
  AUDIT_SOURCE_LABEL,
  RETENTION_DEFAULT_DAYS,
  RETENTION_WINDOWS,
  retentionLabel,
  type AuditRetentionRunDTO,
  type AuditSource,
  type RetentionOverviewDTO,
  type RetentionTrailDTO,
  type RetentionWindow,
} from "./types";

const SETTING_KEY = "audit_retention";
/** Rows a single run may hide per trail; the page reports when this bound is reached. */
export const RETENTION_RUN_CAP = 5000;

/** Trails retention applies to. The `audit` trail itself is never archived, and
 *  verification evidence keeps its own retention story (a later phase), so it is
 *  not part of the retention windows in v1. */
export type RetentionTrail = Exclude<AuditSource, "audit" | "verification" | "approval_request" | "remote_execution" | "enterprise_reset" | "tool_execution">;

/**
 * Trails whose archive state lives in `audit_archive_marks`. `ai_call` is deliberately absent:
 * its rows carry `archived_at` themselves, so writing a mark for one would name a source the
 * audit loader never reads.
 */
export const MARK_FREE_TRAILS = ["ai_call"] as const satisfies readonly RetentionTrail[];
export const isMarkFreeTrail = (source: RetentionTrail): boolean =>
  (MARK_FREE_TRAILS as readonly string[]).includes(source);

/** Panel order, and the single list the page and the action iterate. */
export const RETENTION_TRAILS: RetentionTrail[] = [
  "project_activity",
  "status_request",
  "standup",
  "meeting",
  "context",
  "finance",
  "revenue",
  "ai_call",
];

/** Ids older than the cutoff, newest-first storage irrelevant; the cap is disclosed. */
const olderIds: Record<RetentionTrail, (cutoff: Date) => Promise<number[]>> = {
  project_activity: async (cutoff) =>
    (await db.select({ id: s.projectActivity.id }).from(s.projectActivity).where(lt(s.projectActivity.createdAt, cutoff)).limit(RETENTION_RUN_CAP)).map((row) => row.id),
  status_request: async (cutoff) =>
    (await db.select({ id: s.projectStatusRequests.id }).from(s.projectStatusRequests).where(lt(s.projectStatusRequests.createdAt, cutoff)).limit(RETENTION_RUN_CAP)).map((row) => row.id),
  standup: async (cutoff) =>
    (await db.select({ id: s.scrumNotes.id }).from(s.scrumNotes).where(lt(s.scrumNotes.heldAt, cutoff)).limit(RETENTION_RUN_CAP)).map((row) => row.id),
  meeting: async (cutoff) =>
    (await db.select({ id: s.meetings.id }).from(s.meetings).where(lt(s.meetings.createdAt, cutoff)).limit(RETENTION_RUN_CAP)).map((row) => row.id),
  context: async (cutoff) =>
    (await db.select({ id: s.contextDocuments.id }).from(s.contextDocuments).where(lt(s.contextDocuments.updatedAt, cutoff)).limit(RETENTION_RUN_CAP)).map((row) => row.id),
  finance: async (cutoff) =>
    (await db.select({ id: s.financeEntries.id }).from(s.financeEntries).where(lt(s.financeEntries.createdAt, cutoff)).limit(RETENTION_RUN_CAP)).map((row) => row.id),
  revenue: async (cutoff) =>
    (await db.select({ id: s.revenueEntries.id }).from(s.revenueEntries).where(lt(s.revenueEntries.createdAt, cutoff)).limit(RETENTION_RUN_CAP)).map((row) => row.id),
  // Already-hidden rows are not candidates again, which is why this one filters on both columns.
  ai_call: async (cutoff) =>
    (
      await db
        .select({ id: s.aiCalls.id })
        .from(s.aiCalls)
        .where(and(lt(s.aiCalls.createdAt, cutoff), isNull(s.aiCalls.archivedAt)))
        .limit(RETENTION_RUN_CAP)
    ).map((row) => row.id),
};

interface TrailCounts {
  total: number;
  outside: number;
  oldest: number | null;
  newest: number | null;
}

/** Exact aggregates per trail; `cutoff` is milliseconds, or null for "keep everything". */
const trailCount: Record<RetentionTrail, (cutoff: number | null) => Promise<TrailCounts>> = {
  project_activity: async (cutoff) => countOf(s.projectActivity, s.projectActivity.createdAt, cutoff),
  status_request: async (cutoff) => countOf(s.projectStatusRequests, s.projectStatusRequests.createdAt, cutoff),
  standup: async (cutoff) => countOf(s.scrumNotes, s.scrumNotes.heldAt, cutoff),
  meeting: async (cutoff) => countOf(s.meetings, s.meetings.createdAt, cutoff),
  context: async (cutoff) => countOf(s.contextDocuments, s.contextDocuments.updatedAt, cutoff),
  finance: async (cutoff) => countOf(s.financeEntries, s.financeEntries.createdAt, cutoff),
  revenue: async (cutoff) => countOf(s.revenueEntries, s.revenueEntries.createdAt, cutoff),
  ai_call: async (cutoff) => countOf(s.aiCalls, s.aiCalls.createdAt, cutoff),
};

async function countOf(
  table:
    | typeof s.projectActivity
    | typeof s.projectStatusRequests
    | typeof s.scrumNotes
    | typeof s.meetings
    | typeof s.contextDocuments
    | typeof s.financeEntries
    | typeof s.revenueEntries
    | typeof s.aiCalls,
  column: Parameters<typeof lt>[0],
  cutoff: number | null,
): Promise<TrailCounts> {
  const [row] = await db
    .select({
      total: sql<number>`count(*)`,
      outside: cutoff === null ? sql<number>`0` : sql<number>`coalesce(sum(case when ${column} < ${cutoff} then 1 else 0 end), 0)`,
      oldest: sql<number | null>`min(${column})`,
      newest: sql<number | null>`max(${column})`,
    })
    .from(table);
  return {
    total: Number(row?.total ?? 0),
    outside: Number(row?.outside ?? 0),
    oldest: row?.oldest === null || row?.oldest === undefined ? null : Number(row.oldest),
    newest: row?.newest === null || row?.newest === undefined ? null : Number(row.newest),
  };
}

export function isRetentionWindow(value: unknown): value is RetentionWindow {
  return typeof value === "number" && (RETENTION_WINDOWS as readonly number[]).includes(value);
}

/** Reads the stored policy, falling back to the documented default when unset or invalid. */
export function parseRetention(raw: string | null | undefined): RetentionWindow {
  if (!raw) return RETENTION_DEFAULT_DAYS;
  try {
    const parsed = JSON.parse(raw) as { windowDays?: unknown };
    return isRetentionWindow(parsed.windowDays) ? parsed.windowDays : RETENTION_DEFAULT_DAYS;
  } catch {
    return RETENTION_DEFAULT_DAYS;
  }
}

export async function getRetentionDays(): Promise<RetentionWindow> {
  const [row] = await db
    .select({ value: s.assistantSettings.value })
    .from(s.assistantSettings)
    .where(eq(s.assistantSettings.key, SETTING_KEY))
    .limit(1);
  return parseRetention(row?.value);
}

/** Writes the window. Callers validate first; this only stores a known-good value. */
export async function saveRetentionDays(days: RetentionWindow): Promise<void> {
  await db
    .insert(s.assistantSettings)
    .values({ key: SETTING_KEY, value: JSON.stringify({ windowDays: days }), updatedAt: new Date() })
    .onConflictDoUpdate({
      target: s.assistantSettings.key,
      set: { value: JSON.stringify({ windowDays: days }), updatedAt: new Date() },
    });
}

/** Null when the window keeps everything. */
export function retentionCutoff(days: number, now = new Date()): Date | null {
  if (!Number.isFinite(days) || days <= 0) return null;
  return new Date(now.getTime() - days * 86_400_000);
}

async function loadMarks(): Promise<{ set: Set<string>; bySource: Map<string, number> }> {
  const rows = await db
    .select({ source: s.auditArchiveMarks.source, sourceId: s.auditArchiveMarks.sourceId })
    .from(s.auditArchiveMarks)
    .limit(50_000);
  const set = new Set(rows.map((row) => `${row.source}:${row.sourceId}`));
  const bySource = new Map<string, number>();
  for (const row of rows) bySource.set(row.source, (bySource.get(row.source) ?? 0) + 1);
  return { set, bySource };
}

/**
 * Rows older than the cutoff that no run has hidden yet. Shared by the panel's candidate
 * count and the archive action, so the number shown is the number that would move.
 */
export async function collectRetentionCandidates(
  cutoff: Date,
  marks?: Set<string>,
): Promise<{ source: RetentionTrail; ids: number[] }[]> {
  const markSet = marks ?? (await loadMarks()).set;
  const results = await Promise.all(
    RETENTION_TRAILS.map(async (source) => {
      const ids = await olderIds[source](cutoff);
      return { source, ids: ids.filter((id) => !markSet.has(`${source}:${id}`)) };
    }),
  );
  return results;
}

async function recentRuns(limit = 10): Promise<AuditRetentionRunDTO[]> {
  const rows = await db
    .select({
      id: s.auditRuns.id,
      kind: s.auditRuns.kind,
      windowDays: s.auditRuns.windowDays,
      cutoffAt: s.auditRuns.cutoffAt,
      rowCount: s.auditRuns.rowCount,
      createdAt: s.auditRuns.createdAt,
      actorName: s.agents.name,
    })
    .from(s.auditRuns)
    .leftJoin(s.agents, eq(s.agents.id, s.auditRuns.actorId))
    .orderBy(desc(s.auditRuns.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind === "window" ? "window" : "archive",
    windowDays: row.windowDays,
    cutoff: row.cutoffAt.toISOString(),
    rowCount: row.rowCount,
    actorName: row.actorName ?? "Removed bot",
    createdAt: row.createdAt.toISOString(),
  }));
}

/** Everything the retention panel shows, in one read. */
export async function getRetentionOverview(): Promise<RetentionOverviewDTO> {
  const days = await getRetentionDays();
  const cutoff = retentionCutoff(days);
  const cutoffMs = cutoff ? cutoff.getTime() : null;
  const [{ set: marks, bySource }, counts, runs] = await Promise.all([
    loadMarks(),
    Promise.all(RETENTION_TRAILS.map((source) => trailCount[source](cutoffMs))),
    recentRuns(),
  ]);
  const candidates = cutoff ? await collectRetentionCandidates(cutoff, marks) : [];

  const trails: RetentionTrailDTO[] = RETENTION_TRAILS.map((source, index) => {
    const row = counts[index];
    const total = row.total;
    const outside = cutoff ? row.outside : 0;
    return {
      source,
      label: AUDIT_SOURCE_LABEL[source],
      total,
      inside: total - outside,
      outside,
      archived: bySource.get(source) ?? 0,
      oldestAt: row.oldest === null ? null : new Date(row.oldest).toISOString(),
      newestAt: row.newest === null ? null : new Date(row.newest).toISOString(),
    };
  });

  const totals = trails.reduce(
    (acc, trail) => ({
      total: acc.total + trail.total,
      inside: acc.inside + trail.inside,
      outside: acc.outside + trail.outside,
      archived: acc.archived + trail.archived,
    }),
    { total: 0, inside: 0, outside: 0, archived: 0 },
  );

  return {
    windowDays: days,
    windowLabel: retentionLabel(days),
    cutoff: cutoff ? cutoff.toISOString() : null,
    trails,
    totals,
    candidates: candidates.reduce((sum, entry) => sum + entry.ids.length, 0),
    runs,
  };
}

