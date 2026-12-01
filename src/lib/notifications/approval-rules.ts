export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/** Compute the fixed policy expiry from an injectable timestamp. */
export function approvalExpiresAt(now: number): Date {
  return new Date(now + APPROVAL_TTL_MS);
}

/** Invalid or exactly-at-cutoff timestamps fail closed as expired. */
export function isApprovalExpired(expiresAt: Date | number | string, now: number): boolean {
  const timestamp = expiresAt instanceof Date ? expiresAt.getTime() : typeof expiresAt === "number" ? expiresAt : Date.parse(expiresAt);
  return !Number.isFinite(timestamp) || timestamp <= now;
}
