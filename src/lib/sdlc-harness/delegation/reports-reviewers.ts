import "server-only";

/**
 * Phase 3 CR-3B (issue #20), WP-B3: resolve the phase-review children.
 *
 * Deliberately a separate module from `reports.ts`, which is pure rendering. Two rules from the
 * plan are enforced here and nowhere else:
 *
 * - **Membership is DB-verified, per dispatch.** Reviewers come from `project_members` for the
 *   project being reviewed, not from the workspace roster and not from the seeded delivery-swarm
 *   SQL (`scripts/sql/product-delivery-swarm.sql` creates agents but **zero** membership rows —
 *   plan finding P-12), so a fresh database resolves nothing and the fan-in fails closed.
 * - **Selection is deterministic.** A reviewer is matched by its assigned skill slug first and
 *   by agent name second (plan D-B7); ties break on the lowest id so the same project yields the
 *   same reviewers on every run. Nothing here reads model output, a request field or a client
 *   value.
 *
 * The resolved list is handed to `sdlc-reports.ts` as plain data, which is why that module keeps
 * its current db-free shape (plan finding P-16).
 */

import { and, eq, isNull } from "drizzle-orm";
import { agentSkills, agents, projectMembers, projects, skills } from "@/db/schema";
import type { Rank } from "@/lib/hierarchy";

/** The three review remits CR-3B fans a phase review out to. */
export const PHASE_REVIEWER_ROLES = ["architecture", "devsecops", "sqa"] as const;
export type PhaseReviewerRole = (typeof PHASE_REVIEWER_ROLES)[number];

/**
 * Stable identifiers for each remit: the seeded skill slugs first, the agent name as a fallback.
 * The slugs come from `scripts/sql/product-delivery-swarm.sql`; the fallback keeps a hand-built
 * workspace usable without requiring that SQL to have run.
 */
export const PHASE_REVIEWER_MATCHERS: Record<PhaseReviewerRole, { skillSlug: string; name: string; remit: string }> = {
  architecture: {
    skillSlug: "ratih-delivery-architecture-and-threat-modelling",
    name: "RATIH Delivery Architecture Manager",
    remit: "Architecture and threat modelling — requirements-to-design traceability, interfaces, data flow, quality attributes and unresolved risks.",
  },
  devsecops: {
    skillSlug: "ratih-delivery-secure-delivery-and-operations",
    name: "RATIH Delivery DevSecOps Manager",
    remit: "Secure delivery and operations — pipeline, secret handling, dependency and infrastructure scanning, release and rollback readiness.",
  },
  sqa: {
    skillSlug: "ratih-delivery-risk-based-test-automation",
    name: "RATIH Delivery SQA Manager",
    remit: "Risk-based test automation — traceability, deterministic coverage, defect triage, and what the evidence actually proves.",
  },
};

export interface PhaseReviewer {
  role: PhaseReviewerRole;
  agentId: number;
  name: string;
  rank: Rank;
  remit: string;
  /** How the reviewer was matched, recorded as provenance. */
  matchedBy: "skill" | "name";
}

export type PhaseReviewerResolution =
  | { ok: true; reviewers: PhaseReviewer[] }
  /** `unresolved` lists the remits with no DB-verified member, so a caller can say which. */
  | { ok: false; code: "non_member" | "validation"; message: string; unresolved: PhaseReviewerRole[] };

/** A slug comparison that tolerates the seeded em-dash form and plain kebab-case. */
const normalize = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[—–]/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * Resolves up to one reviewer per remit from the project's DB-verified membership.
 * Fails closed: a remit with no eligible member is reported, never silently skipped or
 * substituted with the project lead.
 */
export async function resolvePhaseReviewers(input: { projectId: number }): Promise<PhaseReviewerResolution> {
  const { projectId } = input ?? { projectId: 0 };
  if (!Number.isSafeInteger(projectId) || projectId <= 0) {
    return { ok: false, code: "validation", message: "Invalid project for phase review.", unresolved: [...PHASE_REVIEWER_ROLES] };
  }

  const { db } = await import("@/db");

  // Archived projects are not active memberships — the same discipline as `identity.ts`.
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)))
    .limit(1);
  if (!project) {
    return { ok: false, code: "non_member", message: "The project is not active.", unresolved: [...PHASE_REVIEWER_ROLES] };
  }

  const members = await db
    .select({ id: agents.id, name: agents.name, rank: agents.rank, isRetired: agents.isRetired })
    .from(projectMembers)
    .innerJoin(agents, eq(projectMembers.agentId, agents.id))
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(agents.id);

  const eligible = members.filter((member) => member.isRetired !== true);

  const skillRows = eligible.length
    ? await db
        .select({ agentId: agentSkills.agentId, slug: skills.slug, name: skills.name })
        .from(agentSkills)
        .innerJoin(skills, eq(agentSkills.skillId, skills.id))
    : [];
  const slugByAgent = new Map<number, Set<string>>();
  for (const row of skillRows) {
    if (!slugByAgent.has(row.agentId)) slugByAgent.set(row.agentId, new Set());
    const set = slugByAgent.get(row.agentId)!;
    if (row.slug) set.add(normalize(row.slug));
    if (row.name) set.add(normalize(row.name));
  }

  const reviewers: PhaseReviewer[] = [];
  const unresolved: PhaseReviewerRole[] = [];
  for (const role of PHASE_REVIEWER_ROLES) {
    const matcher = PHASE_REVIEWER_MATCHERS[role];
    const wantedSlug = normalize(matcher.skillSlug);
    const wantedName = normalize(matcher.name);
    // An agent may fill only one remit per dispatch, so one skill cannot fan out to three roles.
    const available = eligible.filter((member) => !reviewers.some((reviewer) => reviewer.agentId === member.id));

    const bySkill = available.find((member) => slugByAgent.get(member.id)?.has(wantedSlug));
    const byName = bySkill ? undefined : available.find((member) => normalize(member.name) === wantedName);
    const match = bySkill ?? byName;
    if (!match) {
      unresolved.push(role);
      continue;
    }
    reviewers.push({
      role,
      agentId: match.id,
      name: match.name,
      rank: match.rank as Rank,
      remit: matcher.remit,
      matchedBy: bySkill ? "skill" : "name",
    });
  }

  if (unresolved.length) {
    return {
      ok: false,
      code: "non_member",
      message: "One or more phase reviewers are not verified members of this project.",
      unresolved,
    };
  }
  return { ok: true, reviewers };
}
