import "server-only";
/**
 * AI call telemetry — the database side.
 *
 * `src/lib/ai-call-format.ts` holds the pure rules (redaction, usage normalisation, DTO
 * mapping, validation). This module adds the table reads and writes:
 *
 *   recordAiCall      one append-only row per provider attempt, best-effort (never throws)
 *   getAiCalls        bounded, filtered, paginated summaries — never a body or a header
 *   getAiCallDetail   one call, fully redacted, bodies only when they were captured
 *   getAiCallAggregates  one GROUP BY per read, for the token/latency visualiser
 *   archiveAiCallsBefore retention: sets `archived_at`, never deletes
 *
 * Telemetry is not governance: nothing here writes to the audit trail's own tables, emits a
 * notification, or changes a provider response.
 */
import { and, asc, desc, eq, gte, isNull, like, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import {
  AI_CALL_PAGE_SIZE,
  AI_CALL_SETTINGS_DEFAULT,
  aiCallArchiveCutoff,
  byteSize,
  extractUsage,
  guardWrite,
  hashBody,
  isAiCallStatus,
  isAiCallUsageSource,
  isAiCallWorkflow,
  parseAiCallSettings,
  redactHeaders,
  safeErrorCategory,
  toDetailDTO,
  toSummaryDTO,
  truncateBody,
  validateAiCallSettings,
  type AiCallAggregateDTO,
  type AiCallDetailDTO,
  type AiCallErrorCategory,
  type AiCallFilters,
  type AiCallObservabilitySettingsDTO,
  type AiCallPageDTO,
  type AiCallPromptComponents,
  type AiCallStatus,
  type AiCallSummaryDTO,
  type AiCallWorkflow,
} from "./ai-call-format";
import type { Provider } from "./types";
import { modelCostEnabled } from "./sdlc-harness/cost/flags";

/** One JSON row in `assistant_settings`, like `request_options` and `audit_retention`. */
const SETTING_KEY = "ai_call_observability";
/** Rows a single retention pass hides per statement, matching the audit trail's chunking. */
export const AI_CALL_ARCHIVE_CHUNK = 500;

export * from "./ai-call-format";

/* ---------- settings ---------- */

export async function getAiCallSettings(): Promise<AiCallObservabilitySettingsDTO> {
  const [row] = await db
    .select({ value: s.assistantSettings.value })
    .from(s.assistantSettings)
    .where(eq(s.assistantSettings.key, SETTING_KEY))
    .limit(1);
  return parseAiCallSettings(row?.value);
}

/** Writes a validated policy. Callers validate first; this only stores a known-good value. */
export async function saveAiCallSettings(input: AiCallObservabilitySettingsDTO): Promise<string | null> {
  const problem = validateAiCallSettings(input);
  if (problem) return problem;
  const value = JSON.stringify({
    captureBodies: input.captureBodies,
    maxBodyChars: Math.trunc(input.maxBodyChars),
    retentionDays: Math.trunc(input.retentionDays),
  });
  await db
    .insert(s.assistantSettings)
    .values({ key: SETTING_KEY, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: s.assistantSettings.key, set: { value, updatedAt: new Date() } });
  return null;
}

/* ---------- writer ---------- */

/** What `callProvider` knows about one attempt. Everything here is shaped, not raw. */
export interface AiCallAttempt {
  provider: Provider;
  modelId: string;
  workflow: AiCallWorkflow;
  actorId: number | null;
  actorName: string;
  status: AiCallStatus;
  latencyMs: number;
  /** Typed failure, when the attempt failed; used only to pick a safe category. */
  error?: unknown;
  /** HTTP status, when the response was received. */
  httpStatus?: number | null;
  /** Serialised request body, before redaction, used for the hash and the byte size. */
  requestBody?: string | null;
  /** Headers as sent — redacted here, never stored raw. */
  requestHeaders?: Record<string, string> | null;
  responseHeaders?: Record<string, string> | null;
  /** Parsed provider body when there was one; `text` is the raw body as received. */
  responseJson?: unknown;
  responseBody?: string | null;
  promptComponents?: AiCallPromptComponents | null;
  /** An explicit category, when the call site already knows better than the heuristic. */
  errorCategory?: AiCallErrorCategory | null;
  /**
   * Phase 3E: optional delegation/task/run correlation written to the additive nullable
   * columns. Observational only — no caller supplies it today, so existing rows stay
   * byte-identical, and it never touches the provider-reported usage fields.
   */
  correlation?: {
    delegationRunId?: string | null;
    agentTaskId?: string | null;
    runId?: string | null;
  } | null;
  /** Milliseconds to wait before the write is abandoned. Exposed for tests only. */
  writeBudgetMs?: number;
}

/**
 * Records one attempt. Never throws: a telemetry failure must not change a reply or an error
 * path, so the write is isolated and abandoned after the budget (ADR-04).
 *
 * Bodies are attached only when the operator opted in; the hash, byte sizes, redacted headers
 * and provider usage are recorded either way, so a call without bodies is still diagnosable.
 */
export async function recordAiCall(attempt: AiCallAttempt): Promise<void> {
  const callId = crypto.randomUUID();
  const usage = extractUsage(attempt.provider, attempt.responseJson ?? null);
  await guardWrite(
    async () => {
      const settings = await getAiCallSettings();
      const requestBody = attempt.requestBody ?? null;
      const responseBody = attempt.responseBody ?? null;
      let storedRequest: string | null = null;
      let storedResponse: string | null = null;
      let truncated = false;
      if (settings.captureBodies) {
        const request = truncateBody(requestBody, settings.maxBodyChars);
        const response = truncateBody(responseBody, settings.maxBodyChars);
        storedRequest = request.text;
        storedResponse = response.text;
        truncated = request.truncated || response.truncated;
      }

      const errorCategory =
        attempt.errorCategory ??
        (attempt.status === "success" ? null : safeErrorCategory(attempt.error, attempt.httpStatus ?? null));

      await db.insert(s.aiCalls).values({
        callId,
        createdAt: new Date(),
        provider: attempt.provider,
        modelId: attempt.modelId.slice(0, 160),
        workflow: attempt.workflow,
        delegationRunId: attempt.correlation?.delegationRunId ?? null,
        agentTaskId: attempt.correlation?.agentTaskId ?? null,
        runId: attempt.correlation?.runId ?? null,
        actorId: attempt.actorId,
        actorName: attempt.actorName.slice(0, 160),
        status: attempt.status,
        errorCategory,
        latencyMs: Math.max(0, Math.round(attempt.latencyMs)),
        providerRequestId: usage.providerRequestId,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheCreationTokens: usage.cacheCreationTokens,
        totalTokens: usage.totalTokens,
        usageSource: usage.usageSource,
        usageRawJson: usage.usageRaw,
        requestBytes: byteSize(requestBody),
        responseBytes: byteSize(responseBody),
        requestHash: requestBody ? hashBody(requestBody) : "",
        requestHeadersJson: redactHeaders(attempt.requestHeaders ?? null, "request"),
        responseHeadersJson: redactHeaders(attempt.responseHeaders ?? null, "response"),
        requestBody: storedRequest,
        responseBody: storedResponse,
        bodyCaptured: settings.captureBodies,
        bodyTruncated: truncated,
        promptComponentsJson: attempt.promptComponents ?? null,
      });
    },
    { timeoutMs: attempt.writeBudgetMs },
  );

  // Phase 3E (WP-E2/E3): observational estimate + idempotent posting, strictly after the
  // telemetry row exists and strictly behind the exact-literal flag. With the flag off this
  // is one environment read — no import, no query, byte-identical legacy behaviour.
  if (modelCostEnabled()) {
    const { postCostForCall } = await import("@/lib/sdlc-harness/cost/ledger");
    await guardWrite(
      () =>
        postCostForCall(db, {
          callId,
          provider: attempt.provider,
          modelId: attempt.modelId.slice(0, 160),
          usageSource: usage.usageSource,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          correlation: attempt.correlation ?? null,
        }),
      { label: "cost-posting" },
    );
  }
}

/**
 * Records a call that never left the building because the model's provider had no key.
 *
 * This is deliberately separate from `callProvider`: the callers already skip the request in
 * that case, and silently omitting it would hide a real operational fact — a bot assigned to a
 * model the workspace cannot reach. `latencyMs` is 0 because nothing was sent, and the safe
 * category is `no_key`, so it can never be mistaken for a provider failure.
 */
export async function recordNoKeyAiCall(input: {
  provider: Provider;
  modelId: string;
  workflow: AiCallWorkflow;
  actorId: number | null;
  actorName: string;
  promptComponents?: AiCallPromptComponents | null;
  correlation?: AiCallAttempt["correlation"];
}): Promise<void> {
  await guardWrite(async () => {
    await db.insert(s.aiCalls).values({
      callId: crypto.randomUUID(),
      createdAt: new Date(),
      provider: input.provider,
      modelId: input.modelId.slice(0, 160),
      workflow: input.workflow,
      delegationRunId: input.correlation?.delegationRunId ?? null,
      agentTaskId: input.correlation?.agentTaskId ?? null,
      runId: input.correlation?.runId ?? null,
      actorId: input.actorId,
      actorName: input.actorName.slice(0, 160),
      status: "error",
      errorCategory: "no_key",
      latencyMs: 0,
      usageSource: "missing",
      bodyCaptured: false,
      bodyTruncated: false,
      promptComponentsJson: input.promptComponents ?? null,
    });
  });
}

/* ---------- loaders ---------- */

/** The list columns only, so a summary can never carry a body by accident. */
const SUMMARY_COLUMNS = {
  id: s.aiCalls.id,
  callId: s.aiCalls.callId,
  createdAt: s.aiCalls.createdAt,
  provider: s.aiCalls.provider,
  modelId: s.aiCalls.modelId,
  workflow: s.aiCalls.workflow,
  actorId: s.aiCalls.actorId,
  actorName: s.aiCalls.actorName,
  status: s.aiCalls.status,
  latencyMs: s.aiCalls.latencyMs,
  inputTokens: s.aiCalls.inputTokens,
  outputTokens: s.aiCalls.outputTokens,
  totalTokens: s.aiCalls.totalTokens,
  usageSource: s.aiCalls.usageSource,
  requestBytes: s.aiCalls.requestBytes,
  responseBytes: s.aiCalls.responseBytes,
  archivedAt: s.aiCalls.archivedAt,
} as const;

function whereFor(filters: AiCallFilters) {
  const clauses = [];
  if (filters.provider !== "all") clauses.push(eq(s.aiCalls.provider, filters.provider));
  if (filters.workflow !== "all") clauses.push(eq(s.aiCalls.workflow, filters.workflow));
  if (filters.status !== "all") clauses.push(eq(s.aiCalls.status, filters.status));
  if (filters.actorId !== null) clauses.push(eq(s.aiCalls.actorId, filters.actorId));
  if (filters.modelId) clauses.push(like(s.aiCalls.modelId, `%${filters.modelId}%`));
  if (filters.from) clauses.push(gte(s.aiCalls.createdAt, new Date(`${filters.from}T00:00:00.000Z`)));
  if (filters.to) clauses.push(lte(s.aiCalls.createdAt, new Date(`${filters.to}T23:59:59.999Z`)));
  if (filters.archived === "active") clauses.push(isNull(s.aiCalls.archivedAt));
  if (filters.archived === "archived") clauses.push(sql`${s.aiCalls.archivedAt} is not null`);
  return clauses.length ? and(...clauses) : undefined;
}

/**
 * One page of calls, newest first. Returns summaries only — bodies and headers are not
 * selected, so they cannot leak through this path regardless of what the caller renders.
 */
export async function getAiCalls(filters: AiCallFilters): Promise<AiCallPageDTO> {
  const pageSize = Math.min(100, Math.max(1, Math.trunc(filters.pageSize) || AI_CALL_PAGE_SIZE));
  const where = whereFor(filters);
  const [countRow] = await db.select({ n: sql<number>`count(*)` }).from(s.aiCalls).where(where);
  const total = Number(countRow?.n ?? 0);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.trunc(filters.page) || 1), pages);
  const rows = await db
    .select(SUMMARY_COLUMNS)
    .from(s.aiCalls)
    .where(where)
    .orderBy(desc(s.aiCalls.createdAt), desc(s.aiCalls.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { rows: rows.map(toSummaryDTO), total, page, pageSize, pages };
}

/** One call in full. Returns null for an unknown id so the page can say so, not 500. */
export async function getAiCallDetail(callId: string): Promise<AiCallDetailDTO | null> {
  const id = (callId ?? "").trim();
  if (!id) return null;
  const [row] = await db.select().from(s.aiCalls).where(eq(s.aiCalls.callId, id)).limit(1);
  return row ? toDetailDTO(row) : null;
}

/**
 * Token, error and latency totals per provider/model/workflow.
 *
 * One `GROUP BY` (never N+1). p95 is computed in JS from a bounded latency sample per group,
 * because SQLite has no percentile aggregate; the sample is capped at
 * `AI_CALL_P95_SAMPLE` rows per group and the exact figure is reported as "p95 (sampled)" in
 * the UI. Token sums cover only the calls that reported usage, which `reported` states.
 */
export const AI_CALL_P95_SAMPLE = 200;

export async function getAiCallAggregates(filters: AiCallFilters): Promise<AiCallAggregateDTO[]> {
  const where = whereFor(filters);
  const groups = await db
    .select({
      provider: s.aiCalls.provider,
      modelId: s.aiCalls.modelId,
      workflow: s.aiCalls.workflow,
      calls: sql<number>`count(*)`,
      errors: sql<number>`coalesce(sum(case when ${s.aiCalls.status} = 'success' then 0 else 1 end), 0)`,
      inputTokens: sql<number>`coalesce(sum(${s.aiCalls.inputTokens}), 0)`,
      outputTokens: sql<number>`coalesce(sum(${s.aiCalls.outputTokens}), 0)`,
      cacheReadTokens: sql<number>`coalesce(sum(${s.aiCalls.cacheReadTokens}), 0)`,
      reported: sql<number>`coalesce(sum(case when ${s.aiCalls.usageSource} = 'provider' then 1 else 0 end), 0)`,
      avgLatencyMs: sql<number>`coalesce(avg(${s.aiCalls.latencyMs}), 0)`,
    })
    .from(s.aiCalls)
    .where(where)
    .groupBy(s.aiCalls.provider, s.aiCalls.modelId, s.aiCalls.workflow)
    .orderBy(desc(sql`count(*)`));

  // Bounded latency sample for the percentile, one query per group shape but capped rows.
  const latencies = await db
    .select({ provider: s.aiCalls.provider, modelId: s.aiCalls.modelId, workflow: s.aiCalls.workflow, latencyMs: s.aiCalls.latencyMs })
    .from(s.aiCalls)
    .where(where)
    .orderBy(asc(s.aiCalls.latencyMs))
    .limit(AI_CALL_P95_SAMPLE * Math.max(1, groups.length));
  const byGroup = new Map<string, number[]>();
  for (const row of latencies) {
    const key = `${row.provider}\u0000${row.modelId}\u0000${row.workflow}`;
    const list = byGroup.get(key) ?? [];
    if (list.length < AI_CALL_P95_SAMPLE) list.push(row.latencyMs);
    byGroup.set(key, list);
  }

  return groups.map((group) => {
    const list = byGroup.get(`${group.provider}\u0000${group.modelId}\u0000${group.workflow}`) ?? [];
    return {
      provider: group.provider as AiCallAggregateDTO["provider"],
      modelId: group.modelId,
      workflow: isAiCallWorkflow(group.workflow) ? group.workflow : "chat",
      calls: Number(group.calls),
      errors: Number(group.errors),
      inputTokens: Number(group.inputTokens),
      outputTokens: Number(group.outputTokens),
      cacheReadTokens: Number(group.cacheReadTokens),
      reported: Number(group.reported),
      avgLatencyMs: Math.round(Number(group.avgLatencyMs)),
      p95LatencyMs: percentile95(list),
    };
  });
}

function percentile95(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return sorted[index];
}

/* ---------- retention ---------- */

/**
 * Hides calls older than the cutoff. Retention is a view, never a purge: rows are updated with
 * `archived_at` and are still readable through the archived filter. Returns how many moved.
 */
export async function archiveAiCallsBefore(cutoff: Date): Promise<number> {
  let hidden = 0;
  for (;;) {
    const rows = await db
      .select({ id: s.aiCalls.id })
      .from(s.aiCalls)
      .where(and(lt(s.aiCalls.createdAt, cutoff), isNull(s.aiCalls.archivedAt)))
      .orderBy(asc(s.aiCalls.id))
      .limit(AI_CALL_ARCHIVE_CHUNK);
    if (!rows.length) break;
    const ids = rows.map((row) => row.id);
    const updated = await db
      .update(s.aiCalls)
      .set({ archivedAt: new Date() })
      .where(and(sql`${s.aiCalls.id} in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`, isNull(s.aiCalls.archivedAt)))
      .returning({ id: s.aiCalls.id });
    hidden += updated.length;
    if (rows.length < AI_CALL_ARCHIVE_CHUNK) break;
  }
  return hidden;
}

/** How many rows the current policy would hide, so a run can be previewed before it happens. */
export async function countAiCallsOutsideWindow(retentionDays: number, now = new Date()): Promise<number> {
  const cutoff = aiCallArchiveCutoff(retentionDays, now);
  if (!cutoff) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(s.aiCalls)
    .where(and(lt(s.aiCalls.createdAt, cutoff), isNull(s.aiCalls.archivedAt)));
  return Number(row?.n ?? 0);
}

/* ---------- harness wiring ---------- */

/**
 * The default workflow when a call site forgets to name one. Recorded rather than guessed so a
 * gap is visible in the data instead of silently relabelled.
 */
export const AI_CALL_DEFAULT_WORKFLOW: AiCallWorkflow = "chat";

export { isAiCallStatus, isAiCallUsageSource };
