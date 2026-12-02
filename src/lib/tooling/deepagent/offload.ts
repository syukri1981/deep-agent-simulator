import "server-only";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { deepagentOffloads } from "@/db/schema";

export const DEFAULT_OFFLOAD_THRESHOLD_BYTES = 32 * 1024; // 32 KiB
export const MAX_OFFLOAD_BYTES = 2 * 1024 * 1024; // 2 MiB

export function getOffloadThresholdBytes(): number {
  const raw = Number(process.env.DEEPAGENT_OFFLOAD_THRESHOLD_BYTES);
  return Number.isFinite(raw) && raw >= 1024 ? Math.floor(raw) : DEFAULT_OFFLOAD_THRESHOLD_BYTES;
}

export interface OffloadResult {
  offloaded: boolean;
  text: string;
  sha256?: string;
  byteLength: number;
}

export async function maybeOffloadToolOutput(input: {
  sessionId: string;
  principalId: string;
  content: string;
  contentType?: string;
}): Promise<OffloadResult> {
  const byteLength = Buffer.byteLength(input.content, "utf8");
  const threshold = getOffloadThresholdBytes();

  if (byteLength <= threshold) {
    return { offloaded: false, text: input.content, byteLength };
  }

  const bounded = byteLength > MAX_OFFLOAD_BYTES
    ? Buffer.from(input.content, "utf8").subarray(0, MAX_OFFLOAD_BYTES).toString("utf8")
    : input.content;
  const boundedBytes = Buffer.byteLength(bounded, "utf8");
  const sha256 = createHash("sha256").update(bounded, "utf8").digest("hex");

  await db
    .insert(deepagentOffloads)
    .values({
      sha256,
      sessionId: input.sessionId,
      principalId: input.principalId,
      contentType: input.contentType ?? "text/plain",
      byteLength: boundedBytes,
      content: bounded,
    })
    .onConflictDoNothing();

  const preview = bounded.slice(0, 600);
  return {
    offloaded: true,
    sha256,
    byteLength: boundedBytes,
    text: `[Offloaded large output: sha256=${sha256}, bytes=${boundedBytes}]\nPreview:\n${preview}...`,
  };
}

export async function readOffload(sha256: string, sessionId: string, principalId: string): Promise<string | null> {
  const [row] = await db
    .select({ content: deepagentOffloads.content })
    .from(deepagentOffloads)
    .where(
      and(
        eq(deepagentOffloads.sha256, sha256),
        eq(deepagentOffloads.sessionId, sessionId),
        eq(deepagentOffloads.principalId, principalId),
      ),
    )
    .limit(1);
  return row?.content ?? null;
}
