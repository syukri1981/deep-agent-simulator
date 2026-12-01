import type { Provider } from "./types";

/**
 * Server-side API key slot names. Only numeric slot selectors and configured/not-configured
 * booleans are sent to the browser; this module must not be imported by client components.
 */

/** Every API key slot a model may reference, per provider. Slot 1 is the long-standing variable. */
export const KEY_SLOTS: Record<Provider, string[]> = {
  openai: ["OPENAI_API_KEY", "OPENAI_API_KEY_2", "OPENAI_API_KEY_3", "OPENAI_API_KEY_4"],
  anthropic: ["ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY_2", "ANTHROPIC_API_KEY_3", "ANTHROPIC_API_KEY_4"],
  google: ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4"],
  opencode: ["OPENCODE_API_KEY", "OPENCODE_API_KEY_2", "OPENCODE_API_KEY_3", "OPENCODE_API_KEY_4"],
  opencode_payg: ["OPENCODE_PAYG_API_KEY", "OPENCODE_PAYG_API_KEY_2", "OPENCODE_PAYG_API_KEY_3", "OPENCODE_PAYG_API_KEY_4"],
};

/** The historical slots that also satisfy the "is this provider connected at all?" question. */
export const PRIMARY_SLOTS: Record<Provider, string[]> = {
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  google: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
  opencode: ["OPENCODE_API_KEY"],
  opencode_payg: ["OPENCODE_PAYG_API_KEY", "OPENCODE_API_KEY"],
};

export const DEFAULT_USER_AGENT = "radof-ai/1.0";

/** True when a persisted model slot belongs to its provider. Names stay in server modules. */
export function isValidKeySlot(provider: Provider, slot: string | null | undefined): boolean {
  if (!slot) return true;
  return KEY_SLOTS[provider].includes(slot);
}

/** Convert a persisted slot name to its safe numeric DTO selector. */
export function keySlotIndexFor(provider: Provider, slot: string | null | undefined): number | null {
  if (!slot) return null;
  const index = KEY_SLOTS[provider].indexOf(slot);
  return index >= 0 ? index : null;
}

/** Resolve a client numeric selector to a server-only environment slot name. */
export function keySlotNameAt(provider: Provider, index: unknown): string | null {
  return typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && index < KEY_SLOTS[provider].length
    ? KEY_SLOTS[provider][index]
    : null;
}

export function isValidKeySlotIndex(provider: Provider, index: unknown): boolean {
  return index === null || index === undefined || keySlotNameAt(provider, index) !== null;
}
