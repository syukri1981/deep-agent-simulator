"use client";

import { useState } from "react";
import { Activity, Bell, Check, ChevronDown, CircleAlert, Mail, Settings2, Users2, Workflow } from "lucide-react";
import AgentSwarmControl from "@/components/employee/AgentSwarmControl";
import EmployeeFallbackTaskList from "@/components/employee/EmployeeFallbackTaskList";
import type { SmartWorkstationData } from "@/lib/employee/smart-workstation";
import { clampSmartRoomItems, type SmartWorkstationPreferences } from "@/lib/employee/workstation-preferences";

const timeLabel = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "time unavailable";
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
};

const statusTone: Record<string, string> = {
  blocked: "bg-clay-100 text-clay-800",
  review: "bg-plum-100 text-plum-800",
  in_progress: "bg-lake-100 text-lake-800",
  todo: "bg-surface-2 text-ink-2",
};

export default function SmartWorkstationPanels({ data, preferences, onPreferencesChange }: { data: SmartWorkstationData; preferences: SmartWorkstationPreferences; onPreferencesChange(preferences: SmartWorkstationPreferences): Promise<boolean> }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);

  async function update(next: SmartWorkstationPreferences) {
    setSaving(true);
    setSaveError("");
    setSaved(false);
    try {
      if (!await onPreferencesChange(next)) throw new Error("Preferences could not be saved.");
      setSaved(true);
    } catch {
      setSaveError("Could not save your workstation preferences. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const toggle = (key: "showTasks" | "showManagement" | "showEmail" | "showSwarm") => {
    void update({ ...preferences, [key]: !preferences[key] });
  };
  const swarmStatusLabel = data.integrations.swarm === "connected"
    ? "Runtime reachable"
    : data.integrations.swarm === "unavailable"
      ? "Runtime unavailable"
      : "Runtime not connected";

  return (
    <aside className="pointer-events-none absolute inset-x-3 top-[5.25rem] bottom-[6.25rem] z-[8] sm:left-auto sm:right-4 sm:top-20 sm:bottom-4 sm:w-[min(410px,calc(100vw-2rem))]" aria-label="Smart workstation monitors">
      <div className="pointer-events-auto flex h-full flex-col overflow-hidden rounded-[1.35rem] border border-white/70 bg-paper/90 shadow-float backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-ink text-paper"><Activity size={17} /></span>
            <div className="min-w-0">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.13em] text-ink">Operations wall</p>
              <p className="text-[11px] text-ink-3">Your work, notices and connected systems</p>
            </div>
          </div>
          <button type="button" onClick={() => setSettingsOpen((open) => !open)} className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-2 hover:text-ink" aria-label="Customize workstation monitors" aria-expanded={settingsOpen}>
            <Settings2 size={16} />
          </button>
        </div>

        {settingsOpen ? (
          <div className="border-b border-line bg-surface-2/60 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[12px] font-bold text-ink">Customize monitors</p>
              <span className="text-[10px] text-ink-3">{saving ? "Saving…" : saved ? "Saved" : "Private to your account"}</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {([
                ["showTasks", "Work activity"],
                ["showManagement", "Management notices"],
                ["showEmail", "Urgent email"],
                ["showSwarm", "Agent swarm"],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-[11px] font-semibold text-ink-2">
                  <input type="checkbox" checked={preferences[key]} disabled={saving} onChange={() => toggle(key)} className="accent-mint-600" />
                  {label}
                </label>
              ))}
            </div>
            <label className="mt-2 flex items-center justify-between gap-3 text-[11px] text-ink-2">
              <span>Notification threshold</span>
              <select
                className="rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink"
                value={preferences.notificationThreshold}
                disabled={saving}
                onChange={(event) => void update({ ...preferences, notificationThreshold: event.target.value as "all" | "urgent" })}
              >
                <option value="all">All notices</option>
                <option value="urgent">Urgent only</option>
              </select>
            </label>
            <p className="mt-3 text-[11px] font-bold text-ink">Customize your private room</p>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <label className="text-[10px] text-ink-2">Room size
                <select className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink" value={preferences.roomSizeMeters} disabled={saving} onChange={(event) => { const roomSizeMeters = Number(event.target.value); void update({ ...preferences, roomSizeMeters, roomItems: clampSmartRoomItems(preferences.roomItems, roomSizeMeters) }); }}>
                  {[5, 6, 7, 8].map((size) => <option key={size} value={size}>{size} m × {size} m</option>)}
                </select>
              </label>
              <label className="text-[10px] text-ink-2">Fairy avatars
                <select className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink" value={preferences.fairyCount} disabled={saving} onChange={(event) => void update({ ...preferences, fairyCount: Number(event.target.value) })}>
                  {[1, 2, 3, 4, 5, 6].map((count) => <option key={count} value={count}>{count} fairies</option>)}
                </select>
              </label>
              <label className="col-span-2 text-[10px] text-ink-2">Room palette
                <select className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink" value={preferences.roomTheme} disabled={saving} onChange={(event) => void update({ ...preferences, roomTheme: event.target.value as SmartWorkstationPreferences["roomTheme"] })}>
                  <option value="mint">Garden mint</option><option value="sky">Open sky</option><option value="lilac">Dream lilac</option><option value="sunset">Warm sunset</option>
                </select>
              </label>
            </div>
            <p className="mt-1 text-[9px] leading-relaxed text-ink-3">Fairy avatars are local room visuals; live Agent Swarm status is shown separately.</p>
            {saveError ? <p role="alert" className="mt-2 text-[11px] font-semibold text-clay-800">{saveError}</p> : null}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {preferences.showTasks ? <EmployeeFallbackTaskList tasks={data.fallbackTasks} /> : null}
          {preferences.showTasks ? (
            <section className="rounded-2xl border border-line bg-surface p-3.5" aria-labelledby="smart-activity-heading">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2"><Activity size={15} className="text-mint-700" /><h2 id="smart-activity-heading" className="text-[12px] font-bold text-ink">Work activity</h2></div>
                <span className="rounded-full bg-mint-100 px-2 py-0.5 text-[10px] font-bold text-mint-800">RATIH · current snapshot</span>
              </div>
              {data.tasks.length ? (
                <ul className="mt-3 space-y-2">
                  {data.tasks.slice(0, 5).map((task, index) => (
                    <li key={`${task.projectCode}-${task.title}-${index}`} className="flex items-start justify-between gap-3 border-t border-line/70 pt-2 first:border-0 first:pt-0">
                      <div className="min-w-0">
                        <p className="line-clamp-2 text-[12px] font-semibold leading-snug text-ink">{task.title}</p>
                        <p className="mt-1 text-[10px] text-ink-3">{task.projectCode} · {task.points} pts</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-bold uppercase tracking-wide ${statusTone[task.status] ?? "bg-surface-2 text-ink-2"}`}>{task.status.replaceAll("_", " ")}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2.5 text-[11px] text-ink-3">No open tasks assigned to your assistant right now.</p>}
            </section>
          ) : null}

          {preferences.showManagement ? (
            <section className="rounded-2xl border border-line bg-surface p-3.5" aria-labelledby="smart-notices-heading">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2"><Bell size={15} className="text-lake-700" /><h2 id="smart-notices-heading" className="text-[12px] font-bold text-ink">Management notices</h2></div>
                <span className="rounded-full bg-lake-100 px-2 py-0.5 text-[10px] font-bold text-lake-800">Your bot inbox</span>
              </div>
              {data.notices.length ? (
                <ul className="mt-3 space-y-2">
                  {data.notices.slice(0, 5).map((notice, index) => (
                    <li key={`${notice.createdAt}-${index}`} className="flex gap-2.5 border-t border-line/70 pt-2 first:border-0 first:pt-0">
                      {notice.isUrgent ? <CircleAlert size={14} className="mt-0.5 shrink-0 text-clay-700" /> : <Bell size={14} className="mt-0.5 shrink-0 text-lake-700" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2"><p className="text-[12px] font-semibold leading-snug text-ink">{notice.title}</p><time className="shrink-0 text-[10px] text-ink-3">{timeLabel(notice.createdAt)}</time></div>
                        {notice.body ? <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-2">{notice.body}</p> : null}
                        {notice.isUrgent ? <span className="mt-1 inline-flex rounded-full bg-clay-100 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-clay-800">Priority</span> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2.5 text-[11px] text-ink-3">No notices in your bot inbox.</p>}
            </section>
          ) : null}

          {preferences.showEmail ? (
            <section className="rounded-2xl border border-line bg-surface p-3.5" aria-labelledby="smart-email-heading">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2"><Mail size={15} className="text-clay-700" /><h2 id="smart-email-heading" className="text-[12px] font-bold text-ink">Urgent email</h2></div>
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-ink-3">Gmail · not connected</span>
              </div>
              <p className="mt-3 rounded-xl border border-dashed border-line bg-surface-2/70 px-3 py-2.5 text-[11px] leading-relaxed text-ink-2">No mailbox is connected, so no email is shown here. Production requires an authorized, read-only Gmail connection. Mailpit is only used for local development tests.</p>
            </section>
          ) : null}

          {preferences.showSwarm ? (
            <section className="rounded-2xl border border-line bg-surface p-3.5" aria-labelledby="smart-swarm-heading">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2"><Users2 size={15} className="text-plum-700" /><h2 id="smart-swarm-heading" className="text-[12px] font-bold text-ink">Agent swarm</h2></div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${data.integrations.swarm === "connected" ? "bg-mint-100 text-mint-800" : data.integrations.swarm === "unavailable" ? "bg-clay-100 text-clay-800" : "bg-surface-2 text-ink-3"}`}>{swarmStatusLabel}</span>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-ink-2">{data.integrations.swarm === "connected" ? "The private Agent Swarm API is reachable. Managers may configure existing department agents; no worker is represented as active unless the runtime reports it." : "Agent Swarm is not active. Managers can use the RATIH local handoff queue below, and employees can acknowledge/complete those tasks here. Local handoffs never auto-run or replay to Agent Swarm."}</p>
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-plum-100/70 px-3 py-2.5 text-[10px] text-plum-800"><Workflow size={14} /><span>Same-department routing · advisory only</span></div>
              <div className="mt-3"><AgentSwarmControl /></div>
            </section>
          ) : null}

          <details className="group rounded-xl border border-line bg-surface/80">
            <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-[11px] font-bold text-ink-2">
              Connector status <ChevronDown size={14} className="transition group-open:rotate-180" />
            </summary>
            <div className="space-y-2 border-t border-line px-3 py-2.5 text-[10px] text-ink-3">
              <p className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-amber-500" /> Google Gmail: setup required</p>
              <p className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-amber-500" /> Jira MCP: setup required</p>
              <p className="flex items-center gap-2"><span className={`size-1.5 rounded-full ${data.integrations.swarm === "connected" ? "bg-mint-600" : data.integrations.swarm === "unavailable" ? "bg-clay-600" : "bg-amber-500"}`} /> Agent Swarm: {data.integrations.swarm === "connected" ? "reachable; worker mapping is not set up" : data.integrations.swarm === "unavailable" ? "configured but unreachable" : "setup required"}</p>
            </div>
          </details>
        </div>

        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[10px] text-ink-3">
          <span>Data shown is scoped to your employee account</span>
          <span className="inline-flex items-center gap-1"><Check size={11} /> Secure session</span>
        </div>
      </div>
    </aside>
  );
}
