"use client";

import {
  Activity,
  AlertTriangle,
  Check,
  CirclePlay,
  Command,
  Cpu,
  FastForward,
  FileText,
  Gauge,
  Layers,
  Pause,
  RotateCcw,
  ServerCog,
  Settings2,
  ShieldCheck,
  SkipForward,
  Sparkles,
  StepForward,
  Terminal,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSdlcSimulator } from "@/lib/sdlc-sim/use-simulator";
import { GATE_META, NODE_META, STACK_LAYERS, type GateId, type SimulationSnapshot, type VfsFile } from "@/lib/sdlc-sim/types";
import { ArchitectureMermaid } from "./ArchitectureMermaid";
import { ArtifactInspector } from "./ArtifactInspector";
import { CustomTicketModal } from "./CustomTicketModal";
import { ExecutionStream, RunHeader } from "./ExecutionStream";
import { HitlDrawer } from "./HitlDrawer";
import { HitlWorkflowDiagram } from "./HitlWorkflowDiagram";
import { ModelEndpointPanel } from "./ModelEndpointPanel";
import { ScenarioLauncher, scenarioAccent } from "./ScenarioLauncher";
import { StackLegend } from "./StackLegend";
import { StateInspector } from "./StateInspector";
import { TopologyFlow } from "./TopologyFlow";
import { TraceInspector } from "./TraceInspector";
import { Chip, EmptyState, LayerBadge, ProgressBar } from "./primitives";

type InspectorTab = "state" | "artifacts" | "trace";
type CenterTab = "stream" | "workflow" | "architecture";

const GATE_ORDER_UI: GateId[] = ["gate1", "gate2", "gate3", "gate4"];

export function SimulatorWorkspace() {
  const sim = useSdlcSimulator();
  const { snapshot } = sim;
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("state");
  const [centerTab, setCenterTab] = useState<CenterTab>("stream");
  const [showEndpoint, setShowEndpoint] = useState(false);
  const [showCustom, setShowCustom] = useState(false);

  const accent = scenarioAccent(snapshot.scenario.accent);
  const running = snapshot.status === "running";
  const awaiting = snapshot.status === "awaiting_human";
  const finished = snapshot.status === "complete" || snapshot.status === "halted";

  // Banners are derived, not pushed: we remember which event the reviewer dismissed instead
  // of calling setState from an effect on every snapshot change.
  const interruptKey = snapshot.pending ? `${snapshot.pending.gate}-${snapshot.interruptCount}` : null;
  const bannerEvent = interruptKey ?? (snapshot.status === "complete" ? "sealed" : null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const derivedBanner =
    bannerEvent && bannerEvent !== dismissed
      ? interruptKey
        ? `interrupt() raised — ${GATE_META[snapshot.pending!.gate].reviewer} must resume the graph.`
        : "Run sealed — every gate approved and the evidence pack is complete."
      : null;

  useEffect(() => {
    if (!derivedBanner || !bannerEvent) return;
    const timer = window.setTimeout(() => setDismissed(bannerEvent), 6000);
    return () => window.clearTimeout(timer);
  }, [derivedBanner, bannerEvent]);


  const downloadArtifact = (file: VfsFile) => {
    const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.path.split("/").pop() ?? "artifact.md";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const gateStatus = (gate: GateId): "pending" | "waiting" | "done" | "halted" | "skipped" => {
    if (snapshot.pending?.gate === gate) return "waiting";
    const record = [...snapshot.state.approvals].reverse().find((a) => a.gate === gate);
    if (record?.decision === "HALT") return "halted";
    if (record) return "done";
    if (snapshot.skippedNodes.includes(gate)) return "skipped";
    return "pending";
  };

  const activeLabel = snapshot.activeNodeId ? NODE_META[snapshot.activeNodeId].title : awaiting ? "awaiting human" : finished ? "sealed" : "idle";
  const fastTrack = snapshot.state.routingDecision === "FAST_TRACK";
  const escalated = snapshot.state.routingDecision === "ESCALATED";

  const totals = useMemo(() => {
    const spans = snapshot.spans;
    return {
      tokens: spans.reduce((sum, s) => sum + s.tokensIn + s.tokensOut, 0),
      latency: Math.max(0, ...spans.map((s) => s.startOffsetMs + s.latencyMs)),
      cost: spans.reduce((sum, s) => sum + (s.tokensIn * 0.3 + s.tokensOut * 1.2) / 1_000_000, 0),
    };
  }, [snapshot.spans]);

  return (
    <div className="sdlc-root flex h-dvh flex-col overflow-hidden">
      {/* ---------------------------------------------------------- header */}
      <header className="border-b border-[#1d2230] bg-[rgba(10,12,17,0.92)] backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
          <Link href="/dashboard" className="group flex items-center gap-2" aria-label="Back to the KIRIN workspace">
            <span className="grid size-7 place-items-center rounded-lg bg-gradient-to-b from-[#46e0aa] to-[#2fc491] text-[#04120c]">
              <Workflow size={15} strokeWidth={2.6} />
            </span>
            <span className="hidden min-w-0 sm:block">
              <span className="flex items-center gap-1.5">
                <span className="font-display text-[13px] leading-none font-bold tracking-tight text-[#e8ecf5]">SDLC Governance Simulator</span>
                <span className="rounded bg-[#12293f] px-1 py-[1px] text-[8.5px] font-bold tracking-wide text-[#8bd5ff] uppercase">langgraph 1.7</span>
              </span>
              <span className="mt-[3px] block text-[9.5px] leading-none text-[#5a6478]">
                LangChain · LangGraph · DeepAgents · LangSmith — delegated coding with HITL gates
              </span>
            </span>
          </Link>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button onClick={() => setShowEndpoint(true)} className="sdlc-btn !h-7 !px-2 !text-[11px]" title="Configure the AI endpoint">
              <ServerCog size={12} />
              <span className="hidden md:inline">{sim.endpoint.mode === "live" ? sim.endpoint.model : "simulation"}</span>
              <span className={`size-1.5 rounded-full ${sim.endpoint.mode === "live" ? "bg-[#8bd5ff]" : "bg-[#35d39a]"}`} aria-hidden="true" />
            </button>
            <div className="mx-1 h-5 w-px bg-[#1d2230]" aria-hidden="true" />
            {running || awaiting ? (
              <button onClick={sim.pause} className="sdlc-btn !h-7 !px-2 !text-[11px]" disabled={awaiting} title="Pause the run">
                <Pause size={12} /> Pause
              </button>
            ) : (
              <button onClick={sim.play} className="sdlc-btn sdlc-btn-primary !h-7 !px-2.5 !text-[11px]" disabled={finished} title="Auto-play the graph">
                <CirclePlay size={12} /> Play
              </button>
            )}
            <button onClick={sim.step} className="sdlc-btn !h-7 !px-2 !text-[11px]" disabled={running || awaiting || finished} title="Execute exactly one node and pause">
              <StepForward size={12} /> <span className="hidden sm:inline">Step</span>
            </button>
            <div className="flex overflow-hidden rounded-lg border border-[#242b3a]">
              {[1, 2].map((rate) => (
                <button
                  key={rate}
                  onClick={() => sim.setSpeed(rate as 1 | 2)}
                  className={`px-1.5 py-[5px] text-[10.5px] font-semibold transition-colors ${sim.speed === rate ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#5a6478] hover:text-[#9aa4bb]"}`}
                >
                  {rate}x
                </button>
              ))}
            </div>
            <button
              onClick={() => sim.setSelfHealing(!sim.selfHealing)}
              className={`sdlc-btn !h-7 !px-2 !text-[11px] ${sim.selfHealing ? "!border-[#3d2d63] !bg-[#241a3d] !text-[#c8a2ff]" : ""}`}
              title="Toggle the self-healing reflection loop"
              aria-pressed={sim.selfHealing}
            >
              <Sparkles size={12} /> <span className="hidden lg:inline">self-heal</span> {sim.selfHealing ? "on" : "off"}
            </button>
            <button onClick={sim.reset} className="sdlc-btn !h-7 !px-2 !text-[11px]" title="Reset the run">
              <RotateCcw size={12} />
            </button>
          </div>
        </div>

        {/* status strip */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#1d2230] px-3 py-1">
          <span className="flex items-center gap-1">
            <span className={`size-[6px] rounded-full ${running ? "bg-[#8bd5ff] sdlc-blink" : awaiting ? "bg-[#ffa53d] sdlc-blink" : snapshot.status === "halted" ? "bg-[#ff6b6b]" : snapshot.status === "complete" ? "bg-[#35d39a]" : "bg-[#3b465e]"}`} aria-hidden="true" />
            <span className="sdlc-mono text-[10px] font-semibold text-[#c3cbdb]">{snapshot.status.replace(/_/g, " ")}</span>
          </span>
          <span className="sdlc-mono hidden text-[9.5px] text-[#4a5470] sm:inline">node · {activeLabel}</span>
          <span className="h-2.5 w-px bg-[#1d2230]" aria-hidden="true" />
          {GATE_ORDER_UI.map((gate) => {
            const status = gateStatus(gate);
            return (
              <span
                key={gate}
                className="flex items-center gap-1"
                title={`${GATE_META[gate].title} — ${GATE_META[gate].reviewer}: ${status}`}
              >
                <span
                  className={`grid size-[13px] place-items-center rounded-[3px] border text-[7px] font-bold ${
                    status === "done" ? "border-[#1f5c45] bg-[#0f3a2c] text-[#7ee2b8]"
                    : status === "waiting" ? "border-[#ffa53d] bg-[#3d2a0b] text-[#ffce93] sdlc-hitl-pulse"
                    : status === "halted" ? "border-[#7a2b2b] bg-[#3a1216] text-[#ff9b9b]"
                    : status === "skipped" ? "border-[#2a3242] border-dashed bg-transparent text-[#3b465e]"
                    : "border-[#2a3242] bg-transparent text-[#3b465e]"
                  }`}
                >
                  {status === "done" ? <Check size={8} strokeWidth={4} /> : gate.replace("gate", "")}
                </span>
                <span className={`text-[9px] font-semibold ${status === "waiting" ? "text-[#ffce93]" : status === "skipped" ? "text-[#3b465e]" : "text-[#67718a]"}`}>
                  G{gate.replace("gate", "")}
                </span>
              </span>
            );
          })}
          {snapshot.scenario.features.shellGate && (
            <span className="flex items-center gap-1" title="Nested ShellGate interrupt inside the coding subgraph">
              <span className={`grid size-[13px] place-items-center rounded-[3px] border text-[7px] font-bold ${snapshot.pending?.gate === "shellGate" ? "border-[#ffa53d] bg-[#3d2a0b] text-[#ffce93] sdlc-hitl-pulse" : snapshot.completedNodes.includes("shellGate") ? "border-[#1f5c45] bg-[#0f3a2c] text-[#7ee2b8]" : "border-[#2a3242] text-[#3b465e]"}`}>
                <Terminal size={7} />
              </span>
              <span className="text-[9px] font-semibold text-[#67718a]">shell</span>
            </span>
          )}
          <span className="flex items-center gap-1">
            {fastTrack && <Chip tone="warn">fast-track</Chip>}
            {escalated && <Chip tone="danger"><AlertTriangle size={8} /> escalated</Chip>}
            {snapshot.state.revisionCount > 0 && <Chip tone="accent">rev r{snapshot.state.revisionCount + 1}</Chip>}
            {snapshot.state.verifications.length > 1 && <Chip tone="plum">{snapshot.state.verifications.length} verify attempts</Chip>}
          </span>
          <span className="ml-auto flex items-center gap-2 text-[9px] font-semibold text-[#4a5470]">
            <span className="flex items-center gap-1"><Gauge size={9} /> {totals.tokens.toLocaleString()} tok</span>
            <span className="hidden items-center gap-1 sm:flex"><Activity size={9} /> {(totals.latency / 1000).toFixed(1)}s</span>
            <span className="hidden items-center gap-1 sm:flex"><Cpu size={9} /> ${totals.cost.toFixed(4)}</span>
          </span>
        </div>
      </header>

      {derivedBanner && (
        <div className="sdlc-enter flex items-center gap-2 border-b border-[#3a2a0c] bg-[rgba(43,31,8,0.9)] px-3 py-1.5">
          <ShieldCheck size={12} className="shrink-0 text-[#ffa53d]" aria-hidden="true" />
          <p className="text-[11px] font-medium text-[#ffce93]">{derivedBanner}</p>
          <button onClick={() => setDismissed(bannerEvent)} className="ml-auto text-[10px] font-semibold text-[#a08556] hover:text-[#ffce93]">dismiss</button>
        </div>
      )}

      {/* ---------------------------------------------------------- body */}
      <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] xl:grid-cols-[minmax(0,300px)_minmax(0,1fr)_minmax(0,360px)] xl:grid-rows-1">
        {/* ---- left: topology */}
        <section className="flex min-h-0 flex-col border-b border-[#1d2230] xl:border-r xl:border-b-0" aria-label="Graph topology">
          <div className="flex items-center justify-between gap-1 border-b border-[#1d2230] px-3 py-2">
            <div>
              <p className="flex items-center gap-1 text-[10px] font-semibold tracking-[0.12em] text-[#67718a] uppercase">
                <Layers size={10} /> Graph topology
              </p>
              <p className="mt-[2px] text-[9.5px] text-[#4a5470]">stateGraph · parent + nested subgraph</p>
            </div>
            <LayerBadge layer="langgraph" compact />
          </div>
          <div className="flex h-[260px] min-h-0 flex-col xl:h-auto xl:flex-1">
            <TopologyFlow snapshot={snapshot} />
          </div>
          <div className="space-y-2 border-t border-[#1d2230] p-2">
            <div className="sdlc-inset px-2 py-1.5">
              <div className="mb-1 flex items-center justify-between text-[9px] font-semibold text-[#5a6478]">
                <span className="tracking-[0.08em] uppercase">run progress</span>
                <span className="sdlc-mono">{snapshot.step} steps · {snapshot.interruptCount} interrupts</span>
              </div>
              <ProgressBar value={snapshot.status === "complete" ? 100 : (snapshot.step / 14) * 100} tone={snapshot.status === "halted" ? "#ff6b6b" : "#35d39a"} />
            </div>
            <ScenarioLauncher active={snapshot.scenario} onSelect={sim.selectScenario} onCustom={() => setShowCustom(true)} compact />
            <div className="rounded-lg border px-2 py-1.5" style={{ borderColor: accent.border, background: accent.bg }}>
              <p className="flex items-center justify-between gap-1 text-[10px] font-semibold" style={{ color: accent.text }}>
                {snapshot.scenario.label}
                <span className="sdlc-mono text-[9px] opacity-80">{snapshot.scenario.classification.riskTier}</span>
              </p>
              <p className="mt-0.5 text-[9.5px] leading-snug text-[#67718a]">{snapshot.scenario.expectedPath}</p>
            </div>
          </div>
        </section>

        {/* ---- centre: stream / workflow / architecture + HITL */}
        <section className="flex min-h-0 flex-col" aria-label="Execution stream">
          <div className="flex items-center gap-1 border-b border-[#1d2230] px-2 py-1.5">
            {([
              { id: "stream", label: "Execution stream", icon: Terminal },
              { id: "workflow", label: "HITL workflow", icon: Workflow },
              { id: "architecture", label: "Architecture", icon: Layers },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setCenterTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  centerTab === tab.id ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#5a6478] hover:text-[#9aa4bb]"
                }`}
              >
                <tab.icon size={11} /> {tab.label}
                {tab.id === "stream" && snapshot.stream.length > 0 && (
                  <span className="sdlc-mono rounded bg-[#12161f] px-1 text-[9px] text-[#67718a]">{snapshot.stream.length}</span>
                )}
              </button>
            ))}
            <div className="ml-auto hidden items-center gap-1 sm:flex">
              {(["langchain", "langgraph", "deepagents", "langsmith"] as const).map((layer) => (
                <span key={layer} className="flex items-center gap-1 text-[9px] font-semibold text-[#4a5470]">
                  <span className="size-[5px] rounded-full" style={{ background: layer === "langchain" ? "#35d39a" : layer === "langgraph" ? "#5cb2ff" : layer === "deepagents" ? "#b58cff" : "#ffa53d" }} />
                  {STACK_LAYERS[layer].short}
                </span>
              ))}
            </div>
          </div>

          {centerTab === "stream" && (
            <>
              <RunHeader snapshot={snapshot} scenario={snapshot.scenario} />
              <ExecutionStream snapshot={snapshot} />
            </>
          )}
          {centerTab === "workflow" && (
            <div className="min-h-0 flex-1 p-1.5">
              <HitlWorkflowDiagram snapshot={snapshot} />
            </div>
          )}
          {centerTab === "architecture" && (
            <div className="min-h-0 flex-1 p-1.5">
              <ArchitectureMermaid snapshot={snapshot} />
            </div>
          )}

          <HitlDrawer
            key={snapshot.pending ? `${snapshot.pending.gate}-${snapshot.interruptCount}` : "no-interrupt"}
            snapshot={snapshot}
            onResume={sim.resume}
            selfHealing={sim.selfHealing}
          />
        </section>

        {/* ---- right: inspector */}
        <section className="flex min-h-0 flex-col border-t border-[#1d2230] xl:border-t-0 xl:border-l" aria-label="Inspector">
          <div className="flex items-center gap-0.5 border-b border-[#1d2230] px-2 py-1.5">
            {([
              { id: "state", label: "State", icon: Settings2 },
              { id: "artifacts", label: "Artifacts", icon: FileText },
              { id: "trace", label: "Trace", icon: Activity },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setInspectorTab(tab.id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  inspectorTab === tab.id ? "bg-[#1c2130] text-[#e8ecf5]" : "text-[#5a6478] hover:text-[#9aa4bb]"
                }`}
              >
                <tab.icon size={11} /> {tab.label}
                {tab.id === "artifacts" && snapshot.vfsFiles.length > 0 && (
                  <span className="sdlc-mono rounded bg-[#12161f] px-1 text-[9px] text-[#67718a]">{snapshot.vfsFiles.length}</span>
                )}
                {tab.id === "trace" && (
                  <span className="sdlc-mono rounded bg-[#12161f] px-1 text-[9px] text-[#67718a]">{snapshot.spans.length}</span>
                )}
              </button>
            ))}
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            {inspectorTab === "state" && <StateInspector snapshot={snapshot} onTravel={sim.travel} />}
            {inspectorTab === "artifacts" && <ArtifactInspector snapshot={snapshot} onDownload={downloadArtifact} />}
            {inspectorTab === "trace" && <TraceInspector snapshot={snapshot} />}
          </div>
          {snapshot.status === "halted" && (
            <div className="border-t border-[#7a2b2b] bg-[#2a1114] px-2.5 py-1.5">
              <p className="flex items-center gap-1 text-[10px] font-semibold text-[#ff9b9b]">
                <AlertTriangle size={10} /> Run halted by a reviewer. Reset to start a new thread.
              </p>
            </div>
          )}
          {finished && snapshot.status === "complete" && (
            <div className="border-t border-[#1f5c45] bg-[#0f2019] px-2.5 py-1.5">
              <p className="flex items-center gap-1 text-[10px] font-semibold text-[#7ee2b8]">
                <Check size={10} /> {snapshot.state.changeRecord?.number ?? "CHG"} scheduled · {snapshot.state.approvals.length} human approvals recorded
              </p>
            </div>
          )}
        </section>
      </div>

      {/* ---------------------------------------------------------- footer */}
      <footer className="hidden border-t border-[#1d2230] bg-[rgba(10,12,17,0.92)] px-2.5 py-1.5 lg:block">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <StackLegend snapshot={snapshot} />
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1 text-[9px] text-[#4a5470]">
            <span className="flex items-center gap-1"><Command size={9} /> Command({"{ resume }"}) × {snapshot.interruptCount}</span>
            <span className="flex items-center gap-1"><SkipForward size={9} /> {snapshot.skippedNodes.length} skipped</span>
            <span className="flex items-center gap-1"><FastForward size={9} /> speed {sim.speed}x</span>
          </div>
        </div>
      </footer>

      {/* ---------------------------------------------------------- overlays */}
      {showEndpoint && <ModelEndpointPanel config={sim.endpoint} onSave={sim.applyEndpoint} onClose={() => setShowEndpoint(false)} />}
      {showCustom && (
        <CustomTicketModal
          onClose={() => setShowCustom(false)}
          onCreate={(scenario) => { sim.selectScenario(scenario); setShowCustom(false); }}
        />
      )}

      {/* First-run scenario chooser */}
      {snapshot.stream.length <= 1 && snapshot.status === "idle" && snapshot.checkpoints.length <= 1 && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center p-4 max-xl:hidden">
          <div className="pointer-events-auto w-full max-w-3xl">
            <div className="sdlc-panel p-3">
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[#e8ecf5]"><Sparkles size={12} className="text-[#35d39a]" /> Choose a governed scenario</p>
                  <p className="mt-0.5 text-[10.5px] text-[#67718a]">Each preset exercises a different edge in the same StateGraph. Nothing runs until you press Play.</p>
                </div>
                <button onClick={sim.play} className="sdlc-btn sdlc-btn-primary !h-7 !px-2.5 !text-[11px]"><CirclePlay size={12} /> Start scenario A</button>
              </div>
              <ScenarioLauncher active={snapshot.scenario} onSelect={sim.selectScenario} onCustom={() => setShowCustom(true)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
