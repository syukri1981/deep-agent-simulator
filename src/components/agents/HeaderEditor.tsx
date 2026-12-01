"use client";

import { Plus, Trash2 } from "lucide-react";
import { HEADER_VALUE_MODE_LABEL, HEADER_VALUE_MODES, type HeaderValueMode, type ModelHeader } from "@/lib/types";

const MAX_HEADERS = 8;

const MODE_HINT: Record<HeaderValueMode, string> = {
  static: "Sent as-is on every request.",
  "prefix-random": "Prefix plus a fresh random token on every interaction.",
  "prefix-session": "Prefix plus the conversation session id, so each chat keeps its own value.",
};

/**
 * Editor for a model's custom request headers. Purely a controlled form: validation lives in
 * `validateHeaders` on the server, and this component only keeps the rows well shaped.
 */
export default function HeaderEditor({
  headers,
  onChange,
  idPrefix,
  error,
  disabled,
}: {
  headers: ModelHeader[];
  onChange: (next: ModelHeader[]) => void;
  /** Unique per form, so several editors can share a page. */
  idPrefix: string;
  error?: string;
  disabled?: boolean;
}) {
  function update(index: number, patch: Partial<ModelHeader>) {
    onChange(headers.map((header, i) => (i === index ? { ...header, ...patch } : header)));
  }

  function add() {
    if (headers.length >= MAX_HEADERS) return;
    onChange([...headers, { name: "", mode: "static", prefix: "", value: "" }]);
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="label mb-0">Custom request headers</span>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={add}
          disabled={disabled || headers.length >= MAX_HEADERS}
        >
          <Plus size={14} aria-hidden="true" />
          Add header
        </button>
      </div>

      {headers.length === 0 ? (
        <p className="mt-1.5 rounded-xl border border-dashed border-line-2 p-3 text-[12px] leading-relaxed text-ink-3">
          No custom headers. Add one for integrations that need it, for example{" "}
          <span className="font-mono">x-opencode-session</span> with the prefix{" "}
          <span className="font-mono">ses_</span>.
        </p>
      ) : (
        <ul className="mt-2 space-y-2.5">
          {headers.map((header, index) => {
            const base = `${idPrefix}-h${index}`;
            return (
              <li key={index} className="rounded-xl border border-line p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor={`${base}-name`} className="label mb-1 text-[11px]">
                      Header name
                    </label>
                    <input
                      id={`${base}-name`}
                      className="field py-1.5 font-mono text-[12px]"
                      placeholder="x-opencode-session"
                      maxLength={48}
                      disabled={disabled}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={header.name}
                      onChange={(event) => update(index, { name: event.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor={`${base}-mode`} className="label mb-1 text-[11px]">
                      Value source
                    </label>
                    <select
                      id={`${base}-mode`}
                      className="field py-1.5 text-[12px]"
                      disabled={disabled}
                      value={header.mode}
                      onChange={(event) => update(index, { mode: event.target.value as HeaderValueMode })}
                    >
                      {HEADER_VALUE_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {HEADER_VALUE_MODE_LABEL[mode]}
                        </option>
                      ))}
                    </select>
                  </div>
                  {header.mode === "static" ? (
                    <div className="sm:col-span-2">
                      <label htmlFor={`${base}-value`} className="label mb-1 text-[11px]">
                        Value
                      </label>
                      <input
                        id={`${base}-value`}
                        className="field py-1.5 font-mono text-[12px]"
                        maxLength={120}
                        disabled={disabled}
                        value={header.value}
                        onChange={(event) => update(index, { value: event.target.value })}
                      />
                    </div>
                  ) : (
                    <div className="sm:col-span-2">
                      <label htmlFor={`${base}-prefix`} className="label mb-1 text-[11px]">
                        Prefix
                      </label>
                      <input
                        id={`${base}-prefix`}
                        className="field py-1.5 font-mono text-[12px]"
                        placeholder="ses_"
                        maxLength={40}
                        disabled={disabled}
                        value={header.prefix}
                        onChange={(event) => update(index, { prefix: event.target.value })}
                      />
                    </div>
                  )}
                </div>
                <div className="mt-2 flex items-start justify-between gap-3">
                  <p className="text-[11px] leading-relaxed text-ink-3">
                    {MODE_HINT[header.mode]}
                    {header.mode !== "static" && (
                      <span className="ml-1 font-mono text-ink-2">
                        {header.prefix || "ses_"}
                        {header.mode === "prefix-random" ? "a1b2c3…" : "{session}"}
                      </span>
                    )}
                  </p>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost shrink-0 text-clay-800"
                    disabled={disabled}
                    onClick={() => onChange(headers.filter((_, i) => i !== index))}
                    aria-label={`Remove header ${header.name || index + 1}`}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
        Header names are lowercase. Authorization, content-type and the provider&apos;s own session header are managed by
        RADOF-Ai and cannot be overridden.
      </p>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </div>
  );
}
