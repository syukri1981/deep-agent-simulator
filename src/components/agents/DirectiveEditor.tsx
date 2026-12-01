"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveBotDirective } from "@/app/actions";
import { DIRECTIVE_MAX } from "@/lib/prompt-layers";

/**
 * The CEO's standing directive for one bot: a bounded preference applied to every conversation with
 * it. It is saved independently of the roster form because it lives in assistant settings, not on
 * the agent row, and it can be cleared without touching anything else about the bot.
 */
export default function DirectiveEditor({ agentId, initial }: { agentId: number; initial: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function persist(next: string, done: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const result = await saveBotDirective(agentId, next);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setValue(result.data.directive);
      setSaved(result.data.directive);
      setNote(done);
      router.refresh();
    } catch {
      setError("The directive could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-paper p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Standing directive</p>
          <p className="mt-0.5 text-[12px] leading-snug text-ink-3">
            How this bot should behave in every conversation. Applied under the persona and above nothing else — a
            conversation steer wins where the two differ, and neither can override identity or safety.
          </p>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-ink-3">
          {value.length}/{DIRECTIVE_MAX}
        </span>
      </div>
      <label htmlFor={`directive-${agentId}`} className="sr-only">
        Standing directive
      </label>
      <textarea
        id={`directive-${agentId}`}
        rows={3}
        maxLength={DIRECTIVE_MAX}
        className="field mt-2 py-2.5 text-[13px] leading-relaxed"
        placeholder="e.g. Always answer with the project code first, then the risk."
        value={value}
        onChange={(e) => setValue(e.target.value)}
        disabled={busy}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => void persist(value, "Standing directive saved.")}
          disabled={busy || value === saved}
        >
          {busy ? "Saving…" : "Save directive"}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-outline"
          onClick={() => void persist("", "Standing directive cleared.")}
          disabled={busy || (!value && !saved)}
        >
          Clear
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[12px] font-medium text-clay-800">
          {error}
        </p>
      )}
      {note && !error && <p className="mt-2 text-[12px] font-medium text-mint-800">{note}</p>}
    </div>
  );
}
