/**
 * Telegram channel adapter.
 *
 * Outbound: `sendMessage` via the Bot API, with inline keyboard buttons for
 * approval requests and remote execution commands.
 *
 * Inbound: `callback_query` webhook for button presses, and message webhook
 * for `/command` style execution triggers.
 *
 * Configuration is read exclusively from environment variables:
 *   TELEGRAM_BOT_TOKEN — required
 *   TELEGRAM_ENABLED — "1" to enable
 *   TELEGRAM_WEBHOOK_SECRET — HMAC secret for validating webhook requests
 */

import { validateSharedSecret } from "../webhook-security";
import { isChannelEnabled, type ChannelConfig, type ChannelMessage, type ChannelSendResult } from "./base";
import type { RemoteChannel } from "../../types";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const ENABLED = isChannelEnabled("TELEGRAM_ENABLED");
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";

export const channel: RemoteChannel = "telegram";

export const config: ChannelConfig = {
  enabled: ENABLED && BOT_TOKEN.length > 0,
};

function apiUrl(method: string): string {
  return `https://api.telegram.org/bot${BOT_TOKEN}/${method}`;
}

/** Build an inline keyboard from a channel message's actions. */
function keyboard(message: ChannelMessage): unknown {
  if (!message.actions) return undefined;
  return {
    inline_keyboard: [
      [
        {
          text: "✅ Approve",
          callback_data: `approve:${message.actions.approve}`,
        },
        {
          text: "❌ Reject",
          callback_data: `reject:${message.actions.reject}`,
        },
      ],
    ],
  };
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Send a message to a Telegram chat. Returns the provider result.
 */
export async function send(
  recipient: string,
  message: ChannelMessage,
): Promise<ChannelSendResult> {
  const chatId = recipient;
  if (!config.enabled) {
    return { ok: false, error: "Telegram channel is disabled" };
  }

  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: `${message.title}\n\n${message.body}`,
    parse_mode: "Markdown",
  };
  if (message.href) {
    payload.text += `\n\n[Open in RADOF-Ai](${message.href})`;
  }
  const kb = keyboard(message);
  if (kb) payload.reply_markup = kb;

  try {
    const res = await post("sendMessage", payload);
    const data = (await res.json()) as { ok?: boolean; result?: { message_id?: number }; description?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.description ?? `Telegram API returned ${res.status}` };
    }
    return { ok: true, providerMessageId: data.result?.message_id?.toString() };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Telegram send failed",
    };
  }
}

/**
 * Validates an inbound Telegram webhook request by checking the
 * `X-Telegram-Bot-Api-Secret-Token` header against the configured secret.
 */
export function validateWebhookSecret(headerSecret: string | null): boolean {
  return validateSharedSecret(WEBHOOK_SECRET, headerSecret);
}

/**
 * Parses a callback_data string from a Telegram button press.
 * Returns `{ kind: "approve" | "reject", token }` or null.
 */
export function parseCallbackData(data: string): { kind: "approve" | "reject"; token: string } | null {
  const match = /^(approve|reject):(.+)$/.exec(data);
  if (!match) return null;
  return { kind: match[1] as "approve" | "reject", token: match[2] };
}

/* ------------------------------------------------------------------------------------------------
 * Harness approval delivery (M3)
 *
 * The harness does not use the legacy `approve:<signed token>` buttons. It sends its own opaque
 * callback reference and plain text; the decision is made by the shared tool service, never by
 * this adapter. The bot token is read at call time and is never logged or returned.
 * ---------------------------------------------------------------------------------------------- */

export interface ToolApprovalTelegramInput {
  /** Numeric Telegram chat id (a private chat with the configured approver). */
  chatId: string;
  /** Plain text. No parse_mode is used, so a principal name cannot inject formatting. */
  text: string;
  approveCallbackData: string;
  rejectCallbackData: string;
}

export interface ToolApprovalTelegramResult {
  ok: boolean;
  error?: string;
  providerMessageId?: string;
}

/** Remove the bot token and any long opaque value from a provider error before it is stored. */
export function redactTelegramError(message: string): string {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
  let safe = typeof message === "string" ? message : "Telegram send failed";
  if (token.length >= 4) safe = safe.split(token).join("[redacted]");
  safe = safe.replace(/bot\d+:[A-Za-z0-9_-]+/g, "[redacted]");
  safe = safe.replace(/\b[A-Za-z0-9_-]{28,}\b/g, "[redacted]");
  return safe.slice(0, 300);
}

/** A complete, fixed bot identity avoids a getMe round trip; none of these values is a secret. */
const TELEGRAM_BOT_INFO = {
  id: 0,
  is_bot: true,
  first_name: "RADOF-Ai",
  username: "radof_ai_bot",
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_guest_queries: false,
  supports_inline_queries: false,
  needs_inline_query_location: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
} as const;

/** Bound a provider call without threading grammy's AbortSignal type through the adapter. */
async function withTimeout<T>(action: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([action, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Send one harness approval notice with Approve/Reject inline buttons. A failure returns a
 * bounded, credential-free reason and never throws; it also never changes the request's state.
 */
export async function sendToolApprovalTelegram(input: ToolApprovalTelegramInput): Promise<ToolApprovalTelegramResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
  if (!isChannelEnabled("TELEGRAM_ENABLED") || !token) {
    return { ok: false, error: "Telegram channel is disabled" };
  }
  if (!/^[1-9]\d{0,19}$/.test(input.chatId)) {
    return { ok: false, error: "Telegram recipient is invalid" };
  }
  if (
    Buffer.byteLength(input.approveCallbackData, "utf8") > 64 ||
    Buffer.byteLength(input.rejectCallbackData, "utf8") > 64
  ) {
    return { ok: false, error: "Telegram callback data is too long" };
  }
  try {
    const { Bot } = await import("grammy");
    const bot = new Bot(token, { botInfo: TELEGRAM_BOT_INFO });
    const message = await withTimeout(
      bot.api.sendMessage(
        input.chatId,
        input.text,
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "✅ Approve", callback_data: input.approveCallbackData },
                { text: "❌ Reject", callback_data: input.rejectCallbackData },
              ],
            ],
          },
        },
      ),
      10_000,
      "Telegram send timed out",
    );
    return { ok: true, providerMessageId: String(message.message_id) };
  } catch (error) {
    return { ok: false, error: redactTelegramError(error instanceof Error ? error.message : "Telegram send failed") };
  }
}
