"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Bell, Check, CheckCheck, Inbox, X } from "lucide-react";
import { dismissNotification, markAllNotificationsRead, markNotificationRead, setInboxAgent } from "@/app/actions";
import { Chip, PageHeader } from "@/components/ui";
import { inboxTimestamp, notificationTone } from "@/lib/notifications";
import { NOTIFICATION_CATEGORY_LABEL, type AgentDTO, type InboxFilter, type NotificationDTO } from "@/lib/types";

const FILTERS: { key: InboxFilter; label: string }[] = [
  { key: "all", label: "Open" },
  { key: "unread", label: "Unread" },
  { key: "read", label: "Read" },
  { key: "dismissed", label: "Dismissed" },
];

interface Counts {
  unread: number;
  read: number;
  dismissed: number;
  total: number;
}

export function NotificationsView({
  agents,
  agentId,
  agentName,
  items,
  counts,
  filter,
}: {
  agents: AgentDTO[];
  agentId: number;
  agentName: string;
  items: NotificationDTO[];
  counts: Counts;
  filter: InboxFilter;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function run(action: () => Promise<{ ok: boolean; error?: string }>, okText?: string) {
    if (busy) return;
    setBusy(true);
    setFlash(null);
    try {
      const result = await action();
      if (result.ok) {
        if (okText) setFlash({ tone: "ok", text: okText });
        router.refresh();
      } else {
        setFlash({ tone: "error", text: result.error ?? "That did not work. Please try again." });
      }
    } catch {
      setFlash({ tone: "error", text: "The inbox could not be updated. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function switchBot(next: number) {
    await run(() => setInboxAgent(next));
  }

  return (
    <div className="mx-auto w-full max-w-[1080px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Inbox" title="What the company told this bot">
        Notifications are written when a real workspace event happens — a status request, a blocker, a sprint closing,
        a gate closing, a summons or a newly published context document. Read and dismissed state is stored per bot;
        nothing is rewritten when the underlying record changes.
      </PageHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
        <Chip tone={counts.unread ? "clay" : "mint"} dot>
          {counts.unread} unread
        </Chip>
        <Chip tone="neutral">{counts.read} read</Chip>
        <Chip tone="neutral">{counts.dismissed} dismissed</Chip>
        <label className="ml-auto flex items-center gap-2">
          <span className="text-[11px] font-semibold tracking-wide uppercase text-ink-3">Inbox of</span>
          <select
            className="field min-h-9 w-auto py-1 text-[12px]"
            value={agentId}
            onChange={(event) => void switchBot(Number(event.target.value))}
            aria-label="Choose whose inbox to open"
          >
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name} — {agent.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {FILTERS.map((entry) => (
          <Link
            key={entry.key}
            href={entry.key === "all" ? "/notifications" : `/notifications?filter=${entry.key}`}
            aria-current={entry.key === filter ? "page" : undefined}
            className={`rounded-full px-2.5 py-1 text-[12px] font-semibold transition-colors ${
              entry.key === filter ? "bg-ink text-on-ink" : "bg-paper text-ink-2 ring-1 ring-line ring-inset hover:text-ink"
            }`}
          >
            {entry.label}
          </Link>
        ))}
        <button
          type="button"
          className="btn btn-sm btn-outline ml-auto"
          disabled={busy || counts.unread === 0}
          onClick={() => void run(() => markAllNotificationsRead(), "Unread notifications marked as read.")}
        >
          <CheckCheck size={14} aria-hidden="true" /> Mark all read
        </button>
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

      <section aria-label={`${agentName}'s notifications`} className="mt-4 space-y-2">
        {items.length === 0 && (
          <div className="card flex flex-col items-center gap-2 px-4 py-10 text-center">
            <Inbox size={28} className="text-ink-3" aria-hidden="true" />
            <p className="font-display text-[15px] font-bold">
              {filter === "dismissed" ? "Nothing has been dismissed" : `Nothing ${filter === "unread" ? "unread " : ""}for ${agentName}`}
            </p>
            <p className="max-w-md text-[12px] leading-relaxed text-ink-3">
              Events appear here as they happen: ask the CTO view for a status update, block a task on a project, run a
              stand-up that closes a sprint, or publish a context document at this bot&apos;s rank.
            </p>
          </div>
        )}

        {items.map((item) => {
          const unread = item.readAt === null;
          return (
            <article
              key={item.id}
              className={`card flex flex-wrap items-start gap-x-3 gap-y-2 p-3.5 ${unread ? "border-l-4 border-l-clay-400" : ""}`}
            >
              <span className="mt-0.5 text-ink-3" aria-hidden="true">
                <Bell size={15} />
              </span>
              <div className="min-w-0 flex-1 basis-64">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={notificationTone[item.category]}>{NOTIFICATION_CATEGORY_LABEL[item.category]}</Chip>
                  {item.projectCode && <span className="font-mono text-[11px] font-semibold text-ink-2">{item.projectCode}</span>}
                  {unread && <span className="text-[10px] font-semibold tracking-wide uppercase text-clay-800">New</span>}
                  <span className="ml-auto font-mono text-[10px] text-ink-3">{inboxTimestamp(item.createdAt)}</span>
                </div>
                <p className="mt-1 text-[13px] font-semibold">{item.title}</p>
                <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{item.body}</p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <Link href={item.href} className="btn btn-sm btn-ghost">
                  Open <ArrowUpRight size={12} aria-hidden="true" />
                </Link>
                {unread && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={busy}
                    aria-label={`Mark “${item.title}” read`}
                    onClick={() => void run(() => markNotificationRead(item.id))}
                  >
                    <Check size={14} aria-hidden="true" />
                  </button>
                )}
                {item.dismissedAt === null && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={busy}
                    aria-label={`Dismiss “${item.title}”`}
                    onClick={() => void run(() => dismissNotification(item.id), "Dismissed. The row is kept for the audit trail.")}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>

      <section className="card mt-5 p-4" aria-labelledby="inbox-rules">
        <h2 id="inbox-rules" className="font-display text-[15px] font-bold">
          Who gets what
        </h2>
        <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-ink-2">
          <li>
            <strong className="font-semibold text-ink">Status request</strong> — only the manager the CTO addressed it to.
          </li>
          <li>
            <strong className="font-semibold text-ink">Blocked task, sprint closure, gate closed</strong> — the project
            lead, the team, and the lead&apos;s management chain up to the General Manager. A missed sprint commitment also
            raises a separate over-run notice.
          </li>
          <li>
            <strong className="font-semibold text-ink">Urgent meeting</strong> — the invitees who were summoned.
          </li>
          <li>
            <strong className="font-semibold text-ink">New context</strong> — every bot that may read the document, so the
            audience rule in Context management decides the recipients.
          </li>
        </ul>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
          Recipients come from the same hierarchy and rank rules that govern meetings and context visibility — the inbox
          never keeps a second copy of those rules. Each event writes at most one row per bot, so retrying an action cannot
          duplicate a notification.
        </p>
      </section>
    </div>
  );
}
