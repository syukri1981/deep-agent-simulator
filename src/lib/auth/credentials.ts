import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agents, authSessions, authUsers } from "@/db/schema";
import { constantTimeTextEqual, hashPassword, verifyPassword } from "./password";
import {
  AUTH_CONFIGURATION_ERROR,
  ensureWorkspaceLogin,
  normalizeEnterpriseName,
  normalizeWorkspaceUsername,
  validateEnterpriseName,
} from "./bootstrap";

export const CREDENTIALS_REFUSAL = "Those credentials do not match this workspace.";

export type LoginAttempt =
  | { ok: true; userId: number }
  | { ok: false; error: string };

/** Validate all three fields together, always doing a password derivation and constant-time comparisons. */
export async function authenticateWorkspace(input: {
  enterpriseName: unknown;
  username: unknown;
  password: unknown;
}): Promise<LoginAttempt> {
  const status = await ensureWorkspaceLogin();
  if (!status.ok) return { ok: false, error: status.error || AUTH_CONFIGURATION_ERROR };

  const enterpriseName = normalizeEnterpriseName(input.enterpriseName);
  const username = normalizeWorkspaceUsername(input.username);
  const password = typeof input.password === "string" && input.password.length <= 1024 ? input.password : "";
  const [user] = await db.select().from(authUsers).where(eq(authUsers.username, username)).limit(1);

  const passwordMatches = verifyPassword(password, user?.passwordHash, user?.passwordSalt);
  const enterpriseMatches = constantTimeTextEqual(enterpriseName, normalizeEnterpriseName(user?.enterpriseName ?? ""));
  const usernameMatches = constantTimeTextEqual(username, user?.username ?? "");
  let agentValid = false;
  if (user?.agentId) {
    const [agent] = await db.select({ id: agents.id, rank: agents.rank, isOwner: agents.isOwner, isRetired: agents.isRetired })
      .from(agents).where(eq(agents.id, user.agentId)).limit(1);
    agentValid = Boolean(agent && !agent.isRetired && agent.isOwner && agent.rank === "ceo");
  }
  const accountValid = Boolean(user?.isActive && user.isOperator && user.agentId && agentValid);
  const inputFieldsValid = validateEnterpriseName(input.enterpriseName) === null && Boolean(username) && password.length > 0;
  const matched = Number(passwordMatches) & Number(enterpriseMatches) & Number(usernameMatches) & Number(accountValid) & Number(inputFieldsValid);
  if (matched !== 1 || !user) return { ok: false, error: CREDENTIALS_REFUSAL };

  await db.update(authUsers).set({ lastSignInAt: new Date(), updatedAt: new Date() }).where(eq(authUsers.id, user.id));
  return { ok: true, userId: user.id };
}

/** Public-safe account fields used by the authenticated account page. */
export async function getWorkspaceAccount(userId: number) {
  const [user] = await db.select({
    id: authUsers.id,
    username: authUsers.username,
    enterpriseName: authUsers.enterpriseName,
    mustChangePassword: authUsers.mustChangePassword,
  }).from(authUsers).where(and(eq(authUsers.id, userId), eq(authUsers.isOperator, true), eq(authUsers.isActive, true))).limit(1);
  return user ?? null;
}

export type UpdateNameResult = { ok: true; enterpriseName: string } | { ok: false; error: string };

export async function updateWorkspaceEnterpriseName(userId: number, value: unknown): Promise<UpdateNameResult> {
  const invalid = validateEnterpriseName(value);
  if (invalid) return { ok: false, error: invalid };
  const enterpriseName = (value as string).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/gu, " ").trim();
  const [user] = await db.update(authUsers).set({ enterpriseName, updatedAt: new Date() })
    .where(and(eq(authUsers.id, userId), eq(authUsers.isOperator, true), eq(authUsers.isActive, true)))
    .returning({ enterpriseName: authUsers.enterpriseName });
  if (!user) return { ok: false, error: "The workspace login could not be updated." };
  return { ok: true, enterpriseName: user.enterpriseName };
}

export type ChangePasswordResult = { ok: true } | { ok: false; error: string };

export async function changeWorkspacePassword(input: {
  userId: number;
  currentPassword: unknown;
  newPassword: unknown;
  confirmPassword: unknown;
  enterpriseName?: unknown;
}): Promise<ChangePasswordResult> {
  const currentPassword = typeof input.currentPassword === "string" && input.currentPassword.length <= 1024 ? input.currentPassword : "";
  const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";
  const confirmPassword = typeof input.confirmPassword === "string" ? input.confirmPassword : "";
  const [user] = await db.select().from(authUsers)
    .where(and(eq(authUsers.id, input.userId), eq(authUsers.isOperator, true), eq(authUsers.isActive, true))).limit(1);
  const currentMatches = verifyPassword(currentPassword, user?.passwordHash, user?.passwordSalt);
  const newMatchesConfirm = constantTimeTextEqual(newPassword, confirmPassword);
  const newPasswordValid = newPassword.length >= 12 && newPassword.length <= 1024;
  const enterpriseError = input.enterpriseName === undefined ? null : validateEnterpriseName(input.enterpriseName);
  if (!user || !currentMatches || !newMatchesConfirm || !newPasswordValid || enterpriseError) {
    return { ok: false, error: "The workspace name, current password or new password is not valid." };
  }

  const enterpriseName = input.enterpriseName === undefined
    ? undefined
    : (input.enterpriseName as string).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/gu, " ").trim();
  const digest = hashPassword(newPassword);
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.update(authUsers).set({
      passwordHash: digest.hash,
      passwordSalt: digest.salt,
      mustChangePassword: false,
      ...(enterpriseName === undefined ? {} : { enterpriseName }),
      updatedAt: now,
    }).where(eq(authUsers.id, user.id));
    await tx.update(authSessions).set({ revokedAt: now }).where(and(eq(authSessions.userId, user.id), isNull(authSessions.revokedAt)));
  });
  return { ok: true };
}
