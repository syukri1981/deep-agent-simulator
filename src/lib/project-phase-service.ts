import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectActivity, projectPhases, projectStatusRequests, projects } from "@/db/schema";
import { isPhaseStatus, isSdlcPhaseKey, nextPhaseKey, phaseMeta, PHASE_STATUS_LABEL } from "@/lib/sdlc";
import type { PhaseStatus, SdlcPhaseKey } from "@/lib/sdlc";
import { phaseGatesEnabled } from "@/lib/sdlc-harness/gates/flags";
import type { PhaseGateAuthority } from "@/lib/sdlc-harness/gates/guard";

export interface ProjectPhaseWrite {
  projectId: number;
  phase: SdlcPhaseKey;
  status: PhaseStatus;
  actorId: number | null;
  actorName: string;
  /** Required for gated completion; ignored on the legacy path and non-completed writes. */
  gate?: PhaseGateAuthority;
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
  if (phaseGatesEnabled() && input.status === "completed") {
    return writeGatedProjectPhaseStatus(input);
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


/**
 * Guarded completion path. All authority/evidence reads, the conditional phase
 * write, activity rows, status-request resolution, and next-phase auto-start
 * share one `BEGIN IMMEDIATE` transaction. A failed guard leaves no side effect.
 */
async function writeGatedProjectPhaseStatus(input: ProjectPhaseWrite): Promise<ProjectPhaseWriteResult> {
  if (!input.gate) throw new Error("Gate authority is required to complete a phase.");
  // Keep the flag-off legacy path free of gate module initialization.
  const { guardPhaseCompletion } = await import("@/lib/sdlc-harness/gates/guard");
  const writtenId = await db.transaction(async (tx) => {
    const guard = await guardPhaseCompletion(tx, {
      projectId: input.projectId,
      phase: input.phase,
      status: input.status,
      authority: input.gate as PhaseGateAuthority,
    });
    if (!guard.ok) throw new Error(guard.message);

    const [project] = await tx
      .select({ id: projects.id, leadId: projects.leadId, archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, input.projectId))
      .limit(1);
    if (!project || project.archivedAt) throw new Error("That project is no longer available.");

    const existingRows = await tx.select().from(projectPhases).where(eq(projectPhases.projectId, input.projectId));
    const existing = existingRows.find((row) => row.phase === input.phase);
    const now = guard.now;
    const startedAt = existing?.startedAt ?? now;
    const completedAt = existing?.completedAt ?? now;
    const meta = phaseMeta(input.phase);
    const actorName = input.actorName.trim().slice(0, 120) || "System";

    let id: number;
    if (existing) {
      const updated = await tx
        .update(projectPhases)
        .set({ status: "completed", startedAt, completedAt, updatedAt: now })
        .where(and(
          eq(projectPhases.projectId, input.projectId),
          eq(projectPhases.phase, input.phase),
          eq(projectPhases.status, existing.status),
          eq(projectPhases.updatedAt, existing.updatedAt),
        ))
        .returning({ id: projectPhases.id });
      if (updated.length !== 1) throw new Error("The phase changed while the gate decision was being applied.");
      id = updated[0].id;
    } else {
      const inserted = await tx.insert(projectPhases).values({
        projectId: input.projectId,
        phase: input.phase,
        position: meta.position,
        status: "completed",
        ownerId: project.leadId,
        startedAt,
        completedAt,
      }).returning({ id: projectPhases.id });
      if (inserted.length !== 1) throw new Error("The phase could not be written.");
      id = inserted[0].id;
    }

    await tx.insert(projectActivity).values({
      projectId: input.projectId,
      actorId: input.actorId,
      actorName,
      action: "phase_status",
      detail: `${meta.name} moved to ${PHASE_STATUS_LABEL.completed.toLowerCase()}.`,
    });

    const nextKey = nextPhaseKey(input.phase);
    const nextRow = nextKey ? existingRows.find((row) => row.phase === nextKey) : undefined;
    if (nextKey && (!nextRow || nextRow.status === "pending")) {
      const nextMeta = phaseMeta(nextKey);
      if (nextRow) {
        const advanced = await tx
          .update(projectPhases)
          .set({ status: "in_progress", startedAt: now, completedAt: null, updatedAt: now })
          .where(and(
            eq(projectPhases.projectId, input.projectId),
            eq(projectPhases.phase, nextKey),
            eq(projectPhases.status, "pending"),
            eq(projectPhases.updatedAt, nextRow.updatedAt),
          ))
          .returning({ id: projectPhases.id });
        if (advanced.length !== 1) throw new Error("The next phase changed while the gate decision was being applied.");
      } else {
        await tx.insert(projectPhases).values({
          projectId: input.projectId,
          phase: nextKey,
          position: nextMeta.position,
          status: "in_progress",
          ownerId: project.leadId,
          startedAt: now,
        });
      }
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
    return id;
  }, { behavior: "immediate" });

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
    .where(eq(projectPhases.id, writtenId))
    .limit(1);
  if (!written) throw new Error("The phase could not be written.");
  return {
    id: written.id,
    projectId: written.projectId,
    phase: written.phase as ProjectPhaseWriteResult["phase"],
    status: written.status as ProjectPhaseWriteResult["status"],
    startedAt: written.startedAt?.toISOString() ?? null,
    completedAt: written.completedAt?.toISOString() ?? null,
    updatedAt: written.updatedAt.toISOString(),
  };
}
