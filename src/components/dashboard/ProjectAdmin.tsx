"use client";

import Link from "next/link";
import { ArrowUpRight, Plus, ShieldCheck, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { createProject, setProjectRole } from "@/app/actions";
import { Chip } from "@/components/ui";
import {
  ACTING_ROLE_DESCRIPTION,
  ACTING_ROLE_LABEL,
  ACTING_ROLES,
  canManageProject,
  PRIORITY_LEVELS,
  PROJECT_KINDS,
  PROJECT_KIND_HINT,
  PROJECT_KIND_LABEL,
  staffableAgents,
  type ActingRole,
} from "@/lib/project-policy";
import {
  DEFAULT_MANAGEMENT_STYLE,
  MANAGEMENT_STYLE_LIST,
  MANAGEMENT_STYLE_META,
  type ManagementStyleKey,
} from "@/lib/management-style";
import type { AgentDTO, ProjectKind } from "@/lib/types";

/** Switches the board between the CTO and IT Management views. The cookie is set server-side. */
export function ProjectRoleBar({ role }: { role: ActingRole }) {
  const router = useRouter();
  const [busy, setBusy] = useState<ActingRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function change(next: ActingRole) {
    if (next === role) return;
    setBusy(next);
    setError(null);
    try {
      const res = await setProjectRole(next);
      if (!res.ok) setError(res.error);
      else router.refresh();
    } catch {
      setError("The view could not be changed. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="operating-view">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="operating-view" className="flex items-center gap-2 font-display text-lg font-bold">
            <ShieldCheck size={18} className="text-mint-800" aria-hidden="true" />
            Operating view
          </h2>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-ink-2">{ACTING_ROLE_DESCRIPTION[role]}</p>
        </div>
        <div role="group" aria-label="Operating view" className="flex rounded-xl bg-paper p-1 ring-1 ring-line ring-inset">
          {ACTING_ROLES.map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={role === entry}
              disabled={busy !== null}
              onClick={() => void change(entry)}
              className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                role === entry ? "bg-surface text-ink shadow-sm ring-1 ring-line" : "text-ink-3 hover:text-ink"
              }`}
            >
              {busy === entry ? "Switching…" : ACTING_ROLE_LABEL[entry]}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </section>
  );
}

const minutesToTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const timeToMinutes = (value: string): number => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
};

const dayOffset = (days: number) => {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  return new Date(date.getTime() + days * 86_400_000).toISOString().slice(0, 10);
};

/** Opens a project with all seven SDLC phases. The server re-checks the role rules. */
export function NewProjectForm({ role, agents }: { role: ActingRole; agents: AgentDTO[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    code: "",
    name: "",
    summary: "",
    priorityLevel: role === "cto" ? 2 : 3,
    kind: "feature" as ProjectKind,
    managementStyle: DEFAULT_MANAGEMENT_STYLE as ManagementStyleKey,
    startDate: dayOffset(0),
    dueDate: dayOffset(30),
    standup: minutesToTime(9 * 60 + 30),
    leadId: "",
  });

  const people = useMemo(() => staffableAgents(agents), [agents]);
  const style = MANAGEMENT_STYLE_META[form.managementStyle];
  const rule = canManageProject(role, { priorityLevel: form.priorityLevel, kind: form.kind });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));

  function reset() {
    setForm({
      code: "",
      name: "",
      summary: "",
      priorityLevel: role === "cto" ? 2 : 3,
      kind: "feature",
      managementStyle: DEFAULT_MANAGEMENT_STYLE,
      startDate: dayOffset(0),
      dueDate: dayOffset(30),
      standup: minutesToTime(9 * 60 + 30),
      leadId: "",
    });
    setFields({});
    setError(null);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const res = await createProject({
        code: form.code,
        name: form.name,
        summary: form.summary,
        priorityLevel: form.priorityLevel,
        kind: form.kind,
        managementStyle: form.managementStyle,
        startDate: form.startDate,
        dueDate: form.dueDate,
        standupMin: timeToMinutes(form.standup),
        leadId: form.leadId ? Number(form.leadId) : null,
      });
      if (!res.ok) {
        setError(res.error);
        setFields(res.fields ?? {});
      } else {
        reset();
        setOpen(false);
        router.refresh();
      }
    } catch {
      setError("The project could not be created. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="new-project">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="new-project" className="font-display text-lg font-bold">
            Portfolio actions
          </h2>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-ink-2">
            {role === "cto"
              ? "As CTO you may open or remove any project, including priority levels 1 and 2. The project starts with all seven SDLC phases."
              : "IT Management may open or remove priority level 3–5 projects, and any bug fix or patch. Staffing and phase status are yours to run."}
          </p>
        </div>
        <button type="button" className="btn btn-primary shrink-0" aria-expanded={open} aria-controls="new-project-form" onClick={() => setOpen((value) => !value)}>
          {open ? <X size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
          {open ? "Cancel" : "New project"}
        </button>
      </div>

      {open && (
        <form id="new-project-form" className="rise mt-4 space-y-3" onSubmit={submit} noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Project code</span>
              <input
                className="field font-mono uppercase"
                value={form.code}
                maxLength={8}
                placeholder="HEL"
                disabled={busy}
                onChange={(event) => set("code", event.target.value.toUpperCase())}
              />
              {fields.code && <span className="mt-1 block text-[12px] text-clay-800">{fields.code}</span>}
            </label>
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Project name</span>
              <input className="field" value={form.name} maxLength={80} disabled={busy} onChange={(event) => set("name", event.target.value)} />
              {fields.name && <span className="mt-1 block text-[12px] text-clay-800">{fields.name}</span>}
            </label>
          </div>

          <label>
            <span className="mb-1 block text-[12px] font-medium text-ink-2">What is it for?</span>
            <textarea
              className="field min-h-20"
              value={form.summary}
              maxLength={400}
              disabled={busy}
              placeholder="One or two sentences on the outcome this project delivers."
              onChange={(event) => set("summary", event.target.value)}
            />
            {fields.summary && <span className="mt-1 block text-[12px] text-clay-800">{fields.summary}</span>}
          </label>

          <div className="rounded-xl border border-line bg-paper p-3">
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Project management style</span>
              <select
                className="field"
                value={form.managementStyle}
                disabled={busy}
                onChange={(event) => set("managementStyle", event.target.value as ManagementStyleKey)}
              >
                {MANAGEMENT_STYLE_LIST.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-2 text-[12px] leading-relaxed text-ink-2">{style.tagline}.</p>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
              {style.stages.length} stages, {style.stages.length} gates · {style.cadence}. Example: {style.example.name} —{" "}
              {style.example.summary}
            </p>
            <ol className="mt-2 flex flex-wrap gap-1.5" aria-label={`${style.name} stages`}>
              {style.stages.map((stage, index) => (
                <li key={stage.name}>
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-1 text-[11px] font-semibold text-ink-2 ring-1 ring-line ring-inset">
                    <span className="font-mono text-[10px] text-ink-3">{index + 1}</span>
                    {stage.name}
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-2 text-[11px] text-ink-3">
              The seven SDLC phases stay the same in every style — see the{" "}
              <Link href="/management" className="inline-flex items-center gap-0.5 font-semibold text-mint-800 underline-offset-2 hover:underline">
                management dashboard <ArrowUpRight size={11} aria-hidden="true" />
              </Link>{" "}
              to compare them.
            </p>
            {fields.managementStyle && <span className="mt-1 block text-[12px] text-clay-800">{fields.managementStyle}</span>}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Type</span>
              <select className="field" value={form.kind} disabled={busy} onChange={(event) => set("kind", event.target.value as ProjectKind)}>
                {PROJECT_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {PROJECT_KIND_LABEL[kind]}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-[11px] leading-relaxed text-ink-3">{PROJECT_KIND_HINT[form.kind]}</span>
            </label>
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Priority level</span>
              <select
                className="field"
                value={form.priorityLevel}
                disabled={busy}
                onChange={(event) => set("priorityLevel", Number(event.target.value))}
              >
                {PRIORITY_LEVELS.map((entry) => (
                  <option
                    key={entry.level}
                    value={entry.level}
                    disabled={role !== "cto" && form.kind !== "bugfix" && entry.level <= 2}
                  >
                    {entry.label}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-[11px] leading-relaxed text-ink-3">
                {PRIORITY_LEVELS.find((entry) => entry.level === form.priorityLevel)?.hint}
              </span>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Start date</span>
              <input type="date" className="field" value={form.startDate} disabled={busy} onChange={(event) => set("startDate", event.target.value)} />
              {fields.startDate && <span className="mt-1 block text-[12px] text-clay-800">{fields.startDate}</span>}
            </label>
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Deadline</span>
              <input type="date" className="field" value={form.dueDate} disabled={busy} onChange={(event) => set("dueDate", event.target.value)} />
              {fields.dueDate && <span className="mt-1 block text-[12px] text-clay-800">{fields.dueDate}</span>}
            </label>
            <label>
              <span className="mb-1 block text-[12px] font-medium text-ink-2">Daily stand-up</span>
              <input type="time" className="field" value={form.standup} disabled={busy} onChange={(event) => set("standup", event.target.value)} />
              {fields.standupMin && <span className="mt-1 block text-[12px] text-clay-800">{fields.standupMin}</span>}
            </label>
          </div>

          <label>
            <span className="mb-1 block text-[12px] font-medium text-ink-2">Lead (optional)</span>
            <select className="field" value={form.leadId} disabled={busy} onChange={(event) => set("leadId", event.target.value)}>
              <option value="">Assign later</option>
              {people.map((agent) => (
                <option key={agent.id} value={String(agent.id)}>
                  {agent.name} · {agent.title}
                </option>
              ))}
            </select>
            {fields.leadId && <span className="mt-1 block text-[12px] text-clay-800">{fields.leadId}</span>}
          </label>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button type="submit" className="btn btn-dark" disabled={busy || !rule.ok}>
              {busy ? "Opening…" : "Open project"}
            </button>
            {rule.ok ? (
              <Chip tone="mint" dot>
                Allowed in this view
              </Chip>
            ) : (
              <p role="status" className="text-[12px] font-medium text-clay-800">
                {rule.error}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
