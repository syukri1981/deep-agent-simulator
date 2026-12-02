import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { agents, projectActivity, projectMembers, projectReports, projects, sdlcArtifacts } from "@/db/schema";
import { isRank, RANK_META } from "../hierarchy";
import { isSdlcPhaseKey } from "../sdlc";

export async function publishArtifactForStaff(actorId: number, projectId: number, artifactId: number, expectedHash: string) {
  const refusal = { ok: false as const, message: "Artifact could not be published." };
  if (process.env.SDLC_VFS_ENABLED !== "true" || process.env.SDLC_VFS_ARTIFACTS_ENABLED !== "true"
    || ![actorId, projectId, artifactId].every((id) => Number.isSafeInteger(id) && id > 0)
    || typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/.test(expectedHash)) return refusal;
  try {
    const { db } = await import("@/db");
    return await db.transaction(async (tx) => {
      const [actor] = await tx.select({ rank: agents.rank, name: agents.name }).from(projectMembers)
        .innerJoin(agents, eq(agents.id, projectMembers.agentId)).innerJoin(projects, eq(projects.id, projectMembers.projectId))
        .where(and(eq(projectMembers.projectId, projectId), eq(agents.id, actorId), eq(agents.isRetired, false), isNull(projects.archivedAt)));
      if (!actor || !isRank(actor.rank)) return refusal;
      const [draft] = await tx.select().from(sdlcArtifacts).where(and(eq(sdlcArtifacts.id, artifactId), eq(sdlcArtifacts.projectId, projectId)));
      if (!draft || !isRank(draft.audience) || RANK_META[draft.audience].level < RANK_META[actor.rank].level) return refusal;
      if (draft.status !== "draft" || draft.publishedReportId !== null || draft.contentSha256 !== expectedHash || !isSdlcPhaseKey(draft.phase)) return refusal;
      const [report] = await tx.insert(projectReports).values({ projectId, phase: draft.phase, kind: "report", body: draft.content,
        source: "local", sourceLabel: "SDLC artifact", authorId: actorId }).returning({ id: projectReports.id });
      await tx.update(sdlcArtifacts).set({ status: "published", publishedReportId: report.id }).where(eq(sdlcArtifacts.id, artifactId));
      await tx.insert(projectActivity).values({ projectId, actorId, actorName: actor.name, action: "report", detail: "Published SDLC artifact" });
      return { ok: true as const, reportId: report.id };
    }, { behavior: "immediate" });
  } catch {
    return refusal;
  }
}
