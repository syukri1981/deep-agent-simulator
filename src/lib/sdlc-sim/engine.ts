import {
  GATE_META,
  NODE_META,
  type AdrDraft,
  type ApprovalRecord,
  type ChangeRecord,
  type CheckpointSnapshot,
  type DiffArtifact,
  type GateDecision,
  type GateId,
  type GatePayload,
  type GapFinding,
  type ModelEndpointConfig,
  type ParentNodeId,
  type PendingInterrupt,
  type ScenarioDefinition,
  type SimulationSnapshot,
  type SimulationStatus,
  type SdlcGraphState,
  type StreamEntry,
  type StreamKind,
  type StackLayer,
  type SubNodeId,
  type NodeRunState,
  type TraceSpanRecord,
  type VfsFile,
  type VerificationEvidence,
} from "./types";
import { renderAdr, renderDiff, renderEvidencePack, renderGapReport, resolveContent, shaFor, countDiffLines, buildInitialState, type ScenarioContent } from "./content";
import { requiresFullGovernance } from "./scenarios";
import { requestLiveReasoning } from "./live-reasoning";

/**
 * A client-side LangGraph-compatible runtime.
 *
 * It mirrors the semantics of `@langchain/langgraph` closely enough to be honest about the
 * architecture: typed channels with reducers, nodes that suspend via `interrupt()`, resume
 * values delivered through `Command({ resume })`, and a `MemorySaver` checkpoint per
 * super-step. The only deliberate difference is that execution is time-sliced into
 * observable "beats" so a human can watch the graph think.
 *
 * IMPORTANT: a node interrupted by `interrupt()` re-executes from the beginning on resume,
 * exactly as LangGraph does. Beats emitted before the interrupt are therefore re-emitted.
 */

type UnitId = ParentNodeId | SubNodeId;

type Unsubscribe = () => void;

const BEAT_MS = 260;

export interface RunOptions {
  scenario: ScenarioDefinition;
  config: ModelEndpointConfig;
  speed: 1 | 2;
  selfHealing: boolean;
  /** Deterministic headless mode: zero artificial delays. */
  manual?: boolean;
}

const VFS_LANG: Record<VfsFile["kind"], string> = {
  adr: "markdown",
  "gap-report": "markdown",
  diff: "diff",
  "change-request": "markdown",
  evidence: "markdown",
  sdd: "markdown",
  test: "typescript",
  sast: "text",
  schema: "sql",
};

export class SdlcSimulator {
  private scenario: ScenarioDefinition;
  private content: ScenarioContent;
  private config: ModelEndpointConfig;
  private selfHealing: boolean;
  private speed: 1 | 2;

  private state!: SdlcGraphState;
  private status: SimulationStatus = "idle";
  private nodeStates: Record<string, NodeRunState> = {};
  private skipped = new Set<UnitId>();
  private completed = new Set<UnitId>();
  private activeNode: UnitId | null = null;
  private pending: PendingInterrupt | null = null;
  private checkpoints: CheckpointSnapshot[] = [];
  private stream: StreamEntry[] = [];
  private spans: TraceSpanRecord[] = [];
  private vfsFiles: VfsFile[] = [];
  private queue: UnitId[] = [];

  private seq = 0;
  private step = 0;
  private clock = 0;
  private interruptCount = 0;
  private resumedAt: number | null = null;

  private playing = false;
  private pauseRequested = false;
  private busy = false;
  private runToken = 0;
  private listeners = new Set<() => void>();
  private snapshot!: SimulationSnapshot;
  /** Manual mode (tests / operator CLI) skips every artificial beat delay. */
  private manual = false;
  private liveWarningShown = false;

  // Runtime routing bookkeeping that is not part of the visualised graph state.
  private escalatedOnce = false;
  private subgraphPass = 0;
  private gate2Rounds = 0;
  private gate3Rounds = 0;
  private shellDecision: GateDecision | null = null;
  private verificationsSinceGuard = 0;
  private spanCursor = 0;
  private lastUnit: UnitId | null = null;

  constructor(options: RunOptions) {
    this.scenario = options.scenario;
    this.config = options.config;
    this.speed = options.speed;
    this.selfHealing = options.selfHealing;
    this.manual = options.manual ?? false;
    this.content = resolveContent(options.scenario);
    this.bootstrap();
    this.notify();
  }

  // ---------------------------------------------------------------- public API

  subscribe = (listener: () => void): Unsubscribe => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SimulationSnapshot => this.snapshot;

  getConfig = (): ModelEndpointConfig => this.config;

  getScenario = (): ScenarioDefinition => this.scenario;

  getVfsFiles = (): VfsFile[] => this.vfsFiles;

  setSpeed(speed: 1 | 2) {
    this.speed = speed;
    this.publish();
  }

  setSelfHealing(enabled: boolean) {
    if (this.selfHealing === enabled) return;
    this.selfHealing = enabled;
    this.pushStream({
      kind: "system",
      layer: "deepagents",
      nodeId: "run",
      actor: "runtime",
      title: enabled ? "Self-healing reflection loop enabled" : "Self-healing reflection loop disabled",
      body: enabled
        ? "Verifier failures will be fed back to Implementation Coder with the stack trace and re-verified."
        : "The verifier will report failures without a reflection retry; Gate 3 will then see a red build.",
      tone: "neutral",
    });
  }

  async play() {
    if (this.pending) return;
    if (this.status === "complete" || this.status === "halted") return;
    if (this.busy) {
      this.playing = true;
      return;
    }
    this.playing = true;
    this.pauseRequested = false;
    this.status = "running";
    this.publish();
    await this.drive("run");
  }

  pause() {
    this.playing = false;
    this.pauseRequested = true;
    if (this.pending) this.status = "awaiting_human";
    else if (this.status === "running") this.status = "idle";
    this.publish();
  }

  async stepOnce() {
    if (this.busy || this.pending) return;
    if (this.status === "complete" || this.status === "halted") return;
    this.playing = false;
    this.pauseRequested = false;
    this.status = "running";
    this.publish();
    await this.drive("single");
  }

  /** Dispatches `Command({ resume })` for the pending interrupt. */
  async resume(decision: GateDecision, notes: string) {
    const pending = this.pending;
    if (!pending) return;
    const gate = pending.gate;
    const gateMeta = GATE_META[gate];
    const reviewer = this.scenario.governance.approvers[gate] ?? gateMeta.reviewer;

    this.nodeStates[gate] = "complete";
    this.completed.add(gate);
    this.pending = null;
    this.resumedAt = this.clock;
    this.status = "running";
    this.pauseRequested = false;

    this.recordApproval({ gate, reviewer, decision, notes, at: this.clock, label: new Date(2026, 11, 11, 9, 30 + this.interruptCount * 7).toISOString() });

    this.pushStream({
      kind: "gate",
      layer: "langgraph",
      nodeId: gate,
      actor: "Command({ resume })",
      title: `${gateMeta.title} — ${decision}`,
      body: notes || "No rationale supplied.",
      tone: decision === "HALT" ? "danger" : decision === "REQUEST_REMEDIATION" ? "warn" : "success",
      meta: { gate, decision, reviewer },
    });

    const gateSpan = [...this.spans].reverse().find((s) => s.gate === gate && s.status === "awaiting_human");
    if (gateSpan) {
      gateSpan.status = decision === "HALT" ? "error" : "success";
      gateSpan.outputs = { decision, notes, reviewer };
      gateSpan.latencyMs = Math.max(gateSpan.latencyMs, 12_000);
    }

    // ShellGate's deny is a scoped refusal, not a run-level halt: the coder falls back and
    // the verifier still runs. Gate 1–4 refusals do stop the graph.
    if (decision === "HALT" && gate !== "shellGate") {
      this.halt(gate);
      this.publish();
      return;
    }

    this.applyGateDecision(gate, decision, notes);
    // A resume always continues until the graph next settles: either it raises the next
    // interrupt() or it reaches END. This matches how `graph.invoke(new Command(...))` runs.
    await this.drive("run");
    this.publish();
  }

  /** Restores a checkpoint and re-arms execution from its `next` node (time travel). */
  travelTo(checkpointId: string) {
    const target = this.checkpoints.find((c) => c.checkpointId === checkpointId);
    if (!target) return;
    this.playing = false;
    this.pending = null;
    this.runToken += 1;
    this.busy = false;
    this.state = cloneState(target.state);
    this.nodeStates = { ...target.nodeStates };
    this.skipped = new Set(target.skippedNodes as UnitId[]);
    this.completed = new Set(target.completedNodes as UnitId[]);
    this.activeNode = target.nodeId as UnitId | null;
    this.lastUnit = (target.nodeId as UnitId) ?? null;
    this.step = target.step;
    this.queue = [...(target.next.filter((n) => n !== "__end__") as UnitId[])];
    this.status = this.queue.length ? "idle" : "complete";
    this.pushStream({
      kind: "system",
      layer: "langgraph",
      nodeId: "run",
      actor: "MemorySaver",
      title: `Time travel → step ${target.step}`,
      body: `Restored checkpoint ${target.checkpointId.slice(0, 8)} (${target.label}). Channels rehydrated; execution re-arms at ${target.next.join(", ") || "END"}.`,
      tone: "accent",
    });
    this.publish();
  }

  reset(options?: Partial<{ scenario: ScenarioDefinition; config: ModelEndpointConfig; selfHealing: boolean }>) {
    this.runToken += 1;
    this.playing = false;
    this.pauseRequested = true;
    this.busy = false;
    if (options?.scenario) {
      this.scenario = options.scenario;
      this.content = resolveContent(options.scenario);
    }
    if (options?.config) this.config = options.config;
    if (typeof options?.selfHealing === "boolean") this.selfHealing = options.selfHealing;
    this.bootstrap();
    this.publish();
  }

  updateConfig(config: ModelEndpointConfig) {
    this.config = config;
    this.publish();
  }

  // ---------------------------------------------------------------- bootstrap

  private bootstrap() {
    const runId = `run_${shaFor(`${this.scenario.id}-${Date.now()}-${Math.random()}`).slice(0, 12)}`;
    const threadId = `thread_${shaFor(`${this.scenario.id}-thread`).slice(0, 10)}`;
    this.state = buildInitialState(this.scenario, runId, threadId);
    this.state.selfHealing = this.selfHealing;
    this.state.traceUrl = `https://smith.langchain.com/o/kirin/projects/p/sdlc-governance/r/${runId}`;
    this.state.createdAt = 0;
    this.status = "idle";
    this.nodeStates = {};
    this.skipped = new Set();
    this.completed = new Set();
    this.activeNode = null;
    this.pending = null;
    this.checkpoints = [];
    this.stream = [];
    this.spans = [];
    this.vfsFiles = [];
    this.queue = ["triage"];
    this.seq = 0;
    this.step = 0;
    this.clock = 0;
    this.interruptCount = 0;
    this.resumedAt = null;
    this.escalatedOnce = false;
    this.subgraphPass = 0;
    this.gate2Rounds = 0;
    this.gate3Rounds = 0;
    this.shellDecision = null;
    this.verificationsSinceGuard = 0;
    this.spanCursor = 0;
    this.lastUnit = null;
    this.liveWarningShown = false;

    this.seedRootSpan();
    this.pushStream({
      kind: "system",
      layer: "langgraph",
      nodeId: "run",
      actor: "StateGraph.compile",
      title: `Compiled parent graph · thread ${threadId}`,
      body: `MemorySaver attached. Node 1 triage queued. Mode: ${this.config.mode === "live" ? `live reasoning (${this.config.model})` : "deterministic simulation"}.`,
      tone: "accent",
    });
    this.checkpoints.push(this.buildCheckpoint("__start__", -1, ["triage"], []));
  }

  // ---------------------------------------------------------------- execution

  private async drive(mode: "run" | "single") {
    const single = mode === "single";
    this.busy = true;
    const token = this.runToken;
    try {
      while (this.queue.length && !this.pending) {
        if (token !== this.runToken) return;
        if (!single && this.pauseRequested) break;
        const unit = this.queue.shift() as UnitId;
        const interruptedInside = await this.runUnit(unit);
        if (token !== this.runToken) return;
        // A node suspended by interrupt() is checkpointed by raiseInterrupt with the
        // pending gate in `next`; it is re-executed (not stepped over) on resume.
        if (!interruptedInside) {
          this.step += 1;
          this.lastUnit = unit;
          this.checkpoints.push(this.buildCheckpoint(unit, this.step, this.queue.length ? [...this.queue] : [], this.unitWrites(unit)));
        }
        this.publish();
        if (single) break;
      }
      if (this.pending) {
        this.status = "awaiting_human";
      } else if (!this.queue.length) {
        if (this.status !== "halted") this.status = "complete";
        this.playing = false;
      } else if (!single && this.pauseRequested) {
        this.status = "idle";
      }
    } catch (error) {
      this.status = "halted";
      this.pushStream({
        kind: "system",
        layer: "langgraph",
        nodeId: "run",
        actor: "GraphError",
        title: "Run failed",
        body: error instanceof Error ? error.message : String(error),
        tone: "danger",
      });
    } finally {
      this.busy = false;
      this.publish();
    }
  }

  private nextNodesFromQueue(): string[] {
    return this.queue.length ? [...this.queue] : [];
  }

  private unitWrites(unit: UnitId): string[] {
    const map: Partial<Record<UnitId, string[]>> = {
      triage: ["classifiedChangeType", "riskTier", "riskTriggers", "routingDecision"],
      gate1: ["approvals"],
      archReview: ["gapFindings", "adr"],
      gate2: ["approvals", "revisionCount"],
      commitAdr: ["adr", "vfs"],
      orchestrator: ["todos"],
      repoExplorer: ["todos"],
      implementationCoder: ["diff", "todos"],
      verifier: ["verifications"],
      selfHeal: ["todos"],
      shellGate: ["sandboxCommands", "approvals"],
      scopeGuard: ["routingDecision", "escalationReason"],
      subgraphExit: ["todos"],
      gate3: ["approvals"],
      evidencePack: ["changeRecord"],
      gate4: ["approvals"],
      completed: [],
    };
    return map[unit] ?? [];
  }

  private async runUnit(unit: UnitId): Promise<boolean> {
    this.activeNode = unit;
    const meta = NODE_META[unit];
    const span = this.openSpan({
      name: `${unit} · ${meta.title}`,
      runType: meta.graph === "subgraph" ? "tool" : "chain",
      layer: meta.layer,
      nodeId: unit,
    });

    if (unit !== "orchestrator" && meta.graph === "subgraph") {
      this.markNode("codingSubgraph", "active");
    }
    if (meta.graph === "parent") this.markNode(unit, "active");

    try {
      switch (unit) {
        case "triage": await this.runTriage(span.id); break;
        case "gate1": await this.runGate1(span.id); break;
        case "archReview": await this.runArchReview(span.id); break;
        case "gate2": await this.runGate2(span.id); break;
        case "commitAdr": await this.runCommitAdr(span.id); break;
        case "orchestrator": await this.runOrchestrator(span.id); break;
        case "repoExplorer": await this.runRepoExplorer(span.id); break;
        case "implementationCoder": await this.runCoder(span.id); break;
        case "verifier": await this.runVerifier(span.id); break;
        case "selfHeal": await this.runSelfHeal(span.id); break;
        case "shellGate": await this.runShellGate(span.id); break;
        case "scopeGuard": await this.runScopeGuard(span.id); break;
        case "subgraphExit": await this.runSubgraphExit(span.id); break;
        case "gate3": await this.runGate3(span.id); break;
        case "evidencePack": await this.runEvidencePack(span.id); break;
        case "gate4": await this.runGate4(span.id); break;
        case "completed": await this.runCompleted(span.id); break;
        default: break;
      }
    } finally {
      if (this.nodeStates[unit] === "active") this.markNode(unit, "complete");
      this.completed.add(unit);
      this.closeSpan(span.id, "success");
    }

    this.activeNode = this.pending ? this.pending.nodeId : this.activeNode;
    if (this.pending) return true;
    this.planNext(unit, this.lastUnit);
    if (!this.queue.length && unit !== "completed" && this.status !== "halted") this.queue.push("completed");
    this.publish();
    return false;
  }

  /**
   * The routing table — the conditional edges of the parent graph.
   *
   * Gates route from the resume value instead: their edge is chosen by the human, so
   * `planNext` deliberately leaves `queue` untouched for them.
   */
  private planNext(unit: UnitId, previous: UnitId | null = null) {
    const push = (...units: UnitId[]) => this.queue.push(...units);
    if (unit === "gate2" || unit === "gate3" || unit === "gate4") return;

    switch (unit) {
      case "triage":
        push("gate1");
        break;
      case "gate1": {
        if (this.queue.length) break; // the resume handler already chose the edge
        const full = requiresFullGovernance(this.state.riskTriggers) || this.state.routingDecision === "FULL_GOVERNANCE";
        if (full) {
          this.state.routingDecision = this.state.routingDecision === "ESCALATED" ? "ESCALATED" : "FULL_GOVERNANCE";
          push("archReview");
        } else {
          this.state.routingDecision = "FAST_TRACK";
          for (const skipped of ["archReview", "gate2", "commitAdr"] as UnitId[]) {
            this.markNode(skipped, "skipped");
            this.skipped.add(skipped);
          }
          push("orchestrator");
        }
        break;
      }
      case "archReview":
        push("gate2");
        break;
      case "commitAdr":
        this.subgraphPass += 1;
        push("orchestrator");
        break;
      case "orchestrator":
        push("repoExplorer");
        break;
      case "repoExplorer":
        push("implementationCoder");
        break;
      case "implementationCoder":
        if (this.scenario.features.shellGate && this.shellDecision === null) push("shellGate");
        else push("verifier");
        break;
      case "shellGate":
        push("verifier");
        break;
      case "verifier": {
        const last = this.state.verifications[this.state.verifications.length - 1];
        // Verification evidence is cumulative across subgraph passes, so count only the
        // reflections that happened since the last ScopeGuard hand-off.
        const sinceGuard = this.verificationsSinceGuard;
        if (last && last.status === "fail" && this.selfHealing && sinceGuard < 2) push("selfHeal", "verifier");
        else push("scopeGuard");
        break;
      }
      case "selfHeal":
        break;
      case "scopeGuard": {
        // Re-running Node 2 after ScopeGuard escalated must not loop back into the
        // subgraph from here; the escalation edge is emitted exactly once.
        const escalate = this.scenario.features.scopeEscalation && !this.escalatedOnce;
        if (escalate) {
          this.escalatedOnce = true;
          this.verificationsSinceGuard = 0;
          this.state.escalationReason =
            "ScopeGuard detected an undeclared change to src/lib/auth/authMiddleware.ts and a new outbound SIEM integration in the generated diff.";
          this.state.routingDecision = "ESCALATED";
          this.markNode("codingSubgraph", "complete");
          this.pushStream({
            kind: "trace",
            layer: "langchain",
            nodeId: "scopeGuard",
            actor: "ScopeGuard",
            title: "Out-of-scope change → escalate to Node 2",
            body: "Returning an early `continue` from the subgraph and setting `routingDecision = ESCALATED`. The parent graph will re-enter Architecture & Threat Review before any merge authority is asked for.",
            tone: "danger",
          });
          push("archReview");
        } else {
          this.verificationsSinceGuard = 0;
          push("subgraphExit");
        }
        break;
      }
      case "subgraphExit":
        this.markNode("codingSubgraph", "complete");
        push("gate3");
        break;
      case "evidencePack":
        push("gate4");
        break;
      default:
        break;
    }
  }

  private applyGateDecision(gate: GateId, decision: GateDecision, notes: string) {
    switch (gate) {
      case "gate1": {
        if (decision === "ESCALATE_TO_FULL") {
          this.state.routingDecision = "ESCALATED";
          this.state.escalationReason = `App Owner overrode the classifier at Gate 1: ${notes || "requested full governance"}`;
          this.pushStream({
            kind: "system",
            layer: "langgraph",
            nodeId: "gate1",
            actor: "conditional_edge",
            title: "Override → full governance path",
            body: "Routing to Architecture & Threat Review. Node 2 and Gate 2 are now part of this change.",
            tone: "warn",
          });
          this.queue = ["archReview"];
        } else {
          const full = requiresFullGovernance(this.state.riskTriggers) || this.state.routingDecision === "FULL_GOVERNANCE";
          if (full) {
            this.state.routingDecision = "FULL_GOVERNANCE";
            this.queue = ["archReview"];
          } else {
            this.state.routingDecision = "FAST_TRACK";
            for (const skipped of ["archReview", "gate2", "commitAdr"] as UnitId[]) {
              this.markNode(skipped, "skipped");
              this.skipped.add(skipped);
            }
            this.queue = ["orchestrator"];
          }
        }
        break;
      }
      case "gate2": {
        if (decision === "REQUEST_REMEDIATION") {
          this.state.revisionCount += 1;
          this.gate2Rounds += 1;
          this.state.gapFindings = this.state.gapFindings.map((f) => ({ ...f, status: f.status === "accepted" ? "accepted" : "remediated" }));
          this.queue = ["archReview"];
        } else {
          if (decision === "GRANT_EXCEPTION") {
            this.state.adr = this.state.adr
              ? { ...this.state.adr, status: "Accepted with exception", markdown: renderAdr({ scenario: this.scenario, content: this.content, revision: this.state.revisionCount || 1, decision, approvers: this.approverLabels(), exceptionRationale: notes }) }
              : null;
            this.pushStream({
              kind: "gate",
              layer: "langsmith",
              nodeId: "gate2",
              actor: "governance",
              title: "Risk exception recorded in state",
              body: notes || "InfoSec granted an exception without a rationale — this is flagged in the audit trail.",
              tone: "warn",
              meta: { riskAccepted: true },
            });
          }
          this.state.gapFindings = this.state.gapFindings.map((f) => (f.severity === "BLOCKER" || f.severity === "HIGH" ? { ...f, status: "remediated" } : f));
          this.queue = ["commitAdr"];
        }
        break;
      }
      case "gate3": {
        if (decision === "REQUEST_REMEDIATION") {
          this.gate3Rounds += 1;
          this.pushStream({
            kind: "gate",
            layer: "langgraph",
            nodeId: "gate3",
            actor: "conditional_edge",
            title: "Merge blocked → back to the coding subgraph",
            body: "The diff returns to Implementation Coder with reviewer notes attached; the verifier will re-run before Gate 3 is asked again.",
            tone: "warn",
          });
          this.queue = ["orchestrator"];
        } else {
          this.queue = ["evidencePack"];
        }
        break;
      }
      case "gate4":
        this.queue = ["completed"];
        break;
      case "shellGate":
        this.shellDecision = decision;
        if (decision === "ALLOW_ONCE") {
          this.state.sandboxCommands.push("npx prisma migrate dev --name add_invoice_line_discount");
          this.pushStream({
            kind: "tool",
            layer: "deepagents",
            nodeId: "shellGate",
            actor: "LangSmith Sandbox",
            title: "Command approved once — executing",
            body: "`npx prisma migrate dev --name add_invoice_line_discount`\n\n> Sandbox policy: ALLOW_ONCE is scoped to this exact argv + working directory + thread. Any different command raises a fresh interrupt().",
            tone: "success",
            meta: { sandbox: "sbx_d31e77", policy: "allow_once" },
          });
        } else {
          this.pushStream({
            kind: "tool",
            layer: "deepagents",
            nodeId: "shellGate",
            actor: "LangSmith Sandbox",
            title: "Command denied — sandbox stays read-only",
            body: "Implementation Coder will fall back to an expand/contract migration plan that can be applied by the platform team, and the verifier will run against a mocked schema.",
            tone: "warn",
          });
          this.state.sandboxCommands.push("(denied) npx prisma migrate dev");
        }
        this.queue = ["verifier"];
        break;
      default:
        break;
    }
  }

  private halt(gate: GateId) {
    this.playing = false;
    this.status = "halted";
    this.markNode(gate, "failed");
    this.completed.delete(gate);
    this.markNode("halted", "active");
    this.pushStream({
      kind: "system",
      layer: "langgraph",
      nodeId: "halted",
      actor: "interrupt()",
      title: "Run halted by a human reviewer",
      body: `The ${GATE_META[gate].title} reviewer halted the change. The checkpoint and audit trace are preserved; no artifacts were released.`,
      tone: "danger",
    });
    this.closeSpan(this.spanCursor > 0 ? this.spans[0].id : "", "error");
  }

  // ---------------------------------------------------------------- nodes

  private async runTriage(spanId: string) {
    await this.beat({
      kind: "reasoning",
      layer: "langchain",
      nodeId: "triage",
      actor: "ScopingAgent (gemini-flash)",
      title: "Reading the ticket and planning the classification",
      body: await this.narrate(
        "triage",
        `I need to classify "${this.scenario.input.ticketId}" against four governance triggers. Signals in the ticket: ${this.triggerSignals().join(", ") || "none"}. My plan: (1) extract the change intent, (2) evaluate the four boolean triggers, (3) derive a risk tier, (4) emit the routing decision as structured output validated by Zod.`,
      ),
    });

    await this.beat({
      kind: "tool",
      layer: "langchain",
      nodeId: "triage",
      actor: "zod_classifier",
      title: "Structured output call · ChangeClassification",
      body: "Promise<ChangeClassification> invoke({ ticket })  ·  schema: classifiedChangeType enum · riskTier enum · riskTriggers {4 × boolean} · rationale string",
      code: {
        language: "typescript",
        filename: "src/lib/sdlc-sim/classifier.ts",
        content: [
          "const ChangeClassification = z.object({",
          "  classifiedChangeType: z.enum([\"NEW_APP\", \"ENHANCEMENT\", \"BUG_FIX\", \"EMERGENCY_HOTFIX\"]),",
          "  riskTier: z.enum([\"LOW\", \"MEDIUM\", \"HIGH\", \"CRITICAL\"]),",
          "  riskTriggers: z.object({",
          "    touchesPiiOrRegulatedData: z.boolean(),",
          "    modifiesAuthOrAccessControl: z.boolean(),",
          "    introducesExternalIntegration: z.boolean(),",
          "    altersCoreInfrastructureOrSchema: z.boolean(),",
          "  }),",
          "  rationale: z.string().max(600),",
          "});",
          "",
          "const chain = prompt.pipe(model.withStructuredOutput(ChangeClassification)).pipe(routingEdge);",
        ].join("\n"),
      },
      tone: "neutral",
      meta: { schema: "ChangeClassification", attempt: 1 },
    });

    const c = this.scenario.classification;
    const triggersOn = Object.entries(c.riskTriggers).filter(([, on]) => on).map(([k]) => k);
    this.state.classifiedChangeType = c.classifiedChangeType;
    this.state.riskTier = c.riskTier;
    this.state.riskTriggers = { ...c.riskTriggers };
    this.state.routingDecision = triggersOn.length ? "FULL_GOVERNANCE" : "FAST_TRACK";

    await this.beat({
      kind: "system",
      layer: "langchain",
      nodeId: "triage",
      actor: "ChangeClassification",
      title: `${c.classifiedChangeType} · ${c.riskTier} · ${triggersOn.length}/4 triggers`,
      body: `riskTriggers → ${Object.entries(c.riskTriggers).map(([k, v]) => `${k}=${v}`).join(" · ")}\n\n` +
        (triggersOn.length
          ? "Any active trigger forces the full governance path: Node 2 architecture review and Gate 2 InfoSec sign-off are mandatory before code is written."
          : "Zero triggers. The classifier proposes FAST_TRACK: skip Node 2 and Gate 2, but Gate 3 and Gate 4 still apply — fast-track shortens the path, it never removes human authority."),
      tone: triggersOn.length ? "warn" : "success",
      meta: { classifiedChangeType: c.classifiedChangeType, riskTier: c.riskTier },
    });

    await this.addTokens(spanId, this.scenario.input.body.length * 3 + 620, 420, "gemini-2.5-flash");
  }

  private async runGate1(spanId: string) {
    const full = requiresFullGovernance(this.state.riskTriggers);
    const payload: GatePayload = {
      gate: "gate1",
      interruptValue: {
        gate: "gate1",
        question: "Confirm the classified change path before architecture spend.",
        ticket: {
          id: this.scenario.input.ticketId,
          title: this.scenario.input.title,
          repo: this.scenario.input.targetRepo,
          requester: this.scenario.input.requester,
        },
        classification: {
          classifiedChangeType: this.state.classifiedChangeType,
          riskTier: this.state.riskTier,
          riskTriggers: this.state.riskTriggers,
        },
        proposedPath: full ? "FULL_GOVERNANCE" : "FAST_TRACK",
        nextIfConfirmed: full ? "archReview (Node 2)" : "codingSubgraph (Node 2 + Gate 2 skipped)",
        gatesRequired: full ? ["gate1", "gate2", "gate3", "gate4"] : ["gate1", "gate3", "gate4"],
      },
      options: [
        {
          decision: "APPROVE",
          label: full ? "Confirm full governance path" : "Confirm fast-track",
          description: full
            ? "Proceed to Architecture & Threat Review, then Gate 2 InfoSec sign-off."
            : "Skip Node 2 and Gate 2. Gate 3 and Gate 4 still gate the merge and the release.",
          tone: "mint",
          requiresNotes: false,
        },
        {
          decision: "ESCALATE_TO_FULL",
          label: "Override → require full governance",
          description: "Force Node 2 + Gate 2 even if the classifier found no triggers. Cheap insurance.",
          tone: "sun",
          requiresNotes: true,
        },
        {
          decision: "HALT",
          label: "Halt this change",
          description: "Stop the run. The ticket returns to the backlog with the triage record attached.",
          tone: "clay",
          requiresNotes: true,
        },
      ],
    };
    await this.raiseInterrupt(payload, "gate1", spanId);
  }

  private async runArchReview(spanId: string) {
    const revision = this.state.revisionCount;
    const round = this.gate2Rounds + 1;

    await this.beat({
      kind: "reasoning",
      layer: "deepagents",
      nodeId: "archReview",
      actor: "ArchitectureReviewer (deepagents)",
      title: revision ? `Re-running review after remediation request (r${revision + 1})` : "Delegating a parallel three-agent threat review",
      body: await this.narrate(
        "archReview",
        revision
          ? `Gate 2 asked for remediation with notes: "${this.state.approvals[this.state.approvals.length - 1]?.notes ?? ""}". I am re-running the Privacy, Security and Infra reviewers against the revised plan and will bump ADR-0042 to r${revision + 1}.`
          : `The classifier flagged ${this.triggerCount()} trigger(s). I will fan out three sub-agents against the plan: Privacy (data classification), Security (STRIDE + control catalogue) and Infra (SLO and blast radius). Each returns structured findings; I merge them into one gap report and draft ADR-0042 from the surviving design.`,
      ),
      meta: { round, revision },
    });

    await this.beat({
      kind: "subagent",
      layer: "deepagents",
      nodeId: "archReview",
      actor: "task() × 3",
      title: "Fan-out: Privacy · Security · Infra",
      body: "Promise.all([ privacyReviewer.invoke(ctx), securityReviewer.invoke(ctx), infraReviewer.invoke(ctx) ])  — shared virtual filesystem, isolated message threads, one merged reducer channel.",
      tone: "neutral",
      meta: { parallel: true, agents: 3 },
    });

    const findings = this.content.findings.map((f) => ({ ...f }));
    const byAgent: Array<[GapFinding["agent"], string]> = [
      ["Privacy", "Data classification catalogue v4.2 · DP-07, AU-06"],
      ["Security", "STRIDE + SAST ruleset · AC-04, SC-19, SC-12"],
      ["Infra", "Platform SLO catalogue · IR-03, network egress policy"],
    ];
    for (const [agent, toolset] of byAgent) {
      const own = findings.filter((f) => f.agent === agent);
      const privacySpan = this.openSpan({ name: `${agent} sub-agent`, runType: "subagent", layer: "deepagents", nodeId: "archReview", parentId: spanId });
      await this.beat({
        kind: "subagent",
        layer: "deepagents",
        nodeId: "archReview",
        actor: `${agent}Reviewer`,
        title: `${own.length} finding(s) · ${own.filter((f) => f.severity === "BLOCKER").length} blocker(s)`,
        body: `Toolset: ${toolset}\n\n${own.map((f) => `• ${f.id} [${f.severity}] ${f.control} — ${f.finding}`).join("\n")}`,
        tone: own.some((f) => f.severity === "BLOCKER") ? "danger" : own.some((f) => f.severity === "HIGH") ? "warn" : "neutral",
        meta: { agent, findings: own.length },
      });
      this.closeSpan(privacySpan.id, "success");
      await this.addTokens(spanId, 900 + own.length * 210, 260 + own.length * 140, "gemini-2.5-flash");
    }

    this.state.gapFindings = findings;
    const gapMarkdown = renderGapReport({ scenario: this.scenario, content: this.content, findings, revision: revision + 1 });
    this.writeVfs({
      path: "artifacts/compliance-gap-report.md",
      title: "Compliance Gap Report",
      kind: "gap-report",
      content: gapMarkdown,
    });

    await this.beat({
      kind: "filesystem",
      layer: "deepagents",
      nodeId: "archReview",
      actor: "write_file",
      title: "artifacts/compliance-gap-report.md",
      body: `${findings.length} findings merged · ${findings.filter((f) => f.severity === "BLOCKER" || f.severity === "HIGH").length} must close before merge.`,
      tone: "warn",
      meta: { bytes: gapMarkdown.length, kind: "gap-report" },
    });

    const adr: AdrDraft = {
      id: "ADR-0042",
      title: this.scenario.headline,
      status: "Draft",
      revision: revision + 1,
      markdown: renderAdr({
        scenario: this.scenario,
        content: this.content,
        revision: revision + 1,
        decision: "PENDING",
        approvers: this.approverLabels(),
      }),
      commitSha: null,
      commitMessage: null,
    };
    this.state.adr = adr;
    this.writeVfs({ path: "docs/adr/ADR-0042.md", title: "ADR-0042 (draft)", kind: "adr", content: adr.markdown });

    await this.beat({
      kind: "filesystem",
      layer: "deepagents",
      nodeId: "archReview",
      actor: "write_file",
      title: "docs/adr/ADR-0042.md (draft)",
      body: `Status: Draft · Revision: r${adr.revision}\n\n${this.content.designSummary}\n\nThe ADR is drafted but NOT committed. Committing requires Gate 2 approval — that is the whole point of separating drafting from committing.`,
      tone: "neutral",
      meta: { revision: adr.revision, status: "Draft" },
    });

    this.state.adr = adr;
    await this.addTokens(spanId, 2400, 1200, "gemini-2.5-flash");
  }

  private async runGate2(spanId: string) {
    const blockers = this.state.gapFindings.filter((f) => f.severity === "BLOCKER");
    const payload: GatePayload = {
      gate: "gate2",
      interruptValue: {
        gate: "gate2",
        question: "Approve ADR-0042 and the compliance gap report?",
        adr: {
          id: "ADR-0042",
          revision: this.state.adr?.revision ?? 1,
          status: "Draft",
          path: "docs/adr/ADR-0042.md",
          commit: this.state.adr?.commitSha ?? null,
        },
        gapReport: {
          path: "artifacts/compliance-gap-report.md",
          findings: this.state.gapFindings.length,
          blockers: blockers.map((f) => f.id),
          high: this.state.gapFindings.filter((f) => f.severity === "HIGH").map((f) => f.id),
        },
        options: ["APPROVE", "REQUEST_REMEDIATION", "GRANT_EXCEPTION"],
        policy: "Blockers must be accepted or remediated by InfoSec before the ADR can be committed.",
      },
      options: [
        {
          decision: "APPROVE",
          label: "Approve ADR",
          description: "Commit ADR-0042 to /docs/adr/ and unlock the delegated coding subgraph.",
          tone: "mint",
          requiresNotes: false,
        },
        {
          decision: "REQUEST_REMEDIATION",
          label: "Request remediation",
          description: "Bump revisionCount and re-run Node 2 with the three sub-agents before signing off.",
          tone: "sun",
          requiresNotes: true,
        },
        {
          decision: "GRANT_EXCEPTION",
          label: "Grant risk exception",
          description: "Accept the residual risk with a written rationale; the exception is written into the ADR and the audit trail.",
          tone: "clay",
          requiresNotes: true,
        },
        {
          decision: "HALT",
          label: "Halt this change",
          description: "Reject the architecture. No ADR is committed and no code is written.",
          tone: "neutral",
          requiresNotes: true,
        },
      ],
    };
    await this.raiseInterrupt(payload, "gate2", spanId);
  }

  private async runCommitAdr(spanId: string) {
    await this.beat({
      kind: "tool",
      layer: "langgraph",
      nodeId: "commitAdr",
      actor: "filesystem.commit",
      title: "Committing the approved ADR",
      body: "Gate 2 returned APPROVE, so Node 2c may now write to the repository. The ADR body is re-rendered with `Status: Accepted` and the approver list from state.",
      tone: "neutral",
    });

    const adr = this.state.adr;
    const sha = shaFor(`${adr?.markdown ?? ""}${this.scenario.id}`);
    // A risk exception granted at Gate 2 must survive the commit: the ADR keeps its
    // "Accepted with exception" status and the rationale stays in the document.
    const grantedException = adr?.status === "Accepted with exception";
    const committed: AdrDraft = adr
      ? {
          ...adr,
          status: grantedException ? "Accepted with exception" : "Accepted",
          commitSha: sha,
          commitMessage: `docs(adr): ADR-0042 ${this.scenario.classification.classifiedChangeType} — ${this.scenario.headline}`,
          markdown: `${adr.markdown.replace("- **Status:** Draft", grantedException ? "- **Status:** Accepted with exception" : "- **Status:** Accepted")}\n\n---\n\n> Commit \`${sha.slice(0, 12)}\` · \`${adr.commitMessage ?? ""}\`\n`,
        }
      : {
          id: "ADR-0042",
          title: this.scenario.headline,
          status: "Accepted",
          revision: 1,
          markdown: "# ADR-0042\n",
          commitSha: sha,
          commitMessage: "docs(adr): ADR-0042",
        };
    // Fix the commit message timestamp ordering without recomputing the hash.
    committed.commitMessage = `docs(adr): ADR-0042 ${this.scenario.classification.classifiedChangeType} — ${this.scenario.headline}`;
    this.state.adr = committed;
    this.state.vfs["/docs/adr/ADR-0042.md"] = committed.markdown;
    this.writeVfs({
      path: "docs/adr/ADR-0042.md",
      title: "ADR-0042 (committed)",
      kind: "adr",
      content: committed.markdown,
      sha,
    });

    await this.beat({
      kind: "filesystem",
      layer: "langgraph",
      nodeId: "commitAdr",
      actor: "git",
      title: `Committed ${sha.slice(0, 10)} → docs/adr/ADR-0042.md`,
      body: `${committed.commitMessage}\n\n1 file changed · ADR status Accepted · linked into state as adr.commitSha.`,
      tone: "success",
      meta: { sha: sha.slice(0, 12), files: 1 },
      code: {
        language: "diff",
        filename: "docs/adr/ADR-0042.md",
        content: [
          `commit ${sha}`,
          "Author: Enterprise Architect Agent <architect@sdlc.bot>",
          "Date:   Fri Dec 11 09:41:07 2026 +0000",
          "",
          `    ${committed.commitMessage}`,
          "",
          `+++ b/docs/adr/ADR-0042.md`,
          `+ # ADR-0042 — ${this.scenario.headline}`,
          `+ Status: Accepted · Revision r${committed.revision}`,
          `+ Approvers: ${this.approverLabels().join(" · ")}`,
        ].join("\n"),
      },
    });

    await this.addTokens(spanId, 240, 96, "gemini-2.5-flash");
  }

  private async runOrchestrator(spanId: string) {
    this.subgraphPass += 1;
    const fast = this.state.routingDecision === "FAST_TRACK";
    this.markNode("codingSubgraph", "active");

    await this.beat({
      kind: "reasoning",
      layer: "deepagents",
      nodeId: "orchestrator",
      actor: "Lead Coding Orchestrator (deepagents)",
      title: fast ? "Fast-track: planning without a committed ADR" : "Planning from ADR-0042 + the gap report",
      body: await this.narrate(
        "orchestrator",
        fast
          ? "No ADR exists for this change, so I plan from the ticket and the triage record. I will keep the blast radius to the invoice totals component, then ask the verifier for evidence. If ScopeGuard finds anything outside that radius I stop immediately and hand control back to the parent graph."
          : `The ADR is committed (${this.state.adr?.commitSha?.slice(0, 8)}) and there are ${this.state.gapFindings.length} findings, of which ${this.state.gapFindings.filter((f) => f.severity === "BLOCKER" || f.severity === "HIGH").length} must be closed in code. I will decompose into a todo list, hand the repo map to RepoExplorer, then Implementation Coder, then the verifier.`,
      ),
      meta: { pass: this.subgraphPass, plan: fast ? "ticket-derived" : "ADR-derived" },
    });

    const todos = this.content.todos.map((t) => ({
      ...t,
      status: (fast && t.id === "t1" ? "done" : t.id === "t1" || t.id.startsWith("t2") || t.id === "t3" ? "in_progress" : "todo") as "todo" | "in_progress" | "done" | "blocked",
    }));
    this.state.todos = todos;
    this.writeSdd();

    await this.beat({
      kind: "todo",
      layer: "deepagents",
      nodeId: "orchestrator",
      actor: "write_todos",
      title: `${todos.length} todos planned`,
      body: todos.map((t, i) => `${i + 1}. [${t.status === "done" ? "x" : " "}] ${t.label} — @${t.owner}`).join("\n"),
      tone: "neutral",
      meta: { todos: todos.length },
    });

    await this.beat({
      kind: "filesystem",
      layer: "deepagents",
      nodeId: "orchestrator",
      actor: "write_file",
      title: "artifacts/sdd-summary.md",
      body: "Synthesised a short design document from the ADR so the coding sub-agents share one contract instead of re-reading the whole review transcript.",
      tone: "neutral",
    });

    await this.addTokens(spanId, 720, 540, this.config.subagentModel);
  }

  private async runRepoExplorer(spanId: string) {
    await this.beat({
      kind: "tool",
      layer: "deepagents",
      nodeId: "repoExplorer",
      actor: "RepoExplorer",
      title: "AST + dependency scan",
      body: `Walking ${this.scenario.input.targetRepo} · ${this.content.repoFiles.length} candidate surfaces · ignoring node_modules, .next, dist. Building a compressed context summary rather than dumping files into the prompt.`,
      tone: "neutral",
      meta: { surfaces: this.content.repoFiles.length },
    });

    for (const file of this.content.repoFiles) {
      await this.beat({
        kind: "filesystem",
        layer: "deepagents",
        nodeId: "repoExplorer",
        actor: "read_file",
        title: file.path,
        body: `${file.note}\n\nAST: ${file.ast}`,
        tone: "neutral",
      }, { delay: 130 });
    }

    await this.beat({
      kind: "system",
      layer: "deepagents",
      nodeId: "repoExplorer",
      actor: "context_summary",
      title: "Compressed context → Implementation Coder",
      body: this.content.contextSummary,
      tone: "accent",
      meta: { files: this.content.repoFiles.length },
    });

    this.state.todos = this.state.todos.map((t) => (t.owner === "repoExplorer" ? { ...t, status: "done" } : t));
    await this.addTokens(spanId, 1800, 380, this.config.subagentModel);
  }

  private async runCoder(spanId: string) {
    const attempt = (this.state.diff?.attempt ?? 0) + 1;
    const healing = this.state.verifications.some((v) => v.status === "fail");
    await this.beat({
      kind: "reasoning",
      layer: "deepagents",
      nodeId: "implementationCoder",
      actor: "Implementation Coder",
      title: healing ? `Patching after verifier feedback (attempt ${attempt})` : "Generating the scoped patch from the ADR",
      body: await this.narrate(
        "implementationCoder",
        healing
          ? `The verifier rejected the previous attempt. I am reading the stack trace and the failing assertion, then narrowing the diff to the smallest patch that satisfies both the ADR control and the test. I will not touch anything outside the files the ADR names.`
          : `Constraints from the ADR: ${this.content.designPoints.slice(0, 2).join("; ")}. I will emit a unified diff plus a unit test that fails if the control is weakened. Every file I touch must be justified by a finding or an ADR design point.`,
      ),
      meta: { attempt },
    });

    const files = healing ? this.content.patchedFiles : this.content.diffFiles;
    const patch = files
      .map((f) => [`diff --git a/${f.path} b/${f.path}`, `--- a/${f.path}`, `+++ b/${f.path}`, f.patch].join("\n"))
      .join("\n\n");
    const counts = countDiffLines(patch);
    const diff: DiffArtifact = {
      filename: "artifacts/pr.diff",
      patch,
      additions: counts.additions,
      deletions: counts.deletions,
      files: files.map((f) => f.path),
      attempt,
    };
    this.state.diff = diff;
    this.state.todos = this.state.todos.map((t) =>
      t.owner === "implementationCoder" ? { ...t, status: attempt > 1 ? "done" : "in_progress" } : t,
    );

    await this.beat({
      kind: "diff",
      layer: "deepagents",
      nodeId: "implementationCoder",
      actor: "apply_patch",
      title: `${files.length} files · +${counts.additions} / −${counts.deletions} (attempt ${attempt})`,
      body: healing ? "Narrowed patch after verifier feedback." : "Initial patch generated from the ADR design points.",
      code: { language: "diff", filename: "artifacts/pr.diff", content: patch },
      tone: "accent",
      meta: { additions: counts.additions, deletions: counts.deletions, files: files.length },
    });

    this.writeVfs({
      path: "artifacts/pr.diff",
      title: "Scoped PR diff",
      kind: "diff",
      content: renderDiff(diff, this.scenario.input.ticketId),
    });
    this.writeVfs({
      path: "tests/generated.test.ts",
      title: "Generated unit tests",
      kind: "test",
      content: this.content.testFile,
    });

    await this.beat({
      kind: "filesystem",
      layer: "deepagents",
      nodeId: "implementationCoder",
      actor: "write_file",
      title: "tests/generated.test.ts",
      body: "A regression test is written in the same beat as the fix — the diff is not considered complete without one.",
      code: { language: "typescript", filename: "tests/generated.test.ts", content: this.content.testFile },
      tone: "neutral",
    });

    await this.addTokens(spanId, 3200, 2100, this.config.subagentModel);
  }

  private async runShellGate(spanId: string) {
    const command = "npx prisma migrate dev --name add_invoice_line_discount";
    await this.beat({
      kind: "tool",
      layer: "deepagents",
      nodeId: "shellGate",
      actor: "LangSmith Sandbox",
      title: "Intercepted a mutating command",
      body: `The sandbox policy classifies \`${command}\` as MUTATING (it writes DDL to a database). Execution is suspended and an interrupt() is raised inside the coding subgraph — the parent graph does not know it happened, which is exactly how nested interrupts should behave.`,
      tone: "warn",
      meta: { command, sandbox: "sbx_d31e77" },
    });

    const payload: GatePayload = {
      gate: "shellGate",
      interruptValue: {
        gate: "shellGate",
        interruptId: `int_shell_${this.state.runId.slice(-6)}`,
        command,
        cwd: "/workspace/billing-api",
        sandbox: { id: "sbx_d31e77", image: "langsmith/sandbox-node:22", network: "deny-all", mounts: ["/workspace:rw"] },
        classifiedAs: "MUTATING · DDL",
        why: "The command would apply a schema migration. The sandbox will not run it without a developer in the loop.",
        blastRadius: "billing database (production-replica schema clone)",
        options: ["ALLOW_ONCE", "DENY"],
        policy: "allow_once is bound to argv + cwd + thread; any other command re-interrupts.",
      },
      options: [
        {
          decision: "ALLOW_ONCE",
          label: "ALLOW_ONCE",
          description: "Run this exact command once in the sandbox, then return control to the verifier.",
          tone: "mint",
          requiresNotes: false,
        },
        {
          decision: "HALT",
          label: "Deny",
          description: "Keep the sandbox read-only. The coder falls back to an expand/contract plan for the platform team.",
          tone: "clay",
          requiresNotes: true,
        },
      ],
    };
    await this.raiseInterrupt(payload, "shellGate", spanId);
  }

  private async runVerifier(spanId: string) {
    const prior = this.state.verifications.length;
    this.verificationsSinceGuard += 1;
    const attempt = prior + 1;
    const deniedShell = this.scenario.features.shellGate && this.shellDecision === "HALT";
    // The first sandbox run is always red (the reflection loop needs a real failure to fix).
    // Later attempts pass, and a hard cap keeps a broken agent from looping forever.
    const passed = prior > 0 || prior >= 4;

    await this.beat({
      kind: "tool",
      layer: "deepagents",
      nodeId: "verifier",
      actor: "LangSmith Sandbox",
      title: `sbx_${this.scenario.id.slice(-1)}${attempt}1e7 — cold start`,
      body: `Image langsmith/sandbox-node:22 · network deny-all · workspace mounted rw\nCommands: npm ci --silent && npx tsc --noEmit && npx vitest run && npx eslint . && semgrep --config=auto --json\nAttempt ${attempt}${deniedShell ? " (migration denied — schema mocked)" : ""}`,
      tone: "neutral",
      meta: { attempt, sandbox: "ephemeral" },
    });

    const command = deniedShell
      ? "npm ci && npx prisma migrate diff --from-migrations --to-schema-datamodel (mocked) && npx tsc --noEmit && npx vitest run && npx eslint . && semgrep --config=auto"
      : "npm ci && npx tsc --noEmit && npx vitest run && npx eslint . && semgrep --config=auto";

    const evidence: VerificationEvidence = passed
      ? {
          command,
          status: "pass",
          summary: `${this.scenario.features.shellGate && !deniedShell ? "migration applied; " : ""}typecheck clean · 18 files · vitest green · eslint clean · semgrep 0 findings`,
          output: [
            `> npm ci --silent  ✓ 8.4s`,
            `> npx tsc --noEmit  ✓ 0 errors`,
            `> npx vitest run  ✓ 24 passed (24) 3.1s`,
            `> npx eslint .  ✓ 0 problems`,
            `> semgrep --config=auto  ✓ 0 findings (214 rules)`,
            deniedShell ? `\n! migration was denied at ShellGate — tests ran against a mocked schema` : "",
            `\nexit code 0 · sandbox run sbx_${shaFor(command).slice(0, 6)} · billed 42s`,
          ].join("\n"),
          attempt,
          durationMs: 42_000,
        }
      : {
          command,
          status: "fail",
          summary: "1 failing test + 1 lint error · reflection loop engaged",
          output: this.content.failureOutput,
          attempt,
          durationMs: 18_400,
        };

    this.state.verifications = [...this.state.verifications, evidence];
    this.state.todos = this.state.todos.map((t) => (t.owner === "verifier" ? { ...t, status: passed ? "done" : "blocked" } : t));

    await this.beat({
      kind: "test",
      layer: "deepagents",
      nodeId: "verifier",
      actor: "vitest · tsc · eslint · semgrep",
      title: passed ? `Attempt ${attempt}: all checks green` : `Attempt ${attempt}: red — feeding the trace back`,
      body: evidence.status === "pass" ? evidence.summary : this.content.failureReason,
      code: { language: "text", filename: "sandbox output", content: evidence.output },
      tone: passed ? "success" : "danger",
      meta: { attempt, status: evidence.status },
    });

    const sast = [
      `# SAST report — ${this.scenario.input.ticketId} (attempt ${attempt})`,
      "",
      `Tool: semgrep v1.96 · 214 rules · target: typescript`,
      `Result: ${passed ? "0 findings" : "1 failing lint rule + 1 advisory"}`,
      "",
      ...this.content.saasFindings.map((s) => `- ${s}`),
      "",
      passed ? "Gate 3 may proceed with this evidence attached." : "Gate 3 will not be raised until the verifier is green.",
    ].join("\n");
    this.writeVfs({ path: "artifacts/sast-report.md", title: "SAST report", kind: "sast", content: sast });

    await this.addTokens(spanId, 640, 380, this.config.subagentModel);
    if (!passed) this.closeSpan(spanId, "error");
  }

  private async runSelfHeal(spanId: string) {
    const failure = this.state.verifications.filter((v) => v.status === "fail").at(-1);
    this.state.todos = this.state.todos.map((t) => (t.id === "t7" || t.id === "t5" ? { ...t, status: "in_progress" } : t));
    await this.beat({
      kind: "reasoning",
      layer: "deepagents",
      nodeId: "selfHeal",
      actor: "Reflection Loop",
      title: "Reflecting on the failure before patching",
      body: await this.narrate(
        "selfHeal",
        `The verifier failed on attempt ${failure?.attempt ?? 1}. I will: (1) restate the failing assertion in my own words, (2) locate the exact line from the stack trace, (3) check whether the bug is in the patch or in the test, (4) hand a narrowed instruction back to Implementation Coder. The loop is capped at 2 reflections so a stuck agent cannot burn the budget.\n\nTrace excerpt: ${this.content.failureReason}`,
      ),
      tone: "warn",
      meta: { reflections: 1, cap: 2 },
    });

    await this.beat({
      kind: "todo",
      layer: "deepagents",
      nodeId: "selfHeal",
      actor: "write_todos",
      title: "Blocked todo re-opened with the failure attached",
      body: `@verifier blocked → @implementationCoder assigned. Instruction: ${this.content.failureReason}`,
      tone: "neutral",
    });

    await this.addTokens(spanId, 900, 460, this.config.subagentModel);
  }

  private async runScopeGuard(spanId: string) {
    const files = this.state.diff?.files ?? [];
    const authTouched = files.some((f) => /auth|middleware|session/i.test(f));
    const integrationTouched = files.some((f) => /siem|webhook|integration|emitter/i.test(f));
    const willEscalate = this.scenario.features.scopeEscalation && !this.escalatedOnce;

    await this.beat({
      kind: "tool",
      layer: "langchain",
      nodeId: "scopeGuard",
      actor: "ScopeGuard (LangChain classifier)",
      title: "Diff scope audit against the declared change",
      body: `Declared: ${this.state.classifiedChangeType} · routing ${this.state.routingDecision}\nFiles in diff: ${files.length}\nAuth-boundary files: ${this.touchedLabel(authTouched)}\nNew egress/integration: ${this.touchedLabel(integrationTouched)}\n\nRules: a fast-tracked change may not touch auth, schema or egress without an ADR and Gate 2.`,
      tone: authTouched && this.state.routingDecision === "FAST_TRACK" ? "danger" : "neutral",
      meta: { files: files.length, authTouched, integrationTouched },
    });

    if (willEscalate) {
      this.markNode("scopeGuard", "failed");
      this.closeSpan(spanId, "error");
      await this.beat({
        kind: "system",
        layer: "langchain",
        nodeId: "scopeGuard",
        actor: "ScopeGuard",
        title: "DECLARED SCOPE VIOLATED",
        body: `The diff modifies \`src/lib/auth/authMiddleware.ts\` and adds \`src/lib/telemetry/siem-emitter.ts\`, an outbound integration. Neither is covered by a LOW BUG_FIX fast-track.\n\nRaising an escalation signal: routingDecision = ESCALATED, escalationReason set, and the subgraph returns early. The parent graph re-enters Node 2 so a retroactive ADR and Gate 2 InfoSec review exist BEFORE any merge authority is asked for.`,
        tone: "danger",
        meta: { escalated: true },
      });
      return;
    }

    await this.beat({
      kind: "system",
      layer: "langchain",
      nodeId: "scopeGuard",
      actor: "ScopeGuard",
      title: authTouched
        ? "Auth change is declared and covered by ADR-0042"
        : "Scope matches the declared change",
      body: authTouched
        ? "authMiddleware.ts is named in the committed ADR and Gate 2 approved it. No escalation required."
        : `All ${files.length} file(s) fall inside the declared change surface. No undeclared auth, schema or egress change.`,
      tone: "success",
      meta: { escalated: false },
    });
    this.state.todos = this.state.todos.map((t) => (t.owner === "scopeGuard" ? { ...t, status: "done" } : t));
    await this.addTokens(spanId, 420, 160, "gemini-2.5-flash");
  }

  private async runSubgraphExit(spanId: string) {
    const green = this.state.verifications.at(-1)?.status === "pass";
    this.state.todos = this.state.todos.map((t) =>
      t.status === "blocked" || (green && t.owner !== "orchestrator") || t.owner === "orchestrator" ? { ...t, status: green ? "done" : t.status } : t,
    );
    await this.beat({
      kind: "system",
      layer: "langgraph",
      nodeId: "subgraphExit",
      actor: "subgraph return",
      title: "Coding subgraph returned to the parent graph",
      body: `Channel values merged back: diff (${this.state.diff?.files.length ?? 0} files), verifications (${this.state.verifications.length}), todos (${this.state.todos.filter((t) => t.status === "done").length}/${this.state.todos.length} done). Parent edge → gate3.`,
      tone: "accent",
    });
    await this.addTokens(spanId, 120, 60, this.config.model);
  }

  private async runGate3(spanId: string) {
    const last = this.state.verifications.at(-1);
    const payload: GatePayload = {
      gate: "gate3",
      interruptValue: {
        gate: "gate3",
        question: "Approve the verified diff for merge?",
        pullRequest: {
          number: 482 + this.gate3Rounds,
          files: this.state.diff?.files ?? [],
          additions: this.state.diff?.additions ?? 0,
          deletions: this.state.diff?.deletions ?? 0,
          diffSha: this.state.diff ? shaFor(this.state.diff.patch) : null,
          attempt: this.state.diff?.attempt ?? 0,
        },
        verification: last ? { status: last.status, attempt: last.attempt, command: last.command, summary: last.summary } : null,
        sast: { path: "artifacts/sast-report.md", findings: 0, advisories: 1 },
        testEvidence: this.state.verifications.map((v) => ({ attempt: v.attempt, status: v.status, durationMs: v.durationMs })),
        adr: this.state.adr ? { id: this.state.adr.id, sha: this.state.adr.commitSha, status: this.state.adr.status } : null,
      },
      options: [
        {
          decision: "APPROVE",
          label: "Approve & merge",
          description: "Merge the verified diff and continue to the release evidence pack.",
          tone: "mint",
          requiresNotes: false,
        },
        {
          decision: "REQUEST_REMEDIATION",
          label: "Send back to coding",
          description: "Re-open the subgraph with your reviewer notes; the verifier must go green again.",
          tone: "sun",
          requiresNotes: true,
        },
        {
          decision: "HALT",
          label: "Reject the PR",
          description: "Reset the branch and stop the change at the merge gate.",
          tone: "clay",
          requiresNotes: true,
        },
      ],
    };
    await this.raiseInterrupt(payload, "gate3", spanId);
  }

  private async runEvidencePack(spanId: string) {
    await this.beat({
      kind: "reasoning",
      layer: "deepagents",
      nodeId: "evidencePack",
      actor: "Release Evidence Packager",
      title: "Assembling the immutable evidence pack",
      body: "Collecting the SDD summary, the committed ADR SHA, the PR diff SHA, every gate approval with reviewer identity and rationale, the verification evidence and the LangSmith trace URL. Nothing here is generated fresh — it is all read out of checkpointed state.",
      tone: "neutral",
    });

    const changeNumber = `CHG00${94812 + this.gate2Rounds + this.gate3Rounds}`;
    const built = renderEvidencePack({
      scenario: this.scenario,
      state: this.state,
      verifications: this.state.verifications,
      traceUrl: this.state.traceUrl,
      changeNumber,
    });
    const record: ChangeRecord = {
      number: changeNumber,
      state: "submitted",
      shortDescription: this.content.changerequest.shortDescription,
      evidence: built.evidence,
      markdown: built.markdown,
    };
    this.state.changeRecord = record;
    this.writeVfs({ path: `servicenow/${changeNumber}.md`, title: `ServiceNow ${changeNumber}`, kind: "change-request", content: built.markdown });

    await this.beat({
      kind: "filesystem",
      layer: "deepagents",
      nodeId: "evidencePack",
      actor: "servicenow.create_change_request",
      title: `${changeNumber} submitted with ${Object.keys(built.evidence).length} evidence items`,
      body: `Implementation plan: ${this.content.changerequest.implementationPlan}\n\nBackout plan: ${this.content.changerequest.backoutPlan}\n\nWindow: ${this.content.changerequest.window}`,
      tone: "success",
      meta: { change: changeNumber, evidence: Object.keys(built.evidence).length },
    });

    await this.beat({
      kind: "trace",
      layer: "langsmith",
      nodeId: "evidencePack",
      actor: "LangSmith",
      title: "Trace immutable · audit URL sealed",
      body: `${this.state.traceUrl}\n\nRetention 400 days · 1 project · ${this.spans.length} spans · tamper-evident. The CAB reviews evidence, not vibes.`,
      tone: "accent",
      meta: { spans: this.spans.length },
    });
    await this.addTokens(spanId, 1100, 780, this.config.model);
  }

  private async runGate4(spanId: string) {
    const lastApproval = this.state.approvals.at(-1);
    const payload: GatePayload = {
      gate: "gate4",
      interruptValue: {
        gate: "gate4",
        question: "Authorise production deployment for this change?",
        changeRequest: {
          number: this.state.changeRecord?.number ?? "CHG0094812",
          state: this.state.changeRecord?.state ?? "submitted",
          shortDescription: this.content.changerequest.shortDescription,
        },
        evidence: this.state.changeRecord?.evidence ?? {},
        gatesCompleted: this.state.approvals.map((a) => ({ gate: a.gate, decision: a.decision, reviewer: a.reviewer })),
        deploymentWindow: this.content.changerequest.window,
        backoutPlan: this.content.changerequest.backoutPlan,
        traceUrl: this.state.traceUrl,
        lastApproval: lastApproval ? { gate: lastApproval.gate, decision: lastApproval.decision } : null,
      },
      options: [
        {
          decision: "APPROVE",
          label: "Approve deployment",
          description: "CAB signs off. The change moves to scheduled and the run is sealed.",
          tone: "mint",
          requiresNotes: false,
        },
        {
          decision: "HALT",
          label: "Defer / reject",
          description: "Return the change request to draft with your reasons recorded on the audit trail.",
          tone: "clay",
          requiresNotes: true,
        },
      ],
    };
    await this.raiseInterrupt(payload, "gate4", spanId);
  }

  private async runCompleted(spanId: string) {
    await this.beat({
      kind: "system",
      layer: "langsmith",
      nodeId: "completed",
      actor: "run.seal",
      title: "Change deployed · run sealed",
      body: `Every gate has a named human approver, every artifact is in the change record, and the trace is immutable.\n\n${this.state.changeRecord?.number ?? "CHG"} → scheduled at ${this.content.changerequest.window}.\n\nThe same LangGraph thread could now be resumed with a post-deployment verification payload; this simulator stops at the seal.`,
      tone: "success",
    });
    await this.addTokens(spanId, 180, 120, this.config.model);
    this.markNode("completed", "complete");
    this.closeRunSpan("success");
  }

  // ---------------------------------------------------------------- interrupts

  private async raiseInterrupt(payload: GatePayload, gate: GateId, spanId: string) {
    const meta = GATE_META[gate];
    this.interruptCount += 1;
    this.markNode(gate, "waiting");
    this.markNode("codingSubgraph", this.nodeStates.codingSubgraph === "active" && meta.layer === "deepagents" ? "active" : this.nodeStates.codingSubgraph);

    const span = this.openSpan({
      name: `interrupt() · ${gate}`,
      runType: "graph",
      layer: "langgraph",
      nodeId: gate,
      gate,
      parentId: spanId,
    });
    span.status = "awaiting_human";

    const checkpointId = `ckpt_${shaFor(`${this.state.runId}-${gate}-${this.interruptCount}`).slice(0, 12)}`;
    this.pending = {
      gate,
      payload,
      raisedAt: this.clock,
      nodeId: gate,
      checkpointId,
    };
    this.status = "awaiting_human";
    this.playing = false;
    this.pauseRequested = true;

    await this.beat({
      kind: "gate",
      layer: "langgraph",
      nodeId: gate,
      actor: "interrupt()",
      title: `${meta.title} — paused for human input`,
      body: `GraphInterrupt raised after ${this.serializeInterrupt(payload).length} bytes of payload. The thread is checkpointed (${checkpointId.slice(0, 12)}) and the process can exit safely: this is durable, not a blocking loop.\n\nReason code: ${meta.interruptReason}`,
      tone: "warn",
      code: { language: "json", filename: "interrupt(payload)", content: this.serializeInterrupt(payload) },
      meta: { gate, reviewer: meta.reviewer, interruptId: checkpointId },
    });

    this.checkpoints.push(this.buildCheckpoint(gate, this.step + 1, [gate], ["__interrupt__"], checkpointId));
    this.publish();
  }

  private serializeInterrupt(payload: GatePayload): string {
    return JSON.stringify(payload.interruptValue, null, 2);
  }

  // ---------------------------------------------------------------- spans + stream

  private seedRootSpan() {
    this.spans = [
      {
        id: `span_${shaFor(this.state.runId).slice(0, 10)}`,
        parentId: null,
        name: `SDLCGovernanceGraph · ${this.scenario.input.ticketId}`,
        runType: "graph",
        layer: "langgraph",
        startOffsetMs: 0,
        latencyMs: 0,
        status: "running",
        tokensIn: 0,
        tokensOut: 0,
        model: this.config.model,
        inputs: { ticketId: this.scenario.input.ticketId, changeType: this.scenario.classification.classifiedChangeType, thread: this.state.threadId },
        outputs: {},
        nodeId: "run" as never,
      },
    ];
  }

  private openSpan(input: {
    name: string;
    runType: TraceSpanRecord["runType"];
    layer: StackLayer;
    nodeId: UnitId;
    parentId?: string;
    gate?: GateId;
  }): TraceSpanRecord {
    const span: TraceSpanRecord = {
      id: `span_${shaFor(`${input.name}-${this.spans.length}-${this.clock}`).slice(0, 10)}`,
      parentId: input.parentId ?? this.spans[0]?.id ?? null,
      name: input.name,
      runType: input.runType,
      layer: input.layer,
      startOffsetMs: this.clock,
      latencyMs: 0,
      status: "running",
      tokensIn: 0,
      tokensOut: 0,
      model: input.layer === "langchain" || input.layer === "langgraph" ? this.config.model : this.config.subagentModel,
      inputs: { node: input.nodeId, thread: this.state.threadId },
      outputs: {},
      nodeId: input.nodeId,
      gate: input.gate,
    };
    this.spans.push(span);
    this.spanCursor += 1;
    return span;
  }

  private closeSpan(spanId: string, status: TraceSpanRecord["status"]) {
    const span = this.spans.find((s) => s.id === spanId);
    if (!span) return;
    span.status = status;
    span.latencyMs = Math.max(span.latencyMs, this.clock - span.startOffsetMs);
  }

  private closeRunSpan(status: TraceSpanRecord["status"]) {
    const root = this.spans[0];
    if (!root) return;
    root.status = status;
    root.latencyMs = this.clock;
    root.outputs = {
      routingDecision: this.state.routingDecision,
      gates: this.state.approvals.length,
      verifications: this.state.verifications.length,
      change: this.state.changeRecord?.number ?? null,
    };
  }

  private async addTokens(spanId: string, tokensIn: number, tokensOut: number, model: string) {
    const span = this.spans.find((s) => s.id === spanId) ?? this.spans[0];
    if (!span) return;
    span.tokensIn += tokensIn;
    span.tokensOut += tokensOut;
    span.model = model;
  }

  private async beat(entry: Omit<StreamEntry, "id" | "seq" | "at">, opts?: { delay?: number }) {
    await this.waitBeat(opts?.delay ?? BEAT_MS);
    this.pushStream(entry);
    this.publish();
  }

  private waitBeat(ms: number): Promise<void> {
    // `instant` exists for headless verification (tests / operator CLI), never for the UI.
    const scaled = this.manual ? 0 : Math.max(30, ms / this.speed);
    return new Promise((resolve) => setTimeout(resolve, scaled));
  }

  private pushStream(entry: Omit<StreamEntry, "id" | "seq" | "at">) {
    this.seq += 1;
    this.clock += 400 + (entry.kind === "diff" ? 900 : entry.kind === "gate" ? 1200 : 300);
    this.stream.push({
      ...entry,
      id: `log_${this.seq}`,
      seq: this.seq,
      at: this.clock,
    });
    if (this.stream.length > 400) this.stream.splice(0, this.stream.length - 400);
  }

  private markNode(id: UnitId, nodeState: NodeRunState) {
    this.nodeStates[id] = nodeState;
    if (nodeState === "complete") this.completed.add(id);
    if (nodeState === "skipped") this.skipped.add(id);
  }

  private recordApproval(record: ApprovalRecord) {
    this.state.approvals = [...this.state.approvals, record];
  }

  private approverLabels(): string[] {
    return this.state.approvals.map((a) => `${a.reviewer.split("·")[0].trim()} (${a.decision})`);
  }

  private triggerSignals(): string[] {
    const triggers = this.scenario.classification.riskTriggers;
    return Object.entries(triggers)
      .filter(([, on]) => on)
      .map(([k]) => k);
  }

  private triggerCount(): number {
    return Object.values(this.scenario.classification.riskTriggers).filter(Boolean).length;
  }

  private touchedLabel(value: boolean): string {
    return value ? "yes" : "no";
  }

  /** Live mode asks the endpoint for prose; simulation mode returns the authored fallback. */
  private async narrate(key: string, fallback: string): Promise<string> {
    if (this.config.mode !== "live" || !this.config.apiKey) return fallback;
    try {
      const text = await requestLiveReasoning({
        config: this.config,
        key,
        scenario: this.scenario,
        fallback,
      });
      return text;
    } catch (error) {
      if (!this.liveWarningShown) {
        this.liveWarningShown = true;
        this.pushStream({
          kind: "system",
          layer: "langsmith",
          nodeId: "run",
          actor: "live-reasoning",
          title: "Live endpoint unavailable — falling back to deterministic reasoning",
          body: error instanceof Error ? error.message : String(error),
          tone: "warn",
        });
      }
      return fallback;
    }
  }

  // ---------------------------------------------------------------- artifacts

  private writeVfs(input: { path: string; title: string; kind: VfsFile["kind"]; content: string; sha?: string }) {
    const existing = this.vfsFiles.find((f) => f.path === input.path);
    const now = this.clock;
    const file: VfsFile = {
      path: input.path,
      language: VFS_LANG[input.kind],
      title: input.title,
      kind: input.kind,
      content: input.content,
      createdAt: existing?.createdAt ?? now,
      revision: (existing?.revision ?? 0) + 1,
      sha: input.sha ?? shaFor(input.content),
    };
    this.vfsFiles = [...this.vfsFiles.filter((f) => f.path !== input.path), file];
    this.state.vfs[input.path] = input.content;
  }

  private writeSdd() {
    const fast = this.state.routingDecision === "FAST_TRACK";
    const sdd = [
      `# SDD summary — ${this.scenario.input.ticketId}`,
      "",
      `**Change:** ${this.scenario.headline}`,
      `**Path:** ${fast ? "FAST_TRACK (no ADR)" : `Full governance · ${this.state.adr?.id ?? "ADR"}`}`,
      "",
      "## Design intent",
      "",
      this.content.designSummary,
      "",
      "## Work breakdown",
      "",
      ...this.content.todos.map((t, i) => `${i + 1}. ${t.label} — @${t.owner}`),
      "",
      "## Acceptance criteria",
      "",
      ...this.content.designPoints.map((p) => `- ${p}`),
    ].join("\n");
    this.writeVfs({ path: "artifacts/sdd-summary.md", title: "SDD summary", kind: "sdd", content: sdd });
  }

  // ---------------------------------------------------------------- snapshots

  private buildCheckpoint(
    nodeId: string,
    step: number,
    next: string[],
    writes: string[],
    forcedId?: string,
  ): CheckpointSnapshot {
    const meta = NODE_META[nodeId as UnitId];
    return {
      checkpointId: forcedId ?? `ckpt_${shaFor(`${this.state.runId}-${step}-${nodeId}-${this.clock}`).slice(0, 12)}`,
      step,
      next,
      label: meta ? `${meta.title}` : nodeId === "__start__" ? "START · before first node" : nodeId,
      nodeId: (nodeId as CheckpointSnapshot["nodeId"]) ?? null,
      at: this.clock,
      state: cloneState(this.state),
      nodeStates: { ...this.nodeStates },
      skippedNodes: [...this.skipped],
      completedNodes: [...this.completed],
      writes,
    };
  }

  private publish() {
    this.snapshot = {
      scenario: this.scenario,
      status: this.status,
      state: this.state,
      nodeStates: { ...this.nodeStates },
      skippedNodes: [...this.skipped],
      completedNodes: [...this.completed],
      activeNodeId: this.activeNode,
      pending: this.pending,
      checkpoints: this.checkpoints,
      stream: this.stream,
      spans: this.spans,
      step: this.step,
      interruptCount: this.interruptCount,
      resumedAt: this.resumedAt,
      vfsFiles: this.vfsFiles,
      nextNodes: [...this.queue],
    };
    for (const listener of this.listeners) listener();
  }

  private notify() {
    this.publish();
  }
}

function cloneState(state: SdlcGraphState): SdlcGraphState {
  return typeof structuredClone === "function" ? structuredClone(state) : JSON.parse(JSON.stringify(state)) as SdlcGraphState;
}
