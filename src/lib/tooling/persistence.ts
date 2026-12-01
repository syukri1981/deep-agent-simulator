import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import type { ToolErrorCategory, ToolRequestStatus } from "./contracts";

export type ToolExecutionRequestRow = typeof s.toolExecutionRequests.$inferSelect;

export interface CreateToolRequestRecord {
  requestId: string;
  toolName: string;
  toolVersion: number;
  argumentsJson: Record<string, unknown>;
  argumentsHash: string;
  principalAgentId: number | null;
  principalNameSnapshot: string;
  principalSource: ToolExecutionRequestRow["principalSource"];
  source: ToolExecutionRequestRow["source"];
  idempotencyKey: string;
  status: ToolRequestStatus;
  policyVersion: number;
  resultJson?: unknown;
  errorCategory?: ToolErrorCategory | null;
  errorDetail?: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date | null;
}

export interface TransitionToolRequestInput {
  requestId: string;
  expectedStatus: ToolRequestStatus;
  toStatus: ToolRequestStatus;
  argumentsHash: string;
  actorId: number | null;
  actorNameSnapshot: string;
  summary: string;
  now: Date;
  resultJson?: unknown;
  errorCategory?: ToolErrorCategory | null;
  errorDetail?: string | null;
  completedAt?: Date | null;
}

export interface ToolExecutionOutcomeDTO {
  requestId: string;
  toolName: string;
  status: ToolRequestStatus;
  resultJson?: unknown;
  errorCategory?: ToolErrorCategory | null;
  createdAt: string;
  updatedAt: string;
}

const ALLOWED_TRANSITIONS: Partial<Record<ToolRequestStatus, readonly ToolRequestStatus[]>> = {
  received: ["denied", "rejected", "awaiting_approval", "running"],
  awaiting_approval: ["approved", "denied", "rejected", "expired"],
  approved: ["denied", "running"],
  running: ["succeeded", "failed"],
};

export async function getToolRequest(requestId: string): Promise<ToolExecutionRequestRow | null> {
  const [row] = await db
    .select()
    .from(s.toolExecutionRequests)
    .where(eq(s.toolExecutionRequests.requestId, requestId))
    .limit(1);
  return row ?? null;
}

export interface ToolExecutionEventDTO {
  fromStatus: ToolRequestStatus | null;
  toStatus: ToolRequestStatus;
  actorName: string;
  summary: string;
  createdAt: Date;
}

/**
 * The append-only event trail for one request, oldest first, capped.
 *
 * This is the only reader the operator CLI is allowed to use for `audit show`: it projects named
 * columns, so neither `arguments_hash` nor any row's wider fields can be reached through it.
 */
export async function listToolExecutionEvents(requestId: string, limit = 50): Promise<ToolExecutionEventDTO[]> {
  const rows = await db
    .select({
      fromStatus: s.toolExecutionEvents.fromStatus,
      toStatus: s.toolExecutionEvents.toStatus,
      actorName: s.toolExecutionEvents.actorNameSnapshot,
      summary: s.toolExecutionEvents.summary,
      createdAt: s.toolExecutionEvents.createdAt,
    })
    .from(s.toolExecutionEvents)
    .where(eq(s.toolExecutionEvents.requestId, requestId))
    .orderBy(asc(s.toolExecutionEvents.id))
    .limit(Math.min(Math.max(Math.trunc(limit), 1), 200));
  return rows.map((row) => ({
    fromStatus: row.fromStatus ?? null,
    toStatus: row.toStatus,
    actorName: row.actorName,
    summary: row.summary,
    createdAt: row.createdAt,
  }));
}

export async function getToolRequestByIdempotencyKey(key: string): Promise<ToolExecutionRequestRow | null> {
  const [row] = await db
    .select()
    .from(s.toolExecutionRequests)
    .where(eq(s.toolExecutionRequests.idempotencyKey, key))
    .limit(1);
  return row ?? null;
}

export async function insertToolRequest(input: CreateToolRequestRecord): Promise<ToolExecutionRequestRow> {
  if (input.status !== "received" && input.status !== "awaiting_approval" && input.status !== "denied") {
    throw new Error("Tool requests must be inserted in a permitted initial state.");
  }
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(s.toolExecutionRequests).values(input).returning();
    if (!row) throw new Error("Tool request insert returned no row.");
    await tx.insert(s.toolExecutionEvents).values({
      requestId: row.requestId,
      fromStatus: null,
      toStatus: row.status,
      actorId: row.principalAgentId,
      actorNameSnapshot: row.principalNameSnapshot,
      summary: `${row.toolName} request recorded as ${row.status}.`.slice(0, 300),
      argumentsHash: row.argumentsHash,
      createdAt: input.createdAt,
    });
    return row;
  });
}

/** A compare-and-set transition and its safe event are committed as one transaction. */
export async function transitionToolRequest(input: TransitionToolRequestInput): Promise<ToolExecutionRequestRow | null> {
  if (!ALLOWED_TRANSITIONS[input.expectedStatus]?.includes(input.toStatus)) {
    throw new Error(`Illegal tool request transition: ${input.expectedStatus} → ${input.toStatus}.`);
  }
  return db.transaction(async (tx) => {
    const values: Partial<typeof s.toolExecutionRequests.$inferInsert> = {
      status: input.toStatus,
      updatedAt: input.now,
    };
    if (input.resultJson !== undefined) values.resultJson = input.resultJson;
    if (input.errorCategory !== undefined) values.errorCategory = input.errorCategory;
    if (input.errorDetail !== undefined) values.errorDetail = input.errorDetail?.slice(0, 500) ?? null;
    if (input.completedAt !== undefined) values.completedAt = input.completedAt;
    const [row] = await tx
      .update(s.toolExecutionRequests)
      .set(values)
      .where(and(
        eq(s.toolExecutionRequests.requestId, input.requestId),
        eq(s.toolExecutionRequests.status, input.expectedStatus),
      ))
      .returning();
    if (!row) return null;
    await tx.insert(s.toolExecutionEvents).values({
      requestId: row.requestId,
      fromStatus: input.expectedStatus,
      toStatus: input.toStatus,
      actorId: input.actorId,
      actorNameSnapshot: input.actorNameSnapshot.slice(0, 120),
      summary: input.summary.slice(0, 300),
      argumentsHash: input.argumentsHash,
      createdAt: input.now,
    });
    return row;
  });
}

/**
 * Close an expired pending request exactly once, with the same event trail a decision writes.
 *
 * A concurrent decision simply wins the compare-and-set and this returns false. The caller is
 * responsible for having checked the window first; this function is the only writer of the
 * `expired` transition outside the orchestrator's own decision path.
 */
export async function expireToolRequest(
  requestId: string,
  argumentsHash: string,
  principalNameSnapshot: string,
  now: Date = new Date(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(s.toolExecutionRequests)
      .set({ status: "expired", updatedAt: now, completedAt: now, errorCategory: null })
      .where(and(
        eq(s.toolExecutionRequests.requestId, requestId),
        eq(s.toolExecutionRequests.status, "awaiting_approval"),
      ))
      .returning({ requestId: s.toolExecutionRequests.requestId, toolName: s.toolExecutionRequests.toolName });
    if (!row) return false;
    await tx.insert(s.toolExecutionEvents).values({
      requestId,
      fromStatus: "awaiting_approval",
      toStatus: "expired",
      actorId: null,
      actorNameSnapshot: (principalNameSnapshot || "System").slice(0, 120),
      summary: `${row.toolName} approval window closed without a decision.`.slice(0, 300),
      argumentsHash,
      createdAt: now,
    });
    return true;
  });
}

export function toToolExecutionOutcome(row: ToolExecutionRequestRow): ToolExecutionOutcomeDTO {
  return {
    requestId: row.requestId,
    toolName: row.toolName,
    status: row.status,
    ...(row.resultJson !== null ? { resultJson: row.resultJson } : {}),
    ...(row.errorCategory ? { errorCategory: row.errorCategory } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
