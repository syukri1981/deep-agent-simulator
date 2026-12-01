/**
 * Server-side sprint recording.
 *
 * A stand-up is the daily Scrum event, so running one records the facts: the sprint the
 * project is in today, its committed and completed points, and one burndown snapshot per
 * calendar day. Older sprints are closed when a new one starts, which is what gives the
 * Scrum panel a real velocity instead of a date-derived one.
 *
 * Nothing here touches a provider, and the writes are idempotent per day.
 */
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { projectSprints, projectSprintSnapshots } from "@/db/schema";
import { currentSprintNumber, sprintWindowFor } from "./sprint";
import { todayUtc } from "./projects";
import type { ProjectDTO } from "./types";

const DAY = 86_400_000;

export interface ClosedSprintRecord {
  id: number;
  sprintNumber: number;
  committedPoints: number;
  completedPoints: number;
}

export interface RecordedSprint {
  sprintNumber: number;
  remainingPoints: number;
  donePoints: number;
  committedPoints: number;
  /** Sprints this call closed by starting a newer one; used to fan out notifications. */
  closed: ClosedSprintRecord[];
}

/**
 * Records (or refreshes) the current sprint and appends today's burndown point.
 * Called after a stand-up is stored so the board and the dashboard agree.
 */
export async function recordSprintSnapshot(
  project: Pick<ProjectDTO, "id" | "startDate" | "tasks">,
  source: "standup" | "manual" = "standup",
): Promise<RecordedSprint> {
  const now = new Date();
  const sprintNumber = currentSprintNumber(project.startDate, todayUtc(now));
  const window = sprintWindowFor(project.startDate, sprintNumber);
  const committedPoints = project.tasks.reduce((sum, task) => sum + task.points, 0);
  const donePoints = project.tasks.reduce((sum, task) => sum + (task.status === "done" ? task.points : 0), 0);
  const remainingPoints = Math.max(0, committedPoints - donePoints);

  const closing = await db
    .select({
      id: projectSprints.id,
      sprintNumber: projectSprints.sprintNumber,
      committedPoints: projectSprints.committedPoints,
      completedPoints: projectSprints.completedPoints,
      status: projectSprints.status,
    })
    .from(projectSprints)
    .where(and(eq(projectSprints.projectId, project.id), lt(projectSprints.sprintNumber, sprintNumber)))
    .orderBy(asc(projectSprints.sprintNumber));
  const closed: ClosedSprintRecord[] = closing
    .filter((row) => row.status !== "closed")
    .map(({ id, sprintNumber: number, committedPoints, completedPoints }) => ({
      id,
      sprintNumber: number,
      committedPoints,
      completedPoints,
    }));
  await db
    .update(projectSprints)
    .set({ status: "closed", updatedAt: now })
    .where(and(eq(projectSprints.projectId, project.id), lt(projectSprints.sprintNumber, sprintNumber)));

  await db
    .insert(projectSprints)
    .values({
      projectId: project.id,
      sprintNumber,
      startDate: window.startDate,
      endDate: window.endDate,
      committedPoints,
      completedPoints: donePoints,
      status: "active",
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [projectSprints.projectId, projectSprints.sprintNumber],
      set: { committedPoints, completedPoints: donePoints, status: "active", updatedAt: now },
    });

  const [row] = await db
    .select({ id: projectSprints.id })
    .from(projectSprints)
    .where(and(eq(projectSprints.projectId, project.id), eq(projectSprints.sprintNumber, sprintNumber)))
    .limit(1);

  if (row) {
    // One snapshot per UTC day: a repeated stand-up refreshes today's point, never duplicates it.
    const dayStart = new Date(todayUtc(now));
    await db
      .delete(projectSprintSnapshots)
      .where(
        and(
          eq(projectSprintSnapshots.sprintId, row.id),
          gte(projectSprintSnapshots.capturedAt, dayStart),
          lt(projectSprintSnapshots.capturedAt, new Date(dayStart.getTime() + DAY)),
        ),
      );
    await db.insert(projectSprintSnapshots).values({
      sprintId: row.id,
      capturedAt: now,
      remainingPoints,
      donePoints,
      source,
    });
  }

  return { sprintNumber, remainingPoints, donePoints, committedPoints, closed };
}
