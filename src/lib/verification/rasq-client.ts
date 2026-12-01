/**
 * `rasq-client.ts` — the ONLY file in RADOF-Ai that knows RASQ-Ai.
 *
 * It knows RASQ's URLs (`/api/health`, `/api/workflows`, `/api/runs`), RASQ's
 * status strings (`error → failed → needs-review → warning → passed → skipped`)
 * and executor strings (`playwright`, `dry_run`, `desktop_robotjs`, `desktop_mock`).
 * If RASQ renames `needs-review`, exactly this file changes.
 *
 * Server-only guard: this module must never reach a browser bundle. Reads one
 * explicitly configured host, follows no redirects, sets no cookies.
 */

import "server-only";
import { z } from "zod";
import type { VerificationSource } from "./source";
import type {
  Coverage,
  StatusCounts,
  Truncated,
  VerificationExecutor,
  VerificationSnapshot,
  VerificationTarget,
} from "./types";

/* ---------------- RASQ surface (the only place these strings live) ---------------- */

export const RASQ_PATH_HEALTH = "/api/health";
export const RASQ_PATH_WORKFLOWS = "/api/workflows";
export const RASQ_PATH_RUNS = "/api/runs";

export const RASQ_STATUSES = ["error", "failed", "needs-review", "warning", "passed", "skipped"] as const;

export const RASQ_EXECUTORS = ["playwright", "dry_run", "desktop_robotjs", "desktop_mock"] as const;

export type RasqStatus = (typeof RASQ_STATUSES)[number];

export const MAX_WORKFLOWS_PER_SNAPSHOT = 25;
export const MAX_RUNS_PER_SNAPSHOT = 50;
export const MAX_CONCURRENT_RUN_FETCHES = 6;

/* ---------------- RASQ payload shapes ---------------- */

const RasqHealthSchema = z.object({
  ok: z.boolean().optional(),
  engine: z.string().optional(),
  app: z.string().optional(),
  version: z.string().optional(),
});

const RasqStatusCountsSchema = z
  .object({
    passed: z.number().int().nonnegative().optional(),
    failed: z.number().int().nonnegative().optional(),
    warning: z.number().int().nonnegative().optional(),
    needs_review: z.number().int().nonnegative().optional(),
    needsReview: z.number().int().nonnegative().optional(),
    skipped: z.number().int().nonnegative().optional(),
    error: z.number().int().nonnegative().optional(),
  })
  .optional();

const RasqRunSchema = z.object({
  id: z.string().min(1),
  workflowId: z.string().min(1).optional(),
  status: z.string().optional(),
  executor: z.string().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
  statusCounts: RasqStatusCountsSchema,
});

const RasqWorkflowSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
});

type RasqHealth = z.infer<typeof RasqHealthSchema>;
type RasqRun = z.infer<typeof RasqRunSchema>;
type RasqWorkflow = z.infer<typeof RasqWorkflowSchema>;

/* ---------------- Transport ---------------- */

export type FetchOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "unreachable"; detail: string }
  | { kind: "timeout"; detail: string };

/** Transport failure with a cause class, so the caller can name it (`unreachable` or `timeout`) instead of a generic error. */
export class RasqTransportError extends Error {
  readonly kind: "unreachable" | "timeout";
  constructor(kind: "unreachable" | "timeout", message: string) {
    super(message);
    this.kind = kind;
  }
}

/** One fetch to the single configured host. Hard timeout, no redirects, no cookies,
 *  no custom headers. Anything else (down, slow, 500, drift) is an outcome, not a throw. */
async function fetchJson(input: string, timeoutMs: number): Promise<FetchOutcome<unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(input, { redirect: "error", signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) {
      return { kind: "unreachable", detail: `RASQ-Ai answered ${response.status} ${response.statusText}` };
    }
    const body = await response.json();
    return { kind: "ok", value: body };
  } catch (error) {
    clearTimeout(timer);
    if ((error as Error).name === "AbortError") {
      return { kind: "timeout", detail: `RASQ-Ai did not answer within ${timeoutMs}ms` };
    }
    return { kind: "unreachable", detail: error instanceof Error ? error.message : "RASQ-Ai could not be reached" };
  }
}

function asArray(body: unknown): unknown[] {
  return Array.isArray(body) ? body : body !== null && typeof body === "object" && Array.isArray((body as { workflows?: unknown }).workflows)
    ? (body as { workflows: unknown[] }).workflows
    : [];
}

/** GET /api/health — version, so a version change is visible on the panel. */
export async function fetchRasqHealth(baseUrl: string, timeoutMs: number): Promise<FetchOutcome<RasqHealth>> {
  const url = new URL(RASQ_PATH_HEALTH, baseUrl);
  const outcome = await fetchJson(url.toString(), timeoutMs);
  if (outcome.kind !== "ok") return outcome;
  const health = RasqHealthSchema.safeParse(outcome.value);
  if (!health.success) return { kind: "unreachable", detail: `RASQ-Ai /api/health returned an unreadable payload: ${health.error.issues[0]?.path.join(".") ?? "payload"}` };
  return { kind: "ok", value: { ok: health.data.ok ?? false, engine: health.data.engine ?? "", app: health.data.app ?? "", version: health.data.version ?? "" } };
}

/** GET /api/workflows?projectId= — capped at 25 workflows. */
export async function fetchRasqWorkflows(baseUrl: string, targetRef: string, timeoutMs: number): Promise<FetchOutcome<RasqWorkflow[]>> {
  const url = new URL(RASQ_PATH_WORKFLOWS, baseUrl);
  url.searchParams.set("projectId", targetRef);
  const outcome = await fetchJson(url.toString(), timeoutMs);
  if (outcome.kind !== "ok") return outcome;
  const parsed = asArray(outcome.value).map((item) => RasqWorkflowSchema.safeParse(item));
  const workflows: RasqWorkflow[] = [];
  for (const result of parsed) {
    if (result.success) workflows.push(result.data);
  }
  return { kind: "ok", value: workflows.slice(0, MAX_WORKFLOWS_PER_SNAPSHOT) };
}

/** GET /api/runs?workflowId= — newest runs first, capped at 50 across all workflows. */
export async function fetchRasqRuns(baseUrl: string, workflowId: string, timeoutMs: number): Promise<FetchOutcome<RasqRun[]>> {
  const url = new URL(RASQ_PATH_RUNS, baseUrl);
  url.searchParams.set("workflowId", workflowId);
  const outcome = await fetchJson(url.toString(), timeoutMs);
  if (outcome.kind !== "ok") return outcome;
  const parsed = asArray(outcome.value).map((item) => RasqRunSchema.safeParse(item));
  const runs: RasqRun[] = [];
  for (const result of parsed) {
    if (result.success) runs.push(result.data);
  }
  return { kind: "ok", value: runs.sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? "")).slice(0, MAX_RUNS_PER_SNAPSHOT) };
}

/* ---------------- RASQ → port anti-corruption mapping ---------------- */

function rasqStatusToKey(status: string | undefined): keyof StatusCounts {
  const normalized = (status ?? "").replace(/_/g, "-").toLowerCase();
  const key = {
    "needs-review": "needsReview",
  }[normalized] ?? normalized;
  return (key in EMPTY_STATUS_COUNTS ? key : "passed") as keyof StatusCounts;
}

/** RASQ's own precedence `error → failed → needs-review → warning → passed → skipped`,
 *  kept as `run_verdict` on the port shape. */
function runVerdictFromCounts(counts: StatusCounts): string {
  for (const status of RASQ_STATUSES) {
    const key = rasqStatusToKey(status);
    if (counts[key] > 0) return key;
  }
  return "passed";
}

function executorOf(value: string | undefined): VerificationExecutor {
  return RASQ_EXECUTORS.includes((value ?? "").toLowerCase() as VerificationExecutor) ? (value as VerificationExecutor) : "desktop_mock";
}

function countsFrom(run: RasqRun): StatusCounts {
  const raw = run.statusCounts ?? {};
  const counts: Partial<StatusCounts> = {};
  for (const status of RASQ_STATUSES) {
    const key = rasqStatusToKey(status);
    counts[key] = (counts[key] ?? 0) + (Number(raw[key]) ?? 0);
  }
  // A run with a status but no counts still contributes one observation.
  if (Object.values(counts).every((n) => n === 0) && run.status) {
    counts[rasqStatusToKey(run.status)] = 1;
  }
  return { passed: 0, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0, ...counts };
}

/** One fan-out pull: health → workflows → runs (6 concurrent), capped,
 *  translated into the port vocabulary. `truncated` is mandatory. */
export async function fetchRasqSnapshot(
  baseUrl: string,
  timeoutMs: number,
  target: VerificationTarget,
): Promise<{ snapshot: VerificationSnapshot; truncated: Truncated; health: RasqHealth }> {
  const healthOutcome = await fetchRasqHealth(baseUrl, timeoutMs);
  if (healthOutcome.kind !== "ok") throw new RasqTransportError(healthOutcome.kind, healthOutcome.detail);
  const health = healthOutcome.value;

  const workflowsOutcome = await fetchRasqWorkflows(baseUrl, target.ref, timeoutMs);
  if (workflowsOutcome.kind !== "ok") throw new RasqTransportError(workflowsOutcome.kind, workflowsOutcome.detail);
  const workflows = workflowsOutcome.value;
  const workflowsTruncated = workflows.length >= MAX_WORKFLOWS_PER_SNAPSHOT;

  const runs: RasqRun[] = [];
  let totalAvailable = 0;
  let running = 0;
  const queue = [...workflows];

  // Run fetches with a concurrency cap, replacing each finished fetch with the
  // next queued workflow until the queue drains and all in-flight fetches settle.
  const pump = (): Promise<void> =>
    new Promise<void>((resolve) => {
      const tick = () => {
        if (running === 0 && queue.length === 0) return resolve();
        if (running === 0 && queue.length > 0) {
          // Drain paused with work remaining; the outer loop will refill.
          return resolve();
        }
        setTimeout(tick, 5);
      };
      tick();
    });
  while (queue.length > 0 || running > 0) {
    while (running < MAX_CONCURRENT_RUN_FETCHES && queue.length > 0) {
      const workflow = queue.shift()!;
      running += 1;
      void (async () => {
        try {
          const runsOutcome = await fetchRasqRuns(baseUrl, workflow.id, timeoutMs);
          if (runsOutcome.kind === "ok") {
            const batch = runsOutcome.value;
            totalAvailable += batch.length;
            for (const run of batch) runs.push(run);
          }
        } finally {
          running -= 1;
        }
      })();
    }
    await pump();
  }

  runs.sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
  const kept = runs.slice(0, MAX_RUNS_PER_SNAPSHOT);
  const runsTruncated = totalAvailable > MAX_RUNS_PER_SNAPSHOT;
  const runsOmitted = Math.max(0, totalAvailable - kept.length);

  const portRuns = kept.map((run) => {
    const counts = countsFrom(run);
    return {
      ref: run.id,
      workflowRef: run.workflowId ?? "",
      executor: executorOf(run.executor),
      statusCounts: counts,
      runVerdict: runVerdictFromCounts(counts),
      startedAt: run.startedAt ?? "",
      finishedAt: run.finishedAt ?? "",
    };
  });

  const snapshot: VerificationSnapshot = {
    contractVersion: "radof-verification.v1",
    fetchedAt: new Date().toISOString(),
    source: { system: "rasq-ai", version: health.version ?? "", baseRef: "local" },
    target: { ref: target.ref, name: target.name, surface: target.surface },
    coverage: {
      requirementDocs: 0,
      requirements: 0,
      cases: 0,
      casesTraced: 0,
      workflows: workflows.length,
      workflowsRun: portRuns.filter((run) => run.executor !== "dry_run").length,
    },
    runs: portRuns,
    truncated: { workflows: workflowsTruncated, runs: runsTruncated, runsOmitted },
  };

  return { snapshot, truncated: snapshot.truncated, health };
}

/** The port implementation backed by RASQ-Ai: the adapter the application layer uses. */
export function rasqSource(baseUrl: string, timeoutMs: number): VerificationSource {
  return {
    async fetchSnapshot(target) {
      const { snapshot } = await fetchRasqSnapshot(baseUrl, timeoutMs, target);
      return snapshot;
    },
  };
}

const EMPTY_STATUS_COUNTS: StatusCounts = { passed: 0, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 };
