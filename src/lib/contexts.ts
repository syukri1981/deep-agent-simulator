/**
 * Context for the bots: the one shared Markdown document everyone gets, and the
 * rank-scoped Markdown documents each bot may read.
 *
 * Two rules, both deliberate:
 *  - the shared context is *composed* at request time from the live workspace (projects,
 *    formal activity, meetings) around the CEO's Markdown preamble, so it can never go
 *    stale, and it is stored as one `assistant_settings` row named `shared_context`;
 *  - a ranked context document is readable by its audience and everyone senior to it.
 *    A note written for managers reaches managers, directors and the C-suite, never
 *    officers or staff.
 *
 * Pure functions only — this module is imported by client components.
 */
import { chainOfCommand, RANK_META, rankLabel, RANKS, toHierarchyAgent } from "./hierarchy";
import { formatEnterpriseOrganizationContext } from "./enterprise-organization";
import type { Rank } from "./hierarchy";
import { fmtDay } from "./projects";
import type { AgentDTO, ContextDocumentDTO, MeetingDTO, OrganizationDTO, ProjectDTO, SharedContextDTO } from "./types";

export const SHARED_CONTEXT_KEY = "shared_context";

/** 600 × 40 = 24 000 characters of CEO preamble, more than any model needs. */
export const NOTES_MAX = 20_000;
export const CONTEXT_TITLE_MAX = 120;
export const CONTEXT_BODY_MAX = 20_000;

export const DEFAULT_SHARED_CONTEXT: SharedContextDTO = {
  notes: "",
  includeProjects: true,
  includeActivity: true,
  includeMeetings: true,
  updatedAt: null,
};

/** The audience choices, most senior first — the order the CEO console lists them. */
export const AUDIENCE_RANKS: Rank[] = [...RANKS];

/** Documents a bot of `rank` may read: its own rung and every rung above it. */
export function visibleContexts(documents: ContextDocumentDTO[], rank: Rank): ContextDocumentDTO[] {
  const viewer = RANK_META[rank].level;
  return documents.filter((document) => RANK_META[document.audience].level >= viewer);
}

/** Context docs grouped by audience, senior rungs first, for display. */
export function groupContexts(documents: ContextDocumentDTO[]): { rank: Rank; label: string; documents: ContextDocumentDTO[] }[] {
  return AUDIENCE_RANKS.map((rank) => ({
    rank,
    label: rankLabel(rank),
    documents: documents.filter((document) => document.audience === rank),
  })).filter((group) => group.documents.length > 0);
}

/** Title, body, who wrote it and when — one Markdown block per document. */
export function contextMarkdown(documents: ContextDocumentDTO[]): string {
  return documents
    .map((document) => {
      const header = `### ${document.title}`;
      const meta = `_Audience: ${rankLabel(document.audience)} and above · ${document.authorName || "CEO"} · updated ${fmtDay(document.updatedAt.slice(0, 10))}_`;
      return `${header}\n${meta}\n\n${document.body.trim()}`;
    })
    .join("\n\n---\n\n");
}

export interface ComposeInput {
  shared: SharedContextDTO;
  projects: ProjectDTO[];
  agents: AgentDTO[];
  organizations?: OrganizationDTO[];
  meetings: MeetingDTO[];
  now?: Date;
}

const nameOf = (agents: AgentDTO[], id: number | null) =>
  (id == null ? null : agents.find((agent) => agent.id === id)?.name ?? null) ?? "unassigned";

const slug = (document: ContextDocumentDTO) => document.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** Authoritative current leadership, live roster, organization units and reporting lines. */
export function enterpriseOrganizationContext(agents: AgentDTO[], organizations: OrganizationDTO[] = []): string {
  const hierarchy = agents.map(toHierarchyAgent);
  const managers = chainOfCommand(hierarchy);
  const byId = new Map(hierarchy.map((agent) => [agent.id, agent]));
  const managerNames = new Map(agents.map((agent) => {
    const managerId = managers.get(agent.id) ?? null;
    return [agent.id, managerId === null ? null : byId.get(managerId)?.name ?? null] as const;
  }));
  return formatEnterpriseOrganizationContext(agents, organizations, managerNames);
}

/**
 * The shared context document, in Markdown: the CEO's standing notes plus whichever live
 * sections are switched on. Deterministic for a given workspace, so it is safe to cache
 * and diff, and it is the exact text the bots receive.
 */
export function composeSharedContext({ shared, projects, agents, organizations = [], meetings, now = new Date() }: ComposeInput): string {
  const live = projects.filter((project) => !project.archivedAt);
  const lines: string[] = ["# RADOF-Ai shared context", ""];
  lines.push(
    `_Workspace-wide context for every bot. Composed ${fmtDay(new Date(now).toISOString().slice(0, 10))} from the live records marked below._`,
  );
  lines.push("");
  lines.push(enterpriseOrganizationContext(agents, organizations));
  lines.push("");

  lines.push("## Standing notes");
  lines.push("");
  lines.push(shared.notes.trim() || "_No standing notes have been written yet._");
  lines.push("");

  if (shared.includeProjects) {
    lines.push(`## Projects (${live.length} live)`);
    lines.push("");
    if (!live.length) lines.push("_The board is empty._");
    for (const project of live) {
      const openBlockers = project.tasks.filter((task) => task.status === "blocked").length;
      lines.push(`### ${project.code} — ${project.name}`);
      lines.push(
        [
          `${project.summary}`,
          `- Delivery: ${project.managementStyle} · phase ${project.currentPhase ?? "complete"} (${project.phaseProgress}% of phases)`,
          `- Progress: ${project.progress}% of ${project.tasks.reduce((sum, task) => sum + task.points, 0)} points · due ${fmtDay(project.dueDate)}`,
          `- Lead: ${nameOf(agents, project.leadId)} · team ${project.memberIds.length} · open blockers ${openBlockers}`,
        ].join("\n"),
      );
      lines.push("");
    }
  }

  if (shared.includeActivity) {
    const events = live
      .flatMap((project) =>
        project.activity.map((event) => ({
          at: event.createdAt,
          text: `${project.code} · ${event.action.replace(/_/g, " ")} — ${event.detail} (${event.actorName})`,
        })),
      )
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 20);
    lines.push("## Formal activity (latest 20)");
    lines.push("");
    if (!events.length) lines.push("_Nothing has been recorded on the board yet._");
    for (const event of events) lines.push(`- ${fmtDay(event.at.slice(0, 10))} — ${event.text}`);
    lines.push("");
  }

  if (shared.includeMeetings) {
    const recent = [...meetings].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12);
    lines.push("## Meetings (latest 12)");
    lines.push("");
    if (!recent.length) lines.push("_No meetings have been held yet._");
    for (const meeting of recent) {
      lines.push(
        `- ${fmtDay(meeting.createdAt.slice(0, 10))} — ${meeting.kind} “${meeting.topic}”, hosted by ${meeting.callerName} (${rankLabel(meeting.callerRank)}) in ${meeting.placeLabel} · ${meeting.participantIds.length + 1} attendees`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n").trim()}\n`;
}

/**
 * Everything a bot standing on `rank` should know, as one Markdown block.
 * The shared context and the rank-scoped documents are kept separate on purpose: a staff
 * bot gets the shared context but only the documents written for staff.
 */
export function contextPromptBlock({
  shared,
  documents,
  rank,
}: {
  shared: string;
  documents: ContextDocumentDTO[];
  rank: Rank;
}): string {
  const readable = visibleContexts(documents, rank);
  const parts = [shared.trim()];
  parts.push("## Context for your rank");
  parts.push(
    readable.length
      ? `${rankLabel(rank)} and above (${readable.length} document${readable.length === 1 ? "" : "s"}):\n\n${contextMarkdown(readable)}`
      : `_No rank-scoped context has been written for ${rankLabel(rank)} or below._`,
  );
  return parts.join("\n\n");
}

/** Titles only, for the Guide and the console summary. */
export function contextIndex(documents: ContextDocumentDTO[]): string[] {
  return documents.map((document) => `${rankLabel(document.audience)} · ${document.title} (#${slug(document)})`);
}

/** Create/update payload validation shared by the server action and the page form. */
export function validateContext(input: { title: string; body: string; audience: string }): Record<string, string> {
  const fields: Record<string, string> = {};
  if (!input.title.trim()) fields.title = "A title is required.";
  else if (input.title.trim().length > CONTEXT_TITLE_MAX) fields.title = `Keep the title under ${CONTEXT_TITLE_MAX} characters.`;
  if (!input.body.trim()) fields.body = "The Markdown body cannot be empty.";
  else if (input.body.length > CONTEXT_BODY_MAX) fields.body = `Keep the body under ${CONTEXT_BODY_MAX} characters.`;
  if (!(RANKS as readonly string[]).includes(input.audience)) fields.audience = "Choose an audience rank.";
  return fields;
}

/**
 * Reads the stored `shared_context` setting. A missing or corrupt row falls back to the
 * default rather than failing a page render; the section switches default to on.
 */
export function parseSharedContext(value: unknown): SharedContextDTO {
  if (typeof value !== "string" || !value.trim()) return { ...DEFAULT_SHARED_CONTEXT };
  try {
    const parsed = JSON.parse(value) as Partial<SharedContextDTO>;
    return {
      notes: typeof parsed.notes === "string" ? parsed.notes.slice(0, NOTES_MAX) : "",
      includeProjects: parsed.includeProjects !== false,
      includeActivity: parsed.includeActivity !== false,
      includeMeetings: parsed.includeMeetings !== false,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return { ...DEFAULT_SHARED_CONTEXT };
  }
}
