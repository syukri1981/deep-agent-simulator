"use client";

import { ChevronRight, ExternalLink, Gauge, Hash, Radio, Timer, Waypoints } from "lucide-react";
import { useMemo, useState } from "react";
import { GATE_META, STACK_LAYERS, type SimulationSnapshot, type TraceSpanRecord } from "@/lib/sdlc-sim/types";
import { Chip, JsonBlock, EmptyState, SectionTitle, layerColor } from "./primitives";

const RUN_TYPE_COLOR: Record<TraceSpanRecord["runType"], string> = {
  graph: "#5cb2ff",
  chain: "#35d39a",
  tool: "#b58cff",
  llm: "#ffa53d",
  subagent: "#c8a2ff",
};

function buildTree(spans: TraceSpanRecord[]): Array<{ span: TraceSpanRecord; depth: number }> {
  const children = new Map<string | null, TraceSpanRecord[]>();
  for (const span of spans) {
    const key = span.parentId;
    const list = children.get(key) ?? [];
    list.push(span);
    children.set(key, list);
  }
  const out: Array<{ span: TraceSpanRecord; depth: number }> = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const span of children.get(parentId) ?? []) {
      out.push({ span, depth });
      walk(span.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function TraceInspector({ snapshot }: { snapshot: SimulationSnapshot }) {
  const [selected, setSelected] = useState<string | null>(null);
  const tree = useMemo(() => buildTree(snapshot.spans), [snapshot.spans]);
  const root = snapshot.spans[0];
  const totalIn = snapshot.spans.reduce((sum, s) => sum + s.tokensIn, 0);
  const totalOut = snapshot.spans.reduce((sum, s) => sum + s.tokensOut, 0);
  const maxEnd = Math.max(1, ...snapshot.spans.map((s) => s.startOffsetMs + s.latencyMs));
  const active = snapshot.spans.find((s) => s.id === selected);

  if (!snapshot.spans.length) {
    return <EmptyState icon={<Radio size={20} />} title="No spans recorded" body="LangSmith tracing starts with the first node. Press Play to open the trace tree." />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SectionTitle right={<Chip tone="success"><span className="size-1 rounded-full bg-[#35d39a]" />{snapshot.status === "complete" ? "sealed" : "streaming"}</Chip>}>
        <span className="flex items-center gap-1"><Waypoints size={10} /> LangSmith trace tree</span>
      </SectionTitle>

      <div className="grid shrink-0 grid-cols-3 gap-1.5 border-b border-[#1d2230] p-2">
        <Metric icon={Timer} label="run latency" value={`${(maxEnd / 1000).toFixed(1)}s`} />
        <Metric icon={Hash} label="tokens" value={`${(totalIn + totalOut).toLocaleString()}`} sub={`${totalIn.toLocaleString()} in`} />
        <Metric icon={Gauge} label="spans" value={String(snapshot.spans.length)} sub={`${snapshot.spans.filter((s) => s.status === "error").length} err`} />
      </div>

      {root && (
        <div className="border-b border-[#1d2230] px-2.5 py-1.5">
          <a href={snapshot.state.traceUrl} target="_blank" rel="noreferrer" className="sdlc-mono flex items-center gap-1 truncate text-[9.5px] text-[#8bd5ff] hover:underline">
            <ExternalLink size={9} className="shrink-0" /> {snapshot.state.traceUrl}
          </a>
        </div>
      )}

      <div className="sdlc-scroll min-h-0 flex-1 overflow-y-auto py-1">
        {tree.map(({ span, depth }) => {
          const isSelected = span.id === selected;
          const color = RUN_TYPE_COLOR[span.runType];
          const widthPct = Math.max(2, ((span.startOffsetMs + span.latencyMs) / maxEnd) * 100);
          const leftPct = (span.startOffsetMs / maxEnd) * 100;
          return (
            <button
              key={span.id}
              onClick={() => setSelected(isSelected ? null : span.id)}
              className={`w-full px-2 py-[3px] text-left transition-colors ${isSelected ? "bg-[#161a24]" : "hover:bg-[rgba(255,255,255,0.025)]"}`}
            >
              <div className="flex items-center gap-1" style={{ paddingLeft: depth * 9 }}>
                <ChevronRight size={8} className={`shrink-0 text-[#3b465e] ${isSelected ? "rotate-90" : ""}`} aria-hidden="true" />
                <span className="size-[5px] shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
                <span className="truncate text-[10.5px] font-medium text-[#c3cbdb]">{span.name}</span>
                <span
                  className="ml-auto shrink-0 rounded px-1 py-[0.5px] text-[8px] font-bold uppercase"
                  style={{
                    color: span.status === "error" ? "#ff9b9b" : span.status === "awaiting_human" ? "#ffce93" : span.status === "running" ? "#8bd5ff" : "#7ee2b8",
                    background: span.status === "error" ? "rgba(255,107,107,0.12)" : span.status === "awaiting_human" ? "rgba(255,165,61,0.12)" : "rgba(53,211,154,0.1)",
                  }}
                >
                  {span.status === "awaiting_human" ? "HITL" : span.status}
                </span>
                <span className="sdlc-mono w-10 shrink-0 text-right text-[8.5px] text-[#4a5470]">{(span.latencyMs / 1000).toFixed(1)}s</span>
              </div>
              <div className="mt-[2px] ml-[14px] h-[3px] rounded-full bg-[#12161f]">
                <div
                  className="h-full rounded-full"
                  style={{ marginLeft: `${leftPct}%`, width: `${widthPct}%`, background: color, opacity: span.status === "error" ? 0.85 : 0.6 }}
                />
              </div>
            </button>
          );
        })}
      </div>

      {active && (
        <div className="sdlc-scroll max-h-[46%] shrink-0 overflow-y-auto border-t border-[#1d2230] bg-[#0a0d13] p-2">
          <div className="mb-1.5 flex flex-wrap items-center gap-1">
            <span className="text-[11px] font-semibold text-[#dfe5f0]">{active.name}</span>
            <Chip tone="neutral">{active.runType}</Chip>
            <span className="rounded px-1 text-[8.5px] font-bold uppercase" style={{ color: layerColor(active.layer), background: `${layerColor(active.layer)}18` }}>
              {STACK_LAYERS[active.layer].short}
            </span>
            {active.gate && <Chip tone="warn">{GATE_META[active.gate].title.split("—")[0]}</Chip>}
            <span className="sdlc-mono ml-auto text-[9px] text-[#4a5470]">{active.id}</span>
          </div>
          <div className="mb-1.5 grid grid-cols-3 gap-1.5">
            <MiniStat label="model" value={active.model.replace(/^gemini-/, "")} />
            <MiniStat label="latency" value={`${active.latencyMs} ms`} />
            <MiniStat label="tokens" value={`${active.tokensIn} → ${active.tokensOut}`} />
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            <div>
              <p className="mb-0.5 text-[8.5px] font-semibold tracking-[0.1em] text-[#5a6478] uppercase">inputs</p>
              <JsonBlock value={active.inputs} maxHeight={120} />
            </div>
            <div>
              <p className="mb-0.5 text-[8.5px] font-semibold tracking-[0.1em] text-[#5a6478] uppercase">outputs</p>
              <JsonBlock value={active.outputs} maxHeight={120} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Metric({ icon: Icon, label, value, sub }: { icon: React.ElementType; label: string; value: string; sub?: string }) {
  return (
    <div className="sdlc-inset px-2 py-1">
      <p className="flex items-center gap-1 text-[8.5px] font-semibold tracking-[0.06em] text-[#5a6478] uppercase"><Icon size={8} /> {label}</p>
      <p className="sdlc-mono text-[12px] font-semibold text-[#e8ecf5]">{value}</p>
      {sub && <p className="sdlc-mono text-[8.5px] text-[#4a5470]">{sub}</p>}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded bg-[#12161f] px-1.5 py-[3px]">
      <p className="text-[8px] font-semibold tracking-[0.06em] text-[#4a5470] uppercase">{label}</p>
      <p className="sdlc-mono truncate text-[9.5px] text-[#9aa4bb]">{value}</p>
    </div>
  );
}
