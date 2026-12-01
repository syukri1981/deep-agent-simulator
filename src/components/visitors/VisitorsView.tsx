import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { BotAvatar, Chip, LocalTime, PageHeader } from "@/components/ui";
import type { AgentDTO } from "@/lib/types";
import type { VisitorLogRecord } from "@/lib/visitor-log";
import VisitorActions from "./VisitorActions";

/** Server-rendered guard view. Access codes are only included on this authenticated page. */
export default function VisitorsView({ records, agents }: { records: VisitorLogRecord[]; agents: AgentDTO[] }) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const today = new Date().toISOString().slice(0, 10);
  const onSite = records.filter((record) => !record.visitor.checkedOutAt).length;
  const checkedInToday = records.filter((record) => record.visitor.checkedInAt.slice(0, 10) === today).length;
  const checkInLink = (
    <Link href="/?panel=guard" className="btn btn-primary">
      <ShieldCheck size={17} aria-hidden="true" />
      Check in a visitor
    </Link>
  );

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Front door" title="Visitor log" aside={checkInLink}>
        Staff-only check-in and check-out log. Guest tour passes and their expiry are shown here for the guard only.
      </PageHeader>

      <dl className="mt-8 grid grid-cols-2 gap-3 sm:max-w-md">
        <div className="card p-4 sm:p-5">
          <dt className="text-[13px] font-medium text-ink-2">On site now</dt>
          <dd className="mt-2 font-display text-4xl leading-none font-bold tabular-nums">{onSite}</dd>
        </div>
        <div className="card p-4 sm:p-5">
          <dt className="text-[13px] font-medium text-ink-2">Checked in today</dt>
          <dd className="mt-2 font-display text-4xl leading-none font-bold tabular-nums">{checkedInToday}</dd>
        </div>
      </dl>

      {records.length === 0 ? (
        <div className="card mt-6 p-8 text-center">
          <h2 className="font-display text-xl font-bold">No visitors yet</h2>
          <p className="mx-auto mt-2 max-w-md text-[15px] leading-relaxed text-ink-2">
            When someone checks in with the guard at the front door, their badge and guest-pass expiry appear here.
          </p>
          <div className="mt-5">{checkInLink}</div>
        </div>
      ) : (
        <section className="card mt-6 overflow-hidden" aria-label="Visitors">
          <ul className="divide-y divide-line">
            {records.map(({ visitor, accessCode, accessExpiresAt, accessExpired }) => {
              const host = visitor.hostId ? byId.get(visitor.hostId) : undefined;
              const checkedOut = Boolean(visitor.checkedOutAt);
              return (
                <li key={visitor.id} className="px-4 py-4 sm:px-5">
                  <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold">{visitor.fullName}</p>
                      <p className="truncate text-[13px] text-ink-2">{visitor.company || "No company given"} · {visitor.gender}</p>
                      <p className="mt-2 text-sm">{visitor.purpose}</p>
                      <p className="mt-1 flex items-center gap-2 text-sm text-ink-2">
                        {host ? <><BotAvatar agent={host} size={22} /> {host.name}</> : "No host"}
                      </p>
                    </div>
                    <div className="space-y-2">
                      <p className="text-[11px] font-medium text-ink-3">Visitor badge</p>
                      <p className="font-mono text-[13px] font-semibold">{visitor.badgeCode}</p>
                      <p className="text-[12px] text-ink-2">Checked in <LocalTime iso={visitor.checkedInAt} mode="datetime" /></p>
                      {visitor.checkedOutAt && <p className="text-[12px] text-ink-2">Checked out <LocalTime iso={visitor.checkedOutAt} mode="datetime" /></p>}
                    </div>
                    <div className="space-y-3 lg:text-right">
                      {checkedOut ? (
                        <Chip tone="neutral">Visit ended</Chip>
                      ) : (
                        <Chip tone="mint" dot>On site</Chip>
                      )}
                      {!checkedOut && (
                        <div className="rounded-xl border border-line bg-paper p-3 text-left lg:ml-auto lg:max-w-sm">
                          <p className="text-[11px] font-semibold text-ink-2">Guard-only tour pass</p>
                          {accessCode ? (
                            <p className="mt-1 font-mono text-xl font-bold tracking-[0.18em]" data-guard-access-code="true">
                              {accessCode}
                            </p>
                          ) : (
                            <p className="mt-1 text-[12px] text-ink-3">No active pass. Reissue one below.</p>
                          )}
                          {accessExpiresAt && (
                            <p className="mt-1 text-[12px] text-ink-2">
                              {accessExpired ? "Expired" : "Expires"} <LocalTime iso={accessExpiresAt.toISOString()} mode="datetime" />
                            </p>
                          )}
                        </div>
                      )}
                      <VisitorActions visitorId={visitor.id} checkedOut={checkedOut} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
