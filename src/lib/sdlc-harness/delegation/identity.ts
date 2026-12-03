import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { agents, aiModels, projectMembers, projects } from "@/db/schema";
import { isRank, type Rank } from "../../hierarchy";
import { redactMemory } from "../versioned";
import { emitDelegationAuditEvent } from "./audit";
import { delegationEnabled } from "./flags";

/**
 * Phase 3 CR-3A WP-A1: server-side child-principal resolution (plan §7 T-1).
 *
 * A child principal is never inherited from the parent and no authoritative field is ever
 * taken from request input: it is re-resolved per delegation from `agents` +
 * `project_members` joined against the active `projects` row, so a membership revoked
 * mid-project takes effect on the next dispatch. The resolved DTO carries only bounded
 * roster fields plus the model-slot reference (the key-slot *name*, never the key value).
 *
 * Refusals are typed, bounded to 300 characters, and never carry child content (names,
 * titles, personas) — only the fixed message and, for audit, integer ids the caller
 * already supplied. Check order is fixed: disabled → validation → unknown → retired →
 * non-member (including archived projects) → unknown rank, mirroring the typed-refusal
 * order in the approved issue #19 acceptance criteria.
 */

export const DELEGATION_REFUSAL_CODES = [
  "disabled",
  "validation",
  "unknown_agent",
  "retired_agent",
  "non_member",
  "unknown_rank",
] as const;

export type DelegationRefusalCode = (typeof DELEGATION_REFUSAL_CODES)[number];

const refusalMessages: Record<DelegationRefusalCode, string> = {
  disabled: "Delegation is disabled.",
  validation: "Invalid delegation input.",
  unknown_agent: "The requested child agent does not exist.",
  retired_agent: "The requested child agent is retired.",
  non_member: "The requested child agent is not an active member of this project.",
  unknown_rank: "The requested child agent has an unknown rank.",
};

/** Refusal messages must stay bounded; the issue #19 acceptance criterion is ≤300 chars. */
export const DELEGATION_REFUSAL_MAX_CHARS = 300;

/** A model-slot reference. `keySlot` is an environment variable *name*; secrets never travel. */
export interface DelegationModelSlotDTO {
  id: number;
  label: string;
  provider: string;
  modelId: string;
  /** Null means the provider's primary slot. */
  keySlot: string | null;
}

export interface DelegationChildDTO {
  agentId: number;
  name: string;
  title: string;
  rank: Rank;
  tier: string;
  department: string;
  model: DelegationModelSlotDTO | null;
}

/** Identifiers only — every authoritative field is re-resolved from the database. */
export interface DelegationPrincipalInput {
  projectId: number;
  childAgentId: number;
}

export type DelegationResolution =
  | { ok: true; child: DelegationChildDTO }
  | { ok: false; code: DelegationRefusalCode; message: string };

const NAME_MAX = 120;
const TIER_MAX = 40;
const LABEL_MAX = 120;
const PROVIDER_MAX = 40;
const MODEL_ID_MAX = 200;
const KEY_SLOT_MAX = 64;

const boundedText = (value: string, max: number): string => redactMemory(value).trim().slice(0, max);

const refuse = (code: DelegationRefusalCode, input: DelegationPrincipalInput | null): DelegationResolution => {
  emitDelegationAuditEvent("sdlc.delegation.identity_refused", {
    code,
    ...(input && Number.isSafeInteger(input.childAgentId) && input.childAgentId > 0 ? { childAgentId: input.childAgentId } : {}),
    ...(input && Number.isSafeInteger(input.projectId) && input.projectId > 0 ? { projectId: input.projectId } : {}),
  });
  return { ok: false, code, message: refusalMessages[code] };
};

export async function resolveDelegationPrincipal(
  input: DelegationPrincipalInput,
  opts: { db?: Pick<typeof import("@/db").db, "select"> } = {},
): Promise<DelegationResolution> {
  if (!delegationEnabled()) return refuse("disabled", null);
  if (!input || !Number.isSafeInteger(input.projectId) || input.projectId <= 0
    || !Number.isSafeInteger(input.childAgentId) || input.childAgentId <= 0) return refuse("validation", null);
  const db = opts.db ?? (await import("@/db")).db;
  const [agent] = await db.select({
    id: agents.id,
    name: agents.name,
    title: agents.title,
    rank: agents.rank,
    tier: agents.tier,
    department: agents.department,
    isRetired: agents.isRetired,
    modelId: agents.modelId,
  }).from(agents).where(eq(agents.id, input.childAgentId)).limit(1);
  if (!agent) return refuse("unknown_agent", input);
  if (agent.isRetired) return refuse("retired_agent", input);
  // Archived projects are not active memberships — the same discipline as `versioned.ts`.
  const [membership] = await db.select({ projectId: projectMembers.projectId })
    .from(projectMembers)
    .innerJoin(projects, eq(projectMembers.projectId, projects.id))
    .where(and(
      eq(projectMembers.projectId, input.projectId),
      eq(projectMembers.agentId, input.childAgentId),
      isNull(projects.archivedAt),
    ))
    .limit(1);
  if (!membership) return refuse("non_member", input);
  const rank = agent.rank;
  if (!isRank(rank)) return refuse("unknown_rank", input);
  let model: DelegationModelSlotDTO | null = null;
  if (agent.modelId !== null) {
    const [row] = await db.select({
      id: aiModels.id,
      label: aiModels.label,
      provider: aiModels.provider,
      modelId: aiModels.modelId,
      keySlot: aiModels.keySlot,
    }).from(aiModels).where(eq(aiModels.id, agent.modelId)).limit(1);
    // A dangling reference resolves to "no model attached"; it is never an error.
    if (row) {
      model = {
        id: row.id,
        label: boundedText(row.label, LABEL_MAX),
        provider: boundedText(row.provider, PROVIDER_MAX),
        modelId: boundedText(row.modelId, MODEL_ID_MAX),
        keySlot: row.keySlot === null ? null : boundedText(row.keySlot, KEY_SLOT_MAX) || null,
      };
    }
  }
  const child: DelegationChildDTO = {
    agentId: agent.id,
    name: boundedText(agent.name, NAME_MAX),
    title: boundedText(agent.title, NAME_MAX),
    rank,
    tier: boundedText(agent.tier, TIER_MAX),
    department: boundedText(agent.department, NAME_MAX),
    model,
  };
  emitDelegationAuditEvent("sdlc.delegation.identity_resolved", {
    childAgentId: child.agentId,
    projectId: input.projectId,
    rank: child.rank,
  });
  return { ok: true, child };
}