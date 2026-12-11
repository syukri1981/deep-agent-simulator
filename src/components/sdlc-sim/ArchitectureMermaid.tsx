"use client";

import { Maximize2, Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { renderMermaidSvg } from "@/lib/mermaid-client";
import { createMermaidViewerState, formatMermaidZoomPercent, panMermaidViewer, zoomMermaidViewerOut, zoomMermaidViewerIn, type MermaidViewerState } from "@/lib/mermaid-viewer";
import type { SimulationSnapshot } from "@/lib/sdlc-sim/types";

/**
 * Mermaid system-architecture chart for the four-layer stack, with the live execution
 * path highlighted. The chart text is parameterised by the snapshot so the same diagram
 * lights up the layers that the current run is actually exercising.
 */

export function buildArchitectureChart(snapshot: SimulationSnapshot): string {
  const state = snapshot.state;
  const routing = state.routingDecision;
  const escalated = Boolean(state.escalationReason);
  const hasShell = snapshot.completedNodes.includes("shellGate") || snapshot.nodeStates.shellGate === "waiting";
  const fast = routing === "FAST_TRACK";

  return [
    "flowchart TB",
    '  subgraph L1["Layer 1 · LangChain + @langchain/core"]',
    '    direction LR',
    '    TRIAGE["Scope & Risk Triage<br/><i>Zod ChangeClassification</i>"]',
    '    SCOPE["ScopeGuard<br/><i>diff scope classifier</i>"]',
    '    PROMPTS["Prompt + structured output<br/><i>withStructuredOutput</i>"]',
    "  end",
    "",
    '  subgraph L2["Layer 2 · @langchain/langgraph"]',
    '    direction LR',
    '    GRAPH["STATE GRAPH<br/>SdlcGraphState"]',
    '    G1{"Gate 1<br/>interrupt()"}',
    '    G2{"Gate 2<br/>interrupt()"}',
    '    G3{"Gate 3<br/>interrupt()"}',
    '    G4{"Gate 4<br/>interrupt()"}',
    '    CKPT[("MemorySaver<br/>checkpoints")]',
    "  end",
    "",
    '  subgraph L3["Layer 3 · deepagents"]',
    '    direction LR',
    '    REVIEW["Architecture review<br/><i>Privacy · Security · Infra</i>"]',
    '    CODE["Coding Assistant subgraph<br/><i>plan → explore → code → verify</i>"]',
    '    EVID["Release evidence<br/><i>ServiceNow CR packager</i>"]',
    "  end",
    "",
    '  subgraph L4["Cross-cutting · langsmith"]',
    '    direction LR',
    '    TRACE["Trace tree<br/><i>parent → subgraph spans</i>"]',
    '    SBX["Sandboxes<br/><i>ephemeral verification</i>"]',
    '    AUDIT["Audit URL<br/><i>immutable evidence</i>"]',
    "  end",
    "",
    "  TRIAGE --> PROMPTS",
    "  PROMPTS --> GRAPH",
    "  GRAPH --> G1",
    "  G1 -->|approve| REVIEW",
    fast
      ? "  G1 -.->|fast-track| CODE"
      : "  G1 -->|full governance| REVIEW",
    "  REVIEW --> G2",
    escalated ? "  SCOPE ==>|escalation| REVIEW" : "  SCOPE -.->|in scope| G3",
    "  G2 -->|commit ADR| CODE",
    hasShell ? "  CODE ==>|ShellGate interrupt| SBX" : "  CODE --> SBX",
    "  CODE --> SCOPE",
    "  CODE --> G3",
    "  G3 -->|merge| EVID",
    "  EVID --> G4",
    "  G4 -->|deploy| AUDIT",
    "  G1 & G2 & G3 & G4 -.->|Command resume| CKPT",
    "  GRAPH -.->|every step| TRACE",
    "",
    "  classDef l1 fill:#0f241d,stroke:#35d39a,stroke-width:1.5px,color:#d8f5e9;",
    "  classDef l2 fill:#0d1e2e,stroke:#5cb2ff,stroke-width:1.5px,color:#d8ecff;",
    "  classDef l3 fill:#1b1530,stroke:#b58cff,stroke-width:1.5px,color:#eadcff;",
    "  classDef l4 fill:#2a1f0c,stroke:#ffa53d,stroke-width:1.5px,color:#ffe8c9;",
    "  classDef hitl fill:#3a2a0a,stroke:#ffa53d,stroke-width:2px,color:#ffe8c9;",
    "  classDef esc fill:#3a1417,stroke:#ff6b6b,stroke-width:2px,color:#ffd9d9;",
    "  class TRIAGE,SCOPE,PROMPTS l1;",
    "  class GRAPH,G1,G2,G3,G4,CKPT l2;",
    "  class REVIEW,CODE,EVID l3;",
    "  class TRACE,SBX,AUDIT l4;",
    "  class G1,G2,G3,G4 hitl;",
    escalated ? "  class SCOPE esc;" : "  class SCOPE l1;",
  ].join("\n");
}

export function ArchitectureMermaid({ snapshot }: { snapshot: SimulationSnapshot }) {
  const chart = buildArchitectureChart(snapshot);
  const [viewer, setViewer] = useState<MermaidViewerState>(() => createMermaidViewerState());
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const idRef = useRef(0);
  const renderKey = `${snapshot.state.routingDecision}-${snapshot.state.escalationReason ? "esc" : "norm"}-${snapshot.nodeStates.shellGate ?? "x"}-${snapshot.nodeStates.gate4 ?? "x"}`;

  useEffect(() => {
    let cancelled = false;
    idRef.current += 1;
    const id = `sdlc-arch-${idRef.current}`;
    renderMermaidSvg(id, chart, "workspace-dark")
      .then((out) => {
        if (cancelled) return;
        setSvg(out);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Diagram failed to render");
      });
    return () => {
      cancelled = true;
    };
  }, [chart, renderKey]);

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col ${expanded ? "fixed inset-3 z-50 rounded-xl border border-[#2a3242] bg-[#08090d] p-2 shadow-2xl" : ""}`}>
      <div className="flex items-center justify-between gap-2 border-b border-[#1d2230] px-1 py-1.5">
        <p className="text-[10px] font-semibold tracking-[0.12em] text-[#67718a] uppercase">System architecture · mermaid</p>
        <div className="flex items-center gap-0.5">
          <button className="sdlc-btn sdlc-btn-ghost !h-6 !px-1.5" onClick={() => setViewer((v) => zoomMermaidViewerOut(v))} aria-label="Zoom out">
            <Minus size={12} />
          </button>
          <span className="sdlc-mono w-9 text-center text-[10px] text-[#8b96ac]">{formatMermaidZoomPercent(viewer.zoom)}</span>
          <button className="sdlc-btn sdlc-btn-ghost !h-6 !px-1.5" onClick={() => setViewer((v) => zoomMermaidViewerIn(v))} aria-label="Zoom in">
            <Plus size={12} />
          </button>
          <button className="sdlc-btn sdlc-btn-ghost !h-6 !px-1.5" onClick={() => setViewer(createMermaidViewerState())} aria-label="Reset zoom">
            <RotateCcw size={12} />
          </button>
          <button className="sdlc-btn sdlc-btn-ghost !h-6 !px-1.5" onClick={() => setExpanded((e) => !e)} aria-label={expanded ? "Exit fullscreen" : "Expand diagram"}>
            <Maximize2 size={12} />
          </button>
        </div>
      </div>
      <div
        className="sdlc-scroll min-h-0 flex-1 overflow-auto p-2"
        onWheel={(event) => {
          if (!event.ctrlKey && !event.metaKey) return;
          event.preventDefault();
          setViewer((v) => (event.deltaY < 0 ? zoomMermaidViewerIn(v) : zoomMermaidViewerOut(v)));
        }}
      >
        {error ? (
          <div className="rounded-lg border border-[#7a2b2b] bg-[#2a1114] p-3 text-[11px] text-[#ff9b9b]">
            Mermaid could not render this diagram: {error}
          </div>
        ) : (
          <div
            className="sdlc-mermaid origin-top-left"
            style={{ transform: `translate(${viewer.panX}px, ${viewer.panY}px) scale(${viewer.zoom})`, width: "fit-content" }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              let lastX = e.clientX;
              let lastY = e.clientY;
              const move = (ev: PointerEvent) => {
                const dx = ev.clientX - lastX;
                const dy = ev.clientY - lastY;
                lastX = ev.clientX;
                lastY = ev.clientY;
                setViewer((v) => panMermaidViewer(v, dx, dy));
              };
              const up = () => {
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", up);
              };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
            // Mermaid output is sanitised by securityLevel: "strict" in the shared config.
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        )}
      </div>
    </div>
  );
}
