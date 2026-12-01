/**
 * The five key project management styles RADOF-Ai simulates.
 *
 * Every project still carries the same seven SDLC phases (see `src/lib/sdlc.ts`).
 * The style is an overlay: it says how those phases are grouped into stages, which
 * gates sign them off, which ceremonies run and which board management reads. Keeping
 * the phases shared means the dashboard, chat grounding and reviews never fork per
 * style, while the management dashboard can show the real differences between them.
 *
 * This module is pure: no database and no provider access.
 */
import type { SdlcPhaseKey } from "./sdlc";

export const MANAGEMENT_STYLES = ["prince2", "waterfall", "agile", "hybrid", "kanban"] as const;

export type ManagementStyleKey = (typeof MANAGEMENT_STYLES)[number];

export const MANAGEMENT_STYLE_LABEL: Record<ManagementStyleKey, string> = {
  prince2: "PRINCE2",
  waterfall: "PMBOK / Traditional Waterfall",
  agile: "Agile / Scrum",
  hybrid: "Hybrid of Waterfall + Agile",
  kanban: "Lean / Kanban",
};

/** One stage of a style: the SDLC phases it covers and the gate that closes it. */
export interface StyleStage {
  name: string;
  summary: string;
  phases: SdlcPhaseKey[];
  gate: string;
}

/** Which visualisation the management dashboard shows for a style. */
export type StyleVisualization = "gantt" | "scrum" | "kanban" | "hybrid";

export interface ManagementStyleMeta {
  key: ManagementStyleKey;
  name: string;
  short: string;
  tagline: string;
  summary: string;
  /** The trade-off the style optimises for. */
  optimizes: string;
  /** Who signs the gates off. */
  governance: string;
  cadence: string;
  ceremonies: string[];
  artifacts: string[];
  /** A worked example management can copy when opening a project in this style. */
  example: { name: string; summary: string };
  /** Six or seven stages that together cover all seven SDLC phases. */
  stages: StyleStage[];
  visualization: StyleVisualization;
  /** Work-in-progress limits used by the Kanban board for this style. */
  wip: { in_progress: number; review: number };
  /** Chip tone used consistently across the UI. */
  tone: "lake" | "neutral" | "mint" | "plum" | "sun";
}

export const MANAGEMENT_STYLE_META: Record<ManagementStyleKey, ManagementStyleMeta> = {
  prince2: {
    key: "prince2",
    name: "PRINCE2",
    short: "PRINCE2",
    tagline: "Stage-gated delivery with a business case at every boundary",
    summary:
      "PRINCE2 is product- and stage-based: the project is cut into stages, each closed by a boundary assessment against a business case, plans and tolerances. A project board owns the gates, so management controls scope by approving each stage rather than each task.",
    optimizes: "Control and accountability for work that needs an audit trail.",
    governance: "Project board signs each stage boundary",
    cadence: "Stage boundaries, highlight reports and exception reports",
    ceremonies: [
      "Project board at each stage boundary",
      "Highlight report to the board",
      "Exception report when a tolerance is breached",
      "Stage-end assessment",
    ],
    artifacts: ["Business case", "Project initiation document (PID)", "Stage plan", "Highlight report", "Lessons log"],
    example: {
      name: "Payments provider switch",
      summary: "Stage-gated migration with a business case reviewed at every stage boundary.",
    },
    stages: [
      { name: "Starting up a project", summary: "Is the project worth initiating at all?", phases: ["planning"], gate: "Mandate and outline business case approved" },
      { name: "Initiating a project", summary: "Baseline the plan, tolerances and controls.", phases: ["analysis"], gate: "PID, stage plan and tolerances baselined" },
      { name: "Product delivery — design", summary: "Design work package accepted by the board.", phases: ["design"], gate: "Design authority sign-off" },
      { name: "Product delivery — build", summary: "Build against the accepted work packages.", phases: ["coding"], gate: "Work packages accepted as complete" },
      { name: "Stage boundary — assurance", summary: "Test evidence reviewed at the stage end.", phases: ["testing"], gate: "Stage-end assessment and QA exit met" },
      { name: "Closing a project", summary: "Release, handover and benefits review.", phases: ["deployment", "maintenance"], gate: "Project closure and benefits review" },
    ],
    visualization: "gantt",
    wip: { in_progress: 5, review: 3 },
    tone: "lake",
  },
  waterfall: {
    key: "waterfall",
    name: "PMBOK / Traditional Waterfall",
    short: "Waterfall",
    tagline: "Sequential phases, fixed scope, one sign-off before the next starts",
    summary:
      "The PMBOK-flavoured waterfall run one phase after another: requirements baseline, design baseline, build, test, release, operate. Nothing starts before the previous baseline is signed, which makes the plan predictable but expensive to change.",
    optimizes: "Predictability and complete documentation for fixed scope.",
    governance: "Sponsor signs each phase baseline",
    cadence: "Phase gates, change control board, monthly status report",
    ceremonies: ["Phase gate review", "Change control board", "Weekly progress meeting", "Post-implementation review"],
    artifacts: ["Requirements specification", "Work breakdown structure (WBS)", "Design document", "Test plan", "Change requests"],
    example: {
      name: "Year-end regulatory report",
      summary: "Fixed scope, sequential sign-offs and one controlled release window.",
    },
    stages: [
      { name: "Requirements", summary: "Plan the project and baseline the requirements.", phases: ["planning", "analysis"], gate: "Requirements baseline signed" },
      { name: "Design", summary: "Architecture, interfaces and data model.", phases: ["design"], gate: "Design baseline and WBS approved" },
      { name: "Build", summary: "Code against the frozen design.", phases: ["coding"], gate: "Code complete against design" },
      { name: "Test", summary: "System, regression and user acceptance testing.", phases: ["testing"], gate: "Test exit criteria met" },
      { name: "Deploy", summary: "Cut over in a controlled release window.", phases: ["deployment"], gate: "Release approval and cut-over" },
      { name: "Operate and maintain", summary: "Hand over to support and measure benefits.", phases: ["maintenance"], gate: "Handover to support accepted" },
    ],
    visualization: "gantt",
    wip: { in_progress: 5, review: 3 },
    tone: "neutral",
  },
  agile: {
    key: "agile",
    name: "Agile / Scrum",
    short: "Scrum",
    tagline: "Fixed-length sprints against a ranked backlog",
    summary:
      "Agile/Scrum delivers a usable increment every sprint. The product owner ranks the backlog, the team pulls work into a sprint, and the review plus retrospective decide what happens next. Scope is re-planned every sprint instead of baselined once.",
    optimizes: "Early value and fast feedback over a complete up-front plan.",
    governance: "Product owner accepts each increment",
    cadence: "Two-week sprints, daily stand-up, review and retrospective",
    ceremonies: ["Sprint planning", "Daily stand-up", "Sprint review", "Retrospective", "Backlog refinement"],
    artifacts: ["Product backlog", "Sprint backlog", "Burndown chart", "Definition of done", "Increment"],
    example: {
      name: "Customer portal relaunch",
      summary: "Two-week sprints against a ranked backlog, released every sprint.",
    },
    stages: [
      { name: "Vision and backlog", summary: "Product goal, ranked backlog, release slices.", phases: ["planning"], gate: "Product goal and ranked backlog agreed" },
      { name: "Refinement and spikes", summary: "Detail the top of the backlog until it is ready.", phases: ["analysis"], gate: "Definition of ready met" },
      { name: "Sprint delivery", summary: "Design and build inside the sprint.", phases: ["design", "coding"], gate: "Increment meets the definition of done" },
      { name: "Sprint review and QA", summary: "Demo, test and update the backlog.", phases: ["testing"], gate: "Increment accepted and backlog updated" },
      { name: "Release", summary: "Ship the increment behind flags.", phases: ["deployment"], gate: "Increment released and observed" },
      { name: "Retro and hardening", summary: "Improve the system and pay down debt.", phases: ["maintenance"], gate: "Retro actions owned and scheduled" },
    ],
    visualization: "scrum",
    wip: { in_progress: 4, review: 3 },
    tone: "mint",
  },
  hybrid: {
    key: "hybrid",
    name: "Hybrid of Waterfall + Agile",
    short: "Hybrid",
    tagline: "Waterfall gates around an agile delivery engine",
    summary:
      "Hybrid keeps the compliance-heavy gates of waterfall — business case, requirements baseline, design authority, UAT — but runs the build as sprints so the team can still respond to change. Management sees a stage-gated timeline with a live sprint board underneath.",
    optimizes: "Regulatory control without freezing the delivery team.",
    governance: "Stage gate board plus product owner acceptance",
    cadence: "Gated stages outside, two-week sprints inside",
    ceremonies: ["Gate review", "Sprint planning", "Daily stand-up", "UAT sign-off", "Release readiness review"],
    artifacts: ["Business case", "Requirements baseline", "Sprint backlog", "UAT evidence", "Release runbook"],
    example: {
      name: "Warehouse data migration",
      summary: "Fixed compliance gates around sprints that deliver the migration.",
    },
    stages: [
      { name: "Discovery and business case", summary: "Funding, scope and compliance envelope.", phases: ["planning"], gate: "Business case and funding gate" },
      { name: "Requirements baseline", summary: "Fix the regulated requirements, rank the rest.", phases: ["analysis"], gate: "Signed requirements baseline" },
      { name: "Architecture gate", summary: "Design authority signs the target architecture.", phases: ["design"], gate: "Design authority approval" },
      { name: "Agile delivery sprints", summary: "Build in sprints against the baseline.", phases: ["coding"], gate: "Definition of done met per sprint" },
      { name: "System test and UAT", summary: "Formal verification with business sign-off.", phases: ["testing"], gate: "UAT sign-off" },
      { name: "Release and steady state", summary: "Controlled release, then support.", phases: ["deployment", "maintenance"], gate: "Release gate and support handover" },
    ],
    visualization: "hybrid",
    wip: { in_progress: 3, review: 2 },
    tone: "plum",
  },
  kanban: {
    key: "kanban",
    name: "Lean / Kanban",
    short: "Kanban",
    tagline: "Pull-based flow with work-in-progress limits",
    summary:
      "Lean/Kanban manages the flow of work rather than the phases: a visible board with explicit work-in-progress limits, a pull signal when a column has room, and cycle time as the health measure. Nothing is planned far ahead; throughput is.",
    optimizes: "Throughput and short cycle time over forecast certainty.",
    governance: "Flow manager reviews WIP limits and cycle time",
    cadence: "Continuous flow with a daily flow review",
    ceremonies: ["Daily flow review", "Replenishment meeting", "Cycle-time review", "Kaizen session"],
    artifacts: ["Kanban board", "WIP policy", "Cycle-time chart", "Cumulative flow diagram", "Service-level expectation"],
    example: {
      name: "Support triage flow",
      summary: "One WIP-limited board, pull-based, managed by cycle time.",
    },
    stages: [
      { name: "Intake and options", summary: "Size and accept items into the flow.", phases: ["planning"], gate: "Item accepted into the flow" },
      { name: "Analysis flow", summary: "Analyse while respecting the WIP limit.", phases: ["analysis"], gate: "Ready for design, WIP limit respected" },
      { name: "Design flow", summary: "Design pulled only when build has room.", phases: ["design"], gate: "Design approved and pulled into build" },
      { name: "Build flow", summary: "Build in small, flowing batches.", phases: ["coding"], gate: "Cycle-time target met" },
      { name: "Verify flow", summary: "Verify before anything moves to release.", phases: ["testing"], gate: "Verification passed" },
      { name: "Release flow", summary: "Release continuously when ready.", phases: ["deployment"], gate: "Released to production" },
      { name: "Support flow", summary: "Keep the service flowing after release.", phases: ["maintenance"], gate: "Flow review and kaizen actions" },
    ],
    visualization: "kanban",
    wip: { in_progress: 3, review: 2 },
    tone: "sun",
  },
};

export const MANAGEMENT_STYLE_LIST: ManagementStyleMeta[] = MANAGEMENT_STYLES.map((key) => MANAGEMENT_STYLE_META[key]);

export const DEFAULT_MANAGEMENT_STYLE: ManagementStyleKey = "waterfall";

export const isManagementStyle = (value: unknown): value is ManagementStyleKey =>
  typeof value === "string" && (MANAGEMENT_STYLES as readonly string[]).includes(value);

/** Reads a stored style safely, defaulting to waterfall for rows that predate the field. */
export const normalizeManagementStyle = (value: unknown): ManagementStyleKey =>
  isManagementStyle(value) ? value : DEFAULT_MANAGEMENT_STYLE;

export const styleMeta = (style: ManagementStyleKey): ManagementStyleMeta => MANAGEMENT_STYLE_META[style];

/** The stage of a style that owns an SDLC phase. Every phase belongs to exactly one stage. */
export function stageForPhase(style: ManagementStyleKey, phase: SdlcPhaseKey): StyleStage {
  const meta = MANAGEMENT_STYLE_META[style];
  return meta.stages.find((stage) => stage.phases.includes(phase)) ?? meta.stages[0];
}

/** How many of the seven phases each style's stages cover — used by the guide and tests. */
export function stagesCoverAllPhases(style: ManagementStyleKey): boolean {
  const covered = new Set<string>();
  for (const stage of MANAGEMENT_STYLE_META[style].stages) for (const phase of stage.phases) covered.add(phase);
  return covered.size === 7;
}
