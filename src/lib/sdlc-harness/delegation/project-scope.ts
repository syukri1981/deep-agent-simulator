import "server-only";

/**
 * Phase 3 CR-3B (issue #20), WP-B2: the project scope a meeting fans out under.
 *
 * Decision **D-B6**, recorded 2026-12-02: a meeting is authorised to delegate when, and only
 * when, **every** attendee (the caller included) is an active member of **exactly one common
 * active project**. That project's `project_members` rows are what the dispatcher re-verifies, so
 * the fan-out inherits the same DB-verified identity control as the phase-artifact fan-in.
 *
 * Why this shape:
 *
 * - **No UI or schema change.** The meeting keeps its workspace-wide roster and its
 *   `ConveneInput`; nothing has to be selected by a human, and no "meeting project" column is
 *   invented.
 * - **The project is a coincidence, not a choice** — and that is the point. When several projects
 *   would qualify, the scope is indistinguishable, so it is refused rather than guessed. A wrong
 *   guess would authorise a child against a project the meeting was never about.
 * - **It fails closed in the common case.** Most tenants have one project, which resolves; a
 *   workspace with zero or several common projects simply keeps the deterministic local
 *   transcript, because the fan-out is an enhancement, not a requirement.
 *
 * Archived projects are excluded, matching `identity.ts` and `versioned.ts`. Retired agents do
 * not count as members anywhere in this CR.
 */

import { and, eq, inArray, isNull } from "drizzle-orm";
import { agents, projectMembers, projects } from "@/db/schema";

export type MeetingScopeResolution =
  | { ok: true; projectId: number }
  /**
   * `reason` is a fixed, content-free code so it can be logged and tested:
   * - `no_common_project` — the attendees share no active project (this is the normal case for a
   *   workspace-wide meeting, and it is not an error the user sees);
   * - `ambiguous_scope` — more than one active project qualifies, so no scope is claimed;
   * - `validation` — the attendee list is empty, duplicated or malformed;
   * - `disabled` — the master gate is off.
   */
  | { ok: false; reason: "no_common_project" | "ambiguous_scope" | "validation" };

/**
 * Resolves the unique common active project for a set of attendees.
 *
 * Reads: `project_members ⋈ projects` once for all attendees, then intersects. A single query
 * keeps the cost flat in the number of attendees and avoids the N+1 pattern that a per-child
 * membership loop would create here.
 */
export async function resolveMeetingProjectScope(input: {
  attendeeIds: readonly number[];
}): Promise<MeetingScopeResolution> {
  const ids = [...new Set(input?.attendeeIds ?? [])];
  if (!ids.length || ids.length !== (input?.attendeeIds ?? []).length) return { ok: false, reason: "validation" };
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) return { ok: false, reason: "validation" };
  if (ids.length > 9) return { ok: false, reason: "validation" }; // MAX_INVITEES + the caller

  const { db } = await import("@/db");
  const rows = await db
    .select({ projectId: projectMembers.projectId, agentId: projectMembers.agentId })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .innerJoin(agents, eq(agents.id, projectMembers.agentId))
    .where(and(inArray(projectMembers.agentId, ids), isNull(projects.archivedAt), eq(agents.isRetired, false)));

  // Count distinct members per project; a project only qualifies when every attendee is in it.
  const perProject = new Map<number, Set<number>>();
  for (const row of rows) {
    if (!perProject.has(row.projectId)) perProject.set(row.projectId, new Set());
    perProject.get(row.projectId)!.add(row.agentId);
  }
  const common = [...perProject.entries()].filter(([, members]) => ids.every((id) => members.has(id)));
  if (!common.length) return { ok: false, reason: "no_common_project" };
  if (common.length > 1) return { ok: false, reason: "ambiguous_scope" };
  return { ok: true, projectId: common[0][0] };
}
