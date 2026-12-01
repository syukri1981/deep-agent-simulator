"use client";

import { AlertTriangle, Calculator, Info, TrendingUp } from "lucide-react";
import { Chip } from "@/components/ui";
import {
  RISK_LEVEL_LABEL,
  formatWindow,
  projectRisk,
  type DeliveryProjection,
  type ProjectedRiskLevel,
} from "@/lib/risk";
import type { ProjectDTO } from "@/lib/types";

const LEVEL_TONE: Record<ProjectedRiskLevel, "mint" | "sun" | "clay" | "plum"> = {
  low: "mint",
  moderate: "sun",
  high: "clay",
  critical: "plum",
};

const CONFIDENCE_TONE = { good: "mint", fair: "sun", thin: "neutral" } as const;

/**
 * One project's delivery projection.
 *
 * Everything shown here is derived by `projectRisk` from records; the component's only job is to
 * keep the inputs, the method and the confidence next to the numbers, and to never render the
 * finish as a single date. `compact` is the row used on the management board, `full` adds the
 * per-factor table and the arithmetic, and is used in the project detail.
 */
export default function ProjectionPanel({
  project,
  today,
  variant = "compact",
}: {
  project: ProjectDTO;
  today: string;
  variant?: "compact" | "full";
}) {
  const projection: DeliveryProjection = projectRisk(project, today);

  if (projection.kind === "insufficient") {
    return (
      <div className="rounded-xl border border-dashed border-line-2 bg-paper p-3.5" aria-label={`Projected delivery risk for ${project.name}`}>
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="neutral">Insufficient record</Chip>
          <span className="text-[12px] font-semibold text-ink-2">{project.code}</span>
          <span className="text-[11px] font-medium text-ink-3">nothing projected</span>
        </div>
        <p className="mt-1.5 text-[12px] leading-snug text-ink-2">{projection.reason}</p>
        <p className="mt-1 text-[11px] leading-snug text-ink-3">
          A projection needs at least one closed sprint on record. Run a stand-up in each sprint and the first sprint closes
          when the next one starts.
        </p>
      </div>
    );
  }

  const finish = projection.window ? formatWindow(projection.window) : null;

  return (
    <div className="rounded-xl border border-line bg-surface p-3.5" aria-label={`Projected delivery risk for ${project.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Projection</span>
        <Chip tone={LEVEL_TONE[projection.level!]} dot>
          {RISK_LEVEL_LABEL[projection.level!]} · {projection.score}/100
        </Chip>
        <Chip tone={CONFIDENCE_TONE[projection.confidenceLabel]}>{projection.confidence}% confidence</Chip>
        <span className="text-[12px] font-semibold text-ink-2">{project.code}</span>
      </div>

      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-medium text-ink-3">Projected finish window (P50–P80)</p>
          <p className="mt-0.5 font-display text-[15px] leading-tight font-bold">
            {finish ?? "No open points — the backlog is complete"}
          </p>
          <p className="mt-1 text-[11px] leading-snug text-ink-3">
            {projection.window
              ? `${projection.window.sprintsFrom}–${projection.window.sprintsTo} sprints of ${projection.openPoints} open points at ${projection.velocity} pts/sprint. Due ${projection.dueDate}.`
              : `Due ${projection.dueDate}.`}
            {projection.pastDue && " The window starts after the due date."}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-medium text-ink-3">Recorded inputs</p>
          <ul className="mt-0.5 space-y-0.5 text-[12px] leading-snug text-ink-2">
            <li>
              Velocity {projection.velocity} pts/sprint from {projection.sprintsUsed.length} closed sprint
              {projection.sprintsUsed.length === 1 ? "" : "s"} ({projection.sprintsUsed.map((s) => `#${s.sprintNumber} ${s.completedPoints}/${s.committedPoints}`).join(", ")})
            </li>
            <li>
              {projection.openPoints} open points · {projection.blockedTasks} blocked · missed commitments{" "}
              {projection.missed.count}/{projection.missed.of}
            </li>
            <li>
              {projection.gateDays === null
                ? "No gate in progress"
                : `${projection.gateDays} days in ${projection.currentGate}`}
            </li>
          </ul>
        </div>
      </div>

      <details className="mt-2.5 rounded-lg bg-paper px-3 py-2">
        <summary className="cursor-pointer text-[12px] font-semibold text-ink-2">
          Inputs, weights and method
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="text-[11px] tracking-wide text-ink-3 uppercase">
              <tr>
                <th className="py-1 pr-3 font-semibold">Signal</th>
                <th className="py-1 pr-3 font-semibold">Input</th>
                <th className="py-1 pr-3 text-right font-semibold">Score</th>
                <th className="py-1 pr-3 text-right font-semibold">Weight</th>
                <th className="py-1 text-right font-semibold">Points</th>
              </tr>
            </thead>
            <tbody>
              {projection.factors.map((factor) => (
                <tr key={factor.key} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3 font-semibold whitespace-nowrap">{factor.label}</td>
                  <td className="py-1.5 pr-3 text-ink-2">{factor.input}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{factor.score}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{factor.weight.toFixed(2)}</td>
                  <td className="py-1.5 text-right tabular-nums">{factor.contribution.toFixed(1)}</td>
                </tr>
              ))}
              <tr className="border-t border-line">
                <td className="py-1.5 pr-3 font-semibold" colSpan={4}>
                  Risk score (sum of points, rounded)
                </td>
                <td className="py-1.5 text-right font-bold tabular-nums">{projection.score}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-2">{projection.method}</p>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
          Confidence = min(60, 20 × closed sprints) + 10 × signals available{projection.sprintsUsed.length < 2 && " (capped at 40 when only one sprint is on record)"}.
          Bands: ≥75 critical, ≥50 high, ≥25 moderate, else low.
        </p>
      </details>

      {variant === "full" && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-ink-3">
          <Info size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          This is a projection from recorded sprints, tasks and gates — not a recorded fact. It is never shown as a single
          date, and it predicts delivery only: no cost, budget or finance figure is projected anywhere.
        </p>
      )}
    </div>
  );
}

/** The one-line legend used above a list of projections. */
export function ProjectionLegend() {
  return (
    <p className="flex items-start gap-1.5 text-[12px] leading-snug text-ink-3">
      <Calculator size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
      Projected from recorded sprints, open points, blocked tasks and gate age — each figure shows its inputs, weights and
      confidence. A projection is not a recorded fact; the finish is always a window, never a single date.
    </p>
  );
}

/** Small header used by the management section. */
export function ProjectionHeader({ count }: { count: number }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <TrendingUp size={18} aria-hidden="true" className="text-ink-2" />
        Delivery risk projection
      </h2>
      <span className="text-[12px] text-ink-3">
        {count} project{count === 1 ? "" : "s"} in this style
      </span>
    </div>
  );
}

/** Warning shown when no project in the office has a closed sprint yet. */
export function ProjectionNoData() {
  return (
    <p className="mt-3 flex items-start gap-2 rounded-xl border border-dashed border-line-2 bg-paper p-3.5 text-[12px] leading-snug text-ink-2">
      <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
      No project has a closed sprint on record yet, so nothing can be projected. Sprints close when a stand-up is recorded
      in a later sprint than the one on record; until then every project reports “insufficient record” rather than a guess.
    </p>
  );
}
