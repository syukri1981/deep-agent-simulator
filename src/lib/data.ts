import { asc, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import type { VerificationExecutor } from "./verification/types";
import type { VerificationLinkDTO, VerificationSnapshotDTO } from "./types";
import type { VerificationVerdict } from "./verification/verdict";
import { ensureContextSeed, ensureFinanceSeed, ensureForecastSeed, ensureSeed, ensureSkillDefinitions, ensureSprintHistory } from "@/db/seed";
import { getConnections } from "./ai";
import { normalizeHeaders } from "./provider-request";
import { keySlotIndexFor } from "./provider-slots";
import { getRequestOptions } from "./request-options";
import { computeExpected, computeHealth, computeProgress, daysUntil } from "./projects";
import { currentPhaseKey, isPhaseStatus, isSdlcPhaseKey, phaseProgress, SDLC_PHASES } from "./sdlc";
import { clampPriorityLevel, normalizeProjectPolicy, priorityLabelForLevel } from "./project-policy";
import { normalizeManagementStyle } from "./management-style";
import { composeSharedContext, contextPromptBlock, parseSharedContext, SHARED_CONTEXT_KEY } from "./contexts";
import { resolveSkillDefinition } from "./skills";
import type {
  AgentDTO,
  ContextDocumentDTO,
  FinanceCategory,
  FinanceEntryDTO,
  RevenueStream,
  FinanceProjectLineDTO,
  FinanceReportDTO,
  FinanceView,
  NotificationCategory,
  NotificationDTO,
  ProjectBudgetDTO,
  RevenueEntryDTO,
  MeetingDTO,
  PhaseReportDTO,
  ProjectAction,
  ProjectActivityDTO,
  ProjectPhaseDTO,
  ProjectStatusRequestDTO,
  DressCodeDTO,
  DressCodeStyle,
  ModelDTO,
  Priority,
  ProjectDTO,
  ProjectKind,
  Provider,
  ScrumEntry,
  ScrumNoteDTO,
  SharedContextDTO,
  SkillDTO,
  SprintDTO,
  TaskDTO,
  TaskStatus,
  Tier,
  Venue,
  VisitorDTO,
  Workspace,
} from "./types";
import { FINANCE_CATEGORIES, REVENUE_STREAMS, TASK_STATUSES } from "./types";
import { defaultOfficeLayout, normalizeOfficeLayout } from "./office-layout";
import { normalizeOrganizations } from "./organizations";
import { ROOMS } from "./office";
import { deriveRank, isRank, type Rank } from "./hierarchy";
import { ensureProjectLifecycle } from "@/db/seed";

const TIERS: Tier[] = ["c_level", "management", "employee", "concierge", "security"];
const PROVIDER_SET: Provider[] = ["openai", "anthropic", "google", "opencode", "opencode_payg"];

export function toScrumNote(row: typeof s.scrumNotes.$inferSelect): ScrumNoteDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    heldAt: row.heldAt.toISOString(),
    summary: row.summary,
    entries: Array.isArray(row.entries) ? (row.entries as ScrumEntry[]) : [],
    source: row.source === "model" ? "model" : "local",
    sourceLabel: row.sourceLabel,
  };
}

export const toPhaseReport = (row: typeof s.projectReports.$inferSelect): PhaseReportDTO => ({
  id: row.id,
  projectId: row.projectId,
  phase: isSdlcPhaseKey(row.phase) ? row.phase : "planning",
  kind: row.kind === "report" ? "report" : "review",
  summary: row.summary,
  body: row.body,
  source: row.source === "model" ? "model" : "local",
  sourceLabel: row.sourceLabel,
  authorId: row.authorId,
  createdAt: row.createdAt.toISOString(),
});

const PROJECT_ACTIONS: ProjectAction[] = [
  "created",
  "archived",
  "restored",
  "phase_status",
  "member_added",
  "member_removed",
  "style",
  "report",
  "status_request",
  "status_request_resolved",
];

export function toVisitor(row: typeof s.visitors.$inferSelect): VisitorDTO {
  return {
    id: row.id,
    fullName: row.fullName,
    company: row.company,
    purpose: row.purpose,
    gender: row.gender,
    hostId: row.hostId,
    badgeCode: row.badgeCode,
    checkedInAt: row.checkedInAt.toISOString(),
    checkedOutAt: row.checkedOutAt ? row.checkedOutAt.toISOString() : null,
  };
}

const DRESS_STYLES: DressCodeStyle[] = ["standard", "casual", "formal", "team_color"];
const toDressCodeDTO = (row: typeof s.dressCodeDays.$inferSelect): DressCodeDTO => ({
  date: row.date,
  label: row.label,
  style: DRESS_STYLES.includes(row.style as DressCodeStyle) ? (row.style as DressCodeStyle) : "standard",
});

export async function getDressCodeDays(): Promise<DressCodeDTO[]> {
  await ensureSeed();
  const today = new Date().toISOString().slice(0, 10);
  const rows = await db.select().from(s.dressCodeDays).where(gte(s.dressCodeDays.date, today)).orderBy(asc(s.dressCodeDays.date)).limit(60);
  return rows.map(toDressCodeDTO);
}

export async function getWorkspace(): Promise<Workspace> {
  await ensureSeed();
  // Projects created before the lifecycle existed still get all seven SDLC phases, and
  // workspaces seeded earlier get skill definitions, context documents and sprint records.
  await Promise.all([ensureProjectLifecycle(), ensureSkillDefinitions(), ensureContextSeed(), ensureSprintHistory(), ensureFinanceSeed(), ensureForecastSeed()]);

  const today = new Date().toISOString().slice(0, 10);
  const [
    agentRows, modelRows, skillRows, linkRows, projectRows, memberRows, taskRows, noteRows, dressCodeRows, layoutRows, organizationRows,
    phaseRows, reportRows, requestRows, activityRows, policyRows, contextRows, sharedRows,
    sprintRows, snapshotRows, budgetRows, financeRows, revenueRows,
  ] = await Promise.all([
    db.select().from(s.agents).where(eq(s.agents.isRetired, false)).orderBy(asc(s.agents.sortOrder), asc(s.agents.id)),
    db.select().from(s.aiModels).orderBy(asc(s.aiModels.id)),
    db.select({ id: s.skills.id, name: s.skills.name, category: s.skills.category, definition: s.skills.definition }).from(s.skills).orderBy(asc(s.skills.category), asc(s.skills.name)),
    db.select().from(s.agentSkills),
    db.select().from(s.projects).orderBy(asc(s.projects.id)),
    db.select().from(s.projectMembers),
    db.select().from(s.tasks).orderBy(asc(s.tasks.id)),
    db.select().from(s.scrumNotes).orderBy(desc(s.scrumNotes.heldAt)).limit(80),
    db.select().from(s.dressCodeDays).where(eq(s.dressCodeDays.date, today)).limit(1),
    db.select({ value: s.assistantSettings.value }).from(s.assistantSettings).where(eq(s.assistantSettings.key, "office_layout")).limit(1),
    db.select({ value: s.assistantSettings.value }).from(s.assistantSettings).where(eq(s.assistantSettings.key, "organizations")).limit(1),
    db.select().from(s.projectPhases).orderBy(asc(s.projectPhases.position)),
    db.select().from(s.projectReports).orderBy(desc(s.projectReports.createdAt)).limit(600),
    db.select().from(s.projectStatusRequests).orderBy(desc(s.projectStatusRequests.createdAt)).limit(200),
    db.select().from(s.projectActivity).orderBy(desc(s.projectActivity.createdAt)).limit(400),
    db.select({ value: s.assistantSettings.value }).from(s.assistantSettings).where(eq(s.assistantSettings.key, "project_policy")).limit(1),
    db.select().from(s.contextDocuments).orderBy(asc(s.contextDocuments.audience), asc(s.contextDocuments.title)),
    db.select({ value: s.assistantSettings.value }).from(s.assistantSettings).where(eq(s.assistantSettings.key, SHARED_CONTEXT_KEY)).limit(1),
    db.select().from(s.projectSprints).orderBy(asc(s.projectSprints.projectId), asc(s.projectSprints.sprintNumber)),
    db.select().from(s.projectSprintSnapshots).orderBy(asc(s.projectSprintSnapshots.capturedAt)),
    db.select().from(s.projectBudgets).orderBy(asc(s.projectBudgets.projectId)),
    db.select().from(s.financeEntries).orderBy(desc(s.financeEntries.incurredOn), desc(s.financeEntries.id)).limit(1000),
    // History only grows: seeded demo rows are included, capped at the documented bound.
    db.select().from(s.revenueEntries).orderBy(desc(s.revenueEntries.recognisedOn), desc(s.revenueEntries.id)).limit(1000),
  ]);

  const agents: AgentDTO[] = agentRows.map((a) => ({
    id: a.id,
    name: a.name,
    title: a.title,
    tier: TIERS.includes(a.tier as Tier) ? (a.tier as Tier) : "employee",
    rank: isRank(a.rank) ? a.rank : deriveRank(a.tier, a.isOwner),
    department: a.department,
    room: a.room,
    deskIndex: a.deskIndex,
    modelId: a.modelId,
    persona: a.persona,
    gender: a.gender,
    avatar: a.avatar,
    accent: a.accent,
    shirtColor: a.shirtColor,
    hairColor: a.hairColor,
    isOwner: a.isOwner,
    shiftStartMin: a.shiftStartMin,
    breakStartMin: a.breakStartMin,
    workMinutes: a.workMinutes,
    breakMinutes: a.breakMinutes,
    overtimeMinutes: a.overtimeMinutes,
    lunchVenue: (a.lunchVenue === "restaurant" ? "restaurant" : "cafeteria") as Venue,
    breakfast: a.breakfast,
    smoker: a.smoker,
    sortOrder: a.sortOrder,
    skillIds: linkRows.filter((l) => l.agentId === a.id).map((l) => l.skillId),
  }));
  const agentOrder = new Map(agents.map((a, i) => [a.id, i]));

  const models: ModelDTO[] = modelRows.map((m) => {
    const provider: Provider = PROVIDER_SET.includes(m.provider as Provider) ? (m.provider as Provider) : "openai";
    return {
      id: m.id,
      label: m.label,
      provider,
      modelId: m.modelId,
      note: m.note,
      // A slot that no longer exists for the provider is ignored, so the model falls back
      // to the provider's primary key instead of failing.
      keySlotIndex: keySlotIndexFor(provider, m.keySlot),
      headers: normalizeHeaders(m.headers),
      userAgent: m.userAgent,
    };
  });

  const agentName = new Map(agents.map((a) => [a.id, a.name]));
  const nameOf = (id: number | null) => (id === null ? "" : agentName.get(id) ?? "Removed bot");

  const projects: ProjectDTO[] = projectRows.map((p) => {
    const tasks: TaskDTO[] = taskRows
      .filter((t) => t.projectId === p.id)
      .map((t) => ({
        id: t.id,
        projectId: t.projectId,
        assigneeId: t.assigneeId,
        title: t.title,
        status: TASK_STATUSES.includes(t.status as TaskStatus) ? (t.status as TaskStatus) : "todo",
        points: t.points,
        updatedAt: t.updatedAt.toISOString(),
      }));
    const memberIds = memberRows
      .filter((m) => m.projectId === p.id)
      .map((m) => m.agentId)
      .sort((a, b) => {
        if (a === p.leadId) return -1;
        if (b === p.leadId) return 1;
        return (agentOrder.get(a) ?? 0) - (agentOrder.get(b) ?? 0);
      });
    const progress = computeProgress(tasks);
    const expected = computeExpected(p.startDate, p.dueDate);
    const daysLeft = daysUntil(p.dueDate);
    const blocked = tasks.filter((t) => t.status === "blocked").length;
    const last = noteRows.find((n) => n.projectId === p.id);

    // Every project carries all seven SDLC phases; a missing row reads as "not started".
    const projectReportRows = reportRows.filter((row) => row.projectId === p.id);
    const phases: ProjectPhaseDTO[] = SDLC_PHASES.map((meta) => {
      const row = phaseRows.find((entry) => entry.projectId === p.id && entry.phase === meta.key);
      return {
        phase: meta.key,
        position: meta.position,
        name: meta.name,
        status: row && isPhaseStatus(row.status) ? row.status : "pending",
        ownerId: row?.ownerId ?? p.leadId,
        startedAt: row?.startedAt ? row.startedAt.toISOString() : null,
        completedAt: row?.completedAt ? row.completedAt.toISOString() : null,
        updatedAt: row ? row.updatedAt.toISOString() : "",
        reports: projectReportRows
          .filter((entry) => entry.phase === meta.key)
          .map(toPhaseReport)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      };
    });
    const phaseStatuses = phases.map((phase) => phase.status);

    const statusRequests: ProjectStatusRequestDTO[] = requestRows
      .filter((row) => row.projectId === p.id)
      .map((row) => ({
        id: row.id,
        projectId: row.projectId,
        note: row.note,
        status: row.status === "done" ? "done" : row.status === "cancelled" ? "cancelled" : "open",
        requestedById: row.requestedById,
        requestedByName: nameOf(row.requestedById) || "Removed bot",
        targetId: row.targetId,
        targetName: nameOf(row.targetId) || "Unassigned",
        createdAt: row.createdAt.toISOString(),
        resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
        resolvedByName: nameOf(row.resolvedById),
      }));

    const activity: ProjectActivityDTO[] = activityRows
      .filter((row) => row.projectId === p.id)
      .slice(0, 20)
      .map((row) => ({
        id: row.id,
        projectId: row.projectId,
        action: PROJECT_ACTIONS.includes(row.action as ProjectAction) ? (row.action as ProjectAction) : "created",
        detail: row.detail,
        actorId: row.actorId,
        actorName: nameOf(row.actorId) || "System",
        createdAt: row.createdAt.toISOString(),
      }));

    const projectSprints: SprintDTO[] = sprintRows
      .filter((row) => row.projectId === p.id)
      .map((row) => ({
        id: row.id,
        sprintNumber: row.sprintNumber,
        startDate: row.startDate,
        endDate: row.endDate,
        committedPoints: row.committedPoints,
        completedPoints: row.completedPoints,
        status: row.status === "closed" ? "closed" : "active",
        snapshots: snapshotRows
          .filter((snapshot) => snapshot.sprintId === row.id)
          .map((snapshot) => ({
            id: snapshot.id,
            capturedAt: snapshot.capturedAt.toISOString(),
            remainingPoints: snapshot.remainingPoints,
            donePoints: snapshot.donePoints,
            source: snapshot.source === "manual" ? "manual" : "standup",
          })),
      }));

    const priorityLevel = clampPriorityLevel(p.priorityLevel);
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      summary: p.summary,
      leadId: p.leadId,
      startDate: p.startDate,
      dueDate: p.dueDate,
      daysLeft,
      standupMin: p.standupMin,
      priority: priorityLabelForLevel(priorityLevel) as Priority,
      priorityLevel,
      kind: (p.kind === "bugfix" ? "bugfix" : "feature") as ProjectKind,
      managementStyle: normalizeManagementStyle(p.managementStyle),
      archivedAt: p.archivedAt ? p.archivedAt.toISOString() : null,
      memberIds,
      tasks,
      progress,
      expected,
      health: computeHealth(progress, expected, blocked, daysLeft),
      lastScrum: last ? toScrumNote(last) : null,
      phases,
      phaseProgress: phaseProgress(phaseStatuses),
      currentPhase: currentPhaseKey(phaseStatuses),
      statusRequests,
      activity,
      sprints: projectSprints,
    };
  });

  const dressCode = dressCodeRows[0];
  let officeLayout = defaultOfficeLayout();
  try {
    const saved = layoutRows[0]?.value;
    if (saved) officeLayout = normalizeOfficeLayout(JSON.parse(saved));
  } catch (layoutError) {
    console.error("office layout setting could not be parsed", layoutError);
  }
  let organizationInput: unknown = null;
  try {
    const saved = organizationRows[0]?.value;
    if (saved) organizationInput = JSON.parse(saved);
  } catch (organizationError) {
    console.error("organization settings could not be parsed", organizationError);
  }
  const organizations = normalizeOrganizations(organizationInput, agents.map((agent) => agent.department));
  const activeAgentIds = new Set(agentRows.map((agent) => agent.id));
  const skills: SkillDTO[] = skillRows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category,
    // A skill stored before definitions existed reads its catalogue definition, so a
    // prompt or a page never shows a bare name where a definition belongs.
    definition: resolveSkillDefinition(row.name, row.definition),
    agentCount: linkRows.filter((link) => link.skillId === row.id && activeAgentIds.has(link.agentId)).length,
  }));
  const contexts: ContextDocumentDTO[] = contextRows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    audience: isRank(row.audience) ? row.audience : "staff",
    authorId: row.authorId,
    authorName: nameOf(row.authorId) || "System",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
  const sharedContext: SharedContextDTO = parseSharedContext(sharedRows[0]?.value);
  const [modeRow] = await db.select({ value: s.appState.value }).from(s.appState).where(eq(s.appState.key, "enterprise-mode")).limit(1);
  const [resetRow] = await db.select().from(s.enterpriseResets).orderBy(desc(s.enterpriseResets.createdAt)).limit(1);
  const budgets: ProjectBudgetDTO[] = budgetRows.map((row) => ({
    projectId: row.projectId,
    currency: row.currency || "IDR",
    budgetMinor: row.budgetMinor,
    ratePerPointMinor: row.ratePerPointMinor,
    note: row.note,
    updatedByName: nameOf(row.updatedById) || "System",
    updatedAt: row.updatedAt.toISOString(),
  }));
  const financeEntries: FinanceEntryDTO[] = financeRows.map((row) => ({
    id: row.id,
    projectId: row.projectId,
    category: (FINANCE_CATEGORIES as readonly string[]).includes(row.category) ? (row.category as FinanceCategory) : "other",
    description: row.description,
    amountMinor: row.amountMinor,
    incurredOn: row.incurredOn,
    createdByName: nameOf(row.createdById) || "System",
    createdAt: row.createdAt.toISOString(),
  }));
  const revenueEntries: RevenueEntryDTO[] = revenueRows.map((row) => ({
    id: row.id,
    projectId: row.projectId,
    stream: (REVENUE_STREAMS as readonly string[]).includes(row.stream) ? (row.stream as RevenueStream) : "other",
    description: row.description,
    amountMinor: row.amountMinor,
    recognisedOn: row.recognisedOn,
    createdByName: nameOf(row.createdById) || "System",
    createdAt: row.createdAt.toISOString(),
  }));
  return {
    enterpriseMode: modeRow?.value === "clean" ? "clean" : "demo",
    latestEnterpriseReset: resetRow && (resetRow.scope === "clean_projects" || resetRow.scope === "clean_enterprise") ? {
      mode: "clean",
      scope: resetRow.scope,
      note: resetRow.note,
      actorName: resetRow.actorName,
      createdAt: resetRow.createdAt.toISOString(),
    } : null,
    agents,
    organizations,
    models,
    skills,
    contexts,
    sharedContext,
    budgets,
    financeEntries,
    revenueEntries,
    projects,
    dressCode: dressCode ? toDressCodeDTO(dressCode) : null,
    officeLayout,
    connections: getConnections(),
    requestOptions: await getRequestOptions(),
    projectPolicy: normalizeProjectPolicy(policyRows[0]?.value ?? ""),
  };
}

export function toMeeting(row: typeof s.meetings.$inferSelect, callerName = "", callerRank: Rank = "staff"): MeetingDTO {
  return {
    id: row.id,
    kind: row.kind === "summon" ? "summon" : row.kind === "smallTalk" ? "smallTalk" : "discussion",
    topic: row.topic,
    place: row.place || "scrum",
    placeLabel: "",
    callerId: row.callerId,
    callerName,
    callerRank,
    participantIds: Array.isArray(row.participantIds) ? row.participantIds.filter((id) => Number.isInteger(id)) : [],
    agenda: row.agenda,
    transcript: Array.isArray(row.transcript) ? row.transcript : [],
    source: row.source === "model" ? "model" : "local",
    sourceLabel: row.sourceLabel,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Rooms a meeting can be booked into, with display names. Kept here so every page
 * that renders a meeting renders the same place names — including custom rooms.
 */
export function meetingPlaceOptions(workspace: Workspace): { key: string; name: string; custom: boolean }[] {
  const builtIn = ["ceo", "csuite", "mgmt", "scrum", "employees", "lobby"];
  return [
    ...builtIn.map((key) => ({ key, name: ROOMS[key]?.name ?? key, custom: false })),
    ...(workspace.officeLayout.customRooms ?? []).map((room) => ({ key: room.id, name: room.name, custom: true })),
  ];
}

/** Recent meetings, newest first, with the caller resolved from the roster. */
export async function getMeetings(workspace?: Workspace, limit = 20): Promise<MeetingDTO[]> {
  const ws = workspace ?? (await getWorkspace());
  const rows = await db.select().from(s.meetings).orderBy(desc(s.meetings.createdAt), desc(s.meetings.id)).limit(Math.min(Math.max(limit, 1), 50));
  return rows.map((row) => {
    const caller = ws.agents.find((agent) => agent.id === row.callerId);
    const dto = toMeeting(row, caller?.name ?? "Removed bot", caller?.rank ?? "staff");
    const roomName = ROOMS[dto.place]?.name ?? (ws.officeLayout.customRooms ?? []).find((room) => room.id === dto.place)?.name;
    return { ...dto, placeLabel: roomName ?? "Meeting room" };
  });
}

/**
 * The context block for one model call: the shared Markdown document composed from the
 * live workspace, followed by the documents this bot's rank is allowed to read.
 * Trimmed to a size a prompt can carry; the Guide shows the untrimmed version.
 */
export async function getContextPrompt(workspace: Workspace, rank: Rank, maxChars = 7000): Promise<string> {
  const meetings = workspace.sharedContext.includeMeetings ? await getMeetings(workspace, 12) : [];
  const shared = composeSharedContext({
    shared: workspace.sharedContext,
    projects: workspace.projects,
    agents: workspace.agents,
    organizations: workspace.organizations,
    meetings,
  });
  return contextPromptBlock({ shared, documents: workspace.contexts, rank }).slice(0, maxChars);
}

export async function getVisitors(limit = 200): Promise<VisitorDTO[]> {
  await ensureSeed();
  const rows = await db.select().from(s.visitors).orderBy(desc(s.visitors.checkedInAt)).limit(limit);
  return rows.map(toVisitor);
}

/** Newest snapshot per link ("latest" = MAX(fetched_at, id)), capped and marked partial. */
export async function verificationForProject(projectId: number): Promise<{ links: VerificationLinkDTO[] }> {
  const [links, snapshots, runs] = await Promise.all([
    db.select().from(s.verificationLinks).where(eq(s.verificationLinks.projectId, projectId)).orderBy(asc(s.verificationLinks.createdAt)),
    db.select().from(s.verificationSnapshots).orderBy(desc(s.verificationSnapshots.fetchedAt), desc(s.verificationSnapshots.id)),
    db.select().from(s.verificationSnapshotRuns).orderBy(asc(s.verificationSnapshotRuns.id)),
  ]);

  const runsBySnapshot = new Map<number, (typeof runs)[number][]>();
  for (const run of runs) {
    const list = runsBySnapshot.get(run.snapshotId) ?? [];
    list.push(run);
    runsBySnapshot.set(run.snapshotId, list);
  }

  const linkById = new Map(
    links.map((link) => [link.id, { ...link, snapshot: null as VerificationSnapshotDTO | null }]),
  );
  const emitted = new Set<number>();
  for (const snap of snapshots) {
    const link = linkById.get(snap.linkId);
    if (!link || emitted.has(snap.linkId)) continue;
    emitted.add(snap.linkId);
    link.snapshot = toVerificationSnapshotDTO(snap, runsBySnapshot.get(snap.id) ?? []);
  }
  return { links: [...linkById.values()] };
}

function toVerificationSnapshotDTO(snap: typeof s.verificationSnapshots.$inferSelect, runs: (typeof s.verificationSnapshotRuns.$inferSelect)[]): VerificationSnapshotDTO {
  const truncated = snap.truncatedJson as { workflows: boolean; runs: boolean; runsOmitted: number } | null;
  return {
    id: snap.id,
    linkId: snap.linkId,
    fetchedAt: snap.fetchedAt.toISOString(),
    digest: snap.evidenceDigest,
    verdict: snap.verdict as VerificationVerdict,
    verdictMethod: snap.verdictMethod,
    partial: Boolean(truncated?.workflows || truncated?.runs),
    truncated: {
      workflows: Boolean(truncated?.workflows),
      runs: Boolean(truncated?.runs),
      runsOmitted: Number(truncated?.runsOmitted ?? 0),
    },
    runs: runs.map((run) => ({
      ref: run.runRef,
      workflowRef: run.workflowRef,
      executor: run.executor as VerificationExecutor,
      statusCounts: run.statusCountsJson as { passed: number; failed: number; warning: number; needsReview: number; skipped: number; error: number },
      runVerdict: run.runVerdict,
      startedAt: run.startedAt ? new Date(run.startedAt).toISOString() : null,
      finishedAt: run.finishedAt ? new Date(run.finishedAt).toISOString() : null,
    })),
    coverage: snap.coverageJson as { requirementDocs: number; requirements: number; cases: number; casesTraced: number; workflows: number; workflowsRun: number },
    target: { ref: snap.targetRef, name: snap.targetName, surface: snap.targetSurface },
  };
}

/** Portfolio-level summary for the management KPI: counts of links, snapshots and
 *  how they are distributed across verdicts. Counts only — no conclusions. */
export async function verificationSummary(): Promise<{ links: number; snapshots: number; byVerdict: Record<string, number> }> {
  const [links, snapshots] = await Promise.all([
    db.select({ id: s.verificationLinks.id }).from(s.verificationLinks),
    db.select({ verdict: s.verificationSnapshots.verdict }).from(s.verificationSnapshots),
  ]);
  const byVerdict: Record<string, number> = {};
  for (const snap of snapshots) byVerdict[snap.verdict] = (byVerdict[snap.verdict] ?? 0) + 1;
  return { links: links.length, snapshots: snapshots.length, byVerdict };
}
