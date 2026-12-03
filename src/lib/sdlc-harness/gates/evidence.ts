/**
 * Deterministic gate-evidence collection.
 *
 * Reads only. The collector never writes, calls RASQ, calls a provider, or
 * resolves secrets. Advisory review rows are excluded from deliverable and
 * authorship queries by their reserved provenance key.
 */

import { and, asc, desc, eq, isNotNull, isNull, ne, notLike } from "drizzle-orm";
import { db as defaultDb } from "@/db";
import {
  agents,
  aiModels,
  projectMembers,
  projectPhases,
  projectReports,
  projects,
  sdlcArtifacts,
  tasks,
  verificationLinks,
  verificationSnapshotRuns,
  verificationSnapshots,
} from "@/db/schema";
import type { SdlcPhaseKey } from "@/lib/sdlc";
import { normalizeVerificationPolicy, isConfigured } from "@/lib/verification/policy";
import type { StatusCounts } from "@/lib/verification/types";
import type { DelegationModelSlotDTO } from "@/lib/sdlc-harness/delegation/identity";
import { ADVISORY_METHOD, ADVISORY_PATH_PREFIX, GATE_MAX_ARTIFACTS, GATE_MAX_LINKS, GATE_MAX_MEMBERS, GATE_MAX_REPORTS, GATE_MAX_RUNS_PER_SNAPSHOT, GATE_MAX_TASKS } from "./constants";

export type GateEvidenceSnapshot = {
  projectId: number;
  phase: SdlcPhaseKey;
  phaseStatus: "pending" | "in_progress" | "review" | "completed" | null;
  phaseUpdatedAt: string | null;
  collectionTruncated: boolean;
  /** Explicit evaluation clock (injected in tests); excluded from the digest. */
  collectedAt: string;
  artifacts: {
    id: number;
    path: string;
    version: number;
    contentSha256: string;
    byteLength: number;
    status: "draft" | "published";
    authorAgentId: number;
    sourceThreadId: string;
    publishedReportId: number | null;
  }[];
  reports: {
    id: number;
    kind: string;
    source: string;
    sourceLabel: string;
    authorId: number | null;
    createdAt: string;
  }[];
  verification: {
    configured: boolean;
    linkId: number | null;
    targetRef: string | null;
    targetName: string | null;
    verdict: string;
    verdictMethod: string | null;
    evidenceDigest: string | null;
    fetchedAt: string | null;
    snapshotId: number | null;
    truncated: boolean;
    runs: {
      runRef: string;
      workflowRef: string;
      executor: string;
      runVerdict: string;
      statusCounts: StatusCounts;
      startedAt: string | null;
      finishedAt: string | null;
    }[];
  }[];
  authorAgentIds: number[];
  implementerAgentIds: number[];
  reviewerCandidates: { agentId: number; model: DelegationModelSlotDTO | null }[];
};

type DbLike = Pick<typeof defaultDb, "select">;

const iso = (value: Date | number | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

const uniqueSorted = (values: Iterable<number>): number[] =>
  [...new Set([...values].filter((value) => Number.isSafeInteger(value) && value > 0))].sort((a, b) => a - b);

/**
 * Collect bounded evidence for one project phase. Read-only by construction:
 * callers may pass a transaction, but this function only invokes `select`.
 */
export async function collectGateEvidence(
  projectId: number,
  phase: SdlcPhaseKey,
  opts: { now?: Date; db?: DbLike } = {},
): Promise<GateEvidenceSnapshot> {
  const db = opts.db ?? defaultDb;
  const now = opts.now ?? new Date();
  const collectedAt = Number.isFinite(now.getTime()) ? now.toISOString() : new Date(0).toISOString();

  const [project] = await db
    .select({ id: projects.id, leadId: projects.leadId, archivedAt: projects.archivedAt })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) throw new Error("That project no longer exists.");

  const [phaseRow] = await db
    .select({
      status: projectPhases.status,
      updatedAt: projectPhases.updatedAt,
      ownerId: projectPhases.ownerId,
    })
    .from(projectPhases)
    .where(and(eq(projectPhases.projectId, projectId), eq(projectPhases.phase, phase)))
    .limit(1);

  const artifactRows = await db
    .select({
      id: sdlcArtifacts.id,
      path: sdlcArtifacts.path,
      version: sdlcArtifacts.version,
      contentSha256: sdlcArtifacts.contentSha256,
      byteLength: sdlcArtifacts.byteLength,
      status: sdlcArtifacts.status,
      authorAgentId: sdlcArtifacts.authorAgentId,
      sourceThreadId: sdlcArtifacts.sourceThreadId,
      publishedReportId: sdlcArtifacts.publishedReportId,
    })
    .from(sdlcArtifacts)
    .where(and(
      eq(sdlcArtifacts.projectId, projectId),
      eq(sdlcArtifacts.phase, phase),
      notLike(sdlcArtifacts.path, `${ADVISORY_PATH_PREFIX}%`),
    ))
    .orderBy(asc(sdlcArtifacts.path), asc(sdlcArtifacts.version), asc(sdlcArtifacts.id))
    .limit(GATE_MAX_ARTIFACTS + 1);

  const reportRows = await db
    .select({
      id: projectReports.id,
      kind: projectReports.kind,
      source: projectReports.source,
      sourceLabel: projectReports.sourceLabel,
      authorId: projectReports.authorId,
      createdAt: projectReports.createdAt,
    })
    .from(projectReports)
    .where(and(
      eq(projectReports.projectId, projectId),
      eq(projectReports.phase, phase),
      ne(projectReports.sourceLabel, ADVISORY_METHOD),
    ))
    .orderBy(asc(projectReports.id))
    .limit(GATE_MAX_REPORTS + 1);

  const linkRows = await db
    .select({
      id: verificationLinks.id,
      targetRef: verificationLinks.targetRef,
      targetName: verificationLinks.targetName,
      archivedAt: verificationLinks.archivedAt,
    })
    .from(verificationLinks)
    .where(and(eq(verificationLinks.projectId, projectId), isNull(verificationLinks.archivedAt)))
    .orderBy(asc(verificationLinks.id))
    .limit(GATE_MAX_LINKS + 1);

  let collectionTruncated = artifactRows.length > GATE_MAX_ARTIFACTS
    || reportRows.length > GATE_MAX_REPORTS
    || linkRows.length > GATE_MAX_LINKS;
  const artifacts = artifactRows.slice(0, GATE_MAX_ARTIFACTS)
    .filter((row) => !row.path.startsWith(ADVISORY_PATH_PREFIX));
  const reports = reportRows.slice(0, GATE_MAX_REPORTS)
    .filter((row) => row.sourceLabel !== ADVISORY_METHOD);
  const links = linkRows.slice(0, GATE_MAX_LINKS);

  const policy = normalizeVerificationPolicy();
  const configured = isConfigured(policy);
  const verification: GateEvidenceSnapshot["verification"] = [];

  if (!configured) {
    verification.push({
      configured: false,
      linkId: null,
      targetRef: null,
      targetName: null,
      verdict: "not-configured",
      verdictMethod: null,
      evidenceDigest: null,
      fetchedAt: null,
      snapshotId: null,
      truncated: false,
      runs: [],
    });
  } else if (links.length === 0) {
    verification.push({
      configured: true,
      linkId: null,
      targetRef: null,
      targetName: null,
      verdict: "unlinked",
      verdictMethod: null,
      evidenceDigest: null,
      fetchedAt: null,
      snapshotId: null,
      truncated: false,
      runs: [],
    });
  } else {
    for (const link of links) {
      const [snapshot] = await db
        .select({
          id: verificationSnapshots.id,
          fetchedAt: verificationSnapshots.fetchedAt,
          verdict: verificationSnapshots.verdict,
          verdictMethod: verificationSnapshots.verdictMethod,
          evidenceDigest: verificationSnapshots.evidenceDigest,
          truncatedJson: verificationSnapshots.truncatedJson,
          runsOmitted: verificationSnapshots.runsOmitted,
        })
        .from(verificationSnapshots)
        .where(eq(verificationSnapshots.linkId, link.id))
        .orderBy(desc(verificationSnapshots.fetchedAt), desc(verificationSnapshots.id))
        .limit(1);
      if (!snapshot) {
        verification.push({
          configured: true,
          linkId: link.id,
          targetRef: link.targetRef,
          targetName: link.targetName,
          verdict: "absent",
          verdictMethod: null,
          evidenceDigest: null,
          fetchedAt: null,
          snapshotId: null,
          truncated: false,
          runs: [],
        });
        continue;
      }
      const runRows = await db
        .select({
          runRef: verificationSnapshotRuns.runRef,
          workflowRef: verificationSnapshotRuns.workflowRef,
          executor: verificationSnapshotRuns.executor,
          runVerdict: verificationSnapshotRuns.runVerdict,
          statusCounts: verificationSnapshotRuns.statusCountsJson,
          startedAt: verificationSnapshotRuns.startedAt,
          finishedAt: verificationSnapshotRuns.finishedAt,
        })
        .from(verificationSnapshotRuns)
        .where(eq(verificationSnapshotRuns.snapshotId, snapshot.id))
        .orderBy(asc(verificationSnapshotRuns.id))
        .limit(GATE_MAX_RUNS_PER_SNAPSHOT + 1);
      if (runRows.length > GATE_MAX_RUNS_PER_SNAPSHOT) collectionTruncated = true;
      verification.push({
        configured: true,
        linkId: link.id,
        targetRef: link.targetRef,
        targetName: link.targetName,
        verdict: snapshot.verdict,
        verdictMethod: snapshot.verdictMethod,
        evidenceDigest: snapshot.evidenceDigest,
        fetchedAt: iso(snapshot.fetchedAt),
        snapshotId: snapshot.id,
        truncated: Boolean(snapshot.truncatedJson?.workflows || snapshot.truncatedJson?.runs || snapshot.runsOmitted > 0),
        runs: runRows.slice(0, GATE_MAX_RUNS_PER_SNAPSHOT).map((run) => ({
          runRef: run.runRef,
          workflowRef: run.workflowRef,
          executor: run.executor,
          runVerdict: run.runVerdict,
          statusCounts: run.statusCounts,
          startedAt: iso(run.startedAt),
          finishedAt: iso(run.finishedAt),
        })),
      });
    }
  }

  const authorIds = uniqueSorted([
    ...artifacts.map((artifact) => artifact.authorAgentId),
    ...reports.map((report) => report.authorId).filter((id): id is number => id !== null),
  ]);

  const taskRows = await db
    .select({ assigneeId: tasks.assigneeId })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.assigneeId)))
    .orderBy(asc(tasks.id))
    .limit(GATE_MAX_TASKS + 1);
  if (taskRows.length > GATE_MAX_TASKS) collectionTruncated = true;
  const implementerIds = uniqueSorted([
    ...authorIds,
    ...(phaseRow?.ownerId !== null && phaseRow?.ownerId !== undefined ? [phaseRow.ownerId] : []),
    ...taskRows.slice(0, GATE_MAX_TASKS).map((task) => task.assigneeId).filter((id): id is number => id !== null),
  ]);

  const memberRows = await db
    .select({
      agentId: projectMembers.agentId,
      modelId: agents.modelId,
      modelLabel: aiModels.label,
      modelProvider: aiModels.provider,
      modelModelId: aiModels.modelId,
      modelKeySlot: aiModels.keySlot,
    })
    .from(projectMembers)
    .innerJoin(agents, eq(agents.id, projectMembers.agentId))
    .leftJoin(aiModels, eq(aiModels.id, agents.modelId))
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(asc(projectMembers.agentId))
    .limit(GATE_MAX_MEMBERS + 1);
  if (memberRows.length > GATE_MAX_MEMBERS) collectionTruncated = true;

  const reviewerCandidates = memberRows.slice(0, GATE_MAX_MEMBERS).map((row) => ({
    agentId: row.agentId,
    model: row.modelId === null || row.modelLabel === null || row.modelProvider === null || row.modelModelId === null
      ? null
      : {
          id: row.modelId,
          label: row.modelLabel,
          provider: row.modelProvider,
          modelId: row.modelModelId,
          keySlot: row.modelKeySlot,
        },
  }));

  return {
    projectId,
    phase,
    phaseStatus: (phaseRow?.status as GateEvidenceSnapshot["phaseStatus"]) ?? null,
    phaseUpdatedAt: iso(phaseRow?.updatedAt),
    collectionTruncated,
    collectedAt,
    artifacts,
    reports: reports.map((report) => ({
      ...report,
      createdAt: iso(report.createdAt) ?? new Date(0).toISOString(),
    })),
    verification,
    authorAgentIds: authorIds,
    implementerAgentIds: implementerIds,
    reviewerCandidates,
  };
}
