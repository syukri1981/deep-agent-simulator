"use client";

import { Brain, Check, ChevronDown, CircleDot, FileCode2, FileJson, FlaskConical, FolderGit2, ListTodo, Radio, ShieldCheck, Terminal, Users, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NODE_META, type ScenarioDefinition, type SimulationSnapshot, type StreamEntry, type StreamKind, type TocItem } from "@/lib/sdlc-sim/types";
import { CodeBlock, LayerBadge, layerColor } from "./primitives";

const KIND_ICON: Record<StreamKind, React.ElementType> = {
  reasoning: Brain,
  tool: Wrench,
  filesystem: FolderGit2,
  todo: ListTodo,
  diff: FileCode2,
  test: FlaskConical,
  gate: ShieldCheck,
  system: CircleDot,
  subagent: Users,
  trace: Radio,
};

const TONE_CLASS: Record<string, string> = {
  neutral: "text-[#9aa4bb]",
  success: "text-[#7ee2b8]",
  warn: "text-[#ffce93]",
  danger: "text-[#ff9b9b]",
  accent: "text-[#8bd5ff]",
};

function relativeClock(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const s = (totalSeconds % 60).toString().padStart(2, "0");
  const cs = Math.floor((ms % 1000) / 10).toString().padStart(2, "0");
  return `${m}:${s}.${cs}`;
}

function StreamRow({ entry, expanded, onToggle }: { entry: StreamEntry; expanded: boolean; onToggle: () => void }) {
  const Icon = KIND_ICON[entry.kind];
  const nodeMeta = entry.nodeId === "run" ? null : NODE_META[entry.nodeId as keyof typeof NODE_META];
  const toneClass = TONE_CLASS[entry.tone ?? "neutral"];
  const hasBody = Boolean(entry.body || entry.code);
  const isGate = entry.kind === "gate";

  return (
    <div
      className={`sdlc-enter group relative border-l-2 py-1.5 pr-2 pl-2.5 ${
        isGate ? "border-[#ffa53d] bg-[rgba(43,31,8,0.28)]" : "border-transparent hover:border-[#2a3242] hover:bg-[rgba(255,255,255,0.014)]"
      }`}
    >
      <button onClick={onToggle} className="flex w-full items-start gap-1.5 text-left" aria-expanded={expanded} disabled={!hasBody}>
        <span
          className="mt-[1px] grid size-[17px] shrink-0 place-items-center rounded"
          style={{ background: `${layerColor(entry.layer)}14`, color: layerColor(entry.layer) }}
        >
          <Icon size={10} strokeWidth={2.2} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span className="sdlc-mono text-[9.5px] text-[#3b465e]">{relativeClock(entry.at)}</span>
            <span className="sdlc-mono text-[10px] font-semibold" style={{ color: layerColor(entry.layer) }}>
              {entry.actor}
            </span>
            {nodeMeta && <span className="rounded bg-[#151a24] px-1 text-[8.5px] font-semibold text-[#5a6478]">{nodeMeta.title}</span>}
            {hasBody && (
              <ChevronDown size={9} className={`ml-auto shrink-0 text-[#3b465e] transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
            )}
          </span>
          <span className={`mt-[2px] block text-[11.5px] leading-snug font-medium ${toneClass}`}>{entry.title}</span>
          {entry.body && !expanded && (
            <span className="mt-[1px] line-clamp-1 block text-[10.5px] leading-snug text-[#5a6478]">{entry.body}</span>
          )}
          {entry.meta && !expanded && (
            <span className="mt-1 flex flex-wrap gap-1">
              {Object.entries(entry.meta).slice(0, 5).map(([k, v]) => (
                <span key={k} className="sdlc-mono rounded bg-[#12161f] px-1 py-[1px] text-[8.5px] text-[#5a6478]">
                  {k}=<span className="text-[#8b96ac]">{String(v)}</span>
                </span>
              ))}
            </span>
          )}
        </span>
      </button>
      {expanded && (
        <div className="mt-1.5 space-y-1.5 pl-[23px]">
          {entry.body && (
            <div className="sdlc-inset px-2.5 py-2 text-[11px] leading-relaxed whitespace-pre-wrap text-[#9aa4bb]">{entry.body}</div>
          )}
          {entry.code && (
            <CodeBlock
              content={entry.code.content}
              language={entry.code.language}
              filename={entry.code.filename}
              maxHeight={entry.kind === "diff" ? 320 : 260}
              lineNumbers={entry.code.language !== "diff" && entry.code.language !== "text"}
            />
          )}
          {entry.meta && (
            <div className="flex flex-wrap gap-1">
              {Object.entries(entry.meta).map(([k, v]) => (
                <span key={k} className="sdlc-mono rounded bg-[#12161f] px-1.5 py-[1px] text-[9px] text-[#67718a]">
                  {k}=<span className="text-[#9aa4bb]">{String(v)}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TodoPanel({ todos }: { todos: TocItem[] }) {
  if (!todos.length) return null;
  const done = todos.filter((t) => t.status === "done").length;
  return (
    <div className="border-b border-[#1d2230] bg-[#0a0d13] px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between">
        <p className="flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.12em] text-[#67718a] uppercase">
          <ListTodo size={10} /> write_todos · delegated plan
        </p>
        <span className="sdlc-mono text-[9.5px] text-[#5a6478]">{done}/{todos.length}</span>
      </div>
      <div className="grid gap-x-3 gap-y-[3px] sm:grid-cols-2">
        {todos.map((todo) => (
          <div key={todo.id} className="flex items-start gap-1.5">
            <span
              className={`mt-[2px] grid size-[11px] shrink-0 place-items-center rounded-[3px] border ${
                todo.status === "done" ? "border-[#1f5c45] bg-[#0f3a2c] text-[#35d39a]"
                : todo.status === "in_progress" ? "border-[#6b4a12] bg-[#3d2a0b] text-[#ffa53d]"
                : todo.status === "blocked" ? "border-[#7a2b2b] bg-[#3a1216] text-[#ff6b6b]"
                : "border-[#2a3242] bg-transparent text-transparent"}`}
            >
              {todo.status === "done" ? <Check size={7} strokeWidth={4} /> : todo.status === "in_progress" ? <span className="size-[4px] rounded-full bg-current sdlc-blink" /> : null}
            </span>
            <span className={`text-[10px] leading-snug ${todo.status === "done" ? "text-[#4a5470] line-through" : todo.status === "blocked" ? "text-[#ff9b9b]" : "text-[#9aa4bb]"}`}>
              {todo.label}
              <span className="ml-1 rounded bg-[#151a24] px-1 text-[8.5px] text-[#5a6478]">{todo.owner}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const FILTERS: Array<{ id: "all" | StreamKind; label: string }> = [
  { id: "all", label: "All" },
  { id: "reasoning", label: "Reasoning" },
  { id: "tool", label: "Tools" },
  { id: "filesystem", label: "Files" },
  { id: "diff", label: "Diff" },
  { id: "test", label: "Verify" },
  { id: "gate", label: "Gates" },
];
const FILTER_KINDS: Record<string, StreamKind[]> = {
  reasoning: ["reasoning"],
  tool: ["tool", "trace"],
  filesystem: ["filesystem", "todo"],
  diff: ["diff"],
  test: ["test"],
  gate: ["gate"],
};

export function ExecutionStream({ snapshot }: { snapshot: SimulationSnapshot }) {
  const [filter, setFilter] = useState<"all" | StreamKind>("all");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pinned, setPinned] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => {
    if (filter === "all") return snapshot.stream;
    const kinds = FILTER_KINDS[filter] ?? [filter];
    return snapshot.stream.filter((entry) => kinds.includes(entry.kind));
  }, [snapshot.stream, filter]);

  useEffect(() => {
    if (!pinned) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [visible.length, pinned]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TodoPanel todos={snapshot.state.todos} />
      <div className="flex items-center justify-between gap-1 border-b border-[#1d2230] px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`rounded px-1.5 py-[3px] text-[10px] font-semibold transition-colors ${filter === f.id ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#5a6478] hover:text-[#9aa4bb]"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-1 text-[9.5px] font-semibold text-[#5a6478]">
          <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className="size-2.5 accent-[#35d39a]" />
          follow
        </label>
      </div>
      <div ref={scrollRef} className="sdlc-scroll min-h-0 flex-1 overflow-y-auto py-1">
        {visible.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <p className="text-[11px] font-semibold text-[#5a6478]">Nothing on this channel yet</p>
            <p className="mt-0.5 text-[10.5px] text-[#3b465e]">Press Play or Step to advance the graph.</p>
          </div>
        ) : (
          visible.map((entry) => (
            <StreamRow
              key={entry.id}
              entry={entry}
              expanded={Boolean(expanded[entry.id]) || entry.kind === "gate"}
              onToggle={() => setExpanded((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))}
            />
          ))
        )}
        {snapshot.status === "running" && (
          <div className="flex items-center gap-1.5 px-3 py-1.5">
            <span className="size-[5px] rounded-full bg-[#35d39a] sdlc-blink" aria-hidden="true" />
            <span className="sdlc-mono text-[9.5px] text-[#4a5470]">
              streaming… active node {snapshot.activeNodeId ? NODE_META[snapshot.activeNodeId].title : "—"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function RunHeader({ snapshot, scenario }: { snapshot: SimulationSnapshot; scenario: ScenarioDefinition }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#1d2230] px-3 py-2">
      <div className="flex items-center gap-1.5">
        <span className="sdlc-mono text-[10px] text-[#4a5470]">{scenario.input.ticketId}</span>
        <span className="h-2.5 w-px bg-[#2a3242]" aria-hidden="true" />
        <span className="text-[11.5px] font-semibold text-[#dfe5f0]">{scenario.headline}</span>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <LayerBadge layer="langgraph" compact />
        <span className="sdlc-mono rounded bg-[#12161f] px-1.5 py-[2px] text-[9px] text-[#67718a]">thread {snapshot.state.threadId}</span>
        <span className="sdlc-mono rounded bg-[#12161f] px-1.5 py-[2px] text-[9px] text-[#67718a]">step {snapshot.step}</span>
      </div>
    </div>
  );
}

export function StreamMiniStat({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <span className="flex items-center gap-1 text-[9.5px] font-semibold text-[#5a6478]">
      <Icon size={9} /> {label} <span className="text-[#9aa4bb]">{value}</span>
    </span>
  );
}

export const STREAM_ICON = { Terminal, FileJson, Check };
