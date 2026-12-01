/**
 * `policy.ts` — verification configuration, environment-only.
 *
 * `RASQ_BASE_URL` / `RASQ_TIMEOUT_MS` are read from the environment. There is
 * no secret here: the URL is operator-set and the connection is off by default.
 * Absent URL ⇒ links-only mode ("not configured", never "verified").
 */

export const DEFAULT_TIMEOUT_MS = 8000;
export const STALE_AFTER_HOURS = 336;

export interface VerificationPolicy {
  baseUrl: string | null;
  timeoutMs: number;
  staleAfterHours: number;
}

export function normalizeVerificationPolicy(): VerificationPolicy {
  const rawUrl = typeof process.env.RASQ_BASE_URL === "string" ? process.env.RASQ_BASE_URL.trim() : "";
  const parsedTimeout = typeof process.env.RASQ_TIMEOUT_MS === "string" ? Number.parseInt(process.env.RASQ_TIMEOUT_MS, 10) : NaN;
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS;
  return {
    baseUrl: rawUrl.length > 0 ? rawUrl : null,
    timeoutMs,
    staleAfterHours: STALE_AFTER_HOURS,
  };
}

export function isConfigured(policy: VerificationPolicy): boolean {
  return policy.baseUrl !== null && policy.baseUrl.length > 0;
}
