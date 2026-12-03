"use client";

import { Check, ChevronDown, ClipboardList, FileText, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  assignProjectMember,
  generateProjectPhaseReports,
  removeProjectMember,
  requestProjectStatusUpdate,
  resolveProjectStatusRequest,
  setProjectPhaseStatus,
} from "@/app/actions";
import PocAdvisoryReviews from "@/components/tool-approvals/PocAdvisoryReviews";
import PhaseGatePanel from "@/components/dashboard/PhaseGatePanel";
import { reviewPhaseDecision } from "@/lib/poc-approval-review";
import ProjectionPanel from "@/components/risk/ProjectionPanel";
import VerificationPanel from "@/components/dashboard/VerificationPanel";
import { BotAvatar, Chip, LocalTime, Progress, type Tone } from "@/components/ui";
import { pullVerificationEvidence } from "@/app/actions";
import type { ActionResult } from "@/lib/types";
import { PHASE_STATUS_LABEL, phaseMeta, type PhaseStatus } from "@/lib/sdlc";
import {
  canAssignStaff,
  canRequestStatusUpdate,
  canUpdateProjectStatus,
  priorityLevelLabel,
  projectLoadByAgent,
  PROJECT_KIND_LABEL,
  staffableAgents,
  statusRequestTargets,
  type ActingRole,
} from "@/lib/project-policy";
import type {
  AgentDTO,
  ProjectDTO,
  ProjectPhaseDTO,
  ReportKind,
  VerificationLinkDTO,
  VerificationSnapshotDTO,
} from "@/lib/types";

const PHASE_TONE: Record<PhaseStatus, Tone> = {
  completed: "mint",
  review: "lake",
  in_progress: "plum",
  pending: "neutral",
};

const REQUEST_TONE: Record<string, Tone> = { open: "sun", done: "mint", cancelled: "neutral" };

const byId = (agents: AgentDTO[], id: number | null) => (id === null ? undefined : agents.find((agent) => agent.id === id));

/** The seven phase pips shown on every project card. */
export function LifecycleStrip({ project }: { project: ProjectDTO }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label={`SDLC lifecycle of ${project.name}`}>
      {project.phases.map((phase) => (
        <li key={phase.phase}>
          <span
            className={`flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
              phase.status === "pending"
                ? "bg-paper text-ink-3 ring-1 ring-line ring-inset"
                : phase.status === "completed"
                  ? "bg-mint-100 text-mint-800"
                  : phase.status === "review"
                    ? "bg-lake-100 text-lake-800"
                    : "bg-plum-100 text-plum-800"
            }`}
            title={`${phase.name}: ${PHASE_STATUS_LABEL[phase.status]}`}
          >
            <span className="font-mono">{phase.position}</span>
            {phase.name}
          </span>
        </li>
      ))}
    </ol>
  );
}

function ReportCard({ kind, phase }: { kind: ReportKind; phase: ProjectPhaseDTO }) {
  const [open, setOpen] = useState(false);
  const versions = phase.reports.filter((report) => report.kind === kind);
  const latest = versions[0];
  if (!latest) {
    return (
      <div className="rounded-xl border border-dashed border-line-2 p-3 text-[13px] leading-relaxed text-ink-2">
        No {kind} on file for {phase.name.toLowerCase()} yet. Generate one to record the decision and the evidence.
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-line bg-paper p-3">
      <div className="flex items-start gap-2">
        {kind === "review" ? (
          <ShieldCheck size={15} className="mt-0.5 shrink-0 text-lake-800" aria-hidden="true" />
        ) : (
          <FileText size={15} className="mt-0.5 shrink-0 text-mint-800" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold tracking-wide text-ink-3 uppercase">{kind}</p>
          <p className="mt-1 text-[13px] leading-relaxed font-medium">{latest.summary}</p>
          {open && <p className="mt-2 text-[13px] leading-relaxed whitespace-pre-line text-ink-2">{latest.body}</p>}
          <p className="mt-1.5 text-[11px] text-ink-3">
            {latest.source === "model" ? `Written by ${latest.sourceLabel}` : "Written by the local assistant from workspace records"}
            {" · "}
            <LocalTime iso={latest.createdAt} mode="datetime" />
            {versions.length > 1 ? ` · ${versions.length - 1} earlier version${versions.length === 2 ? "" : "s"} on file` : ""}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm shrink-0" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? "Less" : "Read"}
        </button>
      </div>
    </div>
  );
}

function PhaseRow({
  project,
  phase,
  role,
  actor,
  agents,
  phaseGatesEnabled = false,
  gateAuthenticated = false,
  gateCanDecide = false,
  gateRiskAcceptanceEnabled = false,
}: {
  project: ProjectDTO;
  phase: ProjectPhaseDTO;
  role: ActingRole;
  actor: AgentDTO | null;
  agents: AgentDTO[];
  phaseGatesEnabled?: boolean;
  gateAuthenticated?: boolean;
  gateCanDecide?: boolean;
  gateRiskAcceptanceEnabled?: boolean;
}) {
  const router = useRouter();
  const meta = phaseMeta(phase.phase);
  const [busy, setBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [reviewStatus, setReviewStatus] = useState<PhaseStatus>("completed");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);
  const canMove = canUpdateProjectStatus(role).ok;
  const gateAvailable = phaseGatesEnabled && gateAuthenticated;
  const reviewers = agents
    .filter((agent) => project.memberIds.includes(agent.id) || project.leadId === agent.id)
    .map((agent) => ({ id: agent.id, name: agent.name }));
  const reviewCount = phase.reports.filter((report) => report.kind === "review").length;
  const reportCount = phase.reports.filter((report) => report.kind === "report").length;

  async function writeReports() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await generateProjectPhaseReports(project.id, phase.phase);
      if (!res.ok) setMessage({ tone: "error", text: res.error });
      else {
        setMessage({ tone: "ok", text: res.data.review.source === "model" ? "Review and report saved." : "Review and report generated from workspace records." });
        setOpen(true);
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: "The review and report could not be generated. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function moveStatus(status: PhaseStatus) {
    setStatusBusy(true);
    setMessage(null);
    try {
      const res = await setProjectPhaseStatus(project.id, phase.phase, status);
      if (!res.ok) setMessage({ tone: "error", text: res.error });
      else router.refresh();
    } catch {
      setMessage({ tone: "error", text: "The status could not be updated. Check your connection and try again." });
    } finally {
      setStatusBusy(false);
    }
  }

  return (
    <li className="rounded-2xl border border-line bg-surface p-3.5">
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-paper font-mono text-[12px] font-bold text-ink-2 ring-1 ring-line ring-inset">
          {phase.position}
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-display text-[15px] font-bold">{phase.name}</p>
            <Chip tone={PHASE_TONE[phase.status]} dot={phase.status !== "completed"}>
              {PHASE_STATUS_LABEL[phase.status]}
            </Chip>
            <span className="text-[12px] text-ink-3">{meta.deliverable}</span>
          </div>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{meta.goal}</p>
          <p className="mt-1 text-[11px] text-ink-3">
            {phase.completedAt ? (
              <>
                Completed <LocalTime iso={phase.completedAt} mode="datetime" />
              </>
            ) : phase.startedAt ? (
              <>
                Started <LocalTime iso={phase.startedAt} mode="datetime" />
              </>
            ) : (
              "Not started"
            )}
            {reviewCount > 0 || reportCount > 0 ? ` · ${reviewCount} review${reviewCount === 1 ? "" : "s"}, ${reportCount} report${reportCount === 1 ? "" : "s"}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canMove ? (
            <select
              className="field min-h-9 w-36 py-0 text-[13px]"
              aria-label={`Status of the ${phase.name} phase`}
              value={phase.status}
              disabled={statusBusy}
              onChange={(event) => void moveStatus(event.target.value as PhaseStatus)}
            >
              {(Object.keys(PHASE_STATUS_LABEL) as PhaseStatus[]).map((status) => (
                <option key={status} value={status}>
                  {PHASE_STATUS_LABEL[status]}
                </option>
              ))}
            </select>
          ) : null}
          {gateAvailable && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              aria-expanded={gateOpen}
              onClick={() => setGateOpen((value) => !value)}
            >
              {gateOpen ? "Hide gate" : "Gate"}
            </button>
          )}
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => void writeReports()}>
            <ClipboardList size={14} aria-hidden="true" />
            {busy ? "Writing…" : "Write review & report"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? "Hide" : "Open"}
            <ChevronDown size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {canMove && (
        <details className="space-y-2 rounded-lg p-3 ring-1 ring-line">
          <summary className="cursor-pointer text-[13px] font-semibold">Review a phase change with CTO and COO (POC)</summary>
          <label className="block text-[13px]">
            Proposed status (preview only)
            <select className="field ml-2" value={reviewStatus} onChange={(event) => setReviewStatus(event.target.value as PhaseStatus)}>
              {(Object.keys(PHASE_STATUS_LABEL) as PhaseStatus[]).map((status) => <option key={status} value={status}>{PHASE_STATUS_LABEL[status]}</option>)}
            </select>
          </label>
          <PocAdvisoryReviews gateLabeled={phaseGatesEnabled} reviews={reviewPhaseDecision(phase.status, reviewStatus, { reviews: reviewCount, reports: reportCount })} />
        </details>
      )}

      {gateAvailable && gateOpen && (
        <PhaseGatePanel
          projectId={project.id}
          phase={phase.phase}
          phaseName={phase.name}
          canDecide={gateCanDecide && canMove}
          riskAcceptanceEnabled={gateRiskAcceptanceEnabled}
          reviewers={reviewers}
        />
      )}

      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={`mt-2 text-[12px] font-medium ${message.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
          {message.text}
        </p>
      )}

      {open && (
        <div className="rise mt-3 space-y-2">
          <ReportCard kind="review" phase={phase} />
          <ReportCard kind="report" phase={phase} />
          <p className="text-[11px] text-ink-3">
            Reviewed by {actor?.name ?? "the project lead"} · every review and report is stored with the project.
          </p>
        </div>
      )}
    </li>
  );
}

function StaffSection({
  project,
  projects,
  agents,
  role,
  maxProjectsPerStaff,
}: {
  project: ProjectDTO;
  projects: ProjectDTO[];
  agents: AgentDTO[];
  role: ActingRole;
  maxProjectsPerStaff: number;
}) {
  const router = useRouter();
  const [pick, setPick] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const canStaff = canAssignStaff(role).ok;
  const load = useMemo(() => projectLoadByAgent(projects), [projects]);
  const candidates = useMemo(
    () => staffableAgents(agents).filter((agent) => !project.memberIds.includes(agent.id) && agent.id !== project.leadId),
    [agents, project.memberIds, project.leadId],
  );

  async function assign(agentId: number) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await assignProjectMember(project.id, agentId);
      if (!res.ok) setMessage({ tone: "error", text: res.error });
      else {
        setMessage({ tone: "ok", text: "Staff assigned." });
        setPick("");
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: "The assignment could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function unassign(agentId: number) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await removeProjectMember(project.id, agentId);
      if (!res.ok) setMessage({ tone: "error", text: res.error });
      else router.refresh();
    } catch {
      setMessage({ tone: "error", text: "The change could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h3 className="eyebrow mb-2">Staff &amp; workload</h3>
      <p className="mb-3 text-[13px] leading-relaxed text-ink-2">
        {canStaff
          ? `Assign the staff the project needs. A bot can carry at most ${maxProjectsPerStaff} projects; the CEO sets that limit in the console.`
          : `Only IT Management assigns staff. A bot can carry at most ${maxProjectsPerStaff} projects.`}
      </p>
      <ul className="space-y-2">
        {project.leadId !== null && byId(agents, project.leadId) && (
          <li className="flex items-center gap-3 rounded-xl border border-line bg-paper px-3 py-2">
            <BotAvatar agent={byId(agents, project.leadId)!} size={26} />
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
              {byId(agents, project.leadId)!.name} <span className="font-normal text-ink-3">· lead</span>
            </span>
            <span className="font-mono text-[12px] text-ink-2">
              {load.get(project.leadId) ?? 0}/{maxProjectsPerStaff} projects
            </span>
          </li>
        )}
        {project.memberIds.map((id) => {
          const agent = byId(agents, id);
          if (!agent) return null;
          return (
            <li key={id} className="flex items-center gap-3 rounded-xl border border-line bg-paper px-3 py-2">
              <BotAvatar agent={agent} size={26} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                {agent.name} <span className="font-normal text-ink-3">· {agent.title}</span>
              </span>
              <span className="font-mono text-[12px] text-ink-2">
                {load.get(id) ?? 0}/{maxProjectsPerStaff} projects
              </span>
              {canStaff && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label={`Remove ${agent.name} from ${project.name}`}
                  disabled={busy}
                  onClick={() => void unassign(id)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
        {project.memberIds.length === 0 && project.leadId === null && (
          <li className="rounded-xl border border-dashed border-line-2 px-3 py-2 text-[13px] text-ink-2">Nobody is staffed on this project yet.</li>
        )}
      </ul>

      {canStaff && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-48 flex-1">
            <span className="mb-1 block text-[12px] font-medium text-ink-2">Add a bot</span>
            <select className="field" value={pick} disabled={busy} onChange={(event) => setPick(event.target.value)}>
              <option value="">Choose someone…</option>
              {candidates.map((agent) => {
                const used = load.get(agent.id) ?? 0;
                return (
                  <option key={agent.id} value={String(agent.id)} disabled={used >= maxProjectsPerStaff}>
                    {agent.name} · {agent.title} ({used}/{maxProjectsPerStaff})
                  </option>
                );
              })}
            </select>
          </label>
          <button type="button" className="btn btn-primary" disabled={busy || !pick} onClick={() => void assign(Number(pick))}>
            <UserPlus size={16} aria-hidden="true" />
            Assign
          </button>
        </div>
      )}
      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={`mt-2 text-[12px] font-medium ${message.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}

function RequestsSection({
  project,
  agents,
  role,
  actor,
}: {
  project: ProjectDTO;
  agents: AgentDTO[];
  role: ActingRole;
  actor: AgentDTO | null;
}) {
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const canRequest = canRequestStatusUpdate(role).ok;
  const canResolve = canUpdateProjectStatus(role).ok;
  const targets = useMemo(() => statusRequestTargets(agents, actor?.id ?? null), [agents, actor?.id]);
  const open = project.statusRequests.filter((request) => request.status === "open");

  async function send() {
    if (!target) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await requestProjectStatusUpdate({ projectId: project.id, targetId: Number(target), note });
      if (!res.ok) setMessage({ tone: "error", text: res.error });
      else {
        setMessage({ tone: "ok", text: `Asked ${res.data.targetName} for a status update.` });
        setNote("");
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: "The request could not be sent. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function close(id: number, outcome: "done" | "cancelled") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await resolveProjectStatusRequest(id, outcome);
      if (!res.ok) setMessage({ tone: "error", text: res.error });
      else router.refresh();
    } catch {
      setMessage({ tone: "error", text: "The request could not be closed. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h3 className="eyebrow mb-2">Status update requests</h3>
      <p className="mb-3 text-[13px] leading-relaxed text-ink-2">
        {canRequest
          ? "Ask IT Management (Manager and above) to refresh the SDLC status. The request is stored until a manager answers it."
          : "IT Management answers the CTO's status requests by moving the phase status above; open requests close automatically."}
      </p>

      {project.statusRequests.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line-2 p-3 text-[13px] text-ink-2">No status requests on this project.</p>
      ) : (
        <ul className="space-y-2">
          {project.statusRequests.slice(0, 5).map((request) => (
            <li key={request.id} className="rounded-xl border border-line bg-paper p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone={REQUEST_TONE[request.status] ?? "neutral"} dot={request.status === "open"}>
                  {request.status === "open" ? "Open" : request.status === "done" ? "Answered" : "Cancelled"}
                </Chip>
                <p className="min-w-0 flex-1 text-[13px] font-medium">
                  {request.requestedByName} → {request.targetName}
                </p>
                <span className="text-[11px] text-ink-3">
                  <LocalTime iso={request.createdAt} mode="datetime" />
                </span>
              </div>
              {request.note && <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{request.note}</p>}
              <p className="mt-1 text-[11px] text-ink-3">
                {request.status === "open" ? (
                  "Waiting on IT Management."
                ) : request.resolvedAt ? (
                  <>
                    {request.status === "done" ? "Closed" : "Cancelled"} by {request.resolvedByName || "IT Management"} ·{" "}
                    <LocalTime iso={request.resolvedAt} mode="datetime" />
                  </>
                ) : (
                  "Closed"
                )}
              </p>
              {canResolve && request.status === "open" && (
                <div className="mt-2 flex gap-2">
                  <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => void close(request.id, "done")}>
                    <Check size={14} aria-hidden="true" /> Mark answered
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void close(request.id, "cancelled")}>
                    Cancel
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canRequest && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <label>
            <span className="mb-1 block text-[12px] font-medium text-ink-2">Who should update it?</span>
            <select className="field" value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)}>
              <option value="">Choose a manager…</option>
              {targets.map((agent) => (
                <option key={agent.id} value={String(agent.id)}>
                  {agent.name} · {agent.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[12px] font-medium text-ink-2">What needs refreshing? (optional)</span>
            <div className="flex gap-2">
              <input
                className="field min-w-0 flex-1"
                maxLength={200}
                value={note}
                disabled={busy}
                placeholder="e.g. Testing slipped after the regression run"
                onChange={(event) => setNote(event.target.value)}
              />
              <button type="button" className="btn btn-dark shrink-0" disabled={busy || !target} onClick={() => void send()}>
                Ask
              </button>
            </div>
          </label>
        </div>
      )}
      {open.length > 0 && (
        <p className="mt-2 text-[12px] font-medium text-sun-800">{open.length} open request{open.length === 1 ? "" : "s"} on this project.</p>
      )}
      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={`mt-2 text-[12px] font-medium ${message.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}

/** Everything the dashboard needs to run a project's lifecycle, staffing and governance. */
export default function ProjectLifecyclePanel({
  project,
  projects,
  agents,
  role,
  maxProjectsPerStaff,
  actor,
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
  project: ProjectDTO;
  projects: ProjectDTO[];
  agents: AgentDTO[];
  role: ActingRole;
  maxProjectsPerStaff: number;
  actor: AgentDTO | null;
  /** Today as an ISO day, so the delivery projection is reproducible. */
  today: string;
  verificationLink: VerificationLinkDTO | null;
  verificationSnapshot: VerificationSnapshotDTO | null;
  verificationConfigured: boolean;
  verificationRasqHref: string | null;
  /** Server-read gate flag; false preserves the legacy panel exactly. */
  phaseGatesEnabled?: boolean;
  /** Authenticated staff may read a dossier; only IT Management may decide. */
  gateAuthenticated?: boolean;
  gateCanDecide?: boolean;
  gateRiskAcceptanceEnabled?: boolean;
}) {
  const router = useRouter();
  const completed = project.phases.filter((phase) => phase.status === "completed").length;
  const current = project.phases.find((phase) => phase.phase === project.currentPhase);
  const [pullMessage, setPullMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function handlePullVerification(linkId: number): Promise<ActionResult<{ verdict: string; snapshotId: number; truncated: boolean; digest: string }>> {
    setPullMessage(null);
    try {
      const res = await pullVerificationEvidence({ projectId: project.id, linkId });
      if (!res.ok) {
        setPullMessage({ tone: "error", text: res.error });
        return res;
      }
      setPullMessage({
        tone: "ok",
        text: `Evidence pulled: ${res.data.verdict} (${res.data.truncated ? "partial view" : res.data.digest.slice(0, 8)})`,
      });
      router.refresh();
      return res;
    } catch {
      setPullMessage({ tone: "error", text: "The evidence could not be pulled. Check your connection and try again." });
      return { ok: false, error: "The evidence could not be pulled. Check your connection and try again." };
    }
  }

  return (
    <div className="space-y-5">
      <section aria-labelledby={`projection-${project.id}`}>
        <h3 id={`projection-${project.id}`} className="eyebrow mb-2">
          Delivery risk projection
        </h3>
        <ProjectionPanel project={project} today={today} variant="full" />
      </section>

      <section aria-labelledby={`lifecycle-${project.id}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id={`lifecycle-${project.id}`} className="eyebrow">
            SDLC lifecycle
          </h3>
          <p className="text-[12px] text-ink-2">
            {completed} of 7 phases complete
            {current ? ` · ${current.name} is ${PHASE_STATUS_LABEL[current.status].toLowerCase()}` : " · every phase is complete"}
          </p>
        </div>
        <div className="mt-2">
          <Progress value={project.phaseProgress} label={`${project.name} SDLC progress`} />
        </div>
        <ol className="mt-3 space-y-2">
          {project.phases.map((phase) => (
            <PhaseRow
              key={phase.phase}
              project={project}
              phase={phase}
              role={role}
              actor={actor}
              agents={agents}
              phaseGatesEnabled={phaseGatesEnabled}
              gateAuthenticated={gateAuthenticated}
              gateCanDecide={gateCanDecide}
              gateRiskAcceptanceEnabled={gateRiskAcceptanceEnabled}
            />
          ))}
        </ol>
      </section>

      <StaffSection project={project} projects={projects} agents={agents} role={role} maxProjectsPerStaff={maxProjectsPerStaff} />

      <RequestsSection project={project} agents={agents} role={role} actor={actor} />

      <section>
        <h3 className="eyebrow mb-2">Activity</h3>
        {project.activity.length === 0 ? (
          <p className="text-[13px] text-ink-2">Nothing logged for this project yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {project.activity.slice(0, 8).map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-baseline gap-x-2 text-[12px] leading-relaxed">
                <span className="font-semibold">{entry.actorName}</span>
                <span className="min-w-0 flex-1 text-ink-2">{entry.detail}</span>
                <span className="text-[11px] text-ink-3">
                  <LocalTime iso={entry.createdAt} mode="datetime" />
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[11px] text-ink-3">
          {PROJECT_KIND_LABEL[project.kind]} · {priorityLevelLabel(project.priorityLevel)} · every discussion, review and status change is stored with the project.
        </p>
      </section>

      <section aria-labelledby={`verification-${project.id}`}>
        <h3 id={`verification-${project.id}`} className="eyebrow mb-2">
          Verification evidence
        </h3>
        <VerificationPanel
          link={verificationLink}
          snapshot={verificationSnapshot}
          configured={verificationConfigured}
          rasqHref={verificationRasqHref}
          onPull={handlePullVerification}
        />
        {pullMessage && (
          <p role={pullMessage.tone === "error" ? "alert" : "status"} className={`mt-2 text-[12px] font-medium ${pullMessage.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
            {pullMessage.text}
          </p>
        )}
      </section>
    </div>
  );
}
