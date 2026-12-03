/**
 * The seven SDLC phases RADOF-Ai tracks for every project.
 *
 * The model follows IBM's "What is the software development life cycle (SDLC)?"
 * (https://www.ibm.com/think/topics/sdlc): Planning, Analysis, Design, Coding,
 * Testing, Deployment, Maintenance — each with its own activities and deliverable.
 *
 * This module is pure: the dashboard, the CEO console and the seed backfill all read
 * the same catalogue, and nothing here touches a database or a provider.
 */

import type { VerificationVerdict } from "./verification/verdict";

export type GateEvidenceKind =
  | "sdlc_artifact"
  | "project_report"
  | "rasq_verdict"
  | "traceability"
  | "human";

export type GateCriterionMode = "deterministic" | "advisory-model" | "human";
export type GateBlockingSeverity = "blocking" | "advisory";

/** Stored on each SDLC_PHASES entry; no DB, provider, clock, or network value. */
export type PhaseCriterion = {
  /** Stable, phase-scoped identifier. */
  id: string;
  /** Human-readable criterion. */
  text: string;
  evidenceKind: GateEvidenceKind;
  mode: GateCriterionMode;
  severity: GateBlockingSeverity;
  /** All seven verdicts are accounted for; empty means not verdict-scoped. */
  blockingVerdicts: readonly VerificationVerdict[];
  /** Only deterministic/RASQ blocks may be covered by recorded human risk acceptance. */
  requiresHumanRiskAcceptance: boolean;
};

/** All seven verdicts must be explicit; there is no default-allow branch. */
export const GATE_VERDICTS: readonly VerificationVerdict[] = [
  "not-configured",
  "unlinked",
  "absent",
  "verified",
  "failed",
  "inconclusive",
  "stale",
];

const commonPhaseCriteria = (phase: string): PhaseCriterion[] => [
  {
    id: `${phase}.verification-verdict`,
    text: "The phase RADOF/RASQ verdict is Verified, or the blocking verdict has an applicable recorded human risk acceptance.",
    evidenceKind: "rasq_verdict",
    mode: "deterministic",
    severity: "blocking",
    blockingVerdicts: GATE_VERDICTS,
    requiresHumanRiskAcceptance: true,
  },
  {
    id: `${phase}.staff-decision`,
    text: "An authenticated, role-checked human decision is recorded for this exact project, phase, and evidence digest.",
    evidenceKind: "human",
    mode: "human",
    severity: "blocking",
    blockingVerdicts: [],
    requiresHumanRiskAcceptance: false,
  },
  {
    id: `${phase}.advisory-review`,
    text: "Any advisory review is clearly labeled and provenance-bound; it never substitutes for evidence or a human decision.",
    evidenceKind: "traceability",
    mode: "advisory-model",
    severity: "advisory",
    blockingVerdicts: [],
    requiresHumanRiskAcceptance: false,
  },
];

const deliverableCriterion = (phase: string): PhaseCriterion => ({
  id: `${phase}.deliverable-published`,
  text: "A same-phase SDLC artifact is published with matching content hash, byte length, version, path, and project report provenance.",
  evidenceKind: "sdlc_artifact",
  mode: "deterministic",
  severity: "blocking",
  blockingVerdicts: [],
  requiresHumanRiskAcceptance: false,
});

const executionTraceabilityCriterion = (): PhaseCriterion => ({
  id: "testing.execution-traceability",
  text: "The latest verification snapshot contains at least one real Playwright or desktop execution run; mocks and dry runs alone are insufficient.",
  evidenceKind: "traceability",
  mode: "deterministic",
  severity: "blocking",
  blockingVerdicts: [],
  requiresHumanRiskAcceptance: false,
});

export const SDLC_PHASES = [
  {
    key: "planning",
    position: 1,
    name: "Planning",
    goal: "Establish the scope, goals and constraints of the project.",
    deliverable: "Initial project plan",
    activities: [
      "Agree the problem the software solves and who uses it",
      "Set scope, budget and timeline with the sponsor",
      "Name what the project explicitly will not do",
    ],
    criteria: [...commonPhaseCriteria("planning"), deliverableCriterion("planning")],
    reviewFocus: "Is the scope small enough to deliver, and does the plan name its risks?",
  },
  {
    key: "analysis",
    position: 2,
    name: "Analysis",
    goal: "Turn the plan into detailed, reviewable requirements.",
    deliverable: "Requirement documentation",
    activities: [
      "Gather functional and technical requirements",
      "Check feasibility and dependencies on other systems",
      "Confirm compliance and security requirements",
    ],
    criteria: [...commonPhaseCriteria("analysis"), deliverableCriterion("analysis")],
    reviewFocus: "Are the requirements complete, testable and agreed by the sponsor?",
  },
  {
    key: "design",
    position: 3,
    name: "Design",
    goal: "Define the architecture, interfaces and data model.",
    deliverable: "Software design document",
    activities: [
      "Outline navigation, interfaces and data design",
      "Threat-model the risky parts of the solution",
      "Choose modules and integration points",
    ],
    criteria: [...commonPhaseCriteria("design"), deliverableCriterion("design")],
    reviewFocus: "Does the design meet the requirements without adding unnecessary parts?",
  },
  {
    key: "coding",
    position: 4,
    name: "Coding",
    goal: "Build the software the design describes.",
    deliverable: "Functional software prototype",
    activities: [
      "Split the design into discrete coding tasks",
      "Implement, review and document the changes",
      "Keep the board honest about blocked work",
    ],
    criteria: [...commonPhaseCriteria("coding"), deliverableCriterion("coding")],
    reviewFocus: "Is the code complete against the design, and is anything silently blocked?",
  },
  {
    key: "testing",
    position: 5,
    name: "Testing",
    goal: "Prove the build works and remove defects before release.",
    deliverable: "Refined, optimised software",
    activities: [
      "Run functional, regression and accessibility checks",
      "Fix and retest the defects found",
      "Record what was tested and what was not",
    ],
    criteria: [...commonPhaseCriteria("testing"), deliverableCriterion("testing"), executionTraceabilityCriterion()],
    reviewFocus: "Do the test results support a release decision, and who signs it off?",
  },
  {
    key: "deployment",
    position: 6,
    name: "Deployment",
    goal: "Release the software into production with a safe rollback.",
    deliverable: "Software available to end users",
    activities: [
      "Prepare the release and cut-over runbook",
      "Agree the rollback and support plan",
      "Ship to production and watch the first hours",
    ],
    criteria: [...commonPhaseCriteria("deployment"), deliverableCriterion("deployment")],
    reviewFocus: "Is the release reversible, observed and communicated to its users?",
  },
  {
    key: "maintenance",
    position: 7,
    name: "Maintenance",
    goal: "Keep the software healthy after it ships.",
    deliverable: "Updated and optimised code",
    activities: [
      "Triage incidents, patches and small improvements",
      "Track cost, performance and reliability",
      "Feed regressions back into the roadmap",
    ],
    criteria: [...commonPhaseCriteria("maintenance"), deliverableCriterion("maintenance")],
    reviewFocus: "Are the fixes reaching production, and is the cost of ownership known?",
  },
] as const;

export type SdlcPhaseKey = (typeof SDLC_PHASES)[number]["key"];

export const SDLC_PHASE_KEYS: SdlcPhaseKey[] = SDLC_PHASES.map((phase) => phase.key);

export type PhaseStatus = "pending" | "in_progress" | "review" | "completed";

export const PHASE_STATUSES: PhaseStatus[] = ["pending", "in_progress", "review", "completed"];

export const PHASE_STATUS_LABEL: Record<PhaseStatus, string> = {
  pending: "Not started",
  in_progress: "In progress",
  review: "In review",
  completed: "Completed",
};

export const isSdlcPhaseKey = (value: unknown): value is SdlcPhaseKey =>
  typeof value === "string" && (SDLC_PHASE_KEYS as string[]).includes(value);

export const isPhaseStatus = (value: unknown): value is PhaseStatus =>
  typeof value === "string" && (PHASE_STATUSES as string[]).includes(value);

export const phaseMeta = (key: SdlcPhaseKey) => SDLC_PHASES.find((phase) => phase.key === key) ?? SDLC_PHASES[0];

/** The next phase in the lifecycle, or null at Maintenance. */
export function nextPhaseKey(key: SdlcPhaseKey): SdlcPhaseKey | null {
  const index = SDLC_PHASE_KEYS.indexOf(key);
  return index >= 0 && index < SDLC_PHASE_KEYS.length - 1 ? SDLC_PHASE_KEYS[index + 1] : null;
}

/**
 * A sensible starting plan for a project that already has delivery progress:
 * the phases the work has passed are complete, the next one is in progress and
 * the rest have not started.
 */
export function defaultPhasePlan(progress: number): PhaseStatus[] {
  const delivered = Math.min(SDLC_PHASES.length, Math.max(0, Math.floor((progress / 100) * SDLC_PHASES.length)));
  return SDLC_PHASES.map((_, index) => {
    if (index < delivered) return "completed";
    if (index === delivered && delivered < SDLC_PHASES.length) return "in_progress";
    return "pending";
  });
}

/** Share of the seven phases that are complete, 0–100. */
export function phaseProgress(statuses: PhaseStatus[]): number {
  if (!statuses.length) return 0;
  return Math.round((statuses.filter((status) => status === "completed").length / SDLC_PHASES.length) * 100);
}

/** The phase the project is working on now, or null when all seven are complete. */
export function currentPhaseKey(statuses: PhaseStatus[]): SdlcPhaseKey | null {
  for (let index = 0; index < SDLC_PHASES.length; index++) {
    if (statuses[index] !== "completed") return SDLC_PHASES[index].key;
  }
  return null;
}

/** Plain-language summary of the lifecycle for chat grounding and reports. */
export function phaseStatusSummary(statuses: PhaseStatus[]): string {
  const completed = statuses.filter((status) => status === "completed").length;
  const current = currentPhaseKey(statuses);
  if (statuses.length < SDLC_PHASES.length) return "Lifecycle not planned yet";
  if (!current) return `All 7 SDLC phases complete`;
  return `${completed} of 7 SDLC phases complete; ${phaseMeta(current).name} is in progress`;
}

/* ---------- deterministic reviews and reports (the local fallback) ---------- */

/** Everything the local review/report builders need. No database types, so it stays pure. */
export interface PhaseFacts {
  name: string;
  code: string;
  summary: string;
  startDate: string;
  dueDate: string;
  progress: number;
  expected: number;
  daysLeft: number;
  priorityLabel: string;
  kind: string;
  leadName: string;
  teamNames: string[];
  tasks: { title: string; status: string }[];
}

const bullets = (items: readonly string[], fallback: string): string =>
  (items.length ? items : [fallback]).map((item) => `- ${item}`).join("\n");

const doneTasks = (facts: PhaseFacts) => facts.tasks.filter((task) => task.status === "done");
const openTasks = (facts: PhaseFacts) => facts.tasks.filter((task) => task.status !== "done");
const blockedTasks = (facts: PhaseFacts) => facts.tasks.filter((task) => task.status === "blocked");

function varianceCopy(facts: PhaseFacts): string {
  const gap = facts.expected - facts.progress;
  if (facts.daysLeft < 0) return `${Math.abs(facts.daysLeft)} days past the deadline`;
  if (gap > 25) return `well behind plan (${gap} points under the expected pace)`;
  if (gap > 10) return `slipping against the plan (${gap} points under the expected pace)`;
  if (gap < -10) return "ahead of plan";
  return "in step with the plan";
}

/** The deterministic phase review: a decision, findings, risks and follow-ups. */
export function localPhaseReview(facts: PhaseFacts, key: SdlcPhaseKey): { summary: string; body: string } {
  const meta = phaseMeta(key);
  const blocked = blockedTasks(facts);
  const done = doneTasks(facts);
  const open = openTasks(facts);
  const team = facts.teamNames.length ? facts.teamNames.join(", ") : "nobody assigned yet";
  const decision =
    blocked.length > 0
      ? `Hold: ${blocked.length} blocked ${blocked.length === 1 ? "task is" : "tasks are"} stopping ${meta.name} from being signed off.`
      : facts.progress > 0
        ? `Proceed: the evidence on the board supports closing the ${meta.name.toLowerCase()} review.`
        : `Conditional: ${meta.name} has no delivery evidence yet, so the review is provisional.`;

  const summary = `${meta.name} review for ${facts.name} — ${decision.split(":")[0].toLowerCase()}, ${varianceCopy(facts)}.`;
  const body = [
    `Decision\n${decision}`,
    `Findings\n${bullets(
      [
        `${done.length} of ${facts.tasks.length} tasks done, ${open.length} still open${blocked.length ? `, ${blocked.length} blocked` : ""}.`,
        `${facts.progress}% delivered against ${facts.expected}% expected by today.`,
        `Team: ${team}; lead ${facts.leadName}.`,
      ],
      "No task records have been added to this project yet.",
    )}`,
    `Risks\n${bullets(
      [
        ...blocked.map((task) => `Blocked: ${task.title}.`),
        ...(facts.daysLeft < 0 ? [`Deadline passed on ${facts.dueDate}.`] : []),
        ...(facts.teamNames.length === 0 ? ["Nobody is staffed on this project."] : []),
      ],
      "No risk stands out from the task records.",
    )}`,
    `Review focus\n${meta.reviewFocus}`,
    `Follow-ups\n${bullets(
      [
        blocked.length ? `Unblock ${blocked[0].title} before the next review.` : `Keep ${open.length} open ${open.length === 1 ? "task" : "tasks"} moving.`,
        `Confirm the ${meta.deliverable.toLowerCase()} is stored with the project.`,
      ],
      `Agree the ${meta.deliverable.toLowerCase()} with the lead.`,
    )}`,
  ].join("\n\n");
  return { summary, body };
}

/** The deterministic phase report: what the phase covers and the evidence behind it. */
export function localPhaseReport(facts: PhaseFacts, key: SdlcPhaseKey): { summary: string; body: string } {
  const meta = phaseMeta(key);
  const next = nextPhaseKey(key);
  const done = doneTasks(facts);
  const blocked = blockedTasks(facts);
  const summary = `${meta.name} report for ${facts.name} (${facts.code}) — phase ${meta.position} of 7.`;
  const body = [
    `Phase\n${meta.position} of 7 — ${meta.name}. ${meta.goal}`,
    `Activities\n${bullets(meta.activities, "No activities recorded.")}`,
    `Deliverable\n${meta.deliverable}.`,
    `Evidence from the board\n${bullets(
      [
        `${facts.progress}% delivered against ${facts.expected}% expected, ${varianceCopy(facts)}.`,
        `${done.length} tasks done${blocked.length ? `, ${blocked.length} blocked` : ""}.`,
        `Deadline ${facts.dueDate}, ${facts.daysLeft >= 0 ? `${facts.daysLeft} days left` : `${Math.abs(facts.daysLeft)} days overdue`}.`,
      ],
      "No tasks recorded yet.",
    )}`,
    `Owner and team\nLead ${facts.leadName}; ${facts.teamNames.length ? facts.teamNames.join(", ") : "no staff assigned"}.`,
    `Next phase\n${next ? `${phaseMeta(next).name} — ${phaseMeta(next).deliverable}.` : "None: Maintenance is the final phase."}`,
  ].join("\n\n");
  return { summary, body };
}
