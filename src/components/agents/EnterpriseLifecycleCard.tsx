"use client";

import { startCleanEnterprise } from "@/app/actions";
import type { EnterpriseScope, Workspace } from "@/lib/types";
import { useState, useTransition } from "react";

export default function EnterpriseLifecycleCard({ workspace, demoMode }: { workspace: Workspace; demoMode: boolean }) {
  const [scope, setScope] = useState<EnterpriseScope>("clean_projects");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null);
  const [busy, startTransition] = useTransition();
  const activeProjects = workspace.projects.filter((project) => !project.archivedAt).length;
  const retireCount = workspace.agents.filter((agent) => !agent.isOwner && agent.tier !== "concierge" && agent.tier !== "security").length;

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus(null);
    startTransition(async () => {
      const result = await startCleanEnterprise({ scope, confirm });
      setStatus(result.ok ? { error: false, text: "Clean start completed. The office is now in Day Zero mode." } : { error: true, text: result.error });
      if (result.ok) setConfirm("");
    });
  }

  return (
    <section className="card p-5" aria-labelledby="enterprise-lifecycle-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="enterprise-lifecycle-title" className="font-display text-lg font-bold">Enterprise lifecycle</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            Current mode: <strong>{workspace.enterpriseMode === "clean" ? "Clean enterprise" : "Demo enterprise"}</strong>.
            {workspace.latestEnterpriseReset ? ` Last transition: ${new Date(workspace.latestEnterpriseReset.createdAt).toLocaleString()} by ${workspace.latestEnterpriseReset.actorName}.` : ""}
          </p>
        </div>
        {workspace.enterpriseMode === "clean" && <span className="rounded-full border border-mint-300 px-3 py-1 text-xs font-semibold text-mint-800">Day Zero</span>}
      </div>
      {demoMode && (
        <p role="status" className="mt-3 rounded-xl border border-clay-300 bg-clay-100 px-3 py-2 text-[12px] leading-relaxed text-clay-900">
          Clean-start operations are unavailable in unauthenticated demo mode. The owner-CEO rule is advisory here; no real account identity is active.
        </p>
      )}
      <form className="mt-4 space-y-4" onSubmit={submit}>
        <label className="block text-sm font-semibold" htmlFor="clean-start-scope">Clean-start scope</label>
        <select id="clean-start-scope" className="field w-full sm:max-w-lg" value={scope} disabled={demoMode || busy || workspace.enterpriseMode === "clean"} onChange={(event) => setScope(event.target.value as EnterpriseScope)}>
          <option value="clean_projects">Clean projects, keep team (recommended)</option>
          <option value="clean_enterprise">Clean enterprise, CEO + front-of-house only</option>
        </select>
        <div className="rounded-xl border border-line bg-surface-2 p-3 text-[13px] leading-relaxed text-ink-2">
          <p><strong>{activeProjects}</strong> active {activeProjects === 1 ? "project" : "projects"} will be archived, along with active chats and the existing audit trails; open notifications will be dismissed and visitors checked out. Historical records remain available in archived views.</p>
          <p className="mt-2">{scope === "clean_projects" ? "All current staff, models, skills, and the office plan are kept." : `${retireCount} non-owner, non-front-of-house staff will be retired; the CEO, concierge, security, models, skills, and office plan are kept.`}</p>
          <p className="mt-2">No notification is sent. This action cannot be undone from the console.</p>
        </div>
        {workspace.enterpriseMode !== "clean" ? <>
          <label className="block text-sm font-semibold" htmlFor="clean-start-confirm">Type CLEAN START to confirm</label>
          <input id="clean-start-confirm" className="field w-full sm:max-w-xs" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" disabled={demoMode} />
          <button type="submit" className="btn btn-primary" disabled={demoMode || busy || confirm.trim().toUpperCase() !== "CLEAN START"}>
            {busy ? "Cleaning…" : "CLEAN START"}
          </button>
        </> : <p className="text-sm font-semibold text-mint-800">The enterprise is already in clean mode.</p>}
        {status && <p role={status.error ? "alert" : "status"} className={status.error ? "text-sm text-clay-800" : "text-sm text-mint-800"}>{status.text}</p>}
      </form>
    </section>
  );
}
