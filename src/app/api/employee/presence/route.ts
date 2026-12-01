import { NextResponse } from "next/server";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { clearPresence, getActivePresences, parsePresenceSample, upsertPresence } from "@/lib/presence";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 2_048;

// Heartbeats run every ~800 ms; allow generous headroom but refuse floods.
const hits = new Map<number, number[]>();
function allow(accountId: number): boolean {
  const now = Date.now();
  const recent = (hits.get(accountId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 120) {
    hits.set(accountId, recent);
    return false;
  }
  recent.push(now);
  hits.set(accountId, recent);
  if (hits.size > 1_000) hits.clear();
  return true;
}

const disabled = () => NextResponse.json({ error: "Not found." }, { status: 404 });
const unauthenticated = () => NextResponse.json({ error: "Sign in to the employee view." }, { status: 401 });

/** Co-workers on the floor right now (the caller's own presence is excluded). */
export async function GET() {
  if (!isEmployeeViewEnabled()) return disabled();
  const session = await getEmployeeSession();
  if (!session) return unauthenticated();
  const presences = await getActivePresences({ excludeAccountId: session.accountId });
  return NextResponse.json({ presences });
}

/** Heartbeat: publish (or move) this employee's avatar and accompanying bot. */
export async function POST(req: Request) {
  if (!isEmployeeViewEnabled()) return disabled();
  const session = await getEmployeeSession();
  if (!session) return unauthenticated();
  if (!allow(session.accountId)) return NextResponse.json({ error: "Slow down." }, { status: 429 });
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return NextResponse.json({ error: "Body too large." }, { status: 413 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const sample = parsePresenceSample(body);
  if (!sample) return NextResponse.json({ error: "Invalid presence sample." }, { status: 400 });
  await upsertPresence(session.accountId, sample);
  return NextResponse.json({ ok: true });
}

/** Best-effort leave notification; stale rows expire on their own after the TTL regardless. */
export async function DELETE() {
  if (!isEmployeeViewEnabled()) return disabled();
  const session = await getEmployeeSession();
  if (!session) return unauthenticated();
  await clearPresence(session.accountId);
  return NextResponse.json({ ok: true });
}
