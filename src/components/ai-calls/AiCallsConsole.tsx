"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Gauge,
  Lock,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { archiveAiCalls, saveAiCallObservabilitySettings } from "@/app/actions";
import { Chip, type Tone } from "@/components/ui";
import {
  AI_CALL_ERROR_CATEGORY_LABEL,
  AI_CALL_MAX_BODY_CHARS,
  AI_CALL_MAX_RETENTION_DAYS,
  AI_CALL_PAGE_SIZE,
  AI_CALL_STATES,
  AI_CALL_STATUS_LABEL,
  AI_CALL_STATUSES,
  AI_CALL_WORKFLOW_LABEL,
  AI_CALL_WORKFLOWS,
  PROVIDERS,
  PROVIDER_LABEL,
  type AgentDTO,
  type AiCallAggregateDTO,
  type AiCallDetailDTO,
  type AiCallFilters,
  type AiCallObservabilitySettingsDTO,
  type AiCallPageDTO,
  type AiCallState,
  type AiCallStatus,
  type AiCallWorkflow,
  type Provider,
} from "@/lib/types";

/** Rows a body preview renders before the operator asks for the rest of what was stored. */
const BODY_PREVIEW_CHARS = 8_000;

const STATUS_TONE: Record<AiCallStatus, Tone> = {
  success: "mint",
  error: "clay",
  timeout: "sun",
  malformed: "plum",
  empty: "neutral",
};

const WORKFLOW_TONE: Record<AiCallWorkflow, Tone> = {
  chat: "lake",
  scrum: "mint",
  meeting: "plum",
  sdlc_report: "sun",
  tools: "clay",
  employee_chat: "lake",
};

const dayOf = (iso: string) => iso.slice(0, 10);
const timeOf = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
const num = (value: number | null | undefined) => (value === null || value === undefined ? "—" : value.toLocaleString("en-US"));

/** Rebuilds the URL for a filter change, always dropping `page` unless a page is named. */
function hrefFor(filters: AiCallFilters, call: string | null, overrides: Partial<{ page: number; call: string | null }> = {}): string {
  const params = new URLSearchParams();
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.provider !== "all") params.set("provider", filters.provider);
  if (filters.modelId) params.set("model", filters.modelId);
  if (filters.workflow !== "all") params.set("workflow", filters.workflow);
  if (filters.actorId !== null) params.set("actor", String(filters.actorId));
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.archived !== "active") params.set("archived", filters.archived);
  const page = overrides.page ?? 1;
  if (page > 1) params.set("page", String(page));
  const selected = overrides.call === undefined ? call : overrides.call;
  if (selected) params.set("call", selected);
  const text = params.toString();
  return text ? `/ai-calls?${text}` : "/ai-calls";
}

/**
 * The AI Calls console: a filter bar, the aggregate visualiser, the call history and one call's
 * diagnostics. Reading is all the page does; the only writes are the CEO-gated settings and
 * archive actions below, and neither deletes a row.
 *
 * Token figures on this page come from the provider. Prompt-layer character counts are
 * estimates and say so. A call whose provider reported nothing says "no usage reported" rather
 * than showing a zero, which would read as a measurement.
 */
export function AiCallsConsole({
  filters,
  page,
  aggregates,
  detail,
  requestedCallId,
  settings,
  agents,
  isCeo,
  demoMode,
  archivedCount,
  outsideWindow,
}: {
  filters: AiCallFilters;
  page: AiCallPageDTO;
  aggregates: AiCallAggregateDTO[];
  detail: AiCallDetailDTO | null;
  /** The `call` param as requested, so an unknown id can be named honestly. */
  requestedCallId: string | null;
  settings: AiCallObservabilitySettingsDTO;
  agents: AgentDTO[];
  isCeo: boolean;
  demoMode: boolean;
  archivedCount: number;
  outsideWindow: number;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const refresh = () => startTransition(() => router.refresh());

  return (
    <>
      <FilterBar filters={filters} agents={agents} />

      <AggregatePanel aggregates={aggregates} filters={filters} />

      {/* Keyed on the selection so the expand/collapse state resets with the call it belongs
          to — a stale "show more" from the previous body would be misleading. */}
      <DetailPanel
        key={detail?.callId ?? requestedCallId ?? "none"}
        detail={detail}
        requestedCallId={requestedCallId}
        filters={filters}
      />

      <HistoryTable page={page} filters={filters} selectedCall={requestedCallId} archivedCount={archivedCount} />

      <ObservabilitySettings settings={settings} isCeo={isCeo} demoMode={demoMode} outsideWindow={outsideWindow} onDone={refresh} />
    </>
  );
}

/* ---------- filter bar ---------- */

function FilterBar({ filters, agents }: { filters: AiCallFilters; agents: AgentDTO[] }) {
  const sortedAgents = [...agents].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <form method="get" action="/ai-calls" className="card mt-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <label htmlFor="ai-from" className="label">
          From
        </label>
        <input id="ai-from" type="date" name="from" defaultValue={filters.from} className="field" />
      </div>
      <div>
        <label htmlFor="ai-to" className="label">
          To
        </label>
        <input id="ai-to" type="date" name="to" defaultValue={filters.to} className="field" />
      </div>
      <div>
        <label htmlFor="ai-provider" className="label">
          Provider
        </label>
        <select id="ai-provider" name="provider" defaultValue={filters.provider} className="field">
          <option value="all">Every provider</option>
          {PROVIDERS.map((provider) => (
            <option key={provider} value={provider}>
              {PROVIDER_LABEL[provider]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="ai-model" className="label">
          Model contains
        </label>
        <input
          id="ai-model"
          type="search"
          name="model"
          defaultValue={filters.modelId}
          placeholder="e.g. claude"
          className="field"
          maxLength={120}
        />
      </div>
      <div>
        <label htmlFor="ai-workflow" className="label">
          Workflow
        </label>
        <select id="ai-workflow" name="workflow" defaultValue={filters.workflow} className="field">
          <option value="all">Every workflow</option>
          {AI_CALL_WORKFLOWS.map((workflow) => (
            <option key={workflow} value={workflow}>
              {AI_CALL_WORKFLOW_LABEL[workflow]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="ai-actor" className="label">
          Bot
        </label>
        <select id="ai-actor" name="actor" defaultValue={filters.actorId === null ? "" : String(filters.actorId)} className="field">
          <option value="">Every bot</option>
          {sortedAgents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name} — {agent.title}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="ai-status" className="label">
          Status
        </label>
        <select id="ai-status" name="status" defaultValue={filters.status} className="field">
          <option value="all">Every status</option>
          {AI_CALL_STATUSES.map((status) => (
            <option key={status} value={status}>
              {AI_CALL_STATUS_LABEL[status]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="ai-archived" className="label">
          Archived
        </label>
        <div className="flex gap-1.5">
          <select id="ai-archived" name="archived" defaultValue={filters.archived} className="field">
            {AI_CALL_STATES.map((state) => (
              <option key={state} value={state}>
                {state === "active" ? "Active only" : state === "archived" ? "Archived only" : "Active and archived"}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn-sm btn-primary shrink-0">
            Filter
          </button>
        </div>
      </div>
    </form>
  );
}

/* ---------- aggregate visualiser ---------- */

function AggregatePanel({ aggregates, filters }: { aggregates: AiCallAggregateDTO[]; filters: AiCallFilters }) {
  const totals = aggregates.reduce(
    (acc, group) => ({
      calls: acc.calls + group.calls,
      errors: acc.errors + group.errors,
      inputTokens: acc.inputTokens + group.inputTokens,
      outputTokens: acc.outputTokens + group.outputTokens,
      cacheReadTokens: acc.cacheReadTokens + group.cacheReadTokens,
      reported: acc.reported + group.reported,
    }),
    { calls: 0, errors: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, reported: 0 },
  );
  const errorRate = totals.calls ? Math.round((totals.errors / totals.calls) * 1000) / 10 : 0;

  return (
    <section className="card mt-4 p-4" aria-labelledby="ai-aggregates-title">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ai-aggregates-title" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
          <Gauge size={15} className="text-mint-800" aria-hidden="true" /> Usage and latency
        </h2>
        <Chip tone="lake" dot>
          {totals.calls.toLocaleString()} {totals.calls === 1 ? "call" : "calls"} in this filter
        </Chip>
        <Chip tone={totals.errors ? "clay" : "mint"}>
          {totals.errors.toLocaleString()} not successful · {errorRate}%
        </Chip>
        <Chip tone="neutral">Provider-reported tokens</Chip>
        <span className="ml-auto text-[11px] text-ink-3">
          {totals.reported.toLocaleString()} of {totals.calls.toLocaleString()} calls reported usage
        </span>
      </div>

      <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Input tokens", value: totals.inputTokens, hint: "provider-reported" },
          { label: "Output tokens", value: totals.outputTokens, hint: "provider-reported" },
          { label: "Cache read", value: totals.cacheReadTokens, hint: "provider-reported" },
          { label: "Reported calls", value: totals.reported, hint: "of all calls in view" },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl border border-line bg-paper px-3 py-2">
            <dt className="text-[10px] tracking-wide uppercase text-ink-3">{stat.label}</dt>
            <dd className="mt-0.5 font-display text-[19px] font-bold tabular-nums">
              {stat.value.toLocaleString("en-US")}
            </dd>
            <p className="text-[10px] text-ink-3">{stat.hint}</p>
          </div>
        ))}
      </dl>

      {aggregates.length === 0 ? (
        <p className="mt-3 rounded-xl border border-line bg-paper px-3 py-3 text-[12px] text-ink-3">
          No calls match this filter, so there is nothing to chart. Widen the dates or clear the model.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-[12px]">
            <caption className="sr-only">
              Calls, failures, provider-reported tokens and latency per provider, model and workflow
            </caption>
            <thead>
              <tr className="bg-paper text-[10px] tracking-wide uppercase text-ink-3">
                <th scope="col" className="px-3 py-2 font-semibold">Provider / model</th>
                <th scope="col" className="px-3 py-2 font-semibold">Workflow</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Calls</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Failed</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Input</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Output</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Cache read</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Avg</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">p95 (sampled)</th>
              </tr>
            </thead>
            <tbody>
              {aggregates.map((group) => {
                const key = `${group.provider}:${group.modelId}:${group.workflow}`;
                const drill = hrefFor(
                  { ...filters, provider: group.provider, modelId: group.modelId, workflow: group.workflow },
                  null,
                );
                return (
                  <tr key={key} className="border-t border-line align-middle">
                    <td className="px-3 py-2">
                      <a
                        href={drill}
                        className="font-mono text-[11px] font-semibold text-mint-800 hover:underline"
                        title="Narrow the page to this provider, model and workflow"
                      >
                        {PROVIDER_LABEL[group.provider]} · {group.modelId}
                      </a>
                    </td>
                    <td className="px-3 py-2">
                      <Chip tone={WORKFLOW_TONE[group.workflow]}>{AI_CALL_WORKFLOW_LABEL[group.workflow]}</Chip>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{group.calls.toLocaleString("en-US")}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${group.errors ? "font-semibold text-clay-800" : ""}`}>
                      {group.errors.toLocaleString("en-US")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {group.reported === 0 ? <NoUsage /> : group.inputTokens.toLocaleString("en-US")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {group.reported === 0 ? <NoUsage /> : group.outputTokens.toLocaleString("en-US")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {group.reported === 0 ? <NoUsage /> : group.cacheReadTokens.toLocaleString("en-US")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(group.avgLatencyMs)} ms</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(group.p95LatencyMs)} ms</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        Token columns are the counts the provider returned; calls that reported nothing say{" "}
        <span className="font-semibold">no usage reported</span> and are never estimated. p95 is taken from at most 200
        latencies per group, so it is a sample, not the exact percentile.
      </p>
    </section>
  );
}

function NoUsage() {
  return <span className="text-[10px] font-semibold text-ink-3">no usage reported</span>;
}

/* ---------- detail panel ---------- */

function DetailPanel({
  detail,
  requestedCallId,
  filters,
}: {
  detail: AiCallDetailDTO | null;
  requestedCallId: string | null;
  filters: AiCallFilters;
}) {
  // The console keys this component on the selected call, so this state always starts fresh.
  const [showAllBody, setShowAllBody] = useState(false);
  const [showRawUsage, setShowRawUsage] = useState(false);

  if (!requestedCallId) return null;

  const back = hrefFor(filters, null, { call: null });

  if (!detail) {
    return (
      <section className="card mt-4 p-4" aria-labelledby="ai-detail-missing">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="ai-detail-missing" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
            <AlertTriangle size={15} className="text-clay-800" aria-hidden="true" /> That call is no longer available.
          </h2>
          <a href={back} className="btn btn-sm btn-ghost ml-auto">
            <ArrowLeft size={13} aria-hidden="true" /> Back to the list
          </a>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
          No record matches <code className="font-mono text-[11px]">{requestedCallId}</code>. A call id is only ever
          removed by a database reset — retention hides a row instead, so try the{" "}
          <a href={hrefFor({ ...filters, archived: "archived" }, null)} className="font-semibold text-mint-800 hover:underline">
            archived view
          </a>
          .
        </p>
      </section>
    );
  }

  const metadata: { label: string; value: React.ReactNode }[] = [
    { label: "Call id", value: <code className="font-mono text-[11px] break-all">{detail.callId}</code> },
    { label: "Recorded", value: timeOf(detail.createdAt) },
    { label: "Provider", value: `${PROVIDER_LABEL[detail.provider]} · ${detail.modelId}` },
    { label: "Workflow", value: AI_CALL_WORKFLOW_LABEL[detail.workflow] },
    { label: "Bot", value: detail.actorName || "System" },
    { label: "Status", value: AI_CALL_STATUS_LABEL[detail.status] },
    { label: "Failure class", value: detail.errorCategory ? AI_CALL_ERROR_CATEGORY_LABEL[detail.errorCategory] : "—" },
    { label: "Latency", value: `${detail.latencyMs.toLocaleString("en-US")} ms` },
    { label: "Provider request id", value: detail.providerRequestId ?? "—" },
    {
      label: "Payload size",
      value: `${detail.requestBytes.toLocaleString("en-US")} B in · ${detail.responseBytes.toLocaleString("en-US")} B out`,
    },
    {
      label: "Input / output tokens",
      value:
        detail.usageSource === "provider" ? `${num(detail.inputTokens)} / ${num(detail.outputTokens)}` : "no usage reported",
    },
    { label: "Cache read / write", value: detail.usageSource === "provider" ? `${num(detail.cacheReadTokens)} / ${num(detail.cacheCreationTokens)}` : "no usage reported" },
    { label: "Request hash", value: detail.requestHash ? <code className="font-mono text-[10px] break-all">{detail.requestHash}</code> : "—" },
    { label: "Archived", value: detail.archivedAt ? timeOf(detail.archivedAt) : "No" },
  ];

  return (
    <section className="card mt-4 p-4" aria-labelledby="ai-detail-title">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ai-detail-title" className="font-display text-[15px] font-bold">
          Call detail
        </h2>
        <Chip tone={STATUS_TONE[detail.status]}>{AI_CALL_STATUS_LABEL[detail.status]}</Chip>
        <Chip tone={WORKFLOW_TONE[detail.workflow]}>{AI_CALL_WORKFLOW_LABEL[detail.workflow]}</Chip>
        {detail.archived && <Chip tone="clay">Archived</Chip>}
        <a href={back} className="btn btn-sm btn-ghost ml-auto">
          <ArrowLeft size={13} aria-hidden="true" /> Back to the list
        </a>
      </div>

      <dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {metadata.map((row) => (
          <div key={row.label}>
            <dt className="text-[10px] tracking-wide uppercase text-ink-3">{row.label}</dt>
            <dd className="text-[12px] text-ink">{row.value}</dd>
          </div>
        ))}
      </dl>

      <PromptComponents detail={detail} />

      <HeaderTable title="Request headers" headers={detail.requestHeaders} empty="No request headers were recorded." />
      <HeaderTable title="Response headers" headers={detail.responseHeaders} empty="No response headers were recorded." />

      <BodyBlock
        title="Request body"
        body={detail.requestBody}
        captured={detail.bodyCaptured}
        truncated={detail.bodyTruncated}
        showAll={showAllBody}
        onToggle={() => setShowAllBody((value) => !value)}
      />
      <BodyBlock
        title="Response body"
        body={detail.responseBody}
        captured={detail.bodyCaptured}
        truncated={detail.bodyTruncated}
        showAll={showAllBody}
        onToggle={() => setShowAllBody((value) => !value)}
      />

      <div className="mt-4">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowRawUsage((value) => !value)} aria-expanded={showRawUsage}>
          {showRawUsage ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
          {showRawUsage ? "Hide raw usage" : "Show raw usage"}
        </button>
        {showRawUsage && (
          <pre className="mt-2 max-h-[240px] overflow-auto rounded-xl border border-line bg-paper p-3 font-mono text-[11px] leading-relaxed text-ink-2">
            {detail.usageRaw ? JSON.stringify(detail.usageRaw, null, 2) : "The provider returned no usage object."}
          </pre>
        )}
      </div>
    </section>
  );
}

function PromptComponents({ detail }: { detail: AiCallDetailDTO }) {
  const components = detail.promptComponents;
  if (!components) {
    return (
      <p className="mt-4 rounded-xl border border-line bg-paper px-3 py-2 text-[12px] text-ink-3">
        No prompt-component sizes were recorded for this call.
      </p>
    );
  }
  const order: { key: keyof typeof components; label: string }[] = [
    { key: "systemChars", label: "System" },
    { key: "contextChars", label: "Shared + rank context" },
    { key: "skillsChars", label: "Skills" },
    { key: "historyChars", label: "History" },
    { key: "userTurnChars", label: "User turn" },
    { key: "totalChars", label: "Total" },
  ];
  const rows = order.filter((row) => typeof components[row.key] === "number");
  const total = components.totalChars ?? 0;

  return (
    <div className="mt-4 rounded-xl border border-line bg-paper p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-bold">
          <Gauge size={13} className="text-lake-800" aria-hidden="true" /> Prompt components
        </h3>
        <Chip tone="sun">Character counts (estimates)</Chip>
      </div>
      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {rows.map((row) => {
          const value = components[row.key] as number;
          const share = total > 0 && row.key !== "totalChars" ? Math.round((value / total) * 100) : null;
          return (
            <li key={row.key} className="text-[12px]">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-ink-2">{row.label}</span>
                <span className="font-mono text-[11px] tabular-nums">
                  {value.toLocaleString("en-US")}
                  {share !== null && <span className="text-ink-3"> · {share}%</span>}
                </span>
              </div>
              {share !== null && (
                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-line" aria-hidden="true">
                  <div className="h-full rounded-full bg-lake-500" style={{ width: `${Math.min(100, share)}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        These are character counts used to trace which prompt layer grew a call. They are estimates, not token counts —
        the token figures above come from the provider.
      </p>
    </div>
  );
}

function HeaderTable({
  title,
  headers,
  empty,
}: {
  title: string;
  headers: Record<string, string> | null;
  empty: string;
}) {
  const entries = headers ? Object.entries(headers) : [];
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-bold">
          <ShieldCheck size={13} className="text-mint-800" aria-hidden="true" /> {title}
        </h3>
        <Chip tone="neutral">
          <Lock size={10} aria-hidden="true" /> Redacted
        </Chip>
      </div>
      {entries.length === 0 ? (
        <p className="mt-1 text-[12px] text-ink-3">{empty}</p>
      ) : (
        <div className="mt-1.5 overflow-x-auto">
          <table className="w-full min-w-[420px] border-collapse text-left text-[11px]">
            <tbody>
              {entries.map(([name, value]) => (
                <tr key={name} className="border-t border-line">
                  <th scope="row" className="w-[42%] px-2 py-1.5 font-mono font-semibold text-ink-2 align-top">
                    {name}
                  </th>
                  <td className={`px-2 py-1.5 break-all font-mono ${value === "[redacted]" ? "text-ink-3 italic" : "text-ink"}`}>
                    {value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BodyBlock({
  title,
  body,
  captured,
  truncated,
  showAll,
  onToggle,
}: {
  title: string;
  body: string | null;
  captured: boolean;
  truncated: boolean;
  showAll: boolean;
  onToggle: () => void;
}) {
  const content = body ?? "";
  const preview = content.length > BODY_PREVIEW_CHARS ? content.slice(0, BODY_PREVIEW_CHARS) : content;
  const hasMore = content.length > BODY_PREVIEW_CHARS;
  const shown = showAll ? content : preview;

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[12px] font-bold">{title}</h3>
        {captured && truncated && <Chip tone="clay">Truncated at capture</Chip>}
        {captured && hasMore && <Chip tone="sun">Previewing {BODY_PREVIEW_CHARS.toLocaleString("en-US")} of {content.length.toLocaleString("en-US")} chars</Chip>}
      </div>
      {!captured ? (
        <p className="mt-1 rounded-xl border border-line bg-paper px-3 py-2 text-[12px] text-ink-3">
          <span className="inline-flex items-center gap-1.5">
            <EyeOff size={12} aria-hidden="true" /> Body capture was off for this call.
          </span>{" "}
          Only the size and hash were recorded, so the prompt content is not stored anywhere.
        </p>
      ) : content.length === 0 ? (
        <p className="mt-1 rounded-xl border border-line bg-paper px-3 py-2 text-[12px] text-ink-3">
          Capture was on, but this body was empty.
        </p>
      ) : (
        <>
          <pre className="mt-1 max-h-[320px] overflow-auto rounded-xl border border-line bg-paper p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-ink-2">
            {shown}
          </pre>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
            <span>
              {shown.length.toLocaleString("en-US")} of {content.length.toLocaleString("en-US")} stored characters shown
            </span>
            {hasMore && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={onToggle} aria-expanded={showAll}>
                {showAll ? "Show less" : "Show the rest"}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- history table ---------- */

function HistoryTable({
  page,
  filters,
  selectedCall,
  archivedCount,
}: {
  page: AiCallPageDTO;
  filters: AiCallFilters;
  selectedCall: string | null;
  archivedCount: number;
}) {
  return (
    <section className="card mt-4 overflow-hidden" aria-labelledby="ai-history-title">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <h2 id="ai-history-title" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
          <Clock size={15} className="text-lake-800" aria-hidden="true" /> Call history
        </h2>
        <Chip tone="lake" dot>
          {page.total.toLocaleString()} {page.total === 1 ? "call" : "calls"} in this filter
        </Chip>
        {archivedCount > 0 && <Chip tone="plum">{archivedCount.toLocaleString()} archived in this view</Chip>}
        <span className="ml-auto text-[11px] text-ink-3">
          Page {page.page} of {page.pages} · {AI_CALL_PAGE_SIZE} per page
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] border-collapse text-left text-[12px]">
          <thead>
            <tr className="bg-paper text-[10px] tracking-wide uppercase text-ink-3">
              <th scope="col" className="px-3 py-2 font-semibold">Time (UTC)</th>
              <th scope="col" className="px-3 py-2 font-semibold">Provider / model</th>
              <th scope="col" className="px-3 py-2 font-semibold">Workflow</th>
              <th scope="col" className="px-3 py-2 font-semibold">Bot</th>
              <th scope="col" className="px-3 py-2 font-semibold">Status</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Latency</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">In / out</th>
              <th scope="col" className="px-3 py-2 font-semibold">Usage</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Detail</th>
            </tr>
          </thead>
          <tbody>
            {page.rows.map((row) => {
              const open = row.callId === selectedCall;
              return (
                <tr
                  key={row.callId}
                  className={`border-t border-line align-middle ${open ? "bg-mint-50/60" : ""} ${row.archived ? "opacity-75" : ""}`}
                >
                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-ink-3">
                    {dayOf(row.createdAt)} {row.createdAt.slice(11, 19)}
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-mono text-[11px] font-semibold">{row.modelId}</span>
                    <span className="block text-[10px] text-ink-3">{PROVIDER_LABEL[row.provider]}</span>
                  </td>
                  <td className="px-3 py-2">
                    <Chip tone={WORKFLOW_TONE[row.workflow]}>{AI_CALL_WORKFLOW_LABEL[row.workflow]}</Chip>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{row.actorName || "System"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <Chip tone={STATUS_TONE[row.status]}>{AI_CALL_STATUS_LABEL[row.status]}</Chip>
                      {row.archived && <Chip tone="clay">Archived</Chip>}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.latencyMs.toLocaleString("en-US")} ms</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.usageSource === "provider" ? `${num(row.inputTokens)} / ${num(row.outputTokens)}` : <NoUsage />}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-[11px] text-ink-3">
                    {row.usageSource === "provider" ? "Provider-reported" : "Not reported"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <a
                      href={hrefFor(filters, row.callId)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-mint-800 hover:underline"
                      aria-current={open ? "true" : undefined}
                    >
                      {open ? "Open" : "Inspect"} <ChevronRight size={11} aria-hidden="true" />
                    </a>
                  </td>
                </tr>
              );
            })}
            {page.rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-ink-3">
                  No AI calls match this filter yet. Calls appear here the moment a bot reaches a provider — or is
                  assigned a model whose key slot is empty.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-line px-4 py-2">
        {page.page > 1 && (
          <a href={hrefFor(filters, selectedCall, { page: page.page - 1 })} className="btn btn-sm btn-ghost">
            <ChevronLeft size={13} aria-hidden="true" /> Previous
          </a>
        )}
        {page.page < page.pages && (
          <a href={hrefFor(filters, selectedCall, { page: page.page + 1 })} className="btn btn-sm btn-ghost">
            Next <ChevronRight size={13} aria-hidden="true" />
          </a>
        )}
      </div>
    </section>
  );
}

/* ---------- settings ---------- */

function ObservabilitySettings({
  settings,
  isCeo,
  demoMode,
  outsideWindow,
  onDone,
}: {
  settings: AiCallObservabilitySettingsDTO;
  isCeo: boolean;
  demoMode: boolean;
  outsideWindow: number;
  onDone: () => void;
}) {
  const [captureBodies, setCaptureBodies] = useState(settings.captureBodies);
  const [maxBodyChars, setMaxBodyChars] = useState(String(settings.maxBodyChars));
  const [retentionDays, setRetentionDays] = useState(String(settings.retentionDays));
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const turningOn = captureBodies && !settings.captureBodies;

  async function run(
    action: () => Promise<{ ok: boolean; error?: string; message?: string }>,
    okText: string,
  ) {
    if (busy) return;
    setBusy(true);
    setFlash(null);
    try {
      const result = await action();
      if (result.ok) {
        setFlash({ tone: "ok", text: result.message ?? okText });
        setConfirmed(false);
        onDone();
      } else {
        setFlash({ tone: "error", text: result.error ?? "That did not work. Please try again." });
      }
    } catch {
      setFlash({ tone: "error", text: "The request failed. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(
      () =>
        saveAiCallObservabilitySettings({
          captureBodies,
          maxBodyChars: Number(maxBodyChars),
          retentionDays: Number(retentionDays),
          captureConfirmed: turningOn ? confirmed : true,
        }),
      "Observability settings saved.",
    );

  const archive = () =>
    run(async () => {
      const result = await archiveAiCalls({ retentionDays: Number(retentionDays) });
      if (!result.ok) return result;
      return {
        ok: true as const,
        error: undefined,
        message: result.data.hidden
          ? `${result.data.hidden.toLocaleString()} call${result.data.hidden === 1 ? "" : "s"} hidden from the default list. Nothing was deleted.`
          : "Nothing was old enough to archive. Nothing was deleted.",
      };
    }, "");

  return (
    <section id="observability" aria-labelledby="ai-settings-title" className="card mt-4 scroll-mt-24 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ai-settings-title" className="flex items-center gap-1.5 font-display text-[15px] font-bold">
          <ShieldCheck size={15} className="text-mint-800" aria-hidden="true" /> Storage and retention
        </h2>
        <Chip tone={settings.captureBodies ? "clay" : "mint"} dot>
          Body capture {settings.captureBodies ? "on" : "off"}
        </Chip>
        <Chip tone="neutral">Retention: {settings.retentionDays === 0 ? "keep everything" : `${settings.retentionDays} days`}</Chip>
        <Chip tone={outsideWindow ? "clay" : "mint"}>{outsideWindow.toLocaleString()} ready to hide</Chip>
        {!isCeo && !demoMode && (
          <Chip tone="neutral">
            <Lock size={10} aria-hidden="true" /> Read-only
          </Chip>
        )}
      </div>

      <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
        Every attempt records its metadata — provider, model, workflow, bot, status, latency, sizes, hash and the usage
        the provider reported. Bodies are a separate, opt-in choice:{" "}
        <strong className="font-semibold text-ink">
          body capture stores system prompts, rank-scoped documents, and organization context
        </strong>
        . Keep it off when people who know the shared workspace password should not see this content: staff share one login,
        so it does not identify individual people. The owner-CEO rule checks current workspace rows; it does not prove who is using the credential.
      </p>
      {demoMode && (
        <p role="status" className="mt-2 rounded-xl border border-clay-300 bg-clay-100 px-3 py-2 text-[12px] leading-relaxed text-clay-900">
          In unauthenticated demo mode, body capture may be turned off only. Enabling capture, changing retention policy and archiving are unavailable.
        </p>
      )}

      {!isCeo && !demoMode ? (
        <p className="mt-2 rounded-xl border border-line bg-paper px-3 py-2 text-[12px] text-ink-3">
          Only the active owner-CEO may change these settings or run telemetry retention; this current-row business rule does not identify an individual person. The values above are what the workspace is using right now.
        </p>
      ) : (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <span className="label">Body capture</span>
              <label className="mt-1 flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={captureBodies}
                  onChange={(event) => {
                    setCaptureBodies(event.target.checked);
                    if (!event.target.checked) setConfirmed(false);
                  }}
                  disabled={busy || (demoMode && (!settings.captureBodies || !captureBodies))}
                  className="size-4"
                />
                Store request and response bodies
              </label>
            </div>
            <div>
              <label htmlFor="ai-max-body" className="label">
                Max characters per body
              </label>
              <input
                id="ai-max-body"
                type="number"
                min={0}
                max={AI_CALL_MAX_BODY_CHARS}
                step={100}
                value={maxBodyChars}
                onChange={(event) => setMaxBodyChars(event.target.value)}
                disabled={busy}
                className="field"
              />
            </div>
            <div>
              <label htmlFor="ai-retention" className="label">
                Keep calls for (days)
              </label>
              <input
                id="ai-retention"
                type="number"
                min={0}
                max={AI_CALL_MAX_RETENTION_DAYS}
                step={30}
                value={retentionDays}
                onChange={(event) => setRetentionDays(event.target.value)}
                disabled={busy || demoMode}
                className="field"
              />
              <p className="mt-1 text-[10px] text-ink-3">0 keeps everything.</p>
            </div>
          </div>

          {turningOn && (
            <label className="mt-3 flex items-start gap-2 rounded-xl border border-clay-100 bg-clay-50 px-3 py-2 text-[12px] text-clay-800">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={busy}
                className="mt-0.5 size-4"
              />
              <span>I understand this stores sensitive prompt content.</span>
            </label>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void save()} disabled={busy}>
              {busy ? "Saving…" : "Save settings"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => void archive()}
              disabled={busy || Number(retentionDays) === 0 || demoMode}
              title={demoMode ? "Archiving is unavailable in demo mode." : Number(retentionDays) === 0 ? "Retention is set to keep everything." : undefined}
            >
              <Archive size={13} aria-hidden="true" /> Archive older calls
            </button>
            {flash && (
              <span
                role="status"
                className={`inline-flex items-center gap-1.5 text-[12px] font-semibold ${flash.tone === "ok" ? "text-mint-800" : "text-clay-800"}`}
              >
                {flash.tone === "ok" ? <ShieldCheck size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
                {flash.text}
              </span>
            )}
          </div>

          <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-3">
            <Undo2 size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            Archiving hides rows from the default list; it never deletes one. They stay readable through the archived
            filter, and the run is recorded on the audit log.
          </p>
        </>
      )}
    </section>
  );
}
