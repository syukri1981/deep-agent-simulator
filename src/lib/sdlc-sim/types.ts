/**
 * Shared domain model for the LangChain Unified SDLC Governance & Delegated Coding Simulator.
 *
 * Everything here is pure data — it is imported by both the browser state machine and the
 * server-side reasoning fallback, so no Node-only or React-only imports are allowed.
 */

/** Stack layers this simulator exercises, mapped 1:1 onto the four-layer architecture. */
export type StackLayer = "langchain" | "langgraph" | "deepagents" | "langsmith";

export interface LayerMeta {
  id: StackLayer;
  badge: string;
  short: string;
  packageName: string;
  tone: "mint" | "lake" | "plum" | "sun";
  summary: string;
  responsibilities: string[];
}

export const STACK_LAYERS: Record<StackLayer, LayerMeta> = {
  langchain: {
    id: "langchain",
    badge: "Layer 1: LangChain",
    short: "LangChain",
    packageName: "langchain + @langchain/core",
    tone: "mint",
    summary: "Models, tools, prompts and Zod-validated structured output.",
    responsibilities: [
      "Zod classifier schema for the scope & risk triage node",
      "Structured output parsing with retry + validation error surfacing",
      "Diff / test / SAST tool wrappers exposed to DeepAgents sub-agents",
    ],
  },
  langgraph: {
    id: "langgraph",
    badge: "Layer 2: LangGraph",
    short: "LangGraph",
    packageName: "@langchain/langgraph",
    tone: "lake",
    summary: "StateGraph orchestration, durable checkpoints and HITL interrupts.",
    responsibilities: [
      "Parent SDLC StateGraph with conditional fast-track / escalation edges",
      "interrupt() pause points resumed by Command({ resume })",
      "MemorySaver checkpointer backing every time-travel snapshot",
    ],
  },
  deepagents: {
    id: "deepagents",
    badge: "Layer 3: DeepAgents",
    short: "DeepAgents",
    packageName: "deepagents",
    tone: "plum",
    summary: "Delegated sub-agent harness with planning, files and sandboxes.",
    responsibilities: [
      "write_todos planner driving the delegated coding subgraph",
      "Privacy / Security / Infra reviewers returning structured gap findings",
      "RepoExplorer, Coder and Verifier specialists sharing a virtual filesystem",
    ],
  },
  langsmith: {
    id: "langsmith",
    badge: "Cross-Cutting: LangSmith",
    short: "LangSmith",
    packageName: "langsmith",
    tone: "sun",
    summary: "Tracing, evals, token accounting and immutable audit evidence.",
    responsibilities: [
      "Parent-to-subgraph span tree for every run and resume",
      "Latency, token and cost accounting per model call",
      "Trace URLs embedded in the CAB release evidence pack",
    ],
  },
};

export const LAYER_ORDER: StackLayer[] = ["langchain", "langgraph", "deepagents", "langsmith"];

/** Risk triggers evaluated by the Node 1 classifier. */
export interface RiskTriggers {
  touchesPiiOrRegulatedData: boolean;
  modifiesAuthOrAccessControl: boolean;
  introducesExternalIntegration: boolean;
  altersCoreInfrastructureOrSchema: boolean;
}

export const RISK_TRIGGER_META: Record<
  keyof RiskTriggers,
  { label: string; short: string; detail: string }
> = {
  touchesPiiOrRegulatedData: {
    label: "Touches PII or regulated data",
    short: "PII",
    detail: "Customer identifiers, payment fields or GDPR/PCI scoped records",
  },
  modifiesAuthOrAccessControl: {
    label: "Modifies auth or access control",
    short: "Auth",
    detail: "Session handling, RBAC, OAuth scopes, middleware guards",
  },
  introducesExternalIntegration: {
    label: "Introduces external integration",
    short: "Integration",
    detail: "New outbound webhook, third-party API or data-sharing partner",
  },
  altersCoreInfrastructureOrSchema: {
    label: "Alters core infrastructure or schema",
    short: "Infra/Schema",
    detail: "Database migrations, IaC, networking or runtime topology",
  },
};

export type ChangeType = "NEW_APP" | "ENHANCEMENT" | "BUG_FIX" | "EMERGENCY_HOTFIX";
export const CHANGE_TYPES: ChangeType[] = ["NEW_APP", "ENHANCEMENT", "BUG_FIX", "EMERGENCY_HOTFIX"];

export type RiskTier = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const RISK_TIERS: RiskTier[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

/** Every pause point modelled after an `interrupt()` call. */
export type GateId = "gate1" | "gate2" | "gate3" | "gate4" | "shellGate";

/** Decisions a reviewer can dispatch through `Command({ resume })`. */
export type GateDecision =
  | "APPROVE"
  | "REQUEST_REMEDIATION"
  | "GRANT_EXCEPTION"
  | "ALLOW_ONCE"
  | "ESCALATE_TO_FULL"
  | "HALT";

export interface ScenarioClassification {
  classifiedChangeType: ChangeType;
  riskTier: RiskTier;
  riskTriggers: RiskTriggers;
}

export interface ScenarioInput {
  ticketId: string;
  title: string;
  requester: string;
  businessUnit: string;
  body: string;
  targetRepo: string;
}

export interface ScenarioDefinition {
  id: string;
  label: string;
  shortLabel: string;
  changeType: ChangeType;
  headline: string;
  description: string;
  expectedPath: string;
  /** Presentation-only accent used by the scenario launcher. */
  accent: "mint" | "sun" | "clay" | "plum";
  input: ScenarioInput;
  /** What the Node 1 classifier deterministically returns for this ticket. */
  classification: ScenarioClassification;
  features: {
    /** Scenario C: diff touches auth + webhook and ScopeGuard escalates backwards. */
    scopeEscalation: boolean;
    /** Scenario D: shell command inside the coding sandbox needs developer approval. */
    shellGate: boolean;
    /** Scenario A/B: reference-only, no special behaviour. */
    selfHealing: boolean;
  };
  /** Deterministic org context surfaced in the header. */
  governance: {
    productLine: string;
    piiSystems: string[];
    approvers: Record<GateId, string>;
  };
  custom?: boolean;
}

export const GATE_META: Record<
  GateId,
  {
    title: string;
    reviewer: string;
    layer: StackLayer;
    purpose: string;
    interruptReason: string;
    costHint: string;
  }
> = {
  gate1: {
    title: "Gate 1 — Scope & Path Confirmation",
    reviewer: "App Owner",
    layer: "langgraph",
    purpose: "Confirm the classified change path and risk tier before any architecture spend.",
    interruptReason: "silent_scope_judgement",
    costHint: "Cheapest checkpoint to correct — no architecture tokens spent yet.",
  },
  gate2: {
    title: "Gate 2 — Architecture & InfoSec Sign-off",
    reviewer: "Enterprise Architect + InfoSec",
    layer: "deepagents",
    purpose: "Approve the drafted ADR and compliance gap report before an ADR is committed.",
    interruptReason: "security_posture_decision",
    costHint: "Re-running Node 2 costs a full deep-agent review pass.",
  },
  gate3: {
    title: "Gate 3 — Pre-Merge Review",
    reviewer: "Tech Lead + Security Champion",
    layer: "langgraph",
    purpose: "Inspect the verified diff, SAST report and test evidence before a PR can merge.",
    interruptReason: "merge_authority",
    costHint: "The only gate that reviews generated code rather than intent.",
  },
  gate4: {
    title: "Gate 4 — CAB Release Approval",
    reviewer: "Change Advisory Board",
    layer: "langsmith",
    purpose: "Approve the immutable evidence pack and production deployment window.",
    interruptReason: "production_change_authority",
    costHint: "Evidence pack is frozen — a rejection restarts the release track.",
  },
  shellGate: {
    title: "ShellGate — Sandboxed Command Approval",
    reviewer: "Developer on call",
    layer: "deepagents",
    purpose: "Authorise a mutating shell command inside a LangSmith Sandbox.",
    interruptReason: "mutating_shell_command",
    costHint: "Denied commands cost one retry; the sandbox stays read-only.",
  },
};

export const GATE_ORDER: Record<"full" | "fast", GateId[]> = {
  full: ["gate1", "gate2", "gate3", "gate4"],
  fast: ["gate1", "gate3", "gate4"],
};

/** A node in the parent SDLC graph. `sub` marks nodes that expand into the nested subgraph. */
export type ParentNodeId =
  | "triage"
  | "gate1"
  | "archReview"
  | "gate2"
  | "commitAdr"
  | "codingSubgraph"
  | "gate3"
  | "evidencePack"
  | "gate4"
  | "completed"
  | "halted";

export type SubNodeId =
  | "orchestrator"
  | "repoExplorer"
  | "implementationCoder"
  | "verifier"
  | "selfHeal"
  | "shellGate"
  | "scopeGuard"
  | "subgraphExit";

export interface NodeMeta {
  id: ParentNodeId | SubNodeId;
  parent: ParentNodeId | "subgraph" | "parent";
  title: string;
  layer: StackLayer;
  description: string;
  graph: "parent" | "subgraph" | "root";
}

/** Ordered parent graph — the canvas renders these in two columns. */
export const PARENT_NODE_ORDER: ParentNodeId[] = [
  "triage",
  "gate1",
  "archReview",
  "gate2",
  "commitAdr",
  "codingSubgraph",
  "gate3",
  "evidencePack",
  "gate4",
  "completed",
];

export const SUB_NODE_ORDER: SubNodeId[] = [
  "orchestrator",
  "repoExplorer",
  "implementationCoder",
  "verifier",
  "selfHeal",
  "shellGate",
  "scopeGuard",
  "subgraphExit",
];

export const NODE_META: Record<ParentNodeId | SubNodeId, NodeMeta> = {
  triage: {
    id: "triage",
    parent: "parent",
    title: "Scope & Risk Triage",
    layer: "langchain",
    description: "Zod-classified change type, risk tier and four boolean risk triggers.",
    graph: "parent",
  },
  gate1: {
    id: "gate1",
    parent: "parent",
    title: "Gate 1 · App Owner",
    layer: "langgraph",
    description: "interrupt() — the App Owner confirms or overrides the routed path.",
    graph: "parent",
  },
  archReview: {
    id: "archReview",
    parent: "parent",
    title: "Architecture & Threat Review",
    layer: "deepagents",
    description: "Privacy, Security and Infra sub-agents draft the gap report and ADR-0042.",
    graph: "parent",
  },
  gate2: {
    id: "gate2",
    parent: "parent",
    title: "Gate 2 · Architect + InfoSec",
    layer: "langgraph",
    description: "interrupt() — approve, request remediation or grant a risk exception.",
    graph: "parent",
  },
  commitAdr: {
    id: "commitAdr",
    parent: "parent",
    title: "Commit Approved ADR",
    layer: "langgraph",
    description: "Writes ADR-0042.md to /docs/adr/ and links the commit SHA into state.",
    graph: "parent",
  },
  codingSubgraph: {
    id: "codingSubgraph",
    parent: "parent",
    title: "Delegated Coding Subgraph",
    layer: "deepagents",
    description: "Nested StateGraph: plan, explore, implement, verify and scope-guard.",
    graph: "parent",
  },
  gate3: {
    id: "gate3",
    parent: "parent",
    title: "Gate 3 · Tech Lead",
    layer: "langgraph",
    description: "interrupt() — merge authority over the verified diff and SAST evidence.",
    graph: "parent",
  },
  evidencePack: {
    id: "evidencePack",
    parent: "parent",
    title: "Release Evidence Packager",
    layer: "deepagents",
    description: "Bundles ADR, diff SHA, gate approvers and trace URL into CHG0094812.",
    graph: "parent",
  },
  gate4: {
    id: "gate4",
    parent: "parent",
    title: "Gate 4 · CAB",
    layer: "langgraph",
    description: "interrupt() — the Change Advisory Board authorises production deployment.",
    graph: "parent",
  },
  completed: {
    id: "completed",
    parent: "parent",
    title: "Deployed & Attested",
    layer: "langsmith",
    description: "Run sealed, trace archived and the change record closed.",
    graph: "parent",
  },
  halted: {
    id: "halted",
    parent: "parent",
    title: "Halted",
    layer: "langgraph",
    description: "A reviewer halted the run; the checkpoint keeps the audit trail intact.",
    graph: "parent",
  },
  orchestrator: {
    id: "orchestrator",
    parent: "subgraph",
    title: "Lead Coding Orchestrator",
    layer: "deepagents",
    description: "write_todos plan seeded from the approved ADR + gap report.",
    graph: "subgraph",
  },
  repoExplorer: {
    id: "repoExplorer",
    parent: "subgraph",
    title: "RepoExplorer",
    layer: "deepagents",
    description: "AST + dependency scan returning a compressed context summary.",
    graph: "subgraph",
  },
  implementationCoder: {
    id: "implementationCoder",
    parent: "subgraph",
    title: "Implementation Coder",
    layer: "deepagents",
    description: "Produces the unified git diff and unit tests that honour the ADR.",
    graph: "subgraph",
  },
  verifier: {
    id: "verifier",
    parent: "subgraph",
    title: "Test · Lint · SAST Verifier",
    layer: "deepagents",
    description: "Runs checks inside LangSmith Sandboxes and reports evidence.",
    graph: "subgraph",
  },
  selfHeal: {
    id: "selfHeal",
    parent: "subgraph",
    title: "Self-Healing Reflection",
    layer: "deepagents",
    description: "Feeds the failing stack trace back to the coder, then re-verifies.",
    graph: "subgraph",
  },
  shellGate: {
    id: "shellGate",
    parent: "subgraph",
    title: "ShellGate · interrupt()",
    layer: "langgraph",
    description: "Nested interrupt() before a mutating command runs in the sandbox.",
    graph: "subgraph",
  },
  scopeGuard: {
    id: "scopeGuard",
    parent: "subgraph",
    title: "ScopeGuard",
    layer: "langchain",
    description: "Inspects the diff for out-of-scope auth/schema/integration changes.",
    graph: "subgraph",
  },
  subgraphExit: {
    id: "subgraphExit",
    parent: "subgraph",
    title: "Subgraph Exit",
    layer: "langgraph",
    description: "Returns verified artifacts and the parent graph continues.",
    graph: "subgraph",
  },
};

export type NodeRunState = "idle" | "active" | "complete" | "skipped" | "waiting" | "failed";

export type StreamKind =
  | "reasoning"
  | "tool"
  | "filesystem"
  | "todo"
  | "diff"
  | "test"
  | "gate"
  | "system"
  | "subagent"
  | "trace";

export interface StreamEntry {
  id: string;
  seq: number;
  at: number;
  kind: StreamKind;
  layer: StackLayer;
  nodeId: ParentNodeId | SubNodeId | "run";
  actor: string;
  title: string;
  body?: string;
  code?: { language: string; content: string; filename?: string };
  tone?: "neutral" | "success" | "warn" | "danger" | "accent";
  meta?: Record<string, string | number | boolean>;
}

export interface TocItem {
  id: string;
  label: string;
  status: "todo" | "in_progress" | "done" | "blocked";
  owner: string;
}

export interface VfsFile {
  path: string;
  language: string;
  title: string;
  kind: "adr" | "gap-report" | "diff" | "change-request" | "evidence" | "sdd" | "test" | "sast" | "schema";
  content: string;
  createdAt: number;
  revision: number;
  sha: string;
}

export interface ApprovalRecord {
  gate: GateId;
  reviewer: string;
  decision: GateDecision;
  notes: string;
  at: number;
  /** Wall-clock ordering for the evidence pack. */
  label: string;
}

export interface GapFinding {
  id: string;
  agent: "Privacy" | "Security" | "Infra";
  severity: "BLOCKER" | "HIGH" | "MEDIUM" | "LOW";
  control: string;
  finding: string;
  remediation: string;
  status: "open" | "remediated" | "accepted";
}

export interface AdrDraft {
  id: string;
  title: string;
  status: "Draft" | "Accepted" | "Accepted with exception";
  revision: number;
  markdown: string;
  commitSha: string | null;
  commitMessage: string | null;
}

export interface VerificationEvidence {
  command: string;
  status: "pass" | "fail";
  summary: string;
  output: string;
  attempt: number;
  durationMs: number;
}

export interface ChangeRecord {
  number: string;
  state: "draft" | "submitted" | "approved" | "rejected";
  shortDescription: string;
  evidence: Record<string, string>;
  markdown: string;
}

export interface DiffArtifact {
  filename: string;
  patch: string;
  additions: number;
  deletions: number;
  files: string[];
  attempt: number;
}

export interface TraceSpanRecord {
  id: string;
  parentId: string | null;
  name: string;
  runType: "chain" | "graph" | "tool" | "llm" | "subagent";
  layer: StackLayer;
  startOffsetMs: number;
  latencyMs: number;
  status: "running" | "success" | "error" | "awaiting_human";
  tokensIn: number;
  tokensOut: number;
  model: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  nodeId?: ParentNodeId | SubNodeId;
  gate?: GateId;
}

/** Shape of the visualised `SdlcGraphState` (the real Annotation channels mirror these keys). */
export interface SdlcGraphState {
  runId: string;
  ticket: ScenarioInput;
  classifiedChangeType: ChangeType;
  riskTier: RiskTier;
  riskTriggers: RiskTriggers;
  routingDecision: "FULL_GOVERNANCE" | "FAST_TRACK" | "ESCALATED" | "PENDING";
  escalationReason: string | null;
  revisionCount: number;
  gapFindings: GapFinding[];
  adr: AdrDraft | null;
  diff: DiffArtifact | null;
  verifications: VerificationEvidence[];
  todos: TocItem[];
  approvals: ApprovalRecord[];
  changeRecord: ChangeRecord | null;
  vfs: Record<string, string>;
  sandboxCommands: string[];
  traceUrl: string;
  threadId: string;
  createdAt: number;
  selfHealing: boolean;
}

export interface CheckpointSnapshot {
  checkpointId: string;
  step: number;
  next: string[];
  label: string;
  nodeId: ParentNodeId | SubNodeId | "__start__" | null;
  at: number;
  state: SdlcGraphState;
  /** Node states as of that checkpoint, so time travel restores the canvas too. */
  nodeStates: Record<string, NodeRunState>;
  skippedNodes: Array<ParentNodeId | SubNodeId>;
  completedNodes: Array<ParentNodeId | SubNodeId>;
  writes: string[];
}

export interface GatePayload {
  gate: GateId;
  interruptValue: Record<string, unknown>;
  options: Array<{
    decision: GateDecision;
    label: string;
    description: string;
    tone: "mint" | "sun" | "clay" | "neutral";
    requiresNotes: boolean;
  }>;
}

export interface PendingInterrupt {
  gate: GateId;
  payload: GatePayload;
  raisedAt: number;
  nodeId: ParentNodeId | SubNodeId;
  /** Checkpoint the interrupt is attached to, for the drawer's resume hint. */
  checkpointId: string;
}

export interface ModelEndpointConfig {
  mode: "simulation" | "live";
  /**
   * `proxy` sends the call through this app's same-origin route (keeps the key off any
   * third-party CORS path). `direct` calls Gemini from the browser, which is the only
   * transport that works when the server itself has no outbound internet access.
   */
  transport: "proxy" | "direct";
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Independent endpoint for delegated coding sub-agents. */
  subagentBaseUrl: string;
  subagentModel: string;
  temperature: number;
}

export type SimulationStatus = "idle" | "running" | "awaiting_human" | "complete" | "halted";

export interface SimulationSnapshot {
  scenario: ScenarioDefinition;
  status: SimulationStatus;
  state: SdlcGraphState;
  nodeStates: Record<string, NodeRunState>;
  skippedNodes: Array<ParentNodeId | SubNodeId>;
  completedNodes: Array<ParentNodeId | SubNodeId>;
  activeNodeId: ParentNodeId | SubNodeId | null;
  pending: PendingInterrupt | null;
  checkpoints: CheckpointSnapshot[];
  stream: StreamEntry[];
  spans: TraceSpanRecord[];
  step: number;
  interruptCount: number;
  resumedAt: number | null;
  vfsFiles: VfsFile[];
  /** Nodes queued for execution, i.e. the checkpoint's `next` channel. */
  nextNodes: string[];
}

export const DEFAULT_MODEL_ENDPOINT: ModelEndpointConfig = {
  mode: "simulation",
  transport: "proxy",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  model: "gemini-2.5-flash",
  apiKey: "",
  subagentBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
  subagentModel: "gemini-2.5-flash",
  temperature: 0.2,
};

export const SIM_LIVE_MODEL_SUGGESTIONS = [
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
];
