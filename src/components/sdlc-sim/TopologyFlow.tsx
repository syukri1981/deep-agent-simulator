"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Bot, Check, CircleDashed, Clock, GitBranch, Layers, ShieldAlert, X, Zap } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import {
  NODE_META,
  type NodeRunState,
  type ParentNodeId,
  type SimulationSnapshot,
  type SubNodeId,
} from "@/lib/sdlc-sim/types";
import { layerBorder, layerColor, layerSoft, layerText } from "./primitives";

type UnitId = ParentNodeId | SubNodeId;

interface NodeData extends Record<string, unknown> {
  unit: UnitId;
  nodeState: NodeRunState;
  isSubgraphHost: boolean;
  skipped: boolean;
  gateLabel?: string;
}

const NODE_W = 176;
const NODE_H = 54;
const SUB_W = 200;

/** Parent graph chain, laid out top-to-bottom in execution order. */
const PARENT_LAYOUT: Record<string, { x: number; y: number }> = {
  triage: { x: 0, y: 0 },
  gate1: { x: 0, y: 78 },
  archReview: { x: 0, y: 156 },
  gate2: { x: 0, y: 234 },
  commitAdr: { x: 0, y: 312 },
  codingSubgraph: { x: 0, y: 390 },
  gate3: { x: 0, y: 700 },
  evidencePack: { x: 0, y: 778 },
  gate4: { x: 0, y: 856 },
  completed: { x: 0, y: 934 },
};

const SUB_LAYOUT: Record<string, { x: number; y: number }> = {
  orchestrator: { x: 12, y: 36 },
  repoExplorer: { x: 12, y: 96 },
  implementationCoder: { x: 12, y: 156 },
  shellGate: { x: 12, y: 216 },
  verifier: { x: 12, y: 276 },
  selfHeal: { x: 12, y: 336 },
  scopeGuard: { x: 12, y: 396 },
  subgraphExit: { x: 12, y: 456 },
};

function StatusIcon({ state }: { state: NodeRunState }) {
  if (state === "complete") return <Check size={11} strokeWidth={3} />;
  if (state === "active") return <span className="size-[7px] rounded-full bg-[#5cb2ff] sdlc-blink" />;
  if (state === "waiting") return <Clock size={11} strokeWidth={2.6} />;
  if (state === "skipped") return <CircleDashed size={11} strokeWidth={2.4} />;
  if (state === "failed") return <X size={11} strokeWidth={3} />;
  return <span className="size-[6px] rounded-full bg-[#2a3242]" />;
}

function stateStyle(state: NodeRunState, skipped: boolean) {
  if (state === "waiting") return { border: "rgba(255,165,61,0.75)", background: "linear-gradient(180deg,#2b1f08,#181206)", glow: "sdlc-glow-amber", pulse: "sdlc-hitl-pulse" };
  if (state === "failed") return { border: "rgba(255,107,107,0.7)", background: "linear-gradient(180deg,#2a1114,#160b0d)", glow: "", pulse: "" };
  if (state === "active") return { border: "rgba(92,178,255,0.75)", background: "linear-gradient(180deg,#101f2e,#0b131c)", glow: "sdlc-glow-mint", pulse: "sdlc-active-pulse" };
  if (state === "complete") return { border: "rgba(53,211,154,0.4)", background: "linear-gradient(180deg,#0d1a16,#0b0f12)", glow: "", pulse: "" };
  if (skipped || state === "skipped") return { border: "#222836", background: "rgba(13,15,21,0.7)", glow: "", pulse: "", dashed: true };
  return { border: "#232a39", background: "#0e1117", glow: "", pulse: "" };
}

function SdlcNode({ data }: NodeProps<Node<NodeData>>) {
  const meta = NODE_META[data.unit];
  const style = stateStyle(data.nodeState, data.skipped);
  const dimmed = data.skipped || data.nodeState === "skipped";
  const color = layerColor(meta.layer);

  return (
    <div
      className={`relative flex flex-col justify-center gap-[3px] rounded-[10px] border px-2.5 py-[7px] transition-all duration-300 ${style.glow} ${style.pulse} ${
        dimmed ? "opacity-45" : ""
      }`}
      style={{
        width: meta.graph === "subgraph" ? SUB_W - 24 : NODE_W,
        height: NODE_H,
        borderColor: style.border,
        background: style.background,
        borderStyle: style.dashed ? "dashed" : "solid",
      }}
    >
      <Handle type="target" position={Position.Top} />
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[10.5px] leading-tight font-semibold text-[#dfe5f0]">{meta.title}</span>
        <span
          className="grid size-[15px] shrink-0 place-items-center rounded-full"
          style={{
            color: data.nodeState === "waiting" ? "#ffa53d" : data.nodeState === "complete" ? "#35d39a" : data.nodeState === "failed" ? "#ff6b6b" : "#67718a",
            background: data.nodeState === "waiting" ? "rgba(255,165,61,0.14)" : data.nodeState === "complete" ? "rgba(53,211,154,0.14)" : "rgba(255,255,255,0.04)",
          }}
          aria-hidden="true"
        >
          <StatusIcon state={data.nodeState} />
        </span>
      </div>
      <div className="flex items-center justify-between gap-1">
        <span className="flex items-center gap-1 text-[8.5px] font-semibold tracking-[0.05em] uppercase" style={{ color }}>
          <span className="size-[4px] rounded-full" style={{ background: color }} aria-hidden="true" />
          {meta.layer === "langchain" ? "LangChain" : meta.layer === "langgraph" ? "LangGraph" : meta.layer === "deepagents" ? "DeepAgents" : "LangSmith"}
        </span>
        {data.gateLabel && (
          <span className="rounded-[3px] bg-[#2b1f08] px-1 py-[1px] text-[8px] font-bold tracking-wide text-[#ffce93] uppercase">
            {data.gateLabel}
          </span>
        )}
      </div>
      {data.isSubgraphHost && (
        <span className="absolute -top-2 left-2 flex items-center gap-1 rounded-[4px] border border-[#3d2d63] bg-[#241a3d] px-1.5 py-[1px] text-[8px] font-bold tracking-[0.06em] text-[#c8a2ff] uppercase">
          <Layers size={8} /> nested StateGraph
        </span>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

function SubgraphHost({ data }: NodeProps<Node<Record<string, unknown>>>) {
  const active = Boolean(data.active);
  return (
    <div
      className={`h-full w-full rounded-xl border border-dashed transition-colors ${
        active ? "border-[#6b53a8] bg-[rgba(181,140,255,0.035)]" : "border-[#2a2438] bg-[rgba(181,140,255,0.02)]"
      }`}
    >
      <div className="flex items-center gap-1.5 px-2.5 pt-2 pb-1">
        <Layers size={10} className="text-[#b58cff]" aria-hidden="true" />
        <span className="text-[9px] font-bold tracking-[0.1em] text-[#b58cff] uppercase">Coding Assistant subgraph</span>
      </div>
    </div>
  );
}

const nodeTypes = { sdlc: SdlcNode, subgraphHost: SubgraphHost };

interface EdgeSpec {
  id: string;
  source: string;
  target: string;
  kind: "standard" | "skip" | "loop" | "escalation" | "return";
  label?: string;
}

const EDGES: EdgeSpec[] = [
  { id: "e-triage-gate1", source: "triage", target: "gate1", kind: "standard" },
  { id: "e-gate1-arch", source: "gate1", target: "archReview", kind: "standard" },
  { id: "e-gate1-coding", source: "gate1", target: "codingSubgraph", kind: "skip", label: "fast-track" },
  { id: "e-arch-gate2", source: "archReview", target: "gate2", kind: "standard" },
  { id: "e-gate2-arch", source: "gate2", target: "archReview", kind: "loop", label: "remediate" },
  { id: "e-gate2-commit", source: "gate2", target: "commitAdr", kind: "standard" },
  { id: "e-commit-coding", source: "commitAdr", target: "codingSubgraph", kind: "standard" },
  { id: "e-coding-gate3", source: "codingSubgraph", target: "gate3", kind: "standard" },
  { id: "e-gate3-coding", source: "gate3", target: "codingSubgraph", kind: "loop", label: "send back" },
  { id: "e-gate3-evidence", source: "gate3", target: "evidencePack", kind: "standard" },
  { id: "e-evidence-gate4", source: "evidencePack", target: "gate4", kind: "standard" },
  { id: "e-gate4-complete", source: "gate4", target: "completed", kind: "standard" },
  { id: "e-escalate", source: "scopeGuard", target: "archReview", kind: "escalation", label: "ScopeGuard" },
  { id: "e-sub-orch", source: "subgraph-orchestrator", target: "subgraph-repoExplorer", kind: "return" },
  { id: "e-sub-repo", source: "subgraph-repoExplorer", target: "subgraph-implementationCoder", kind: "return" },
  { id: "e-sub-coder", source: "subgraph-implementationCoder", target: "subgraph-shellGate", kind: "return" },
  { id: "e-sub-shell", source: "subgraph-shellGate", target: "subgraph-verifier", kind: "return" },
  { id: "e-sub-verify", source: "subgraph-verifier", target: "subgraph-selfHeal", kind: "loop", label: "fail" },
  { id: "e-sub-heal", source: "subgraph-selfHeal", target: "subgraph-verifier", kind: "return" },
  { id: "e-sub-scope", source: "subgraph-selfHeal", target: "subgraph-scopeGuard", kind: "return" },
  { id: "e-sub-exit", source: "subgraph-scopeGuard", target: "subgraph-subgraphExit", kind: "return" },
];

function buildNodes(snapshot: SimulationSnapshot): Node<NodeData>[] {
  const skipped = new Set(snapshot.skippedNodes);
  const subActive = snapshot.completedNodes.includes("codingSubgraph") ? false : snapshot.nodeStates.codingSubgraph === "active";

  const nodes: Node<NodeData>[] = (Object.keys(PARENT_LAYOUT) as ParentNodeId[]).map((unit) => ({
    id: unit,
    type: "sdlc",
    position: PARENT_LAYOUT[unit],
    data: {
      unit,
      nodeState: (snapshot.nodeStates[unit] ?? (skipped.has(unit) ? "skipped" : "idle")) as NodeRunState,
      isSubgraphHost: unit === "codingSubgraph",
      skipped: skipped.has(unit),
      gateLabel: unit === "gate1" || unit === "gate2" || unit === "gate3" || unit === "gate4" ? "HITL" : undefined,
    },
    draggable: false,
    selectable: true,
  }));

  nodes.push({
    id: "subgraph-host",
    type: "subgraphHost",
    position: { x: 214, y: 380 },
    data: { label: "Coding Assistant subgraph", active: subActive } as unknown as NodeData,
    draggable: false,
    selectable: false,
    style: { width: SUB_W, height: 512, zIndex: -1 },
  });

  (Object.keys(SUB_LAYOUT) as SubNodeId[]).forEach((unit) => {
    const pos = SUB_LAYOUT[unit];
    nodes.push({
      id: `subgraph-${unit}`,
      type: "sdlc",
      position: { x: 214 + pos.x, y: 380 + pos.y },
      data: {
        unit,
        nodeState: (snapshot.nodeStates[unit] ?? "idle") as NodeRunState,
        isSubgraphHost: false,
        skipped: false,
        gateLabel: unit === "shellGate" ? "interrupt()" : undefined,
      },
      draggable: false,
      selectable: true,
    });
  });

  return nodes;
}

function edgeStyle(spec: EdgeSpec, snapshot: SimulationSnapshot): Edge {
  const skipped = new Set(snapshot.skippedNodes);
  const active = snapshot.activeNodeId;
  const sourceId = spec.source.replace("subgraph-", "") as UnitId;
  const isActiveEdge = active != null && sourceId === active;
  const skipEdge = spec.kind === "skip" && (skipped.has("archReview") || snapshot.state.routingDecision === "FAST_TRACK");

  let stroke = "#2a3242";
  let strokeWidth = 1.5;
  let animated = false;
  let opacity = 1;
  let dash: string | undefined;

  if (spec.kind === "loop") dash = "4 3";
  if (spec.kind === "escalation") { dash = "5 4"; stroke = "#5a3040"; }
  if (spec.kind === "return") { stroke = "#2f3a4e"; }

  if (spec.kind === "skip") {
    if (skipEdge) { stroke = "#6b5a2a"; dash = "4 4"; }
    else { opacity = 0.3; }
  }

  if (spec.kind === "escalation") {
    const escalated = snapshot.state.routingDecision === "ESCALATED" || snapshot.state.escalationReason != null;
    if (escalated) { stroke = "#ffa53d"; animated = true; opacity = 1; }
    else { opacity = 0.55; }
  }

  if (isActiveEdge) {
    stroke = spec.kind === "escalation" ? "#ffa53d" : "#35d39a";
    strokeWidth = 2;
    animated = true;
  }

  return {
    id: spec.id,
    source: spec.source,
    target: spec.target,
    type: spec.kind === "escalation" ? "smoothstep" : spec.kind === "loop" ? "default" : "smoothstep",
    animated,
    label: spec.label,
    labelStyle: { fill: "#67718a", fontSize: 8, fontWeight: 600, fontFamily: "var(--font-mono)" },
    labelBgStyle: { fill: "#0d0f15", fillOpacity: 0.9 },
    labelBgPadding: [3, 1] as [number, number],
    labelBgBorderRadius: 3,
    style: { stroke, strokeWidth, opacity, strokeDasharray: dash },
    markerEnd: { type: MarkerType.ArrowClosed, width: 11, height: 11, color: stroke },
    zIndex: spec.kind === "escalation" ? 3 : 1,
  };
}

function TopologyInner({ snapshot }: { snapshot: SimulationSnapshot }) {
  const { fitView } = useReactFlow();
  const [focus, setFocus] = useState<"all" | "parent" | "sub">("all");

  const nodes = useMemo(() => buildNodes(snapshot), [snapshot]);
  const edges = useMemo(() => EDGES.map((spec) => edgeStyle(spec, snapshot)), [snapshot]);

  const focusView = useCallback(
    (mode: "all" | "parent" | "sub") => {
      setFocus(mode);
      if (mode === "parent") fitView({ nodes: nodes.filter((n) => !n.id.startsWith("subgraph")), padding: 0.2, duration: 420 });
      else if (mode === "sub") fitView({ nodes: nodes.filter((n) => n.id.startsWith("subgraph")), padding: 0.15, duration: 420 });
      else fitView({ padding: 0.12, duration: 420 });
    },
    [fitView, nodes],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-1 border-b border-[#1d2230] px-2.5 py-1.5">
        <div className="flex items-center gap-1">
          <button
            onClick={() => focusView("all")}
            className={`rounded px-1.5 py-[3px] text-[10px] font-semibold ${focus === "all" ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#67718a] hover:text-[#9aa4bb]"}`}
          >
            <GitBranch size={10} className="mr-1 inline" /> All
          </button>
          <button
            onClick={() => focusView("parent")}
            className={`rounded px-1.5 py-[3px] text-[10px] font-semibold ${focus === "parent" ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#67718a] hover:text-[#9aa4bb]"}`}
          >
            <Bot size={10} className="mr-1 inline" /> Parent
          </button>
          <button
            onClick={() => focusView("sub")}
            className={`rounded px-1.5 py-[3px] text-[10px] font-semibold ${focus === "sub" ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#67718a] hover:text-[#9aa4bb]"}`}
          >
            <Layers size={10} className="mr-1 inline" /> Subgraph
          </button>
        </div>
        <div className="flex items-center gap-2 text-[9px] font-semibold tracking-[0.04em] text-[#4a5470] uppercase">
          <span className="flex items-center gap-0.5"><span className="size-[5px] rounded-full bg-[#35d39a]" />done</span>
          <span className="flex items-center gap-0.5"><span className="size-[5px] rounded-full bg-[#ffa53d]" />hitl</span>
          <span className="flex items-center gap-0.5"><Zap size={8} className="text-[#a0842f]" />skip</span>
        </div>
      </div>
      <div className="sdlc-flow sdlc-grid-bg min-h-0 flex-1">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.1 }}
          minZoom={0.25}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          proOptions={{ hideAttribution: true }}
          onInit={(instance) => {
            // Re-fit once the first async measurement pass completes, so the subgraph
            // container is never clipped on narrow viewports.
            window.setTimeout(() => instance.fitView({ padding: 0.1, duration: 0 }), 60);
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#1a1f2b" />
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>
      </div>
      {snapshot.pending && (
        <div className="absolute inset-x-2 bottom-9 z-10 flex items-center gap-1.5 rounded-lg border border-[#6b4a12] bg-[rgba(43,31,8,0.94)] px-2 py-1.5 backdrop-blur">
          <ShieldAlert size={11} className="shrink-0 text-[#ffa53d]" aria-hidden="true" />
          <p className="truncate text-[10px] font-semibold text-[#ffce93]">
            interrupt() at {NODE_META[snapshot.pending.nodeId].title}
          </p>
        </div>
      )}
    </div>
  );
}

export function TopologyFlow({ snapshot }: { snapshot: SimulationSnapshot }) {
  return (
    <ReactFlowProvider>
      <TopologyInner snapshot={snapshot} />
    </ReactFlowProvider>
  );
}

export function layerAccent(layer: Parameters<typeof layerColor>[0]) {
  return { color: layerColor(layer), border: layerBorder(layer), soft: layerSoft(layer), text: layerText(layer) };
}
