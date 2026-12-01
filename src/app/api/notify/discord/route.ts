/**
 * Discord webhook endpoint.
 *
 * Handles interaction events from button clicks on approval messages.
 * Verifies Discord's Ed25519 signature against the configured public key,
 * validates the signed approval token, and resolves the approval request.
 */

import { NextResponse } from "next/server";
import { verifyInteractionSignature, parseCustomId } from "@/lib/notifications/channels/discord";
import { approveRequest, rejectRequest } from "@/lib/notifications/approval";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const signature = req.headers.get("X-Signature-Ed25519");
  const timestamp = req.headers.get("X-Signature-Timestamp");
  const body = await req.text();

  // Discord interaction verification. When DISCORD_PUBLIC_KEY is not configured,
  // this returns false and the request is rejected — no silent acceptance.
  if (!(await verifyInteractionSignature(signature ?? "", timestamp ?? "", body))) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  let payload: any;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json" }, { status: 400 });
  }

  // Discord ping for webhook registration.
  if (payload.type === 1) {
    return NextResponse.json({ type: 1 });
  }

  if (payload.type !== 3) {
    // MESSAGE_COMPONENT = button click
    return NextResponse.json({ ok: true });
  }

  const customId = payload.data?.custom_id;
  if (!customId) {
    return NextResponse.json({ ok: true });
  }

  const parsed = parseCustomId(customId);
  if (!parsed) {
    return NextResponse.json({ ok: true });
  }

  const discordUserId = payload.member?.user?.id ?? payload.user?.id ?? "";
  const actorName = `external:discord:${discordUserId}`;

  try {
    if (parsed.kind === "approve") {
      const resolved = await approveRequest(parsed.token, null, actorName);
      if (!resolved || resolved.status !== "approved") {
        return NextResponse.json({ ok: false, error: "invalid or expired token" }, { status: 400 });
      }
    } else {
      const resolved = await rejectRequest(parsed.token, null, actorName);
      if (!resolved || resolved.status !== "rejected") {
        return NextResponse.json({ ok: false, error: "invalid or expired token" }, { status: 400 });
      }
    }

    return NextResponse.json({
      type: 7, // DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE
      data: {
        content: parsed.kind === "approve" ? "✅ Approved" : "❌ Rejected",
      },
    });
  } catch (err) {
    console.error("discord webhook failed", err);
    return NextResponse.json({ ok: false, error: "internal error" }, { status: 500 });
  }
}
