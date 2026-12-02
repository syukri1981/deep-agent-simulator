import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { agentSkills, contextDocuments, skills } from "@/db/schema";
import { visibleContexts } from "../../contexts";
import { RANKS, RANK_META, rankLabel, isRank, type Rank } from "../../hierarchy";
import { isSkillSlug, skillBrief } from "../../skills";
import type { ContextDocumentDTO } from "../../types";
import { redactMemory } from "../versioned";
import { emitDelegationAuditEvent } from "./audit";
import { delegationEnabled } from "./flags";
import { resolveDelegationPrincipal, type DelegationRefusalCode } from "./identity";

/**
 * Phase 3 CR-3A WP-A2: the rank-filtered, isolated child-context builder
 * (plan §6 CR-3A, §7 T-1).
 *
 * A delegated child receives exactly three things: its own task brief, the workspace
 * context documents visible at its own rank (`visibleContexts`), and the skills assigned
 * to it. It never receives the parent transcript, chat history, memories, scratch files
 * or artifacts — this module has no code path that reads them, and the SQL-spy test pins
 * that. Identity is resolved first through WP-A1, so membership, retirement and rank are
 * re-verified from the database on every build (cross-project and archived-project builds
 * refuse as `non_member`).
 *
 * Skill playbooks are deliberately not inlined: the child reaches playbooks at runtime
 * through the governed skills mount, which enforces the audience rule there. Only the
 * bounded skill brief line (name + trimmed definition, like `skillPromptLine`) is
 * composed here.
 *
 * Every composed string is redacted with the memory-preview masker and byte-capped; a
 * cap hit sets the explicit `truncated` flag, it never grows silently.
 */

/** The brief is caller-authored; oversized briefs are refused, never truncated. */
export const DELEGATION_BRIEF_MAX_BYTES = 8_192;
export const DELEGATION_CONTEXT_DOC_MAX = 25;
export const DELEGATION_CONTEXT_BODY_MAX_BYTES = 8_192;
export const DELEGATION_CONTEXT_SECTION_MAX_BYTES = 32_768;
export const DELEGATION_SKILL_MAX = 25;
export const DELEGATION_CONTEXT_TOTAL_MAX_BYTES = 65_536;

const CONTEXT_TITLE_MAX = 120;
const SKILL_NAME_MAX = 40;
const SKILL_BRIEF_MAX_DEFINITION = 160;
const TRUNCATION_MARKER = "\n…[truncated]";

export interface DelegationContextInput {
  projectId: number;
  childAgentId: number;
  /** The task brief only. Server-resolved; never the parent transcript. */
  brief: string;
}

export interface DelegationContextDocumentDTO {
  id: number;
  title: string;
  audience: Rank;
  body: string;
}

export interface DelegationContextSkillDTO {
  name: string;
  slug: string | null;
  brief: string;
}

export interface DelegationChildContextDTO {
  childAgentId: number;
  rank: Rank;
  brief: string;
  documents: DelegationContextDocumentDTO[];
  skills: DelegationContextSkillDTO[];
  /** The exact Markdown block a future dispatcher would inject for the child. */
  promptBlock: string;
  bytes: number;
  truncated: boolean;
}

export type DelegationContextRefusalCode = DelegationRefusalCode | "oversized";

export type DelegationContextBuild =
  | { ok: true; value: DelegationChildContextDTO }
  | { ok: false; code: DelegationContextRefusalCode; message: string };

const OVERSIZED_MESSAGE = "The delegation brief exceeds the allowed context size.";

/** Largest prefix of `text` whose UTF-8 bytes fit `maxBytes`, plus an explicit marker. */
function truncateToBytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text) <= maxBytes) return { text, truncated: false };
  const markerBytes = Buffer.byteLength(TRUNCATION_MARKER);
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(text.slice(0, mid)) + markerBytes <= maxBytes) low = mid;
    else high = mid - 1;
  }
  return { text: `${text.slice(0, low)}${TRUNCATION_MARKER}`, truncated: true };
}

const boundedText = (value: string, max: number): string => redactMemory(value).trim().slice(0, max);

export async function buildDelegationContext(input: DelegationContextInput): Promise<DelegationContextBuild> {
  if (!delegationEnabled()) {
    emitDelegationAuditEvent("sdlc.delegation.context_refused", { code: "disabled" });
    return { ok: false, code: "disabled", message: "Delegation is disabled." };
  }
  if (!input || !Number.isSafeInteger(input.projectId) || input.projectId <= 0
    || !Number.isSafeInteger(input.childAgentId) || input.childAgentId <= 0
    || typeof input.brief !== "string" || input.brief.includes("\0")) {
    emitDelegationAuditEvent("sdlc.delegation.context_refused", { code: "validation" });
    return { ok: false, code: "validation", message: "Invalid delegation input." };
  }
  if (Buffer.byteLength(input.brief) > DELEGATION_BRIEF_MAX_BYTES) {
    emitDelegationAuditEvent("sdlc.delegation.context_refused", {
      code: "oversized",
      projectId: input.projectId,
      childAgentId: input.childAgentId,
      bytes: Buffer.byteLength(input.brief),
    });
    return { ok: false, code: "oversized", message: OVERSIZED_MESSAGE };
  }
  // WP-A1 re-verifies membership, retirement and rank from the database on every build;
  // its typed refusals (including cross-project `non_member`) propagate unchanged.
  const identity = await resolveDelegationPrincipal({ projectId: input.projectId, childAgentId: input.childAgentId });
  if (!identity.ok) return identity;
  const child = identity.child;
  // Ranks at or below the child's own rung — the same audience computation the governed
  // contexts mount uses, pushed into SQL so the read stays bounded.
  const visibleAudiences = RANKS.filter((rank) => RANK_META[rank].level >= RANK_META[child.rank].level);
  const { db } = await import("@/db");
  const rows = await db.select().from(contextDocuments)
    .where(inArray(contextDocuments.audience, visibleAudiences))
    .orderBy(asc(contextDocuments.id))
    .limit(DELEGATION_CONTEXT_DOC_MAX + 1);
  const mapped: ContextDocumentDTO[] = [];
  for (const row of rows) {
    if (!isRank(row.audience)) continue; // Defensive: the ladder is a closed list.
    mapped.push({ ...row, audience: row.audience, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });
  }
  const visible = visibleContexts(mapped, child.rank);
  const documents: DelegationContextDocumentDTO[] = [];
  const docBlocks: string[] = [];
  let docBytes = 0;
  let truncated = rows.length > DELEGATION_CONTEXT_DOC_MAX;
  for (const document of visible) {
    if (documents.length >= DELEGATION_CONTEXT_DOC_MAX) {
      truncated = true;
      break;
    }
    const title = boundedText(document.title, CONTEXT_TITLE_MAX);
    const body = truncateToBytes(redactMemory(document.body), DELEGATION_CONTEXT_BODY_MAX_BYTES);
    if (body.truncated) truncated = true;
    const block = `### ${title}\n\n${body.text}`;
    const blockBytes = Buffer.byteLength(block) + 2;
    if (docBytes + blockBytes > DELEGATION_CONTEXT_SECTION_MAX_BYTES) {
      truncated = true;
      break;
    }
    docBytes += blockBytes;
    docBlocks.push(block);
    documents.push({ id: document.id, title, audience: document.audience, body: body.text });
  }
  const skillRows = await db.select({ name: skills.name, slug: skills.slug, definition: skills.definition })
    .from(agentSkills)
    .innerJoin(skills, eq(agentSkills.skillId, skills.id))
    .where(eq(agentSkills.agentId, child.agentId))
    .orderBy(asc(skills.name))
    .limit(DELEGATION_SKILL_MAX + 1);
  const composedSkills: DelegationContextSkillDTO[] = [];
  for (const [index, row] of skillRows.entries()) {
    if (index >= DELEGATION_SKILL_MAX) {
      truncated = true;
      break;
    }
    const name = boundedText(row.name, SKILL_NAME_MAX);
    const definition = redactMemory(row.definition).trim();
    composedSkills.push({
      name,
      slug: row.slug !== null && isSkillSlug(row.slug) ? row.slug : null,
      brief: skillBrief({ name, definition }, SKILL_BRIEF_MAX_DEFINITION),
    });
  }
  const brief = truncateToBytes(redactMemory(input.brief).trim(), DELEGATION_BRIEF_MAX_BYTES).text;
  const sections = [
    `## Your assignment\n\n${brief}`,
    `## Workspace context (written for ${rankLabel(child.rank)} or below)\n\n${docBlocks.length ? docBlocks.join("\n\n") : `_No rank-scoped context is written for ${rankLabel(child.rank)} or below._`}`,
    `## Your skills\n\n${composedSkills.length ? composedSkills.map((skill) => `- ${skill.brief}`).join("\n") : "_No skills are assigned to you._"}`,
  ];
  let promptBlock = sections.join("\n\n");
  const total = truncateToBytes(promptBlock, DELEGATION_CONTEXT_TOTAL_MAX_BYTES);
  promptBlock = total.text;
  if (total.truncated) truncated = true;
  emitDelegationAuditEvent("sdlc.delegation.context_built", {
    childAgentId: child.agentId,
    projectId: input.projectId,
    rank: child.rank,
    documents: documents.length,
    skills: composedSkills.length,
    bytes: Buffer.byteLength(promptBlock),
    truncated,
  });
  return {
    ok: true,
    value: {
      childAgentId: child.agentId,
      rank: child.rank,
      brief,
      documents,
      skills: composedSkills,
      promptBlock,
      bytes: Buffer.byteLength(promptBlock),
      truncated,
    },
  };
}