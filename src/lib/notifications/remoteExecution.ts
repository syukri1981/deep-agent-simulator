/**
 * Remote execution jobs.
 *
 * A bounded allowlist of server actions can be triggered from a messaging or
 * email channel via a signed command token. The token is bound to
 * (operatorId, action, payloadHash, expiresAt) and is single-use.
 *
 * All executions run server-side; the messaging channel is only the trigger.
 */

import { db } from "@/db";
import * as s from "@/db/schema";
import { eq } from "drizzle-orm";
import { signPayload, verifySignature } from "./channels/base";
import { getTokenSecret } from "./token-secrets";
import type { RemoteChannel, RemoteExecutionJobDTO } from "../types";

const DEFAULT_TTL_MS = 60 * 60 * 1000; // 1 hour

/** Server actions that may be triggered remotely. Never arbitrary code. */
export const REMOTE_ACTION_ALLOWLIST = [
  "pull_verification_evidence",
  "set_project_phase_status",
  "generate_project_phase_reports",
  "request_project_status_update",
] as const;

export type RemoteAction = (typeof REMOTE_ACTION_ALLOWLIST)[number];

export function isRemoteActionAllowed(action: string): action is RemoteAction {
  return (REMOTE_ACTION_ALLOWLIST as readonly string[]).includes(action);
}

interface CreateExecutionInput {
  action: RemoteAction;
  payload: Record<string, unknown>;
  projectId?: number | null;
  actorId: number | null;
  actorName: string;
  channel: RemoteChannel;
  channelRef: string;
  ttlMs?: number;
}

/** Server-only issuance result; the bearer is never part of a RemoteExecutionJobDTO. */
export interface CreatedExecutionJob {
  job: RemoteExecutionJobDTO;
  token: string;
}

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function signToken(secret: string, value: string): Promise<string> {
  return await signPayload(secret, value);
}

async function verifySignedToken(signed: string, secret: string): Promise<string | null> {
  const separator = signed.indexOf(".");
  if (separator <= 0 || separator === signed.length - 1) return null;
  const value = signed.slice(0, separator);
  // The table stores the complete signed bearer token, so use that exact value for the lookup.
  return await verifySignature(secret, value, signed) ? signed : null;
}

/**
 * Create a queued remote execution job. Returns the DTO including the signed
 * command token to be sent to the channel.
 */
export async function createExecutionJob(input: CreateExecutionInput): Promise<CreatedExecutionJob | null> {
  if (!isRemoteActionAllowed(input.action)) {
    throw new Error(`Action not allowed for remote execution: ${input.action}`);
  }
  const secret = getTokenSecret("COMMAND_TOKEN_SECRET");
  if (!secret) return null;

  const expiresAt = new Date(Date.now() + (input.ttlMs ?? DEFAULT_TTL_MS));
  const rawToken = generateToken();
  const token = await signToken(secret, rawToken);

  const [row] = await db
    .insert(s.remoteExecutionJobs)
    .values({
      token,
      action: input.action,
      payloadJson: input.payload,
      projectId: input.projectId ?? null,
      actorId: input.actorId,
      actorName: input.actorName,
      status: "queued",
      channel: input.channel,
      channelRef: input.channelRef,
      expiresAt,
    })
    .returning();

  return { job: toDTO(row), token };
}

/**
 * Execute a queued job by running the allowed server action.
 * Marks the job completed or failed. Idempotent: already-terminal jobs return as-is.
 */
export async function executeJob(token: string): Promise<RemoteExecutionJobDTO | null> {
  const secret = getTokenSecret("COMMAND_TOKEN_SECRET");
  if (!secret) return null;
  const storedToken = await verifySignedToken(token, secret);
  if (!storedToken) return null;

  const [existing] = await db
    .select()
    .from(s.remoteExecutionJobs)
    .where(eq(s.remoteExecutionJobs.token, storedToken))
    .limit(1);
  if (!existing) return null;
  if (existing.status === "completed" || existing.status === "failed" || existing.status === "rejected") {
    return toDTO(existing);
  }
  if (new Date(existing.expiresAt) <= new Date()) {
    await db
      .update(s.remoteExecutionJobs)
      .set({ status: "rejected" })
      .where(eq(s.remoteExecutionJobs.id, existing.id));
    return toDTO({ ...existing, status: "rejected" });
  }

  // Mark running.
  await db
    .update(s.remoteExecutionJobs)
    .set({ status: "running" })
    .where(eq(s.remoteExecutionJobs.id, existing.id));

  try {
    // Dispatch to the server action by name.
    const action = existing.action as RemoteAction;
    const result = await dispatchAction(action, existing.payloadJson as Record<string, unknown>, {
      actorId: existing.actorId,
      actorName: existing.actorName,
      projectId: existing.projectId,
    });

    const [row] = await db
      .update(s.remoteExecutionJobs)
      .set({
        status: "completed",
        completedAt: new Date(),
        resultJson: result,
      })
      .where(eq(s.remoteExecutionJobs.id, existing.id))
      .returning();
    return toDTO(row);
  } catch (error) {
    const [row] = await db
      .update(s.remoteExecutionJobs)
      .set({
        status: "failed",
        completedAt: new Date(),
        error: error instanceof Error ? error.message : "Execution failed",
      })
      .where(eq(s.remoteExecutionJobs.id, existing.id))
      .returning();
    return toDTO(row);
  }
}

/**
 * Get a job by token (for status checks).
 */
export async function getExecutionJob(signedToken: string): Promise<RemoteExecutionJobDTO | null> {
  const secret = getTokenSecret("COMMAND_TOKEN_SECRET");
  if (!secret) return null;
  const storedToken = await verifySignedToken(signedToken, secret);
  if (!storedToken) return null;
  const [row] = await db
    .select()
    .from(s.remoteExecutionJobs)
    .where(eq(s.remoteExecutionJobs.token, storedToken))
    .limit(1);
  return row ? toDTO(row) : null;
}

/** List queued/running jobs for an actor or project. */
export async function listExecutionJobs({
  projectId,
  actorId,
}: {
  projectId?: number | null;
  actorId?: number | null;
}): Promise<RemoteExecutionJobDTO[]> {
  const rows = await db
    .select()
    .from(s.remoteExecutionJobs)
    .orderBy(s.remoteExecutionJobs.createdAt);
  return rows
    .filter((row) => (projectId !== undefined ? row.projectId === projectId : true))
    .filter((row) => (actorId !== undefined ? row.actorId === actorId : true))
    .map(toDTO);
}

/**
 * Dispatch an allowed action to the corresponding server action.
 * This is the single integration point with src/app/actions.ts.
 */
async function dispatchAction(
  action: RemoteAction,
  payload: Record<string, unknown>,
  context: { actorId: number | null; actorName: string; projectId: number | null },
): Promise<Record<string, unknown>> {
  // Lazy import to avoid circular dependency and keep server actions
  // as the single source of truth for business logic.
  const { pullVerificationEvidence } = await import("@/app/actions");
  const { setProjectPhaseStatus } = await import("@/app/actions");
  const { generateProjectPhaseReports } = await import("@/app/actions");
  const { requestProjectStatusUpdate } = await import("@/app/actions");

  const handlers: Record<RemoteAction, (...args: any[]) => Promise<any>> = {
    pull_verification_evidence: async () => {
      const { projectId, linkId } = payload as { projectId: number; linkId: number };
      return pullVerificationEvidence({ projectId, linkId });
    },
    set_project_phase_status: async () => {
      const { projectId, phase, status } = payload as { projectId: number; phase: string; status: string };
      return setProjectPhaseStatus(projectId, phase, status);
    },
    generate_project_phase_reports: async () => {
      const { projectId, phase } = payload as { projectId: number; phase: string };
      return generateProjectPhaseReports(projectId, phase);
    },
    request_project_status_update: async () => {
      const { projectId, targetId, note } = payload as {
        projectId: number;
        targetId: number;
        note?: string;
      };
      return requestProjectStatusUpdate({
        projectId,
        targetId,
        note: note ?? "",
      });
    },
  };

  const handler = handlers[action];
  if (!handler) throw new Error(`No handler for action: ${action}`);

  const result = await handler();
  return { ok: result.ok, data: result.data, error: result.error };
}

function toDTO(row: (typeof s.remoteExecutionJobs.$inferSelect)): RemoteExecutionJobDTO {
  return {
    id: row.id,
    action: row.action,
    payload: row.payloadJson as Record<string, unknown>,
    projectId: row.projectId,
    actorId: row.actorId,
    actorName: row.actorName,
    status: row.status as RemoteExecutionJobDTO["status"],
    result: row.resultJson as Record<string, unknown> | null,
    error: row.error,
    channel: row.channel as RemoteChannel,
    channelRef: row.channelRef,
    expiresAt: row.expiresAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
