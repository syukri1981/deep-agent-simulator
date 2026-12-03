/**
 * `verdict.ts` — the KIRIN verification method, stated as a contract.
 *
 * Pure: zero imports. Counts and freshness in, a KIRIN verdict out. KIRIN
 * derives its own verdict; it never copies RASQ's overall status.
 *
 * `VERDICT_METHOD` is stored with every snapshot and shown next to every
 * verdict, so an old row can never be silently reinterpreted under a new method.
 */

export const VERDICT_METHOD = "kirin-verification.v1";

/** Evidence older than this many hours is stale. Default 14 days (336h). */
export const STALE_AFTER_HOURS = 336;

/** Every verdict the panel can render, in the order they appear in the UI. */
export type VerificationVerdict =
  | "not-configured"
  | "unlinked"
  | "absent"
  | "verified"
  | "failed"
  | "inconclusive"
  | "stale";

/** Severity rank used to decide whether a new verdict is a worsening transition
 *  worth notifying about. Lower is better. */
export function verdictRank(verdict: VerificationVerdict): number {
  const rank: Record<VerificationVerdict, number> = {
    verified: 0,
    inconclusive: 1,
    stale: 2,
    failed: 3,
    absent: 4,
    "not-configured": 5,
    unlinked: 6,
  };
  return rank[verdict];
}

/** True when `current` is a worsening transition from `previous`. */
export function isWorseningVerdict(previous: VerificationVerdict, current: VerificationVerdict): boolean {
  return verdictRank(current) > verdictRank(previous);
}

const ISO_MS = (value: string): number => new Date(value).getTime();

/** Has `a` passed strictly before `b` (lexicographic, safe for ISO-8601 UTC)? */
function isBefore(a: string, b: string): boolean {
  return a < b;
}

/**
 * Has `fetchedAt` aged beyond `staleAfterHours` against `nowMs`?
 *
 * `nowMs` is explicit for gate evaluation; omitting it preserves the legacy
 * ambient-clock behavior for ingestion and existing callers.
 */
function isAged(fetchedAt: string, staleAfterHours: number, nowMs: number): boolean {
  const ageMs = nowMs - ISO_MS(fetchedAt);
  return ageMs > staleAfterHours * 60 * 60 * 1000;
}

export interface ProjectVerdictOptions {
  /** The current phase's updated_at, or null when there is no current phase. */
  phaseUpdatedAt: string | null;
  fetchedAt: string;
  staleAfterHours: number;
  /** Explicit clock for deterministic gate evaluation; defaults to Date.now(). */
  nowMs?: number;
}

/** Predominance: `needsReview` is the strictly largest single status count. */
function isNeedsReviewDominated(counts: { needsReview: number; passed: number; failed: number; warning: number; skipped: number; error: number }): boolean {
  return (
    counts.needsReview > 0 &&
    counts.needsReview > counts.passed &&
    counts.needsReview > counts.failed &&
    counts.needsReview > counts.warning &&
    counts.needsReview > counts.skipped &&
    counts.needsReview > counts.error
  );
}

/** Project one snapshot's verdict under VERDICT_METHOD v1. */
export function projectVerdict(runs: { executor: string; statusCounts: { passed: number; failed: number; warning: number; needsReview: number; skipped: number; error: number } }[], truncated: boolean, options: ProjectVerdictOptions): VerificationVerdict {
  const executed = runs.filter((run) => run.executor === "playwright" || run.executor === "desktop_robotjs");
  const totals = executed.reduce(
    (sum, run) => {
      const c = run.statusCounts;
      return {
        passed: sum.passed + c.passed,
        failed: sum.failed + c.failed,
        warning: sum.warning + c.warning,
        needsReview: sum.needsReview + c.needsReview,
        skipped: sum.skipped + c.skipped,
        error: sum.error + c.error,
      };
    },
    { passed: 0, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 },
  );

  const hasExecuted = executed.length > 0;
  const truncatedPull = Boolean(truncated);

  let verdict: VerificationVerdict;
  if (!hasExecuted) {
    // No execution evidence at all: dry runs validate structure, mock desktops simulate.
    verdict = "inconclusive";
  } else if (totals.failed > 0 || totals.error > 0) {
    verdict = "failed";
  } else if (truncatedPull) {
    // A capped pull can never be presented as complete.
    verdict = "inconclusive";
  } else if (totals.passed > 0 && totals.needsReview === 0 && !executed.some((run) => isNeedsReviewDominated(run.statusCounts))) {
    verdict = "verified";
  } else if (totals.passed > 0 && executed.every((run) => isNeedsReviewDominated(run.statusCounts))) {
    verdict = "inconclusive";
  } else {
    verdict = "inconclusive";
  }

  // Stale overrides a conclusive verdict: evidence older than the phase change
  // or beyond the policy threshold is honest about its age instead.
  if (verdict === "verified" || verdict === "failed") {
    const predatesPhase = options.phaseUpdatedAt !== null && isBefore(options.fetchedAt, options.phaseUpdatedAt);
    if (predatesPhase || isAged(options.fetchedAt, options.staleAfterHours, options.nowMs ?? Date.now())) {
      verdict = "stale";
    }
  }

  return verdict;
}

/** Sum every executed run's status counts into portfolio totals. */
export function sumExecutedCounts(runs: { executor: string; statusCounts: { passed: number; failed: number; warning: number; needsReview: number; skipped: number; error: number } }[]): { passed: number; failed: number; warning: number; needsReview: number; skipped: number; error: number } {
  return runs.reduce(
    (sum, run) => {
      if (run.executor !== "playwright" && run.executor !== "desktop_robotjs") return sum;
      const c = run.statusCounts;
      return {
        passed: sum.passed + c.passed,
        failed: sum.failed + c.failed,
        warning: sum.warning + c.warning,
        needsReview: sum.needsReview + c.needsReview,
        skipped: sum.skipped + c.skipped,
        error: sum.error + c.error,
      };
    },
    { passed: 0, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 },
  );
}
