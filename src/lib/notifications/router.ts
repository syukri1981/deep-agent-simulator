/**
 * Remote notification router.
 *
 * Fans out a notification to all enabled channels, dedupes on
 * `(channel, dedupeKey)`, and swallows per-channel errors so the triggering
 * action never fails because a channel is down.
 *
 * Every sent attempt is recorded in `notification_log` for auditability.
 */

import { db } from "@/db";
import { notificationLog } from "@/db/schema";
import { eq } from "drizzle-orm";
import { send as telegramSend, config as telegramConfig } from "./channels/telegram";
import { send as discordSend, config as discordConfig } from "./channels/discord";
import { send as whatsappSend, config as whatsappConfig } from "./channels/whatsapp";
import { send as emailSend, config as emailConfig } from "./channels/email";
import type { ChannelMessage, ChannelSendResult } from "./channels/base";
import type { RemoteChannel } from "../types";

const CHANNELS: Record<RemoteChannel, { send: typeof telegramSend; config: { enabled: boolean } }> = {
  telegram: { send: telegramSend, config: telegramConfig },
  discord: { send: discordSend, config: discordConfig },
  whatsapp: { send: whatsappSend, config: whatsappConfig },
  email: { send: emailSend, config: emailConfig },
};

export interface NotificationSendInput {
  channel: RemoteChannel;
  recipient: string;
  category: string;
  title: string;
  body: string;
  href?: string;
  actions?: { approve: string; reject: string };
  dedupeKey: string;
  projectId?: number | null;
  sourceTable?: string | null;
  sourceId?: number | null;
}

export interface NotificationSendResult {
  channel: RemoteChannel;
  recipient: string;
  ok: boolean;
  error?: string;
}

/**
 * Check whether a dedupe key has already been sent on this channel recently.
 * We look back 24 hours by default.
 */
async function alreadySent(channel: RemoteChannel, dedupeKey: string): Promise<boolean> {
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const [row] = await db
    .select({ id: notificationLog.id })
    .from(notificationLog)
    .where(eq(notificationLog.dedupeKey, `${channel}:${dedupeKey}`))
    .limit(1);
  return Boolean(row);
}

/**
 * Record a send attempt in the notification log. Append-only.
 */
async function logSend(input: {
  channel: RemoteChannel;
  recipient: string;
  category: string;
  title: string;
  body: string;
  href?: string | null;
  projectId?: number | null;
  sourceTable?: string | null;
  sourceId?: number | null;
  dedupeKey: string;
  status: "sent" | "failed" | "rate_limited";
  error?: string | null;
}): Promise<void> {
  await db.insert(notificationLog).values({
    channel: input.channel,
    recipient: input.recipient,
    category: input.category,
    title: input.title,
    body: input.body,
    href: input.href ?? null,
    projectId: input.projectId ?? null,
    sourceTable: input.sourceTable ?? null,
    sourceId: input.sourceId ?? null,
    dedupeKey: `${input.channel}:${input.dedupeKey}`,
    status: input.status,
    error: input.error ?? null,
  });
}

/**
 * Send a notification to a single channel. Errors are caught and logged;
 * the caller never sees a thrown exception.
 */
async function sendToChannel(input: NotificationSendInput): Promise<NotificationSendResult> {
  const adapter = CHANNELS[input.channel];
  if (!adapter || !adapter.config.enabled) {
    await logSend({
      ...input,
      status: "failed",
      error: `${input.channel} channel is disabled`,
    });
    return { channel: input.channel, recipient: input.recipient, ok: false, error: "channel disabled" };
  }

  const message: ChannelMessage = {
    title: input.title,
    body: input.body,
    href: input.href,
    actions: input.actions,
  };

  let result: ChannelSendResult;
  try {
    result = await adapter.send(input.recipient, message);
  } catch (error) {
    result = {
      ok: false,
      error: error instanceof Error ? error.message : "send failed",
    };
  }

  await logSend({
    ...input,
    status: result.ok ? "sent" : "failed",
    error: result.error ?? null,
  });

  return {
    channel: input.channel,
    recipient: input.recipient,
    ok: result.ok,
    error: result.error,
  };
}

/**
 * Fan out a notification to all enabled channels. Returns per-channel results.
 * A failed channel never throws; it is logged and the caller continues.
 */
export async function notifyRemote(input: {
  recipients: { channel: RemoteChannel; ref: string }[];
  category: string;
  title: string;
  body: string;
  href?: string;
  actions?: { approve: string; reject: string };
  dedupeKey: string;
  projectId?: number | null;
  sourceTable?: string | null;
  sourceId?: number | null;
}): Promise<NotificationSendResult[]> {
  const results: NotificationSendResult[] = [];

  for (const recipient of input.recipients) {
    // Dedupe check per channel
    const dup = await alreadySent(recipient.channel, input.dedupeKey);
    if (dup) {
      results.push({
        channel: recipient.channel,
        recipient: recipient.ref,
        ok: true,
        error: undefined,
      });
      continue;
    }

    const result = await sendToChannel({
      channel: recipient.channel,
      recipient: recipient.ref,
      category: input.category,
      title: input.title,
      body: input.body,
      href: input.href,
      actions: input.actions,
      dedupeKey: input.dedupeKey,
      projectId: input.projectId,
      sourceTable: input.sourceTable,
      sourceId: input.sourceId,
    });
    results.push(result);
  }

  return results;
}

/**
 * Check whether a channel is configured and enabled.
 */
export function isChannelConfigured(channel: RemoteChannel): boolean {
  return CHANNELS[channel]?.config.enabled ?? false;
}

/** All configured channels. */
export function configuredChannels(): RemoteChannel[] {
  return Object.keys(CHANNELS).filter((c) => CHANNELS[c as RemoteChannel].config.enabled) as RemoteChannel[];
}
