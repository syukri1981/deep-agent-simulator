import "server-only";
import { z } from "zod";
import { TOOLS } from "../../tooling/registry";
import { redactMemory } from "../versioned";

/**
 * Phase 3 CR-3F shared contracts (plan §4.4, §5.2, §6.2, §6.3).
 *
 * Pure server-only schemas, closed refusal codes, forbidden-action enumeration,
 * and read-only tool filtering over the frozen 21-tool registry.
 * Zero DB imports, zero child_process/spawn imports, zero outbound calls.
 */

export const CR_STAGES = [
  "intake",
  "triage",
  "needs_info",
  "plan",
  "plan_approval",
  "implementing",
  "verifying",
  "escalated_human",
  "human_review",
  "merged_observed",
  "released_observed",
  "completed_observed",
  "declined",
  "rolled_back_observed",
] as const;

export type CrStage = (typeof CR_STAGES)[number];

export const CR_FORBIDDEN_ACTIONS = [
  "self_approve_plan",
  "approve_scope",
  "merge_pr",
  "approve_pr",
  "release",
  "accept_risk",
  "flip_flag",
  "close_issue",
  "write_phase_status",
  "direct_github_write",
  "execute_implementation_code",
] as const;

export type CrForbiddenAction = (typeof CR_FORBIDDEN_ACTIONS)[number];

export const CR_VERIFY_REQUIRED_CHECKS = [
  "npm_ci",
  "typecheck",
  "lint",
  "skills_sync",
  "test",
  "build",
  "migrate_scratch",
  "health_tool",
  "boot_smoke",
] as const;

export type CrVerifyCheckId = (typeof CR_VERIFY_REQUIRED_CHECKS)[number];

export const CR_VERIFY_MAX_REPAIRS = 3;
export const CR_TRIAGE_DRAFT_MAX_BYTES = 4_096;
export const CR_EVIDENCE_SUMMARY_MAX_BYTES = 16_384;
export const CR_REFUSAL_MAX_CHARS = 300;
export const CR_SHA40_PATTERN = /^[a-f0-9]{40}$/;
export const CR_SHA256_PATTERN = /^[a-f0-9]{64}$/;
export const CR_KEY_PATTERN = /^cr-[1-9][0-9]{0,9}$/;

const FORBIDDEN_CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

export type CrRefusalCode =
  | "disabled"
  | "validation"
  | "identity_refused"
  | "write_tool_denied"
  | "authority_refused"
  | "p2_execution_blocked"
  | "invalid_versioning_path"
  | "overwrite_refused"
  | "missing_draft_status"
  | "missing_human_approval"
  | "stale_plan_digest"
  | "incomplete_evidence"
  | "repair_cap_exceeded"
  | "invalid_stage_transition";

export type CrResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: CrRefusalCode; message: string };

const REFUSAL_MESSAGES: Record<CrRefusalCode, string> = {
  disabled: "CR dogfooding is disabled.",
  validation: "Invalid CR workflow input.",
  identity_refused: "Subordinate child identity could not be resolved.",
  write_tool_denied: "Read-only CR stage cannot access write or destructive tools.",
  authority_refused: "Autonomous governance authority is forbidden; a human must perform this action.",
  p2_execution_blocked: "Autonomous implementation code execution is blocked until a separate P-2 sandbox CR is approved.",
  invalid_versioning_path: "Target path violates docs/document-versioning.md naming or folder constraints.",
  overwrite_refused: "Target stamped document already exists; committed or existing stamped artifacts are immutable.",
  missing_draft_status: "Plan or ADR drafts must declare Status: draft and must not include issue-closing keywords.",
  missing_human_approval: "Explicit human Plan Approval is required before entering implementation.",
  stale_plan_digest: "Plan digest changed after human approval; a fresh human approval is required.",
  incomplete_evidence: "Verification evidence is missing one or more required §8 clean-checkout checks.",
  repair_cap_exceeded: "Verification repair cap (3) exceeded; escalated to human intervention.",
  invalid_stage_transition: "Requested CR stage transition is not allowed from the current stage.",
};

export function crRefusal<T = never>(code: CrRefusalCode): CrResult<T> {
  return { ok: false, code, message: REFUSAL_MESSAGES[code].slice(0, CR_REFUSAL_MAX_CHARS) };
}

export function isForbiddenCrAction(value: unknown): value is CrForbiddenAction {
  return typeof value === "string" && (CR_FORBIDDEN_ACTIONS as readonly string[]).includes(value);
}

/**
 * Hard structural read-only tool filter over the frozen 21-tool registry (D-F4(a)).
 * Even if an operator grants a write or destructive tool in `chat_tool_gates`,
 * read-only CR stages (WP-F1 triage and WP-F3 verify) can never see or invoke it.
 */
const READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set(
  TOOLS.filter((tool) => tool.risk === "read").map((tool) => tool.name),
);

export function listReadOnlyRegistryToolNames(): string[] {
  return [...READ_ONLY_TOOL_NAMES].sort();
}

export function intersectReadOnlyTools(grantedForRank: Iterable<string>): string[] {
  const out: string[] = [];
  for (const name of grantedForRank) {
    if (READ_ONLY_TOOL_NAMES.has(name) && !out.includes(name)) out.push(name);
  }
  return out.sort();
}

export function assertReadOnlyToolAccess(
  toolName: string,
  allowedReadTools: ReadonlySet<string>,
): CrResult<string> {
  if (typeof toolName !== "string" || !READ_ONLY_TOOL_NAMES.has(toolName) || !allowedReadTools.has(toolName)) {
    return crRefusal("write_tool_denied");
  }
  return { ok: true, value: toolName };
}

export function hasControlChars(value: string): boolean {
  return FORBIDDEN_CONTROL.test(value);
}

export function truncateUtf8Bytes(input: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(input, "utf8");
  if (buf.byteLength <= maxBytes) return { text: input, truncated: false };
  let end = maxBytes;
  // Walk back from UTF-8 continuation bytes so we never split a multi-byte rune.
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return { text: buf.subarray(0, end).toString("utf8"), truncated: true };
}

export function sanitizeCrText(raw: string, maxChars: number): string {
  return redactMemory(raw).replace(/\r\n/g, "\n").slice(0, maxChars);
}

export const CR_TRIAGE_INPUT_SCHEMA = z.object({
  crKey: z.string().regex(CR_KEY_PATTERN),
  issueNumber: z.number().int().positive().max(1_000_000_000),
  projectId: z.number().int().positive(),
  childAgentId: z.number().int().positive(),
  title: z.string().min(1).max(300).refine((s) => !FORBIDDEN_CONTROL.test(s)),
  body: z.string().max(32_768).refine((s) => !FORBIDDEN_CONTROL.test(s)),
  changedPathsHint: z.array(z.string().min(1).max(200).refine((s) => !FORBIDDEN_CONTROL.test(s))).max(50).optional(),
  precedents: z.array(z.string().min(1).max(200).refine((s) => !FORBIDDEN_CONTROL.test(s))).max(10).optional(),
  requestedTools: z.array(z.string().min(1).max(100)).max(25).optional(),
  attemptAction: z.string().max(100).optional(),
}).strict();

export type CrTriageInput = z.infer<typeof CR_TRIAGE_INPUT_SCHEMA>;
