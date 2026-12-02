import "server-only";
import { z } from "zod";
import type { ToolExecutionContext } from "../../tooling/contracts";
import { redactMemory } from "../versioned";
import { emitDelegationAuditEvent } from "./audit";
import { delegationEnabled } from "./flags";

/**
 * Phase 3 CR-3A WP-A3: bounded structured-findings contracts (plan §6 CR-3A, §7 T-7).
 *
 * A delegated child returns advisory findings to its parent as bounded structured data.
 * This module is the containment boundary: hostile or oversized payloads are rejected
 * with fixed, typed messages (zod issue text is never echoed — it can carry raw request
 * values), every string is redacted with the memory-preview masker and capped, every
 * collection is sliced to its cap, and any cap hit sets the explicit `truncated` flag.
 *
 * The child's tool principal is exactly `{agentId, source: "ai"}` — the unchanged
 * orchestrator contract. `toolRoot`, request and correlation ids are server-configured
 * or server-generated; none of them can come from tool arguments.
 *
 * 3A defines the contracts only. Nothing here calls the orchestrator; a future
 * sub-CR (3B dispatcher) passes these values through the unchanged
 * approval/CAS path.
 */

export const DELEGATION_RAW_MAX_BYTES = 65_536;
export const DELEGATION_FINDINGS_MAX = 50;
export const DELEGATION_FINDING_SUMMARY_MAX_CHARS = 500;
export const DELEGATION_FINDING_DETAIL_MAX_CHARS = 2_000;
export const DELEGATION_EVIDENCE_PER_FINDING_MAX = 10;
export const DELEGATION_RISKS_MAX = 20;
export const DELEGATION_RISK_DESCRIPTION_MAX_CHARS = 500;
export const DELEGATION_EVIDENCE_MAX = 50;
export const DELEGATION_EVIDENCE_REF_MAX_CHARS = 200;
export const DELEGATION_EVIDENCE_NOTE_MAX_CHARS = 200;

const DELEGATION_DEPTH_MAX = 12;
const FORBIDDEN_CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const TOOL_ROOT_MAX_CHARS = 4_096;

const DISABLED_MESSAGE = "Delegation is disabled.";
const OVERSIZED_MESSAGE = "The delegation findings payload exceeds the allowed size.";
const INVALID_MESSAGE = "The delegation findings payload is not valid.";

export const DELEGATION_FINDINGS_REFUSAL_CODES = ["disabled", "oversized", "invalid"] as const;
export type DelegationFindingsRefusalCode = (typeof DELEGATION_FINDINGS_REFUSAL_CODES)[number];

const DELEGATION_SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;
const DELEGATION_EVIDENCE_KINDS = ["artifact", "report", "context", "other"] as const;

const severitySchema = z.enum(DELEGATION_SEVERITIES);
const evidenceKindSchema = z.enum(DELEGATION_EVIDENCE_KINDS);

const evidenceRefSchema = z.object({
  kind: evidenceKindSchema,
  ref: z.string().min(1).max(DELEGATION_EVIDENCE_REF_MAX_CHARS),
  note: z.string().max(DELEGATION_EVIDENCE_NOTE_MAX_CHARS).optional(),
}).strict();

const findingSchema = z.object({
  summary: z.string().min(1).max(DELEGATION_FINDING_SUMMARY_MAX_CHARS),
  detail: z.string().max(DELEGATION_FINDING_DETAIL_MAX_CHARS).optional(),
  severity: severitySchema.optional(),
  // Per-finding evidence overflow is a rejection (fail closed), not a truncation.
  evidence: z.array(evidenceRefSchema).max(DELEGATION_EVIDENCE_PER_FINDING_MAX).default([]),
}).strict();

const riskSchema = z.object({
  description: z.string().min(1).max(DELEGATION_RISK_DESCRIPTION_MAX_CHARS),
  severity: severitySchema.optional(),
}).strict();

export const delegationFindingsSchema = z.object({
  findings: z.array(findingSchema).max(DELEGATION_FINDINGS_MAX),
  risks: z.array(riskSchema).max(DELEGATION_RISKS_MAX).default([]),
  evidence: z.array(evidenceRefSchema).max(DELEGATION_EVIDENCE_MAX).default([]),
}).strict();

export type DelegationFindings = z.infer<typeof delegationFindingsSchema>;
export type DelegationSeverity = (typeof DELEGATION_SEVERITIES)[number];
export type DelegationEvidenceKind = (typeof DELEGATION_EVIDENCE_KINDS)[number];

export type DelegationFindingsParse =
  | { ok: true; value: DelegationFindings; truncated: boolean }
  | { ok: false; code: DelegationFindingsRefusalCode; message: string };

/** Per-key string caps applied while trimming; unknown keys are redacted only and then rejected by the strict schema. */
const STRING_CAPS: Record<string, number> = {
  summary: DELEGATION_FINDING_SUMMARY_MAX_CHARS,
  detail: DELEGATION_FINDING_DETAIL_MAX_CHARS,
  description: DELEGATION_RISK_DESCRIPTION_MAX_CHARS,
  ref: DELEGATION_EVIDENCE_REF_MAX_CHARS,
  note: DELEGATION_EVIDENCE_NOTE_MAX_CHARS,
};

class TrimError extends Error {}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function trimNode(value: unknown, key: string | null, depth: number, state: { truncated: boolean }): unknown {
  if (depth > DELEGATION_DEPTH_MAX) throw new TrimError();
  if (typeof value === "string") {
    if (FORBIDDEN_CONTROL.test(value)) throw new TrimError();
    const redacted = redactMemory(value);
    const cap = key === null ? undefined : STRING_CAPS[key];
    if (cap === undefined) return redacted;
    const trimmed = redacted.trim();
    if (trimmed.length > cap) {
      state.truncated = true;
      return trimmed.slice(0, cap);
    }
    return trimmed;
  }
  if (Array.isArray(value)) return value.map((item) => trimNode(item, key, depth + 1, state));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value)) out[childKey] = trimNode(childValue, childKey, depth + 1, state);
    return out;
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  // Functions, symbols, bigints, undefined-in-payload: hostile shapes are rejected.
  throw new TrimError();
}

function trimCollection(raw: unknown, cap: number, state: { truncated: boolean }): unknown[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new TrimError();
  if (raw.length > cap) {
    state.truncated = true;
    return raw.slice(0, cap);
  }
  return raw;
}

const refuse = (code: DelegationFindingsRefusalCode, message: string, extra: Record<string, number> = {}): DelegationFindingsParse => {
  emitDelegationAuditEvent("sdlc.delegation.findings_refused", { code, ...extra });
  return { ok: false, code, message };
};

export function parseDelegationFindings(raw: unknown): DelegationFindingsParse {
  if (!delegationEnabled()) return refuse("disabled", DISABLED_MESSAGE);
  if (!isPlainObject(raw)) return refuse("invalid", INVALID_MESSAGE);
  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    // Cyclic, BigInt or otherwise unserializable input is hostile, never truncated.
    return refuse("invalid", INVALID_MESSAGE);
  }
  const rawBytes = Buffer.byteLength(serialized);
  if (rawBytes > DELEGATION_RAW_MAX_BYTES) return refuse("oversized", OVERSIZED_MESSAGE, { rawBytes });
  const state = { truncated: false };
  let trimmed: unknown;
  try {
    trimmed = {
      findings: trimNode(trimCollection(raw.findings, DELEGATION_FINDINGS_MAX, state), "findings", 0, state),
      risks: trimNode(trimCollection(raw.risks, DELEGATION_RISKS_MAX, state), "risks", 0, state),
      evidence: trimNode(trimCollection(raw.evidence, DELEGATION_EVIDENCE_MAX, state), "evidence", 0, state),
    };
  } catch {
    return refuse("invalid", INVALID_MESSAGE);
  }
  const parsed = delegationFindingsSchema.safeParse(trimmed);
  if (!parsed.success) {
    // Fixed message only: zod issue text can echo raw request values.
    return refuse("invalid", INVALID_MESSAGE, { issues: parsed.error.issues.length });
  }
  emitDelegationAuditEvent("sdlc.delegation.findings_accepted", {
    findings: parsed.data.findings.length,
    risks: parsed.data.risks.length,
    evidence: parsed.data.evidence.length,
    rawBytes,
    truncated: state.truncated,
  });
  return { ok: true, value: parsed.data, truncated: state.truncated };
}

/**
 * The child's tool principal: exactly the orchestrator's `{agentId, source}` shape with
 * source `"ai"`. Grants are never inherited from the parent — per-rank default-deny gates
 * authorize each call (plan §7 T-1).
 */
export function delegationToolPrincipal(agentId: number): ToolExecutionContext["principal"] {
  if (!Number.isSafeInteger(agentId) || agentId <= 0) {
    throw new TypeError("delegationToolPrincipal requires a positive safe-integer agent id");
  }
  return { agentId, source: "ai" };
}

/**
 * Assembles the full server-side execution context around the child principal.
 * `toolRoot` must be an absolute, server-configured path — it never comes from tool
 * arguments; request/correlation ids are bounded and control-character-free.
 */
export function delegationToolContext(input: {
  agentId: number;
  requestId: string;
  correlationId: string;
  toolRoot: string;
  signal?: AbortSignal;
}): ToolExecutionContext {
  if (!input
    || typeof input.requestId !== "string" || !ID_PATTERN.test(input.requestId)
    || typeof input.correlationId !== "string" || !ID_PATTERN.test(input.correlationId)
    || typeof input.toolRoot !== "string" || !input.toolRoot.startsWith("/")
    || input.toolRoot.includes("\0") || input.toolRoot.length > TOOL_ROOT_MAX_CHARS) {
    throw new TypeError("delegationToolContext requires bounded ids and an absolute server-configured toolRoot");
  }
  return {
    principal: delegationToolPrincipal(input.agentId),
    requestId: input.requestId,
    correlationId: input.correlationId,
    toolRoot: input.toolRoot,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  };
}

/** Compile-time proof that the child principal flows into the unchanged orchestrator contract. */
const _principalShapeProof: ToolExecutionContext["principal"] = delegationToolPrincipal(1);
void _principalShapeProof;