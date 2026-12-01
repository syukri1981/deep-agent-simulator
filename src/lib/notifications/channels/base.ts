/**
 * Shared types and helpers for remote notification channel adapters.
 *
 * Every adapter reads configuration exclusively from environment variables —
 * never from source control, never from the database. Secrets never leave
 * the server process.
 */

import { constantTimeTextEqual } from "@/lib/constant-time";
import type { RemoteChannel } from "../../types";

export interface ChannelSendResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
}

/** A notification payload that every channel can render. */
export interface ChannelMessage {
  title: string;
  body: string;
  href?: string;
  /** Approve/reject buttons for approval requests. */
  actions?: { approve: string; reject: string };
}

export interface ChannelConfig {
  enabled: boolean;
}

/**
 * Reads a boolean env var. Missing or empty means disabled.
 */
export function isChannelEnabled(name: string): boolean {
  const raw = process.env[name];
  return raw === "1" || raw === "true" || raw === "yes";
}

/**
 * Signs a payload with a server-side secret. The secret never leaves this
 * module and is never stored anywhere.
 */
export async function signPayload(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  return crypto.subtle
    .importKey("raw", keyData, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])
    .then((key) => crypto.subtle.sign("HMAC", key, encoder.encode(payload)))
    .then((sig) => {
      const hex = Array.from(new Uint8Array(sig))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      return `${payload}.${hex}`;
    });
}

/**
 * Verifies an HMAC signature using the shared constant-time text comparison.
 */
export async function verifySignature(
  secret: string,
  payload: string,
  signature: string,
): Promise<boolean> {
  try {
    const [data, hex] = signature.split(".");
    if (!data || !hex) return false;
    const expected = await signPayload(secret, data);
    return constantTimeTextEqual(expected, signature);
  } catch {
    return false;
  }
}

/**
 * Base URL for building magic links and webhook endpoints. Defaults to the
 * public origin env var, falling back to a relative path.
 */
export function publicBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL ??
    process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : ""
  );
}

/** The channel name used when writing to `notification_log` and `audit`. */
export function channelLabel(channel: RemoteChannel): string {
  const labels: Record<RemoteChannel, string> = {
    telegram: "Telegram",
    discord: "Discord",
    whatsapp: "WhatsApp",
    email: "Email",
  };
  return labels[channel];
}
