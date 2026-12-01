import { NextResponse } from "next/server";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { getModWorkspaceTelemetry } from "@/lib/employee/mod-workspace";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isEmployeeViewEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const session = await getEmployeeSession();
  if (!session) return NextResponse.json({ error: "Sign in to your employee workspace." }, { status: 401 });
  if (session.mustChangePassword) return NextResponse.json({ error: "Set your permanent password first." }, { status: 403 });
  try {
    const telemetry = await getModWorkspaceTelemetry(session);
    return NextResponse.json({ telemetry }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("MOD workspace telemetry could not be loaded", error);
    return NextResponse.json({ error: "Telemetry is temporarily unavailable." }, { status: 500 });
  }
}
