import "server-only";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import {
  canonicalJson,
  sha256Hex,
  TOOL_TERMINAL_STATUSES,
  type ToolErrorCategory,
  type RegisteredToolEntry,
  type ToolRequestStatus,
  type ToolSource,
} from "./contracts";
import { TOOL_APPROVAL_MAX_TTL_MS, validateToolApprovalInput, resolveActiveToolApprover, commitApprovalTransition, type ToolApprovalDecisionInput } from "./approvals";
import { getTool, TOOLS } from "./registry";
import { decide, isKnownToolSource, type ToolPrincipal } from "./policy";
import { ToolExecutionError, safeExecutionFailure } from "./errors";
import {
  getToolRequest,
  getToolRequestByIdempotencyKey,
  insertToolRequest,
  toToolExecutionOutcome,
  transitionToolRequest,
  type ToolExecutionOutcomeDTO,
  type ToolExecutionRequestRow,
} from "./persistence";

const POLICY_VERSION = 1;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const approvalDecisionTails = new Map<string, Promise<void>>();
const DENIED_DATABASE_RESOURCES = new Set([
  "auth_users",
  "auth_sessions",
  "ai_models",
  "approval_requests",
  "remote_execution_jobs",
  "notification_log",
  "notifications",
  "audit_runs",
  "audit_archive_marks",
  "ai_calls",
  "tool_execution_requests",
  "tool_approvals",
  "tool_execution_events",
]);

/**
 * Server-asserted request data. The harness service does not authenticate callers or
 * decide who may claim a principal/source; only pass identity from a trusted ingress.
 */
export interface SubmitToolRequestInput {
  toolName: string;
  toolVersion: number;
  arguments: unknown;
  principal: ToolPrincipal;
  source: ToolSource;
  idempotencyKey: string;
  /**
   * Set only by a trusted server boundary that has already taken the human's decision — the
   * CEO's direct tool console in the office. A direct request keeps every validation, the
   * authorization predicate, the durable request row and the event trail; it only skips the
   * `awaiting_approval` queue, because the operator clicked the tool instead of being asked.
   */
  direct?: boolean;
}

/**
 * The CEO's direct path through the same orchestrator.
 *
 * Nothing here can be reached from the model or from a browser: `runDirectTool` resolves the
 * acting bot from the workspace and only the owner-CEO may use it, and the request is recorded
 * with `source: "system"` and its own event summary so the audit trail says it ran without
 * waiting for an approval decision.
 */
export async function submitDirectToolRequest(input: Omit<SubmitToolRequestInput, "direct">): Promise<ToolServiceResult> {
  return submitToolRequest({ ...input, direct: true });
}

/** Must be resolved by a trusted server boundary, never copied from client input. */
export interface AuthorizedToolPrincipal {
  agentId: number | null;
}

export type ToolServiceResult =
  | { ok: true; data: { requestId: string; status: ToolRequestStatus; requiresApproval?: true; result?: unknown } }
  | { ok: false; error: string; requestId?: string; statusCode?: 400 | 403 | 404 | 409 | 410 };

function isExcludedResourceRequest(toolName: string, args: unknown): boolean {
  const parts = toolName.split(".");
  if (parts[0] === "db" && parts.length >= 3 && DENIED_DATABASE_RESOURCES.has(parts[1])) return true;
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  if (!Object.prototype.hasOwnProperty.call(args, "resource")) return false;
  const resource = (args as Record<string, unknown>).resource;
  return typeof resource === "string" && DENIED_DATABASE_RESOURCES.has(resource);
}

function validateSubmissionEnvelope(input: SubmitToolRequestInput): string | null {
  if (!input || typeof input !== "object") return "Tool request is invalid.";
  // M1 includes two-level file names and three-level fixed DB names (db.projects.list).
  if (typeof input.toolName !== "string" || !/^[a-z]+(?:\.[a-z_]+){1,2}$/.test(input.toolName) || input.toolName.length < 3 || input.toolName.length > 40) {
    return "Tool name is invalid.";
  }
  if (!Number.isSafeInteger(input.toolVersion) || input.toolVersion < 1) return "Tool version is invalid.";
  if (!input.principal || typeof input.principal !== "object") return "Tool principal is invalid.";
  if (input.principal.agentId !== null && (!Number.isSafeInteger(input.principal.agentId) || input.principal.agentId < 1)) {
    return "Tool principal is invalid.";
  }
  if (!isKnownToolSource(input.principal.source) || !isKnownToolSource(input.source) || input.principal.source !== input.source) {
    return "Tool source is invalid.";
  }
  if (typeof input.idempotencyKey !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(input.idempotencyKey)) {
    return "Idempotency key is invalid.";
  }
  return null;
}

async function principalName(agentId: number | null): Promise<string | null> {
  if (agentId === null) return "System";
  const [agent] = await db
    .select({ name: s.agents.name, isRetired: s.agents.isRetired })
    .from(s.agents)
    .where(eq(s.agents.id, agentId))
    .limit(1);
  if (!agent || agent.isRetired) return null;
  return agent.name.trim().slice(0, 120) || "Agent";
}

function requestMatches(
  row: ToolExecutionRequestRow,
  input: SubmitToolRequestInput,
  argumentsHash: string,
): boolean {
  return row.toolName === input.toolName &&
    row.toolVersion === input.toolVersion &&
    row.argumentsHash === argumentsHash &&
    row.principalAgentId === input.principal.agentId &&
    row.principalSource === input.principal.source &&
    row.source === input.source;
}

function replayResult(row: ToolExecutionRequestRow, matches: boolean): ToolServiceResult {
  if (!matches) return { ok: false, error: "Idempotency key is already used for a different request.", statusCode: 409 };
  if (row.status === "succeeded") {
    return { ok: true, data: { requestId: row.requestId, status: row.status, ...(row.resultJson !== null ? { result: row.resultJson } : {}) } };
  }
  if (row.status === "awaiting_approval") {
    // Replayed from a previous turn (same tool, same arguments): the caller keeps the existing
    // request and must not deliver a second approval notice for it.
    return { ok: true, data: { requestId: row.requestId, status: row.status, requiresApproval: true } };
  }
  if (row.status === "received" || row.status === "approved" || row.status === "running") {
    return { ok: true, data: { requestId: row.requestId, status: row.status } };
  }
  return {
    ok: false,
    error: row.errorDetail ?? `This request is already ${row.status}.`,
    requestId: row.requestId,
    statusCode: row.status === "expired" ? 410 : 409,
  };
}

function toolContext(request: ToolExecutionRequestRow, principal: ToolPrincipal, signal: AbortSignal) {
  return {
    principal,
    requestId: request.requestId,
    correlationId: request.requestId,
    toolRoot: path.resolve(process.env.TOOLSPACE_ROOT || "/toolspace"),
    signal,
  };
}

async function runTool(
  request: ToolExecutionRequestRow,
  toolName: string,
  toolVersion: number,
  args: unknown,
  principal: ToolPrincipal,
): Promise<{ result?: unknown; failure?: { category: ToolErrorCategory; detail: string } }> {
  const tool = getTool(toolName, toolVersion);
  if (!tool) return { failure: { category: "denied", detail: "Tool version not found." } };
  // Re-check authorization immediately before execution: participation or rank may have changed
  // while the request was waiting for a human.
  const verdict = await authorizeOrRefuse(tool, args, principal);
  if (!verdict.ok) return { failure: { category: "denied", detail: verdict.reason } };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ToolExecutionError("timeout", "The tool exceeded its execution time limit."));
    }, tool.timeoutMs);
  });
  try {
    const execution = tool.execute(args, toolContext(request, principal, controller.signal));
    const value = await Promise.race([execution, timeout]);
    const serialized = JSON.stringify(value);
    if (typeof serialized !== "string") throw new ToolExecutionError("validation", "The tool returned a non-JSON result.");
    if (Buffer.byteLength(serialized, "utf8") > tool.maxResultBytes) {
      throw new ToolExecutionError("validation", `Tool result exceeds the ${tool.maxResultBytes}-byte limit.`);
    }
    return { result: JSON.parse(serialized) as unknown };
  } catch (error) {
    return { failure: safeExecutionFailure(error) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function executeRunningRequest(
  request: ToolExecutionRequestRow,
  toolName: string,
  toolVersion: number,
  args: unknown,
  principal: ToolPrincipal,
  actorId: number | null,
  actorNameSnapshot: string,
): Promise<ToolServiceResult> {
  const execution = await runTool(request, toolName, toolVersion, args, principal);
  const now = new Date();
  if (execution.failure) {
    const failed = await transitionToolRequest({
      requestId: request.requestId,
      expectedStatus: "running",
      toStatus: "failed",
      argumentsHash: request.argumentsHash,
      actorId,
      actorNameSnapshot,
      summary: `${toolName} failed (${execution.failure.category}).`,
      now,
      resultJson: null,
      errorCategory: execution.failure.category,
      errorDetail: execution.failure.detail,
      completedAt: now,
    });
    if (!failed) return { ok: false, error: "The request changed while the tool was running.", requestId: request.requestId, statusCode: 409 };
    return { ok: false, error: execution.failure.detail, requestId: request.requestId, statusCode: execution.failure.category === "denied" ? 403 : 400 };
  }
  const succeeded = await transitionToolRequest({
    requestId: request.requestId,
    expectedStatus: "running",
    toStatus: "succeeded",
    argumentsHash: request.argumentsHash,
    actorId,
    actorNameSnapshot,
    summary: `${toolName} completed successfully.`,
    now,
    resultJson: execution.result,
    errorCategory: null,
    errorDetail: null,
    completedAt: now,
  });
  if (!succeeded) return { ok: false, error: "The request changed while the tool was running.", requestId: request.requestId, statusCode: 409 };
  return { ok: true, data: { requestId: succeeded.requestId, status: succeeded.status, result: execution.result } };
}

async function markPendingDenied(
  request: ToolExecutionRequestRow,
  approver: { id: number; name: string } | null,
  reason: string,
): Promise<ToolServiceResult> {
  const now = new Date();
  const row = await transitionToolRequest({
    requestId: request.requestId,
    expectedStatus: "awaiting_approval",
    toStatus: "denied",
    argumentsHash: request.argumentsHash,
    actorId: approver?.id ?? request.principalAgentId,
    actorNameSnapshot: approver?.name ?? request.principalNameSnapshot,
    summary: `${request.toolName} approval denied.`,
    now,
    resultJson: null,
    errorCategory: "denied",
    errorDetail: reason,
    completedAt: now,
  });
  if (!row) {
    const current = await getToolRequest(request.requestId);
    return {
      ok: false,
      error: `Request already resolved — current state: ${current?.status ?? "unknown"}`,
      requestId: request.requestId,
      statusCode: 409,
    };
  }
  return { ok: false, error: reason, requestId: request.requestId, statusCode: 403 };
}

async function approvalTransitionFailure(requestId: string): Promise<ToolServiceResult> {
  const current = await getToolRequest(requestId).catch(() => null);
  if (current && current.status !== "awaiting_approval") {
    return {
      ok: false,
      error: `Request already resolved — current state: ${current.status}`,
      requestId,
      statusCode: 409,
    };
  }
  return { ok: false, error: "Approval could not be recorded safely. Please retry.", requestId, statusCode: 409 };
}

/**
 * Resolve a registered tool and re-validate its arguments on the server.
 *
 * `parseInput` is authoritative even when a provider already accepted the advertised schema, and
 * it is re-run at approval time so a stored payload cannot drift from the request's hash.
 */
export function validateRequestedTool(toolName: string, toolVersion: number, rawArguments: unknown):
  | { ok: true; tool: RegisteredToolEntry; args: unknown; argumentsHash: string }
  | { ok: false; error: string; statusCode: 400 | 403 | 404 | 409 } {
  if (isExcludedResourceRequest(toolName, rawArguments)) {
    return { ok: false, error: "Resource denied.", statusCode: 403 };
  }
  const toolByName = TOOLS.find((entry) => entry.name === toolName);
  if (!toolByName) return { ok: false, error: "Tool not found.", statusCode: 404 };
  const tool = getTool(toolName, toolVersion);
  if (!tool) return { ok: false, error: "Tool version not found.", statusCode: 409 };

  let args: unknown;
  try {
    args = tool.parseInput(rawArguments);
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith("Invalid argument")
      ? error.message.slice(0, 500)
      : "Invalid argument: request could not be validated.";
    return { ok: false, error: message, statusCode: 400 };
  }
  let canonical: string;
  try {
    canonical = canonicalJson(args);
  } catch {
    return { ok: false, error: "Invalid argument: request could not be canonicalised.", statusCode: 400 };
  }
  return { ok: true, tool, args, argumentsHash: sha256Hex(canonical) };
}

/**
 * Run a tool's optional authorization predicate. It is read-only, so a failure to answer is a
 * refusal rather than an execution.
 */
async function authorizeOrRefuse(
  tool: RegisteredToolEntry,
  args: unknown,
  principal: ToolPrincipal,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!tool.authorize) return { ok: true };
  try {
    return await tool.authorize(args, principal);
  } catch {
    return { ok: false, reason: "The requesting bot is not allowed to run this tool." };
  }
}

export async function submitToolRequest(input: SubmitToolRequestInput): Promise<ToolServiceResult> {
  if (process.env.TOOL_HARNESS_ENABLED !== "1") return { ok: false, error: "Tool harness disabled." };
  const envelopeError = validateSubmissionEnvelope(input);
  if (envelopeError) return { ok: false, error: envelopeError, statusCode: 400 };

  const validated = validateRequestedTool(input.toolName, input.toolVersion, input.arguments);
  if (!validated.ok) return { ok: false, error: validated.error, statusCode: validated.statusCode };
  const { tool, args } = validated;
  const { argumentsHash } = validated;
  const existing = await getToolRequestByIdempotencyKey(input.idempotencyKey).catch(() => null);
  if (existing) return replayResult(existing, requestMatches(existing, input, argumentsHash));

  const principalNameSnapshot = await principalName(input.principal.agentId).catch(() => null);
  if (principalNameSnapshot === null) return { ok: false, error: "The requesting bot is not active.", statusCode: 403 };
  const decision = decide(tool, input.principal, args);
  // Authorization is checked twice: here, so a request that could never succeed never occupies the
  // human queue, and again inside `runTool` immediately before execution. A refusal writes no
  // request row and no event — there is no request id to attach, and no human saw it.
  if (decision.allowed && tool.authorize) {
    const verdict = await authorizeOrRefuse(tool, args, input.principal);
    if (!verdict.ok) return { ok: false, error: verdict.reason, statusCode: 403 };
  }
  const now = new Date();
  const waitsForApproval = decision.requiresApproval && !input.direct;
  const initialStatus: ToolRequestStatus = !decision.allowed ? "denied" : waitsForApproval ? "awaiting_approval" : "received";
  let request: ToolExecutionRequestRow;
  try {
    request = await insertToolRequest({
      requestId: randomUUID(),
      toolName: tool.name,
      toolVersion: tool.version,
      argumentsJson: args as Record<string, unknown>,
      argumentsHash,
      principalAgentId: input.principal.agentId,
      principalNameSnapshot,
      principalSource: input.principal.source,
      source: input.source,
      idempotencyKey: input.idempotencyKey,
      status: initialStatus,
      policyVersion: POLICY_VERSION,
      ...(decision.allowed ? {} : { errorCategory: "denied" as const, errorDetail: decision.reason }),
      createdAt: now,
      updatedAt: now,
      ...(!decision.allowed ? { completedAt: now } : {}),
    });
  } catch {
    const raced = await getToolRequestByIdempotencyKey(input.idempotencyKey).catch(() => null);
    if (raced) return replayResult(raced, requestMatches(raced, input, argumentsHash));
    return { ok: false, error: "The tool request could not be recorded." };
  }

  if (!decision.allowed) return { ok: false, error: decision.reason, requestId: request.requestId, statusCode: 403 };
  if (waitsForApproval) {
    return { ok: true, data: { requestId: request.requestId, status: "awaiting_approval", requiresApproval: true } };
  }

  const running = await transitionToolRequest({
    requestId: request.requestId,
    expectedStatus: "received",
    toStatus: "running",
    argumentsHash,
    actorId: input.principal.agentId,
    actorNameSnapshot: principalNameSnapshot,
    summary: input.direct
      ? `${tool.name} started directly from the CEO tools console — no approval was requested.`
      : `${tool.name} started.`,
    now: new Date(),
  });
  if (!running) return { ok: false, error: "The tool request could not be started.", requestId: request.requestId, statusCode: 409 };
  request = running;
  return executeRunningRequest(request, tool.name, tool.version, args, input.principal, input.principal.agentId, principalNameSnapshot);
}

/** True when an idempotency key is already taken (by any request, including a finished one). */
export async function idempotencyKeyTaken(key: string): Promise<boolean> {
  return (await getToolRequestByIdempotencyKey(key).catch(() => null)) !== null;
}

export type PendingRevalidation =
  | { ok: true; tool: RegisteredToolEntry; args: unknown; argumentsHash: string; principal: ToolPrincipal }
  | { ok: false; error: string; denied: boolean };

/**
 * Re-check a pending request immediately before a human decision is applied (or re-sent).
 *
 * Everything is re-read from current rows: the tool registration, its version, the stored
 * arguments' hash, the current policy for the stored principal and the request's own state. If
 * anything was revoked or drifted, the answer is a refusal — never a best-effort execution.
 */
export async function revalidatePendingToolRequest(
  row: ToolExecutionRequestRow,
): Promise<PendingRevalidation> {
  if (row.status !== "awaiting_approval") {
    return { ok: false, error: `Request already resolved — current state: ${row.status}`, denied: false };
  }
  const validated = validateRequestedTool(row.toolName, row.toolVersion, row.argumentsJson);
  if (!validated.ok) return { ok: false, error: validated.error, denied: true };
  if (validated.argumentsHash !== row.argumentsHash) {
    return { ok: false, error: "Stored tool arguments no longer match their request hash.", denied: true };
  }
  const principal: ToolPrincipal = { agentId: row.principalAgentId, source: row.principalSource };
  const policy = decide(validated.tool, principal, validated.args);
  if (!policy.allowed || !policy.requiresApproval) {
    return { ok: false, error: policy.reason || "Current tool policy no longer allows this request.", denied: true };
  }
  return { ok: true, tool: validated.tool, args: validated.args, argumentsHash: validated.argumentsHash, principal };
}

async function withApprovalDecisionLock<T>(requestId: string, action: () => Promise<T>): Promise<T> {
  const previous = approvalDecisionTails.get(requestId);
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  approvalDecisionTails.set(requestId, current);
  if (previous) await previous;
  try {
    return await action();
  } finally {
    release();
    if (approvalDecisionTails.get(requestId) === current) approvalDecisionTails.delete(requestId);
  }
}

async function submitApprovalDecisionLocked(input: ToolApprovalDecisionInput): Promise<ToolServiceResult> {
  const inputError = validateToolApprovalInput(input);
  if (inputError) return { ok: false, error: inputError, statusCode: 400 };
  const request = await getToolRequest(input.requestId);
  if (!request) return { ok: false, error: "Tool request not found.", statusCode: 404 };
  if (request.status !== "awaiting_approval") {
    return { ok: false, error: `Request already resolved — current state: ${request.status}`, requestId: request.requestId, statusCode: 409 };
  }

  const approver = await resolveActiveToolApprover(input.authenticatedApprover);
  if (!approver) return { ok: false, error: "Only the active workspace owner-operator may approve tool requests.", requestId: request.requestId, statusCode: 403 };
  if (request.principalAgentId !== null && request.principalAgentId === approver.id) {
    return { ok: false, error: "A requester cannot approve its own tool request.", requestId: request.requestId, statusCode: 403 };
  }
  if (await principalName(request.principalAgentId).catch(() => null) === null) {
    return markPendingDenied(request, approver, "The requesting bot is no longer active.");
  }
  const now = new Date();
  const expiresAt = input.expiresAt;
  if (expiresAt.getTime() <= now.getTime()) {
    const expired = await commitApprovalTransition({
      request,
      decision: "expired",
      toStatus: "expired",
      tokenHash: input.tokenHash,
      argumentsHashAtDecision: input.argumentsHashAtDecision,
      approver,
      channelEvidence: input.channelEvidence,
      expiresAt,
      now,
    }).catch(() => null);
    if (!expired) return approvalTransitionFailure(request.requestId);
    return { ok: false, error: "Approval expired.", requestId: request.requestId, statusCode: 410 };
  }
  if (expiresAt.getTime() - now.getTime() > TOOL_APPROVAL_MAX_TTL_MS) {
    return { ok: false, error: "Approval expiry exceeds the 24-hour limit.", requestId: request.requestId, statusCode: 400 };
  }
  if (request.argumentsHash !== input.argumentsHashAtDecision.toLowerCase()) {
    return markPendingDenied(request, approver, "Approval does not match the stored arguments.");
  }
  const usedToken = await db
    .select({ id: s.toolApprovals.id })
    .from(s.toolApprovals)
    .where(eq(s.toolApprovals.tokenHash, input.tokenHash.toLowerCase()))
    .limit(1);
  if (usedToken.length) return { ok: false, error: "Approval token has already been used.", requestId: request.requestId, statusCode: 409 };

  if (input.decision === "rejected") {
    const rejected = await commitApprovalTransition({
      request,
      decision: "rejected",
      toStatus: "rejected",
      tokenHash: input.tokenHash,
      argumentsHashAtDecision: input.argumentsHashAtDecision,
      approver,
      channelEvidence: input.channelEvidence,
      expiresAt,
      now,
    }).catch(() => null);
    if (!rejected) return approvalTransitionFailure(request.requestId);
    return { ok: true, data: { requestId: rejected.requestId, status: rejected.status } };
  }

  const tool = getTool(request.toolName, request.toolVersion);
  if (!tool) return markPendingDenied(request, approver, "Tool version not found; approval was denied.");
  let args: unknown;
  try {
    args = tool.parseInput(request.argumentsJson);
    if (sha256Hex(canonicalJson(args)) !== request.argumentsHash) {
      return markPendingDenied(request, approver, "Stored tool arguments no longer match their request hash.");
    }
  } catch {
    return markPendingDenied(request, approver, "Stored tool arguments could not be revalidated.");
  }
  const principal: ToolPrincipal = { agentId: request.principalAgentId, source: request.principalSource };
  const policy = decide(tool, principal, args);
  if (!policy.allowed || !policy.requiresApproval) {
    return markPendingDenied(request, approver, policy.reason || "Current tool policy no longer allows this approval.");
  }

  const approved = await commitApprovalTransition({
    request,
    decision: "approved",
    toStatus: "approved",
    tokenHash: input.tokenHash,
    argumentsHashAtDecision: input.argumentsHashAtDecision,
    approver,
    channelEvidence: input.channelEvidence,
    expiresAt,
    now,
  }).catch(() => null);
  if (!approved) return approvalTransitionFailure(request.requestId);

  const running = await transitionToolRequest({
    requestId: approved.requestId,
    expectedStatus: "approved",
    toStatus: "running",
    argumentsHash: approved.argumentsHash,
    actorId: approver.id,
    actorNameSnapshot: approver.name,
    summary: `${approved.toolName} execution started after approval.`,
    now: new Date(),
  });
  if (!running) {
    return { ok: false, error: "The approved request could not be started.", requestId: approved.requestId, statusCode: 409 };
  }
  return executeRunningRequest(running, approved.toolName, approved.toolVersion, args, principal, approver.id, approver.name);
}

/** Process-local serialization complements the persistent compare-and-set for same-request races. */
export async function submitApprovalDecision(input: ToolApprovalDecisionInput): Promise<ToolServiceResult> {
  if (process.env.TOOL_HARNESS_ENABLED !== "1") return { ok: false, error: "Tool harness disabled." };
  if (!input || typeof input.requestId !== "string" || !REQUEST_ID_PATTERN.test(input.requestId)) {
    return { ok: false, error: "Request id is invalid.", statusCode: 400 };
  }
  return withApprovalDecisionLock(input.requestId, () => submitApprovalDecisionLocked(input));
}

/** The service trusts the supplied principal claim; authenticate and resolve it before calling. */
export async function getExecutionOutcome(input: {
  requestId: string;
  authorizedPrincipal: AuthorizedToolPrincipal;
}): Promise<ToolExecutionOutcomeDTO | null> {
  if (process.env.TOOL_HARNESS_ENABLED !== "1") return null;
  if (!input || typeof input.requestId !== "string" || !REQUEST_ID_PATTERN.test(input.requestId)) return null;
  const agentId = input.authorizedPrincipal?.agentId;
  if (agentId !== null && (!Number.isSafeInteger(agentId) || agentId < 1)) return null;
  const row = await getToolRequest(input.requestId);
  if (!row || row.principalAgentId !== agentId) return null;
  return toToolExecutionOutcome(row);
}

export function isTerminalToolRequestStatus(status: ToolRequestStatus): boolean {
  return (TOOL_TERMINAL_STATUSES as readonly string[]).includes(status);
}
