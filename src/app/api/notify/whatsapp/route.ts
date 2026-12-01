/**
 * WhatsApp webhook endpoint.
 *
 * Handles inbound message replies and status updates from the WhatsApp Cloud
 * API. Verifies the webhook token, parses the message, and routes approve /
 * reject commands to the approval module.
 */

import { NextResponse } from "next/server";
import { validateWebhookSignature, validateWebhookToken } from "@/lib/notifications/channels/whatsapp";
import { approveRequest, rejectRequest } from "@/lib/notifications/approval";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  // WhatsApp webhook verification challenge.
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode !== "subscribe" || !token || challenge === null || !validateWebhookToken(token)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  return new NextResponse(challenge, { status: 200 });
}

export async function POST(req: Request): Promise<Response> {
  const body = await req.text();
  if (!validateWebhookSignature(req.headers.get("X-Hub-Signature-256"), body)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let payload: any;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json" }, { status: 400 });
  }

  // WhatsApp Cloud API sends entries with changes[].value.messages[]
  const entry = payload.entry?.[0];
  const change = entry?.changes?.[0];
  const value = change?.value;
  const messages = value?.messages;
  if (!messages || !Array.isArray(messages)) {
    return NextResponse.json({ ok: true });
  }

  for (const message of messages) {
    if (message.type !== "text") continue;
    const text = message.text?.body?.trim() ?? "";
    const from = message.from; // WhatsApp phone number

    // Commands: /approve <token> or /reject <token>
    const match = /^\/(approve|reject)\s+(\S+)$/.exec(text);
    if (!match) continue;

    const [, kind, rawToken] = match;
    const actorName = `external:whatsapp:${from}`;

    try {
      if (kind === "approve") {
        const resolved = await approveRequest(rawToken, null, actorName);
        if (!resolved || resolved.status !== "approved") {
          await sendWhatsAppMessage(from, "❌ Invalid or expired approval token.");
          continue;
        }
        await sendWhatsAppMessage(from, `✅ Approved: ${resolved.description}`);
      } else {
        const resolved = await rejectRequest(rawToken, null, actorName);
        if (!resolved || resolved.status !== "rejected") {
          await sendWhatsAppMessage(from, "❌ Invalid or expired approval token.");
          continue;
        }
        await sendWhatsAppMessage(from, `❌ Rejected: ${resolved.description}`);
      }
    } catch (err) {
      console.error("whatsapp webhook failed", err);
    }
  }

  return NextResponse.json({ ok: true });
}

async function sendWhatsAppMessage(to: string, text: string): Promise<void> {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) return;
  try {
    await fetch(`https://graph.facebook.com/v18.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: text },
      }),
    });
  } catch {
    // Notification failure must not affect the webhook response.
  }
}
