"use client";

import { ChevronDown, Loader2, Play, Wrench, X } from "lucide-react";
import { useCallback, useState } from "react";
import { Chip } from "@/components/ui";
import {
  DIRECT_CAPABILITY_LABEL,
  DIRECT_RISK_LABEL,
  directArgumentsFromValues,
  type DirectToolDTO,
} from "@/lib/tooling/direct-contract";

/**
 * The CEO's direct tools console, opened from the bot card beside "Chat with …".
 *
 * It lists the same twelve registered harness tools the AI tool loop can call, runs one without
 * putting it in the approval queue (the operator clicked it, so there is nobody left to ask), and
 * shows the answer the bot's own model gave about the result — with the raw, bounded result
 * underneath. Everything the browser sends is a tool name, a version and an argument object; the
 * server resolves who is acting and re-validates every argument.
 */

type Status = "idle" | "loading" | "error";

interface RunResult {
  tool: { name: string; version: number; status: string; requestId?: string; error?: string };
  answer: string;
  source: "model" | "local";
  sourceLabel: string;
  notice: string | null;
  result: { text: string; truncated: boolean } | null;
}

const RISK_TONE: Record<DirectToolDTO["risk"], "mint" | "sun" | "clay"> = {
  read: "mint",
  write: "sun",
  destructive: "clay",
};

export function ToolsLauncher({ agentId }: { agentId: number }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [tools, setTools] = useState<DirectToolDTO[]>([]);
  const [listNotice, setListNotice] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<DirectToolDTO | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    setListError(null);
    try {
      const res = await fetch(`/api/tools?agentId=${agentId}`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { tools?: DirectToolDTO[]; notice?: string | null; error?: string };
      if (!res.ok) throw new Error(data.error || "The tool list could not be loaded.");
      setTools(data.tools ?? []);
      setListNotice(data.notice ?? null);
      setStatus("idle");
    } catch (err) {
      setStatus("error");
      setListError(err instanceof Error && err.message ? err.message : "The tool list could not be loaded.");
    }
  }, [agentId]);

  // The list is read from the click handler rather than an effect, so opening the menu never
  // triggers a cascading render.
  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && status === "idle" && !tools.length && !listNotice) void load();
  }

  function choose(tool: DirectToolDTO) {
    setSelected(tool);
    setValues({});
    setResult(null);
    setError(null);
    setOpen(false);
  }

  function closeForm() {
    setSelected(null);
    setResult(null);
    setError(null);
  }

  async function run(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (!selected || running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/tools/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId,
          toolName: selected.name,
          toolVersion: selected.version,
          arguments: directArgumentsFromValues(selected.fields, values),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as RunResult & { error?: string };
      if (!res.ok) throw new Error(data.error || "The tool could not be run.");
      setResult({
        tool: data.tool,
        answer: data.answer,
        source: data.source,
        sourceLabel: data.sourceLabel,
        notice: data.notice ?? null,
        result: data.result ?? null,
      });
    } catch (err) {
      setResult(null);
      setError(err instanceof Error && err.message ? err.message : "The tool could not be run.");
    } finally {
      setRunning(false);
    }
  }

  const grouped = (["files", "database"] as const)
    .map((capability) => ({ capability, tools: tools.filter((tool) => tool.capability === capability) }))
    .filter((group) => group.tools.length > 0);

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        className="btn btn-outline w-full"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <Wrench size={17} aria-hidden="true" />
        Tools
        <ChevronDown size={15} aria-hidden="true" className={`ml-auto text-ink-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Available tools"
          className="max-h-[20rem] overflow-y-auto rounded-2xl border border-line bg-surface p-2"
        >
          {status === "loading" && (
            <p className="flex items-center gap-2 px-2 py-3 text-sm text-ink-2">
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              Reading the tool registry…
            </p>
          )}
          {status === "error" && (
            <div className="p-2">
              <p role="alert" className="text-[13px] font-medium text-clay-800">
                {listError}
              </p>
              <button type="button" className="btn btn-sm btn-outline mt-2" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {status === "idle" && !tools.length && (
            <p className="px-2 py-3 text-[13px] leading-relaxed text-ink-2">{listNotice ?? "No tool is available right now."}</p>
          )}
          {grouped.map((group) => (
            <div key={group.capability} className="mb-1 last:mb-0">
              <p className="eyebrow px-2 py-1.5">{DIRECT_CAPABILITY_LABEL[group.capability] ?? group.capability}</p>
              <ul>
                {group.tools.map((tool) => (
                  <li key={tool.name}>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full rounded-xl px-2 py-2 text-left hover:bg-paper"
                      onClick={() => choose(tool)}
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-[12px] font-semibold text-ink">{tool.name}</span>
                        <Chip tone={RISK_TONE[tool.risk]}>{DIRECT_RISK_LABEL[tool.risk]}</Chip>
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-ink-2">{tool.description}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="mt-1 border-t border-line px-2 pt-2 text-[11px] leading-relaxed text-ink-3">
            A tool chosen here runs immediately — the approval queue is skipped because you chose it. Every run is still
            recorded in the tool request trail.
          </p>
        </div>
      )}

      {selected && (
        <form className="space-y-3 rounded-2xl border border-line bg-paper p-3.5" onSubmit={run}>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[13px] font-semibold">{selected.name}</span>
                <span className="text-[11px] text-ink-3">v{selected.version}</span>
                <Chip tone={RISK_TONE[selected.risk]}>{DIRECT_RISK_LABEL[selected.risk]}</Chip>
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{selected.description}</p>
            </div>
            <button
              type="button"
              className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-surface hover:text-ink"
              aria-label="Close the tool form"
              onClick={closeForm}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          {selected.fields.map((field) => (
            <ToolField
              key={field.name}
              field={field}
              value={values[field.name] ?? ""}
              onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
            />
          ))}

          <button type="submit" className="btn btn-primary w-full" disabled={running}>
            {running ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            {running ? "Running…" : `Run ${selected.name}`}
          </button>

          {error && (
            <p role="alert" className="rounded-lg bg-clay-100 px-3 py-2 text-[13px] font-medium text-clay-800">
              {error}
            </p>
          )}
        </form>
      )}

      {result && (
        <div className="space-y-2 rounded-2xl border border-line bg-paper p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={result.tool.status === "succeeded" ? "mint" : "clay"} dot>
              {result.tool.status.replace(/_/g, " ")}
            </Chip>
            <span className="font-mono text-[12px] font-semibold">{result.tool.name}</span>
            {result.tool.requestId && <span className="font-mono text-[11px] text-ink-3">{result.tool.requestId}</span>}
          </div>
          <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{result.answer}</p>
          <p className="text-[11px] font-medium text-ink-3">
            {result.source === "model" ? `Answered by ${result.sourceLabel}` : "Answered by the workspace, from the tool result"}
          </p>
          {result.notice && (
            <p className="rounded-lg bg-sun-100 px-3 py-2 text-[13px] font-medium text-sun-800">{result.notice}</p>
          )}
          {result.result && (
            <details className="rounded-lg bg-surface px-3 py-2 ring-1 ring-line">
              <summary className="cursor-pointer text-[12px] font-semibold text-ink-2">
                Tool result{result.result.truncated ? " (cut at 20,000 characters)" : ""}
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-2">
                {result.result.text}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function ToolField({
  field,
  value,
  onChange,
}: {
  field: DirectToolDTO["fields"][number];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = `tool-arg-${field.name}`;
  const label = (
    <label htmlFor={id} className="label">
      {field.name}
      {field.required && <span className="text-clay-700"> *</span>}
      {field.kind === "number" && <span className="ml-1 font-normal text-ink-3">number</span>}
      {(field.kind === "text" || field.kind === "json") && <span className="ml-1 font-normal text-ink-3">text</span>}
    </label>
  );

  if (field.kind === "boolean") {
    return (
      <div className="flex items-center gap-2.5">
        <input
          id={id}
          type="checkbox"
          checked={value === "true"}
          onChange={(event) => onChange(event.target.checked ? "true" : "")}
          className="size-4 rounded border-line-2"
        />
        <label htmlFor={id} className="text-[13px] font-semibold text-ink">
          {field.name}
        </label>
      </div>
    );
  }

  if (field.kind === "enum") {
    return (
      <div>
        {label}
        <select id={id} className="field" value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">—</option>
          {(field.values ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div>
      {label}
      {field.kind === "text" || field.kind === "json" ? (
        <textarea
          id={id}
          rows={field.kind === "json" ? 5 : 4}
          className="field resize-y font-mono text-[13px]"
          value={value}
          maxLength={field.kind === "json" ? 4_000 : field.maxLength}
          placeholder={field.kind === "json" ? '{ "status": "done" }' : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
          type={field.kind === "number" ? "number" : "text"}
          inputMode={field.kind === "number" ? "numeric" : undefined}
          className="field"
          value={value}
          maxLength={field.kind === "number" ? undefined : field.maxLength}
          min={field.minimum}
          max={field.maximum}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {field.kind === "json" && (
        <p className="mt-1 text-[12px] leading-relaxed text-ink-3">
          Raw JSON. The tool re-validates it, so a mistake comes back as its own reason.
        </p>
      )}
      {field.description && <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{field.description}</p>}
    </div>
  );
}
