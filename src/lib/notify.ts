/**
 * Writes the inbox rows for real workspace events.
 *
 * Every helper here is called *after* the record it describes has been written, and every
 * row carries a stable `dedupeKey`, so replaying an event (a retried action, a repeated
 * stand-up) refreshes nothing and duplicates nothing. A failure to notify must never fail
 * the action that caused it, so `emit` logs and returns 0 instead of throwing.
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { assistantSettings, notifications } from "@/db/schema";
import { rankLabel } from "./hierarchy";
import { contextRecipients, incidentRecipients, projectHref } from "./notifications";
import type { ProjectDTO, Workspace } from "./types";
import type { Rank } from "./hierarchy";
import { RISK_LEVEL_ORDER, formatWindow, projectRisk, type ProjectedRiskLevel } from "./risk";
import { currentSprintNumber } from "./sprint";
import { todayUtc } from "./projects";

interface EmitRow {
  agentId: number;
  category: string;
  title: string;
  body: string;
  href: string;
  projectId: number | null;
  sourceTable: string;
  sourceId: number | null;
  dedupeKey: string;
}

const CHUNK = 50;

async function emit(rows: EmitRow[]): Promise<number> {
  const unique = new Map<string, EmitRow>();
  for (const row of rows) unique.set(`${row.agentId}:${row.dedupeKey}`, row);
  const values = [...unique.values()];
  if (!values.length) return 0;
  try {
    let written = 0;
    for (let index = 0; index < values.length; index += CHUNK) {
      const chunk = values.slice(index, index + CHUNK);
      await db.insert(notifications).values(chunk).onConflictDoNothing();
      written += chunk.length;
    }
    return written;
  } catch (error) {
    console.error("notification fan-out failed", error);
    return 0;
  }
}

const incidentAudience = (workspace: Workspace, project: Pick<ProjectDTO, "leadId" | "memberIds">) =>
  incidentRecipients(project.leadId, project.memberIds, workspace.agents);

/** A CTO status request, delivered to the manager it is addressed to. */
export function notifyStatusRequest(
  workspace: Workspace,
  input: {
    requestId: number;
    targetId: number | null;
    project: Pick<ProjectDTO, "id" | "code" | "name">;
    actorName: string;
    note: string;
  },
): Promise<number> {
  if (input.targetId === null) return Promise.resolve(0);
  return emit([
    {
      agentId: input.targetId,
      category: "status_request",
      title: `Status update requested for ${input.project.code}`,
      body: `${input.actorName} asked you to refresh ${input.project.name}. ${input.note ? `Note: ${input.note}` : "Move the phase from the project board."}`,
      href: projectHref(input.project.id),
      projectId: input.project.id,
      sourceTable: "project_status_requests",
      sourceId: input.requestId,
      dedupeKey: `status_request:${input.requestId}`,
    },
  ]);
}

/** A task that just became blocked, escalated from the team to the General Manager. */
export function notifyBlockedTask(
  workspace: Workspace,
  input: {
    taskId: number;
    taskTitle: string;
    project: Pick<ProjectDTO, "id" | "code" | "name" | "leadId" | "memberIds">;
    actorName: string;
    changedAt: string;
  },
): Promise<number> {
  const recipients = incidentAudience(workspace, input.project);
  const lead = workspace.agents.find((agent) => agent.id === input.project.leadId);
  return emit(
    recipients.map((agentId) => ({
      agentId,
      category: "blocked_task",
      title: `${input.project.code}: “${input.taskTitle}” is blocked`,
      body: `${input.actorName} marked it blocked. ${lead ? `${lead.name} owns the unblock` : "The team needs an owner for the unblock"}; delivery on ${input.project.name} is waiting.`,
      href: projectHref(input.project.id),
      projectId: input.project.id,
      sourceTable: "tasks",
      sourceId: input.taskId,
      // The task's updatedAt makes a re-block after an unblock a new event.
      dedupeKey: `blocked_task:${input.taskId}:${input.changedAt}`,
    })),
  );
}

/** A sprint closing: always recorded, flagged as an over-run when it missed its commitment. */
export function notifySprintClosed(
  workspace: Workspace,
  input: {
    project: Pick<ProjectDTO, "id" | "code" | "name" | "leadId" | "memberIds">;
    sprintId: number;
    sprintNumber: number;
    committedPoints: number;
    completedPoints: number;
  },
): Promise<number> {
  const recipients = incidentAudience(workspace, input.project);
  const missed = input.completedPoints < input.committedPoints;
  const percent = input.committedPoints ? Math.round((input.completedPoints / input.committedPoints) * 100) : 0;
  const base = recipients.map((agentId) => ({
    agentId,
    category: "sprint_closed",
    title: `${input.project.code}: sprint ${input.sprintNumber} closed`,
    body: `Delivered ${input.completedPoints} of ${input.committedPoints} committed points (${percent}%).`,
    href: projectHref(input.project.id),
    projectId: input.project.id,
    sourceTable: "project_sprints",
    sourceId: input.sprintId,
    dedupeKey: `sprint_closed:${input.sprintId}`,
  }));
  if (!missed) return emit(base);
  return emit([
    ...base,
    ...recipients.map((agentId) => ({
      agentId,
      category: "sprint_overrun",
      title: `${input.project.code}: sprint ${input.sprintNumber} missed its commitment`,
      body: `${input.committedPoints - input.completedPoints} points of the sprint were not delivered (${percent}% of scope). The next sprint starts with that gap on the record.`,
      href: projectHref(input.project.id),
      projectId: input.project.id,
      sourceTable: "project_sprints",
      sourceId: input.sprintId,
      dedupeKey: `sprint_overrun:${input.sprintId}`,
    })),
  ]);
}

/** An SDLC gate closing, so the team knows the next phase has started. */
export function notifyGateClosed(
  workspace: Workspace,
  input: {
    project: Pick<ProjectDTO, "id" | "code" | "name" | "leadId" | "memberIds">;
    phaseId: number;
    phaseName: string;
    nextPhaseName: string | null;
  },
): Promise<number> {
  return emit(
    incidentAudience(workspace, input.project).map((agentId) => ({
      agentId,
      category: "gate_closed",
      title: `${input.project.code}: ${input.phaseName} gate closed`,
      body: input.nextPhaseName
        ? `${input.project.name} moves into ${input.nextPhaseName}.`
        : `${input.project.name} has closed its last phase.`,
      href: projectHref(input.project.id),
      projectId: input.project.id,
      sourceTable: "project_phases",
      sourceId: input.phaseId,
      dedupeKey: `gate_closed:${input.phaseId}`,
    })),
  );
}

/** An urgent meeting: the invitees are summoned, so they are the recipients. */
export function notifyMeetingSummon(
  workspace: Workspace,
  input: {
    meetingId: number;
    participantIds: number[];
    callerName: string;
    topic: string;
    roomName: string;
  },
): Promise<number> {
  return emit(
    input.participantIds
      .filter((id) => workspace.agents.some((agent) => agent.id === id))
      .map((agentId) => ({
        agentId,
        category: "meeting_summon",
        title: `${input.callerName} summoned you to an urgent meeting`,
        body: `${input.topic} · ${input.roomName}. The transcript lands in the org chart when it ends.`,
        href: "/organization",
        projectId: null,
        sourceTable: "meetings",
        sourceId: input.meetingId,
        dedupeKey: `meeting_summon:${input.meetingId}`,
      })),
  );
}

/** A context document published at a rank: every bot that may read it hears about it once. */
export function notifyContextPublished(
  workspace: Workspace,
  input: { contextId: number; title: string; audience: Rank },
): Promise<number> {
  return emit(
    contextRecipients(input.audience, workspace.agents).map((agentId) => ({
      agentId,
      category: "context_published",
      title: `New context: ${input.title}`,
      body: `Readable at ${rankLabel(input.audience)} and above. It is now part of your prompt context.`,
      href: "/contexts",
      projectId: null,
      sourceTable: "context_documents",
      sourceId: input.contextId,
      dedupeKey: `context_published:${input.contextId}`,
    })),
  );
}

/** The band last announced for a project, so the same news is never sent twice. */
const riskBandKey = (projectId: number) => `risk_band:${projectId}`;

/**
 * A project crossing into High or Critical projected delivery risk.
 *
 * Additive by design: it fires only when the projected band *worsens* past the last announced one,
 * carries a dedupe key per project, sprint and band, and goes to the same audience as any other
 * project incident (lead, team, and the lead's chain up to the General Manager). The projection is
 * computed from records by `projectRisk` — no model invents a number here, it can only narrate one.
 */
export async function notifyDeliveryRisk(workspace: Workspace, project: ProjectDTO): Promise<number> {
  const todayMs = todayUtc();
  const today = new Date(todayMs).toISOString().slice(0, 10);
  const projection = projectRisk(project, today);
  if (projection.kind !== "projected" || !projection.level) return 0;
  if (RISK_LEVEL_ORDER[projection.level] < RISK_LEVEL_ORDER.high) return 0;

  try {
    const [stored] = await db
      .select({ value: assistantSettings.value })
      .from(assistantSettings)
      .where(eq(assistantSettings.key, riskBandKey(project.id)))
      .limit(1);
    const previous = stored?.value as ProjectedRiskLevel | undefined;
    if (previous && RISK_LEVEL_ORDER[previous] >= RISK_LEVEL_ORDER[projection.level]) return 0;

    const top = [...projection.factors].sort((a, b) => b.contribution - a.contribution)[0];
    const finish = projection.window
      ? `Projected finish ${formatWindow(projection.window)} (P50–P80, ${projection.confidence}% confidence)`
      : `No open points remain (${projection.confidence}% confidence)`;
    const written = await emit(
      incidentAudience(workspace, project).map((agentId) => ({
        agentId,
        category: "delivery_risk",
        title: `${project.code}: projected delivery risk is now ${projection.level}`,
        body: `${finish}, against a due date of ${project.dueDate}. Largest factor: ${top.label.toLowerCase()} (${top.score}/100, weight ${top.weight}). This is a projection from recorded sprints, not a recorded fact.`,
        href: projectHref(project.id),
        projectId: project.id,
        sourceTable: "projects",
        sourceId: project.id,
        dedupeKey: `delivery_risk:${project.id}:${currentSprintNumber(project.startDate, todayMs)}:${projection.level}`,
      })),
    );
    if (written > 0) {
      await db
        .insert(assistantSettings)
        .values({ key: riskBandKey(project.id), value: projection.level, updatedAt: new Date() })
        .onConflictDoUpdate({ target: assistantSettings.key, set: { value: projection.level, updatedAt: new Date() } });
    }
    return written;
  } catch (error) {
    console.error("delivery risk notification failed", error);
    return 0;
  }
}

/**
 * A tool request is waiting for the workspace operator.
 *
 * There is no project, no rank fan-out and no team: one recipient (the operator's own bot), one
 * row per request, and a body built from the tool name and the requesting bot's name only — never
 * the arguments, a result or an approval token.
 */
export async function notifyToolApprovalPending(input: {
  requestId: string;
  toolName: string;
  toolVersion: number;
  principalName: string;
  expiresAt: Date;
  agentId: number | null;
}): Promise<number> {
  if (input.agentId === null) return 0;
  const summary = `${input.principalName || "A bot"} asked to run ${input.toolName} v${input.toolVersion}.`.slice(0, 200);
  return emit([{
    agentId: input.agentId,
    category: "tool_approval",
    title: `Approval needed: ${input.toolName}`.slice(0, 120),
    body: `${summary} Review it on the tool approvals page before ${input.expiresAt.toISOString()}.`,
    href: `/tool-approvals/${input.requestId}`,
    projectId: null,
    sourceTable: "tool_execution_requests",
    sourceId: null,
    dedupeKey: `tool_approval:${input.requestId}`,
  }]);
}
