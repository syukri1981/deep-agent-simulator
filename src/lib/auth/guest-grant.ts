import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const configuredSecret = process.env.GUEST_GRANT_SECRET;
const grantKey = configuredSecret && configuredSecret.length >= 32
  ? Buffer.from(configuredSecret, "utf8")
  : process.env.NODE_ENV === "production"
    ? null
    : randomBytes(32);

/** Production grants require a stable shared key; dev-only fallback grants are process-local. */
export function hasGuestGrantSigningKey(): boolean {
  return grantKey !== null;
}

/** The signed cookie claims only a visitor id; issuance time stays in the visitor row. */
export function createGuestGrant(visitorId: number, issuedAt: number): string {
  if (!grantKey) throw new Error("Guest grant signing is not configured.");
  const signature = createHmac("sha256", grantKey).update(`${visitorId}:${issuedAt}`).digest("hex");
  return `${visitorId}.${signature}`;
}

export function parseGuestGrant(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,12})\.([a-f\d]{64})$/i.exec(value);
  if (!match) return null;
  const visitorId = Number(match[1]);
  return Number.isSafeInteger(visitorId) && visitorId > 0 ? visitorId : null;
}

export function verifyGuestGrant(value: unknown, visitorId: number, issuedAt: number): boolean {
  if (!grantKey) return false;
  const parsedId = parseGuestGrant(value);
  const provided = typeof value === "string" ? value.split(".")[1] ?? "" : "";
  const expected = createGuestGrant(visitorId, issuedAt).split(".")[1];
  const actualBuffer = /^[a-f\d]{64}$/i.test(provided) ? Buffer.from(provided, "hex") : Buffer.alloc(32);
  const expectedBuffer = Buffer.from(expected, "hex");
  return timingSafeEqual(actualBuffer, expectedBuffer) && parsedId === visitorId;
}
