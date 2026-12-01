/**
 * The Scrum view for one project: the sprint it is in today, a burndown plotted from the
 * recorded snapshots, the sprint history table, the sprint backlog and the last stand-up.
 *
 * Velocity comes from `project_sprints` (the average of closed sprints) and the burndown
 * from `project_sprint_snapshots` (one point per day, written by each stand-up). Neither is
 * derived from the calendar any more; when a project has no recorded sprint the panel says
 * so rather than drawing an invented series.
 */
import { CalendarClock, Gauge, History, Target } from "lucide-react";
import type { ScrumModel } from "@/lib/management";
import { fmtDay } from "@/lib/projects";
import { TASK_STATUS_LABEL, type ScrumNoteDTO, type TaskStatus } from "@/lib/types";
import { Chip, Progress } from "@/components/ui";

const COLUMN_TONE: Record<TaskStatus, "neutral" | "plum" | "lake" | "clay" | "mint"> = {
  todo: "neutral",
  in_progress: "plum",
  review: "lake",
  blocked: "clay",
  done: "mint",
};

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-paper px-2.5 py-2">
      <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">{label}</p>
      <p className="mt-0.5 font-display text-lg leading-none font-bold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-[10px] leading-tight text-ink-3">{hint}</p>}
    </div>
  );
}

/** The burndown: ideal straight line plus every recorded point for this sprint. */
function Burndown({ model }: { model: ScrumModel }) {
  const width = 320;
  const height = 132;
  const left = 30;
  const right = 8;
  const top = 10;
  const bottom = 24;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const x = (day: number) => left + (Math.min(14, Math.max(0, day)) / 14) * plotW;
  const y = (remaining: number) => top + plotH - (model.committedPoints ? (remaining / Math.max(1, model.committedPoints)) * plotH : 0);
  const idealPath = model.ideal.map((point) => `${x(point.day)},${y(point.remaining)}`).join(" ");
  const recorded = model.actual;
  const actualPath = [`${x(0)},${y(model.committedPoints)}`, ...recorded.map((point) => `${x(point.day)},${y(point.remaining)}`)].join(" ");
  const last = recorded.length ? recorded[recorded.length - 1] : null;
  const todayPoint = { x: x(last?.day ?? model.sprintDay), y: y(last?.remaining ?? model.remainingPoints) };

  return (
    <figure className="rounded-xl border border-line bg-surface p-2.5">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold">Sprint burndown</span>
        <span className="text-[10px] text-ink-3">
          {model.recorded ? `${recorded.length} recorded point${recorded.length === 1 ? "" : "s"}` : "no sprint recorded"} · day {model.sprintDay} of 14
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Burndown for sprint ${model.sprintNumber}: ${model.remainingPoints} of ${model.committedPoints} points remaining`}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <line
            key={fraction}
            x1={left}
            x2={width - right}
            y1={top + plotH * fraction}
            y2={top + plotH * fraction}
            stroke="var(--color-line)"
            strokeWidth="1"
          />
        ))}
        <polyline points={idealPath} fill="none" stroke="var(--color-ink-3)" strokeWidth="1.4" strokeDasharray="4 3" />
        {recorded.length > 0 ? (
          <polyline points={actualPath} fill="none" stroke="var(--color-mint-600)" strokeWidth="2" strokeLinejoin="round" />
        ) : (
          <line x1={x(0)} y1={y(model.committedPoints)} x2={todayPoint.x} y2={todayPoint.y} stroke="var(--color-mint-600)" strokeWidth="2" strokeDasharray="2 3" />
        )}
        {recorded.map((point) => (
          <circle key={`${point.day}-${point.remaining}`} cx={x(point.day)} cy={y(point.remaining)} r="2" fill="var(--color-mint-500)" />
        ))}
        <circle cx={todayPoint.x} cy={todayPoint.y} r="3.5" fill="var(--color-mint-500)" stroke="#fff" strokeWidth="1.2" />
        <line x1={x(model.sprintDay)} y1={top} x2={x(model.sprintDay)} y2={top + plotH} stroke="var(--color-clay-500)" strokeWidth="1" strokeDasharray="3 3" />
        <text x={left} y={height - 8} fontSize="9" fill="var(--color-ink-3)">
          Sprint start
        </text>
        <text x={width - right} y={height - 8} fontSize="9" textAnchor="end" fill="var(--color-ink-3)">
          Day 14
        </text>
        <text x={2} y={y(model.committedPoints) + 3} fontSize="9" fill="var(--color-ink-3)">
          {model.committedPoints}
        </text>
        <text x={2} y={y(0) + 3} fontSize="9" fill="var(--color-ink-3)">
          0
        </text>
      </svg>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-ink-3">
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-4 border-t border-dashed border-ink-3" aria-hidden="true" /> Ideal
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-4 bg-mint-500" aria-hidden="true" /> Recorded
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-3 border-l border-dashed border-clay-500" aria-hidden="true" /> Today
        </span>
      </p>
    </figure>
  );
}

/** The sprint record, oldest first: the table the Scrum panel used to have to guess at. */
function SprintHistory({ model }: { model: ScrumModel }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-2.5">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold">
        <History size={13} className="text-ink-3" aria-hidden="true" /> Sprint history
        {model.velocity !== null && <span className="ml-auto font-normal text-[10px] text-ink-3">{model.velocity} pts average</span>}
      </p>
      {model.history.length ? (
        <div className="mt-1.5 overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="text-left text-[10px] tracking-wide uppercase text-ink-3">
                <th scope="col" className="py-1 pr-2 font-semibold">Sprint</th>
                <th scope="col" className="py-1 pr-2 font-semibold">Dates</th>
                <th scope="col" className="py-1 pr-2 text-right font-semibold">Committed</th>
                <th scope="col" className="py-1 pr-2 text-right font-semibold">Delivered</th>
                <th scope="col" className="py-1 pr-2 text-right font-semibold">Δ</th>
                <th scope="col" className="py-1 text-right font-semibold">State</th>
              </tr>
            </thead>
            <tbody>
              {[...model.history].reverse().map((row) => (
                <tr key={row.sprintNumber} className="border-t border-line">
                  <th scope="row" className="py-1 pr-2 text-left font-semibold tabular-nums">
                    {row.sprintNumber}
                  </th>
                  <td className="py-1 pr-2 whitespace-nowrap text-ink-2">
                    {fmtDay(row.startDate)} – {fmtDay(row.endDate)}
                  </td>
                  <td className="py-1 pr-2 text-right tabular-nums">{row.committedPoints}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{row.completedPoints}</td>
                  <td className="py-1 pr-2 text-right tabular-nums" title={`${row.percent}% of committed`}>
                    {row.delta > 0 ? `+${row.delta}` : row.delta < 0 ? `−${Math.abs(row.delta)}` : "0"}
                  </td>
                  <td className="py-1 text-right">
                    <Chip tone={row.status === "closed" ? "neutral" : "lake"}>{row.status === "closed" ? "Closed" : "Live"}</Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
          No sprint has been recorded yet. The next stand-up records this sprint&apos;s scope and the first burndown point.
        </p>
      )}
    </div>
  );
}

export function ScrumPanel({
  model,
  note,
  projectCode,
  assigneeName,
}: {
  model: ScrumModel;
  note?: ScrumNoteDTO | null;
  projectCode: string;
  assigneeName: (id: number | null) => string;
}) {
  const columns: TaskStatus[] = ["in_progress", "review", "blocked", "todo"];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">
          {projectCode} · sprint {model.sprintNumber} · {fmtDay(model.sprintStart)} – {fmtDay(model.sprintEnd)}
        </p>
        <Chip tone={model.sprintDaysLeft <= 2 ? "sun" : "lake"} dot>
          {model.sprintDaysLeft} {model.sprintDaysLeft === 1 ? "day" : "days"} left in the sprint
        </Chip>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Committed" value={`${model.committedPoints} pts`} hint="Sprint scope" />
        <Stat label="Delivered" value={`${model.donePoints} pts`} hint={`${model.percentDone}% of scope`} />
        <Stat
          label="Velocity"
          value={model.velocity === null ? "—" : `${model.velocity} pts`}
          hint={model.velocity === null ? "No closed sprint yet" : "Recorded average"}
        />
        <Stat label="Remaining" value={`${model.remainingPoints} pts`} hint={`Day ${model.sprintDay} of 14`} />
      </div>

      <Progress value={model.percentDone} label={`${projectCode} sprint progress`} />

      <div className="grid gap-2 lg:grid-cols-2">
        <Burndown model={model} />

        <div className="rounded-xl border border-line bg-surface p-2.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold">
            <CalendarClock size={13} className="text-ink-3" aria-hidden="true" /> Sprint backlog
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {columns.map((status) => {
              const tasks = model.backlog.filter((task) => task.status === status);
              if (!tasks.length) return null;
              return (
                <li key={status}>
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase text-ink-3">
                    <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                    {TASK_STATUS_LABEL[status]} · {tasks.length}
                  </p>
                  <ul className="mt-1 space-y-1">
                    {tasks.slice(0, 4).map((task) => (
                      <li key={task.id} className="flex items-baseline justify-between gap-2 rounded-md bg-paper px-1.5 py-1">
                        <span className="min-w-0 flex-1 truncate text-[11px]">{task.title}</span>
                        <span className="shrink-0 font-mono text-[10px] text-ink-3">
                          {task.points} pts · {assigneeName(task.assigneeId)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
            {model.backlog.length === 0 && <li className="text-[11px] text-ink-3">The sprint backlog is empty — everything is done.</li>}
          </ul>
        </div>
      </div>

      <SprintHistory model={model} />

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-paper p-2.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold">
            <Gauge size={13} className="text-ink-3" aria-hidden="true" /> Flow of the sprint
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {(["todo", "in_progress", "review", "blocked", "done"] as TaskStatus[]).map((status) => (
              <li key={status}>
                <Chip tone={COLUMN_TONE[status]}>
                  {model.counts[status]} {TASK_STATUS_LABEL[status].toLowerCase()}
                </Chip>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[10px] leading-relaxed text-ink-3">
            {model.blocked.length
              ? `Blocked: ${model.blocked.map((task) => task.title).join("; ")}. The stand-up should start here.`
              : "Nothing is blocked, so the sprint can run as planned."}
          </p>
        </div>

        <div className="rounded-xl border border-line bg-paper p-2.5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold">
            <Target size={13} className="text-ink-3" aria-hidden="true" /> Latest stand-up
          </p>
          {note ? (
            <>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-2">{note.summary}</p>
              <p className="mt-1 text-[10px] text-ink-3">
                {note.entries.length} {note.entries.length === 1 ? "update" : "updates"} ·{" "}
                {note.source === "model" ? `Written by ${note.sourceLabel}` : "Local assistant from workspace records"}
              </p>
            </>
          ) : (
            <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
              No stand-up recorded yet. Run one from the project dashboard and its summary appears here.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
