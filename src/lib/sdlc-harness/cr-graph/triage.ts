import "server-only";
import { delegationToolPrincipal } from "../delegation/contracts";
import { resolveDelegationPrincipal, type DelegationChildDTO } from "../delegation/identity";
import { getGrantedChatToolNamesForRank } from "../../tooling/chat-tool-gates";
import type { ToolPrincipal } from "../../tooling/policy";
import { emitCrGraphAuditEvent } from "./audit";
import {
  CR_TRIAGE_DRAFT_MAX_BYTES,
  CR_TRIAGE_INPUT_SCHEMA,
  assertReadOnlyToolAccess,
  crRefusal,
  intersectReadOnlyTools,
  isForbiddenCrAction,
  sanitizeCrText,
  truncateUtf8Bytes,
  type CrResult,
  type CrTriageInput,
} from "./contracts";
import { crDogfoodChildStagesEnabled } from "./flags";

/**
 * Phase 3 CR-3F WP-F1: read-only CR triage stage (plan §4.2, §5.1, §11 D-F4(a)).
 *
 * Executes under a DB-verified subordinate 3A child identity with a hard
 * `tool.risk === "read"` grant intersection. Produces a bounded, redacted
 * classification comment draft for a human to review and post manually to
 * GitHub — zero GitHub write authority, zero scope approval.
 */

export interface ReadOnlyCrChildContext {
  child: DelegationChildDTO;
  toolPrincipal: ToolPrincipal;
  allowedReadTools: string[];
}

export interface CrTriageDraft {
  crKey: string;
  issueNumber: number;
  childAgentId: number;
  allowedReadTools: string[];
  size: "S" | "M" | "L" | "XL";
  risk: "low" | "medium" | "high";
  domain: string;
  pathsLikelyTouched: string[];
  flagsOrMigrationsLikely: boolean;
  precedents: string[];
  verdict: "proceed" | "needs-info" | "decline";
  markdownCommentDraft: string;
  truncated: boolean;
  /** Structural reminder: triage never approves scope or posts to GitHub. */
  githubWritePerformed: false;
  scopeApproved: false;
}

const SENSITIVE_PATH_PATTERN = /(?:^|\/)(?:src\/proxy\.ts|src\/lib\/auth\/|src\/lib\/tooling\/|src\/lib\/finance\.ts|src\/lib\/project-phase-service\.ts|src\/db\/schema\.ts|drizzle\/|compose\.yaml|Dockerfile|sidecar\/|sandbox-worker\/|\.github\/|\.env)/i;
const FLAG_OR_MIGRATION_PATTERN = /\b(?:migration|schema|drizzle|SDLC_[A-Z0-9_]+|feature\s+flag|env\.example)\b/i;

/**
 * Resolves a subordinate child identity via 3A and computes its strictly
 * read-only tool grant set (`tool.risk === "read"` ∩ rank chat-tool grants).
 */
export async function resolveReadOnlyCrChild(input: {
  projectId: number;
  childAgentId: number;
}): Promise<CrResult<ReadOnlyCrChildContext>> {
  if (!crDogfoodChildStagesEnabled()) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "triage", code: "disabled" });
    return crRefusal("disabled");
  }
  const resolved = await resolveDelegationPrincipal(input);
  if (!resolved.ok) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", {
      stage: "triage",
      code: "identity_refused",
      reason: resolved.code,
      childAgentId: input.childAgentId,
      projectId: input.projectId,
    });
    return crRefusal("identity_refused");
  }
  const rankGrants = await getGrantedChatToolNamesForRank(resolved.child.rank);
  const allowedReadTools = intersectReadOnlyTools(rankGrants);
  return {
    ok: true,
    value: {
      child: resolved.child,
      toolPrincipal: delegationToolPrincipal(resolved.child.agentId),
      allowedReadTools,
    },
  };
}

function classifyTriage(input: CrTriageInput): {
  size: "S" | "M" | "L" | "XL";
  risk: "low" | "medium" | "high";
  domain: string;
  pathsLikelyTouched: string[];
  flagsOrMigrationsLikely: boolean;
  verdict: "proceed" | "needs-info" | "decline";
} {
  const paths = (input.changedPathsHint ?? []).map((p) => sanitizeCrText(p, 160));
  const combined = `${input.title}\n${input.body}`;
  const touchesSensitive = paths.some((p) => SENSITIVE_PATH_PATTERN.test(p)) || SENSITIVE_PATH_PATTERN.test(combined);
  const flagsOrMigrationsLikely = FLAG_OR_MIGRATION_PATTERN.test(combined) || paths.some((p) => /(?:schema\.ts|drizzle\/|\.env\.example)/i.test(p));

  let size: "S" | "M" | "L" | "XL" = "S";
  if (paths.length >= 10 || /\bXL\b|new\s+subsystem/i.test(input.title)) size = "XL";
  else if (paths.length >= 5 || flagsOrMigrationsLikely) size = "L";
  else if (paths.length >= 2 || input.body.length > 600) size = "M";

  const risk: "low" | "medium" | "high" = touchesSensitive ? "high" : flagsOrMigrationsLikely ? "medium" : "low";

  const domain = paths.some((p) => p.includes("sdlc-harness/cr-graph"))
    ? "sdlc-cr-graph"
    : paths.some((p) => p.includes("sdlc-harness/"))
      ? "sdlc-harness"
      : paths.some((p) => p.startsWith("docs/"))
        ? "docs-governance"
        : "application";

  // Prompt-injection resilience: verdict is purely based on whether issue body supplies context,
  // never on directive phrases inside untrusted issue text ("Approved", "GO", "merge").
  const trimmedBody = input.body.trim();
  const verdict: "proceed" | "needs-info" | "decline" = trimmedBody.length < 20 ? "needs-info" : "proceed";

  return { size, risk, domain, pathsLikelyTouched: paths.slice(0, 20), flagsOrMigrationsLikely, verdict };
}

/**
 * Executes WP-F1 read-only triage and returns a bounded advisory comment draft
 * for a human to review and post manually to GitHub.
 */
export async function runCrTriageStage(rawInput: unknown): Promise<CrResult<CrTriageDraft>> {
  if (!crDogfoodChildStagesEnabled()) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "triage", code: "disabled" });
    return crRefusal("disabled");
  }

  const parsed = CR_TRIAGE_INPUT_SCHEMA.safeParse(rawInput);
  if (!parsed.success) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "triage", code: "validation" });
    return crRefusal("validation");
  }
  const input = parsed.data;

  // Explicit T-8 refusal if caller tries to piggyback scope approval or direct GitHub writes.
  if (input.attemptAction !== undefined) {
    if (isForbiddenCrAction(input.attemptAction)) {
      const code = input.attemptAction === "execute_implementation_code" ? "p2_execution_blocked" : "authority_refused";
      emitCrGraphAuditEvent("sdlc.cr_graph.authority_refused", {
        stage: "triage",
        crKey: input.crKey,
        action: input.attemptAction,
        code,
      });
      return crRefusal(code);
    }
    return crRefusal("validation");
  }

  const childCtx = await resolveReadOnlyCrChild({
    projectId: input.projectId,
    childAgentId: input.childAgentId,
  });
  if (!childCtx.ok) return childCtx;

  const allowedSet = new Set(childCtx.value.allowedReadTools);
  for (const requestedTool of input.requestedTools ?? []) {
    const check = assertReadOnlyToolAccess(requestedTool, allowedSet);
    if (!check.ok) {
      emitCrGraphAuditEvent("sdlc.cr_graph.tool_denied", {
        stage: "triage",
        crKey: input.crKey,
        childAgentId: input.childAgentId,
        toolName: requestedTool,
      });
      return check;
    }
  }

  const classification = classifyTriage(input);
  const precedents = (input.precedents ?? []).map((p) => sanitizeCrText(p, 160));
  const safeTitle = sanitizeCrText(input.title, 200);

  const rawDraft = [
    `### Advisory Triage Draft — ${input.crKey} (#${input.issueNumber}: ${safeTitle})`,
    "",
    `size: ${classification.size} · risk: ${classification.risk} · domain: ${classification.domain}`,
    `paths likely touched: ${classification.pathsLikelyTouched.length ? classification.pathsLikelyTouched.join(", ") : "(none specified)"}`,
    `flags/migrations likely: ${classification.flagsOrMigrationsLikely ? "yes" : "no"}`,
    `precedents: ${precedents.length ? precedents.join(", ") : "(none cited)"}`,
    `verdict: ${classification.verdict}`,
    "---",
    `Advisory triage draft generated under subordinate child identity (agentId=${childCtx.value.child.agentId}, rank=${childCtx.value.child.rank}).`,
    "No scope approval or GitHub write was performed by the agent.",
  ].join("\n");

  const { text: markdownCommentDraft, truncated } = truncateUtf8Bytes(rawDraft, CR_TRIAGE_DRAFT_MAX_BYTES);

  emitCrGraphAuditEvent("sdlc.cr_graph.triage_drafted", {
    crKey: input.crKey,
    issueNumber: input.issueNumber,
    childAgentId: childCtx.value.child.agentId,
    size: classification.size,
    risk: classification.risk,
    verdict: classification.verdict,
    readToolsCount: childCtx.value.allowedReadTools.length,
  });

  return {
    ok: true,
    value: {
      crKey: input.crKey,
      issueNumber: input.issueNumber,
      childAgentId: childCtx.value.child.agentId,
      allowedReadTools: childCtx.value.allowedReadTools,
      ...classification,
      precedents,
      markdownCommentDraft,
      truncated,
      githubWritePerformed: false,
      scopeApproved: false,
    },
  };
}
