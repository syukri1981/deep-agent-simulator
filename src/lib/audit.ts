/**
 * The read-only audit trail.
 *
 * The app already keeps append-only records; this module normalises them into one
 * chronological list without editing anything:
 *
 *   project_activity · project_status_requests · scrum_notes · meetings ·
 *   context_documents · finance_entries · revenue_entries · verification_evidence ·
 *   enterprise_resets · approval_requests · remote_execution_jobs · ai_calls
 *
 * A dedicated source, `audit`, carries the retention runs themselves, so the log audits its
 * own archiving.
 *
 * `ai_calls` is harness telemetry, not a governance record, so its entry is a compact summary
 * that links to the diagnostic detail on `/ai-calls`. Its archive state is the row's own
 * `archived_at`, not a mark, so a retention run over telemetry needs no extra table — see
 * `ai-calls.ts`. Only the usage the provider reported is stated. Retention never deletes: a run writes `audit_runs` plus one
 * `audit_archive_marks` row per hidden record, and this module simply honours those marks.
 *
 * Actors are keyed, not named. Every trail row now snapshots the actor's name at write time
 * (so a rename or a deletion cannot rewrite history); rows written before that column
 * existed resolve their name from the roster and say so. `id-7` and `name-Juno` are
 * different keys, so two bots that share a name are never merged.
 *
 * Two honest caveats, both surfaced in the UI: a context document is not versioned, so its
 * row reports the last save; and the query is bounded (the newest rows per source), which
 * is plenty for a simulation but would need real pagination in SQL for a large trail.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import type {
  AuditActorPageDTO,
  AuditActorOptionDTO,
  AuditEntryDTO,
  AuditQuery,
  AuditPageDTO,
  AuditSource,
} from "./types";
import { AUDIT_SOURCES, AUDIT_SOURCE_LABEL, TOOL_REQUEST_STATUS_LABEL, retentionLabel } from "./types";
import { AI_CALL_STATUS_LABEL, AI_CALL_WORKFLOW_LABEL, isAiCallStatus, isAiCallWorkflow } from "./ai-call-format";
import { TOOL_TERMINAL_STATUSES } from "./tooling/contracts";

/** Newest rows read per source before filtering. Documented in the page footer. */
export const AUDIT_SOURCE_CAP = 1000;
export const AUDIT_PAGE_SIZE = 25;

const actionText = (action: string) => action.replace(/_/g, " ");

type NameSource = AuditEntryDTO["actorNameSource"];
type RosterAgent = { id: number; name: string; title: string; rank: string; department: string };

interface RawTrail {
  activity: (typeof s.projectActivity.$inferSelect)[];
  requests: (typeof s.projectStatusRequests.$inferSelect)[];
  standups: (typeof s.scrumNotes.$inferSelect)[];
  meetings: (typeof s.meetings.$inferSelect)[];
  contexts: (typeof s.contextDocuments.$inferSelect)[];
  finance: (typeof s.financeEntries.$inferSelect)[];
  revenue: (typeof s.revenueEntries.$inferSelect)[];
  enterpriseResets: (typeof s.enterpriseResets.$inferSelect)[];
  runs: (typeof s.auditRuns.$inferSelect)[];
  links: (typeof s.verificationLinks.$inferSelect)[];
  verification: (typeof s.verificationSnapshots.$inferSelect)[];
  aiCalls: (typeof s.aiCalls.$inferSelect)[];
  toolRequests: (typeof s.toolExecutionRequests.$inferSelect)[];
  agents: RosterAgent[];
  projects: { id: number; code: string; name: string; leadId: number | null }[];
}

async function loadTrail(): Promise<RawTrail> {
  const [
    activity,
    requests,
    standups,
    meetings,
    contexts,
    finance,
    revenue,
    enterpriseResets,
    runs,
    links,
    verification,
    aiCalls,
    toolRequests,
    agents,
    projects,
  ] = await Promise.all([
    db.select().from(s.projectActivity).orderBy(desc(s.projectActivity.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.projectStatusRequests).orderBy(desc(s.projectStatusRequests.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.scrumNotes).orderBy(desc(s.scrumNotes.heldAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.meetings).orderBy(desc(s.meetings.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.contextDocuments).orderBy(desc(s.contextDocuments.updatedAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.financeEntries).orderBy(desc(s.financeEntries.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.revenueEntries).orderBy(desc(s.revenueEntries.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.enterpriseResets).orderBy(desc(s.enterpriseResets.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.auditRuns).orderBy(desc(s.auditRuns.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.verificationLinks).orderBy(desc(s.verificationLinks.createdAt)),
    db.select().from(s.verificationSnapshots).orderBy(desc(s.verificationSnapshots.fetchedAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.aiCalls).orderBy(desc(s.aiCalls.createdAt)).limit(AUDIT_SOURCE_CAP),
    db.select().from(s.toolExecutionRequests)
      .where(inArray(s.toolExecutionRequests.status, [...TOOL_TERMINAL_STATUSES]))
      .orderBy(desc(s.toolExecutionRequests.updatedAt))
      .limit(AUDIT_SOURCE_CAP),
    db
      .select({ id: s.agents.id, name: s.agents.name, title: s.agents.title, rank: s.agents.rank, department: s.agents.department })
      .from(s.agents),
    db.select({ id: s.projects.id, code: s.projects.code, name: s.projects.name, leadId: s.projects.leadId }).from(s.projects),
  ]);
  return { activity, requests, standups, meetings, contexts, finance, revenue, enterpriseResets, runs, links, verification, aiCalls, toolRequests, agents, projects };
}

/**
 * Fetch marks only for the bounded source rows being normalised. This keeps the work capped
 * at AUDIT_SOURCE_CAP per trail without silently dropping recent clean-start marks behind an
 * arbitrary global mark limit.
 */
async function loadArchiveMarks(trail: RawTrail): Promise<Set<string>> {
  const sources: [string, number[]][] = [
    ["project_activity", trail.activity.map((row) => row.id)],
    ["status_request", trail.requests.map((row) => row.id)],
    ["standup", trail.standups.map((row) => row.id)],
    ["meeting", trail.meetings.map((row) => row.id)],
    ["context", trail.contexts.map((row) => row.id)],
    ["finance", trail.finance.map((row) => row.id)],
    ["revenue", trail.revenue.map((row) => row.id)],
  ];
  const rows = await Promise.all(sources.map(async ([source, ids]) => {
    if (!ids.length) return [];
    return db.select({ source: s.auditArchiveMarks.source, sourceId: s.auditArchiveMarks.sourceId })
      .from(s.auditArchiveMarks)
      .where(and(eq(s.auditArchiveMarks.source, source), inArray(s.auditArchiveMarks.sourceId, ids)))
      .limit(ids.length);
  }));
  return new Set(rows.flat().map((row) => `${row.source}:${row.sourceId}`));
}

/** The identity key for a trail row: the id when recorded, otherwise the recorded name. */
export function actorKeyFor(actorId: number | null, actorName: string): string {
  return actorId !== null ? `id-${actorId}` : `name-${encodeURIComponent(actorName)}`;
}

/** Parses an actor key from a URL. Returns null for anything that is not a key. */
export function parseActorKey(raw: string): { kind: "id"; id: number } | { kind: "name"; name: string } | null {
  const value = (raw ?? "").trim();
  if (value.startsWith("id-")) {
    const id = Number(value.slice(3));
    return Number.isInteger(id) && id > 0 ? { kind: "id", id } : null;
  }
  if (value.startsWith("name-")) {
    const encoded = value.slice(5);
    let name = encoded;
    try {
      name = decodeURIComponent(encoded);
    } catch {
      name = encoded;
    }
    return name ? { kind: "name", name } : null;
  }
  return null;
}

function normalise(trail: RawTrail, marks: Set<string>): AuditEntryDTO[] {
  const roster = new Map(trail.agents.map((agent) => [agent.id, agent.name]));
  const projectCode = new Map(trail.projects.map((project) => [project.id, project.code]));
  const projectName = new Map(trail.projects.map((project) => [project.id, project.name]));
  const projectLead = new Map(trail.projects.map((project) => [project.id, project.leadId]));
  const linkFor = new Map(trail.links.map((link) => [link.id, link]));
  const hrefFor = (projectId: number | null, fallback: string) =>
    projectId === null ? fallback : `/dashboard?project=${projectId}`;
  const codeFor = (projectId: number | null) => (projectId === null ? null : projectCode.get(projectId) ?? null);

  /** The name as recorded, else resolved from the roster now; the source travels with it. */
  const who = (actorId: number | null, recorded: string, fallback = "System"): { name: string; source: NameSource } => {
    const snapshot = (recorded ?? "").trim();
    if (snapshot) return { name: snapshot, source: "recorded" };
    if (actorId === null) return { name: fallback, source: "none" };
    const live = roster.get(actorId);
    return live ? { name: live, source: "resolved" } : { name: "Removed bot", source: "none" };
  };

  const entries: AuditEntryDTO[] = [];
  /** Every entry carries its trail row id, so a mark can hide the whole record. */
  const push = (entry: Omit<AuditEntryDTO, "archived" | "actorKey"> & { archivedOverride?: boolean }) => {
    const { archivedOverride, ...rest } = entry;
    entries.push({
      ...rest,
      actorKey: actorKeyFor(rest.actorId, rest.actorName),
      // A trail that archives itself (telemetry) states its own flag; everything else uses a mark.
      archived: archivedOverride ?? marks.has(`${rest.source}:${rest.sourceId}`),
    });
  };

  for (const row of trail.activity) {
    const actor = who(row.actorId, row.actorName);
    push({
      key: `activity-${row.id}`,
      source: "project_activity",
      sourceId: row.id,
      at: row.createdAt.toISOString(),
      actorId: row.actorId,
      actorName: actor.name,
      actorNameSource: actor.source,
      projectId: row.projectId,
      projectCode: codeFor(row.projectId),
      action: actionText(row.action),
      detail: row.detail || `${actionText(row.action)} on ${projectName.get(row.projectId) ?? "a project"}.`,
      href: hrefFor(row.projectId, "/dashboard"),
    });
  }

  for (const row of trail.requests) {
    const requester = who(row.requestedById, row.requestedByName);
    push({
      key: `request-${row.id}-open`,
      source: "status_request",
      sourceId: row.id,
      at: row.createdAt.toISOString(),
      actorId: row.requestedById,
      actorName: requester.name,
      actorNameSource: requester.source,
      projectId: row.projectId,
      projectCode: codeFor(row.projectId),
      action: "status request opened",
      detail: `${row.note || "Refresh the project status."} Addressed to ${who(row.targetId, row.targetName, "a manager").name}.`,
      href: hrefFor(row.projectId, "/dashboard"),
    });
    if (row.resolvedAt) {
      const resolver = who(row.resolvedById, row.resolvedByName);
      push({
        key: `request-${row.id}-${row.status}`,
        source: "status_request",
        sourceId: row.id,
        at: row.resolvedAt.toISOString(),
        actorId: row.resolvedById,
        actorName: resolver.name,
        actorNameSource: resolver.source,
        projectId: row.projectId,
        projectCode: codeFor(row.projectId),
        action: `status request ${row.status === "cancelled" ? "cancelled" : "answered"}`,
        detail: `Request from ${requester.name} closed.`,
        href: hrefFor(row.projectId, "/dashboard"),
      });
    }
  }

  for (const row of trail.standups) {
    const leadId = projectLead.get(row.projectId) ?? null;
    const lead = who(leadId, row.leadName, "Project lead");
    push({
      key: `standup-${row.id}`,
      source: "standup",
      sourceId: row.id,
      at: row.heldAt.toISOString(),
      actorId: leadId,
      actorName: lead.name,
      actorNameSource: lead.source,
      projectId: row.projectId,
      projectCode: codeFor(row.projectId),
      action: "stand-up held",
      detail: `${row.entries.length} updates · ${row.summary.slice(0, 160)}${row.summary.length > 160 ? "…" : ""}`,
      href: hrefFor(row.projectId, "/dashboard"),
    });
  }

  for (const row of trail.meetings) {
    const participants = Array.isArray(row.participantIds) ? row.participantIds.length : 0;
    const caller = who(row.callerId, row.callerName);
    push({
      key: `meeting-${row.id}`,
      source: "meeting",
      sourceId: row.id,
      at: row.createdAt.toISOString(),
      actorId: row.callerId,
      actorName: caller.name,
      actorNameSource: caller.source,
      projectId: null,
      projectCode: null,
      action: row.kind === "summon" ? "urgent meeting summoned" : row.kind === "smallTalk" ? "small talk held" : "meeting held",
      detail: `“${row.topic}” with ${participants} ${participants === 1 ? "participant" : "participants"} · written by ${row.sourceLabel || row.source}.`,
      href: "/organization",
    });
  }

  for (const row of trail.contexts) {
    const author = who(row.authorId, row.authorName);
    push({
      key: `context-${row.id}`,
      source: "context",
      sourceId: row.id,
      at: row.updatedAt.toISOString(),
      actorId: row.authorId,
      actorName: author.name,
      actorNameSource: author.source,
      projectId: null,
      projectCode: null,
      action: "context document saved",
      detail: `“${row.title}” for ${row.audience} and above · last save (documents are not versioned).`,
      href: "/contexts",
    });
  }

  for (const row of trail.finance) {
    const creator = who(row.createdById, row.createdByName);
    push({
      key: `finance-${row.id}`,
      source: "finance",
      sourceId: row.id,
      at: row.createdAt.toISOString(),
      actorId: row.createdById,
      actorName: creator.name,
      actorNameSource: creator.source,
      projectId: row.projectId,
      projectCode: codeFor(row.projectId),
      action: `cost recorded (${row.category})`,
      detail: `${row.description} · ${(row.amountMinor / 1).toLocaleString("id-ID")} IDR incurred ${row.incurredOn}.`,
      href: "/finance",
    });
  }

  for (const row of trail.revenue) {
    const creator = who(row.createdById, row.createdByName);
    push({
      key: `revenue-${row.id}`,
      source: "revenue",
      sourceId: row.id,
      at: row.createdAt.toISOString(),
      actorId: row.createdById,
      actorName: creator.name,
      actorNameSource: creator.source,
      projectId: row.projectId,
      projectCode: codeFor(row.projectId),
      action: `revenue recognised (${row.stream})`,
      detail: `${row.description} · ${(row.amountMinor / 1).toLocaleString("id-ID")} IDR recognised ${row.recognisedOn}.`,
      href: "/finance",
    });
  }

  for (const row of trail.verification) {
    const link = linkFor.get(row.linkId);
    const actorName = (row.actorName ?? "").trim() || "System";
    const truncatedJson = row.truncatedJson as { runs?: boolean; workflows?: boolean } | null;
    const truncated = Boolean(truncatedJson?.runs || truncatedJson?.workflows);
    push({
      key: `verification-${row.id}`,
      source: "verification",
      sourceId: row.id,
      at: row.fetchedAt.toISOString(),
      actorId: row.actorId,
      actorName,
      actorNameSource: "recorded",
      projectId: link?.projectId ?? null,
      projectCode: codeFor(link?.projectId ?? null),
      action: "verification evidence pulled",
      detail: `${row.verdict} under ${row.verdictMethod} for “${link?.targetName ?? row.targetName}”${truncated ? " · partial pull" : ""}`,
      href: hrefFor(link?.projectId ?? null, "/dashboard"),
    });
  }

  for (const row of trail.enterpriseResets) {
    push({
      key: `enterprise-reset-${row.id}`,
      source: "enterprise_reset",
      sourceId: row.id,
      at: row.createdAt.toISOString(),
      actorId: row.actorId,
      actorName: row.actorName,
      actorNameSource: row.actorName ? "recorded" : "none",
      projectId: null,
      projectCode: null,
      action: `clean start (${row.scope.replaceAll("_", " ")})`,
      detail: row.note,
      href: "/agents",
    });
  }

  /**
   * Harness telemetry. One line per provider attempt: what ran, whether it worked, and the
   * usage the provider reported. The row's own `archived_at` is its archive state, so no mark
   * lookup is involved. Token figures are stated only when the provider reported them.
   */
  for (const row of trail.aiCalls) {
    const usage =
      row.usageSource === "provider" && (row.inputTokens !== null || row.outputTokens !== null)
        ? ` · ${row.inputTokens ?? "?"}+${row.outputTokens ?? "?"} tokens`
        : " · no usage reported";
    push({
      key: `ai-call-${row.id}`,
      source: "ai_call",
      sourceId: row.id,
      at: row.createdAt.toISOString(),
      actorId: row.actorId,
      actorName: who(row.actorId, row.actorName).name,
      actorNameSource: (row.actorName ?? "").trim() ? "recorded" : row.actorId === null ? "none" : "resolved",
      projectId: null,
      projectCode: null,
      action: `AI call (${AI_CALL_WORKFLOW_LABEL[isAiCallWorkflow(row.workflow) ? row.workflow : "chat"]})`,
      detail: `${row.provider}/${row.modelId} · ${AI_CALL_STATUS_LABEL[isAiCallStatus(row.status) ? row.status : "error"]}${usage} · ${row.latencyMs} ms`,
      href: `/ai-calls?call=${encodeURIComponent(row.callId)}`,
      // Telemetry is archived by its own column; the mark set never carries an `ai_call` key.
      archivedOverride: row.archivedAt !== null,
    });
  }

  /** Terminal harness outcomes only. The projection intentionally excludes arguments, results and token hashes. */
  for (const row of trail.toolRequests) {
    const actorName = row.principalNameSnapshot.trim() || "System";
    const reason = row.errorCategory ? ` · ${row.errorCategory}` : "";
    push({
      key: `tool-execution-${row.id}`,
      source: "tool_execution",
      sourceId: row.id,
      at: row.updatedAt.toISOString(),
      actorId: row.principalAgentId,
      actorName,
      actorNameSource: row.principalNameSnapshot.trim() ? "recorded" : "none",
      projectId: null,
      projectCode: null,
      action: `${row.toolName} ${row.status}`,
      detail: `${row.toolName} v${row.toolVersion} · ${TOOL_REQUEST_STATUS_LABEL[row.status]} · ${actorName}${reason}`,
      href: "/audit",
    });
  }

  // Retention runs are part of the trail, never hidden by it.
  for (const run of trail.runs) {
    const cutoff = run.cutoffAt.toISOString().slice(0, 10);
    const actor = who(run.actorId, run.actorName);
    push({
      key: `audit-${run.id}`,
      source: "audit",
      sourceId: run.id,
      at: run.createdAt.toISOString(),
      actorId: run.actorId,
      actorName: actor.name,
      actorNameSource: actor.source,
      projectId: null,
      projectCode: null,
      action: run.kind === "window" ? "retention window changed" : "retention run",
      detail:
        run.kind === "window"
          ? `Window set to ${retentionLabel(run.windowDays)}${run.windowDays > 0 ? ` · cutoff ${cutoff}` : ""}. No row was deleted.`
          : `${run.rowCount} ${run.rowCount === 1 ? "record" : "records"} older than ${cutoff} hidden from the default list (${retentionLabel(run.windowDays)} window). Nothing was deleted.`,
      href: run.kind === "window" ? "/audit#retention" : "/audit?state=archived",
    });
  }

  return entries.sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
}

function applyFilters(entries: AuditEntryDTO[], query: AuditQuery): AuditEntryDTO[] {
  const from = query.from || "";
  const to = query.to || "";
  return entries.filter((entry) => {
    if (query.projectId !== null && entry.projectId !== query.projectId) return false;
    if (query.source !== "all" && entry.source !== query.source) return false;
    if (query.actor && entry.actorKey !== query.actor) return false;
    if (query.state === "active" && entry.archived) return false;
    if (query.state === "archived" && !entry.archived) return false;
    const day = entry.at.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  });
}

async function loadEntries(): Promise<{ all: AuditEntryDTO[]; roster: RosterAgent[] }> {
  const trail = await loadTrail();
  const marks = await loadArchiveMarks(trail);
  return { all: normalise(trail, marks), roster: trail.agents };
}

/** Every actor in the trail, keyed by id where one exists, with how many rows each holds. */
function actorOptions(entries: AuditEntryDTO[]): AuditActorOptionDTO[] {
  const seen = new Map<string, AuditActorOptionDTO>();
  for (const entry of entries) {
    const existing = seen.get(entry.actorKey);
    if (existing) {
      existing.count += 1;
      continue;
    }
    seen.set(entry.actorKey, {
      key: entry.actorKey,
      name: entry.actorName,
      count: 1,
      hasId: entry.actorId !== null,
    });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/** The full filtered trail, capped for export. */
export async function getAuditEntries(query: AuditQuery, cap = 5000): Promise<AuditEntryDTO[]> {
  const { all } = await loadEntries();
  return applyFilters(all, query).slice(0, cap);
}

/** One page of the trail, plus the actor list for the filter select. */
export async function getAuditPage(query: AuditQuery): Promise<AuditPageDTO> {
  const { all } = await loadEntries();
  const filtered = applyFilters(all, query);
  const pageSize = AUDIT_PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, query.page), pages);
  return {
    entries: filtered.slice((page - 1) * pageSize, page * pageSize),
    total: filtered.length,
    page,
    pageSize,
    pages,
    actors: actorOptions(all),
    archived: filtered.filter((entry) => entry.archived).length,
  };
}

/**
 * The focused view for one actor, built from the same normalised trail and caps as the
 * list — there is no second data path. Returns null for a key that cannot resolve to any
 * record or to a bot on the roster.
 */
export async function getAuditActorPage(rawKey: string, query: AuditQuery): Promise<AuditActorPageDTO | null> {
  const parsed = parseActorKey(rawKey);
  if (!parsed) return null;

  const { all, roster } = await loadEntries();
  const key = parsed.kind === "id" ? `id-${parsed.id}` : actorKeyFor(null, parsed.name);
  const actorEntries = all.filter((entry) => entry.actorKey === key);
  const agent = parsed.kind === "id" ? roster.find((entry) => entry.id === parsed.id) ?? null : null;
  if (!actorEntries.length && !agent) return null;

  const display = actorEntries[0] ?? null;
  const name = display?.actorName ?? agent?.name ?? (parsed.kind === "name" ? parsed.name : "Unknown bot");
  const nameSource: NameSource = actorEntries.some((entry) => entry.actorNameSource === "recorded")
    ? "recorded"
    : parsed.kind === "id"
      ? "resolved"
      : "none";

  const trails = AUDIT_SOURCES.map((source) => ({
    source,
    label: AUDIT_SOURCE_LABEL[source],
    count: actorEntries.filter((entry) => entry.source === source).length,
  })).filter((row) => row.count > 0);

  const projectCounts = new Map<number, { id: number; code: string; count: number }>();
  for (const entry of actorEntries) {
    if (entry.projectId === null) continue;
    const existing = projectCounts.get(entry.projectId);
    if (existing) existing.count += 1;
    else projectCounts.set(entry.projectId, { id: entry.projectId, code: entry.projectCode ?? `#${entry.projectId}`, count: 1 });
  }

  const filtered = applyFilters(actorEntries, { ...query, actor: key });
  const pageSize = AUDIT_PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, query.page), pages);
  const newest = actorEntries[0] ?? null;
  const oldest = actorEntries[actorEntries.length - 1] ?? null;

  return {
    key,
    name,
    nameSource,
    actorId: parsed.kind === "id" ? parsed.id : null,
    current: agent ? { name: agent.name, title: agent.title, rank: agent.rank, department: agent.department } : null,
    total: actorEntries.length,
    archived: actorEntries.filter((entry) => entry.archived).length,
    first: oldest ? { at: oldest.at, action: oldest.action } : null,
    last: newest ? { at: newest.at, action: newest.action } : null,
    trails,
    projects: [...projectCounts.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    sameName:
      parsed.kind === "id"
        ? roster.filter((other) => other.id !== parsed.id && other.name === name).map((other) => ({ id: other.id, name: other.name, title: other.title }))
        : [],
    entries: filtered.slice((page - 1) * pageSize, page * pageSize),
    filteredTotal: filtered.length,
    page,
    pageSize,
    pages,
  };
}

/** How many rows each trail contributes, shown on the page so the caps are visible. */
export async function auditSourceCounts(): Promise<Record<AuditSource, number>> {
  const rows = await Promise.all(
    [
      db.select({ n: sql<number>`count(*)` }).from(s.projectActivity),
      db.select({ n: sql<number>`count(*)` }).from(s.projectStatusRequests),
      db.select({ n: sql<number>`count(*)` }).from(s.scrumNotes),
      db.select({ n: sql<number>`count(*)` }).from(s.meetings),
      db.select({ n: sql<number>`count(*)` }).from(s.contextDocuments),
      db.select({ n: sql<number>`count(*)` }).from(s.financeEntries),
      db.select({ n: sql<number>`count(*)` }).from(s.revenueEntries),
      db.select({ n: sql<number>`count(*)` }).from(s.verificationSnapshots),
      db.select({ n: sql<number>`count(*)` }).from(s.auditRuns),
      db.select({ n: sql<number>`count(*)` }).from(s.approvalRequests),
      db.select({ n: sql<number>`count(*)` }).from(s.remoteExecutionJobs),
      db.select({ n: sql<number>`count(*)` }).from(s.enterpriseResets),
      db.select({ n: sql<number>`count(*)` }).from(s.aiCalls),
      db.select({ n: sql<number>`count(*)` }).from(s.toolExecutionRequests)
        .where(inArray(s.toolExecutionRequests.status, [...TOOL_TERMINAL_STATUSES])),
    ],
  );
  const counts = Object.fromEntries(AUDIT_SOURCES.map((source, index) => [source, Number(rows[index][0]?.n ?? 0)]));
  return counts as Record<AuditSource, number>;
}

/** CSV of the current filter, generated on the server. */
export function auditCsv(entries: AuditEntryDTO[]): string {
  const header = ["id", "timestamp", "source", "actor", "project", "action", "detail", "link", "archived"];
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const lines = entries.map((entry) =>
    [
      entry.key,
      entry.at,
      entry.source,
      entry.actorName,
      entry.projectCode ?? "",
      entry.action,
      entry.detail,
      entry.href,
      entry.archived ? "yes" : "no",
    ]
      .map((value) => escape(String(value)))
      .join(","),
  );
  return [header.join(","), ...lines].join("\r\n");
}
