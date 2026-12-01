import type { Health } from "./types";

const DAY = 86_400_000;

export const parseDay = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export function todayUtc(now = new Date()): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/** Progress is the share of story points that are done. */
export function computeProgress(tasks: { status: string; points: number }[]): number {
  const total = tasks.reduce((sum, t) => sum + t.points, 0);
  if (!total) return 0;
  const done = tasks.reduce((sum, t) => sum + (t.status === "done" ? t.points : 0), 0);
  return Math.round((done / total) * 100);
}

/** Where a project should be today if the work were spread evenly between start and due date. */
export function computeExpected(startDate: string, dueDate: string, today = todayUtc()): number {
  const start = parseDay(startDate);
  const due = parseDay(dueDate);
  if (due <= start) return 100;
  return Math.round(Math.min(1, Math.max(0, (today - start) / (due - start))) * 100);
}

export function daysUntil(dueDate: string, today = todayUtc()): number {
  return Math.round((parseDay(dueDate) - today) / DAY);
}

/**
 * Health is derived, never typed in by hand:
 * finished work is done, overdue or far-behind work is off track,
 * and anything blocked or slipping more than ten points is at risk.
 */
export function computeHealth(progress: number, expected: number, blocked: number, daysLeft: number): Health {
  if (progress >= 100) return "done";
  const gap = expected - progress;
  if (daysLeft < 0 || gap > 25 || blocked >= 2) return "off_track";
  if (gap > 10 || blocked >= 1) return "at_risk";
  return "on_track";
}

export function fmtDay(iso: string): string {
  return new Date(parseDay(iso)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function dueLabel(daysLeft: number): string {
  if (daysLeft === 0) return "due today";
  if (daysLeft === 1) return "due tomorrow";
  if (daysLeft > 1) return `due in ${daysLeft} days`;
  if (daysLeft === -1) return "1 day overdue";
  return `${Math.abs(daysLeft)} days overdue`;
}
