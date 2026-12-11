"use client";

import { ChevronRight, Clock, Database, GitCommitHorizontal, History, Redo2, Save } from "lucide-react";
import { useMemo, useState } from "react";
import { GATE_META, NODE_META, type CheckpointSnapshot, type SimulationSnapshot, type SdlcGraphState } from "@/lib/sdlc-sim/types";
import { Chip, CodeBlock, EmptyState, ProgressBar, SectionTitle } from "./primitives";

type TreeNode = { key: string; value: unknown; path: string; depth: number };

const COLLAPSE_KEYS = new Set(["vfs", "traceUrl", "runId"]);

function preview(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (typeof value === "object") return `{ ${Object.keys(value as object).length} keys }`;
  if (typeof value === "string") return value.length > 46 ? `"${value.slice(0, 46)}…"` : `"${value}"`;
  return String(value);
}

function valueClass(value: unknown): string {
  if (value === null) return "text-[#5a6478]";
  if (typeof value === "boolean") return value ? "text-[#7ee2b8]" : "text-[#ff9b9b]";
  if (typeof value === "number") return "text-[#8bd5ff]";
  if (typeof value === "string") return "text-[#ffce93]";
  return "text-[#c8a2ff]";
}

function TreeView({ label, value, depth, defaultOpen }: { label: string; value: unknown; depth: number; defaultOpen: boolean }) {
  const isContainer = value !== null && typeof value === "object";
  const childCount = isContainer
    ? Array.isArray(value) ? value.length : Object.keys(value as Record<string, unknown>).length
    : 0;
  const [open, setOpen] = useState(defaultOpen && depth < 3);

  if (!isContainer) {
    return (
      <div className="flex items-start gap-1 py-[1px]" style={{ paddingLeft: depth * 12 }}>
        <span className="sdlc-mono shrink-0 text-[10px] text-[#8b96ac]">{label}:</span>
        <span className={`sdlc-mono min-w-0 text-[10px] break-all ${valueClass(value)}`}>{preview(value)}</span>
      </div>
    );
  }

  const entries = Array.isArray(value)
    ? value.map((v, i) => [String(i), v] as const)
    : Object.entries(value as Record<string, unknown>);

  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-0.5 py-[1px] text-left hover:bg-[rgba(255,255,255,0.03)]"
        style={{ paddingLeft: depth * 12 }}
      >
        <ChevronRight size={9} className={`shrink-0 text-[#4a5470] transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
        <span className="sdlc-mono text-[10px] font-medium text-[#9aa4bb]">{label}</span>
        <span className="sdlc-mono ml-1 text-[9px] text-[#3b465e]">{Array.isArray(value) ? `[${childCount}]` : `{${childCount}}`}</span>
      </button>
      {open && entries.map(([key, child]) => (
        <TreeView
          key={key}
          label={key}
          value={child}
          depth={depth + 1}
          defaultOpen={!COLLAPSE_KEYS.has(key)}
        />
      ))}
    </div>
  );
}

function StateSummary({ state }: { state: SdlcGraphState }) {
  const blockers = state.gapFindings.filter((f) => f.severity === "BLOCKER").length;
  return (
    <div className="grid grid-cols-2 gap-1.5 p-2.5">
      <SummaryCell label="classifiedChangeType" value={state.classifiedChangeType} />
      <SummaryCell label="riskTier" value={state.riskTier} tone={state.riskTier === "CRITICAL" ? "#ff9b9b" : state.riskTier === "HIGH" ? "#ffce93" : "#7ee2b8"} />
      <SummaryCell label="routingDecision" value={state.routingDecision} tone={state.routingDecision === "FAST_TRACK" ? "#ffce93" : state.routingDecision === "ESCALATED" ? "#ff9b9b" : "#8bd5ff"} />
      <SummaryCell label="revisionCount" value={String(state.revisionCount)} />
      <SummaryCell label="gapFindings" value={`${state.gapFindings.length} (${blockers} blocker)`} />
      <SummaryCell label="approvals" value={String(state.approvals.length)} />
      <SummaryCell label="adr.commitSha" value={state.adr?.commitSha ? state.adr.commitSha.slice(0, 10) : "—"} mono />
      <SummaryCell label="verifications" value={`${state.verifications.filter((v) => v.status === "pass").length}/${state.verifications.length} green`} />
      <div className="col-span-2">
        <p className="mb-1 text-[9px] font-semibold tracking-[0.1em] text-[#5a6478] uppercase">riskTriggers</p>
        <div className="flex flex-wrap gap-1">
          {Object.entries(state.riskTriggers).map(([key, on]) => (
            <Chip key={key} tone={on ? "warn" : "neutral"}>
              <span className={`size-1 rounded-full ${on ? "bg-[#ffa53d]" : "bg-[#3b465e]"}`} />
              {key.replace(/([A-Z])/g, " $1").replace(/^touches|^modifies|^introduces|^alters/, (m) => m).trim()}
            </Chip>
          ))}
        </div>
      </div>
    </div>
  );
}

function SummaryCell({ label, value, tone = "#e8ecf5", mono }: { label: string; value: string; tone?: string; mono?: boolean }) {
  return (
    <div className="sdlc-inset px-2 py-1">
      <p className="truncate text-[8.5px] font-semibold tracking-[0.06em] text-[#5a6478] uppercase">{label}</p>
      <p className={`truncate text-[11px] font-semibold ${mono ? "sdlc-mono" : ""}`} style={{ color: tone }} title={value}>{value}</p>
    </div>
  );
}

export function StateInspector({ snapshot, onTravel }: { snapshot: SimulationSnapshot; onTravel: (id: string) => void }) {
  const [mode, setMode] = useState<"summary" | "json">("summary");
  const [selected, setSelected] = useState<string | null>(null);

  const history = useMemo(() => [...snapshot.checkpoints].reverse(), [snapshot.checkpoints]);
  const selectedCheckpoint: CheckpointSnapshot | undefined = selected
    ? snapshot.checkpoints.find((c) => c.checkpointId === selected)
    : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SectionTitle
        right={
          <div className="flex items-center gap-0.5">
            <button
              onClick={() => setMode("summary")}
              className={`rounded px-1.5 py-[2px] text-[9.5px] font-semibold ${mode === "summary" ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#5a6478]"}`}
            >
              Summary
            </button>
            <button
              onClick={() => setMode("json")}
              className={`rounded px-1.5 py-[2px] text-[9.5px] font-semibold ${mode === "json" ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#5a6478]"}`}
            >
              JSON
            </button>
          </div>
        }
      >
        <span className="flex items-center gap-1"><Database size={10} /> SdlcGraphState</span>
      </SectionTitle>

      <div className="sdlc-scroll max-h-[38%] min-h-[150px] shrink-0 overflow-auto border-b border-[#1d2230]">
        {mode === "summary" ? <StateSummary state={snapshot.state} /> : (
          <div className="py-1.5">
            <TreeView label="SdlcGraphState" value={snapshot.state} depth={0} defaultOpen />
          </div>
        )}
      </div>

      <SectionTitle
        right={
          <span className="sdlc-mono flex items-center gap-1 text-[9px] text-[#5a6478]">
            <Save size={9} /> MemorySaver
          </span>
        }
      >
        <span className="flex items-center gap-1"><History size={10} /> Checkpoint history · time travel</span>
      </SectionTitle>

      <div className="sdlc-scroll min-h-0 flex-1 overflow-y-auto">
        {history.length === 0 ? (
          <EmptyState icon={<History size={18} />} title="No checkpoints yet" body="Each super-step writes one checkpoint. Start the run to build a replayable history." />
        ) : (
          <ol className="relative py-1">
            {history.map((checkpoint, index) => {
              const isCurrent = checkpoint.checkpointId === snapshot.checkpoints[snapshot.checkpoints.length - 1]?.checkpointId;
              const isSelected = checkpoint.checkpointId === selected;
              const gate = checkpoint.nodeId && checkpoint.nodeId in GATE_META ? GATE_META[checkpoint.nodeId as keyof typeof GATE_META] : null;
              return (
                <li key={checkpoint.checkpointId} className="relative pl-6">
                  <span
                    className={`absolute top-[11px] left-[9px] size-[7px] rounded-full border-2 ${
                      isCurrent ? "border-[#35d39a] bg-[#35d39a]" : gate ? "border-[#ffa53d] bg-[#0d0f15]" : "border-[#3b465e] bg-[#0d0f15]"
                    }`}
                    aria-hidden="true"
                  />
                  {index < history.length - 1 && <span className="absolute top-[20px] bottom-0 left-[12px] w-px bg-[#1d2230]" aria-hidden="true" />}
                  <button
                    onClick={() => setSelected(isSelected ? null : checkpoint.checkpointId)}
                    className={`w-full rounded-md px-1.5 py-[5px] text-left transition-colors ${isSelected ? "bg-[#161a24]" : "hover:bg-[rgba(255,255,255,0.025)]"}`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="sdlc-mono text-[9px] text-[#3b465e]">#{String(checkpoint.step).padStart(2, "0")}</span>
                      <span className="truncate text-[10.5px] font-semibold text-[#c3cbdb]">{checkpoint.label}</span>
                      {gate && <Chip tone="warn">interrupt</Chip>}
                      {isCurrent && <Chip tone="success">head</Chip>}
                    </div>
                    <div className="mt-[2px] flex items-center gap-1.5">
                      <span className="sdlc-mono truncate text-[9px] text-[#4a5470]">
                        next: {checkpoint.next.length ? checkpoint.next.join(",") : "END"} · {checkpoint.checkpointId.slice(0, 12)}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {selectedCheckpoint && (
        <div className="border-t border-[#1d2230] bg-[#0a0d13] p-2">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">
              <Clock size={9} /> step {selectedCheckpoint.step} · {selectedCheckpoint.label}
            </p>
            <button
              onClick={() => { onTravel(selectedCheckpoint.checkpointId); setSelected(null); }}
              className="sdlc-btn sdlc-btn-primary !h-6 !px-2 !text-[10px]"
              disabled={selectedCheckpoint.checkpointId === snapshot.checkpoints[snapshot.checkpoints.length - 1]?.checkpointId}
              title={selectedCheckpoint.checkpointId === snapshot.checkpoints[snapshot.checkpoints.length - 1]?.checkpointId ? "This is the head checkpoint" : "Rehydrate this checkpoint and re-arm execution"}
            >
              <Redo2 size={10} /> Replay from here
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {selectedCheckpoint.writes.map((w) => <Chip key={w} tone="accent">{w}</Chip>)}
            {selectedCheckpoint.skippedNodes.length > 0 && <Chip tone="warn">skipped: {selectedCheckpoint.skippedNodes.join(",")}</Chip>}
          </div>
          <div className="mt-1.5">
            <p className="mb-1 text-[9px] font-semibold tracking-[0.1em] text-[#5a6478] uppercase">state at checkpoint</p>
            <CodeBlock content={JSON.stringify(trimState(selectedCheckpoint.state), null, 2)} language="json" maxHeight={180} lineNumbers={false} />
          </div>
        </div>
      )}

      <div className="border-t border-[#1d2230] px-2.5 py-1.5">
        <div className="mb-1 flex items-center justify-between text-[9px] font-semibold text-[#5a6478]">
          <span className="flex items-center gap-1"><GitCommitHorizontal size={9} /> run progress</span>
          <span className="sdlc-mono">
            {snapshot.completedNodes.filter((n) => !snapshot.skippedNodes.includes(n)).length}/
            {snapshot.completedNodes.length + snapshot.nextNodes.length} nodes
          </span>
        </div>
        <ProgressBar value={(snapshot.step / 14) * 100} />
      </div>
    </div>
  );
}

function trimState(state: SdlcGraphState) {
  return {
    ...state,
    vfs: Object.keys(state.vfs),
    gapFindings: state.gapFindings.map((f) => `${f.id}:${f.severity}:${f.status}`),
    adr: state.adr ? { id: state.adr.id, status: state.adr.status, revision: state.adr.revision, sha: state.adr.commitSha?.slice(0, 10) ?? null } : null,
    diff: state.diff ? { files: state.diff.files, additions: state.diff.additions, attempt: state.diff.attempt } : null,
    verifications: state.verifications.map((v) => `${v.attempt}:${v.status}`),
    todos: state.todos.map((t) => `${t.id}:${t.status}`),
    approvals: state.approvals.map((a) => `${a.gate}:${a.decision}`),
    ticket: state.ticket.ticketId,
  };
}
