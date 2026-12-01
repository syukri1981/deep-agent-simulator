/**
 * Remote approval requests.
 *
 * The server creates a single-use approval request for a messaging/email channel.
 * A response verifies its signed bearer and updates the row; channel adapters
 * remain responsible for their own webhook authentication and notifications.
 *
 * Tokens are HMAC-signed and expire. The same token can only be used once
 * (idempotent: a second use is a no-op).
 */

import { db } from "@/db";
import * as s from "@/db/schema";
import { eq } from "drizzle-orm";
import { signPayload, verifySignature } from "./channels/base";
import { approvalExpiresAt, isApprovalExpired } from "./approval-rules";
import { getTokenSecret } from "./token-secrets";
import type { RemoteChannel, ApprovalRequestDTO } from "../types";

interface CreateApprovalInput {
  action: string;
  description: string;
  payload: Record<string, unknown>;
  projectId?: number | null;
  actorId: number | null;
  actorName: string;
  channel: RemoteChannel;
  channelRef: string;
}

/** Server-only issuance result; the bearer is never part of an ApprovalRequestDTO. */
export interface CreatedApprovalRequest {
  request: ApprovalRequestDTO;
  token: string;
}

/** Generate a random, URL-safe token. */
function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Sign a token value; the signature is appended as `.<hex>`. */
async function signToken(secret: string, value: string): Promise<string> {
  return await signPayload(secret, value);
}

/** Verify a signed token and return the exact signed value stored in the approval row. */
async function verifySignedToken(signed: string, secret: string): Promise<string | null> {
  const separator = signed.indexOf(".");
  if (separator <= 0 || separator === signed.length - 1) return null;
  const value = signed.slice(0, separator);
  // The table stores the complete signed bearer token, so use that exact value for the lookup.
  return await verifySignature(secret, value, signed) ? signed : null;
}

/**
 * Create a pending approval request. The signed bearer is returned only in a
 * server-side issuance object; it is never part of the public approval DTO.
 */
export async function createApprovalRequest(input: CreateApprovalInput): Promise<CreatedApprovalRequest | null> {
  const secret = getTokenSecret("APPROVAL_TOKEN_SECRET");
  if (!secret) return null;

  const expiresAt = approvalExpiresAt(Date.now());
  const rawToken = generateToken();
  const token = await signToken(secret, rawToken);

  const [row] = await db
    .insert(s.approvalRequests)
    .values({
      token,
      action: input.action,
      description: input.description,
      payloadJson: input.payload,
      projectId: input.projectId ?? null,
      actorId: input.actorId,
      actorName: input.actorName,
      status: "pending",
      channel: input.channel,
      channelRef: input.channelRef,
      expiresAt,
    })
    .returning();

  return { request: toDTO(row), token };
}

/**
 * Resolve an approval request from a channel response.
 * Returns the resolved DTO, or null if the token is invalid/expired/already used.
 */
export async function resolveApproval(signedToken: string, channel: RemoteChannel): Promise<ApprovalRequestDTO | null> {
  const secret = getTokenSecret("APPROVAL_TOKEN_SECRET");
  if (!secret) return null;
  const storedToken = await verifySignedToken(signedToken, secret);
  if (!storedToken) return null;

  const [row] = await db
    .select()
    .from(s.approvalRequests)
    .where(eq(s.approvalRequests.token, storedToken))
    .limit(1);
  if (!row) return null;

  // Idempotent: already resolved is a no-op.
  if (row.status !== "pending") return toDTO(row);

  // Expired.
  if (isApprovalExpired(row.expiresAt, Date.now())) {
    await db
      .update(s.approvalRequests)
      .set({ status: "expired" })
      .where(eq(s.approvalRequests.id, row.id));
    return toDTO({ ...row, status: "expired" });
  }

  // Channel must match the one the request was sent on.
  if (row.channel !== channel) return null;

  // Mark resolved (the caller sets approved/rejected via the outcome param).
  return toDTO(row);
}

/**
 * Approve a pending request. Sets status, resolvedAt, resolvedBy info.
 */
export async function approveRequest(
  token: string,
  resolvedById: number | null,
  resolvedByName: string,
): Promise<ApprovalRequestDTO | null> {
  return resolveWithOutcome(token, "approved", resolvedById, resolvedByName);
}

/**
 * Reject a pending request.
 */
export async function rejectRequest(
  token: string,
  resolvedById: number | null,
  resolvedByName: string,
): Promise<ApprovalRequestDTO | null> {
  return resolveWithOutcome(token, "rejected", resolvedById, resolvedByName);
}

async function resolveWithOutcome(
  signedToken: string,
  outcome: "approved" | "rejected",
  resolvedById: number | null,
  resolvedByName: string,
): Promise<ApprovalRequestDTO | null> {
  const secret = getTokenSecret("APPROVAL_TOKEN_SECRET");
  if (!secret) return null;
  const storedToken = await verifySignedToken(signedToken, secret);
  if (!storedToken) return null;

  const [existing] = await db
    .select()
    .from(s.approvalRequests)
    .where(eq(s.approvalRequests.token, storedToken))
    .limit(1);
  if (!existing) return null;
  if (existing.status !== "pending") return toDTO(existing);
  if (isApprovalExpired(existing.expiresAt, Date.now())) {
    await db
      .update(s.approvalRequests)
      .set({ status: "expired" })
      .where(eq(s.approvalRequests.id, existing.id));
    return toDTO({ ...existing, status: "expired" });
  }

  const [row] = await db
    .update(s.approvalRequests)
    .set({
      status: outcome,
      resolvedAt: new Date(),
      resolvedById,
      resolvedByName,
    })
    .where(eq(s.approvalRequests.id, existing.id))
    .returning();
  return toDTO(row);
}

/** Get a pending approval request by token. */
export async function getApprovalRequest(signedToken: string): Promise<ApprovalRequestDTO | null> {
  const secret = getTokenSecret("APPROVAL_TOKEN_SECRET");
  if (!secret) return null;
  const storedToken = await verifySignedToken(signedToken, secret);
  if (!storedToken) return null;
  const [row] = await db
    .select()
    .from(s.approvalRequests)
    .where(eq(s.approvalRequests.token, storedToken))
    .limit(1);
  if (!row) return null;
  if (row.status === "pending" && isApprovalExpired(row.expiresAt, Date.now())) {
    await db
      .update(s.approvalRequests)
      .set({ status: "expired" })
      .where(eq(s.approvalRequests.id, row.id));
    return toDTO({ ...row, status: "expired" });
  }
  return toDTO(row);
}

/** List pending (not yet expired) approval requests for a project or actor. */
export async function listPendingApprovals({
  projectId,
  actorId,
}: {
  projectId?: number | null;
  actorId?: number | null;
}): Promise<ApprovalRequestDTO[]> {
  const rows = await db
    .select()
    .from(s.approvalRequests)
    .where(eq(s.approvalRequests.status, "pending"))
    .orderBy(s.approvalRequests.createdAt);

  const now = Date.now();
  return rows
    .filter((row) => !isApprovalExpired(row.expiresAt, now))
    .filter((row) => (projectId !== undefined ? row.projectId === projectId : true))
    .filter((row) => (actorId !== undefined ? row.actorId === actorId : true))
    .map(toDTO);
}

function toDTO(row: (typeof s.approvalRequests.$inferSelect)): ApprovalRequestDTO {
  return {
    id: row.id,
    action: row.action,
    description: row.description,
    payload: row.payloadJson as Record<string, unknown>,
    projectId: row.projectId,
    actorId: row.actorId,
    actorName: row.actorName,
    status: row.status as ApprovalRequestDTO["status"],
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedById: row.resolvedById,
    resolvedByName: row.resolvedByName,
    channel: row.channel as RemoteChannel,
    channelRef: row.channelRef,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}
