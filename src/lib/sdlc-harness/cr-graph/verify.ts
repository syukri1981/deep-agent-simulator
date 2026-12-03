import "server-only";
import { z } from "zod";
import { emitCrGraphAuditEvent } from "./audit";
import {
  CR_EVIDENCE_SUMMARY_MAX_BYTES,
  CR_KEY_PATTERN,
  CR_SHA40_PATTERN,
  CR_VERIFY_MAX_REPAIRS,
  CR_VERIFY_REQUIRED_CHECKS,
  assertReadOnlyToolAccess,
  crRefusal,
  hasControlChars,
  sanitizeCrText,
  truncateUtf8Bytes,
  type CrResult,
  type CrVerifyCheckId,
} from "./contracts";
import { crDogfoodChildStagesEnabled } from "./flags";
import { resolveReadOnlyCrChild } from "./triage";

/**
 * Phase 3 CR-3F WP-F3: spawn-free read-only verification-evidence stage
 * (plan §4.4, §5.1, §6.1, §11 D-F8(a)).
 *
 * Strictly zero `child_process`/spawn/shell imports (master §8.6). Consumes
 * structured clean-checkout command results from CI or an external CLI runner
 * (`scripts/qa-cr-verify.mjs`), enforces the frozen 9-check §8 manifest, masks
 * secrets, caps evidence size, and enforces the server-derived repair cap (≤3)
 * before escalating fail-closed to `escalated_human`.
 */

const CHECK_RESULT_SCHEMA = z.object({
  id: z.enum(CR_VERIFY_REQUIRED_CHECKS),
  status: z.enum(["pass", "fail"]),
  exitCode: z.number().int().min(0).max(255),
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
  summary: z.string().max(1_000).refine((s) => !hasControlChars(s)).optional(),
}).strict();

const CR_VERIFY_INPUT_SCHEMA = z.object({
  crKey: z.string().regex(CR_KEY_PATTERN),
  projectId: z.number().int().positive(),
  childAgentId: z.number().int().positive(),
  prHeadSha: z.string().regex(CR_SHA40_PATTERN),
  checks: z.array(CHECK_RESULT_SCHEMA).min(1).max(CR_VERIFY_REQUIRED_CHECKS.length),
  requestedTools: z.array(z.string().min(1).max(100)).max(25).optional(),
  /** Client-supplied values are explicitly ignored; server ledger count governs. */
  clientClaimedRepairsUsed: z.number().int().min(0).max(100).optional(),
}).strict();

export interface CrVerifyCheckSummary {
  id: CrVerifyCheckId;
  passed: boolean;
  exitCode: number;
  durationMs: number | null;
  summary: string;
}

export interface CrVerificationEvidenceBundle {
  crKey: string;
  prHeadSha: string;
  childAgentId: number;
  allowedReadTools: string[];
  verdict: "passed" | "failed";
  nextStage: "human_review" | "implementing";
  repairsUsed: number;
  remainingRepairs: number;
  failedCheckIds: CrVerifyCheckId[];
  checks: CrVerifyCheckSummary[];
  markdownEvidence: string;
  truncated: boolean;
}

/**
 * Evaluates a structured §8 verification evidence bundle under a read-only
 * subordinate 3A child identity.
 *
 * `serverDerivedPriorFailures` MUST come from the append-only ledger (or `0` on
 * first run) and NEVER from untrusted caller input.
 */
export async function evaluateCrVerificationEvidence(
  rawInput: unknown,
  opts: { serverDerivedPriorFailures: number },
): Promise<CrResult<CrVerificationEvidenceBundle>> {
  if (!crDogfoodChildStagesEnabled()) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "verify", code: "disabled" });
    return crRefusal("disabled");
  }

  if (
    !opts
    || typeof opts.serverDerivedPriorFailures !== "number"
    || !Number.isSafeInteger(opts.serverDerivedPriorFailures)
    || opts.serverDerivedPriorFailures < 0
  ) {
    return crRefusal("validation");
  }

  const parsed = CR_VERIFY_INPUT_SCHEMA.safeParse(rawInput);
  if (!parsed.success) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "verify", code: "validation" });
    return crRefusal("validation");
  }
  const input = parsed.data;

  // Enforce server-derived repair cap BEFORE inspecting new output.
  if (opts.serverDerivedPriorFailures >= CR_VERIFY_MAX_REPAIRS) {
    emitCrGraphAuditEvent("sdlc.cr_graph.escalated_human", {
      crKey: input.crKey,
      prHeadSha: input.prHeadSha,
      repairsUsed: opts.serverDerivedPriorFailures,
      reason: "repair_cap_exceeded",
    });
    return crRefusal("repair_cap_exceeded");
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
        stage: "verify",
        crKey: input.crKey,
        childAgentId: input.childAgentId,
        toolName: requestedTool,
      });
      return check;
    }
  }

  // Enforce complete frozen §8 check manifest — no check may be omitted or duplicated.
  const byId = new Map<CrVerifyCheckId, z.infer<typeof CHECK_RESULT_SCHEMA>>();
  for (const item of input.checks) {
    if (byId.has(item.id)) {
      emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", {
        stage: "verify",
        crKey: input.crKey,
        code: "incomplete_evidence",
      });
      return crRefusal("incomplete_evidence");
    }
    byId.set(item.id, item);
  }
  for (const requiredId of CR_VERIFY_REQUIRED_CHECKS) {
    if (!byId.has(requiredId)) {
      emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", {
        stage: "verify",
        crKey: input.crKey,
        code: "incomplete_evidence",
        missingCheck: requiredId,
      });
      return crRefusal("incomplete_evidence");
    }
  }

  // Verdict depends strictly on structured status + exitCode === 0, never free-text output.
  const orderedChecks: CrVerifyCheckSummary[] = CR_VERIFY_REQUIRED_CHECKS.map((id) => {
    const item = byId.get(id)!;
    const passed = item.status === "pass" && item.exitCode === 0;
    return {
      id,
      passed,
      exitCode: item.exitCode,
      durationMs: item.durationMs ?? null,
      summary: sanitizeCrText(item.summary ?? "", 300),
    };
  });

  const failedCheckIds = orderedChecks.filter((c) => !c.passed).map((c) => c.id);
  const allPassed = failedCheckIds.length === 0;
  const repairsUsed = allPassed ? opts.serverDerivedPriorFailures : opts.serverDerivedPriorFailures + 1;

  const lines = [
    `### Verification Evidence Bundle — ${input.crKey} @ \`${input.prHeadSha}\``,
    "",
    "| Check | Result | Exit | Summary |",
    "| :--- | :--- | ---: | :--- |",
    ...orderedChecks.map((c) => {
      const safeCell = c.summary.replace(/\|/g, "\\|").replace(/\n/g, " ");
      return `| \`${c.id}\` | ${c.passed ? "PASS" : "FAIL"} | ${c.exitCode} | ${safeCell || "—"} |`;
    }),
    "",
    `Verdict: **${allPassed ? "PASS" : "FAIL"}** · Repairs used: \`${repairsUsed}/${CR_VERIFY_MAX_REPAIRS}\` · Reviewer child agent: \`${childCtx.value.child.agentId}\`.`,
    "Advisory evidence bundle only — human security review and PR merge remain required.",
  ].join("\n");

  const { text: markdownEvidence, truncated } = truncateUtf8Bytes(lines, CR_EVIDENCE_SUMMARY_MAX_BYTES);

  emitCrGraphAuditEvent(allPassed ? "sdlc.cr_graph.verification_passed" : "sdlc.cr_graph.verification_failed", {
    crKey: input.crKey,
    prHeadSha: input.prHeadSha,
    repairsUsed,
    failedCount: failedCheckIds.length,
  });

  return {
    ok: true,
    value: {
      crKey: input.crKey,
      prHeadSha: input.prHeadSha,
      childAgentId: childCtx.value.child.agentId,
      allowedReadTools: childCtx.value.allowedReadTools,
      verdict: allPassed ? "passed" : "failed",
      nextStage: allPassed ? "human_review" : "implementing",
      repairsUsed,
      remainingRepairs: Math.max(0, CR_VERIFY_MAX_REPAIRS - repairsUsed),
      failedCheckIds,
      checks: orderedChecks,
      markdownEvidence,
      truncated,
    },
  };
}
