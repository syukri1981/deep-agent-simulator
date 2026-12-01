"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  BarChart3,
  CalendarRange,
  CircleCheck,
  Columns3,
  Gauge,
  ShieldCheck,
  Sparkles,
  Sprout,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { GanttChart } from "@/components/management/GanttChart";
import { KanbanBoard } from "@/components/management/KanbanBoard";
import { ScrumPanel } from "@/components/management/ScrumPanel";
import { BotAvatar, Chip, HealthBadge, PageHeader, Progress } from "@/components/ui";
import ProjectionPanel, { ProjectionHeader, ProjectionLegend, ProjectionNoData } from "@/components/risk/ProjectionPanel";
import { projectRisk } from "@/lib/risk";
import {
  buildGantt,
  buildKanban,
  buildScrum,
  exampleBoardProject,
  projectsWithStyle,
  styleRollup,
  type BoardProject,
} from "@/lib/management";
import {
  MANAGEMENT_STYLE_LIST,
  MANAGEMENT_STYLE_META,
  stageForPhase,
  stagesCoverAllPhases,
  type ManagementStyleKey,
} from "@/lib/management-style";
import {
  ACTING_ROLE_DESCRIPTION,
  ACTING_ROLE_LABEL,
  CTO_PRIORITY_MAX,
  projectLoadByAgent,
  type ActingRole,
} from "@/lib/project-policy";
import { fmtMin } from "@/lib/schedule";
import { dueLabel, fmtDay } from "@/lib/projects";
import { PHASE_STATUS_LABEL, SDLC_PHASES } from "@/lib/sdlc";
import type { ProjectDTO, Workspace } from "@/lib/types";

const VISUALISATION_LABEL: Record<string, string> = {
  gantt: "Gantt + stage gates",
  scrum: "Scrum board + burndown",
  kanban: "Kanban board",
  hybrid: "Gantt + sprint board",
};

const VISUALISATION_ICON: Record<string, LucideIcon> = {
  gantt: CalendarRange,
  scrum: Gauge,
  kanban: Columns3,
  hybrid: BarChart3,
};

function Kpi({ label, value, hint, tone = "text-ink" }: { label: string; value: string; hint: string; tone?: string }) {
  return (
    <div className="card flex flex-col p-4">
      <p className="text-[12px] font-medium text-ink-2">{label}</p>
      <p className={`mt-1.5 font-display text-[clamp(1.5rem,3vw,2rem)] leading-none font-bold tracking-tight tabular-nums ${tone}`}>{value}</p>
      <p className="mt-auto pt-2 text-[11px] leading-snug text-ink-3">{hint}</p>
    </div>
  );
}

function StageChain({ style }: { style: ManagementStyleKey }) {
  const meta = MANAGEMENT_STYLE_META[style];
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label={`${meta.name} stage chain`}>
      {meta.stages.map((stage, index) => (
        <li key={stage.name} className="flex items-center gap-1.5">
          <span
            className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-1 text-[11px] font-semibold text-ink-2 ring-1 ring-line ring-inset"
            title={`Gate: ${stage.gate}`}
          >
            <span className="font-mono text-[10px] text-ink-3">{index + 1}</span>
            {stage.name}
          </span>
          {index < meta.stages.length - 1 && <span className="text-[11px] text-ink-3" aria-hidden="true">→</span>}
        </li>
      ))}
    </ol>
  );
}

function ProjectHeader({ project, currentPhase }: { project: BoardProject; currentPhase?: string }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-2 ring-1 ring-line ring-inset">
            {project.code}
          </span>
          <h3 className="font-display text-[16px] leading-tight font-bold">{project.name}</h3>
          {project.health && <HealthBadge health={project.health} />}
        </div>
        <p className="mt-1 line-clamp-2 max-w-[70ch] text-[12px] leading-relaxed text-ink-2">{project.summary}</p>
      </div>
      <div className="shrink-0 text-right text-[11px] text-ink-3">
        <p>
          Due {fmtDay(project.dueDate)}
          {typeof project.daysLeft === "number" ? ` · ${dueLabel(project.daysLeft)}` : ""}
        </p>
        <p className="mt-0.5">{currentPhase ? `Now: ${currentPhase}` : "All seven phases complete"}</p>
      </div>
    </div>
  );
}

/** The visualisation the selected style prescribes, for one project (or the example). */
function StyleVisualisation({
  style,
  projects,
  workspace,
  assigneeName,
  example,
}: {
  style: ManagementStyleKey;
  projects: BoardProject[];
  workspace: Workspace;
  assigneeName: (id: number | null) => string;
  example: boolean;
}) {
  const meta = MANAGEMENT_STYLE_META[style];
  const projectById = new Map(workspace.projects.map((project) => [project.id, project]));
  const noteFor = (id: number) => projectById.get(id)?.lastScrum ?? null;

  if (meta.visualization === "kanban") {
    const model = buildKanban(projects, meta.wip);
    return (
      <div className="card p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-lg font-bold">Kanban board</h3>
            <p className="text-[12px] text-ink-2">
              {example ? "Worked example of a WIP-limited flow board." : `Every card in the ${meta.short} portfolio, with the style's WIP limits.`}
            </p>
          </div>
          <Chip tone="sun" dot>
            Pull-based · WIP {meta.wip.in_progress}/{meta.wip.review}
          </Chip>
        </div>
        <KanbanBoard model={model} agents={workspace.agents} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {projects.map((project) => {
        const live = (project as ProjectDTO).id > 0;
        const currentPhase =
          project.phases.find((phase) => phase.status !== "completed")?.phase ?? null;
        return (
          <div key={project.id} className="card p-4 sm:p-5">
            <ProjectHeader
              project={project}
              currentPhase={currentPhase ? SDLC_PHASES.find((phase) => phase.key === currentPhase)?.name : undefined}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
              <span>{project.progress}% delivered</span>
              <span aria-hidden="true">·</span>
              <span>{project.phases.filter((phase) => phase.status === "completed").length} of 7 gates closed</span>
              {live ? (
                <Link href={`/dashboard?project=${project.id}`} className="ml-auto inline-flex items-center gap-1 font-semibold text-mint-800 hover:underline">
                  Open the project board <ArrowUpRight size={11} aria-hidden="true" />
                </Link>
              ) : (
                <span className="ml-auto rounded-full bg-sun-100 px-2 py-0.5 font-semibold text-sun-800">Worked example</span>
              )}
            </div>

            <div className="mt-3 space-y-3">
              {meta.visualization === "scrum" ? (
                <ScrumPanel model={buildScrum(project)} note={noteFor(project.id)} projectCode={project.code} assigneeName={assigneeName} />
              ) : (
                <GanttChart model={buildGantt(project, style)} style={style} projectName={project.name} />
              )}
            </div>
          </div>
        );
      })}

      {meta.visualization === "hybrid" && (
        <div className="card p-4 sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-bold">Sprint board under the gates</h3>
              <p className="text-[12px] text-ink-2">The delivery engine inside the {meta.short} stage boundaries.</p>
            </div>
            <Chip tone="plum" dot>
              WIP {meta.wip.in_progress}/{meta.wip.review}
            </Chip>
          </div>
          <KanbanBoard model={buildKanban(projects, meta.wip)} agents={workspace.agents} compact />
        </div>
      )}
    </div>
  );
}

/**
 * The same portfolio read through the two operator roles. The CTO lens is about control
 * of the portfolio — what only the C-suite may open or close, and which status requests
 * are outstanding. The IT Management lens is about the work in front of a manager today:
 * blockers, sprints to run, staffing gaps and the shift of stand-ups.
 */
function RoleLens({ role, projects, workspace }: { role: ActingRole; projects: ProjectDTO[]; workspace: Workspace }) {
  const agentById = useMemo(() => new Map(workspace.agents.map((agent) => [agent.id, agent])), [workspace.agents]);
  const blocked = projects.reduce((sum, project) => sum + project.tasks.filter((task) => task.status === "blocked").length, 0);
  const openRequests = projects.reduce((sum, project) => sum + project.statusRequests.filter((request) => request.status === "open").length, 0);

  if (role === "cto") {
    const executive = projects.filter((project) => project.priorityLevel <= CTO_PRIORITY_MAX);
    const contested = projects.filter((project) => project.health === "at_risk" || project.health === "off_track");
    const closing = projects.filter((project) => project.phaseProgress >= 70);
    return (
      <section className="card mt-5 p-4 sm:p-5" aria-labelledby="role-lens">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 basis-72">
            <p className="eyebrow flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-lake-500" aria-hidden="true" /> CTO lens
            </p>
            <h2 id="role-lens" className="mt-1 font-display text-lg font-bold">Portfolio control</h2>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{ACTING_ROLE_DESCRIPTION.cto}</p>
          </div>
          <div className="grid w-full shrink-0 grid-cols-3 gap-2 sm:w-auto">
            <div className="rounded-xl border border-line bg-paper px-2.5 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Level 1–2</p>
              <p className="font-display text-lg leading-none font-bold tabular-nums">{executive.length}</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-2.5 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Open requests</p>
              <p className="font-display text-lg leading-none font-bold tabular-nums">{openRequests}</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-2.5 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Closing</p>
              <p className="font-display text-lg leading-none font-bold tabular-nums">{closing.length}</p>
            </div>
          </div>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div>
            <p className="eyebrow">CTO-owned work</p>
            {executive.length ? (
              <ul className="mt-1.5 divide-y divide-line">
                {executive.map((project) => (
                  <li key={project.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[12px]">
                    <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-2 ring-1 ring-line ring-inset">
                      {project.code}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-semibold">{project.name}</span>
                    <span className="text-[11px] text-ink-3">P{project.priorityLevel}</span>
                    <HealthBadge health={project.health} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-[12px] text-ink-3">Nothing sits at priority level 1–2, so management owns the whole board.</p>
            )}
          </div>
          <div>
            <p className="eyebrow">Where the CTO acts</p>
            <ul className="mt-1.5 space-y-1 text-[12px] leading-relaxed text-ink-2">
              <li>· Open or close any project, including levels 1 and 2.</li>
              <li>· File a status request when a phase has not moved ({openRequests} open, {blocked} blocked tasks across the portfolio).</li>
              <li>· Read the style mix: {contested.length ? `${contested.length} project(s) at risk or off track` : "nothing is off track"}.</li>
              <li>· Phase sign-off stays with IT Management; this view shows the gate, not the move.</li>
            </ul>
          </div>
        </div>
      </section>
    );
  }

  const load = projectLoadByAgent(projects);
  const limit = workspace.projectPolicy.maxProjectsPerStaff;
  const overloaded = [...load.entries()].filter(([, count]) => count >= limit);
  const unstaffed = projects.filter((project) => project.memberIds.length === 0);
  const sprintProjects = projects.filter((project) => project.managementStyle === "agile" || project.managementStyle === "hybrid");
  const sprintsToday = sprintProjects.filter((project) => project.sprints.some((sprint) => sprint.status === "active"));
  const standups = [...projects]
    .filter((project) => project.managementStyle === "agile" || project.managementStyle === "hybrid")
    .sort((a, b) => a.standupMin - b.standupMin);

  return (
    <section className="card mt-5 p-4 sm:p-5" aria-labelledby="role-lens">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-72">
          <p className="eyebrow flex items-center gap-1.5">
            <Users size={13} className="text-mint-600" aria-hidden="true" /> IT Management lens
          </p>
          <h2 id="role-lens" className="mt-1 font-display text-lg font-bold">Delivery today</h2>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{ACTING_ROLE_DESCRIPTION.manager}</p>
        </div>
        <div className="grid w-full shrink-0 grid-cols-3 gap-2 sm:w-auto">
          <div className="rounded-xl border border-line bg-paper px-2.5 py-2">
            <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Blocked</p>
            <p className="font-display text-lg leading-none font-bold tabular-nums">{blocked}</p>
          </div>
          <div className="rounded-xl border border-line bg-paper px-2.5 py-2">
            <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Sprints live</p>
            <p className="font-display text-lg leading-none font-bold tabular-nums">{sprintsToday.length}</p>
          </div>
          <div className="rounded-xl border border-line bg-paper px-2.5 py-2">
            <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">At load limit</p>
            <p className="font-display text-lg leading-none font-bold tabular-nums">{overloaded.length}</p>
          </div>
        </div>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <div>
          <p className="eyebrow">Needs a manager today</p>
          {blocked || unstaffed.length ? (
            <ul className="mt-1.5 space-y-1 text-[12px] leading-relaxed text-ink-2">
              {projects
                .filter((project) => project.tasks.some((task) => task.status === "blocked") || project.memberIds.length === 0)
                .slice(0, 4)
                .map((project) => (
                  <li key={project.id} className="flex items-start gap-1.5">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-clay-500" aria-hidden="true" />
                    <span>
                      <span className="font-semibold">{project.code}</span>{" "}
                      {project.memberIds.length === 0
                        ? "has no team assigned."
                        : `${project.tasks.filter((task) => task.status === "blocked").length} blocked task(s).`}
                    </span>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-[12px] text-ink-3">Nothing is blocked and every project has a team.</p>
          )}
          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-ink-3">
            <Sparkles size={11} aria-hidden="true" /> Move phases and staff teams from the project board.
          </p>
        </div>
        <div>
          <p className="eyebrow">Stand-ups to run</p>
          {standups.length ? (
            <ul className="mt-1.5 space-y-1 text-[12px] text-ink-2">
              {standups.slice(0, 5).map((project) => (
                <li key={project.id} className="flex items-baseline justify-between gap-2">
                  <span className="truncate">{project.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-ink-3">{fmtMin(project.standupMin)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-[12px] text-ink-3">No project runs sprints yet.</p>
          )}
        </div>
        <div>
          <p className="eyebrow">Staffing load</p>
          <ul className="mt-1.5 space-y-1 text-[12px] text-ink-2">
            {overloaded.length ? (
              overloaded.slice(0, 4).map(([id, count]) => (
                <li key={id} className="flex items-baseline justify-between gap-2">
                  <span className="truncate">{agentById.get(id)?.name ?? "Removed bot"}</span>
                  <span className="shrink-0 font-mono text-[11px] text-ink-3">
                    {count}/{limit} projects
                  </span>
                </li>
              ))
            ) : (
              <li className="text-ink-3">{limit} projects per bot allowed, nobody at the limit.</li>
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}

export default function ManagementDashboard({
  workspace,
  role,
  initialStyle,
  focusProjectId,
  today,
}: {
  workspace: Workspace;
  role: ActingRole;
  initialStyle: ManagementStyleKey;
  focusProjectId: number | null;
  /** Today as an ISO day, passed from the server so the projection is reproducible. */
  today: string;
}) {
  const active = useMemo(() => workspace.projects.filter((project) => !project.archivedAt), [workspace.projects]);
  const rollups = useMemo(() => styleRollup(active), [active]);
  const [style, setStyle] = useState<ManagementStyleKey>(initialStyle);

  const meta = MANAGEMENT_STYLE_META[style];
  const styleProjects = useMemo(() => {
    const mine = projectsWithStyle(active, style);
    const ordered = [...mine].sort((a, b) => a.priorityLevel - b.priorityLevel || a.dueDate.localeCompare(b.dueDate));
    if (focusProjectId === null) return ordered;
    const focused = ordered.find((project) => project.id === focusProjectId);
    return focused ? [focused, ...ordered.filter((project) => project.id !== focused.id)] : ordered;
  }, [active, style, focusProjectId]);

  const example = styleProjects.length === 0;
  const boardProjects: BoardProject[] = example ? [exampleBoardProject(style)] : styleProjects;

  const agentById = useMemo(() => new Map(workspace.agents.map((agent) => [agent.id, agent])), [workspace.agents]);
  const assigneeName = (id: number | null) => (id === null ? "unassigned" : agentById.get(id)?.name ?? "removed bot");

  const completedGates = active.reduce(
    (sum, project) => sum + project.phases.filter((phase) => phase.status === "completed").length,
    0,
  );
  const blockedTasks = active.reduce((sum, project) => sum + project.tasks.filter((task) => task.status === "blocked").length, 0);
  const atRisk = active.filter((project) => project.health === "at_risk" || project.health === "off_track").length;
  const stylesInUse = rollups.filter((rollup) => rollup.count > 0).length;
  const portfolioProgress = active.length
    ? Math.round(active.reduce((sum, project) => sum + project.progress, 0) / active.length)
    : 0;

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader
        eyebrow={`Management dashboard · ${ACTING_ROLE_LABEL[role]}`}
        title={role === "cto" ? "Portfolio control, five ways" : "Delivery, five ways to run it"}
      >
        {role === "cto"
          ? "You own the portfolio and the styles it runs in. The lens below separates the work only you may open or close from the delivery management owns; the style panels show exactly how each project is being governed."
          : "You run delivery. The lens below shows today's blockers, sprints and staffing, and each style panel is the chart you would actually chair the work from."}
      </PageHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
        <Chip tone="lake" dot>
          Viewing as {ACTING_ROLE_LABEL[role]}
        </Chip>
        <span>
          {active.length} active {active.length === 1 ? "project" : "projects"} · {stylesInUse} of 5 styles in use ·{" "}
          {portfolioProgress}% average delivery
        </span>
        <Link href="/dashboard" className="ml-auto inline-flex items-center gap-1 font-semibold text-mint-800 hover:underline">
          Project board <ArrowUpRight size={12} aria-hidden="true" />
        </Link>
      </div>

      <RoleLens role={role} projects={active} workspace={workspace} />

      <section aria-label="Portfolio summary" className="mt-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Active portfolio" value={`${active.length}`} hint={`${completedGates} of ${active.length * 7} stage gates closed`} />
        <Kpi label="Needs attention" value={`${atRisk}`} hint={atRisk ? "At risk or off track — open the style view to see where." : "Nothing needs attention."} tone={atRisk ? "text-clay-800" : "text-ink"} />
        <Kpi label="Blocked tasks" value={`${blockedTasks}`} hint={blockedTasks ? "Blocked cards stay visible on every board." : "Nothing is blocked."} tone={blockedTasks ? "text-clay-800" : "text-ink"} />
        <Kpi label="Styles in use" value={`${stylesInUse}/5`} hint="Every style below has a worked example even before a project uses it." />
      </section>

      {/* Style switcher */}
      <div role="tablist" aria-label="Project management style" className="mt-6 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {MANAGEMENT_STYLE_LIST.map((entry) => {
          const rollup = rollups.find((item) => item.style === entry.key);
          const selected = entry.key === style;
          return (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="style-panel"
              onClick={() => setStyle(entry.key)}
              className={`group rounded-2xl border p-3 text-left transition-colors ${
                selected ? "border-ink bg-ink text-on-ink" : "border-line bg-surface text-ink hover:border-ink-3"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-display text-[14px] leading-tight font-bold">{entry.name}</span>
                <span className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${selected ? "bg-white/15" : "bg-paper text-ink-2 ring-1 ring-line ring-inset"}`}>
                  {rollup?.count ?? 0}
                </span>
              </span>
              <span className={`mt-1 block text-[11px] leading-snug ${selected ? "text-white/75" : "text-ink-3"}`}>{entry.tagline}</span>
              <span className={`mt-2 flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase ${selected ? "text-mint-200" : "text-ink-3"}`}>
                {VISUALISATION_LABEL[entry.visualization]}
              </span>
            </button>
          );
        })}
      </div>

      <div id="style-panel" role="tabpanel" aria-label={`${meta.name} view`} className="mt-5 space-y-5">
        {/* Style explainer — this is the worked example of the style itself. */}
        <section className="card p-4 sm:p-5" aria-labelledby="style-explain">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-72">
              <p className="eyebrow">Style guide</p>
              <h2 id="style-explain" className="mt-1 font-display text-xl font-bold tracking-tight">
                {meta.name}
              </h2>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{meta.summary}</p>
              <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
                <span className="font-semibold text-ink">Optimises:</span> {meta.optimizes} <span className="font-semibold text-ink">Gate owner:</span>{" "}
                {meta.governance}.
              </p>
            </div>
            <div className="w-full max-w-xs shrink-0 rounded-xl border border-line bg-paper p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold">
                <Sprout size={13} className="text-mint-700" aria-hidden="true" /> Worked example
              </p>
              <p className="mt-1 text-[13px] leading-snug font-semibold">{meta.example.name}</p>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{meta.example.summary}</p>
              <p className="mt-2 text-[11px] text-ink-3">
                {meta.stages.length} stages · {meta.cadence}
              </p>
              <p className="mt-1 text-[11px] font-semibold text-mint-800">
                {stagesCoverAllPhases(style) ? "Covers all seven SDLC phases" : "Stage plan incomplete"}
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-4 border-t border-line pt-4 lg:grid-cols-2">
            <div>
              <p className="eyebrow">Stages over the same seven SDLC phases</p>
              <div className="mt-2">
                <StageChain style={style} />
              </div>
              <div className="mt-3 space-y-1.5">
                {meta.stages.map((stage, index) => {
                  const reference = boardProjects[0];
                  const statuses = stage.phases.map(
                    (key) => reference.phases.find((phase) => phase.phase === key)?.status ?? "pending",
                  );
                  return (
                    <div key={stage.name} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                      <span className="w-4 shrink-0 font-mono text-[10px] text-ink-3">{index + 1}</span>
                      <span className="min-w-0 flex-1 font-semibold">{stage.name}</span>
                      {stage.phases.map((key) => (
                        <span key={key} className="rounded-full bg-paper px-1.5 py-0.5 text-[10px] text-ink-2 ring-1 ring-line ring-inset">
                          {SDLC_PHASES.find((phase) => phase.key === key)?.name}
                        </span>
                      ))}
                      <Chip tone={statuses.every((status) => status === "completed") ? "mint" : "neutral"}>
                        {statuses.every((status) => status === "completed") ? "Gate closed" : PHASE_STATUS_LABEL[statuses[0]]}
                      </Chip>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="eyebrow">Ceremonies</p>
                <ul className="mt-1.5 space-y-1 text-[12px] leading-relaxed text-ink-2">
                  {meta.ceremonies.map((ceremony) => (
                    <li key={ceremony} className="flex items-start gap-1.5">
                      <CircleCheck size={12} className="mt-1 shrink-0 text-mint-600" aria-hidden="true" />
                      {ceremony}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="eyebrow">Artifacts</p>
                <ul className="mt-1.5 space-y-1 text-[12px] leading-relaxed text-ink-2">
                  {meta.artifacts.map((artifact) => (
                    <li key={artifact} className="flex items-start gap-1.5">
                      <ShieldCheck size={12} className="mt-1 shrink-0 text-lake-500" aria-hidden="true" />
                      {artifact}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {example && (
          <p className="rounded-xl border border-line bg-sun-100/60 px-3 py-2 text-[12px] leading-relaxed text-sun-800">
            No live project runs {meta.name} yet, so the board below shows the worked example. Open a project from the project
            board and pick this style to see your own data here.
          </p>
        )}

        <StyleVisualisation style={style} projects={boardProjects} workspace={workspace} assigneeName={assigneeName} example={example} />

        {/* Per-style portfolio rows, so management sees who is running the style. */}
        {styleProjects.length > 0 && (
          <section className="card p-4 sm:p-5" aria-labelledby="projection-projects">
            <ProjectionHeader count={styleProjects.length} />
            <div className="mt-1.5">
              <ProjectionLegend />
            </div>
            {!styleProjects.some((project) => projectRisk(project, today).kind === "projected") && <ProjectionNoData />}
            <div className="mt-3 space-y-2.5">
              {styleProjects.map((project) => (
                <ProjectionPanel key={project.id} project={project} today={today} />
              ))}
            </div>
          </section>
        )}

        {styleProjects.length > 0 && (
          <section className="card p-4 sm:p-5" aria-labelledby="style-projects">
            <h2 id="style-projects" className="font-display text-lg font-bold">
              {meta.name} projects
            </h2>
            <ul className="mt-3 divide-y divide-line">
              {styleProjects.map((project) => {
                const lead = project.leadId ? agentById.get(project.leadId) : undefined;
                const current = project.phases.find((phase) => phase.status !== "completed");
                return (
                  <li key={project.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                    <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-2 ring-1 ring-line ring-inset">
                      {project.code}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold">{project.name}</span>
                      <span className="block truncate text-[11px] text-ink-3">
                        {current ? `${current.name} · ${stageForPhase(style, current.phase).name}` : "All phases complete"} ·{" "}
                        {project.tasks.length} tasks
                      </span>
                    </span>
                    {lead && (
                      <span className="flex items-center gap-1.5 text-[11px] text-ink-2">
                        <BotAvatar agent={lead} size={20} /> {lead.name}
                      </span>
                    )}
                    <span className="w-24">
                      <Progress value={project.progress} label={`${project.name} progress`} />
                    </span>
                    <span className="w-9 text-right font-mono text-[12px] font-semibold tabular-nums">{project.progress}%</span>
                    <HealthBadge health={project.health} />
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {/* The five styles side by side. */}
      <section className="card mt-6 overflow-hidden" aria-labelledby="style-compare">
        <div className="p-4 sm:p-5">
          <h2 id="style-compare" className="font-display text-lg font-bold">
            The five styles at a glance
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            Same seven SDLC phases, different control model. The example column is what management would open for each style.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-t border-line text-left text-[12px]">
            <thead>
              <tr className="bg-paper text-[11px] tracking-wide uppercase text-ink-3">
                <th scope="col" className="px-4 py-2 font-semibold">Style</th>
                <th scope="col" className="px-4 py-2 font-semibold">Visualisation</th>
                <th scope="col" className="px-4 py-2 font-semibold">Best for</th>
                <th scope="col" className="px-4 py-2 font-semibold">Example</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">Projects</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">Progress</th>
                <th scope="col" className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {MANAGEMENT_STYLE_LIST.map((entry) => {
                const rollup = rollups.find((item) => item.style === entry.key);
                const Icon = VISUALISATION_ICON[entry.visualization];
                return (
                  <tr key={entry.key} className={`border-t border-line ${entry.key === style ? "bg-mint-50/60" : ""}`}>
                    <th scope="row" className="px-4 py-2.5 font-semibold whitespace-nowrap">{entry.name}</th>
                    <td className="px-4 py-2.5 text-ink-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon size={13} className="text-ink-3" aria-hidden="true" />
                        {VISUALISATION_LABEL[entry.visualization]}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-ink-2">{entry.optimizes}</td>
                    <td className="px-4 py-2.5 text-ink-2">{entry.example.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{rollup?.count ?? 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{rollup?.averageProgress ?? 0}%</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-pressed={entry.key === style}
                        onClick={() => {
                          setStyle(entry.key);
                          document.getElementById("style-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
                        }}
                      >
                        {entry.key === style ? "Showing" : "Show"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
