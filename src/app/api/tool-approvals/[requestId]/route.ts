import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requireStaffAccess } from "@/lib/auth/session";
import { verifyToolCsrfToken } from "@/lib/tooling/csrf";
import { decideToolRequest } from "@/lib/tooling/approval-ingress";

export const dynamic = "force-dynamic";

const REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 4_096;

/**
 * The only mutating endpoint for a harness tool request (M2).
 *
 * Order matters and is enforced here, before `decideToolRequest` re-checks everything:
 *   1. A staff session through `requireStaffAccess()`; demo mode is refused with 401.
 *   2. A server-signed CSRF token, from the `x-csrf-token` header or the `csrf_token` body field,
 *      minted for the review page that submitted it (10-minute expiry, signed with
 *      `APPROVAL_TOKEN_SECRET`). Demo mode and an unconfigured secret both fail closed.
 *   3. A bounded JSON body with a `decision` of `approved` or `rejected`.
 *
 * A `GET` on this route is not implemented on purpose: a mail scanner or a prefetch cannot
 * mutate anything, and the review page is the only `GET` surface.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ requestId: string }> },
): Promise<Response> {
  const access = await requireStaffAccess();
  if (access.mode !== "session") {
    return NextResponse.json({ ok: false, error: "Sign in to the workspace to confirm this approval." }, { status: 401 });
  }

  const { requestId } = await context.params;
  if (!REQUEST_ID_RE.test(requestId)) {
    return NextResponse.json({ ok: false, error: "That tool request was not found." }, { status: 404 });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "That request body is too large." }, { status: 413 });
  }

  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
      return NextResponse.json({ ok: false, error: "That request body is too large." }, { status: 413 });
    }
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ ok: false, error: "That request body is not valid JSON." }, { status: 400 });
  }

  const submittedToken = request.headers.get("x-csrf-token") ?? body.csrf_token;
  if (!verifyToolCsrfToken(submittedToken)) {
    return NextResponse.json({ ok: false, error: "This form has expired. Reload the approval page and try again." }, { status: 403 });
  }

  const decision = body.decision;
  if (decision !== "approved" && decision !== "rejected") {
    return NextResponse.json({ ok: false, error: "Choose approve or reject." }, { status: 400 });
  }

  const bearer = typeof body.token === "string" ? body.token : "";
  const result = await decideToolRequest({ requestId, rawToken: bearer, inApp: !bearer, decision });
  if (!result.ok) {
    // The status code is the contract: 401 unauthenticated/forged, 403 wrong recipient or
    // not configured, 404 unknown, 409 already resolved or changed, 410 expired.
    return NextResponse.json({ ok: false, error: result.message, reason: result.error }, { status: result.statusCode });
  }

  // A decision is final for this request, so the page and the audit list re-read it.
  await recordDecisionAudit(rowFor(result), access.session.agent.name, access.session.agent.id);
  if (decision === "approved") {
    const { resumeApprovalInChat } = await import("@/lib/tooling/approval-chat-resume");
    await resumeApprovalInChat(result.view.requestId).catch(() => false);
  }
  return NextResponse.json({
    ok: true,
    status: result.status,
    requestId: result.view.requestId,
    toolName: result.view.toolName,
    // The result itself is not returned here: it is already on the request record, and a browser
    // response is not the place to echo a file body or a database row.
  });
}

/** A `GET` is explicitly not a mutation path. */
export async function GET(): Promise<Response> {
  return NextResponse.json(
    { ok: false, error: "Opening an approval link never decides anything. Use the review page to confirm." },
    { status: 405, headers: { allow: "POST" } },
  );
}

function rowFor(result: { view: { requestId: string } }) {
  return { requestId: result.view.requestId };
}

/**
 * The audit trail already carries the decision: `tool_execution_events` records the transition
 * and `/audit` projects terminal outcomes. This touch only refreshes the row's `updated_at` so a
 * decision is ordered correctly in that view, and it never writes a second trail.
 */
async function recordDecisionAudit(
  row: { requestId: string },
  _actorName: string,
  _actorId: number,
): Promise<void> {
  try {
    await db
      .update(s.toolExecutionRequests)
      .set({ updatedAt: new Date() })
      .where(eq(s.toolExecutionRequests.requestId, row.requestId));
  } catch {
    // Re-stamping is cosmetic; the decision itself was committed atomically already.
  }
}
