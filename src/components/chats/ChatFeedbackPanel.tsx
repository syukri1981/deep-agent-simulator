"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Archive, BarChart3, Info } from "lucide-react";
import { archiveChatFeedback } from "@/app/actions";
import { Chip } from "@/components/ui";
import type { ChatFeedbackSummaryDTO } from "@/lib/chat-feedback-format";

/**
 * Owner-CEO validation summary. This is deliberately not an audit or AI-call view: it counts
 * votes and clicks only, with no human identity, prompt/body text or record values.
 */
export default function ChatFeedbackPanel({ summary }: { summary: ChatFeedbackSummaryDTO }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function archive() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await archiveChatFeedback();
      setMessage(result.ok ? `${result.data.hidden} event(s) archived. Nothing was deleted.` : result.error);
      if (result.ok) startTransition(() => router.refresh());
    } catch {
      setMessage("The archive could not be requested. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="chat-feedback-title" className="card mt-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="chat-feedback-title" className="flex items-center gap-2 font-display text-lg font-bold">
          <BarChart3 size={17} className="text-mint-800" aria-hidden="true" />
          Chat feedback
        </h2>
        <Chip tone="mint" dot>
          Owner-CEO only
        </Chip>
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
        A validation signal from helpful/not-helpful votes and chip or link clicks. Not an audit trail and not AI-call
        telemetry: no names, replies, arguments or record values are captured. The shared staff login does not identify
        individual people.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl bg-paper p-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Events</p>
          <p className="font-display text-xl font-bold">{summary.totalEvents.toLocaleString()}</p>
          {summary.truncated && <p className="text-[11px] text-ink-3">Showing the newest 5,000 only</p>}
        </div>
        <div className="rounded-xl bg-paper p-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Latest helpful votes</p>
          <p className="font-display text-xl font-bold">
            {summary.helpful.toLocaleString()} <span className="text-[12px] font-normal text-ink-3">yes</span> ·{" "}
            {summary.notHelpful.toLocaleString()} <span className="text-[12px] font-normal text-ink-3">no</span>
          </p>
          <p className="text-[11px] text-ink-3">{summary.helpfulRate === null ? "No votes yet" : `${summary.helpfulRate}% helpful`}</p>
        </div>
        <div className="rounded-xl bg-paper p-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Chip and link clicks</p>
          <p className="font-display text-xl font-bold">{summary.clicks.toLocaleString()}</p>
          <p className="text-[11px] text-ink-3">Paths or hostnames only</p>
        </div>
        <div className="rounded-xl bg-paper p-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Retention</p>
          <p className="font-display text-xl font-bold">{summary.retentionDays} days</p>
          <p className="text-[11px] text-ink-3">Archive only · never delete</p>
        </div>
      </div>

      {summary.topTargets.length > 0 && (
        <div className="mt-4">
          <h3 className="text-[13px] font-bold">Most-clicked targets</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {summary.topTargets.map((target) => (
              <li key={`${target.kind}:${target.ref}`} className="rounded-full border border-line bg-paper px-3 py-1 text-[12px]">
                <span className="font-semibold">{target.ref || "(unknown)"}</span>
                <span className="ml-2 text-ink-3">{target.count} · {target.kind || "unknown"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <button type="button" onClick={() => void archive()} disabled={busy || summary.candidates === 0} className="btn btn-sm btn-outline">
          <Archive size={14} aria-hidden="true" />
          {busy ? "Archiving…" : `Archive older than ${summary.retentionDays} days`}
        </button>
        <span className="text-[12px] text-ink-3">{summary.candidates.toLocaleString()} active event(s) outside the window</span>
      </div>
      {message && <p role="status" className="mt-2 text-[12px] text-ink-2">{message}</p>}
      <p className="mt-2 flex gap-2 text-[11px] leading-relaxed text-ink-3">
        <Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        Older events leave this summary when archived but stay in their own table with an archive timestamp. No option
        keeps them active indefinitely.
      </p>
    </section>
  );
}
