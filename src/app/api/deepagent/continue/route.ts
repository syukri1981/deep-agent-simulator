import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth/session";
import { isDeepAgentCoreEnabled } from "@/lib/tooling/deepagent/graph";
import { processContinuationById } from "@/lib/tooling/deepagent/continuations";

const ContinueBodySchema = z.object({
  continuationId: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  if (!isDeepAgentCoreEnabled()) {
    return NextResponse.json({ error: "deepagent_core_disabled" }, { status: 404 });
  }

  let access;
  try {
    access = await requireStaffAccess();
  } catch {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = ContinueBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const principalId = access.mode === "session" ? String(access.session.agent.id) : "disabled";
  const result = await processContinuationById(
    parsed.data.continuationId,
    `http-${principalId}`,
    principalId,
  );

  if (!result.ok && result.status === "rejected") {
    return NextResponse.json(result, { status: 403 });
  }

  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
