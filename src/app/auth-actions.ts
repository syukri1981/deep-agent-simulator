"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  authenticateWorkspace,
  changeWorkspacePassword,
  CREDENTIALS_REFUSAL,
  updateWorkspaceEnterpriseName,
} from "@/lib/auth/credentials";
import { createSession, requireSession, revokeCurrentSession } from "@/lib/auth/session";
import { isAuthDisabled } from "@/lib/auth/session-rules";

export interface AuthActionState {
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

/** Public login action. The refusal is identical for every credential mismatch. */
export async function signInAction(_previous: AuthActionState, formData: FormData): Promise<AuthActionState> {
  if (isAuthDisabled()) return { error: "Sign-in is unavailable while unauthenticated demo mode is active." };
  if (!(await allowLoginAttempt())) return { error: CREDENTIALS_REFUSAL };
  const attempt = await authenticateWorkspace({
    enterpriseName: formData.get("enterpriseName"),
    username: formData.get("username"),
    password: formData.get("password"),
  });
  if (!attempt.ok) return { error: attempt.error || CREDENTIALS_REFUSAL };

  try {
    await createSession(attempt.userId);
  } catch {
    return { error: "Sign-in is temporarily unavailable. Please try again." };
  }
  revalidatePath("/", "layout");
  redirect("/");
}

/** Revoke only the current opaque session and clear its httpOnly cookie. */
export async function signOutAction(): Promise<void> {
  if (isAuthDisabled()) redirect("/");
  await revokeCurrentSession();
  revalidatePath("/", "layout");
  redirect("/login");
}

/** Change the operator-editable enterprise label; the server resolves the account from its session. */
export async function updateEnterpriseNameAction(_previous: AuthActionState, formData: FormData): Promise<AuthActionState> {
  if (isAuthDisabled()) return { error: "Workspace account settings are unavailable in unauthenticated demo mode." };
  const session = await requireSession();
  const result = await updateWorkspaceEnterpriseName(session.userId, formData.get("enterpriseName"));
  if (!result.ok) return { error: result.error };
  revalidatePath("/", "layout");
  return { error: null, success: "Workspace name updated." };
}

/** Change the password, then issue a fresh session after the old sessions are revoked. */
export async function changeWorkspacePasswordAction(_previous: AuthActionState, formData: FormData): Promise<AuthActionState> {
  if (isAuthDisabled()) return { error: "Password changes are unavailable in unauthenticated demo mode." };
  const session = await requireSession({ allowMustChangePassword: true });
  const result = await changeWorkspacePassword({
    userId: session.userId,
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
    enterpriseName: formData.has("enterpriseName") ? formData.get("enterpriseName") : undefined,
  });
  if (!result.ok) return { error: result.error };

  try {
    await createSession(session.userId);
  } catch {
    return { error: "Your password was changed, but a new session could not be started. Sign in again." };
  }
  revalidatePath("/", "layout");
  redirect("/");
}
