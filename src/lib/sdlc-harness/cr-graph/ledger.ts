import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { crWorkflowEvents } from "@/db/schema";
import { redactMemory } from "../versioned";
import type { CrStage } from "./contracts";

/**
 * Phase 3 CR-3F WP-F4: append-only CR workflow status ledger (D-F5(a)).
 *
 * Only INSERT and SELECT operations exist in this module. Application code
 * never mutates or deletes rows in `cr_workflow_events`.
 */

export type CrWorkflowEventRow = typeof crWorkflowEvents.$inferSelect;
export type CrActorKind = "human" | "child_agent" | "system";

const DETAIL_MAX_KEYS = 16;
const DETAIL_MAX_STRING = 500;

export interface AppendCrEventInput {
  crKey: string;
  issueNumber: number;
  projectId: number;
  stage: CrStage;
  eventType: string;
  actorKind: CrActorKind;
  actorUserId?: number | null;
  actorAgentId?: number | null;
  planPath?: string | null;
  planSha256?: string | null;
  prHeadSha?: string | null;
  detail?: Record<string, unknown>;
  createdAt?: Date;
}

export interface CrWorkflowProjection {
  crKey: string;
  exists: boolean;
  issueNumber: number | null;
  projectId: number | null;
  currentStage: CrStage | null;
  latestSequence: number;
  latestPlanPath: string | null;
  latestPlanSha256: string | null;
  approvedPlanPath: string | null;
  approvedPlanSha256: string | null;
  approvedByUserId: number | null;
  latestPrHeadSha: string | null;
  repairsUsed: number;
  securityApprovedPrSha: string | null;
}

function sanitizeDetail(raw?: Record<string, unknown>): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= DETAIL_MAX_KEYS) break;
    count++;
    if (typeof value === "string") {
      out[key] = redactMemory(value).slice(0, DETAIL_MAX_STRING);
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value
        .slice(0, 20)
        .map((item) => (typeof item === "string" ? redactMemory(item).slice(0, 200) : item));
    }
  }
  return out;
}

/** Appends a single immutable event row inside `BEGIN IMMEDIATE` with monotonic per-CR sequence. */
export async function appendCrWorkflowEvent(input: AppendCrEventInput): Promise<CrWorkflowEventRow> {
  const { db } = await import("@/db");
  const detailJson = sanitizeDetail(input.detail);
  const createdAt = input.createdAt ?? new Date();

  return db.transaction(
    async (tx) => {
      const maxRow = await tx.get<{ maxSeq: number | null }>(
        sql`select max(sequence) as maxSeq from cr_workflow_events where cr_key = ${input.crKey}`,
      );
      const nextSequence = (maxRow?.maxSeq ?? 0) + 1;
      const [inserted] = await tx
        .insert(crWorkflowEvents)
        .values({
          crKey: input.crKey,
          issueNumber: input.issueNumber,
          projectId: input.projectId,
          sequence: nextSequence,
          stage: input.stage,
          eventType: input.eventType,
          actorKind: input.actorKind,
          actorUserId: input.actorUserId ?? null,
          actorAgentId: input.actorAgentId ?? null,
          planPath: input.planPath ?? null,
          planSha256: input.planSha256 ?? null,
          prHeadSha: input.prHeadSha ?? null,
          detailJson,
          createdAt,
        })
        .returning();
      return inserted;
    },
    { behavior: "immediate" },
  );
}

/** Reads the complete ordered append-only history for one CR key. */
export async function getCrWorkflowHistory(crKey: string): Promise<CrWorkflowEventRow[]> {
  const { db } = await import("@/db");
  return db
    .select()
    .from(crWorkflowEvents)
    .where(eq(crWorkflowEvents.crKey, crKey))
    .orderBy(asc(crWorkflowEvents.sequence));
}

/** Pure projection from ordered append-only events; server-derived repair count cannot be forged by callers. */
export function summarizeCrWorkflowState(crKey: string, rows: readonly CrWorkflowEventRow[]): CrWorkflowProjection {
  if (rows.length === 0) {
    return {
      crKey,
      exists: false,
      issueNumber: null,
      projectId: null,
      currentStage: null,
      latestSequence: 0,
      latestPlanPath: null,
      latestPlanSha256: null,
      approvedPlanPath: null,
      approvedPlanSha256: null,
      approvedByUserId: null,
      latestPrHeadSha: null,
      repairsUsed: 0,
      securityApprovedPrSha: null,
    };
  }

  let latestPlanPath: string | null = null;
  let latestPlanSha256: string | null = null;
  let approvedPlanPath: string | null = null;
  let approvedPlanSha256: string | null = null;
  let approvedByUserId: number | null = null;
  let latestPrHeadSha: string | null = null;
  let repairsUsed = 0;
  let securityApprovedPrSha: string | null = null;

  for (const row of rows) {
    if (row.eventType === "plan_drafted") {
      latestPlanPath = row.planPath;
      latestPlanSha256 = row.planSha256;
    } else if (row.eventType === "plan_approved") {
      approvedPlanPath = row.planPath;
      approvedPlanSha256 = row.planSha256;
      approvedByUserId = row.actorUserId;
      repairsUsed = 0;
    } else if (row.eventType === "implementation_pr_opened") {
      latestPrHeadSha = row.prHeadSha;
    } else if (row.eventType === "verification_failed") {
      repairsUsed += 1;
    } else if (row.eventType === "security_review_recorded") {
      const verdict = (row.detailJson as { verdict?: unknown } | null)?.verdict;
      if (verdict === "approved" && row.prHeadSha) {
        securityApprovedPrSha = row.prHeadSha;
      } else if (verdict === "changes_requested") {
        securityApprovedPrSha = null;
      }
    }
  }

  const last = rows[rows.length - 1];
  return {
    crKey,
    exists: true,
    issueNumber: last.issueNumber,
    projectId: last.projectId,
    currentStage: last.stage as CrStage,
    latestSequence: last.sequence,
    latestPlanPath,
    latestPlanSha256,
    approvedPlanPath,
    approvedPlanSha256,
    approvedByUserId,
    latestPrHeadSha,
    repairsUsed,
    securityApprovedPrSha,
  };
}
