/**
 * Telegram webhook endpoint.
 *
 * Two independent surfaces share this URL:
 *
 *   1. The legacy bounded remote-approval/execution path (`approve:<signed token>` and
 *      `reject:<signed token>`). It is deliberately unchanged: the same `approval_requests` rows,
 *      the same `approveRequest`/`rejectRequest` calls, the same acknowledgement.
 *   2. The controlled-tool harness (M3). Its buttons carry a compact opaque reference, never a
 *      bearer or an argument. Grammy parses the update and answers the callback; the decision
 *      itself goes through `decideTelegramHarnessCallback`, which maps the numeric `from.id` to
 *      the configured approver, dedupes `update_id` durably and submits through the same
 *      orchestrator compare-and-set as email and the in-app console.
 *
 * The route authenticates the webhook secret before reading the body, bounds the body, and never
 * returns a bot token, a webhook secret, a callback reference or a raw error body.
 */

import { NextResponse } from "next/server";
import { Bot, webhookCallback } from "grammy";
import { validateWebhookSecret, parseCallbackData } from "@/lib/notifications/channels/telegram";
import { approveRequest, rejectRequest } from "@/lib/notifications/approval";
import { parseTelegramHarnessCallbackData } from "@/lib/notifications/tool-approver-telegram";
import { decideTelegramHarnessCallback } from "@/lib/tooling/telegram-ingress";
import { telegramHarnessConfig } from "@/lib/tooling/telegram-config";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;
const TELEGRAM_CALLBACK_TIMEOUT_MS = 55_000;

/** A complete fixed identity avoids a getMe round trip on the first webhook; none is a secret. */
const TELEGRAM_BOT_INFO = {
  id: 0,
  is_bot: true,
  first_name: "RASQ-Ai",
  username: "RASQAiBot",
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

export async function POST(req: Request): Promise<Response> {
  const secret = req.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!validateWebhookSecret(secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const declaredLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "payload too large" }, { status: 413 });
  }

  let body: any;
  let text: string;
  try {
    text = await req.text();
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
      return NextResponse.json({ ok: false, error: "payload too large" }, { status: 413 });
    }
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ ok: false, error: "invalid update" }, { status: 400 });
  }

  const query = body.callback_query;
  const callbackData = typeof query?.data === "string" ? query.data : "";
  if (parseTelegramHarnessCallbackData(callbackData)) {
    return handleHarnessUpdate(req, text, secret ?? "");
  }

  // Legacy remote-execution path, unchanged.
  if (!query || !query.data) {
    return NextResponse.json({ ok: true });
  }

  const parsed = parseCallbackData(query.data);
  if (!parsed) {
    return NextResponse.json({ ok: true });
  }

  // The callback_query.from.id is the Telegram user who pressed the button.
  // We resolve the approval; the actor name is snapshotted from the bot roster
  // if the Telegram user is mapped, otherwise "external:telegram:<id>".
  const telegramUserId = query.from?.id?.toString() ?? "";
  const actorName = `external:telegram:${telegramUserId}`;

  try {
    if (parsed.kind === "approve") {
      const resolved = await approveRequest(parsed.token, null, actorName);
      if (!resolved || resolved.status !== "approved") {
        return NextResponse.json({ ok: false, error: "invalid or expired token" }, { status: 400 });
      }
      await notifyTelegramUser(query.from.id, `✅ Approved: ${resolved.description}`);
    } else {
      const resolved = await rejectRequest(parsed.token, null, actorName);
      if (!resolved || resolved.status !== "rejected") {
        return NextResponse.json({ ok: false, error: "invalid or expired token" }, { status: 400 });
      }
      await notifyTelegramUser(query.from.id, `❌ Rejected: ${resolved.description}`);
    }

    // Acknowledge the callback to remove the loading state on the button.
    await fetch(
      `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callback_query_id: query.id,
          text: parsed.kind === "approve" ? "Approved" : "Rejected",
          show_alert: true,
        }),
      },
    );

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: "internal error" }, { status: 500 });
  }
}

/**
 * The harness path uses Grammy for update parsing and the callback acknowledgement. The body has
 * already been read and bounded; a fresh Request carries it into the webhook adapter so the
 * adapter can parse it without a second network read.
 */
async function handleHarnessUpdate(req: Request, text: string, secret: string): Promise<Response> {
  const config = telegramHarnessConfig();
  if (!config.ok) {
    // A disabled capability must not produce even an acknowledgement.
    console.warn(`[telegram-harness] webhook ignored: ${config.reason ?? "not_configured"}`);
    return NextResponse.json({ ok: true });
  }
  const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
  if (!token) {
    // The ingress would refuse anyway; without a bot token there is no callback to acknowledge.
    return NextResponse.json({ ok: true });
  }

  const bot = new Bot(token, { botInfo: TELEGRAM_BOT_INFO });
  bot.on("callback_query", async (ctx) => {
    const parsed = parseTelegramHarnessCallbackData(ctx.callbackQuery.data);
    if (!parsed) return;
    const result = await decideTelegramHarnessCallback({
      updateId: ctx.update.update_id,
      callbackQueryId: ctx.callbackQuery.id,
      fromId: ctx.callbackQuery.from.id,
      chatId: ctx.callbackQuery.message?.chat.id,
      callbackData: ctx.callbackQuery.data ?? "",
    });
    if (result.kind === "duplicate") return;
    // An acknowledgement is a notification: it must never change or fail the decision.
    try {
      await withTimeout(
        ctx.api.answerCallbackQuery(
          ctx.callbackQuery.id,
          { text: result.ack.slice(0, 200), show_alert: true },
        ),
        5_000,
      );
    } catch {
      // Ignore: the decision is already durable.
    }
  });

  const handler = webhookCallback(bot, "std/http", {
    secretToken: secret,
    timeoutMilliseconds: TELEGRAM_CALLBACK_TIMEOUT_MS,
    onTimeout: "return",
  });
  const request = new Request(req.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": secret,
    },
    body: text,
  });
  try {
    return await handler(request);
  } catch (error) {
    // Only the error class is logged: a provider error body could echo the bot token.
    console.error("[telegram] harness webhook failed", error instanceof Error ? error.name : "Error");
    return NextResponse.json({ ok: false, error: "internal error" }, { status: 500 });
  }
}

async function notifyTelegramUser(chatId: number | undefined, text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "Markdown" }),
    });
  } catch {
    // Notification failure must not affect the webhook response.
  }
}

/** Bound a provider call without threading grammy's AbortSignal type through the route. */
async function withTimeout<T>(action: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Telegram acknowledgement timed out")), ms);
  });
  try {
    return await Promise.race([action, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
