import { NextResponse } from "next/server";
import { conveneMeeting } from "@/lib/meetings";
import type { MeetingPlace } from "@/lib/hierarchy";

import { requireStaffAccess } from "@/lib/auth/session";
export const dynamic = "force-dynamic";

/**
 * Holds a simulated internal meeting. The rules that decide who may convene whom
 * live in `src/lib/hierarchy.ts` and are enforced again in `conveneMeeting`.
 */
export async function POST(req: Request) {
  await requireStaffAccess();
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const kind =
    body.kind === "summon" ? "summon" : body.kind === "discussion" ? "discussion" : body.kind === "smallTalk" ? "smallTalk" : null;
  const inviteeIds = Array.isArray(body.inviteeIds) ? body.inviteeIds.map((id) => Number(id)) : [];
  const agenda = body.agenda;

  if (!kind) return NextResponse.json({ error: "Choose a small talk, a discussion or an urgent meeting." }, { status: 400 });
  if (!inviteeIds.length || inviteeIds.some((id) => !Number.isInteger(id))) {
    return NextResponse.json({ error: "Choose at least one bot to invite." }, { status: 400 });
  }
  if (typeof agenda !== "string" || agenda.trim().length < 10) {
    return NextResponse.json({ error: "Describe the agenda in at least 10 characters." }, { status: 400 });
  }

  // The place is validated inside the engine against the saved floor plan.
  const place = body.place && typeof body.place === "object" ? (body.place as { kind?: unknown; room?: unknown }) : undefined;
  const requestedPlace: MeetingPlace | undefined =
    place && (place.kind === "caller" || place.kind === "invitee")
      ? { kind: place.kind }
      : place && place.kind === "room" && typeof place.room === "string"
        ? { kind: "room", room: place.room.slice(0, 64) }
        : undefined;

  try {
    const result = await conveneMeeting({ kind, inviteeIds, agenda, place: requestedPlace });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ meeting: result.data });
  } catch (err) {
    console.error("meeting route failed", err);
    return NextResponse.json({ error: "The meeting could not be held. Please try again." }, { status: 500 });
  }
}
