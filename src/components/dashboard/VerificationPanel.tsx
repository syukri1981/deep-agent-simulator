"use client";

import { ExternalLink, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { pullVerificationEvidence } from "@/app/actions";
import { Chip, type Tone } from "@/components/ui";
import type { ActionResult, VerificationLinkDTO, VerificationSnapshotDTO } from "@/lib/types";
import { VERDICT_METHOD } from "@/lib/verification/verdict";

const NOT_CONFIGURED = "Verification evidence is not connected. No verdict has been recorded — this is not a pass.";
const UNLINKED = "No test target is linked to this project yet.";
const ABSENT = "No evidence has been pulled for this target yet.";
const DRY_RUN_ONLY = "Only a dry run is on record. A dry run validates structure and executes nothing, so it is not evidence that the gate works.";
const MOCK_DESKTOP_ONLY = "The only runs on record used the mock desktop driver. Those are simulations, not execution.";
const PARTIAL = "This pull was capped at 25 workflows and 50 runs, so the counts below are a partial view.";

const VERDICT_TONE: Record<string, Tone> = {
  verified: "mint",
  failed: "clay",
  inconclusive: "sun",
  stale: "lake",
};

function dayMonthTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).replace(",", "");
}

function daysAgo(iso: string): number {
  return Math.ceil((Date.now() - new Date(iso).getTime()) / 86400000);
}

function executedRuns(runs: VerificationSnapshotDTO["runs"]) {
  return runs.filter((run) => run.executor === "playwright" || run.executor === "desktop_robotjs");
}

function statusTotals(runs: VerificationSnapshotDTO["runs"]) {
  return runs.reduce(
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
}

interface VerificationPanelProps {
  link: VerificationLinkDTO | null;
  snapshot: VerificationSnapshotDTO | null;
  /** The connection is configured (`RASQ_BASE_URL` set). Links-only mode when absent. */
  configured: boolean;
  /** Absolute link to the target in RASQ-Ai, or null when not configured. */
  rasqHref: string | null;
  onPull(linkId: number): Promise<ActionResult<{ verdict: string; snapshotId: number; truncated: boolean; digest: string }>>;
}

/**
 * The verification panel: all eight refusal states plus a successful snapshot.
 * Never invents a verdict when absent; never renders a screenshot from RASQ-Ai.
 */
export default function VerificationPanel({
  link,
  snapshot,
  configured,
  rasqHref,
  onPull,
}: VerificationPanelProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [lastDigest, setLastDigest] = useState<string | null>(null);
  const [lastPulledAt, setLastPulledAt] = useState<string | null>(null);

  async function pull() {
    if (!link) return;
    setBusy(true);
    setPullError(null);
    try {
      const res = await onPull(link.id);
      if (!res.ok) {
        setPullError(res.error);
        return;
      }
      if (res.data.digest === lastDigest) {
        setLastPulledAt(lastPulledAt ?? snapshot?.fetchedAt ?? null);
      } else {
        setLastDigest(res.data.digest);
        setLastPulledAt(snapshot?.fetchedAt ?? null);
      }
      router.refresh();
    } catch {
      setPullError("The evidence could not be pulled. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // Refusal states, verbatim. Checked in order so exactly one shows.
  if (!configured) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
        <h3 className="eyebrow mb-2">Verification evidence</h3>
        <p className="text-[13px] leading-relaxed text-ink-2">{NOT_CONFIGURED}</p>
        <p className="mt-2 text-[11px] text-ink-3">
          Set &quot;RASQ_BASE_URL&quot; (and optionally &quot;RASQ_TIMEOUT_MS&quot;) in the workspace environment to connect a RASQ-Ai target.
        </p>
      </section>
    );
  }
  if (!link) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
        <h3 className="eyebrow mb-2">Verification evidence</h3>
        <p className="text-[13px] leading-relaxed text-ink-2">{UNLINKED}</p>
      </section>
    );
  }
  if (!snapshot) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
        <h3 className="eyebrow mb-2">Verification evidence</h3>
        <p className="text-[13px] leading-relaxed text-ink-2">{ABSENT}</p>
        <div className="mt-3">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void pull()}>
            {busy ? <><RefreshCw size={14} className="mr-2" aria-hidden="true" />Pulling…</> : <><RefreshCw size={14} className="mr-2" aria-hidden="true" />Pull evidence</>}
          </button>
        </div>
      </section>
    );
  }

  const executed = executedRuns(snapshot.runs);
  const totals = statusTotals(executed);
  const executors = [...new Set(snapshot.runs.map((run) => run.executor))];
  const onlyDry = snapshot.runs.length > 0 && executors.length === 1 && executors[0] === "dry_run";
  const onlyMock = snapshot.runs.length > 0 && executors.length === 1 && executors[0] === "desktop_mock";
  const ageDays = daysAgo(snapshot.fetchedAt);

  // RASQ unreachable: surfaced from the action error, shown with the last snapshot's age.
  if (pullError) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
        <h3 className="eyebrow mb-2">Verification evidence</h3>
        <p className="text-[13px] leading-relaxed text-ink-2">
          RASQ-Ai did not answer within 8 seconds. {snapshot ? `The last snapshot from ${ageDays} days ago is unchanged.` : "There is no previous snapshot on record."}
        </p>
        <p className="mt-1 text-[11px] text-ink-3">{pullError}</p>
        <div className="mt-3">
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void pull()}>
            {busy ? "Pulling…" : <><RefreshCw size={14} className="mr-2" aria-hidden="true" />Retry pull</>}
          </button>
        </div>
      </section>
    );
  }

  // Inconclusive flavours, verbatim.
  if (snapshot.verdict === "inconclusive" && onlyDry) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
        <h3 className="eyebrow mb-2">Verification evidence</h3>
        <p className="text-[13px] leading-relaxed text-ink-2">{DRY_RUN_ONLY}</p>
        <div className="mt-3">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void pull()}>
            {busy ? "Pulling…" : <><RefreshCw size={14} className="mr-2" aria-hidden="true" />Pull evidence</>}
          </button>
        </div>
      </section>
    );
  }
  if (snapshot.verdict === "inconclusive" && onlyMock) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
        <h3 className="eyebrow mb-2">Verification evidence</h3>
        <p className="text-[13px] leading-relaxed text-ink-2">{MOCK_DESKTOP_ONLY}</p>
        <div className="mt-3">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void pull()}>
            {busy ? "Pulling…" : <><RefreshCw size={14} className="mr-2" aria-hidden="true" />Pull evidence</>}
          </button>
        </div>
      </section>
    );
  }

  // Stale: a conclusive verdict older than the phase change or the policy threshold.
  if (snapshot.verdict === "stale") {
    return (
      <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
        <h3 className="eyebrow mb-2">Verification evidence</h3>
        <p className="text-[13px] leading-relaxed text-ink-2">
          This evidence is older than the current phase change (pulled {ageDays} days ago), so the verdict is stale.
        </p>
        <div className="mt-3">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void pull()}>
            {busy ? "Pulling…" : <><RefreshCw size={14} className="mr-2" aria-hidden="true" />Pull evidence</>}
          </button>
        </div>
      </section>
    );
  }

  // Everything else (verified, failed, inconclusive partial): verdict chip, run counts by
  // status, evidence age, method version. A partial pull is labelled but never `verified`.
  const unchanged = lastDigest !== null && lastDigest === snapshot.digest;
  return (
    <section className="rounded-2xl border border-line bg-surface p-3.5" aria-label="Verification evidence">
      <h3 className="eyebrow mb-2">Verification evidence</h3>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <p className="text-[13px] font-semibold">{snapshot.target.name}</p>
        <Chip tone={VERDICT_TONE[snapshot.verdict] ?? "neutral"}>{snapshot.verdict}</Chip>
      </div>
      <div className="mt-2 text-[12px] text-ink-3">
        {totals.passed} passed · {totals.failed} failed · {totals.warning} warning · {totals.needsReview} needs review · {totals.skipped} skipped ·
        {totals.error} error
      </div>
      <p className="mt-2 text-[12px] text-ink-3">
        Pulled {dayMonthTime(snapshot.fetchedAt)} ({VERDICT_METHOD}){unchanged ? ` · unchanged since ${dayMonthTime(lastPulledAt ?? snapshot.fetchedAt)}` : ""}
      </p>
      {snapshot.partial && (
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{PARTIAL}</p>
      )}
      <div className="mt-3">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void pull()}>
          {busy ? "Pulling…" : <><RefreshCw size={14} className="mr-2" aria-hidden="true" />Pull evidence</>}
        </button>
        {rasqHref && (
          <a href={rasqHref} target="_blank" rel="nofollow noreferrer" className="btn btn-outline ml-2" title="Open the target in RASQ-Ai">
            <ExternalLink size={14} className="mr-1" aria-hidden="true" />Open in RASQ-Ai
          </a>
        )}
      </div>
    </section>
  );
}
