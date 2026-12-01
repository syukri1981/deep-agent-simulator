import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth/session";
import { getOwnerId } from "@/lib/chat-sessions";
import { CHAT_FEEDBACK_RATE_LIMIT, parseChatFeedbackInput } from "@/lib/chat-feedback-format";
import { recordChatFeedback } from "@/lib/chat-feedback";

export const dynamic = "force-dynamic";

/** Tiny in-memory limiter: feedback must never become a write flood, even from one browser. */
const hits = new Map<string, number[]>();
function allowed(sessionId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(sessionId) ?? []).filter((time) => now - time < 60_000);
  if (recent.length >= CHAT_FEEDBACK_RATE_LIMIT) {
    hits.set(sessionId, recent);
    return false;
  }
  recent.push(now);
  hits.set(sessionId, recent);
  if (hits.size > 2000) hits.clear();
  return true;
}

/** Append one validation event. No GET, no client-supplied identity, no row payload returned. */
export async function POST(req: Request) {
  await requireStaffAccess();
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > 2048) return NextResponse.json({ ok: false, error: "Request too large." }, { status: 413 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }
  const parsed = parseChatFeedbackInput(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  if (!allowed(parsed.data.sessionId)) {
    return NextResponse.json({ ok: false, error: "Too much feedback at once. Try again shortly." }, { status: 429 });
  }

  const result = await recordChatFeedback(parsed.data, await getOwnerId());
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}
