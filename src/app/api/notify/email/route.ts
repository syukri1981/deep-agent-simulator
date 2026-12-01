/**
 * Email magic-link endpoint.
 *
 * Magic links are sent in outbound emails and contain a signed token.
 * Clicking the link hits this endpoint, which verifies the token and
 * resolves the approval request or triggers the remote execution job.
 *
 * Query: ?token=<signed>&kind=approve|reject|execute
 */

import { NextResponse } from "next/server";
import { approveRequest, rejectRequest } from "@/lib/notifications/approval";
import { getExecutionJob, executeJob } from "@/lib/notifications/remoteExecution";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");
  const kind = searchParams.get("kind"); // "approve" | "reject" | "execute"

  if (!token) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!kind) {
    return NextResponse.json({ ok: false, error: "missing action kind" }, { status: 400 });
  }

  const actorName = "external:email";

  try {
    if (kind === "approve") {
      const resolved = await approveRequest(token, null, actorName);
      if (!resolved || resolved.status !== "approved") {
        return NextResponse.json(
          { ok: false, error: "Invalid or expired approval token." },
          { status: 401 },
        );
      }
      return NextResponse.json({
        ok: true,
        message: `Approved: ${resolved.description}`,
      });
    }
    if (kind === "reject") {
      const resolved = await rejectRequest(token, null, actorName);
      if (!resolved || resolved.status !== "rejected") {
        return NextResponse.json(
          { ok: false, error: "Invalid or expired approval token." },
          { status: 401 },
        );
      }
      return NextResponse.json({
        ok: true,
        message: `Rejected: ${resolved.description}`,
      });
    }
    if (kind === "execute") {
      const job = await executeJob(token);
      if (!job) {
        return NextResponse.json(
          { ok: false, error: "Invalid or expired execution token." },
          { status: 401 },
        );
      }
      return NextResponse.json({
        ok: true,
        message: `Execution ${job.status}: ${job.action}`,
        job,
      });
    }

    return NextResponse.json({ ok: false, error: "unknown kind" }, { status: 400 });
  } catch (err) {
    console.error("email webhook failed", err);
    return NextResponse.json({ ok: false, error: "internal error" }, { status: 500 });
  }
}
