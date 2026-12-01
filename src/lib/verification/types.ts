/**
 * Port types for the RADOF-Ai × RASQ-Ai verification contract (v1).
 *
 * This file speaks RADOF's domain language: snapshot, execution, target, verdict.
 * It knows nothing about RASQ-Ai — no URLs, no RASQ status strings, no RASQ
 * payload shapes. Zero imports by design: it is pure TypeScript so a reviewer
 * can confirm the domain boundary by inspection.
 */

/** Executor that produced a run. Only `playwright` and `desktop_robotjs` are
 *  execution evidence; `dry_run` validates structure and `desktop_mock` simulates. */
export type VerificationExecutor =
  | "playwright"
  | "dry_run"
  | "desktop_robotjs"
  | "desktop_mock";

/** One RASQ status bucket, carried as counts (never conclusions). */
export type VerificationStatus = "passed" | "failed" | "warning" | "needsReview" | "skipped" | "error";

export interface StatusCounts {
  passed: number;
  failed: number;
  warning: number;
  needsReview: number;
  skipped: number;
  error: number;
}

export const EMPTY_STATUS_COUNTS: StatusCounts = {
  passed: 0,
  failed: 0,
  warning: 0,
  needsReview: 0,
  skipped: 0,
  error: 0,
};

/** One executed (or simulated) run inside a snapshot. Refs are opaque ids. */
export interface VerificationRun {
  ref: string;
  workflowRef: string;
  executor: VerificationExecutor;
  statusCounts: StatusCounts;
  startedAt: string;
  finishedAt: string;
}

export interface Coverage {
  requirementDocs: number;
  requirements: number;
  cases: number;
  casesTraced: number;
  workflows: number;
  workflowsRun: number;
}

/** The linked target, as named by the operator at link time. */
export interface VerificationTarget {
  ref: string;
  name: string;
  surface: string;
}

export interface VerificationSourceRef {
  system: "rasq-ai";
  version: string;
  baseRef: string;
}

export interface Truncated {
  workflows: boolean;
  runs: boolean;
  runsOmitted: number;
}

export const EMPTY_TRUNCATED: Truncated = { workflows: false, runs: false, runsOmitted: 0 };

/** The contract shape the port emits: counts and refs only — no screenshots,
 *  no report bodies, no step messages, no personal data. */
export interface VerificationSnapshot {
  contractVersion: string;
  fetchedAt: string;
  source: VerificationSourceRef;
  target: VerificationTarget;
  coverage: Coverage;
  runs: VerificationRun[];
  truncated: Truncated;
}

/** Where evidence freshness is judged against. */
export interface VerificationFreshness {
  /** The current phase's updated_at, when the project has a current phase. */
  phaseUpdatedAt: string | null;
  /** When this snapshot was pulled. */
  fetchedAt: string;
  /** Default 336 hours (14 days). */
  staleAfterHours: number;
}

/** Whether an executor's run counts as execution evidence. */
export function isExecutionEvidence(executor: VerificationExecutor): boolean {
  return executor === "playwright" || executor === "desktop_robotjs";
}
