import type { Metadata } from "next";
import Link from "next/link";
import { Archive, ArrowDownToLine, ArrowUpRight, FileClock, Lock } from "lucide-react";
import { Chip, PageHeader } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { getStoredOperator } from "@/lib/auth/operator";
import { isAuthDisabled } from "@/lib/auth/session-rules";
import { AUDIT_PAGE_SIZE, AUDIT_SOURCE_CAP, auditSourceCounts, getAuditPage } from "@/lib/audit";
import { getRetentionOverview } from "@/lib/audit-retention";
import { AuditRetentionPanel } from "@/components/audit/AuditRetentionPanel";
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
export const metadata: Metadata = { title: "Audit log" };

const isSource = (value: string | undefined): value is AuditSource =>
  typeof value === "string" && (AUDIT_SOURCES as readonly string[]).includes(value);

const isState = (value: string | undefined): value is AuditState =>
  typeof value === "string" && (AUDIT_STATES as readonly string[]).includes(value);

const dayParam = (value: string | undefined) => {
  const raw = (value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
};

/** Rebuilds the current filter as a query string, for pagination and the CSV link. */
function toQuery(query: AuditQuery, overrides: Partial<Record<"page", number>> = {}): string {
  const params = new URLSearchParams();
  if (query.projectId !== null) params.set("project", String(query.projectId));
  if (query.actor) params.set("actor", query.actor);
  if (query.source !== "all") params.set("source", query.source);
  if (query.state !== "active") params.set("state", query.state);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  const page = overrides.page ?? query.page;
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * The audit log: seven append-only trails in one list, plus the retention runs that hide rows
 * from the default view. Reading is all it does — the only write is an archive run, which
 * marks rows and never deletes them.
 */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; actor?: string; source?: string; state?: string; from?: string; to?: string; page?: string }>;
}) {
  const [workspace, params, retention] = await Promise.all([getWorkspace(), searchParams, getRetentionOverview()]);
  const demoMode = isAuthDisabled();

  const requestedProject = Number(params?.project);
  const projectId =
    Number.isInteger(requestedProject) && workspace.projects.some((project) => project.id === requestedProject)
      ? requestedProject
      : null;
  const query: AuditQuery = {
    projectId,
    actor: typeof params?.actor === "string" ? params.actor.trim().slice(0, 80) : "",
    source: isSource(params?.source) ? params.source : "all",
    state: isState(params?.state) ? params.state : "active",
    from: dayParam(params?.from),
    to: dayParam(params?.to),
    page: Number.isInteger(Number(params?.page)) && Number(params?.page) > 0 ? Number(params?.page) : 1,
  };

  const [result, counts, operator] = await Promise.all([
    getAuditPage(query),
    auditSourceCounts(),
    getStoredOperator(workspace),
  ]);
  const csvQuery = toQuery({ ...query, page: 1 });

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Audit log" title="Every recorded action, in order">
        The app keeps append-only trails for delivery, meetings, context and money. This page reads seven of them: project
        activity, status requests, stand-ups, meetings, context documents, finance entries and revenue entries. Rows older than the
        retention window can be archived — hidden from the default list, never deleted from the trail.
      </PageHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
        <Chip tone="lake" dot>
          {result.total.toLocaleString()} {result.total === 1 ? "entry" : "entries"} in the current filter
        </Chip>
        {(Object.keys(counts) as AuditSource[]).map((source) => (
          <Chip key={source} tone="neutral">
            {AUDIT_SOURCE_LABEL[source]}: {counts[source]}
          </Chip>
        ))}
        {query.actor && (
          <Link href={`/audit/actor/${encodeURIComponent(query.actor)}`} className="btn btn-sm btn-ghost">
            <ArrowUpRight size={13} aria-hidden="true" /> Open this actor
          </Link>
        )}
        {result.archived > 0 && <Chip tone="plum">{result.archived} archived in this view</Chip>}
        <a href="#retention" className="btn btn-sm btn-ghost ml-auto">
          <Archive size={13} aria-hidden="true" /> Retention
        </a>
        <a href={`/api/audit/export${csvQuery}`} className="btn btn-sm btn-outline">
          <ArrowDownToLine size={13} aria-hidden="true" /> Export CSV
        </a>
      </div>

      <form method="get" action="/audit" className="card mt-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-7">
        <div className="lg:col-span-2">
          <label htmlFor="audit-project" className="label">
            Project
          </label>
          <select id="audit-project" name="project" defaultValue={projectId === null ? "" : String(projectId)} className="field">
            <option value="">Every project</option>
            {workspace.projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.code} — {project.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="audit-actor" className="label">
            Actor
          </label>
          <select id="audit-actor" name="actor" defaultValue={query.actor} className="field">
            <option value="">Anyone</option>
            {result.actors.map((actor) => (
              <option key={actor.key} value={actor.key}>
                {actor.name}
                {actor.hasId ? ` · #${actor.key.slice(3)}` : " · name only"} ({actor.count})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="audit-source" className="label">
            Trail
          </label>
          <select id="audit-source" name="source" defaultValue={query.source} className="field">
            <option value="all">Every trail</option>
            {AUDIT_SOURCES.map((source) => (
              <option key={source} value={source}>
                {AUDIT_SOURCE_LABEL[source]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="audit-state" className="label">
            Archived
          </label>
          <select id="audit-state" name="state" defaultValue={query.state} className="field">
            {AUDIT_STATES.map((state) => (
              <option key={state} value={state}>
                {AUDIT_STATE_LABEL[state]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="audit-from" className="label">
            From
          </label>
          <input id="audit-from" type="date" name="from" defaultValue={query.from} className="field" />
        </div>
        <div>
          <label htmlFor="audit-to" className="label">
            To
          </label>
          <div className="flex gap-1.5">
            <input id="audit-to" type="date" name="to" defaultValue={query.to} className="field" />
            <button type="submit" className="btn btn-sm btn-primary shrink-0">
              Filter
            </button>
          </div>
        </div>
      </form>

      <section className="card mt-4 overflow-hidden" aria-label="Audit entries">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="bg-paper text-[10px] tracking-wide uppercase text-ink-3">
                <th scope="col" className="px-3 py-2 font-semibold">When</th>
                <th scope="col" className="px-3 py-2 font-semibold">Trail</th>
                <th scope="col" className="px-3 py-2 font-semibold">Actor</th>
                <th scope="col" className="px-3 py-2 font-semibold">Project</th>
                <th scope="col" className="px-3 py-2 font-semibold">Action</th>
                <th scope="col" className="px-3 py-2 font-semibold">Detail</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Record</th>
              </tr>
            </thead>
            <tbody>
              {result.entries.map((entry) => (
                <tr key={entry.key} className="border-t border-line align-top">
                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-ink-3">
                    {entry.at.slice(0, 10)} {entry.at.slice(11, 16)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <Chip tone={entry.source === "audit" ? "plum" : "neutral"}>{AUDIT_SOURCE_LABEL[entry.source]}</Chip>
                      {entry.archived && <Chip tone="clay">Archived</Chip>}
                    </span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <Link
                      href={`/audit/actor/${encodeURIComponent(entry.actorKey)}`}
                      className="text-ink-2 hover:text-mint-800 hover:underline"
                      title={
                        entry.actorNameSource === "recorded"
                          ? "Name recorded when the row was written"
                          : entry.actorNameSource === "resolved"
                            ? "Name resolved from the current roster"
                            : "No actor recorded"
                      }
                    >
                      {entry.actorName}
                    </Link>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-ink-2">{entry.projectCode ?? "—"}</td>
                  <td className="px-3 py-2 font-semibold">{entry.action}</td>
                  <td className="px-3 py-2 text-ink-2">{entry.detail}</td>
                  <td className="px-3 py-2 text-right">
                    <Link href={entry.href} className="inline-flex items-center gap-1 text-[11px] font-semibold text-mint-800 hover:underline">
                      Open <ArrowUpRight size={11} aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              ))}
              {result.entries.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-ink-3">
                    Nothing matches this filter. Widen the dates or clear the project.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-2">
        <p className="flex items-center gap-1.5 text-[11px] text-ink-3">
          <Lock size={12} aria-hidden="true" /> Read-only, except archiving: a run hides rows and never deletes one, and
          records itself in this list.
        </p>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-ink-3">
            Page {result.page} of {result.pages} · {AUDIT_PAGE_SIZE} per page
          </span>
          {result.page > 1 && (
            <Link href={`/audit${toQuery(query, { page: result.page - 1 })}`} className="btn btn-sm btn-ghost">
              Previous
            </Link>
          )}
          {result.page < result.pages && (
            <Link href={`/audit${toQuery(query, { page: result.page + 1 })}`} className="btn btn-sm btn-ghost">
              Next
            </Link>
          )}
        </div>
      </div>

      <p className="mt-4 flex items-start gap-1.5 rounded-xl border border-line bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-3">
        <FileClock size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          Each trail is read newest-first up to {AUDIT_SOURCE_CAP.toLocaleString()} rows before filtering, which is the
          honest bound of this page at simulation scale. Context documents are not versioned, so their row reports the
          last save rather than every edit. Archived rows are still counted in the trail totals; only the list filters
          them out.
        </span>
      </p>

      <AuditRetentionPanel
        overview={retention}
        operator={operator.operator ? {
          id: operator.operator.id,
          name: operator.operator.name,
          title: operator.operator.title,
          rank: operator.operator.rank,
        } : null}
        operatorState={operator.state}
        demoMode={demoMode}
      />
    </div>
  );
}
