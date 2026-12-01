import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { agents, assistantSettings, authUsers } from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import { parseOperatorIdentity, resolveCeo } from "./ceo";
import {
  isWorkspaceInitialPassword,
  WORKSPACE_INITIAL_PASSWORD_MAX_LENGTH,
  WORKSPACE_INITIAL_PASSWORD_MIN_LENGTH,
} from "./bootstrap-rules";
import { hashPassword } from "./password";

export const LEGACY_OPERATOR_IDENTITY_KEY = "operator_identity";
export const DEFAULT_ENTERPRISE_NAME = "RADOF-Ai";
export const DEFAULT_WORKSPACE_USERNAME = "operator";
export const AUTH_CONFIGURATION_ERROR = "Workspace sign-in is unavailable because the owner-CEO operator setup is inconsistent.";
export const WORKSPACE_INITIAL_PASSWORD_ERROR =
  `Fresh workspace setup requires WORKSPACE_INITIAL_PASSWORD (${WORKSPACE_INITIAL_PASSWORD_MIN_LENGTH}–${WORKSPACE_INITIAL_PASSWORD_MAX_LENGTH} characters; 32+ random characters recommended). Set it before first sign-in; it is never printed to logs.`;

export type WorkspaceAuthStatus =
  | { ok: true; enterpriseName: string; username: string }
  | { ok: false; error: string };

let bootstrap: Promise<void> | null = null;

/**
 * One process-boot transition from M1's selected actor to `auth_users.is_operator`.
 * The legacy row is read here only: if an account already exists, disagreement blocks
 * sign-in; it is never consulted by session reads or authorization decisions.
 */
async function createInitialWorkspaceLogin(): Promise<void> {
  await ensureSeed();
  await db.transaction(async (tx) => {
    const existingUsers = await tx.select({ id: authUsers.id }).from(authUsers).limit(1);
    const [legacy] = await tx
      .select({ value: assistantSettings.value })
      .from(assistantSettings)
      .where(eq(assistantSettings.key, LEGACY_OPERATOR_IDENTITY_KEY))
      .limit(1);

    if (existingUsers.length) {
      if (legacy) {
        const legacyId = parseOperatorIdentity(legacy.value)?.agentId;
        const operators = await tx.select({ agentId: authUsers.agentId }).from(authUsers)
          .where(eq(authUsers.isOperator, true)).limit(2);
        if (!legacyId || operators.length !== 1 || operators[0].agentId !== legacyId) {
          throw new Error(AUTH_CONFIGURATION_ERROR);
        }
      }
      return;
    }

    const agentRows = await tx.select({
      id: agents.id,
      name: agents.name,
      title: agents.title,
      rank: agents.rank,
      isOwner: agents.isOwner,
      isRetired: agents.isRetired,
    }).from(agents);

    let operator = null as (typeof agentRows)[number] | null;
    if (legacy) {
      const legacyId = parseOperatorIdentity(legacy.value)?.agentId;
      operator = legacyId ? agentRows.find((agent) => agent.id === legacyId) ?? null : null;
    } else {
      operator = resolveCeo(agentRows);
    }
    if (!operator || operator.isRetired || !operator.isOwner || operator.rank !== "ceo") {
      throw new Error(AUTH_CONFIGURATION_ERROR);
    }

    const initialPassword = process.env.WORKSPACE_INITIAL_PASSWORD;
    if (!isWorkspaceInitialPassword(initialPassword)) throw new Error(WORKSPACE_INITIAL_PASSWORD_ERROR);
    const digest = hashPassword(initialPassword);
    const now = new Date();
    const [user] = await tx.insert(authUsers).values({
      agentId: operator.id,
      enterpriseName: DEFAULT_ENTERPRISE_NAME,
      username: DEFAULT_WORKSPACE_USERNAME,
      passwordHash: digest.hash,
      passwordSalt: digest.salt,
      mustChangePassword: true,
      isActive: true,
      isOperator: false,
      createdAt: now,
      updatedAt: now,
    }).returning({ id: authUsers.id });

    // One transaction clears any previous operator before designating the single account.
    await tx.update(authUsers).set({ isOperator: false, updatedAt: now }).where(eq(authUsers.isOperator, true));
    await tx.update(authUsers).set({ isOperator: true, updatedAt: now }).where(eq(authUsers.id, user.id));
    const operators = await tx.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.isOperator, true));
    if (operators.length !== 1) throw new Error(AUTH_CONFIGURATION_ERROR);
  });
}

/** Call once on each process boot path; migration setup is serialized per process. */
export async function ensureWorkspaceLogin(): Promise<WorkspaceAuthStatus> {
  try {
    if (!bootstrap) {
      bootstrap = createInitialWorkspaceLogin().catch((error) => {
        bootstrap = null;
        throw error;
      });
    }
    await bootstrap;
    return await checkWorkspaceAuthState();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error && error.message === AUTH_CONFIGURATION_ERROR
        ? AUTH_CONFIGURATION_ERROR
        : error instanceof Error && error.message === WORKSPACE_INITIAL_PASSWORD_ERROR
          ? WORKSPACE_INITIAL_PASSWORD_ERROR
          : "Workspace sign-in is temporarily unavailable.",
    };
  }
}

/** Safe projection for the public login page; never includes password material. */
export async function getWorkspaceLoginBranding(): Promise<WorkspaceAuthStatus> {
  return ensureWorkspaceLogin();
}

/** Read-only check of the sole current operator source: `auth_users.is_operator`. */
export async function checkWorkspaceAuthState(): Promise<WorkspaceAuthStatus> {
  const operators = await db.select({
    id: authUsers.id,
    agentId: authUsers.agentId,
    enterpriseName: authUsers.enterpriseName,
    username: authUsers.username,
    isActive: authUsers.isActive,
    isOperator: authUsers.isOperator,
  }).from(authUsers).where(eq(authUsers.isOperator, true)).limit(2);

  if (operators.length !== 1) return { ok: false, error: AUTH_CONFIGURATION_ERROR };
  const operator = operators[0];
  if (!operator.isActive || !operator.agentId) return { ok: false, error: AUTH_CONFIGURATION_ERROR };

  const [agent] = await db.select({ id: agents.id, rank: agents.rank, isOwner: agents.isOwner, isRetired: agents.isRetired })
    .from(agents).where(eq(agents.id, operator.agentId)).limit(1);
  if (!agent || agent.isRetired || !agent.isOwner || agent.rank !== "ceo") {
    return { ok: false, error: AUTH_CONFIGURATION_ERROR };
  }

  return { ok: true, enterpriseName: operator.enterpriseName, username: operator.username };
}

/** Normalize a credential label without exposing whether it matched. */
export function normalizeEnterpriseName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/gu, " ").trim().slice(0, 80).toLowerCase();
}

/** Username uniqueness is enforced on this case-folded ASCII representation. */
export function normalizeWorkspaceUsername(value: unknown): string {
  if (typeof value !== "string") return "";
  const username = value.trim();
  if (username.length < 1 || username.length > 80 || !/^[a-zA-Z0-9._-]+$/.test(username)) return "";
  return username.toLowerCase();
}

export function validateEnterpriseName(value: unknown): string | null {
  if (typeof value !== "string") return "Enter an enterprise name between 1 and 80 characters.";
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/gu, " ").trim();
  return clean.length >= 1 && clean.length <= 80 ? null : "Enter an enterprise name between 1 and 80 characters.";
}
