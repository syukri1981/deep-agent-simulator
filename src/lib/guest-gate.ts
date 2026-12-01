/** Pure guest-gateway rules. No database, Next.js, or application runtime imports. */
export const ACCESS_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ACCESS_CODE_LENGTH = 6;
export const GUEST_NAME_MIN = 2;
export const GUEST_NAME_MAX = 80;
export const DEFAULT_ACCESS_WINDOW_HOURS = 24;
export const MIN_ACCESS_WINDOW_HOURS = 1;
export const MAX_ACCESS_WINDOW_HOURS = 168;
export const GUEST_GATE_FAILURE_MESSAGE = "That access code is not valid, or the visit has ended.";

export const GUEST_GENDERS = ["feminine", "masculine", "neutral"] as const;
export type GuestGender = (typeof GUEST_GENDERS)[number];

export interface GuestGatewayInput {
  name: string;
  gender: GuestGender;
  accessCode: string;
}

export type GuestGatewayValidation =
  | { ok: true; value: GuestGatewayInput }
  | { ok: false; error: typeof GUEST_GATE_FAILURE_MESSAGE };

/** Returns a bounded, printable name, or null if the input cannot be used as a guest name. */
export function normalizeGuestName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/gu, " ").trim();
  if (name.length < GUEST_NAME_MIN || name.length > GUEST_NAME_MAX) return null;
  return name;
}

/** Case-insensitive code normalization; ambiguous or malformed symbols are refused. */
export function normalizeAccessCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  if (normalized.length !== ACCESS_CODE_LENGTH) return null;
  for (const char of normalized) if (!ACCESS_CODE_ALPHABET.includes(char)) return null;
  return normalized;
}

/** Maps unbiased random bytes to six characters. Returns null when more entropy is needed. */
export function accessCodeFromRandomBytes(bytes: Uint8Array): string | null {
  const limit = Math.floor(256 / ACCESS_CODE_ALPHABET.length) * ACCESS_CODE_ALPHABET.length;
  let code = "";
  for (const byte of bytes) {
    if (byte >= limit) continue;
    code += ACCESS_CODE_ALPHABET[byte % ACCESS_CODE_ALPHABET.length];
    if (code.length === ACCESS_CODE_LENGTH) return code;
  }
  return null;
}

export function isGuestGender(value: unknown): value is GuestGender {
  return typeof value === "string" && (GUEST_GENDERS as readonly string[]).includes(value);
}

export function normalizeAccessWindowHours(value: unknown, fallback = DEFAULT_ACCESS_WINDOW_HOURS): number | null {
  if (value === undefined || value === null || value === "") return fallback;
  const hours = typeof value === "number" ? value : typeof value === "string" && /^\d{1,3}$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(hours) && hours >= MIN_ACCESS_WINDOW_HOURS && hours <= MAX_ACCESS_WINDOW_HOURS
    ? hours
    : null;
}

/** All bad gateway fields deliberately collapse to one readable failure. */
export function validateGuestGatewayInput(input: unknown): GuestGatewayValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: GUEST_GATE_FAILURE_MESSAGE };
  }
  const record = input as Record<string, unknown>;
  const name = normalizeGuestName(record.name);
  const gender = isGuestGender(record.gender) ? record.gender : null;
  const accessCode = normalizeAccessCode(record.accessCode);
  if (!name || !gender || !accessCode) {
    return { ok: false, error: GUEST_GATE_FAILURE_MESSAGE };
  }
  return { ok: true, value: { name, gender, accessCode } };
}

/** Collapse all secret, identity and visit-state checks into one public refusal. */
export function guestAdmissionFailure(checks: {
  codeMatches: boolean;
  nameMatches: boolean;
  genderMatches: boolean;
  visitActive: boolean;
}): typeof GUEST_GATE_FAILURE_MESSAGE | null {
  return checks.codeMatches && checks.nameMatches && checks.genderMatches && checks.visitActive
    ? null
    : GUEST_GATE_FAILURE_MESSAGE;
}

/** A neutral guest has no honorific. */
export function salutationFor(gender: unknown): "Mr." | "Mrs." | null {
  if (gender === "masculine") return "Mr.";
  if (gender === "feminine") return "Mrs.";
  return null;
}

/** Format only a validated, server-loaded name; neutral names remain unprefixed. */
export function formatGuestAddress(name: unknown, gender: unknown): string {
  const safeName = normalizeGuestName(name);
  if (!safeName) return "Guest";
  const salutation = salutationFor(gender);
  return salutation ? `${salutation} ${safeName}` : safeName;
}

/** Deterministic local greeting text, based on server-saved visitor data and server time. */
export function guestGreeting(name: unknown, gender: unknown, hour: number): string {
  const timeGreeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return `${timeGreeting}, ${formatGuestAddress(name, gender)}. Welcome to the RADOF-Ai office. I will guide you through the workspace.`;
}
