/**
 * Sprint arithmetic and recorded history for the Scrum view.
 *
 * A sprint is fixed at two weeks, counted from the project start date. What used to be
 * derived now has a home in the database: `project_sprints` holds each sprint's committed
 * and completed points, and `project_sprint_snapshots` holds the dated burndown points.
 * This module only reads those records (and the window maths), so it is safe to import
 * from client components. Writing a snapshot is in `src/lib/sprint-record.ts`.
 */
import { parseDay, todayUtc } from "./projects";
import type { SprintDTO } from "./types";

export const SPRINT_DAYS = 14;
const DAY = 86_400_000;

export interface SprintWindow {
  startDate: string;
  endDate: string;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The inclusive start and exclusive end date of sprint `sprintNumber` (1-based). */
export function sprintWindowFor(projectStart: string, sprintNumber: number): SprintWindow {
  const start = parseDay(projectStart) + (Math.max(1, sprintNumber) - 1) * SPRINT_DAYS * DAY;
  return { startDate: isoDay(start), endDate: isoDay(start + SPRINT_DAYS * DAY) };
}

/** The sprint a project is in on `today`, counted from its start date. */
export function currentSprintNumber(projectStart: string, today = todayUtc()): number {
  return Math.max(1, Math.floor((today - parseDay(projectStart)) / (SPRINT_DAYS * DAY)) + 1);
}

/** Day 1–14 of a sprint, clamped so a late snapshot does not run off the chart. */
export function sprintDayOf(sprint: Pick<SprintDTO, "startDate">, today = todayUtc()): number {
  const day = Math.floor((today - parseDay(sprint.startDate)) / DAY) + 1;
  return Math.min(SPRINT_DAYS, Math.max(1, day));
}

export interface SprintHistory {
  /** Oldest first. */
  sprints: SprintDTO[];
  current: SprintDTO | null;
  closed: SprintDTO[];
  /** Average completed points across closed sprints, or null when none have closed. */
  velocity: number | null;
  /** True when at least one sprint has been recorded for the project. */
  recorded: boolean;
}

const byNumber = (a: SprintDTO, b: SprintDTO) => a.sprintNumber - b.sprintNumber;

/** Reads the recorded sprints into the shape the Scrum panel needs. */
export function sprintHistory(sprints: SprintDTO[]): SprintHistory {
  const ordered = [...sprints].sort(byNumber);
  const closed = ordered.filter((sprint) => sprint.status === "closed");
  const current = [...ordered].reverse().find((sprint) => sprint.status === "active") ?? ordered[ordered.length - 1] ?? null;
  const velocity = closed.length
    ? Math.round((closed.reduce((sum, sprint) => sum + sprint.completedPoints, 0) / closed.length) * 10) / 10
    : null;
  return { sprints: ordered, current, closed, velocity, recorded: ordered.length > 0 };
}

/** Burndown points read from the snapshots, oldest first, with the sprint day. */
export function burndownPoints(sprint: SprintDTO): { day: number; remaining: number; capturedAt: string }[] {
  return [...sprint.snapshots]
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))
    .map((snapshot) => ({
      day: Math.min(
        SPRINT_DAYS,
        Math.max(1, Math.floor((parseDay(snapshot.capturedAt.slice(0, 10)) - parseDay(sprint.startDate)) / DAY) + 1),
      ),
      remaining: snapshot.remainingPoints,
      capturedAt: snapshot.capturedAt,
    }))
    .filter((point, index, all) => index === all.length - 1 || point.day !== all[index + 1].day);
}

/** "Sprint 4 · 2 Nov – 16 Nov". */
export function sprintLabel(sprint: Pick<SprintDTO, "sprintNumber">): string {
  return `Sprint ${sprint.sprintNumber}`;
}

/** The sports-style record line for the sprint history table. */
export function sprintRecord(history: SprintHistory): string {
  if (!history.closed.length) return "No sprint has closed yet.";
  const best = Math.max(...history.closed.map((sprint) => sprint.completedPoints));
  return `${history.closed.length} closed · best ${best} pts · average ${history.velocity ?? 0} pts`;
}
