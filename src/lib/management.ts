/**
 * Deterministic derivations behind the management dashboard.
 *
 * Everything here is computed from the workspace records the app already stores —
 * phase status, task status, points, dates. No visualisation invents progress: the
 * Gantt shows the plan and the gates, the Scrum panel shows the sprint the project is
 * in today, and the Kanban board shows the real cards with the style's WIP limits.
 *
 * Kept pure so the charts can be reasoned about (and rendered) without a database.
 */
import {
  MANAGEMENT_STYLES,
  styleMeta,
  type ManagementStyleKey,
  type StyleStage,
} from "./management-style";
import { fmtDay, parseDay, todayUtc } from "./projects";
import { burndownPoints, currentSprintNumber, SPRINT_DAYS as RECORDED_SPRINT_DAYS, sprintDayOf, sprintWindowFor } from "./sprint";
import { SDLC_PHASES, type PhaseStatus, type SdlcPhaseKey } from "./sdlc";
import type { Health, TaskStatus } from "./types";

const DAY = 86_400_000;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The only task fields the boards need. */
export interface BoardTask {
  id: number;
  title: string;
  status: TaskStatus;
  points: number;
  assigneeId: number | null;
}

/** The only phase fields the boards need. */
export interface BoardPhaseRef {
  phase: SdlcPhaseKey;
  status: PhaseStatus;
}

/**
 * The minimum a visualisation needs. `ProjectDTO` satisfies it structurally, and the
 * style examples below build a synthetic one so every style always has a worked example.
 */
export interface BoardProject {
  id: number;
  code: string;
  name: string;
  summary: string;
  startDate: string;
  dueDate: string;
  phases: BoardPhaseRef[];
  tasks: BoardTask[];
  progress: number;
  health?: Health;
  daysLeft?: number;
  leadId?: number | null;
  /**
   * Recorded sprints. `ProjectDTO` satisfies this structurally; the style examples omit it,
   * which is why the Scrum panel falls back to the calendar window when the list is empty.
   */
  sprints?: {
    sprintNumber: number;
    startDate: string;
    endDate: string;
    committedPoints: number;
    completedPoints: number;
    status: "active" | "closed";
    snapshots: { capturedAt: string; remainingPoints: number; donePoints: number; source: string }[];
  }[];
}

/* ---------- Gantt ---------- */

export interface GanttPhaseBar {
  key: SdlcPhaseKey;
  name: string;
  status: PhaseStatus;
  startPct: number;
  widthPct: number;
}

export interface GanttRow {
  id: string;
  label: string;
  summary: string;
  gate: string;
  startPct: number;
  widthPct: number;
  gatePct: number;
  status: PhaseStatus;
  done: boolean;
  isCurrent: boolean;
  dependsOn: string | null;
  phases: GanttPhaseBar[];
}

export interface GanttMilestone {
  id: string;
  label: string;
  at: string;
  pct: number;
  status: PhaseStatus;
  stage: string;
}

export interface GanttModel {
  startDate: string;
  dueDate: string;
  rows: GanttRow[];
  milestones: GanttMilestone[];
  totalDays: number;
  todayPct: number;
  todayLabel: string;
  overdue: boolean;
  daysLeft: number;
}

const PHASE_COUNT = SDLC_PHASES.length;

const aggregateStatus = (statuses: PhaseStatus[]): PhaseStatus => {
  if (statuses.length && statuses.every((status) => status === "completed")) return "completed";
  if (statuses.includes("review")) return "review";
  if (statuses.includes("in_progress")) return "in_progress";
  if (statuses.includes("completed")) return "in_progress";
  return "pending";
};

const statusOfPhase = (project: BoardProject, key: SdlcPhaseKey): PhaseStatus =>
  project.phases.find((phase) => phase.phase === key)?.status ?? "pending";

/**
 * Builds the stage plan for one project in one style.
 *
 * The seven SDLC phases are spread evenly across the project window — the app does not
 * store per-phase dates, so an even plan is the honest reading of the schedule. Stages
 * group the phases exactly as the style prescribes, and each stage closes with a gate
 * that the next stage depends on (finish-to-start), which is the same dependency the
 * lifecycle enforces when a completed phase starts the next.
 */
export function buildGantt(project: BoardProject, style: ManagementStyleKey, today = todayUtc()): GanttModel {
  const meta = styleMeta(style);
  const start = parseDay(project.startDate);
  const due = parseDay(project.dueDate);
  const totalDays = Math.max(1, Math.round((due - start) / DAY));
  const end = Math.max(due, start + DAY);
  const todayPct = clamp(Math.round(((today - start) / (end - start)) * 100), 0, 100);
  const daysLeft = Math.round((end - today) / DAY);

  const phaseWindow = (index: number) => ({
    startPct: (index / PHASE_COUNT) * 100,
    widthPct: 100 / PHASE_COUNT,
  });

  const phaseBars: GanttPhaseBar[] = SDLC_PHASES.map((phase, index) => ({
    key: phase.key,
    name: phase.name,
    status: statusOfPhase(project, phase.key),
    ...phaseWindow(index),
  }));

  const current = project.phases.find((phase) => phase.status !== "completed")?.phase ?? null;

  const rows: GanttRow[] = meta.stages.map((stage: StyleStage, stageIndex) => {
    const bars = stage.phases
      .map((key) => phaseBars.find((bar) => bar.key === key))
      .filter((bar): bar is GanttPhaseBar => Boolean(bar));
    const startPct = Math.min(...bars.map((bar) => bar.startPct));
    const widthPct = Math.max(...bars.map((bar) => bar.startPct + bar.widthPct)) - startPct;
    const statuses = bars.map((bar) => bar.status);
    const status = aggregateStatus(statuses);
    return {
      id: `stage-${stageIndex + 1}`,
      label: stage.name,
      summary: stage.summary,
      gate: stage.gate,
      startPct,
      widthPct,
      gatePct: startPct + widthPct,
      status,
      done: status === "completed",
      isCurrent: current !== null && stage.phases.includes(current),
      dependsOn: stageIndex === 0 ? null : `stage-${stageIndex}`,
      phases: bars,
    };
  });

  const milestones: GanttMilestone[] = rows.map((row, index) => {
    const stage = meta.stages[index];
    const at = new Date(start + (row.gatePct / 100) * totalDays * DAY);
    return {
      id: `${row.id}-gate`,
      label: row.gate,
      at: at.toISOString().slice(0, 10),
      pct: row.gatePct,
      status: row.status,
      stage: stage.name,
    };
  });

  return {
    startDate: project.startDate,
    dueDate: project.dueDate,
    rows,
    milestones,
    totalDays,
    todayPct,
    todayLabel: fmtDay(new Date(today).toISOString().slice(0, 10)),
    overdue: due < today,
    daysLeft,
  };
}

/* ---------- Scrum / agile ---------- */

export const SPRINT_DAYS = RECORDED_SPRINT_DAYS;

/** One row of the sprint history table: what was committed, what was delivered. */
export interface ScrumSprintRow {
  sprintNumber: number;
  startDate: string;
  endDate: string;
  committedPoints: number;
  completedPoints: number;
  status: "active" | "closed";
  /** Delivered minus committed; negative means the sprint over-committed. */
  delta: number;
  percent: number;
}

export interface ScrumModel {
  sprintNumber: number;
  sprintStart: string;
  sprintEnd: string;
  sprintDay: number;
  sprintDaysLeft: number;
  committedPoints: number;
  donePoints: number;
  remainingPoints: number;
  percentDone: number;
  ideal: { day: number; remaining: number }[];
  /** Recorded burndown points for the live sprint, oldest first. */
  actual: { day: number; remaining: number }[];
  /** Average delivered points across closed sprints; null until one sprint has closed. */
  velocity: number | null;
  /** Whether the sprint shown comes from `project_sprints` or only from the calendar. */
  recorded: boolean;
  history: ScrumSprintRow[];
  counts: Record<TaskStatus, number>;
  backlog: BoardTask[];
  blocked: BoardTask[];
  inReview: BoardTask[];
  doneThisSprint: BoardTask[];
}

/**
 * The sprint the project is in, read from its recorded sprints.
 *
 * Velocity and burndown are no longer derived: velocity is the average of the closed
 * `project_sprints` rows, and the burndown line plots the `project_sprint_snapshots`
 * recorded by stand-ups. When a project has no recorded sprint yet the calendar window
 * still yields a sprint number, but `recorded` is false and the panel says so instead of
 * inventing a velocity.
 */
export function buildScrum(project: BoardProject, today = todayUtc()): ScrumModel {
  const sprints = [...(project.sprints ?? [])].sort((a, b) => a.sprintNumber - b.sprintNumber);
  const expectedNumber = currentSprintNumber(project.startDate, today);
  const active =
    [...sprints].reverse().find((sprint) => sprint.status === "active") ??
    sprints.find((sprint) => sprint.sprintNumber === expectedNumber) ??
    null;
  const window = active ? { startDate: active.startDate, endDate: active.endDate } : sprintWindowFor(project.startDate, expectedNumber);
  const sprintNumber = active?.sprintNumber ?? expectedNumber;
  const sprintStart = parseDay(window.startDate);
  const sprintEnd = parseDay(window.endDate);
  const sprintDay = sprintDayOf({ startDate: window.startDate }, today);
  const sprintDaysLeft = clamp(Math.round((sprintEnd - today) / DAY), 0, SPRINT_DAYS);

  const boardCommitted = project.tasks.reduce((sum, task) => sum + task.points, 0);
  const donePoints = project.tasks.reduce((sum, task) => sum + (task.status === "done" ? task.points : 0), 0);
  const committedPoints = active?.committedPoints || boardCommitted;
  const remainingPoints = Math.max(0, committedPoints - donePoints);
  const percentDone = committedPoints ? Math.round((donePoints / committedPoints) * 100) : 0;

  const ideal = Array.from({ length: SPRINT_DAYS + 1 }, (_, day) => ({
    day,
    remaining: Math.round(committedPoints * (1 - day / SPRINT_DAYS)),
  }));

  const actual = active
    ? burndownPoints({
        id: 0,
        sprintNumber: active.sprintNumber,
        startDate: active.startDate,
        endDate: active.endDate,
        committedPoints: active.committedPoints,
        completedPoints: active.completedPoints,
        status: active.status,
        snapshots: active.snapshots.map((snapshot, index) => ({
          id: index,
          capturedAt: snapshot.capturedAt,
          remainingPoints: snapshot.remainingPoints,
          donePoints: snapshot.donePoints,
          source: snapshot.source === "manual" ? "manual" : "standup",
        })),
      }).map((point) => ({ day: point.day, remaining: point.remaining }))
    : [];

  const closed = sprints.filter((sprint) => sprint.status === "closed");
  const velocity = closed.length
    ? Math.round((closed.reduce((sum, sprint) => sum + sprint.completedPoints, 0) / closed.length) * 10) / 10
    : null;

  const history: ScrumSprintRow[] = sprints.map((sprint) => ({
    sprintNumber: sprint.sprintNumber,
    startDate: sprint.startDate,
    endDate: sprint.endDate,
    committedPoints: sprint.committedPoints,
    completedPoints: sprint.completedPoints,
    status: sprint.status,
    delta: sprint.completedPoints - sprint.committedPoints,
    percent: sprint.committedPoints ? Math.round((sprint.completedPoints / sprint.committedPoints) * 100) : 0,
  }));

  const counts = { todo: 0, in_progress: 0, review: 0, blocked: 0, done: 0 } as Record<TaskStatus, number>;
  for (const task of project.tasks) counts[task.status] += 1;

  const rank = (status: TaskStatus) => ["in_progress", "review", "blocked", "todo", "done"].indexOf(status);
  const backlog = project.tasks
    .filter((task) => task.status !== "done")
    .sort((a, b) => rank(a.status) - rank(b.status) || b.points - a.points);

  return {
    sprintNumber,
    sprintStart: new Date(sprintStart).toISOString().slice(0, 10),
    sprintEnd: new Date(sprintEnd).toISOString().slice(0, 10),
    sprintDay,
    sprintDaysLeft,
    committedPoints,
    donePoints,
    remainingPoints,
    percentDone,
    ideal,
    actual,
    velocity,
    recorded: Boolean(active),
    history,
    counts,
    backlog,
    blocked: project.tasks.filter((task) => task.status === "blocked"),
    inReview: project.tasks.filter((task) => task.status === "review"),
    doneThisSprint: project.tasks.filter((task) => task.status === "done").slice(-5),
  };
}

/* ---------- Kanban / lean ---------- */

export interface KanbanCard {
  key: string;
  projectId: number;
  projectCode: string;
  projectName: string;
  taskId: number;
  title: string;
  status: TaskStatus;
  points: number;
  assigneeId: number | null;
}

export interface KanbanColumn {
  status: TaskStatus;
  label: string;
  limit: number | null;
  cards: KanbanCard[];
}

export interface KanbanModel {
  columns: KanbanColumn[];
  totalCards: number;
  blockedCards: number;
  totalPoints: number;
  donePoints: number;
  flowPercent: number;
  breaches: { status: TaskStatus; count: number; limit: number }[];
}

export const KANBAN_STATUSES: TaskStatus[] = ["todo", "in_progress", "review", "blocked", "done"];

export const KANBAN_COLUMN_LABEL: Record<TaskStatus, string> = {
  todo: "Ready / To do",
  in_progress: "In progress",
  review: "In review",
  blocked: "Blocked",
  done: "Done",
};

/**
 * One pull-based board across the projects that use the style. `wip` comes from the
 * style metadata so the board shows a real limit policy rather than a decorative one.
 */
export function buildKanban(
  projects: BoardProject[],
  wip: { in_progress: number; review: number },
): KanbanModel {
  const cards: KanbanCard[] = projects.flatMap((project) =>
    project.tasks.map((task) => ({
      key: `${project.id}-${task.id}`,
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      taskId: task.id,
      title: task.title,
      status: task.status,
      points: task.points,
      assigneeId: task.assigneeId,
    })),
  );

  const limitFor = (status: TaskStatus): number | null =>
    status === "in_progress" ? wip.in_progress : status === "review" ? wip.review : null;

  const columns: KanbanColumn[] = KANBAN_STATUSES.map((status) => {
    const inColumn = cards
      .filter((card) => card.status === status)
      .sort((a, b) => b.points - a.points || a.projectCode.localeCompare(b.projectCode) || a.title.localeCompare(b.title));
    return { status, label: KANBAN_COLUMN_LABEL[status], limit: limitFor(status), cards: inColumn };
  });

  const totalPoints = cards.reduce((sum, card) => sum + card.points, 0);
  const donePoints = cards.reduce((sum, card) => sum + (card.status === "done" ? card.points : 0), 0);
  const breaches = columns
    .filter((column): column is KanbanColumn & { limit: number } => column.limit !== null && column.cards.length > column.limit)
    .map((column) => ({ status: column.status, count: column.cards.length, limit: column.limit }));

  return {
    columns,
    totalCards: cards.length,
    blockedCards: cards.filter((card) => card.status === "blocked").length,
    totalPoints,
    donePoints,
    flowPercent: totalPoints ? Math.round((donePoints / totalPoints) * 100) : 0,
    breaches,
  };
}

/* ---------- portfolio helpers ---------- */

export interface StyleRollup {
  style: ManagementStyleKey;
  count: number;
  progresses: number[];
  averageProgress: number;
  offTrack: number;
  blocked: number;
  taskCount: number;
}

export function styleRollup(projects: BoardProject[]): StyleRollup[] {
  return MANAGEMENT_STYLES.map((style) => {
    const list = projects.filter((project) => styleOfProject(project) === style);
    const progresses = list.map((project) => project.progress);
    return {
      style,
      count: list.length,
      progresses,
      averageProgress: list.length ? Math.round(progresses.reduce((sum, value) => sum + value, 0) / list.length) : 0,
      offTrack: list.filter((project) => project.health === "off_track").length,
      blocked: list.reduce((sum, project) => sum + project.tasks.filter((task) => task.status === "blocked").length, 0),
      taskCount: list.reduce((sum, project) => sum + project.tasks.length, 0),
    };
  });
}

/** Which style an active project reads as, defaulting to waterfall for legacy rows. */
export const styleOfProject = (project: BoardProject & { managementStyle?: ManagementStyleKey }): ManagementStyleKey =>
  project.managementStyle && MANAGEMENT_STYLES.includes(project.managementStyle) ? project.managementStyle : "waterfall";

/** Narrows a project list to the ones using a style. */
export const projectsWithStyle = <T extends BoardProject & { managementStyle?: ManagementStyleKey }>(
  projects: T[],
  style: ManagementStyleKey,
): T[] => projects.filter((project) => styleOfProject(project) === style);

/* ---------- worked examples, one per style ---------- */

const exampleTasks = (style: ManagementStyleKey): BoardTask[] => {
  const common: [string, TaskStatus, number][] = [
    ["Confirm the business case and funding", "done", 3],
    ["Baseline the requirements", "done", 5],
    ["Agree the target design", "in_progress", 5],
    ["Build the first increment", "in_progress", 8],
    ["Verify against the acceptance criteria", "review", 3],
    ["Prepare the release runbook", "todo", 2],
    ["Resolve the open integration constraint", "blocked", 5],
  ];
  const byStyle: Partial<Record<ManagementStyleKey, [string, TaskStatus, number][]>> = {
    prince2: [
      ["Draft the project mandate", "done", 3],
      ["Baseline the PID and stage plan", "done", 5],
      ["Design authority review", "review", 3],
      ["Accept work package 1", "in_progress", 8],
      ["Stage-end assessment", "todo", 3],
      ["Raise an exception report", "blocked", 5],
    ],
    agile: [
      ["Refine the top of the backlog", "done", 3],
      ["Sprint 1 increment", "done", 8],
      ["Sprint 2 increment", "in_progress", 8],
      ["Demo script for the review", "review", 2],
      ["Pay down the flaky test suite", "blocked", 5],
      ["Prepare the next sprint plan", "todo", 3],
    ],
    hybrid: [
      ["Business case gate", "done", 3],
      ["Requirements baseline sign-off", "done", 5],
      ["Design authority approval", "review", 5],
      ["Sprint 3 build", "in_progress", 8],
      ["UAT script and sign-off pack", "todo", 3],
      ["Compliance evidence gap", "blocked", 5],
    ],
    kanban: [
      ["Triage new intake items", "done", 2],
      ["Analysis queue item", "done", 3],
      ["Design flow item", "in_progress", 5],
      ["Build flow item", "in_progress", 5],
      ["Verify flow item", "review", 3],
      ["Release flow item", "todo", 2],
      ["Waiting on a vendor response", "blocked", 3],
    ],
    waterfall: common,
  };
  return (byStyle[style] ?? common).map(([title, status, points], index) => ({
    id: -100 - index,
    title,
    status,
    points,
    assigneeId: null,
  }));
};

/** A synthetic project so every style can be shown working even before it is used. */
export function exampleBoardProject(style: ManagementStyleKey, today = todayUtc()): BoardProject {
  const meta = styleMeta(style);
  const startDate = new Date(today - 30 * DAY).toISOString().slice(0, 10);
  const dueDate = new Date(today + 32 * DAY).toISOString().slice(0, 10);
  const statuses: PhaseStatus[] = ["completed", "completed", "in_progress", "pending", "pending", "pending", "pending"];
  const phases = SDLC_PHASES.map((phase, index) => ({ phase: phase.key, status: statuses[index] }));
  const tasks = exampleTasks(style);
  const total = tasks.reduce((sum, task) => sum + task.points, 0);
  const done = tasks.reduce((sum, task) => sum + (task.status === "done" ? task.points : 0), 0);
  // A worked example carries a short recorded sprint history, so the Scrum example shows
  // the same table a real project does instead of an empty state.
  const current = currentSprintNumber(startDate, today);
  const exampleSprints = Array.from({ length: current }, (_, index) => {
    const number = index + 1;
    const window = sprintWindowFor(startDate, number);
    const committed = total;
    const completed = Math.min(done, Math.round((done * number) / current));
    const days = number === current ? sprintDayOf(window, today) : SPRINT_DAYS;
    return {
      sprintNumber: number,
      startDate: window.startDate,
      endDate: window.endDate,
      committedPoints: committed,
      completedPoints: completed,
      status: number === current ? ("active" as const) : ("closed" as const),
      snapshots: Array.from({ length: days }, (_, day) => ({
        capturedAt: new Date(parseDay(window.startDate) + day * DAY + 9 * 3_600_000).toISOString(),
        remainingPoints: Math.max(0, committed - Math.round((completed * (day + 1)) / Math.max(1, days))),
        donePoints: Math.min(committed, Math.round((completed * (day + 1)) / Math.max(1, days))),
        source: "manual",
      })),
    };
  });
  return {
    id: -1,
    code: "EXA",
    name: `${meta.short} example — ${meta.example.name}`,
    summary: meta.example.summary,
    startDate,
    dueDate,
    phases,
    tasks,
    progress: total ? Math.round((done / total) * 100) : 0,
    health: "on_track",
    daysLeft: 32,
    leadId: null,
    sprints: exampleSprints,
  };
}
