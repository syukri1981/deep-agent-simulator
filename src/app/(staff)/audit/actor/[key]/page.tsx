import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownToLine, ArrowLeft, ArrowUpRight, FileClock, Info, Lock } from "lucide-react";
import { Chip, PageHeader } from "@/components/ui";
import { AUDIT_SOURCE_CAP, getAuditActorPage } from "@/lib/audit";
import {
  AUDIT_SOURCES,
  AUDIT_SOURCE_LABEL,
  AUDIT_STATES,
  AUDIT_STATE_LABEL,
  type AuditQuery,
  type AuditSource,
  type AuditState,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Audit · actor" };

const isSource = (value: string | undefined): value is AuditSource =>
  typeof value === "string" && (AUDIT_SOURCES as readonly string[]).includes(value);

const isState = (value: string | undefined): value is AuditState =>
  typeof value === "string" && (AUDIT_STATES as readonly string[]).includes(value);

/** ISO timestamps are rendered as stored — UTC — exactly like the main audit list. */
const dayOf = (at: string) => at.slice(0, 10);
const clockOf = (at: string) => at.slice(11, 16);

const NAME_SOURCE_COPY: Record<"recorded" | "resolved" | "none", string> = {
  recorded: "Name as recorded with the row",
  resolved: "Name resolved from the roster",
  none: "No actor recorded",
};

const dayParam = (value: string | undefined) => {
  const raw = (value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
};

/**
 * The focused audit record for one actor.
 *
 * It reads the same normalised trail as `/audit`, with the same per-source cap and the same
 * archive marks — there is no second data path. Identity is the actor key: `id-7` for a bot
 * whose id the trail stores, `name-…` for rows with no actor id, so two bots that share a
 * name are never merged.
 */
export default async function AuditActorPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ source?: string; state?: string; from?: string; to?: string; page?: string }>;
}) {
  const [{ key }, filters] = await Promise.all([params, searchParams]);

  const query: AuditQuery = {
    projectId: null,
    actor: key,
    source: isSource(filters?.source) ? filters.source : "all",
    state: isState(filters?.state) ? filters.state : "active",
    from: dayParam(filters?.from),
    to: dayParam(filters?.to),
    page: Number.isInteger(Number(filters?.page)) && Number(filters?.page) > 0 ? Number(filters?.page) : 1,
  };

  const actor = await getAuditActorPage(key, query);

  // An unknown key is not an error page: say plainly that nothing matches and how keys are
  // formed. (The root `loading.tsx` boundary streams the shell, so `notFound()` here would
  // still answer 200 — an explicit state is more honest than a 404 that arrives too late.)
  if (!actor) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 py-12 sm:px-8">
        <Link href="/audit" className="inline-flex items-center gap-1 text-[12px] font-semibold text-ink-2 hover:text-ink">
          <ArrowLeft size={13} aria-hidden="true" /> Back to the audit log
        </Link>
        <h1 className="mt-3 font-display text-2xl font-bold">No record under that key</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
          The audit log has no entries for <code className="font-mono">{key}</code>, and no bot on the roster matches it.
          Actor keys are <code className="font-mono">id-&lt;bot id&gt;</code> for rows that recorded an actor, and{" "}
          <code className="font-mono">name-&lt;recorded name&gt;</code> for rows that did not — pick an actor from the filter
          on the audit log to open the right one.
        </p>
      </div>
    );
  }

  /** Keeps the filters when paging or exporting, so both always describe the same rows. */
  const toQuery = (overrides: Partial<Record<"page", number>> = {}) => {
    const params = new URLSearchParams();
    params.set("actor", actor.key);
    if (query.source !== "all") params.set("source", query.source);
    if (query.state !== "active") params.set("state", query.state);
    if (query.from) params.set("from", query.from);
    if (query.to) params.set("to", query.to);
    const page = overrides.page ?? query.page;
    if (page > 1) params.set("page", String(page));
    return params.toString();
  };

  return (
    <div className="mx-auto w-full max-w-[1080px] px-4 py-8 sm:px-8 lg:py-12">
      <Link href="/audit" className="inline-flex items-center gap-1 text-[12px] font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft size={13} aria-hidden="true" /> Back to the audit log
      </Link>

      <div className="mt-2">
        <PageHeader eyebrow="Audit · actor" title={actor.name}>
          Everything the seven append-only trails and the retention trail recorded under this actor, read through the same
          normaliser as the full log.
        </PageHeader>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
        <Chip tone="lake" dot>
          {actor.total} {actor.total === 1 ? "entry" : "entries"}
        </Chip>
        {actor.actorId !== null ? <Chip tone="neutral">bot #{actor.actorId}</Chip> : <Chip tone="neutral">no bot id in the trail</Chip>}
        {actor.current && <Chip tone="mint">{`${actor.current.title} · ${actor.current.rank}`}</Chip>}
        {actor.archived > 0 && <Chip tone="plum">{actor.archived} archived</Chip>}
        <Chip tone="neutral">{NAME_SOURCE_COPY[actor.nameSource]}</Chip>
        <a href={`/api/audit/export?${toQuery()}`} className="btn btn-sm btn-outline ml-auto">
          <ArrowDownToLine size={13} aria-hidden="true" /> Export this view
        </a>
      </div>

      <section aria-label="Actor summary" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card flex flex-col p-4">
          <p className="text-[12px] font-medium text-ink-2">Entries</p>
          <p className="mt-1 font-display text-2xl leading-none font-bold tabular-nums">{actor.total}</p>
          <p className="mt-auto pt-2 text-[11px] leading-snug text-ink-3">
            across {actor.trails.length} {actor.trails.length === 1 ? "trail" : "trails"}
          </p>
        </div>
        <div className="card flex flex-col p-4">
          <p className="text-[12px] font-medium text-ink-2">First recorded action</p>
          <p className="mt-1 font-mono text-[13px] leading-tight font-bold">{actor.first ? dayOf(actor.first.at) : "—"}</p>
          <p className="mt-auto pt-2 text-[11px] leading-snug text-ink-3">{actor.first?.action ?? "nothing recorded"}</p>
        </div>
        <div className="card flex flex-col p-4">
          <p className="text-[12px] font-medium text-ink-2">Last recorded action</p>
          <p className="mt-1 font-mono text-[13px] leading-tight font-bold">{actor.last ? dayOf(actor.last.at) : "—"}</p>
          <p className="mt-auto pt-2 text-[11px] leading-snug text-ink-3">{actor.last?.action ?? "nothing recorded"}</p>
        </div>
        <div className="card flex flex-col p-4">
          <p className="text-[12px] font-medium text-ink-2">Projects touched</p>
          <p className="mt-1 font-display text-2xl leading-none font-bold tabular-nums">{actor.projects.length}</p>
          <p className="mt-auto pt-2 text-[11px] leading-snug text-ink-3">
            {actor.projects.slice(0, 3).map((project) => project.code).join(", ") || "none"}
          </p>
        </div>
      </section>

      {(actor.current === null || actor.sameName.length > 0 || actor.nameSource !== "recorded") && (
        <div className="mt-3 space-y-1.5 rounded-xl border border-line bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-3">
          {actor.nameSource !== "recorded" && (
            <p className="flex items-start gap-1.5">
              <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              Some of these rows were written before the trail stored the actor&apos;s name, so their name is resolved from
              the roster now. Newer rows keep the name they were written with.
            </p>
          )}
          {actor.current === null && (
            <p className="flex items-start gap-1.5">
              <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              This bot is no longer on the roster. Its rows keep the name they were recorded with; a bot deleted before the
              name snapshot existed shows as &ldquo;System&rdquo; because the trail only kept the id.
            </p>
          )}
          {actor.sameName.length > 0 && (
            <p className="flex items-start gap-1.5">
              <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              Another bot is also called {actor.name}:{" "}
              {actor.sameName.map((other, index) => (
                <span key={other.id}>
                  {index > 0 ? ", " : ""}
                  <Link href={`/audit/actor/id-${other.id}`} className="font-semibold text-mint-800 hover:underline">
                    #{other.id} {other.title}
                  </Link>
                </span>
              ))}
              . Their entries are kept under their own id and are not merged into this page.
            </p>
          )}
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="card overflow-hidden" aria-labelledby="actor-trails">
          <h2 id="actor-trails" className="border-b border-line px-4 py-2.5 font-display text-[14px] font-bold">
            Per-trail breakdown
          </h2>
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="bg-paper text-[10px] tracking-wide uppercase text-ink-3">
                <th scope="col" className="px-4 py-1.5 font-semibold">Trail</th>
                <th scope="col" className="px-4 py-1.5 text-right font-semibold">Entries</th>
              </tr>
            </thead>
            <tbody>
              {actor.trails.map((trail) => (
                <tr key={trail.source} className="border-t border-line">
                  <td className="px-4 py-1.5">{trail.label}</td>
                  <td className="px-4 py-1.5 text-right font-mono tabular-nums">{trail.count}</td>
                </tr>
              ))}
              {actor.trails.length === 0 && (
                <tr>
                  <td colSpan={2} className="px-4 py-4 text-center text-ink-3">
                    Nothing recorded for this actor yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className="card overflow-hidden" aria-labelledby="actor-projects">
          <h2 id="actor-projects" className="border-b border-line px-4 py-2.5 font-display text-[14px] font-bold">
            Projects touched
          </h2>
          {actor.projects.length ? (
            <ul className="divide-y divide-line text-[12px]">
              {actor.projects.map((project) => (
                <li key={project.id} className="flex items-center justify-between gap-2 px-4 py-1.5">
                  <Link href={`/dashboard?project=${project.id}`} className="font-mono text-[11px] font-semibold text-mint-800 hover:underline">
                    {project.code}
                  </Link>
                  <span className="font-mono text-[11px] tabular-nums text-ink-3">{project.count}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-[12px] text-ink-3">No project-scoped entries — this actor works on meetings, context or money.</p>
          )}
        </section>
      </div>

      <form method="get" className="card mt-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label htmlFor="actor-source" className="label">
            Trail
          </label>
          <select id="actor-source" name="source" defaultValue={query.source} className="field">
            <option value="all">Every trail</option>
            {AUDIT_SOURCES.map((source) => (
              <option key={source} value={source}>
                {AUDIT_SOURCE_LABEL[source]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="actor-state" className="label">
            Archived
          </label>
          <select id="actor-state" name="state" defaultValue={query.state} className="field">
            {AUDIT_STATES.map((state) => (
              <option key={state} value={state}>
                {AUDIT_STATE_LABEL[state]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="actor-from" className="label">
            From
          </label>
          <input id="actor-from" type="date" name="from" defaultValue={query.from} className="field" />
        </div>
        <div>
          <label htmlFor="actor-to" className="label">
            To
          </label>
          <input id="actor-to" type="date" name="to" defaultValue={query.to} className="field" />
        </div>
        <div className="flex items-end">
          <button type="submit" className="btn btn-primary w-full">
            Filter
          </button>
        </div>
      </form>

      <section className="card mt-4 overflow-hidden" aria-label="Actor timeline">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h2 className="font-display text-[14px] font-bold">Timeline</h2>
          <span className="text-[11px] text-ink-3">
            {actor.filteredTotal} of {actor.total} entries match · page {actor.page} of {actor.pages}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="bg-paper text-[10px] tracking-wide uppercase text-ink-3">
                <th scope="col" className="px-3 py-2 font-semibold">When</th>
                <th scope="col" className="px-3 py-2 font-semibold">Trail</th>
                <th scope="col" className="px-3 py-2 font-semibold">Action</th>
                <th scope="col" className="px-3 py-2 font-semibold">Detail</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Record</th>
              </tr>
            </thead>
            <tbody>
              {actor.entries.map((entry) => (
                <tr key={entry.key} className="border-t border-line align-top">
                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-ink-3">
                    {dayOf(entry.at)} {clockOf(entry.at)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <Chip tone={entry.source === "audit" ? "plum" : "neutral"}>{AUDIT_SOURCE_LABEL[entry.source]}</Chip>
                      {entry.archived && <Chip tone="clay">Archived</Chip>}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-semibold">{entry.action}</td>
                  <td className="px-3 py-2 text-ink-2">{entry.detail}</td>
                  <td className="px-3 py-2 text-right">
                    <Link href={entry.href} className="inline-flex items-center gap-1 text-[11px] font-semibold text-mint-800 hover:underline">
                      Open <ArrowUpRight size={11} aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              ))}
              {actor.entries.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-ink-3">
                    Nothing matches this filter for this actor.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-2">
        <p className="flex items-center gap-1.5 text-[11px] text-ink-3">
          <Lock size={12} aria-hidden="true" /> Read-only. This page exposes no way to change or remove a record.
        </p>
        <div className="flex items-center gap-1.5">
          {actor.page > 1 && (
            <Link href={`/audit/actor/${encodeURIComponent(actor.key)}?${toQuery({ page: actor.page - 1 })}`} className="btn btn-sm btn-ghost">
              Previous
            </Link>
          )}
          {actor.page < actor.pages && (
            <Link href={`/audit/actor/${encodeURIComponent(actor.key)}?${toQuery({ page: actor.page + 1 })}`} className="btn btn-sm btn-ghost">
              Next
            </Link>
          )}
        </div>
      </div>

      <p className="mt-4 flex items-start gap-1.5 rounded-xl border border-line bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-3">
        <FileClock size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          This view uses the same normaliser and the same {AUDIT_SOURCE_CAP.toLocaleString()}-row read cap as the main log,
          so its totals can never disagree with it. Rows with no actor id are grouped by the name they were recorded with,
          which is why those pages use a <code className="font-mono">name-</code> key instead of a bot id.
        </span>
      </p>
    </div>
  );
}
