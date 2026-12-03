"use client";

import { useState } from "react";
import { Check, CircleDot, LoaderCircle } from "lucide-react";

type FallbackTask = {
  id: number;
  title: string;
  details: string;
  status: string;
  employeeResponse: string;
  createdAt: string;
};

export default function EmployeeFallbackTaskList({ tasks }: { tasks: FallbackTask[] }) {
  const [items, setItems] = useState(tasks);
  const [responses, setResponses] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function transition(task: FallbackTask, status: "acknowledged" | "completed") {
    setBusyId(task.id);
    setError("");
    try {
      const response = await fetch("/api/employee/smart-workstation/fallback", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ taskId: task.id, status, ...(status === "completed" ? { response: responses[task.id] ?? "" } : {}) }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not update this handoff.");
      setItems((current) => current.map((item) => item.id === task.id
        ? { ...item, status, employeeResponse: status === "completed" ? (responses[task.id] ?? "").trim() : item.employeeResponse }
        : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update this handoff.");
    } finally {
      setBusyId(null);
    }
  }

  if (!items.length) return null;
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5" aria-labelledby="fallback-work-heading">
      <div className="flex items-center gap-2"><CircleDot size={15} className="text-amber-800" /><h2 id="fallback-work-heading" className="text-[12px] font-bold text-ink">Manager handoffs · KIRIN local fallback</h2></div>
      <p className="mt-1 text-[10px] leading-relaxed text-ink-3">Manual team assignments while Agent Swarm is unavailable or dispatch is disabled. These are not executed by an AI worker.</p>
      <ul className="mt-3 space-y-2">
        {items.map((task) => (
          <li key={task.id} className="rounded-xl border border-amber-200/80 bg-white/80 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-[12px] font-bold text-ink">{task.title}</p><p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-ink-2">{task.details}</p></div>
              <span className="shrink-0 rounded-full bg-surface-2 px-2 py-1 text-[9px] font-bold uppercase text-ink-2">{task.status}</span>
            </div>
            {task.status === "pending" ? <button type="button" disabled={busyId === task.id} onClick={() => void transition(task, "acknowledged")} className="btn btn-outline mt-2 px-3 py-1.5 text-[10px]">{busyId === task.id ? <LoaderCircle size={12} className="animate-spin" /> : "Acknowledge"}</button> : null}
            {task.status === "acknowledged" ? (
              <div className="mt-2 space-y-2">
                <textarea className="field min-h-16 w-full py-2 text-[11px]" maxLength={1000} value={responses[task.id] ?? ""} onChange={(event) => setResponses((current) => ({ ...current, [task.id]: event.target.value }))} placeholder="Short completion note for your manager (3–1000 characters)" aria-label={`Completion note for ${task.title}`} />
                <button type="button" disabled={busyId === task.id || (responses[task.id] ?? "").trim().length < 3} onClick={() => void transition(task, "completed")} className="btn btn-primary px-3 py-1.5 text-[10px]">{busyId === task.id ? <LoaderCircle size={12} className="animate-spin" /> : <><Check size={12} /> Mark complete</>}</button>
              </div>
            ) : null}
            {task.status === "completed" && task.employeeResponse ? <p className="mt-2 rounded-lg bg-mint-50 px-2.5 py-2 text-[10px] text-mint-900"><strong>Completion note:</strong> {task.employeeResponse}</p> : null}
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="mt-2 text-[10px] font-semibold text-clay-800">{error}</p> : null}
    </section>
  );
}
