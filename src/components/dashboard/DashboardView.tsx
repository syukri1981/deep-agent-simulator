"use client";

import { Archive, ChevronDown, LayoutPanelTop, RotateCcw, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { archiveProject, setProjectManagementStyle, updateTaskStatus } from "@/app/actions";
import { ScrumNotes } from "@/components/office/panels";
import { BotAvatar, Chip, HEALTH_META, HealthBadge, LocalTime, PageHeader, Progress, STATUS_META } from "@/components/ui";
import { NewProjectForm, ProjectRoleBar } from "@/components/dashboard/ProjectAdmin";
import ProjectLifecyclePanel, { LifecycleStrip } from "@/components/dashboard/ProjectLifecyclePanel";
import { dueLabel, fmtDay } from "@/lib/projects";
import { MANAGEMENT_STYLE_LIST, MANAGEMENT_STYLE_META, type ManagementStyleKey } from "@/lib/management-style";
import { fmtMin } from "@/lib/schedule";
import { actingBotFor, canManageProject, priorityLevelLabel, type ActingRole } from "@/lib/project-policy";
import type {
  AgentDTO,
  ProjectDTO,
  TaskDTO,
  TaskStatus,
  VerificationLinkDTO,
  VerificationSnapshotDTO,
  Workspace,
} from "@/lib/types";
import { PROVIDER_LABEL, TASK_STATUSES, TASK_STATUS_LABEL } from "@/lib/types";

const STATUS_ORDER: TaskStatus[] = ["blocked", "in_progress", "review", "todo", "done"];

function Kpi({ label, value, children, tone = "text-ink" }: { label: string; value: string; children?: ReactNode; tone?: string }) {
  return (
    <div className="card flex flex-col p-4 sm:p-5">
      <p className="text-[13px] font-medium text-ink-2">{label}</p>
      <p className={`mt-2 font-display text-[clamp(1.75rem,4vw,2.375rem)] leading-none font-bold tracking-tight tabular-nums ${tone}`}>{value}</p>
      <div className="mt-auto pt-3 text-[13px] leading-snug text-ink-2">{children}</div>
    </div>
  );
}

export default function DashboardView({
  workspace,
  role,
  initialProjectId = null,
  today,
  verificationLink,
  verificationSnapshot,
  verificationConfigured,
  verificationRasqHref,
  phaseGatesEnabled = false,
  gateAuthenticated = false,
  gateCanDecide = false,
  gateRiskAcceptanceEnabled = false,
}: {
  workspace: Workspace;
  role: ActingRole;
  /** Set by `/dashboard?project=…` so a cross-link opens straight into that project. */
  initialProjectId?: number | null;
  /** Today as an ISO day, from the server, so the projection is reproducible. */
  today: string;
  /** Verification evidence for the requested project (links-only mode when absent). */
  verificationLink: VerificationLinkDTO | null;
  verificationSnapshot: VerificationSnapshotDTO | null;
  verificationConfigured: boolean;
  verificationRasqHref: string | null;
  phaseGatesEnabled?: boolean;
  gateAuthenticated?: boolean;
  gateCanDecide?: boolean;
  gateRiskAcceptanceEnabled?: boolean;
}) {
  const { projects, agents, models, connections, projectPolicy } = workspace;
  // A model is usable when its selected numeric slot is set; slot names stay server-side.
  const modelReady = (model: { provider: Workspace["models"][number]["provider"]; keySlotIndex: number | null }) => {
    const slots = workspace.requestOptions.keySlots[model.provider] ?? [];
    if (model.keySlotIndex !== null) return Boolean(slots[model.keySlotIndex]);
    return connections[model.provider];
  };
  const router = useRouter();
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const active = useMemo(() => projects.filter((project) => !project.archivedAt), [projects]);
  const archived = useMemo(() => projects.filter((project) => project.archivedAt), [projects]);
  const actor = useMemo(() => actingBotFor(role, agents), [role, agents]);
  const [open, setOpen] = useState<Set<number>>(() => new Set(initialProjectId === null ? [] : [initialProjectId]));
  const [savingTask, setSavingTask] = useState<number | null>(null);
  const [taskError, setTaskError] = useState<{ id: number; message: string } | null>(null);
  const [scrumBusy, setScrumBusy] = useState<number | null>(null);
  const [scrumError, setScrumError] = useState<{ id: number; message: string } | null>(null);
  const [projectBusy, setProjectBusy] = useState<number | null>(null);
  const [projectMessage, setProjectMessage] = useState<{ id: number; tone: "ok" | "error"; text: string } | null>(null);
  const [styleBusy, setStyleBusy] = useState<number | null>(null);
  const [styleMessage, setStyleMessage] = useState<{ id: number; tone: "ok" | "error"; text: string } | null>(null);
  const [, startTransition] = useTransition();

  const allTasks = active.flatMap((p) => p.tasks);
  const totalPoints = allTasks.reduce((s, t) => s + t.points, 0);
  const donePoints = allTasks.reduce((s, t) => s + (t.status === "done" ? t.points : 0), 0);
  const portfolio = totalPoints ? Math.round((donePoints / totalPoints) * 100) : 0;
  const count = (status: TaskStatus) => allTasks.filter((t) => t.status === status).length;
  const onTrack = active.filter((p) => p.health === "on_track" || p.health === "done").length;
  const atRisk = active.filter((p) => p.health === "at_risk").length;
  const offTrack = active.filter((p) => p.health === "off_track").length;
  const blocked = count("blocked");
  const blockedProjects = active.filter((p) => p.tasks.some((t) => t.status === "blocked")).length;
  const completedPhases = active.reduce((sum, p) => sum + p.phases.filter((phase) => phase.status === "completed").length, 0);
  const totalPhases = active.length * 7;

  const workload = useMemo(() => {
    const rows = agents
      .map((a) => ({ agent: a, open: allTasks.filter((t) => t.assigneeId === a.id && t.status !== "done").length }))
      .filter((r) => r.open > 0)
      .sort((a, b) => b.open - a.open);
    const max = Math.max(1, ...rows.map((r) => r.open));
    return { rows: rows.slice(0, 8), max };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, projects]);

  const modelMix = models
    .map((m) => ({ model: m, bots: agents.filter((a) => a.modelId === m.id).length }))
    .filter((r) => r.bots > 0)
    .sort((a, b) => b.bots - a.bots);

  function toggle(id: number) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function changeStatus(task: TaskDTO, status: TaskStatus) {
    setSavingTask(task.id);
    setTaskError(null);
    startTransition(async () => {
      try {
        const res = await updateTaskStatus(task.id, status);
        if (!res.ok) setTaskError({ id: task.id, message: res.error });
        else router.refresh();
      } catch {
        setTaskError({ id: task.id, message: "The task could not be updated. Check your connection and try again." });
      } finally {
        setSavingTask(null);
      }
    });
  }

  async function runStandup(project: ProjectDTO) {
    setScrumBusy(project.id);
    setScrumError(null);
    try {
      const res = await fetch("/api/scrum", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: project.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "The stand-up notes could not be saved.");
      setOpen((prev) => new Set(prev).add(project.id));
      router.refresh();
    } catch (err) {
      setScrumError({
        id: project.id,
        message:
          err instanceof Error && !(err instanceof TypeError)
            ? err.message
            : "The stand-up could not be run. Check your connection and try again.",
      });
    } finally {
      setScrumBusy(null);
    }
  }

  async function changeStyle(project: ProjectDTO, style: ManagementStyleKey) {
    if (style === project.managementStyle) return;
    setStyleBusy(project.id);
    setStyleMessage(null);
    try {
      const res = await setProjectManagementStyle(project.id, style);
      if (!res.ok) setStyleMessage({ id: project.id, tone: "error", text: res.error });
      else {
        setStyleMessage({
          id: project.id,
          tone: "ok",
          text: `${project.name} now runs under ${MANAGEMENT_STYLE_META[style].name}. Its seven SDLC phases are unchanged.`,
        });
        router.refresh();
      }
    } catch {
      setStyleMessage({ id: project.id, tone: "error", text: "The delivery style could not be changed. Check your connection and try again." });
    } finally {
      setStyleBusy(null);
    }
  }

  async function removeProject(project: ProjectDTO, restore = false) {
    const rule = canManageProject(role, project);
    if (!rule.ok) {
      setProjectMessage({ id: project.id, tone: "error", text: rule.error ?? "This view cannot remove the project." });
      return;
    }
    if (!restore && !window.confirm(`Remove ${project.name} from the board? It is archived with its full history, not deleted.`)) return;
    setProjectBusy(project.id);
    setProjectMessage(null);
    try {
      const res = await archiveProject(project.id, restore);
      if (!res.ok) setProjectMessage({ id: project.id, tone: "error", text: res.error });
      else {
        setProjectMessage({
          id: project.id,
          tone: "ok",
          text: restore ? `${project.name} is back on the board.` : `${project.name} was archived with its history.`,
        });
        router.refresh();
      }
    } catch {
      setProjectMessage({ id: project.id, tone: "error", text: "The project could not be updated. Check your connection and try again." });
    } finally {
      setProjectBusy(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Portfolio" title="Project dashboard">
        Every project carries the full seven-phase SDLC lifecycle. Progress is the share of story points delivered; health is
        worked out from that progress, the time left and anything blocked, so it changes as soon as a task does.
      </PageHeader>

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <ProjectRoleBar role={role} />
        <NewProjectForm role={role} agents={agents} />
      </div>

      {active.length === 0 ? (
        <div className="card mt-8 p-8 text-center">
          <h2 className="font-display text-xl font-bold">No projects on the board</h2>
          <p className="mx-auto mt-2 max-w-md text-[15px] leading-relaxed text-ink-2">
            {workspace.enterpriseMode === "clean"
              ? "Your clean enterprise is ready for Day Zero. Create your first project above; the workspace will initialize its seven SDLC phases without demo backfills."
              : "Open a project above and it will be planned across all seven SDLC phases, staffed, reviewed and reported here."}
          </p>
          {workspace.enterpriseMode === "clean" && <Link href="/agents" className="btn btn-outline mt-4">Enterprise lifecycle settings</Link>}
        </div>
      ) : (
        <>
          <section aria-label="Portfolio summary" className="mt-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Kpi label="Portfolio progress" value={`${portfolio}%`}>
              <Progress value={portfolio} label="Portfolio progress" />
              <p className="mt-2">
                {donePoints} of {totalPoints} points delivered
              </p>
            </Kpi>
            <Kpi label="Projects on track" value={`${onTrack} of ${active.length}`}>
              {atRisk + offTrack === 0 ? (
                "Nothing needs attention."
              ) : (
                <span className="flex flex-wrap gap-1.5">
                  {atRisk > 0 && <Chip tone="sun" dot>{atRisk} at risk</Chip>}
                  {offTrack > 0 && <Chip tone="clay" dot>{offTrack} off track</Chip>}
                </span>
              )}
            </Kpi>
            <Kpi label="SDLC phases complete" value={`${completedPhases} of ${totalPhases}`}>
              {`${allTasks.length} tasks across ${active.length} ${active.length === 1 ? "project" : "projects"} · ${blocked} blocked`}
            </Kpi>
            <Kpi label="Blocked tasks" value={String(blocked)} tone={blocked ? "text-clay-800" : "text-ink"}>
              {blocked ? `Across ${blockedProjects} ${blockedProjects === 1 ? "project" : "projects"}. Unblock these first.` : "Nothing is blocked."}
            </Kpi>
          </section>

          <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <section aria-label="Projects" className="space-y-4">
              {active.map((p) => {
                const lead = p.leadId ? byId.get(p.leadId) : undefined;
                const isOpen = open.has(p.id);
                const sorted = [...p.tasks].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
                const canRemove = canManageProject(role, p);
                return (
                  <article key={p.id} className="card p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-64">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-2 ring-1 ring-line ring-inset">{p.code}</span>
                          <Chip tone={p.priorityLevel <= 2 ? "clay" : p.priorityLevel === 3 ? "lake" : "neutral"}>{priorityLevelLabel(p.priorityLevel)}</Chip>
                          {p.kind === "bugfix" && <Chip tone="plum">Bug fix / patch</Chip>}
                          <Link
                            href={`/management?style=${p.managementStyle}&project=${p.id}`}
                            className="rounded-full"
                            title={`Open the ${MANAGEMENT_STYLE_META[p.managementStyle].name} view for ${p.name}`}
                          >
                            <Chip tone={MANAGEMENT_STYLE_META[p.managementStyle].tone} dot>
                              {MANAGEMENT_STYLE_META[p.managementStyle].short}
                            </Chip>
                          </Link>
                        </div>
                        <h2 className="mt-2 font-display text-[22px] leading-tight font-bold tracking-tight">{p.name}</h2>
                        <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-ink-2">{p.summary}</p>
                      </div>
                      <HealthBadge health={p.health} />
                    </div>

                    <div className="mt-4">
                      <LifecycleStrip project={p} />
                    </div>

                    <div className="mt-5">
                      <div className="mb-2 flex items-baseline justify-between gap-3 text-[13px]">
                        <p>
                          <span className="font-mono text-xl font-semibold tabular-nums">{p.progress}%</span>{" "}
                          <span className="text-ink-2">delivered</span>
                        </p>
                        <p className="text-right text-ink-2">
                          Expected by today: <span className="font-mono font-semibold text-ink">{p.expected}%</span>
                        </p>
                      </div>
                      <Progress value={p.progress} expected={p.expected} barClass={HEALTH_META[p.health].bar} label={`${p.name} progress`} />
                    </div>

                    <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink-2">
                      {TASK_STATUSES.map((s) => {
                        const n = p.tasks.filter((t) => t.status === s).length;
                        if (!n) return null;
                        return (
                          <li key={s} className="flex items-center gap-1.5">
                            <span className={`size-2 rounded-full ${STATUS_META[s].bar}`} aria-hidden="true" />
                            <span className={s === "blocked" ? "font-semibold text-clay-800" : ""}>
                              {n} {TASK_STATUS_LABEL[s].toLowerCase()}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-4 text-sm sm:grid-cols-4">
                      <div>
                        <dt className="text-[12px] text-ink-3">Lead</dt>
                        <dd className="mt-1 flex items-center gap-2 font-semibold">
                          {lead ? (
                            <>
                              <BotAvatar agent={lead} size={24} />
                              {lead.name}
                            </>
                          ) : (
                            "Unassigned"
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[12px] text-ink-3">Team</dt>
                        <dd className="mt-1 flex items-center">
                          <span className="flex -space-x-1.5">
                            {p.memberIds.slice(0, 5).map((id) => {
                              const a = byId.get(id);
                              return a ? (
                                <span key={id} className="rounded-[9px] ring-2 ring-surface" title={`${a.name}, ${a.title}`}>
                                  <BotAvatar agent={a} size={24} />
                                </span>
                              ) : null;
                            })}
                          </span>
                          <span className="ml-2 text-[13px] text-ink-2">{p.memberIds.length} bots</span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[12px] text-ink-3">Deadline</dt>
                        <dd className={`mt-1 font-semibold ${p.daysLeft < 0 ? "text-clay-800" : ""}`}>
                          {fmtDay(p.dueDate)} <span className="font-normal text-ink-2">· {dueLabel(p.daysLeft)}</span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[12px] text-ink-3">Daily stand-up</dt>
                        <dd className="mt-1 font-mono font-semibold">{fmtMin(p.standupMin)}</dd>
                      </div>
                    </dl>

                    <div className="mt-5 flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        className="btn btn-outline"
                        aria-expanded={isOpen}
                        aria-controls={`project-${p.id}-detail`}
                        onClick={() => toggle(p.id)}
                      >
                        {isOpen ? "Hide detail" : "Lifecycle, team and tasks"}
                        <ChevronDown size={16} className={`transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                      </button>
                      <button type="button" className="btn btn-ghost" disabled={scrumBusy === p.id} onClick={() => void runStandup(p)}>
                        <Users size={16} aria-hidden="true" />
                        {scrumBusy === p.id ? "Collecting updates…" : "Run a stand-up"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={projectBusy === p.id}
                        aria-label={`Remove ${p.name} from the board`}
                        title={canRemove.ok ? "Remove and archive this project" : canRemove.error}
                        onClick={() => void removeProject(p)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        {projectBusy === p.id ? "Removing…" : "Remove"}
                      </button>
                    </div>
                    {scrumError?.id === p.id && (
                      <p role="alert" className="error-text">
                        {scrumError.message}
                      </p>
                    )}
                    {projectMessage?.id === p.id && (
                      <p role={projectMessage.tone === "error" ? "alert" : "status"} className={`mt-2 text-[13px] font-medium ${projectMessage.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
                        {projectMessage.text}
                      </p>
                    )}

                    {isOpen && (
                      <div id={`project-${p.id}-detail`} className="rise mt-5 space-y-6 border-t border-line pt-5">
                        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-line bg-paper p-3">
                          <div className="min-w-0 flex-1 basis-64">
                            <h3 className="text-[13px] font-semibold">Delivery style</h3>
                            <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">
                              {MANAGEMENT_STYLE_META[p.managementStyle].tagline}. {MANAGEMENT_STYLE_META[p.managementStyle].stages.length} stages over the same seven SDLC phases.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              className="field min-h-9 w-56 py-0 text-[13px]"
                              aria-label={`Delivery style of ${p.name}`}
                              value={p.managementStyle}
                              disabled={styleBusy === p.id}
                              onChange={(event) => void changeStyle(p, event.target.value as ManagementStyleKey)}
                            >
                              {MANAGEMENT_STYLE_LIST.map((entry) => (
                                <option key={entry.key} value={entry.key}>
                                  {entry.name}
                                </option>
                              ))}
                            </select>
                            <Link href={`/management?style=${p.managementStyle}&project=${p.id}`} className="btn btn-outline btn-sm">
                              <LayoutPanelTop size={14} aria-hidden="true" />
                              Visualise
                            </Link>
                          </div>
                        </div>
                        {styleMessage?.id === p.id && (
                          <p role={styleMessage.tone === "error" ? "alert" : "status"} className={`-mt-3 text-[12px] font-medium ${styleMessage.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
                            {styleMessage.text}
                          </p>
                        )}

                        <ProjectLifecyclePanel
                          project={p}
                          projects={projects}
                          agents={agents}
                          role={role}
                          maxProjectsPerStaff={projectPolicy.maxProjectsPerStaff}
                          actor={actor}
                          today={today}
                          verificationLink={p.id === initialProjectId ? verificationLink : null}
                          verificationSnapshot={p.id === initialProjectId ? verificationSnapshot : null}
                          verificationConfigured={verificationConfigured}
                          verificationRasqHref={verificationRasqHref}
                          phaseGatesEnabled={phaseGatesEnabled}
                          gateAuthenticated={gateAuthenticated}
                          gateCanDecide={gateCanDecide}
                          gateRiskAcceptanceEnabled={gateRiskAcceptanceEnabled}
                        />

                        <div>
                          <h3 className="eyebrow mb-2">Tasks</h3>
                          {sorted.length === 0 ? (
                            <p className="text-sm text-ink-2">This project has no tasks yet.</p>
                          ) : (
                            <ul className="divide-y divide-line">
                              {sorted.map((t) => {
                                const who = t.assigneeId ? byId.get(t.assigneeId) : undefined;
                                return (
                                  <li key={t.id} className="py-3">
                                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-4">
                                      <div className="min-w-0 flex-1">
                                        <p className={`text-[15px] leading-snug font-medium ${t.status === "done" ? "text-ink-3 line-through decoration-line-2" : ""}`}>{t.title}</p>
                                        <p className="mt-1 flex items-center gap-2 text-[12px] text-ink-3">
                                          {who ? (
                                            <>
                                              <BotAvatar agent={who} size={18} />
                                              <span className="text-ink-2">{who.name}</span>
                                            </>
                                          ) : (
                                            <span>Unassigned</span>
                                          )}
                                          <span aria-hidden="true">·</span>
                                          <span className="font-mono">{t.points} pts</span>
                                        </p>
                                      </div>
                                      <div className="flex items-center gap-2">
                                        <span className={`size-2 shrink-0 rounded-full ${STATUS_META[t.status].bar}`} aria-hidden="true" />
                                        <select
                                          className="field min-h-10 w-full py-0 text-sm sm:w-40 sm:text-sm"
                                          aria-label={`Status of ${t.title}`}
                                          value={t.status}
                                          disabled={savingTask === t.id}
                                          onChange={(e) => changeStatus(t, e.target.value as TaskStatus)}
                                        >
                                          {TASK_STATUSES.map((s) => (
                                            <option key={s} value={s}>
                                              {TASK_STATUS_LABEL[s]}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    </div>
                                    {taskError?.id === t.id && (
                                      <p role="alert" className="error-text">
                                        {taskError.message}
                                      </p>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>

                        <div>
                          <h3 className="eyebrow mb-2">Latest stand-up</h3>
                          {p.lastScrum ? (
                            <ScrumNotes note={p.lastScrum} agents={byId} />
                          ) : (
                            <p className="rounded-2xl border border-dashed border-line-2 p-4 text-sm leading-relaxed text-ink-2">
                              No stand-up has been recorded for {p.name} yet. Run one here, or call the team into the
                              Scrum room from the office view.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>

            <aside className="space-y-4">
              <section className="card p-5" aria-labelledby="workload">
                <h2 id="workload" className="font-display text-lg font-bold">
                  Open work by bot
                </h2>
                <p className="mt-1 text-[13px] text-ink-2">Tasks not yet done, per assignee. A bot carries at most {projectPolicy.maxProjectsPerStaff} projects.</p>
                {workload.rows.length === 0 ? (
                  <p className="mt-4 text-sm text-ink-2">Every task is done.</p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {workload.rows.map(({ agent, open: n }: { agent: AgentDTO; open: number }) => (
                      <li key={agent.id} className="flex items-center gap-3">
                        <BotAvatar agent={agent} size={26} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2 text-[13px]">
                            <span className="truncate font-semibold">{agent.name}</span>
                            <span className="font-mono text-ink-2">{n}</span>
                          </div>
                          <div className="mt-1 h-1.5 rounded-full bg-line">
                            <div className="h-full rounded-full bg-mint-500" style={{ width: `${(n / workload.max) * 100}%` }} />
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card p-5" aria-labelledby="models">
                <h2 id="models" className="font-display text-lg font-bold">
                  Models at work
                </h2>
                <p className="mt-1 text-[13px] text-ink-2">Which AI model each bot is running on.</p>
                {modelMix.length === 0 ? (
                  <p className="mt-4 text-sm text-ink-2">No bot has a model assigned yet.</p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {modelMix.map(({ model, bots }) => (
                      <li key={model.id} className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">{model.label}</p>
                          <p className="text-[12px] text-ink-3">
                            {PROVIDER_LABEL[model.provider]} · {modelReady(model) ? "connected" : "local assistant"}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[13px] text-ink-2">
                          {bots} {bots === 1 ? "bot" : "bots"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <Link href="/agents" className="btn btn-outline mt-5 w-full">
                  Assign models and skills
                </Link>
              </section>

              <section className="card p-5" aria-labelledby="policy">
                <h2 id="policy" className="flex items-center gap-2 font-display text-lg font-bold">
                  <Archive size={17} className="text-ink-3" aria-hidden="true" />
                  Project policy
                </h2>
                <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-ink-2">
                  <li>CTO opens and removes any project, including priority level 1–2.</li>
                  <li>Manager, GM and VP open or remove level 3–5 or a bug fix / patch.</li>
                  <li>Managers staff projects; a bot carries {projectPolicy.maxProjectsPerStaff} at most.</li>
                  <li>Managers move the SDLC status; the CTO asks them to.</li>
                </ul>
                <Link href="/agents" className="btn btn-outline mt-4 w-full">
                  Change the limit in CEO settings
                </Link>
              </section>
            </aside>
          </div>
        </>
      )}

      {archived.length > 0 && (
        <section className="card mt-6 p-5" aria-labelledby="archived">
          <h2 id="archived" className="font-display text-lg font-bold">
            Archived projects
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            Removed projects keep their phases, reviews, reports, staffing and audit trail. Restore one if it comes back.
          </p>
          <ul className="mt-3 divide-y divide-line">
            {archived.map((p) => {
              const rule = canManageProject(role, p);
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
                  <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-2 ring-1 ring-line ring-inset">{p.code}</span>
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{p.name}</span>
                  <span className="text-[12px] text-ink-3">
                    {priorityLevelLabel(p.priorityLevel)}
                    {p.archivedAt ? (
                      <>
                        {" · archived "}
                        <LocalTime iso={p.archivedAt} mode="datetime" />
                      </>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={projectBusy === p.id}
                    title={rule.ok ? "Restore this project" : rule.error}
                    onClick={() => void removeProject(p, true)}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Restore
                  </button>
                  {projectMessage?.id === p.id && (
                    <p role={projectMessage.tone === "error" ? "alert" : "status"} className={`w-full text-[12px] font-medium ${projectMessage.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
                      {projectMessage.text}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
