import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth/session";
import { getActivePresences } from "@/lib/presence";

export const dynamic = "force-dynamic";

/** Every signed-in employee currently on the floor (staff office view). */
export async function GET() {
  await requireStaffAccess();
  const presences = await getActivePresences();
  return NextResponse.json({ presences });
}
