import { createHmac, createPublicKey, verify as verifySignature } from "node:crypto";
import { constantTimeTextEqual } from "../constant-time.ts";

/** Shared-secret comparison used by inbound notification handlers. */
export function validateSharedSecret(expected: string, provided: string | null): boolean {
  return expected.length > 0 && provided !== null && constantTimeTextEqual(provided, expected);
}

/** Meta's webhook signature: HMAC-SHA256 over the exact, unparsed request body. */
export function validateHmacSha256Signature(secret: string, signature: string | null, body: string): boolean {
  const match = typeof signature === "string" ? /^sha256=([a-f\d]{64})$/i.exec(signature) : null;
  if (secret.length < 32 || !match) return false;
  const expected = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  return constantTimeTextEqual(match[1].toLowerCase(), expected);
}

/** Discord Ed25519 interaction verification over timestamp + exact raw body. */
export function verifyDiscordInteractionSignature(
  publicKeyHex: string,
  signature: string,
  timestamp: string,
  body: string,
  now = Date.now(),
): boolean {
  if (!/^[a-f\d]{64}$/i.test(publicKeyHex) || !/^[a-f\d]{128}$/i.test(signature) || !/^\d{1,12}$/.test(timestamp)) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(now / 1000 - seconds) > 5 * 60) return false;
  try {
    const rawKey = Buffer.from(publicKeyHex, "hex");
    const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), rawKey]);
    const publicKey = createPublicKey({ key: spki, format: "der", type: "spki" });
    return verifySignature(null, Buffer.from(`${timestamp}${body}`, "utf8"), publicKey, Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}
