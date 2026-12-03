/**
 * Server-resolved reviewer separation and bounded advisory grading.
 *
 * Reviewer identity and model-slot metadata are re-resolved from the database;
 * a client can only select a reviewer id. Advisory output is data: it never
 * approves, completes, accepts risk, or advances a phase.
 */

import "server-only";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb } from "@/db";
import { agents, aiModels } from "@/db/schema";
import type { SdlcPhaseKey } from "@/lib/sdlc";
import type { Provider } from "@/lib/types";
import { KEY_SLOTS, PRIMARY_SLOTS } from "@/lib/provider-slots";
import { redactMemory } from "@/lib/sdlc-harness/versioned";
import { resolveDelegationPrincipal, type DelegationModelSlotDTO } from "@/lib/sdlc-harness/delegation/identity";
import { collectGateEvidence } from "./evidence";
import { ADVISORY_METHOD, ADVISORY_PATH_PREFIX, GATE_MAX_SCOPE_REFS } from "./constants";
import { gateReviewerResolutionEnabled } from "./flags";

export { ADVISORY_METHOD } from "./constants";

export const ADVISORY_MAX_BYTES = 16_384;
export const ADVISORY_MAX_FINDINGS = 20;
export const ADVISORY_MAX_GAP_CHARS = 1_000;
export const ADVISORY_MAX_HISTORY = 64;
export const MAX_ADVISORY_REPAIRS = 3;

export type ReviewerIdentity = {
  agentId: number;
  /** DB-resolved display name snapshot; never a client-supplied label. */
  name: string;
  model: DelegationModelSlotDTO | null;
  role: "author" | "implementer" | "reviewer" | "unknown";
};

export type SeparationResult =
  | {
      ok: true;
      reviewer: ReviewerIdentity;
      authorIds: number[];
      implementerIds: number[];
      slotCompared: boolean;
    }
  | {
      ok: false;
      reason:
        | "missing-reviewer"
        | "missing-author"
        | "missing-implementer"
        | "same-agent"
        | "same-model-slot"
        | "ambiguous-identity"
        | "unconfigured-model-slot";
    };

type DbLike = Pick<typeof defaultDb, "select">;

function isProvider(value: string): value is Provider {
  return Object.prototype.hasOwnProperty.call(KEY_SLOTS, value);
}

/**
 * Canonical configured-slot family. No environment value is read: `keySlot` is
 * an environment variable name, and null/primary aliases collapse together.
 */
export function canonicalModelSlot(model: Pick<DelegationModelSlotDTO, "provider" | "keySlot">): string | null {
  if (!isProvider(model.provider)) return null;
  const slot = model.keySlot;
  if (slot === null || PRIMARY_SLOTS[model.provider].includes(slot)) return `${model.provider}:primary`;
  if (KEY_SLOTS[model.provider].includes(slot)) return `${model.provider}:${slot}`;
  return null;
}

type ModelRow = {
  agentId: number;
  modelId: number | null;
  label: string | null;
  provider: string | null;
  modelKey: string | null;
  keySlot: string | null;
};

function toModel(row: ModelRow): DelegationModelSlotDTO | null {
  if (row.modelId === null || row.label === null || row.provider === null || row.modelKey === null) return null;
  return { id: row.modelId, label: row.label, provider: row.provider, modelId: row.modelKey, keySlot: row.keySlot };
}

/**
 * Resolve reviewer, authors, implementers, and configured model slots server-side.
 * Missing/ambiguous identity and same-slot collusion fail closed.
 */
export async function resolveReviewerSeparation(
  input: { projectId: number; phase: SdlcPhaseKey; reviewerAgentId: number },
  opts: { db?: DbLike; now?: Date } = {},
): Promise<SeparationResult> {
  const db = opts.db ?? defaultDb;
  if (!Number.isSafeInteger(input.projectId) || input.projectId <= 0
    || !Number.isSafeInteger(input.reviewerAgentId) || input.reviewerAgentId <= 0) {
    return { ok: false, reason: "missing-reviewer" };
  }
  if (!gateReviewerResolutionEnabled()) return { ok: false, reason: "missing-reviewer" };

  const snapshot = await collectGateEvidence(input.projectId, input.phase, { db, now: opts.now });
  const authorIds = snapshot.authorAgentIds;
  const implementerIds = snapshot.implementerAgentIds;
  if (authorIds.length === 0) return { ok: false, reason: "missing-author" };
  if (implementerIds.length === 0) return { ok: false, reason: "missing-implementer" };

  const resolution = await resolveDelegationPrincipal(
    { projectId: input.projectId, childAgentId: input.reviewerAgentId },
    { db },
  );
  if (!resolution.ok) return { ok: false, reason: "missing-reviewer" };
  const reviewerModel = resolution.child.model;
  if (!reviewerModel) return { ok: false, reason: "unconfigured-model-slot" };
  const reviewerSlot = canonicalModelSlot(reviewerModel);
  if (!reviewerSlot) return { ok: false, reason: "unconfigured-model-slot" };

  if (authorIds.includes(input.reviewerAgentId) || implementerIds.includes(input.reviewerAgentId)) {
    return { ok: false, reason: "same-agent" };
  }

  const ids = [...new Set([...authorIds, ...implementerIds])];
  const resolved = await db
    .select({
      agentId: agents.id,
      modelId: aiModels.id,
      label: aiModels.label,
      provider: aiModels.provider,
      modelKey: aiModels.modelId,
      keySlot: aiModels.keySlot,
    })
    .from(agents)
    .leftJoin(aiModels, eq(aiModels.id, agents.modelId))
    .where(inArray(agents.id, ids));

  const byAgent = new Map<number, DelegationModelSlotDTO | null>();
  for (const row of resolved as ModelRow[]) byAgent.set(row.agentId, toModel(row));
  for (const id of ids) {
    const model = byAgent.get(id);
    if (!model) return { ok: false, reason: "unconfigured-model-slot" };
    const slot = canonicalModelSlot(model);
    if (!slot) return { ok: false, reason: "unconfigured-model-slot" };
    if (slot === reviewerSlot) return { ok: false, reason: "same-model-slot" };
  }

  return {
    ok: true,
    reviewer: { agentId: resolution.child.agentId, name: resolution.child.name, model: reviewerModel, role: "reviewer" },
    authorIds,
    implementerIds,
    slotCompared: true,
  };
}

/* -------------------------------------------------------------------------- */
/* Bounded advisory grading                                                    */
/* -------------------------------------------------------------------------- */

const criterionSchema = z.object({
  criterionId: z.string().min(1).max(160),
  verdict: z.enum(["satisfied", "needs_revision", "failed"]),
  gap: z.string().max(ADVISORY_MAX_GAP_CHARS),
  evidenceRefs: z.array(z.string().min(1).max(200)).max(GATE_MAX_SCOPE_REFS),
}).strict();

const modelSchema = z.object({
  id: z.number().int().positive(),
  provider: z.string().min(1).max(40),
  modelId: z.string().min(1).max(200),
  keySlot: z.string().min(1).max(64).nullable(),
}).strict();

const provenanceSchema = z.object({
  source: z.enum(["local", "model"]),
  sourceLabel: z.string().min(1).max(200),
  contextSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  generatedAt: z.string().min(1).max(64),
}).strict();

const gradeSchema = z.object({
  method: z.literal(ADVISORY_METHOD),
  reviewerAgentId: z.number().int().positive(),
  model: modelSchema.nullable(),
  verdict: z.enum(["satisfied", "needs_revision", "failed", "insufficient_evidence"]),
  criteria: z.array(criterionSchema).max(ADVISORY_MAX_FINDINGS),
  provenance: provenanceSchema,
  repairsUsed: z.number().int().min(0).max(MAX_ADVISORY_REPAIRS),
}).strict();

export type AdvisoryGrade = z.infer<typeof gradeSchema>;

const FORBIDDEN_AUTHORITY_KEYS = new Set([
  "approve", "approved", "accept", "acceptrisk", "complete", "completed",
  "advance", "merge", "release", "authority", "decision", "riskacceptance",
]);

function assertNoAuthorityFields(value: unknown, depth = 0): void {
  if (depth > 12 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoAuthorityFields(item, depth + 1);
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.toLowerCase().replace(/[^a-z]/g, "");
    if (FORBIDDEN_AUTHORITY_KEYS.has(normalized)) throw new Error("Advisory payload claims authority.");
    assertNoAuthorityFields(child, depth + 1);
  }
}

function boundedRedacted(value: string, max: number): string {
  return redactMemory(value).trim().slice(0, max);
}

/** Strict, bounded parser. Throws on unknown keys, oversize data, or bad provenance. */
export function parseAdvisoryGrade(input: unknown): AdvisoryGrade {
  let candidate: unknown = input;
  if (typeof input === "string") {
    if (Buffer.byteLength(input, "utf8") > ADVISORY_MAX_BYTES) throw new Error("Advisory payload is too large.");
    try {
      candidate = JSON.parse(input);
    } catch {
      throw new Error("Advisory payload is not valid JSON.");
    }
  }
  const serialized = JSON.stringify(candidate);
  if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > ADVISORY_MAX_BYTES) {
    throw new Error("Advisory payload is too large.");
  }
  assertNoAuthorityFields(candidate);
  const parsed = gradeSchema.safeParse(candidate);
  if (!parsed.success) throw new Error("Advisory payload is invalid or unprovenanced.");
  if (!Number.isFinite(Date.parse(parsed.data.provenance.generatedAt))) {
    throw new Error("Advisory provenance time is invalid.");
  }
  if (parsed.data.provenance.source === "model" && !parsed.data.model) {
    throw new Error("Model-sourced advisory output must carry model provenance.");
  }
  if (parsed.data.model) {
    const model = parsed.data.model;
    if (!isProvider(model.provider)) throw new Error("Advisory model provider is not allowlisted.");
    if (model.keySlot !== null
      && !KEY_SLOTS[model.provider].includes(model.keySlot)
      && !PRIMARY_SLOTS[model.provider].includes(model.keySlot)) {
      throw new Error("Advisory model slot is not allowlisted.");
    }
  }
  const grade: AdvisoryGrade = {
    ...parsed.data,
    criteria: parsed.data.criteria.map((criterion) => ({
      ...criterion,
      gap: boundedRedacted(criterion.gap, ADVISORY_MAX_GAP_CHARS),
      evidenceRefs: criterion.evidenceRefs.slice(0, GATE_MAX_SCOPE_REFS),
    })),
    provenance: {
      ...parsed.data.provenance,
      sourceLabel: boundedRedacted(parsed.data.provenance.sourceLabel, 200),
    },
  };
  return grade;
}

/** Render advisory text as inert quoted data. */
export function advisoryToDossierSection(grade: AdvisoryGrade): { label: "advisory"; body: string } {
  const sourceLabel = grade.provenance.sourceLabel.replace(/"/g, "'").replace(/[\r\n]+/g, " ");
  const lines = [
    `Advisory grade: ${grade.verdict} (${grade.method})`,
    `Reviewer agent: ${grade.reviewerAgentId}; source: ${grade.provenance.source}; source label: "${sourceLabel}"; repairs used: ${grade.repairsUsed}`,
    ...grade.criteria.map((criterion) =>
      `- "${criterion.criterionId}" ${criterion.verdict}: "${criterion.gap.replace(/"/g, "'").replace(/[\r\n]+/g, " ")}"`,
    ),
  ];
  return { label: "advisory", body: lines.join("\n").slice(0, ADVISORY_MAX_BYTES) };
}

/** Pure repair-policy helper; the server derives the count from stored rows. */
export function canAttemptAdvisoryRepair(repairsUsed: number): boolean {
  return Number.isSafeInteger(repairsUsed) && repairsUsed >= 0 && repairsUsed < MAX_ADVISORY_REPAIRS;
}

export function isAdvisoryPath(path: string): boolean {
  return path.startsWith(ADVISORY_PATH_PREFIX);
}
