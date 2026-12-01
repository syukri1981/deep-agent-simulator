"use client";

import { useState } from "react";
import Link from "next/link";
import type { OperatorResolutionState } from "@/lib/auth/ceo";
import { useRouter } from "next/navigation";
import { Archive, Lock, ShieldCheck } from "lucide-react";
import { archiveAuditRows, saveAuditRetention } from "@/app/actions";
import { Chip } from "@/components/ui";
import {
  RETENTION_WINDOWS,
  retentionLabel,
  type RetentionOverviewDTO,
  type RetentionWindow,
} from "@/lib/types";

const dayOf = (iso: string) => iso.slice(0, 10);

interface OperatorOption {
  id: number;
  name: string;
  title: string;
  rank: string;
}

/**
 * The retention panel. It is the one place on /audit that writes, and it writes only a run
 * plus marks — never a change to a trail row. The server resolves the acting bot from the
 * authenticated account linked in `auth_users.is_operator`; this panel displays it without a picker.
 */
export function AuditRetentionPanel({
  overview,
  operator,
  operatorState,
  demoMode,
}: {
  overview: RetentionOverviewDTO;
  operator: OperatorOption | null;
  operatorState: OperatorResolutionState;
  demoMode: boolean;
}) {
  const router = useRouter();
  const [days, setDays] = useState<number>(overview.windowDays);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const pending = days !== overview.windowDays;
  const canArchive = !demoMode && overview.windowDays > 0 && overview.candidates > 0 && operator !== null;

  async function run(action: () => Promise<{ ok: boolean; error?: string }>, okText: () => string) {
    if (busy) return;
    setBusy(true);
    setFlash(null);
    try {
      const result = await action();
      if (result.ok) {
        setFlash({ tone: "ok", text: okText() });
        router.refresh();
      } else {
        setFlash({ tone: "error", text: result.error ?? "That did not work. Please try again." });
      }
    } catch {
      setFlash({ tone: "error", text: "The request failed. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="retention" aria-labelledby="retention-title" className="card mt-4 scroll-mt-24 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="retention-title" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
          <Archive size={15} className="text-clay-700" aria-hidden="true" /> Retention and archiving
        </h2>
        <Chip tone={overview.windowDays > 0 ? "lake" : "neutral"} dot>
          Window: {overview.windowLabel}
        </Chip>
        {overview.cutoff && <Chip tone="neutral">Cutoff {dayOf(overview.cutoff)}</Chip>}
        <Chip tone={overview.candidates ? "clay" : "mint"}>
          {overview.candidates} row{overview.candidates === 1 ? "" : "s"} ready to hide
        </Chip>
        <span className="ml-auto text-[11px] text-ink-3">
          {overview.totals.archived} already archived · {overview.totals.total} rows in the trails
        </span>
      </div>

      <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
        Archiving <strong className="font-semibold text-ink">hides</strong> rows from the default list; it never deletes
        one. The record stays in its trail, the <em>Archived only</em> filter still shows it, and the run itself appears in
        this log. Rows are aged by the timestamp printed on them.
      </p>
      {demoMode && (
        <p role="status" className="mt-3 rounded-xl border border-clay-300 bg-clay-100 px-3 py-2 text-[12px] leading-relaxed text-clay-900">
          Retention changes and archiving are unavailable in unauthenticated demo mode. No acting user is represented here.
        </p>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className="label">Acting as</span>
          <div className="field flex min-h-10 items-center gap-2 bg-paper-dim" aria-live="polite">
            {demoMode
              ? <span className="text-ink-3">Unauthenticated demo — no acting user</span>
              : operator
                ? <span className="truncate">{operator.name} — {operator.title} · {operator.rank.toUpperCase()}</span>
                : <span className="text-ink-3">{operatorState === "invalid" ? "Linked owner-CEO is invalid" : "Owner-CEO not configured"}</span>}
          </div>
          <Link href="/agents" className="mt-1 inline-block text-[11px] font-semibold text-mint-800 underline underline-offset-2">
            Review owner-CEO bot
          </Link>
        </div>
        <div>
          <label htmlFor="retention-window" className="label">
            Keep rows for
          </label>
          <select
            id="retention-window"
            className="field"
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
            disabled={busy || demoMode}
          >
            {RETENTION_WINDOWS.map((window) => (
              <option key={window} value={window}>
                {retentionLabel(window)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <button
            type="button"
            className="btn btn-outline w-full"
            disabled={busy || !pending || demoMode}
            onClick={() =>
              void run(
                () => saveAuditRetention({ days: days as RetentionWindow }),
                () => `Window set to ${retentionLabel(days)}. The change is recorded in this log.`,
              )
            }
          >
            <ShieldCheck size={14} aria-hidden="true" /> {pending ? "Save window" : "Window saved"}
          </button>
        </div>
        <div className="flex items-end">
          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={busy || !canArchive}
            onClick={() => {
              let hidden = 0;
              void run(
                async () => {
                  const result = await archiveAuditRows();
                  if (result.ok) hidden = result.data.hidden;
                  return result;
                },
                () =>
                  hidden
                    ? `${hidden} row${hidden === 1 ? "" : "s"} hidden. Nothing was deleted.`
                    : "Nothing was outside the window; the empty run is recorded anyway.",
              );
            }}
          >
            <Archive size={14} aria-hidden="true" />
            {overview.windowDays === 0
              ? "Nothing to archive"
              : overview.candidates === 0
                ? "Nothing outside the window"
                : `Archive ${overview.candidates} row${overview.candidates === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>

      {flash && (
        <p
          role={flash.tone === "error" ? "alert" : "status"}
          className={`mt-3 rounded-xl border px-3 py-2 text-[12px] ${
            flash.tone === "error" ? "border-clay-300 bg-clay-100 text-clay-800" : "border-mint-300 bg-mint-50 text-mint-800"
          }`}
        >
          {flash.text}
        </p>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left text-[12px]">
          <thead>
            <tr className="text-[10px] tracking-wide uppercase text-ink-3">
              <th scope="col" className="py-1 pr-2 font-semibold">Trail</th>
              <th scope="col" className="py-1 pr-2 text-right font-semibold">Rows</th>
              <th scope="col" className="py-1 pr-2 text-right font-semibold">Inside window</th>
              <th scope="col" className="py-1 pr-2 text-right font-semibold">Outside window</th>
              <th scope="col" className="py-1 pr-2 text-right font-semibold">Archived</th>
              <th scope="col" className="py-1 font-semibold">Oldest → newest</th>
            </tr>
          </thead>
          <tbody>
            {overview.trails.map((trail) => (
              <tr key={trail.source} className="border-t border-line">
                <td className="py-1.5 pr-2 font-semibold">{trail.label}</td>
                <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{trail.total}</td>
                <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{trail.inside}</td>
                <td className="py-1.5 pr-2 text-right font-mono tabular-nums">{trail.outside}</td>
                <td className="py-1.5 pr-2 text-right font-mono tabular-nums text-ink-3">{trail.archived}</td>
                <td className="py-1.5 font-mono text-[11px] text-ink-3">
                  {trail.oldestAt ? `${dayOf(trail.oldestAt)} → ${dayOf(trail.newestAt ?? trail.oldestAt)}` : "no records"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-2 border-t border-line pt-2">
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-3">
          <Lock size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          A status request produces two log entries and one mark, so archiving it hides both. A run hides at most 5,000
          rows per trail; run it again to continue.
        </p>
        {overview.runs.length > 0 && (
          <p className="text-[11px] text-ink-3">
            Last run {dayOf(overview.runs[0].createdAt)}: {overview.runs[0].rowCount} row
            {overview.runs[0].rowCount === 1 ? "" : "s"} by {overview.runs[0].actorName}
          </p>
        )}
      </div>
    </section>
  );
}
