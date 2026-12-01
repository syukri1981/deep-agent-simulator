import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectActivity, projectPhases, projectStatusRequests, projects } from "@/db/schema";
import { isPhaseStatus, isSdlcPhaseKey, nextPhaseKey, phaseMeta, PHASE_STATUS_LABEL } from "@/lib/sdlc";
import type { PhaseStatus, SdlcPhaseKey } from "@/lib/sdlc";

export interface ProjectPhaseWrite {
  projectId: number;
  phase: SdlcPhaseKey;
  status: PhaseStatus;
  actorId: number | null;
  actorName: string;
}

export interface ProjectPhaseWriteResult {
  id: number;
  projectId: number;
  phase: SdlcPhaseKey;
  status: PhaseStatus;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

/** Shared persistence/domain path for the staff action and the controlled DB capability. */
export async function writeProjectPhaseStatus(input: ProjectPhaseWrite): Promise<ProjectPhaseWriteResult> {
  if (!Number.isInteger(input.projectId) || input.projectId < 1 || !isSdlcPhaseKey(input.phase) || !isPhaseStatus(input.status)) {
    throw new Error("Unknown project, phase or status.");
  }
  const [project] = await db
    .select({ id: projects.id, leadId: projects.leadId, archivedAt: projects.archivedAt })
    .from(projects)
    .where(eq(projects.id, input.projectId))
    .limit(1);
  if (!project) throw new Error("That project no longer exists.");
  if (project.archivedAt) throw new Error("Restore the project before updating its status.");

  const existingRows = await db.select().from(projectPhases).where(eq(projectPhases.projectId, input.projectId));
  const existing = existingRows.find((row) => row.phase === input.phase);
  const now = new Date();
  const startedAt = input.status === "pending" ? null : existing?.startedAt ?? now;
  const completedAt = input.status === "completed" ? existing?.completedAt ?? now : null;
  const meta = phaseMeta(input.phase);
  const actorName = input.actorName.trim().slice(0, 120) || "System";

  await db.transaction(async (tx) => {
    await tx
      .insert(projectPhases)
      .values({
        projectId: input.projectId,
        phase: input.phase,
        position: meta.position,
        status: input.status,
        ownerId: project.leadId,
        startedAt,
        completedAt,
      })
      .onConflictDoUpdate({
        target: [projectPhases.projectId, projectPhases.phase],
        set: { status: input.status, startedAt, completedAt, updatedAt: now },
      });
    await tx.insert(projectActivity).values({
      projectId: input.projectId,
      actorId: input.actorId,
      actorName,
      action: "phase_status",
      detail: `${meta.name} moved to ${PHASE_STATUS_LABEL[input.status].toLowerCase()}.`,
    });

    const nextKey = nextPhaseKey(input.phase);
    const nextRow = nextKey ? existingRows.find((row) => row.phase === nextKey) : undefined;
    if (nextKey && input.status === "completed" && (!nextRow || nextRow.status === "pending")) {
      const nextMeta = phaseMeta(nextKey);
      await tx
        .insert(projectPhases)
        .values({
          projectId: input.projectId,
          phase: nextKey,
          position: nextMeta.position,
          status: "in_progress",
          ownerId: project.leadId,
          startedAt: now,
        })
        .onConflictDoUpdate({
          target: [projectPhases.projectId, projectPhases.phase],
          set: { status: "in_progress", startedAt: now, completedAt: null, updatedAt: now },
        });
      await tx.insert(projectActivity).values({
        projectId: input.projectId,
        actorId: input.actorId,
        actorName,
        action: "phase_status",
        detail: `${nextMeta.name} started.`,
      });
    }

    const open = await tx
      .select({ id: projectStatusRequests.id })
      .from(projectStatusRequests)
      .where(and(eq(projectStatusRequests.projectId, input.projectId), eq(projectStatusRequests.status, "open")));
    if (open.length) {
      await tx
        .update(projectStatusRequests)
        .set({ status: "done", resolvedAt: now, resolvedById: input.actorId, resolvedByName: actorName })
        .where(and(eq(projectStatusRequests.projectId, input.projectId), eq(projectStatusRequests.status, "open")));
      await tx.insert(projectActivity).values({
        projectId: input.projectId,
        actorId: input.actorId,
        actorName,
        action: "status_request_resolved",
        detail: `${open.length} status request${open.length === 1 ? "" : "s"} closed by the ${meta.name} update.`,
      });
    }
  });

  const [written] = await db
    .select({
      id: projectPhases.id,
      projectId: projectPhases.projectId,
      phase: projectPhases.phase,
      status: projectPhases.status,
      startedAt: projectPhases.startedAt,
      completedAt: projectPhases.completedAt,
      updatedAt: projectPhases.updatedAt,
    })
    .from(projectPhases)
    .where(and(eq(projectPhases.projectId, input.projectId), eq(projectPhases.phase, input.phase)))
    .limit(1);
  if (!written) throw new Error("The phase update could not be confirmed.");

  return {
    id: written.id,
    projectId: written.projectId,
    phase: input.phase,
    status: input.status,
    startedAt: written.startedAt?.toISOString() ?? null,
    completedAt: written.completedAt?.toISOString() ?? null,
    updatedAt: written.updatedAt.toISOString(),
  };
}
