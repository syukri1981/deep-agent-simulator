export interface SessionStateForCheck {
  expiresAt: Date | number;
  revokedAt: Date | number | null;
}

/** The demo escape hatch is exact-match, explicit, and impossible in production. */
export function isAuthDisabled(
  authDisabled: string | undefined = process.env.AUTH_DISABLED,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  return authDisabled === "1" && nodeEnv !== "production";
}

export const DEMO_MODE_DESTRUCTIVE_REFUSAL =
  "This destructive action is unavailable in demo mode. Disable AUTH_DISABLED and sign in with a valid staff session.";
export const DEMO_MODE_CAPTURE_REFUSAL =
  "Body capture cannot be enabled in unauthenticated demo mode.";
export const DEMO_MODE_RETENTION_REFUSAL =
  "Retention-policy changes are unavailable in unauthenticated demo mode.";

/** Pure session liveness rule, injectable clock for deterministic tests. */
export function isSessionActive(session: SessionStateForCheck, now = Date.now()): boolean {
  const expiresAt = session.expiresAt instanceof Date ? session.expiresAt.getTime() : session.expiresAt;
  const revokedAt = session.revokedAt instanceof Date ? session.revokedAt.getTime() : session.revokedAt;
  return Number.isFinite(expiresAt) && expiresAt > now && revokedAt === null;
}

export function sessionCookieMaxAge(expiresAt: Date, now = Date.now()): number {
  return Math.max(0, Math.floor((expiresAt.getTime() - now) / 1000));
}
