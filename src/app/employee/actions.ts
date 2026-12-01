"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { agents, employeeAccounts } from "@/db/schema";
import { constantTimeTextEqual } from "@/lib/constant-time";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  appendEmployeeEvent,
  getWorkspaceId,
} from "@/lib/employee/workstation";
import {
  createEmployeeSession,
  revokeCurrentEmployeeSession,
  getEmployeeSession,
  EMPLOYEE_ID_PATTERN,
} from "@/lib/employee/session";
import { isEmployeeViewEnabled, EMPLOYEE_VIEW_DISABLED_MESSAGE } from "@/lib/employee/flags";
import { ensureSeed } from "@/db/seed";
import { employeePasswordPath, employeeWorkstationPath, parseEmployeeDestination } from "@/lib/employee/destination";

export interface EmployeeActionState {
  error: string | null;
  success?: string;
}

const MAX_LOGIN_ATTEMPTS = 12;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_BUCKETS = 2048;
const loginBuckets = new Map<string, number[]>();

async function allowLoginAttempt(): Promise<boolean> {
  const requestHeaders = await headers();
  const ip = (requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() || requestHeaders.get("x-real-ip") || "unknown").slice(0, 64);
  const now = Date.now();
  const recent = (loginBuckets.get(ip) ?? []).filter((at) => now - at < LOGIN_WINDOW_MS);
  if (recent.length >= MAX_LOGIN_ATTEMPTS) {
    loginBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  loginBuckets.set(ip, recent);
  if (loginBuckets.size > MAX_LOGIN_BUCKETS) {
    for (const [key, times] of loginBuckets) {
      if (!times.some((at) => now - at < LOGIN_WINDOW_MS)) loginBuckets.delete(key);
      if (loginBuckets.size <= MAX_LOGIN_BUCKETS) break;
    }
    while (loginBuckets.size > MAX_LOGIN_BUCKETS) {
      const oldest = loginBuckets.keys().next().value;
      if (oldest === undefined) break;
      loginBuckets.delete(oldest);
    }
  }
  return true;
}

const EMPLOYEE_REFUSAL = "Those credentials do not match this workspace.";
const WORKSPACE_ID_PATTERN = /^RWS-[A-Z2-7]{8}$/;
/** Employee sign-in. One identical refusal for any mismatch, always one scrypt derivation. */
export async function employeeSignInAction(_previous: EmployeeActionState, formData: FormData): Promise<EmployeeActionState> {
  if (!isEmployeeViewEnabled()) return { error: EMPLOYEE_VIEW_DISABLED_MESSAGE };
  if (!(await allowLoginAttempt())) return { error: EMPLOYEE_REFUSAL };

  const workspaceId = typeof formData.get("workspaceId") === "string" ? String(formData.get("workspaceId")).trim().toUpperCase() : "";
  const employeeId = typeof formData.get("employeeId") === "string" ? String(formData.get("employeeId")).trim().toLowerCase() : "";
  const password = typeof formData.get("password") === "string" && String(formData.get("password")).length <= 256 ? String(formData.get("password")) : "";
  const destination = parseEmployeeDestination(formData.get("returnTo"));

  const expectedWorkspace = await getWorkspaceId();
  const workspaceMatches = WORKSPACE_ID_PATTERN.test(workspaceId) && constantTimeTextEqual(workspaceId, expectedWorkspace);

  await ensureSeed();
  const [account] = EMPLOYEE_ID_PATTERN.test(employeeId)
    ? await db.select().from(employeeAccounts).where(eq(employeeAccounts.employeeId, employeeId)).limit(1)
    : [];
  const passwordMatches = verifyPassword(password, account?.passwordHash, account?.passwordSalt);

  let botUsable = false;
  if (account) {
    const [bot] = await db.select({ id: agents.id, isRetired: agents.isRetired })
      .from(agents).where(eq(agents.id, account.agentId)).limit(1);
    botUsable = Boolean(bot && !bot.isRetired);
  }

  const accountValid = Boolean(account?.isActive && botUsable);
  if (!workspaceMatches || !passwordMatches || !accountValid || !account) {
    return { error: EMPLOYEE_REFUSAL };
  }

  try {
    await createEmployeeSession(account.id);
  } catch (err) {
    console.error("employee session could not be created", err);
    return { error: "Sign-in is temporarily unavailable. Please try again." };
  }
  await db.update(employeeAccounts).set({ lastSignInAt: new Date(), updatedAt: new Date() })
    .where(eq(employeeAccounts.id, account.id));
  await appendEmployeeEvent(account.id, "employee", "signed_in", "Employee signed in to the workstation.");

  redirect(account.mustChangePassword
    ? employeePasswordPath(account.employeeId, destination)
    : employeeWorkstationPath(account.employeeId, destination));
}

/** Password change forced on first sign-in (and reachable after a reset). */
export async function employeePasswordChangeAction(_previous: EmployeeActionState, formData: FormData): Promise<EmployeeActionState> {
  if (!isEmployeeViewEnabled()) return { error: EMPLOYEE_VIEW_DISABLED_MESSAGE };
  const session = await getEmployeeSession();
  if (!session) redirect("/employee");

  const destination = parseEmployeeDestination(formData.get("returnTo"));
  const currentPassword = typeof formData.get("currentPassword") === "string" ? String(formData.get("currentPassword")) : "";
  const newPassword = typeof formData.get("newPassword") === "string" ? String(formData.get("newPassword")) : "";
  const confirm = typeof formData.get("confirmPassword") === "string" ? String(formData.get("confirmPassword")) : "";

  if (newPassword.length < 12 || newPassword.length > 1024) {
    return { error: "Use a password of at least 12 characters." };
  }
  if (newPassword !== confirm) return { error: "The two new passwords do not match." };
  if (newPassword === currentPassword) {
    return { error: "Pick a new password that is different from your current one." };
  }

  const [account] = await db.select().from(employeeAccounts).where(eq(employeeAccounts.id, session.accountId)).limit(1);
  if (!account) redirect("/employee");
  if (!verifyPassword(currentPassword, account.passwordHash, account.passwordSalt)) {
    return { error: "Your current password is not correct." };
  }

  const { hash, salt } = hashPassword(newPassword);
  const now = new Date();
  await db.update(employeeAccounts)
    .set({ passwordHash: hash, passwordSalt: salt, mustChangePassword: false, updatedAt: now })
    .where(eq(employeeAccounts.id, account.id));
  await appendEmployeeEvent(account.id, "employee", "password_changed", "Employee set a permanent password.");

  redirect(employeeWorkstationPath(session.employeeId, destination));
}

/** Sign out: revoke only the caller's employee session. */
export async function employeeSignOutAction(formData: FormData): Promise<void> {
  const destination = parseEmployeeDestination(formData.get("returnTo"));
  await revokeCurrentEmployeeSession();
  redirect(destination === "smart-workstation" ? "/smart-workstation" : destination === "mod-workspace" ? "/mod-workspace" : "/employee");
}
