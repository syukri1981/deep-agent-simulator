import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { agents, authSessions, authUsers } from "@/db/schema";
import { constantTimeTextEqual } from "@/lib/constant-time";
import { ensureWorkspaceLogin } from "./bootstrap";
import { isAuthDisabled, isSessionActive, sessionCookieMaxAge } from "./session-rules";

export const STAFF_SESSION_COOKIE = "kirin-session";
export const STAFF_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface SessionPrincipal {
  userId: number;
  username: string;
  enterpriseName: string;
  mustChangePassword: boolean;
  agent: {
    id: number;
    name: string;
    title: string;
    rank: string;
    isOwner: boolean;
  };
}

function hashUserAgent(userAgent: string): string {
  return createHash("sha256").update(userAgent.slice(0, 512)).digest("hex");
}

/** Create a revocable database session and set a cookie containing only the opaque id. */
export async function createSession(userId: number): Promise<void> {
  const jar = await cookies();
  const previousId = jar.get(STAFF_SESSION_COOKIE)?.value;
  if (previousId && SESSION_ID_PATTERN.test(previousId)) {
    await db.update(authSessions).set({ revokedAt: new Date() })
      .where(and(eq(authSessions.id, previousId), isNull(authSessions.revokedAt)));
  }

  const id = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + STAFF_SESSION_TTL_MS);
  const requestHeaders = await headers();
  const userAgentHash = hashUserAgent(requestHeaders.get("user-agent") ?? "");
  await db.insert(authSessions).values({ id, userId, createdAt: now, expiresAt, userAgentHash });
  jar.set(STAFF_SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
    maxAge: sessionCookieMaxAge(expiresAt, now.getTime()),
  });
}

/** Read a session by cookie, then re-read the account and linked bot rank from SQLite. */
export async function getSession(): Promise<SessionPrincipal | null> {
  const cookieId = (await cookies()).get(STAFF_SESSION_COOKIE)?.value ?? "";
  if (!SESSION_ID_PATTERN.test(cookieId)) return null;

  const config = await ensureWorkspaceLogin();
  const [session] = await db.select().from(authSessions).where(eq(authSessions.id, cookieId)).limit(1);
  const idMatches = constantTimeTextEqual(session?.id ?? "", cookieId);
  if (!session || !idMatches || !isSessionActive(session, Date.now()) || !config.ok) return null;

  const [user] = await db.select({
    id: authUsers.id,
    agentId: authUsers.agentId,
    username: authUsers.username,
    enterpriseName: authUsers.enterpriseName,
    mustChangePassword: authUsers.mustChangePassword,
    isActive: authUsers.isActive,
    isOperator: authUsers.isOperator,
  }).from(authUsers).where(eq(authUsers.id, session.userId)).limit(1);
  if (!user || !user.isActive || !user.isOperator || !user.agentId) return null;

  // Rank, ownership, and retirement state are never trusted from the cookie or cached DTO.
  const [agent] = await db.select({
    id: agents.id,
    name: agents.name,
    title: agents.title,
    rank: agents.rank,
    isOwner: agents.isOwner,
    isRetired: agents.isRetired,
  }).from(agents).where(eq(agents.id, user.agentId)).limit(1);
  if (!agent || agent.isRetired || !agent.isOwner || agent.rank !== "ceo") return null;

  return {
    userId: user.id,
    username: user.username,
    enterpriseName: user.enterpriseName,
    mustChangePassword: user.mustChangePassword,
    agent: { id: agent.id, name: agent.name, title: agent.title, rank: agent.rank, isOwner: agent.isOwner },
  };
}

/** Server-side guard for a real authenticated principal. Demo mode never satisfies it. */
export async function requireSession(options: { allowMustChangePassword?: boolean } = {}): Promise<SessionPrincipal> {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mustChangePassword && !options.allowMustChangePassword) redirect("/login?change=required");
  return session;
}

export type StaffAccess =
  | { mode: "session"; session: SessionPrincipal }
  | { mode: "demo" };

/**
 * Staff-page/action guard that admits the explicitly configured local demo without inventing
 * an authenticated principal. Real authentication remains required whenever the flag is off
 * or the process is production.
 */
export async function requireStaffAccess(options: { allowMustChangePassword?: boolean } = {}): Promise<StaffAccess> {
  if (isAuthDisabled()) return { mode: "demo" };
  return { mode: "session", session: await requireSession(options) };
}

/** Revoke only the session named by the current httpOnly cookie, then clear that cookie. */
export async function revokeCurrentSession(): Promise<void> {
  const jar = await cookies();
  const id = jar.get(STAFF_SESSION_COOKIE)?.value ?? "";
  if (SESSION_ID_PATTERN.test(id)) {
    await db.update(authSessions).set({ revokedAt: new Date() })
      .where(and(eq(authSessions.id, id), isNull(authSessions.revokedAt)));
  }
  jar.delete(STAFF_SESSION_COOKIE);
}

/** Pure rule exported for session-focused tests without importing Next or the database. */
export { isSessionActive } from "./session-rules";
