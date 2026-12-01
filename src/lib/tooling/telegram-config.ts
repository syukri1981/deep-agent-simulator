/**
 * Telegram harness configuration (M3).
 *
 * Dependency-free: the same predicate is used by the outbound delivery module, the inbound
 * ingress and the fixture tests. It is deliberately strict — a missing or malformed value fails
 * the whole capability closed, and nothing here ever returns a secret, a token or a chat id.
 */
import { parseApproverTelegramIds } from "../notifications/tool-approver-telegram.ts";

export const TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH = 32;

export type TelegramHarnessConfigError =
  | "harness_disabled"
  | "ai_tool_calls_disabled"
  | "telegram_disabled"
  | "bot_token_missing"
  | "webhook_secret_missing"
  | "webhook_secret_weak"
  | "approver_mapping_missing"
  | "approver_mapping_invalid";

export interface TelegramHarnessConfig {
  ok: boolean;
  /** Present only when `ok` is false; safe to log because it names a setting, never a value. */
  reason?: TelegramHarnessConfigError;
  /** Numeric approver ids, already validated and deduplicated. */
  approverIds: string[];
}

/** True only for the exact `1` this repository uses for every harness/channel switch. */
function exactOne(value: string | undefined): boolean {
  return value === "1";
}

/**
 * The Telegram approval capability is on only when every gate is configured:
 *   - the harness itself and AI tool calling are enabled (a pending request cannot exist otherwise,
 *     but a decision must still be refused when either is turned off);
 *   - the Telegram channel is enabled and a bot token exists;
 *   - a webhook secret of at least 32 characters protects the ingress;
 *   - at least one numeric Telegram approver id is configured, and the whole list is valid.
 *
 * `TOOL_APPROVER_TELEGRAM_IDS` alone is never authority: it only selects which numeric Telegram
 * user may act as the already-configured workspace owner-operator.
 */
export function telegramHarnessConfig(env: Record<string, string | undefined> = process.env): TelegramHarnessConfig {
  if (!exactOne(env.TOOL_HARNESS_ENABLED)) return { ok: false, reason: "harness_disabled", approverIds: [] };
  if (!exactOne(env.AI_TOOL_CALLS_ENABLED)) return { ok: false, reason: "ai_tool_calls_disabled", approverIds: [] };
  if (!exactOne(env.TELEGRAM_ENABLED)) return { ok: false, reason: "telegram_disabled", approverIds: [] };
  if (!(env.TELEGRAM_BOT_TOKEN ?? "").trim()) return { ok: false, reason: "bot_token_missing", approverIds: [] };
  const secret = env.TELEGRAM_WEBHOOK_SECRET ?? "";
  if (!secret) return { ok: false, reason: "webhook_secret_missing", approverIds: [] };
  if (secret.length < TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH) {
    return { ok: false, reason: "webhook_secret_weak", approverIds: [] };
  }
  const rawIds = (env.TOOL_APPROVER_TELEGRAM_IDS ?? "").trim();
  if (!rawIds) return { ok: false, reason: "approver_mapping_missing", approverIds: [] };
  const approverIds = parseApproverTelegramIds(rawIds);
  if (!approverIds.length) return { ok: false, reason: "approver_mapping_invalid", approverIds: [] };
  return { ok: true, approverIds };
}

/** A bounded, credential-free explanation for a delivery result or a log line. */
export function telegramHarnessConfigMessage(reason: TelegramHarnessConfigError): string {
  switch (reason) {
    case "harness_disabled":
      return "Tool harness disabled.";
    case "ai_tool_calls_disabled":
      return "AI tool calling is disabled.";
    case "telegram_disabled":
      return "Telegram channel is disabled.";
    case "bot_token_missing":
      return "TELEGRAM_BOT_TOKEN is not configured.";
    case "webhook_secret_missing":
      return "TELEGRAM_WEBHOOK_SECRET is not configured.";
    case "webhook_secret_weak":
      return `TELEGRAM_WEBHOOK_SECRET must be at least ${TELEGRAM_WEBHOOK_SECRET_MIN_LENGTH} characters for tool approvals.`;
    case "approver_mapping_missing":
      return "No Telegram approver is configured (TOOL_APPROVER_TELEGRAM_IDS).";
    case "approver_mapping_invalid":
      return "TOOL_APPROVER_TELEGRAM_IDS must contain only numeric Telegram user ids.";
  }
}
