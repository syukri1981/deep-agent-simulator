/**
 * Delivery risk projection.
 *
 * Pure and deterministic: every number below is derived from records already stored on the
 * project (closed sprints, open points, blocked tasks, the age of the current SDLC gate and the
 * commitments those sprints missed). Nothing here reads the clock on its own — the caller passes
 * today — so the same records and the same day always produce the same projection, and the guide
 * can spell out the arithmetic exactly.
 *
 * A projection is not a recorded fact: the type carries its own inputs, weights and confidence so
 * the UI can show them next to every number, and a project with no closed sprint returns
 * `insufficient` instead of a guess.
 *
 * Finance is deliberately out of scope: this module knows nothing about budgets, cost or spend.
 */
import type { ProjectDTO } from "./types";

export type ProjectedRiskLevel = "low" | "moderate" | "high" | "critical";

/** Ordered low → critical, for comparing bands. */
export const RISK_LEVEL_ORDER: Record<ProjectedRiskLevel, number> = {
  low: 0,
  moderate: 1,
  high: 2,
  critical: 3,
};

export const RISK_LEVEL_LABEL: Record<ProjectedRiskLevel, string> = {
  low: "Low",
  moderate: "Moderate",
  high: "High",
  critical: "Critical",
};

/** The score bands. Documented in the guide and used by the notification threshold. */
export const RISK_BANDS: { level: ProjectedRiskLevel; from: number }[] = [
  { level: "critical", from: 75 },
  { level: "high", from: 50 },
  { level: "moderate", from: 25 },
  { level: "low", from: 0 },
];

/** Weights of the four signals. They sum to 1. */
export const RISK_WEIGHTS = { pace: 0.35, commitment: 0.25, blocked: 0.2, gate: 0.2 } as const;

/** How many closed sprints velocity is averaged over, and the P80 slowdown assumption. */
export const VELOCITY_SPRINTS = 3;
export const SLOWDOWN = 0.25;
const SPRINT_DAYS = 14;
const DAY = 86_400_000;

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const round1 = (value: number) => Math.round(value * 10) / 10;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export interface RiskFactor {
  key: "pace" | "commitment" | "blocked" | "gate";
  label: string;
  /** What was measured, in words, with the numbers already substituted. */
  input: string;
  weight: number;
  /** 0–100 before weighting. */
  score: number;
  /** weight × score, rounded to one decimal — this is what adds up to the risk score. */
  contribution: number;
}

export interface FinishWindow {
  /** Earliest projected finish day (P50). */
  from: string;
  /** Latest projected finish day (P80). */
  to: string;
  daysFrom: number;
  daysTo: number;
  sprintsFrom: number;
  sprintsTo: number;
}

export interface DeliveryProjection {
  projectId: number;
  /** `insufficient` projects nothing; every other field is null in that case. */
  kind: "projected" | "insufficient";
  /** Why a projection is impossible, in words. Empty when projected. */
  reason: string;
  level: ProjectedRiskLevel | null;
  /** Weighted 0–100 score; the bands above turn it into a level. */
  score: number | null;
  /** 0–100. Degrades with fewer closed sprints and missing signals. */
  confidence: number;
  confidenceLabel: "thin" | "fair" | "good";
  factors: RiskFactor[];
  /** Points completed per sprint, averaged over the closed sprints used. */
  velocity: number | null;
  /** The closed sprints behind the velocity figure, oldest → newest. */
  sprintsUsed: { sprintNumber: number; committedPoints: number; completedPoints: number }[];
  openPoints: number;
  blockedTasks: number;
  /** Commitments missed out of the sprints used. */
  missed: { count: number; of: number };
  currentGate: string | null;
  gateDays: number | null;
  /** Null when there is no open work left, or nothing can be projected. */
  window: FinishWindow | null;
  dueDate: string;
  /** Whole sprints the P50 finish sits past the due date; negative means early. */
  slipSprints: number | null;
  /** True when the window is not reachable by the due date at all. */
  pastDue: boolean | null;
  /** One-line arithmetic summary, repeated verbatim by the UI and the guide. */
  method: string;
}

const INSUFFICIENT = (projectId: number, reason: string): DeliveryProjection => ({
  projectId,
  kind: "insufficient",
  reason,
  level: null,
  score: null,
  confidence: 0,
  confidenceLabel: "thin",
  factors: [],
  velocity: null,
  sprintsUsed: [],
  openPoints: 0,
  blockedTasks: 0,
  missed: { count: 0, of: 0 },
  currentGate: null,
  gateDays: null,
  window: null,
  dueDate: "",
  slipSprints: null,
  pastDue: null,
  method: "",
});

export const RISK_METHOD =
  "velocity = mean(completed points of the last ≤3 closed sprints); " +
  "sprints to finish = open points ÷ velocity (P50) and open points ÷ (velocity × 0.75) (P80); " +
  "risk score = 0.35·pace + 0.25·commitment + 0.20·blocked + 0.20·gate, each signal 0–100; " +
  "bands: ≥75 critical, ≥50 high, ≥25 moderate, else low.";

/**
 * Projects the delivery outcome from records only. `today` is an ISO day (`YYYY-MM-DD`); pass it
 * from the caller so the result is reproducible and never depends on a render's clock.
 */
export function projectRisk(project: ProjectDTO, today: string): DeliveryProjection {
  const closed = project.sprints
    .filter((sprint) => sprint.status === "closed" && sprint.committedPoints > 0)
    .sort((a, b) => a.sprintNumber - b.sprintNumber);
  const used = closed.slice(-VELOCITY_SPRINTS);

  if (!used.length) {
    return {
      ...INSUFFICIENT(project.id, "No closed sprint is on record for this project, so there is no velocity to project from."),
      dueDate: project.dueDate,
      openPoints: project.tasks.filter((task) => task.status !== "done").reduce((sum, task) => sum + task.points, 0),
      blockedTasks: project.tasks.filter((task) => task.status === "blocked").length,
    };
  }

  const velocity = round1(used.reduce((sum, sprint) => sum + sprint.completedPoints, 0) / used.length);
  if (velocity <= 0) {
    return {
      ...INSUFFICIENT(project.id, `The last ${used.length} closed sprint${used.length === 1 ? "" : "s"} completed no points, so velocity is zero.`),
      dueDate: project.dueDate,
      openPoints: project.tasks.filter((task) => task.status !== "done").reduce((sum, task) => sum + task.points, 0),
      blockedTasks: project.tasks.filter((task) => task.status === "blocked").length,
    };
  }

  const openPoints = project.tasks.filter((task) => task.status !== "done").reduce((sum, task) => sum + task.points, 0);
  const blockedTasks = project.tasks.filter((task) => task.status === "blocked").length;
  const missedCount = used.filter((sprint) => sprint.completedPoints < sprint.committedPoints).length;

  const phase = project.phases.find((row) => row.phase === project.currentPhase) ?? null;
  const gateStamp = phase ? phase.updatedAt || phase.startedAt || null : null;
  const gateDays = gateStamp ? Math.max(0, Math.round((dayMs(today) - dayMs(gateStamp.slice(0, 10))) / DAY)) : null;
  const currentGate = phase ? phase.name : null;

  /* ---- finish window: P50 at recorded velocity, P80 at 25% slower ---- */
  const sprintsFrom = round1(openPoints / velocity);
  const sprintsTo = round1(openPoints / (velocity * (1 - SLOWDOWN)));
  let daysFrom = Math.ceil(sprintsFrom * SPRINT_DAYS);
  let daysTo = Math.ceil(sprintsTo * SPRINT_DAYS);
  // The window is always a range: a projection is never a single date.
  if (daysTo <= daysFrom) daysTo = daysFrom + 1;
  const window: FinishWindow | null =
    openPoints === 0
      ? null
      : {
          from: isoDay(dayMs(today) + daysFrom * DAY),
          to: isoDay(dayMs(today) + daysTo * DAY),
          daysFrom,
          daysTo,
          sprintsFrom,
          sprintsTo,
        };

  /* ---- the four signals, each 0–100 ---- */
  const slipSprints = window ? round1((window.daysFrom - project.daysLeft) / SPRINT_DAYS) : null;
  const paceScore = slipSprints === null ? 0 : clamp(Math.round(slipSprints * 50));
  const commitmentScore = clamp(Math.round((missedCount / used.length) * 100));
  const blockedScore = clamp(blockedTasks * 25);
  const gateScore = gateDays === null ? 0 : clamp(Math.round((gateDays / 30) * 100));

  const factors: RiskFactor[] = [
    {
      key: "pace",
      label: "Pace against the due date",
      input: window
        ? `${window.daysFrom} days to finish at ${velocity} pts/sprint, against ${Math.max(0, project.daysLeft)} days left (${slipSprints! > 0 ? `${slipSprints} sprint${slipSprints === 1 ? "" : "s"} late` : slipSprints === 0 ? "on the due date" : `${Math.abs(slipSprints!)} sprints early`}).`
        : "No open points left to pace against.",
      weight: RISK_WEIGHTS.pace,
      score: paceScore,
      contribution: round1(RISK_WEIGHTS.pace * paceScore),
    },
    {
      key: "commitment",
      label: "Missed sprint commitments",
      input: `${missedCount} of the last ${used.length} closed sprint${used.length === 1 ? "" : "s"} finished below commitment.`,
      weight: RISK_WEIGHTS.commitment,
      score: commitmentScore,
      contribution: round1(RISK_WEIGHTS.commitment * commitmentScore),
    },
    {
      key: "blocked",
      label: "Blocked tasks",
      input: `${blockedTasks} blocked task${blockedTasks === 1 ? "" : "s"} (25 points each, capped at 100).`,
      weight: RISK_WEIGHTS.blocked,
      score: blockedScore,
      contribution: round1(RISK_WEIGHTS.blocked * blockedScore),
    },
    {
      key: "gate",
      label: "Age in the current gate",
      input: gateDays === null ? "No gate in progress." : `${gateDays} days in ${currentGate} (30+ days reaches 100).`,
      weight: RISK_WEIGHTS.gate,
      score: gateScore,
      contribution: round1(RISK_WEIGHTS.gate * gateScore),
    },
  ];

  const score = Math.round(factors.reduce((sum, factor) => sum + factor.contribution, 0));
  const level = RISK_BANDS.find((band) => score >= band.from)?.level ?? "low";

  /* ---- confidence: data depth (max 60) + signals available (max 40), thin data capped ---- */
  const signals = 4 - (window ? 0 : 1) - (gateDays === null ? 1 : 0);
  let confidence = clamp(Math.min(60, used.length * 20) + signals * 10);
  if (used.length < 2) confidence = Math.min(confidence, 40);
  // 40 is the ceiling for a single closed sprint, so a cap that low always reads as "thin".
  const confidenceLabel = confidence >= 70 ? "good" : confidence >= 45 ? "fair" : "thin";

  return {
    projectId: project.id,
    kind: "projected",
    reason: "",
    level,
    score,
    confidence,
    confidenceLabel,
    factors,
    velocity,
    sprintsUsed: used.map((sprint) => ({
      sprintNumber: sprint.sprintNumber,
      committedPoints: sprint.committedPoints,
      completedPoints: sprint.completedPoints,
    })),
    openPoints,
    blockedTasks,
    missed: { count: missedCount, of: used.length },
    currentGate,
    gateDays,
    window,
    dueDate: project.dueDate,
    slipSprints,
    pastDue: window ? window.from > project.dueDate : null,
    method: RISK_METHOD,
  };
}

/** The band order, exposed so callers compare levels without re-deriving them. */
export const levelAtLeast = (level: ProjectedRiskLevel, threshold: ProjectedRiskLevel) =>
  RISK_LEVEL_ORDER[level] >= RISK_LEVEL_ORDER[threshold];

/** "12 Dec – 19 Dec 2026", the only shape a finish window is ever shown in. */
export function formatWindow(window: FinishWindow): string {
  const long = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const longWithYear = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return window.from.slice(0, 4) === window.to.slice(0, 4)
    ? `${long(window.from)} – ${longWithYear(window.to)}`
    : `${longWithYear(window.from)} – ${longWithYear(window.to)}`;
}
