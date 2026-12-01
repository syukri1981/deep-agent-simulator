import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { constantTimeTextEqual } from "../constant-time.ts";
export { constantTimeTextEqual } from "../constant-time.ts";

const SALT_BYTES = 16;
const DERIVED_KEY_BYTES = 64;
const SCRYPT_OPTIONS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DUMMY_SALT = "8f4a2d6e8b1c5f9073a4d2e6b9c1f508";
const DUMMY_HASH = scryptSync("not-a-workspace-password", DUMMY_SALT, DERIVED_KEY_BYTES, SCRYPT_OPTIONS);

export interface PasswordDigest {
  hash: string;
  salt: string;
}

/** Scrypt with a fresh per-user salt. The returned values are server-only persistence material. */
export function hashPassword(password: string): PasswordDigest {
  const salt = randomBytes(SALT_BYTES).toString("hex");
  const hash = scryptSync(password, salt, DERIVED_KEY_BYTES, SCRYPT_OPTIONS).toString("hex");
  return { hash, salt };
}

/** Always performs one scrypt and compares equal-length buffers in constant time. */
export function verifyPassword(password: string, expectedHash: unknown, salt: unknown): boolean {
  const validStoredValues =
    typeof expectedHash === "string" && /^[a-f\d]{128}$/i.test(expectedHash) &&
    typeof salt === "string" && /^[a-f\d]{32}$/i.test(salt);
  const actualSalt = validStoredValues ? (salt as string) : DUMMY_SALT;
  const expected = validStoredValues ? Buffer.from(expectedHash as string, "hex") : DUMMY_HASH;
  let derived: Buffer;
  try {
    derived = scryptSync(password, actualSalt, DERIVED_KEY_BYTES, SCRYPT_OPTIONS);
  } catch {
    // A bounded dummy derivation keeps malformed password values from becoming a shortcut.
    derived = scryptSync("invalid-password", DUMMY_SALT, DERIVED_KEY_BYTES, SCRYPT_OPTIONS);
  }
  const matches = timingSafeEqual(derived, expected);
  return validStoredValues && matches;
}
