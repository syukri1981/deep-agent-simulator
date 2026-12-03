import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { db } from "@/db";
import { visitors } from "@/db/schema";
import {
  ACCESS_CODE_LENGTH,
  GUEST_GATE_FAILURE_MESSAGE,
  accessCodeFromRandomBytes,
  normalizeAccessCode,
  normalizeAccessWindowHours,
  normalizeGuestName,
  guestAdmissionFailure,
  validateGuestGatewayInput,
  isGuestGender,
} from "@/lib/guest-gate";
import { constantTimeTextEqual } from "./password";
import { createGuestGrant, hasGuestGrantSigningKey, parseGuestGrant, verifyGuestGrant } from "./guest-grant";

export const GUEST_GRANT_COOKIE = "kirin-guest";
export const GUEST_GRANT_TTL_MS = 4 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_WINDOW = 10;
const MAX_RATE_BUCKETS = 2048;
const rateBuckets = new Map<string, number[]>();

export type GuestAdmissionResult = { ok: true } | { ok: false; error: typeof GUEST_GATE_FAILURE_MESSAGE };

function generateAccessCode(): string {
  for (;;) {
    const code = accessCodeFromRandomBytes(randomBytes(32));
    if (code && code.length === ACCESS_CODE_LENGTH) return code;
  }
}

export function getAccessExpiry(hoursValue?: unknown, now = Date.now()): Date | null {
  const hours = normalizeAccessWindowHours(hoursValue);
  return hours === null ? null : new Date(now + hours * 60 * 60 * 1000);
}

export function createVisitorAccessCredential(hoursValue?: unknown): { accessCode: string; accessExpiresAt: Date } | null {
  const accessExpiresAt = getAccessExpiry(hoursValue);
  return accessExpiresAt ? { accessCode: generateAccessCode(), accessExpiresAt } : null;
}

/** Create a server-only visitor code and expiry; the code is never part of a general visitor DTO. */
export async function issueVisitorAccessCode(visitorId: number, hoursValue?: unknown): Promise<{ ok: true; accessExpiresAt: Date } | { ok: false }> {
  if (normalizeAccessWindowHours(hoursValue) === null) return { ok: false };

  for (let attempt = 0; attempt < 5; attempt++) {
    const credential = createVisitorAccessCredential(hoursValue);
    if (!credential) return { ok: false };
    const { accessCode, accessExpiresAt } = credential;
    try {
      const [row] = await db.update(visitors).set({ accessCode, accessExpiresAt, lastTourAt: null })
        .where(and(eq(visitors.id, visitorId), isNull(visitors.checkedOutAt)))
        .returning({ id: visitors.id, accessExpiresAt: visitors.accessExpiresAt });
      if (!row || !row.accessExpiresAt) return { ok: false };
      return { ok: true, accessExpiresAt: row.accessExpiresAt };
    } catch {
      // A code collision is extraordinarily unlikely; try another random code without logging it.
    }
  }
  return { ok: false };
}

/** A request-scoped bounded IP limiter; no client-controlled field gets its own error. */
async function allowGatewayAttempt(): Promise<boolean> {
  const requestHeaders = await headers();
  const forwarded = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim();
  const direct = requestHeaders.get("x-real-ip")?.trim();
  const ip = (forwarded || direct || "unknown").slice(0, 64);
  const now = Date.now();
  const recent = (rateBuckets.get(ip) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS_PER_WINDOW) {
    rateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [key, times] of rateBuckets) {
      if (!times.some((at) => now - at < RATE_WINDOW_MS)) rateBuckets.delete(key);
      if (rateBuckets.size <= MAX_RATE_BUCKETS) break;
    }
    // A flood of distinct, still-active IP keys must not grow the in-memory table without bound.
    while (rateBuckets.size > MAX_RATE_BUCKETS) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest === undefined) break;
      rateBuckets.delete(oldest);
    }
  }
  return true;
}

export async function verifyGuestAdmission(input: unknown): Promise<GuestAdmissionResult> {
  if (!(await allowGatewayAttempt()) || !hasGuestGrantSigningKey()) {
    return { ok: false, error: GUEST_GATE_FAILURE_MESSAGE };
  }
  const checked = validateGuestGatewayInput(input);
  if (!checked.ok) return { ok: false, error: GUEST_GATE_FAILURE_MESSAGE };

  const requestedCode = normalizeAccessCode(checked.value.accessCode) ?? "";
  const [visitor] = await db.select().from(visitors).where(eq(visitors.accessCode, requestedCode)).limit(1);
  const codeMatches = constantTimeTextEqual(visitor?.accessCode ?? "", requestedCode);
  const savedName = normalizeGuestName(visitor?.fullName) ?? "";
  const nameMatches = constantTimeTextEqual(savedName, checked.value.name);
  const genderMatches = Boolean(visitor && isGuestGender(visitor.gender) && constantTimeTextEqual(visitor.gender, checked.value.gender));
  const now = Date.now();
  const active = Boolean(
    visitor && !visitor.checkedOutAt && visitor.accessCode && visitor.accessExpiresAt &&
    visitor.accessExpiresAt.getTime() > now,
  );
  const failure = guestAdmissionFailure({
    codeMatches: Boolean(visitor && codeMatches),
    nameMatches: Boolean(visitor && nameMatches),
    genderMatches,
    visitActive: active && Boolean(visitor?.accessExpiresAt),
  });
  if (failure || !visitor || !visitor.accessExpiresAt) return { ok: false, error: GUEST_GATE_FAILURE_MESSAGE };

  const issuedAt = new Date(now);
  const [updated] = await db.update(visitors).set({ lastTourAt: issuedAt })
    .where(and(
      eq(visitors.id, visitor.id),
      eq(visitors.accessCode, requestedCode),
      isNull(visitors.checkedOutAt),
      gt(visitors.accessExpiresAt, issuedAt),
    )).returning({ id: visitors.id });
  if (!updated) return { ok: false, error: GUEST_GATE_FAILURE_MESSAGE };

  const expiresAt = new Date(Math.min(visitor.accessExpiresAt.getTime(), now + GUEST_GRANT_TTL_MS));
  const jar = await cookies();
  jar.set(GUEST_GRANT_COOKIE, createGuestGrant(visitor.id, issuedAt.getTime()), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
    maxAge: Math.max(0, Math.floor((expiresAt.getTime() - now) / 1000)),
  });
  return { ok: true };
}

/** Server-loaded visitor row behind a signed guest grant. Never return the code to the tour UI. */
export async function getGuestVisitor() {
  const token = (await cookies()).get(GUEST_GRANT_COOKIE)?.value ?? "";
  const visitorId = parseGuestGrant(token);
  if (!visitorId) return null;
  const [visitor] = await db.select().from(visitors).where(eq(visitors.id, visitorId)).limit(1);
  if (!visitor || visitor.checkedOutAt || !visitor.accessCode || !visitor.accessExpiresAt || !visitor.lastTourAt) return null;
  const now = Date.now();
  const issuedAt = visitor.lastTourAt.getTime();
  if (visitor.accessExpiresAt.getTime() <= now || issuedAt > now || now - issuedAt >= GUEST_GRANT_TTL_MS) return null;
  if (!verifyGuestGrant(token, visitor.id, issuedAt)) return null;
  return visitor;
}

/** Constant-time comparison helper is re-exported for pure gateway tests. */
export function compareGuestCodes(saved: unknown, supplied: unknown): boolean {
  const normalizedSaved = normalizeAccessCode(saved) ?? "";
  const normalizedSupplied = normalizeAccessCode(supplied) ?? "";
  return constantTimeTextEqual(normalizedSaved, normalizedSupplied);
}
