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
import { AlertTriangle, Check, Clock, CornerDownLeft, GitFork, Hand, Loader2, Repeat2, X } from "lucide-react";
import { useMemo } from "react";
import { GATE_META, STACK_LAYERS, type GateId, type SimulationSnapshot, type StackLayer } from "@/lib/sdlc-sim/types";
import { layerColor } from "./primitives";

/**
 * The LangChain HITL workflow as a full-width diagram: stages, conditional branches,
 * remediation loops and the nested subgraph, all driven by the live simulation snapshot.
 */

type Kind = "start" | "llm" | "tool" | "hitl" | "router" | "subgraph" | "end";

interface StageData extends Record<string, unknown> {
  title: string;
  subtitle: string;
  kind: Kind;
  layer: StackLayer;
  status: "idle" | "active" | "done" | "waiting" | "skipped" | "halted";
  gate?: GateId;
  chips: string[];
}

const W = { stage: 168, sub: 188 };

function StageNode({ data }: NodeProps<Node<StageData>>) {
  const color = layerColor(data.layer);
  const isHitl = data.kind === "hitl";
  const waiting = data.status === "waiting";
  const active = data.status === "active";
  const done = data.status === "done";
  const halted = data.status === "halted";
  const skipped = data.status === "skipped";

  const border = waiting ? "rgba(255,165,61,0.8)" : halted ? "rgba(255,107,107,0.75)" : active ? "rgba(53,211,154,0.75)" : done ? "rgba(53,211,154,0.35)" : "#232a39";
  const bg = waiting ? "linear-gradient(180deg,#2e2108,#171106)" : halted ? "linear-gradient(180deg,#2c1214,#17090b)" : active ? "linear-gradient(180deg,#0d1f1a,#0b1014)" : done ? "linear-gradient(180deg,#0c1714,#0b0e12)" : "#0e1117";

  return (
    <div
      className={`relative rounded-[11px] border px-2.5 py-2 transition-all duration-300 ${waiting ? "sdlc-hitl-pulse" : ""} ${skipped ? "opacity-40" : ""}`}
      style={{
        width: data.kind === "subgraph" ? W.sub : W.stage,
        borderColor: border,
        background: bg,
        borderStyle: data.kind === "router" ? "dashed" : skipped ? "dashed" : "solid",
      }}
    >
      <Handle type="target" position={Position.Left} id="l" />
      <Handle type="target" position={Position.Top} id="t" />
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          <p className="truncate text-[10.5px] leading-tight font-semibold text-[#e3e8f2]">{data.title}</p>
          <p className="mt-[2px] truncate text-[9px] leading-tight text-[#67718a]">{data.subtitle}</p>
        </div>
        <span
          className="grid size-[16px] shrink-0 place-items-center rounded-full"
          style={{
            background: waiting ? "rgba(255,165,61,0.16)" : halted ? "rgba(255,107,107,0.16)" : done ? "rgba(53,211,154,0.14)" : active ? "rgba(53,211,154,0.16)" : "rgba(255,255,255,0.04)",
            color: waiting ? "#ffa53d" : halted ? "#ff6b6b" : done ? "#35d39a" : active ? "#35d39a" : "#4a5470",
          }}
          aria-hidden="true"
        >
          {waiting ? <Clock size={10} strokeWidth={2.6} /> : halted ? <X size={10} strokeWidth={3} /> : done ? <Check size={10} strokeWidth={3} /> : active ? <Loader2 size={10} className="animate-spin" /> : isHitl ? <Hand size={9} /> : <span className="size-[5px] rounded-full bg-current" />}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <span className="rounded-[3px] px-1 py-[1px] text-[8px] font-bold tracking-[0.04em] uppercase" style={{ color, background: `${color}1f` }}>
          {STACK_LAYERS[data.layer].short}
        </span>
        {isHitl && (
          <span className="rounded-[3px] px-1 py-[1px] text-[8px] font-bold tracking-[0.04em] uppercase" style={{ color: "#ffce93", background: "rgba(255,165,61,0.14)" }}>
            interrupt()
          </span>
        )}
        {data.chips.map((chip) => (
          <span key={chip} className="rounded-[3px] bg-[#151a24] px-1 py-[1px] text-[8px] font-semibold text-[#8b96ac]">
            {chip}
          </span>
        ))}
      </div>
      <Handle type="source" position={Position.Right} id="r" />
      <Handle type="source" position={Position.Bottom} id="b" />
    </div>
  );
}

const nodeTypes = { stage: StageNode };

const GATE_TO_NODE: Record<GateId, string> = {
  gate1: "gate1",
  gate2: "gate2",
  gate3: "gate3",
  gate4: "gate4",
  shellGate: "shellGate",
};

function stateOf(snapshot: SimulationSnapshot, id: string): StageData["status"] {
  if (snapshot.status === "halted" && snapshot.state.approvals.some((a) => a.decision === "HALT")) {
    const haltedGate = Object.values(GATE_TO_NODE).find((n) => n === id);
    if (haltedGate && snapshot.nodeStates[id] === "failed") return "halted";
  }
  const s = snapshot.nodeStates[id];
  if (s === "waiting") return "waiting";
  if (s === "active") return "active";
  if (s === "failed") return "halted";
  if (s === "complete") return "done";
  if (s === "skipped" || snapshot.skippedNodes.includes(id as never)) return "skipped";
  return "idle";
}

function buildGraph(snapshot: SimulationSnapshot) {
  const nodes: Node<StageData>[] = [];
  const edges: Edge[] = [];
  const scale = (n: number) => n * 100;
  const push = (
    id: string,
    x: number,
    y: number,
    data: Omit<StageData, "status"> & { status?: StageData["status"] },
  ) => {
    const status = data.status ?? stateOf(snapshot, id);
    nodes.push({
      id,
      type: "stage",
      position: { x, y },
      data: { ...data, status } as StageData,
      draggable: false,
      selectable: false,
    });
  };

  // ---- Stage 1: intake + triage
  push("start", 0, 0, { title: "Jira webhook", subtitle: "ticket ingestion", kind: "start", layer: "langchain", chips: ["intake"] });
  push("triage", 0, 1, { title: "Scope & Risk Triage", subtitle: "Zod classifier", kind: "llm", layer: "langchain", chips: [snapshot.state.classifiedChangeType, snapshot.state.riskTier] });
  push("router1", 0, 2, { title: "route: byRiskTriggers", subtitle: "conditional edge", kind: "router", layer: "langgraph", chips: [snapshot.state.routingDecision === "PENDING" ? "pending" : snapshot.state.routingDecision] });

  // ---- Gate 1
  push("gate1", 1, 2, { title: "Gate 1 · App Owner", subtitle: "confirm path", kind: "hitl", layer: "langgraph", gate: "gate1", chips: ["resume:Command"] });

  // ---- full governance track (right column at x=2)
  push("archReview", 2, 1, { title: "Architecture & Threat", subtitle: "3 deep sub-agents", kind: "llm", layer: "deepagents", chips: ["Privacy", "Security", "Infra"] });
  push("gapReport", 2, 2, { title: "Gap Report + ADR", subtitle: "draft, not committed", kind: "tool", layer: "deepagents", chips: ["write_file"] });
  push("gate2", 2, 3, { title: "Gate 2 · Architect", subtitle: "InfoSec sign-off", kind: "hitl", layer: "langgraph", gate: "gate2", chips: ["approve", "remediate", "exception"] });
  push("commitAdr", 2, 4, { title: "Commit ADR-0042", subtitle: "Node 2c · git", kind: "tool", layer: "langgraph", chips: ["sha → state"] });

  // ---- coding subgraph (centre)
  push("codingSubgraph", 1, 5, { title: "Coding Assistant", subtitle: "nested StateGraph", kind: "subgraph", layer: "deepagents", chips: ["delegated"] });
  push("orchestrator", 1.95, 4.55, { title: "Orchestrator", subtitle: "write_todos", kind: "llm", layer: "deepagents", chips: [] });
  push("repoExplorer", 1.95, 5.15, { title: "RepoExplorer", subtitle: "AST context", kind: "tool", layer: "deepagents", chips: [] });
  push("coder", 1.95, 5.75, { title: "Implementation Coder", subtitle: "unified diff", kind: "llm", layer: "deepagents", chips: [] });
  push("shellGate", 2.95, 5.15, { title: "ShellGate", subtitle: "nested interrupt()", kind: "hitl", layer: "langgraph", gate: "shellGate", chips: ["ALLOW_ONCE"] });
  push("verifier", 1.95, 6.35, { title: "Verifier", subtitle: "sandbox checks", kind: "tool", layer: "deepagents", chips: ["vitest", "SAST"] });
  push("selfHeal", 2.95, 6.35, { title: "Self-Healing", subtitle: "reflection loop", kind: "llm", layer: "deepagents", chips: ["retry ≤ 2"] });
  push("scopeGuard", 1.95, 6.95, { title: "ScopeGuard", subtitle: "diff scope audit", kind: "router", layer: "langchain", chips: ["escalate?"] });

  // ---- release track (centre, below subgraph)
  push("gate3", 1, 8, { title: "Gate 3 · Tech Lead", subtitle: "merge authority", kind: "hitl", layer: "langgraph", gate: "gate3", chips: ["diff + SAST"] });
  push("evidence", 1, 9, { title: "Evidence Packager", subtitle: "ServiceNow CR", kind: "tool", layer: "deepagents", chips: ["CHG0094812"] });
  push("gate4", 1, 10, { title: "Gate 4 · CAB", subtitle: "production go", kind: "hitl", layer: "langgraph", gate: "gate4", chips: ["CAB-204"] });
  push("end", 1, 11, { title: "Deployed + sealed", subtitle: "immutable trace", kind: "end", layer: "langsmith", chips: [] });

  // Reproject the vertical chain to pixel space.
  const rowH = 66;
  const colW = 205;
  for (const node of nodes) {
    node.position = { x: node.position.x * colW, y: node.position.y * rowH };
  }

  const edge = (
    id: string,
    source: string,
    target: string,
    opts: { label?: string; kind?: "normal" | "loop" | "skip" | "escalation"; sourceHandle?: string; targetHandle?: string; type?: Edge["type"] } = {},
  ) => {
    const kind = opts.kind ?? "normal";
    const src = nodes.find((n) => n.id === source);
    const dst = nodes.find((n) => n.id === target);
    const srcStatus = src?.data.status;
    const dstStatus = dst?.data.status;
    const traversed = srcStatus === "done" || srcStatus === "waiting" || srcStatus === "active" || dstStatus === "done";

    let stroke = "#28303f";
    let dash: string | undefined;
    let animated = false;
    let opacity = 1;

    if (kind === "skip") {
      stroke = skippedArch(snapshot) ? "#8a6a24" : "#28303f";
      dash = "5 4";
      opacity = skippedArch(snapshot) ? 0.9 : 0.32;
    }
    if (kind === "loop") { stroke = "#3a3348"; dash = "4 4"; opacity = 0.75; }
    if (kind === "escalation") {
      stroke = snapshot.state.escalationReason ? "#ffa53d" : "#3a3348";
      dash = "6 4";
      animated = Boolean(snapshot.state.escalationReason);
      opacity = snapshot.state.escalationReason ? 1 : 0.55;
    }
    if (kind === "normal" && traversed) stroke = "#3f7f68";
    if (traversed) animated = srcStatus === "active" || srcStatus === "waiting";

    edges.push({
      id,
      source,
      target,
      type: opts.type ?? "smoothstep",
      label: opts.label,
      animated,
      sourceHandle: opts.sourceHandle,
      targetHandle: opts.targetHandle,
      labelStyle: { fill: "#6b7690", fontSize: 8, fontWeight: 600, fontFamily: "var(--font-mono)" },
      labelBgStyle: { fill: "#0a0c11", fillOpacity: 0.92 },
      labelBgPadding: [3, 1] as [number, number],
      labelBgBorderRadius: 3,
      style: { stroke, strokeWidth: traversed && kind === "normal" ? 2 : 1.5, strokeDasharray: dash, opacity, strokeDashoffset: 0 },
      markerEnd: { type: MarkerType.ArrowClosed, width: 11, height: 11, color: stroke },
    });
  };

  edge("e1", "start", "triage", { targetHandle: "t" });
  edge("e2", "triage", "router1", { targetHandle: "t" });
  edge("e3", "router1", "gate1", { label: "any trigger / confirm", sourceHandle: "r", targetHandle: "l" });
  edge("e4", "gate1", "archReview", { label: "APPROVE", sourceHandle: "r", targetHandle: "l" });
  edge("e5", "gate1", "orchestrator", { label: "fast-track", kind: "skip", sourceHandle: "b", targetHandle: "t" });
  edge("e6", "archReview", "gapReport", { targetHandle: "t" });
  edge("e7", "gapReport", "gate2", { targetHandle: "t" });
  edge("e8", "gate2", "archReview", { label: "REQUEST_REMEDIATION", kind: "loop", sourceHandle: "r", targetHandle: "l", type: "default" });
  edge("e9", "gate2", "commitAdr", { label: "APPROVE / EXCEPTION", sourceHandle: "b", targetHandle: "t" });
  edge("e10", "commitAdr", "orchestrator", { label: "ADR committed", sourceHandle: "b", targetHandle: "t" });
  edge("e11", "orchestrator", "repoExplorer", { targetHandle: "t" });
  edge("e12", "repoExplorer", "coder", { targetHandle: "t" });
  edge("e13", "coder", "shellGate", { label: "DDL detected", sourceHandle: "r", targetHandle: "l" });
  edge("e14", "shellGate", "verifier", { label: "ALLOW_ONCE", sourceHandle: "b", targetHandle: "t" });
  edge("e15", "coder", "verifier", { sourceHandle: "b", targetHandle: "t" });
  edge("e16", "verifier", "selfHeal", { label: "fail", kind: "loop", sourceHandle: "r", targetHandle: "l", type: "default" });
  edge("e17", "selfHeal", "verifier", { label: "patch", kind: "loop", sourceHandle: "l", targetHandle: "t", type: "default" });
  edge("e18", "verifier", "scopeGuard", { label: "green", sourceHandle: "b", targetHandle: "t" });
  edge("e19", "scopeGuard", "archReview", { label: "ESCALATION", kind: "escalation", sourceHandle: "r", targetHandle: "b", type: "smoothstep" });
  edge("e20", "scopeGuard", "gate3", { label: "in scope", sourceHandle: "b", targetHandle: "t" });
  edge("e21", "gate3", "evidence", { label: "APPROVE", sourceHandle: "b", targetHandle: "t" });
  edge("e22", "gate3", "coder", { label: "send back", kind: "loop", sourceHandle: "l", targetHandle: "l", type: "default" });
  edge("e23", "evidence", "gate4", { targetHandle: "t" });
  edge("e24", "gate4", "end", { label: "CAB approved", sourceHandle: "b", targetHandle: "t" });

  return { nodes, edges };
}

function skippedArch(snapshot: SimulationSnapshot): boolean {
  return snapshot.state.routingDecision === "FAST_TRACK" || snapshot.skippedNodes.includes("archReview");
}

function DiagramInner({ snapshot }: { snapshot: SimulationSnapshot }) {
  const { nodes, edges } = useMemo(() => buildGraph(snapshot), [snapshot]);
  const { fitView } = useReactFlow();

  return (
    <div className="relative h-full min-h-0 w-full">
      <ReactFlow
        key="hitl-workflow"
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.16 }}
        minZoom={0.2}
        maxZoom={1.5}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
        onInit={(instance) => window.setTimeout(() => { instance.fitView({ padding: 0.16, duration: 0 }); void fitView; }, 80)}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#171c26" />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
      <div className="pointer-events-none absolute top-2 left-2 flex flex-wrap items-center gap-1.5">
        <Legend swatch="#35d39a" label="completed / traversed" />
        <Legend swatch="#ffa53d" label="interrupt() awaiting human" pulse={Boolean(snapshot.pending)} />
        <Legend swatch="#8a6a24" label="fast-track skip edge" dashed />
        <Legend swatch="#ff6b6b" label="halted" />
        <Legend swatch="#3a3348" label="remediation loop" dashed />
      </div>
      <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1.5 rounded-md border border-[#1d2230] bg-[rgba(10,12,17,0.85)] px-2 py-1 backdrop-blur">
        <Repeat2 size={10} className="text-[#67718a]" />
        <span className="text-[9px] font-semibold text-[#67718a]">
          Command({"{ resume }"}) dispatches: {snapshot.interruptCount}
        </span>
        <GitFork size={10} className="ml-1 text-[#67718a]" />
        <span className="text-[9px] font-semibold text-[#67718a]">
          checkpoints: {snapshot.checkpoints.length}
        </span>
        {snapshot.state.escalationReason && (
          <span className="ml-1 flex items-center gap-1 rounded bg-[rgba(255,165,61,0.14)] px-1 py-[1px] text-[9px] font-bold text-[#ffce93]">
            <AlertTriangle size={9} /> escalated
          </span>
        )}
        {snapshot.pending && (
          <span className="ml-1 flex items-center gap-1 rounded bg-[rgba(255,165,61,0.14)] px-1 py-[1px] text-[9px] font-bold text-[#ffce93]">
            <CornerDownLeft size={9} /> {GATE_META[snapshot.pending.gate].reviewer}
          </span>
        )}
      </div>
    </div>
  );
}

function Legend({ swatch, label, dashed, pulse }: { swatch: string; label: string; dashed?: boolean; pulse?: boolean }) {
  return (
    <span className="flex items-center gap-1 rounded border border-[#1d2230] bg-[rgba(10,12,17,0.85)] px-1.5 py-[3px] text-[9px] font-semibold text-[#8b96ac] backdrop-blur">
      <span
        className={`inline-block h-0 w-4 border-t-2 ${pulse ? "sdlc-blink" : ""}`}
        style={{ borderColor: swatch, borderStyle: dashed ? "dashed" : "solid" }}
      />
      {label}
    </span>
  );
}

export function HitlWorkflowDiagram({ snapshot }: { snapshot: SimulationSnapshot }) {
  return (
    <ReactFlowProvider>
      <DiagramInner snapshot={snapshot} />
    </ReactFlowProvider>
  );
}
