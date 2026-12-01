/**
 * Persisted operator view for the project board.
 *
 * The dashboard is operated in one of two fixed roles (see `project-policy.ts`).
 * The choice lives in a cookie so it survives reloads, and every server action reads
 * it again — the browser never decides what it is allowed to do.
 */
import { cookies } from "next/headers";
import {
  ACTING_ROLE_COOKIE,
  DEFAULT_ACTING_ROLE,
  isActingRole,
  type ActingRole,
} from "./project-policy";

const ONE_YEAR = 60 * 60 * 24 * 365;

export async function getActingRole(): Promise<ActingRole> {
  const jar = await cookies();
  const value = jar.get(ACTING_ROLE_COOKIE)?.value;
  return isActingRole(value) ? value : DEFAULT_ACTING_ROLE;
}

/** Only callable from a server action or route handler. */
export async function saveActingRole(role: ActingRole): Promise<void> {
  const jar = await cookies();
  jar.set(ACTING_ROLE_COOKIE, role, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: ONE_YEAR,
    secure: process.env.NODE_ENV === "production",
  });
}
