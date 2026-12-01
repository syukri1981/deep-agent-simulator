"use client";

import { useState } from "react";
import Link from "next/link";
import { Copy, Check, IdCard } from "lucide-react";

/** Staff-facing card showing the non-secret workspace id employees type at /employee. */
export default function WorkspaceIdCard({ workspaceId, employeeCount, activeCount }: {
  workspaceId: string;
  employeeCount: number;
  activeCount: number;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(workspaceId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable — the value is selectable text in the field.
    }
  }

  return (
    <section className="card mt-6 p-5" aria-labelledby="employee-workspace-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="employee-workspace-title" className="flex items-center gap-2 font-display text-lg font-bold">
            <IdCard size={18} aria-hidden="true" />
            Employee workspace
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            Employees sign in at <code className="font-mono text-[12px]">/employee</code> with this workspace ID, their employee ID and their password.
            The ID is not a secret — it only tells the gate which workspace it is talking to.
          </p>
        </div>
        <div className="text-right text-[12px] text-ink-2">
          <p><strong className="text-ink">{activeCount}</strong> active {activeCount === 1 ? "employee" : "employees"}</p>
          {employeeCount !== activeCount && <p>{employeeCount - activeCount} deactivated</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="select-all rounded-lg border border-line bg-surface-2 px-3 py-2 font-mono text-[14px] font-bold tracking-wider text-ink">{workspaceId}</code>
        <button type="button" className="btn btn-sm btn-outline" onClick={copy} aria-label="Copy workspace ID">
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
        <Link href="/agents" className="btn btn-sm btn-primary">Manage employees on the agent console</Link>
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-ink-3">
        Registration, password resets and deactivation live on each bot&apos;s “Employee access” card in the agent console and are limited to the owner-CEO.
      </p>
    </section>
  );
}
