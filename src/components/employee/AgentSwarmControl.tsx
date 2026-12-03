"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bot, CircleAlert, LoaderCircle, Plus, Send, Settings2, Users2 } from "lucide-react";
import LocalFallbackDesk from "@/components/employee/LocalFallbackDesk";

type Harness = "claude" | "codex" | "pi" | "opencode" | "acp" | "dsh" | "amp" | "cursor" | "grok" | "fx";
interface SwarmView {
  department: string;
  runtimeStatus: "connected" | "unavailable" | "setup_required";
  dispatchEnabled: boolean;
  minimumWorkers: number;
  availableAgents: { id: string; name: string; role: string; status: string; harnessProvider: string; model: string }[];
  employees: { accountId: number; fullName: string; ratihAgentId: number; ratihAgentName: string; isCurrent: boolean }[];
  mappings: { id: number; accountId: number; employeeName: string; ratihAgentId: number; ratihAgentName: string; swarmAgentId: string; swarmAgentName: string; role: string; modelLabel: string; status: string; harnessProvider: string; model: string }[];
}

const HARNESSES: { value: Harness; label: string }[] = [
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex / OpenAI" },
  { value: "pi", label: "Pi / OpenRouter" },
  { value: "opencode", label: "OpenCode" },
  { value: "acp", label: "ACP" },
  { value: "dsh", label: "Devin" },
  { value: "amp", label: "Amp" },
  { value: "cursor", label: "Cursor" },
  { value: "grok", label: "Grok" },
  { value: "fx", label: "FX" },
];

export default function AgentSwarmControl() {
  const [data, setData] = useState<SwarmView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [selectedAgent, setSelectedAgent] = useState("");
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [role, setRole] = useState<"worker" | "lead">("worker");
  const [taskById, setTaskById] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/employee/smart-workstation/swarm", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json() as SwarmView & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Swarm settings are unavailable.");
      setError("");
      setData(body);
      const current = body.employees.find((employee) => employee.isCurrent);
      const firstWorker = body.employees.find((employee) => !employee.isCurrent);
      const target = role === "lead" ? current : firstWorker;
      setSelectedEmployee((target?.accountId ?? current?.accountId ?? body.employees[0]?.accountId ?? "").toString());
      setSelectedAgent(body.availableAgents.find((agent) => role === "lead" ? agent.role === "lead" : agent.role !== "lead")?.id ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Swarm settings are unavailable.");
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  const workerMappings = useMemo(() => data?.mappings.filter((mapping) => mapping.role === "worker" && mapping.status !== "unavailable") ?? [], [data]);
  const workerCount = workerMappings.length;
  const distinctWorkerModels = useMemo(() => new Set(workerMappings.map((mapping) => mapping.modelLabel.split(" · ").at(-1)?.trim().toLocaleLowerCase("en-US")).filter(Boolean)).size, [workerMappings]);
  const hasLead = data?.mappings.some((mapping) => mapping.role === "lead") ?? false;
  const canDispatch = data?.dispatchEnabled === true && hasLead && workerCount >= data.minimumWorkers && distinctWorkerModels >= data.minimumWorkers;
  const assignableAgents = data?.availableAgents.filter((agent) => role === "lead" ? agent.role === "lead" : agent.role !== "lead") ?? [];

  async function mutate(payload: Record<string, unknown>, successMessage: string) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/employee/smart-workstation/swarm", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not update the swarm.");
      setNotice(successMessage);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the swarm.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="group rounded-2xl border border-line bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3">
        <span className="flex items-center gap-2 text-[12px] font-bold text-ink"><Settings2 size={15} className="text-plum-700" /> Department swarm setup</span>
        <span className="text-[10px] font-semibold text-ink-3">{loading ? "Checking…" : data ? data.runtimeStatus === "connected" ? `${workerCount} / ${data.minimumWorkers} workers linked` : `Runtime ${data.runtimeStatus.replaceAll("_", " ")}` : "Manager access"}</span>
      </summary>
      <div className="border-t border-line px-3.5 py-3">
        {loading ? <p className="flex items-center gap-2 text-[11px] text-ink-3"><LoaderCircle size={13} className="animate-spin" /> Checking private Agent Swarm API…</p> : null}
        {!loading && !data ? (
          <div className="rounded-xl bg-surface-2 px-3 py-2.5 text-[11px] leading-relaxed text-ink-2">
            {error || "A department manager can configure linked workers."}
            {error.includes("not configured") ? <p className="mt-1 text-ink-3">Set the private API URL and key in the server environment. The API key is never entered in this browser.</p> : null}
          </div>
        ) : null}
        {data ? (
          <>
            <p className="text-[10px] text-ink-3">Department: <span className="font-semibold text-ink-2">{data.department}</span>. Link existing Agent Swarm workers to active KIRIN employees in this department; each worker may use a different model/harness.</p>
            {data.runtimeStatus !== "connected" ? <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[10px] leading-relaxed text-amber-900">Agent Swarm is {data.runtimeStatus === "unavailable" ? "unavailable" : "not configured"}. KIRIN&apos;s manual local handoff queue is available below; queued work will not be replayed to Agent Swarm when it returns.</p> : null}
            {!data.dispatchEnabled ? <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[10px] leading-relaxed text-amber-900">Advisory task dispatch is disabled until an operator verifies that the isolated Agent Swarm runtime enforces a read-only worker policy. Mapping and model settings do not grant write authority.</p> : null}
            {(data.runtimeStatus !== "connected" || !data.dispatchEnabled) ? <LocalFallbackDesk /> : null}
            <div className="mt-3 space-y-2">
              {data.mappings.map((mapping) => (
                <WorkerRow key={`${mapping.id}-${mapping.modelLabel}`} mapping={mapping} task={taskById[mapping.swarmAgentId] ?? ""} onTaskChange={(value) => setTaskById((prev) => ({ ...prev, [mapping.swarmAgentId]: value }))} onConfigure={(harnessProvider, model) => void mutate({ action: "configure", swarmAgentId: mapping.swarmAgentId, harnessProvider, model }, "Model settings updated.")} onDispatch={() => void mutate({ action: "dispatch", swarmAgentId: mapping.swarmAgentId, task: taskById[mapping.swarmAgentId] }, "Advisory task sent to the worker.")} onRemove={() => void mutate({ action: "unmap", mappingId: mapping.id }, "Agent mapping revoked.")} busy={saving} dispatchEnabled={canDispatch} />
              ))}
            </div>
            {data.availableAgents.length && data.employees.length ? (
              <div className="mt-3 rounded-xl border border-dashed border-line p-3">
                <p className="flex items-center gap-2 text-[11px] font-bold text-ink"><Plus size={13} /> Link an existing swarm agent</p>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <select className="field min-w-0 py-2 text-[11px]" value={selectedAgent} onChange={(event) => setSelectedAgent(event.target.value)} aria-label="Agent Swarm agent">
                    {assignableAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.status || "unknown"}</option>)}
                    {!assignableAgents.length ? <option value="">No unlinked {role === "lead" ? "lead" : "worker"} agents</option> : null}
                  </select>
                  <select className="field min-w-0 py-2 text-[11px]" value={selectedEmployee} onChange={(event) => setSelectedEmployee(event.target.value)} aria-label="KIRIN department employee">
                    {data.employees.filter((employee) => role === "lead" ? employee.isCurrent : !employee.isCurrent).map((employee) => <option key={employee.accountId} value={employee.accountId}>{employee.fullName} · {employee.ratihAgentName}</option>)}
                  </select>
                  <button type="button" className="btn btn-primary justify-center px-3 py-2 text-[11px]" disabled={saving || !selectedAgent || !selectedEmployee} onClick={() => void mutate({ action: "map", swarmAgentId: selectedAgent, employeeAccountId: Number(selectedEmployee), role }, "Agent linked to this department.")}>
                    Link
                  </button>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-[10px] text-ink-2"><input type="radio" checked={role === "worker"} onChange={() => { setRole("worker"); setSelectedEmployee((data.employees.find((employee) => !employee.isCurrent)?.accountId ?? "").toString()); setSelectedAgent(data.availableAgents.find((agent) => agent.role !== "lead")?.id ?? ""); }} /> Department worker</label>
                  <label className="flex items-center gap-2 text-[10px] text-ink-2"><input type="radio" checked={role === "lead"} onChange={() => { setRole("lead"); setSelectedEmployee((data.employees.find((employee) => employee.isCurrent)?.accountId ?? "").toString()); setSelectedAgent(data.availableAgents.find((agent) => agent.role === "lead")?.id ?? ""); }} /> My management bot / lead</label>
                </div>
              </div>
            ) : null}
            {workerCount < data.minimumWorkers ? <p className="mt-2 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[10px] leading-relaxed text-amber-900"><CircleAlert size={13} className="mt-0.5 shrink-0" /> Link at least three active worker agents to satisfy the configured swarm minimum. Worker containers are provisioned by the isolated Agent Swarm runtime, not by the KIRIN app container.</p> : null}
            {workerCount >= data.minimumWorkers && (!hasLead || distinctWorkerModels < data.minimumWorkers) ? <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[10px] leading-relaxed text-amber-900">Before dispatch, map your department lead and configure at least three workers with distinct model IDs. Current: {distinctWorkerModels} distinct worker model{distinctWorkerModels === 1 ? "" : "s"}.</p> : null}
            {notice ? <p role="status" className="mt-2 text-[10px] font-semibold text-mint-800">{notice}</p> : null}
          </>
        ) : null}
        {error && data ? <p role="alert" className="mt-2 text-[10px] font-semibold text-clay-800">{error}</p> : null}
      </div>
    </details>
  );
}

function WorkerRow({
  mapping,
  task,
  onTaskChange,
  onConfigure,
  onDispatch,
  onRemove,
  busy,
  dispatchEnabled,
}: {
  mapping: SwarmView["mappings"][number];
  task: string;
  onTaskChange(value: string): void;
  onConfigure(harnessProvider: string, model: string): void;
  onDispatch(): void;
  onRemove(): void;
  busy: boolean;
  dispatchEnabled: boolean;
}) {
  const [harness, setHarness] = useState((HARNESSES.some((item) => item.value === mapping.harnessProvider) ? mapping.harnessProvider : "claude") as Harness);
  const [model, setModel] = useState(mapping.model || "");
  const [configOpen, setConfigOpen] = useState(false);
  return (
    <article className="rounded-xl border border-line bg-paper/70 p-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <Bot size={14} className="mt-0.5 shrink-0 text-plum-700" />
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold text-ink">{mapping.employeeName} · {mapping.swarmAgentName}</p>
            <p className="mt-0.5 text-[10px] text-ink-3">{mapping.role} · {mapping.status} · {mapping.modelLabel || "model not set"}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => setConfigOpen((open) => !open)} className="text-[10px] font-bold text-plum-700" aria-expanded={configOpen}>Model</button>
          <button type="button" onClick={onRemove} disabled={busy} className="text-[10px] font-semibold text-clay-700">Remove</button>
        </div>
      </div>
      {configOpen ? (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[0.8fr_1fr_auto]">
          <select className="field min-w-0 py-2 text-[10px]" value={harness} onChange={(event) => setHarness(event.target.value as Harness)} aria-label={`Harness for ${mapping.swarmAgentName}`}>
            {HARNESSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <input className="field min-w-0 py-2 text-[10px]" value={model} onChange={(event) => setModel(event.target.value)} maxLength={120} placeholder="Provider model ID" aria-label={`Model ID for ${mapping.swarmAgentName}`} />
          <button type="button" className="btn btn-outline justify-center px-2 py-2 text-[10px]" disabled={busy || !model.trim()} onClick={() => onConfigure(harness, model.trim())}>Save</button>
        </div>
      ) : null}
      {mapping.role === "worker" ? (
        <div className="mt-2 flex gap-2">
          <input className="field min-w-0 flex-1 py-2 text-[10px]" value={task} onChange={(event) => onTaskChange(event.target.value)} maxLength={1000} placeholder="Advisory task for this employee orchestrator" aria-label={`Advisory task for ${mapping.employeeName}`} />
          <button type="button" className="btn btn-primary shrink-0 justify-center px-2.5 py-2 text-[10px]" disabled={busy || !dispatchEnabled || task.trim().length < 3} onClick={onDispatch} aria-label={`Send advisory task to ${mapping.employeeName}`} title={dispatchEnabled ? "Dispatch advisory task" : "Disabled until the runtime enforces a read-only worker policy"}><Send size={12} /> Send</button>
        </div>
      ) : null}
    </article>
  );
}
