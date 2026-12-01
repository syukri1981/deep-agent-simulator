"use client";

import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, RefreshCw, Send } from "lucide-react";

type EmployeeOption = { accountId: number; fullName: string; agentName: string };
type Handoff = { id: number; assignedAccountId: number; employeeName: string; agentName: string; title: string; details: string; status: string; employeeResponse: string; createdAt: string; updatedAt: string };
type DeskData = { employees: EmployeeOption[]; tasks: Handoff[] };

export default function LocalFallbackDesk() {
  const [data, setData] = useState<DeskData | null>(null);
  const [employeeId, setEmployeeId] = useState("");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/employee/smart-workstation/fallback", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json() as DeskData & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Local handoff queue is unavailable.");
      setData(body);
      if (!employeeId && body.employees[0]) setEmployeeId(String(body.employees[0].accountId));
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Local handoff queue is unavailable.");
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  async function createHandoff() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/employee/smart-workstation/fallback", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assignedAccountId: Number(employeeId), title, details }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not queue this handoff.");
      setTitle("");
      setDetails("");
      setNotice("Local handoff queued for the employee.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not queue this handoff.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3" aria-labelledby="local-fallback-heading">
      <div className="flex items-center justify-between gap-3">
        <div><h3 id="local-fallback-heading" className="text-[11px] font-bold text-ink">RATIH local fallback</h3><p className="mt-0.5 text-[10px] text-ink-3">Manual department handoff; no AI worker or external action runs.</p></div>
        <div className="flex items-center gap-2"><span className="rounded-full bg-amber-100 px-2 py-1 text-[9px] font-bold uppercase text-amber-900">Human-led</span><button type="button" onClick={() => void refresh()} aria-label="Refresh local fallback queue" className="grid size-7 place-items-center rounded-lg border border-amber-200 bg-white/70 text-ink-2 hover:text-ink"><RefreshCw size={12} /></button></div>
      </div>
      {loading ? <p className="mt-2 flex items-center gap-2 text-[10px] text-ink-3"><LoaderCircle size={12} className="animate-spin" /> Loading department queue…</p> : null}
      {data ? (
        <>
          {data.employees.length ? (
            <div className="mt-3 space-y-2">
              <select className="field w-full py-2 text-[11px]" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} aria-label="Assign handoff to employee">
                {data.employees.map((employee) => <option key={employee.accountId} value={employee.accountId}>{employee.fullName} · {employee.agentName}</option>)}
              </select>
              <input className="field w-full py-2 text-[11px]" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="Handoff title (3–120 characters)" aria-label="Handoff title" />
              <textarea className="field min-h-20 w-full py-2 text-[11px]" value={details} onChange={(event) => setDetails(event.target.value)} maxLength={1600} placeholder="Instructions for your teammate (3–1600 characters)" aria-label="Handoff instructions" />
              <button type="button" className="btn btn-primary justify-center px-3 py-2 text-[10px]" disabled={busy || !employeeId || title.trim().length < 3 || details.trim().length < 3} onClick={() => void createHandoff()}>{busy ? <LoaderCircle size={12} className="animate-spin" /> : <Send size={12} />} Queue handoff</button>
            </div>
          ) : <p className="mt-2 text-[10px] text-ink-3">No active employees are available in this department.</p>}
          {data.tasks.length ? <ul className="mt-3 max-h-48 space-y-2 overflow-y-auto border-t border-amber-200 pt-2">{data.tasks.slice(0, 20).map((task) => <li key={task.id} className="rounded-lg bg-white/80 px-2.5 py-2 text-[10px]"><div className="flex justify-between gap-2"><strong className="truncate text-ink">{task.employeeName}: {task.title}</strong><span className="shrink-0 font-bold uppercase text-ink-3">{task.status}</span></div><p className="mt-1 line-clamp-2 text-ink-2">{task.details}</p>{task.employeeResponse ? <p className="mt-1 text-mint-900"><strong>Response:</strong> {task.employeeResponse}</p> : null}</li>)}</ul> : null}
        </>
      ) : null}
      {notice ? <p role="status" className="mt-2 text-[10px] font-semibold text-mint-800">{notice}</p> : null}
      {error ? <p role="alert" className="mt-2 text-[10px] font-semibold text-clay-800">{error}</p> : null}
    </section>
  );
}
