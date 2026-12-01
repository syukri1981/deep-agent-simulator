import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time comparison for bounded strings, even when their original lengths differ. */
export function constantTimeTextEqual(left: unknown, right: unknown): boolean {
  const leftText = typeof left === "string" ? left : "";
  const rightText = typeof right === "string" ? right : "";
  const leftDigest = createHash("sha256").update(leftText).digest();
  const rightDigest = createHash("sha256").update(rightText).digest();
  return timingSafeEqual(leftDigest, rightDigest) && leftText.length === rightText.length;
}
