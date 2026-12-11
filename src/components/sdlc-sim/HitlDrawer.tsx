"use client";

import { AlertTriangle, ArrowRight, Check, Command, CornerDownLeft, FileJson, ShieldAlert, Terminal, X } from "lucide-react";
import { useMemo, useState } from "react";
import { GATE_META, type GateDecision, type SimulationSnapshot } from "@/lib/sdlc-sim/types";
import { Chip, LayerBadge, JsonBlock } from "./primitives";

/**
 * The Human-in-the-Loop drawer.
 *
 * Shows the exact payload handed to `interrupt()`, requires a rationale for the decisions
 * that carry risk, and dispatches `Command({ resume: { decision, notes, reviewer } })`.
 */
export function HitlDrawer({
  snapshot,
  onResume,
  selfHealing,
}: {
  snapshot: SimulationSnapshot;
  onResume: (decision: GateDecision, notes: string) => void;
  selfHealing: boolean;
}) {
  const pending = snapshot.pending;
  const [notes, setNotes] = useState("");
  const [showJson, setShowJson] = useState(true);
  const [confirming, setConfirming] = useState<GateDecision | null>(null);

  // The parent remounts this drawer per interrupt (keyed by gate + interrupt count), so the
  // draft rationale resets exactly when a new human decision is required.

  const decisionLog = useMemo(
    () => snapshot.state.approvals.slice(-3),
    [snapshot.state.approvals],
  );

  if (!pending) {
    return (
      <div className="border-t border-[#1d2230] bg-[#0b0e14]">
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="grid size-6 place-items-center rounded-full border border-[#1f5c45] bg-[#0f3a2c]">
            <Check size={12} className="text-[#35d39a]" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[#9aa4bb]">
              No interrupt() pending — the graph runs until a reviewer is needed.
            </p>
            <p className="sdlc-mono truncate text-[10px] text-[#4a5470]">
              {snapshot.status === "complete" ? "thread sealed · replay available in the LangSmith tab" : `next: ${snapshot.nextNodes.join(", ") || "END"}`}
            </p>
          </div>
          {decisionLog.length > 0 && (
            <div className="ml-auto hidden items-center gap-1 sm:flex">
              {decisionLog.map((a, i) => (
                <Chip key={`${a.gate}-${i}`} tone={a.decision === "HALT" ? "danger" : a.decision === "APPROVE" ? "success" : "warn"}>
                  {a.gate} · {a.decision}
                </Chip>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const meta = GATE_META[pending.gate];
  const needsNotes = (decision: GateDecision) => pending.payload.options.find((o) => o.decision === decision)?.requiresNotes ?? false;

  const submit = (decision: GateDecision) => {
    if (needsNotes(decision) && notes.trim().length < 8) {
      setConfirming(decision);
      return;
    }
    const payloadNotes = notes.trim() || defaultNote(decision, pending.gate);
    onResume(decision, payloadNotes);
    setNotes("");
    setConfirming(null);
  };

  return (
    <div className="sdlc-enter border-t-2 border-[#ffa53d] bg-gradient-to-b from-[rgba(43,31,8,0.55)] to-[#0b0e14]">
      <div className="flex flex-wrap items-center gap-2 border-b border-[#3a2a0c] px-3 py-2">
        <span className="sdlc-hitl-pulse grid size-7 place-items-center rounded-full bg-[#3d2a0b]">
          <ShieldAlert size={14} className="text-[#ffa53d]" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[#ffce93]">
            {meta.title}
            <span className="sdlc-mono rounded bg-[rgba(255,165,61,0.16)] px-1.5 py-[1px] text-[9px]">interrupt()</span>
          </p>
          <p className="text-[10.5px] text-[#a08556]">
            Reviewer: <span className="text-[#d8b57e]">{snapshot.scenario.governance.approvers[pending.gate]}</span> · reason <span className="sdlc-mono">{meta.interruptReason}</span>
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <LayerBadge layer="langgraph" compact />
          <span className="sdlc-mono hidden rounded bg-[#161a24] px-1.5 py-[2px] text-[9px] text-[#67718a] sm:inline">
            checkpoint {pending.checkpointId.slice(0, 12)}
          </span>
        </div>
      </div>

      <div className="grid gap-0 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <div className="min-w-0 border-[#1d2230] p-3 lg:border-r">
          <div className="mb-1.5 flex items-center justify-between">
            <p className="flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.12em] text-[#67718a] uppercase">
              <FileJson size={10} /> payload passed to interrupt()
            </p>
            <button onClick={() => setShowJson((v) => !v)} className="text-[10px] font-semibold text-[#8bd5ff] hover:underline">
              {showJson ? "collapse" : "expand"}
            </button>
          </div>
          {showJson ? (
            <JsonBlock value={pending.payload.interruptValue} maxHeight={228} />
          ) : (
            <div className="sdlc-inset px-2.5 py-2 text-[10.5px] text-[#67718a]">
              {Object.keys(pending.payload.interruptValue).length} keys hidden — expand to inspect the exact graph payload.
            </div>
          )}
          <p className="mt-2 flex items-start gap-1.5 rounded-md border border-[#242b3a] bg-[#0e1117] px-2 py-1.5 text-[10px] leading-relaxed text-[#67718a]">
            <Command size={10} className="mt-[2px] shrink-0 text-[#8bd5ff]" aria-hidden="true" />
            <span>
              Resuming dispatches <span className="sdlc-mono text-[#9aa4bb]">graph.invoke(new Command({"{ resume: { decision, notes, reviewer } }"}), {"{ configurable: { thread_id } }"})</span>.
              The node re-executes from the top; the interrupt returns your value instead of throwing.
            </span>
          </p>
        </div>

        <div className="min-w-0 p-3">
          <label htmlFor="hitl-notes" className="mb-1 block text-[9.5px] font-semibold tracking-[0.12em] text-[#67718a] uppercase">
            Reviewer notes / rationale
          </label>
          <textarea
            id="hitl-notes"
            value={notes}
            onChange={(e) => { setNotes(e.target.value); setConfirming(null); }}
            rows={3}
            placeholder="Required for remediation, exceptions, escalation and halts. This text lands in the ADR, the evidence pack and the audit trace."
            className="sdlc-textarea mb-2"
          />
          <div className="flex flex-col gap-1.5">
            {pending.payload.options.map((option) => {
              const isConfirming = confirming === option.decision;
              const blocked = option.requiresNotes && notes.trim().length < 8;
              const toneClass =
                option.tone === "mint" ? "sdlc-btn-primary" :
                option.tone === "sun" ? "sdlc-btn-amber" :
                option.tone === "clay" ? "sdlc-btn-danger" : "";
              return (
                <button
                  key={option.decision}
                  onClick={() => submit(option.decision)}
                  disabled={blocked && !isConfirming}
                  title={blocked ? "A written rationale is required for this decision" : option.description}
                  className={`group flex w-full items-center gap-2 rounded-lg border border-[#242b3a] bg-[#0e1117] px-2.5 py-2 text-left transition-colors hover:border-[#3b465e] hover:bg-[#131822] disabled:cursor-not-allowed disabled:opacity-45 ${isConfirming ? "border-[#6b4a12]" : ""}`}
                >
                  <span className={`grid size-6 shrink-0 place-items-center rounded-md ${toneClass ? toneClass.replace("sdlc-btn-", "bg-") : "bg-[#1c2130]"} ${option.tone === "mint" ? "!bg-[#1f5c45] text-[#7ee2b8]" : option.tone === "sun" ? "!bg-[#4a2f0c] text-[#ffce93]" : option.tone === "clay" ? "!bg-[#451317] text-[#ff9b9b]" : "text-[#9aa4bb]"}`}>
                    {option.decision === "HALT" ? <X size={12} /> : option.decision === "APPROVE" || option.decision === "ALLOW_ONCE" ? <Check size={12} /> : <CornerDownLeft size={12} />}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="sdlc-mono text-[11px] font-semibold text-[#e8ecf5]">{option.decision}</span>
                      {option.requiresNotes && (
                        <span className="rounded bg-[rgba(255,165,61,0.14)] px-1 text-[8.5px] font-bold tracking-wide text-[#ffce93] uppercase">needs rationale</span>
                      )}
                    </span>
                    <span className="block truncate text-[10px] text-[#67718a]">{option.description}</span>
                  </span>
                  <ArrowRight size={12} className="ml-auto shrink-0 text-[#3b465e] group-hover:text-[#8bd5ff]" aria-hidden="true" />
                </button>
              );
            })}
          </div>
          {confirming && (
            <p className="mt-1.5 flex items-center gap-1 text-[10px] font-medium text-[#ffce93]">
              <AlertTriangle size={10} /> Type at least 8 characters of rationale to enable {confirming}.
            </p>
          )}
          <p className="mt-2 flex items-center gap-1 text-[9.5px] text-[#4a5470]">
            <Terminal size={9} /> self-healing loop {selfHealing ? "on" : "off"} · speed {snapshot.status === "running" ? "live" : "paused"} · step {snapshot.step}
          </p>
        </div>
      </div>
    </div>
  );
}

function defaultNote(decision: GateDecision, gate: string): string {
  if (decision === "APPROVE") return `${gate}: approved with no additional comments by the reviewing authority.`;
  if (decision === "ALLOW_ONCE") return "Command approved once for this sandbox thread.";
  return `${gate}: ${decision.toLowerCase().replace(/_/g, " ")}`;
}
