"use client";

import { BookOpen, ChevronDown } from "lucide-react";
import { useState } from "react";
import { LAYER_ORDER, STACK_LAYERS, type SimulationSnapshot } from "@/lib/sdlc-sim/types";
import { layerColor } from "./primitives";

const LAYER_NODES: Record<string, string[]> = {
  langchain: ["Scope & Risk Triage", "ScopeGuard", "Zod structured output"],
  langgraph: ["Gate 1–4 interrupts", "StateGraph + MemorySaver", "ShellGate nested interrupt"],
  deepagents: ["Architecture review", "Coding Assistant subgraph", "Evidence packager"],
  langsmith: ["Trace tree", "Sandbox verification", "Immutable audit URL"],
};

export function StackLegend({ snapshot, defaultOpen = false }: { snapshot: SimulationSnapshot; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const visited = new Set<string>();
  for (const [node, state] of Object.entries(snapshot.nodeStates)) {
    if (state === "complete" || state === "active" || state === "waiting") {
      const layer = ["triage", "scopeGuard"].includes(node) ? "langchain"
        : ["gate1", "gate2", "gate3", "gate4", "shellGate", "commitAdr", "subgraphExit"].includes(node) ? "langgraph"
        : ["completed", "evidencePack"].includes(node) ? "langsmith"
        : "deepagents";
      visited.add(layer);
    }
  }

  return (
    <div className="sdlc-panel-flat overflow-hidden rounded-xl">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#11141c]"
      >
        <span className="flex items-center gap-1.5">
          <BookOpen size={12} className="text-[#8bd5ff]" aria-hidden="true" />
          <span className="text-[10.5px] font-semibold tracking-[0.1em] text-[#9aa4bb] uppercase">Stack architecture legend</span>
          <span className="rounded bg-[#161a24] px-1.5 py-[1px] text-[9px] font-semibold text-[#67718a]">4 layers</span>
        </span>
        <ChevronDown size={13} className={`text-[#67718a] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div className="grid gap-2 border-t border-[#1d2230] p-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {LAYER_ORDER.map((layer) => {
            const meta = STACK_LAYERS[layer];
            const active = visited.has(layer);
            return (
              <div
                key={layer}
                className="rounded-lg border p-2 transition-colors"
                style={{ borderColor: active ? `${layerColor(layer)}66` : "#1d2230", background: active ? `${layerColor(layer)}0d` : "#0d0f15" }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold tracking-[0.04em] uppercase" style={{ color: layerColor(layer) }}>
                    {meta.badge}
                  </span>
                  {active && <span className="size-[5px] rounded-full" style={{ background: layerColor(layer) }} aria-hidden="true" />}
                </div>
                <p className="sdlc-mono mt-0.5 text-[9.5px] text-[#5a6478]">{meta.packageName}</p>
                <p className="mt-1 text-[10.5px] leading-snug text-[#9aa4bb]">{meta.summary}</p>
                <ul className="mt-1.5 space-y-[3px]">
                  {LAYER_NODES[layer].map((node) => (
                    <li key={node} className="flex items-start gap-1 text-[10px] leading-snug text-[#67718a]">
                      <span className="mt-[5px] size-[3px] shrink-0 rounded-full" style={{ background: layerColor(layer) }} aria-hidden="true" />
                      {node}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
