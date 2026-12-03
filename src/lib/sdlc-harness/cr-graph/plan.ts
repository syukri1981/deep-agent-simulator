import "server-only";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { delegationToolPrincipal } from "../delegation/contracts";
import { resolveDelegationPrincipal } from "../delegation/identity";
import { submitToolRequest, type SubmitToolRequestInput, type ToolServiceResult } from "../../tooling/orchestrator";
import { emitCrGraphAuditEvent } from "./audit";
import {
  CR_KEY_PATTERN,
  crRefusal,
  hasControlChars,
  isForbiddenCrAction,
  type CrResult,
} from "./contracts";
import { crDogfoodChildStagesEnabled } from "./flags";

/**
 * Phase 3 CR-3F WP-F2: governed CR plan / ADR drafting stage (plan §4.4, §5.1, §6.3).
 *
 * Enforces `docs/document-versioning.md` §1 & §3 naming and immutability rules,
 * validates `Status: draft` and absence of closing keywords, and queues a
 * governed `files.create` request through the unchanged tool orchestrator
 * (`approval: "required"`, never `direct: true`).
 *
 * Drafting a file on a branch NEVER constitutes human Plan Approval.
 */

export const CR_PLAN_BODY_MAX_BYTES = 262_144;

const PLAN_PATH_PATTERN = /^docs\/change-requests\/(\d{8}T\d{6}Z)-([a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?)\.md$/;
const ADR_PATH_PATTERN = /^docs\/adr\/(\d{8}T\d{6}Z)-adr-(\d{4})-([a-z0-9](?:[a-z0-9-]{0,49}[a-z0-9])?)\.md$/;
const EMBEDDED_DATE_PATTERN = /(?:19|20)\d{6}/;
const CLOSING_KEYWORD_PATTERN = /\b(?:closes|fixes|resolves)\s+#[0-9]+\b/i;

export interface ValidatedCrDraftPath {
  kind: "cr_plan" | "adr";
  path: string;
  stamp: string;
  slug: string;
}

export interface CrPlanDraftResult {
  crKey: string;
  kind: "cr_plan" | "adr";
  targetPath: string;
  stamp: string;
  planSha256: string;
  toolRequestId: string;
  toolRequestStatus: string;
  requiresHumanFileApproval: true;
  /** Drafting a plan file never approves the plan (human gate #2 is separate). */
  planApproved: false;
}

const CR_PLAN_DRAFT_INPUT_SCHEMA = z.object({
  crKey: z.string().regex(CR_KEY_PATTERN),
  projectId: z.number().int().positive(),
  childAgentId: z.number().int().positive(),
  targetPath: z.string().min(1).max(240),
  content: z.string().min(1).max(CR_PLAN_BODY_MAX_BYTES),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/),
  attemptAction: z.string().max(100).optional(),
}).strict();

function isValidUtcStamp(stamp: string): boolean {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || min > 59 || sec > 59) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day, hour, min, sec));
  return (
    parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day
  );
}

/** Validates a candidate plan or ADR path against `docs/document-versioning.md` §1 & §3. */
export function validateCrDraftPath(targetPath: string): CrResult<ValidatedCrDraftPath> {
  if (
    typeof targetPath !== "string"
    || targetPath.length === 0
    || targetPath.includes("\0")
    || targetPath.includes("\\")
    || targetPath.includes("..")
    || targetPath.startsWith("/")
    || hasControlChars(targetPath)
  ) {
    return crRefusal("invalid_versioning_path");
  }

  const planMatch = PLAN_PATH_PATTERN.exec(targetPath);
  if (planMatch) {
    const [, stamp, slug] = planMatch;
    if (!isValidUtcStamp(stamp) || EMBEDDED_DATE_PATTERN.test(slug)) {
      return crRefusal("invalid_versioning_path");
    }
    return { ok: true, value: { kind: "cr_plan", path: targetPath, stamp, slug } };
  }

  const adrMatch = ADR_PATH_PATTERN.exec(targetPath);
  if (adrMatch) {
    const [, stamp, , slug] = adrMatch;
    if (!isValidUtcStamp(stamp) || EMBEDDED_DATE_PATTERN.test(slug)) {
      return crRefusal("invalid_versioning_path");
    }
    return { ok: true, value: { kind: "adr", path: targetPath, stamp, slug } };
  }

  return crRefusal("invalid_versioning_path");
}

/** Validates required `Version / Status: draft / Supersedes` header and absence of closing keywords. */
export function validateCrDraftBody(content: string, expectedStamp: string): CrResult<true> {
  if (
    typeof content !== "string"
    || content.trim().length === 0
    || Buffer.byteLength(content, "utf8") > CR_PLAN_BODY_MAX_BYTES
    || hasControlChars(content)
  ) {
    return crRefusal("validation");
  }
  if (CLOSING_KEYWORD_PATTERN.test(content)) {
    return crRefusal("missing_draft_status");
  }
  const headerSlice = content.slice(0, 2_000);
  const hasVersion = new RegExp(`^Version:\\s*${expectedStamp}\\b`, "m").test(headerSlice);
  const hasDraftStatus = /^Status:\s*draft\b/im.test(headerSlice);
  const hasApprovedStatus = /^Status:\s*approved\b/im.test(headerSlice);
  const hasSupersedes = /^Supersedes:\s*\S+/m.test(headerSlice);
  if (!hasVersion || !hasDraftStatus || hasApprovedStatus || !hasSupersedes) {
    return crRefusal("missing_draft_status");
  }
  return { ok: true, value: true };
}

function pathAlreadyExists(targetPath: string, opts?: { existingPaths?: ReadonlySet<string>; toolRoot?: string }): boolean {
  if (opts?.existingPaths?.has(targetPath)) return true;
  const root = path.resolve(opts?.toolRoot ?? process.env.TOOLSPACE_ROOT ?? process.cwd());
  const resolved = path.resolve(root, targetPath);
  if (!resolved.startsWith(`${root}${path.sep}`)) return true; // fail closed on escape
  return existsSync(resolved);
}

/**
 * Validates and queues a governed `files.create` tool request for a new stamped
 * plan or ADR draft on a working branch.
 */
export async function draftCrPlanDocument(
  rawInput: unknown,
  opts?: {
    existingPaths?: ReadonlySet<string>;
    toolRoot?: string;
    submitTool?: (input: SubmitToolRequestInput) => Promise<ToolServiceResult>;
  },
): Promise<CrResult<CrPlanDraftResult>> {
  if (!crDogfoodChildStagesEnabled()) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "plan", code: "disabled" });
    return crRefusal("disabled");
  }

  const parsed = CR_PLAN_DRAFT_INPUT_SCHEMA.safeParse(rawInput);
  if (!parsed.success) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "plan", code: "validation" });
    return crRefusal("validation");
  }
  const input = parsed.data;

  if (input.attemptAction !== undefined) {
    if (isForbiddenCrAction(input.attemptAction)) {
      const code = input.attemptAction === "execute_implementation_code" ? "p2_execution_blocked" : "authority_refused";
      emitCrGraphAuditEvent("sdlc.cr_graph.authority_refused", {
        stage: "plan",
        crKey: input.crKey,
        action: input.attemptAction,
        code,
      });
      return crRefusal(code);
    }
    return crRefusal("validation");
  }

  const validPath = validateCrDraftPath(input.targetPath);
  if (!validPath.ok) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "plan", crKey: input.crKey, code: validPath.code });
    return validPath;
  }

  const validBody = validateCrDraftBody(input.content, validPath.value.stamp);
  if (!validBody.ok) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "plan", crKey: input.crKey, code: validBody.code });
    return validBody;
  }

  if (pathAlreadyExists(validPath.value.path, opts)) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", { stage: "plan", crKey: input.crKey, code: "overwrite_refused" });
    return crRefusal("overwrite_refused");
  }

  const resolvedChild = await resolveDelegationPrincipal({
    projectId: input.projectId,
    childAgentId: input.childAgentId,
  });
  if (!resolvedChild.ok) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", {
      stage: "plan",
      crKey: input.crKey,
      code: "identity_refused",
      reason: resolvedChild.code,
    });
    return crRefusal("identity_refused");
  }

  const planSha256 = createHash("sha256").update(input.content, "utf8").digest("hex");
  const submit = opts?.submitTool ?? submitToolRequest;

  const submitted = await submit({
    toolName: "files.create",
    toolVersion: 1,
    arguments: {
      path: validPath.value.path,
      content: input.content,
    },
    principal: delegationToolPrincipal(resolvedChild.child.agentId),
    source: "ai",
    idempotencyKey: input.idempotencyKey,
  });

  if (!submitted.ok) {
    emitCrGraphAuditEvent("sdlc.cr_graph.stage_refused", {
      stage: "plan",
      crKey: input.crKey,
      code: "validation",
      statusCode: submitted.statusCode ?? null,
    });
    return crRefusal("validation");
  }

  emitCrGraphAuditEvent("sdlc.cr_graph.plan_drafted", {
    crKey: input.crKey,
    kind: validPath.value.kind,
    stamp: validPath.value.stamp,
    planSha256,
    toolRequestId: submitted.data.requestId,
    status: submitted.data.status,
  });

  return {
    ok: true,
    value: {
      crKey: input.crKey,
      kind: validPath.value.kind,
      targetPath: validPath.value.path,
      stamp: validPath.value.stamp,
      planSha256,
      toolRequestId: submitted.data.requestId,
      toolRequestStatus: submitted.data.status,
      requiresHumanFileApproval: true,
      planApproved: false,
    },
  };
}
