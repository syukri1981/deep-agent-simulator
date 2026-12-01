/**
 * WhatsApp channel adapter.
 *
 * Outbound: WhatsApp Cloud API (Meta) or Twilio-style template/message send.
 * Inbound: webhook for message replies and button responses.
 *
 * Configuration from environment variables:
 *   WHATSAPP_TOKEN — required (Cloud API access token or Twilio auth token)
 *   WHATSAPP_PHONE_NUMBER_ID — required for Cloud API
 *   WHATSAPP_WEBHOOK_VERIFY_TOKEN — for webhook verification
 *   WHATSAPP_APP_SECRET — for validating inbound Cloud API signatures
 *   WHATSAPP_ENABLED — "1" to enable
 *   WHATSAPP_PROVIDER — "cloud" | "twilio" (default "cloud")
 */

import { validateHmacSha256Signature, validateSharedSecret } from "../webhook-security";
import { isChannelEnabled, type ChannelConfig, type ChannelMessage, type ChannelSendResult } from "./base";
import type { RemoteChannel } from "../../types";

const TOKEN = process.env.WHATSAPP_TOKEN ?? "";
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID ?? "";
const ENABLED = isChannelEnabled("WHATSAPP_ENABLED");
const PROVIDER = (process.env.WHATSAPP_PROVIDER ?? "cloud") as "cloud" | "twilio";

export const channel: RemoteChannel = "whatsapp";

export const config: ChannelConfig = {
  enabled: ENABLED && TOKEN.length > 0,
};

function cloudApiUrl(): string {
  return `https://graph.facebook.com/v18.0/${PHONE_NUMBER_ID}/messages`;
}

function twilioApiUrl(): string {
  const accountSid = process.env.TWILIO_ACCOUNT_SID ?? "";
  return `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
}

/**
 * Send a WhatsApp message. Returns the provider result.
 */
export async function send(
  to: string,
  message: ChannelMessage,
): Promise<ChannelSendResult> {
  if (!config.enabled) {
    return { ok: false, error: "WhatsApp channel is disabled" };
  }

  const bodyText = `${message.title}\n\n${message.body}${message.href ? `\n\nOpen: ${message.href}` : ""}`;

  try {
    if (PROVIDER === "twilio") {
      return sendTwilio(to, bodyText);
    }
    return sendCloud(to, bodyText);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "WhatsApp send failed",
    };
  }
}

async function sendCloud(to: string, body: string): Promise<ChannelSendResult> {
  try {
    const res = await fetch(cloudApiUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body },
      }),
    });
    const data = (await res.json()) as { error?: { message?: string } };
    if (!res.ok || data.error) {
      return { ok: false, error: data.error?.message ?? `WhatsApp API returned ${res.status}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "WhatsApp Cloud send failed" };
  }
}

async function sendTwilio(to: string, body: string): Promise<ChannelSendResult> {
  const auth = Buffer.from(`${process.env.TWILIO_ACCOUNT_SID ?? ""}:${process.env.TWILIO_AUTH_TOKEN ?? ""}`).toString("base64");
  const from = process.env.TWILIO_FROM_NUMBER ?? "";
  try {
    const res = await fetch(twilioApiUrl(), {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    });
    if (!res.ok) {
      const text = await res.text();
      return { ok: false, error: `Twilio returned ${res.status}: ${text}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Twilio send failed" };
  }
}

/**
 * Validates a WhatsApp webhook verification token (Cloud API challenge).
 */
export function validateWebhookToken(token: string | null): boolean {
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? "";
  return validateSharedSecret(expected, token);
}

/** Validate Meta's HMAC-SHA256 signature over the unparsed webhook request body. */
export function validateWebhookSignature(signature: string | null, body: string): boolean {
  return validateHmacSha256Signature(process.env.WHATSAPP_APP_SECRET ?? "", signature, body);
}
