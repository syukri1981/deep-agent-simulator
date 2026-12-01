import { eq } from "drizzle-orm";
import { db } from "@/db";
import { assistantSettings } from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import { getKeySlots, normalizeUserAgent } from "@/lib/provider-request";
import type { RequestOptionsDTO } from "@/lib/types";

/** Shared key slot: one JSON row in `assistant_settings`, like the master prompt and office layout. */
const SETTING_KEY = "request_options";

export async function getRequestOptions(): Promise<RequestOptionsDTO> {
  await ensureSeed();
  let defaultUserAgent = "";
  try {
    const [row] = await db
      .select({ value: assistantSettings.value })
      .from(assistantSettings)
      .where(eq(assistantSettings.key, SETTING_KEY))
      .limit(1);
    if (row?.value) {
      const parsed = JSON.parse(row.value) as { defaultUserAgent?: unknown };
      defaultUserAgent = normalizeUserAgent(parsed.defaultUserAgent);
    }
  } catch (err) {
    console.error("request options could not be parsed", err);
  }
  return { keySlots: getKeySlots(), defaultUserAgent };
}

/** Stores the workspace-wide User-Agent fallback. Blank clears it back to the built-in default. */
export async function saveRequestOptions(input: { defaultUserAgent: string }): Promise<void> {
  await ensureSeed();
  const defaultUserAgent = normalizeUserAgent(input.defaultUserAgent);
  const value = JSON.stringify({ defaultUserAgent });
  await db
    .insert(assistantSettings)
    .values({ key: SETTING_KEY, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: assistantSettings.key, set: { value, updatedAt: new Date() } });
}
