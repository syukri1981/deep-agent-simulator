import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { agents, employeeAccounts, employeeSessions } from "@/db/schema";
import { constantTimeTextEqual } from "@/lib/constant-time";
import { ensureSeed } from "@/db/seed";
import { isEmployeeViewEnabled } from "./flags";

export const EMPLOYEE_SESSION_COOKIE = "radof-employee-session";
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** uuid v4, lowercase — the only accepted shape for an employee id everywhere. */
export const EMPLOYEE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const EMPLOYEE_CHAT_SESSION_PATTERN =
  /^emp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Session TTL in milliseconds: `EMPLOYEE_SESSION_TTL_DAYS` (integer 1–30, default 7). */
export function employeeSessionTtlMs(): number {
  const raw = process.env.EMPLOYEE_SESSION_TTL_DAYS?.trim();
  const days = raw && /^\d{1,2}$/.test(raw) ? Number(raw) : 7;
  const bounded = days >= 1 && days <= 30 ? days : 7;
  return bounded * 24 * 60 * 60 * 1000;
}

export interface EmployeePrincipal {
  accountId: number;
  employeeId: string;
  fullName: string;
  gender: string;
  department: string;
  title: string;
  mustChangePassword: boolean;
  bot: { id: number; name: string; title: string; room: string; deskIndex: number };
}

function hashUserAgent(userAgent: string): string {
  return createHash("sha256").update(userAgent.slice(0, 512)).digest("hex");
}

export const isLowercaseEmployeeId = (value: unknown): value is string =>
  typeof value === "string" && EMPLOYEE_ID_PATTERN.test(value);

/** Create a revocable database session and set the employee cookie (opaque id only). */
export async function createEmployeeSession(accountId: number): Promise<void> {
  await ensureSeed();
  const jar = await cookies();
  const previousId = jar.get(EMPLOYEE_SESSION_COOKIE)?.value;
  if (previousId && SESSION_ID_PATTERN.test(previousId)) {
    await db.update(employeeSessions).set({ revokedAt: new Date() })
      .where(and(eq(employeeSessions.id, previousId), isNull(employeeSessions.revokedAt)));
  }

  const id = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + employeeSessionTtlMs());
  const requestHeaders = await headers();
  const userAgentHash = hashUserAgent(requestHeaders.get("user-agent") ?? "");
  await db.insert(employeeSessions).values({ id, employeeAccountId: accountId, createdAt: now, expiresAt, userAgentHash });
  jar.set(EMPLOYEE_SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

/**
 * Read the employee session by cookie, then re-read the account and its linked bot from SQLite.
 * A missing, expired, revoked or deactivated entry yields null — the cookie is never trusted.
 */
export async function getEmployeeSession(): Promise<EmployeePrincipal | null> {
  if (!isEmployeeViewEnabled()) return null;
  const cookieId = (await cookies()).get(EMPLOYEE_SESSION_COOKIE)?.value ?? "";
  if (!SESSION_ID_PATTERN.test(cookieId)) return null;

  await ensureSeed();
  const [session] = await db.select().from(employeeSessions).where(eq(employeeSessions.id, cookieId)).limit(1);
  const idMatches = constantTimeTextEqual(session?.id ?? "", cookieId);
  if (!session || !idMatches) return null;
  if (session.revokedAt) return null;
  if (session.expiresAt.getTime() <= Date.now()) return null;

  const [account] = await db.select().from(employeeAccounts).where(eq(employeeAccounts.id, session.employeeAccountId)).limit(1);
  if (!account || !account.isActive) return null;

  const [agent] = await db.select({
    id: agents.id,
    name: agents.name,
    title: agents.title,
    room: agents.room,
    deskIndex: agents.deskIndex,
    isRetired: agents.isRetired,
  }).from(agents).where(eq(agents.id, account.agentId)).limit(1);
  if (!agent || agent.isRetired) return null;

  return {
    accountId: account.id,
    employeeId: account.employeeId,
    fullName: account.fullName,
    gender: account.gender,
    department: account.department,
    title: account.title,
    mustChangePassword: account.mustChangePassword,
    bot: { id: agent.id, name: agent.name, title: agent.title, room: agent.room, deskIndex: agent.deskIndex },
  };
}

/** Guard for employee pages. Disabled flag or missing session both redirect to the gate. */
export async function requireEmployeeAccess(): Promise<EmployeePrincipal> {
  if (!isEmployeeViewEnabled()) redirect("/employee");
  const session = await getEmployeeSession();
  if (!session) redirect("/employee");
  return session;
}

/** Revoke the caller's employee session and clear the cookie. */
export async function revokeCurrentEmployeeSession(): Promise<void> {
  const jar = await cookies();
  const cookieId = jar.get(EMPLOYEE_SESSION_COOKIE)?.value ?? "";
  if (cookieId && SESSION_ID_PATTERN.test(cookieId)) {
    await db.update(employeeSessions).set({ revokedAt: new Date() })
      .where(and(eq(employeeSessions.id, cookieId), isNull(employeeSessions.revokedAt)));
  }
  jar.delete(EMPLOYEE_SESSION_COOKIE);
}

/** Revoke every live session for an account (deactivation, password reset). */
export async function revokeAllEmployeeSessions(accountId: number): Promise<void> {
  await db.update(employeeSessions).set({ revokedAt: new Date() })
    .where(and(eq(employeeSessions.employeeAccountId, accountId), isNull(employeeSessions.revokedAt)));
}
