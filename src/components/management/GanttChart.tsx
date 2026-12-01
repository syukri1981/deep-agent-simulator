/**
 * A stage Gantt for one project in one management style.
 *
 * Bars are the seven SDLC phases grouped into the style's stages, the diamond is the
 * gate that closes each stage, and the connector above each bar marks a finish-to-start
 * dependency on the stage before it. Dates are spread evenly across the project window
 * because the workspace stores phase status, not phase dates — the chart never pretends
 * to more precision than the records carry.
 */
import { styleMeta, type ManagementStyleKey } from "@/lib/management-style";
import type { GanttModel } from "@/lib/management";
import { stageForPhase } from "@/lib/management-style";
import { fmtDay } from "@/lib/projects";
import { PHASE_STATUS_LABEL, type PhaseStatus } from "@/lib/sdlc";
import { Chip } from "@/components/ui";

const BAR: Record<PhaseStatus, string> = {
  completed: "bg-mint-500",
  review: "bg-lake-500",
  in_progress: "bg-plum-500",
  pending: "bg-line-2",
};

const GATE: Record<PhaseStatus, string> = {
  completed: "bg-mint-500 border-mint-700",
  review: "bg-lake-500 border-lake-800",
  in_progress: "bg-plum-500 border-plum-800",
  pending: "bg-surface border-line-2",
};

const TONE: Record<PhaseStatus, "mint" | "lake" | "plum" | "neutral"> = {
  completed: "mint",
  review: "lake",
  in_progress: "plum",
  pending: "neutral",
};

/** Five date ticks across the project window, in the project's own UTC dates. */
function dateTicks(startDate: string, totalDays: number) {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  return [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
    pct: fraction * 100,
    label: fmtDay(new Date(start + fraction * totalDays * 86_400_000).toISOString().slice(0, 10)),
  }));
}

export function GanttChart({ model, style, projectName }: { model: GanttModel; style: ManagementStyleKey; projectName: string }) {
  const meta = styleMeta(style);
  const dayLabels = dateTicks(model.startDate, model.totalDays);

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        <div className="flex items-end gap-2">
          <div className="w-[186px] shrink-0 pb-1">
            <p className="eyebrow">Stage plan</p>
          </div>
          <div className="relative h-6 flex-1 border-b border-line">
            {dayLabels.map((tick) => (
              <span
                key={tick.pct}
                className={`absolute text-[10px] font-medium whitespace-nowrap text-ink-3 ${
                  tick.pct === 0 ? "" : tick.pct === 100 ? "-translate-x-full" : "-translate-x-1/2"
                }`}
                style={{ left: `${tick.pct}%` }}
              >
                {tick.label}
              </span>
            ))}
          </div>
        </div>

        <div className="relative mt-1.5">
          <div className="pointer-events-none absolute inset-y-0 right-0 left-[194px]" aria-hidden="true">
            <div className="absolute top-0 bottom-0 border-l border-dashed border-clay-500/70" style={{ left: `${model.todayPct}%` }}>
              <span className="absolute -top-1 left-1 rounded-sm bg-clay-100 px-1 py-0.5 text-[9px] font-bold tracking-wide text-clay-800 uppercase">
                Today
              </span>
            </div>
          </div>

          <ol aria-label={`${projectName} stage plan in ${meta.name}`} className="space-y-1.5">
            {model.rows.map((row, index) => (
              <li key={row.id} className="flex items-center gap-2">
                <div className="w-[186px] shrink-0 pr-2">
                  <p className={`truncate text-[12px] leading-tight font-semibold ${row.isCurrent ? "text-mint-800" : ""}`} title={row.summary}>
                    <span className="mr-1 font-mono text-[10px] text-ink-3">{index + 1}</span>
                    {row.label}
                  </p>
                  <p className="truncate text-[10px] leading-tight text-ink-3" title={row.gate}>
                    Gate: {row.gate}
                  </p>
                </div>
                <div className="relative h-8 flex-1 rounded-md bg-paper">
                  {row.dependsOn && (
                    <span
                      className="absolute -top-1.5 h-2.5 border-l border-line-2"
                      style={{ left: `${row.startPct}%` }}
                      aria-hidden="true"
                    />
                  )}
                  {row.phases.map((phase) => (
                    <span
                      key={phase.key}
                      className={`absolute inset-y-1.5 ${BAR[phase.status]} ${phase.status === "pending" ? "opacity-70" : ""} ${row.isCurrent && phase.status !== "completed" ? "ring-1 ring-ink/15" : ""}`}
                      style={{ left: `${phase.startPct}%`, width: `calc(${phase.widthPct}% - 2px)` }}
                      title={`${phase.name}: ${PHASE_STATUS_LABEL[phase.status]} — ${stageForPhase(style, phase.key).gate}`}
                    />
                  ))}
                  <span
                    className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${GATE[row.status]}`}
                    style={{ left: `${row.gatePct}%` }}
                    title={`Gate: ${row.gate}`}
                    aria-hidden="true"
                  />
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-[11px] text-ink-2">
          <span className="eyebrow">Legend</span>
          {(["completed", "review", "in_progress", "pending"] as PhaseStatus[]).map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span className={`h-2.5 w-4 rounded-sm ${BAR[status]}`} aria-hidden="true" />
              {PHASE_STATUS_LABEL[status]}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rotate-45 border border-line-2 bg-surface" aria-hidden="true" />
            Stage gate
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 border-l border-dashed border-clay-500" aria-hidden="true" />
            Today
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 border-l border-line-2" aria-hidden="true" />
            Finish-to-start dependency
          </span>
        </div>

        <p className="mt-1.5 text-[11px] text-ink-3">
          Today is {model.todayLabel}.{" "}
          {model.overdue
            ? `The deadline passed ${Math.abs(model.daysLeft)} ${Math.abs(model.daysLeft) === 1 ? "day" : "days"} ago, so unfinished stages are late.`
            : `${model.daysLeft} ${model.daysLeft === 1 ? "day" : "days"} left in the ${model.totalDays}-day window.`}
        </p>

        <div className="mt-4">
          <p className="eyebrow">Milestones and dependencies</p>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {model.milestones.map((milestone, index) => (
              <li key={milestone.id} className="flex items-start gap-2 rounded-lg border border-line bg-paper px-2.5 py-2">
                <span className={`mt-1 size-2 shrink-0 rotate-45 border ${GATE[milestone.status]}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] leading-snug font-semibold">{milestone.label}</p>
                  <p className="text-[10px] text-ink-3">
                    {milestone.stage} · {fmtDay(milestone.at)}
                    {index > 0 ? " · starts after the previous gate" : " · opens the plan"}
                  </p>
                </div>
                <Chip tone={TONE[milestone.status]}>{PHASE_STATUS_LABEL[milestone.status]}</Chip>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function milestoneStart(model: GanttModel): string {
  // The first gate sits on the first stage's end; the plan starts `totalDays` earlier.
  const firstGate = Date.parse(`${model.milestones[0]?.at ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const firstPct = model.milestones[0]?.pct ?? 100;
  const days = (firstPct / 100) * model.totalDays;
  return new Date(firstGate - days * 86_400_000).toISOString().slice(0, 10);
}
