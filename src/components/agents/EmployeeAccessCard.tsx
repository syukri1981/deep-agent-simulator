"use client";

import { useState, useTransition } from "react";
import { Copy, Check, KeyRound, RefreshCw, UserRound, UserRoundCheck, TriangleAlert } from "lucide-react";
import {
  registerEmployeeAction,
  resetEmployeePasswordAction,
  setEmployeeActiveAction,
} from "@/app/(staff)/employee-admin-actions";
import type { EmployeeAccountAdminRow } from "@/lib/employee/projection";

interface Props {
  botId: number;
  botName: string;
  demoMode: boolean;
  /** False for anyone who is not the linked owner-CEO; the card renders read-only then. */
  canManage: boolean;
  account: EmployeeAccountAdminRow | null;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sm btn-outline shrink-0"
      aria-label={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          // Clipboard unavailable — the value is selectable text in the field.
        }
      }}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function OneTimeCredentials({ employeeId, initialPassword, fullName }: { employeeId: string; initialPassword: string; fullName: string }) {
  return (
    <div role="status" className="mt-3 rounded-xl border border-sun-500 bg-sun-100 p-3 text-[13px] leading-relaxed text-sun-800">
      <p className="flex items-center gap-2 font-bold">
        <TriangleAlert size={15} aria-hidden="true" />
        One-time credentials for {fullName}
      </p>
      <p className="mt-1 text-[12px]">Shown exactly once and never stored in readable form. Hand them over securely and ask for the password to be changed at first sign-in.</p>
      <div className="mt-2 space-y-2">
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wide">Employee ID</span>
          <span className="mt-1 flex items-center gap-2">
            <code className="min-w-0 flex-1 select-all truncate rounded-lg border border-sun-500 bg-surface px-2 py-1.5 font-mono text-[12px] text-ink">{employeeId}</code>
            <CopyButton value={employeeId} label="employee ID" />
          </span>
        </label>
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wide">Initial password</span>
          <span className="mt-1 flex items-center gap-2">
            <code className="min-w-0 flex-1 select-all truncate rounded-lg border border-sun-500 bg-surface px-2 py-1.5 font-mono text-[12px] text-ink">{initialPassword}</code>
            <CopyButton value={initialPassword} label="initial password" />
          </span>
        </label>
      </div>
    </div>
  );
}

/** Per-bot “Employee access” card: register the human who works with this bot, or manage their access. */
export default function EmployeeAccessCard({ botId, botName, demoMode, canManage, account }: Props) {
  const [fullName, setFullName] = useState("");
  const [gender, setGender] = useState("neutral");
  const [department, setDepartment] = useState("");
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null);
  const [credentials, setCredentials] = useState<{ employeeId: string; initialPassword: string; fullName: string } | null>(null);
  const [busy, startTransition] = useTransition();

  const disabled = demoMode || !canManage || busy;

  /**
   * This card renders inside the roster <form> in AgentsConsole, so it must not introduce a nested
   * form element. Follow the DirectiveEditor pattern instead: plain container + type="button" and
   * an onClick handler. The Enter-key handler keeps single-line inputs from triggering the outer
   * form's implicit submission (which would save the whole bot profile).
   */
  function register() {
    setStatus(null);
    setCredentials(null);
    if (fullName.trim().length < 2) {
      setStatus({ error: true, text: "Enter the employee's full name (at least 2 characters)." });
      return;
    }
    startTransition(async () => {
      const result = await registerEmployeeAction({ agentId: botId, fullName, gender, department, title });
      if (!result.ok || !result.credentials) {
        setStatus({ error: true, text: result.error ?? "The employee could not be registered." });
        return;
      }
      setCredentials(result.credentials);
      setStatus({ error: false, text: `${result.credentials.fullName} is registered against ${result.credentials.botName}. Hand over the credentials now.` });
      setFullName("");
      setDepartment("");
      setTitle("");
    });
  }

  function reset() {
    if (!account) return;
    if (!window.confirm(`Reset the password for ${account.fullName}? Their live sessions will be revoked immediately.`)) return;
    setStatus(null);
    setCredentials(null);
    startTransition(async () => {
      const result = await resetEmployeePasswordAction(account.id);
      if (!result.ok || !result.credentials) {
        setStatus({ error: true, text: result.error ?? "The password could not be reset." });
        return;
      }
      setCredentials(result.credentials);
      setStatus({ error: false, text: `Password reset for ${result.credentials.fullName}. Every live session was revoked.` });
    });
  }

  function toggleActive() {
    if (!account) return;
    const next = !account.isActive;
    const question = next
      ? `Reactivate ${account.fullName}? They will be able to sign in again at /employee.`
      : `Deactivate ${account.fullName}? Every live session is revoked immediately and sign-in is refused.`;
    if (!window.confirm(question)) return;
    setStatus(null);
    startTransition(async () => {
      const result = await setEmployeeActiveAction(account.id, next);
      setStatus(result.ok
        ? { error: false, text: next ? `${account.fullName} can sign in again.` : `${account.fullName} is deactivated; live sessions were revoked.` }
        : { error: true, text: result.error ?? "The account could not be updated." });
    });
  }

  return (
    <section className="rounded-2xl border border-line bg-surface-2 p-4" aria-labelledby={`employee-access-${botId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`employee-access-${botId}`} className="flex items-center gap-2 text-sm font-bold">
          <UserRound size={16} aria-hidden="true" />
          Employee access
          {account ? (
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${account.isActive ? "bg-mint-100 text-mint-800" : "bg-clay-100 text-clay-800"}`}>
              {account.isActive ? "Active" : "Deactivated"}
            </span>
          ) : (
            <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-3">Unassigned</span>
          )}
        </h3>
        <span className="font-mono text-[11px] text-ink-3">1 human ↔ 1 bot</span>
      </div>

      {demoMode && (
        <p className="mt-2 text-[12px] leading-relaxed text-clay-800">
          Demo mode is on — employee registration is unavailable and no credentials can be issued.
        </p>
      )}
      {!demoMode && !canManage && (
        <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
          Only the linked owner-CEO may issue or manage employee credentials.
        </p>
      )}

      {account ? (
        <div className="mt-3 space-y-3">
          <dl className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">Human</dt>
              <dd className="font-semibold text-ink">{account.fullName}</dd>
              <dd className="text-[12px] text-ink-2">{[account.title, account.department].filter(Boolean).join(" · ") || "—"}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">Employee ID</dt>
              <dd className="mt-0.5 flex items-center gap-2">
                <code className="min-w-0 flex-1 select-all truncate rounded-md bg-surface px-2 py-1 font-mono text-[11px] text-ink">{account.employeeId}</code>
                <CopyButton value={account.employeeId} label="employee ID" />
              </dd>
            </div>
          </dl>
          <ul className="flex flex-wrap gap-1.5 text-[11px] text-ink-2">
            <li className="rounded-full border border-line bg-surface px-2 py-0.5">{account.activeSessions} live {account.activeSessions === 1 ? "session" : "sessions"}</li>
            {account.mustChangePassword && <li className="rounded-full border border-sun-500 bg-sun-100 px-2 py-0.5 font-semibold text-sun-800">Password change pending</li>}
            <li className="rounded-full border border-line bg-surface px-2 py-0.5">
              {account.lastSignInAt ? `Last sign-in ${new Date(account.lastSignInAt).toLocaleString()}` : "Never signed in"}
            </li>
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-sm btn-outline" onClick={reset} disabled={disabled}>
              <RefreshCw size={14} aria-hidden="true" />
              Reset password
            </button>
            <button
              type="button"
              className={`btn btn-sm ${account.isActive ? "btn-outline text-clay-800" : "btn-primary"}`}
              onClick={toggleActive}
              disabled={disabled}
            >
              {account.isActive ? <KeyRound size={14} aria-hidden="true" /> : <UserRoundCheck size={14} aria-hidden="true" />}
              {account.isActive ? "Deactivate" : "Reactivate"}
            </button>
          </div>
          {credentials && <OneTimeCredentials employeeId={credentials.employeeId} initialPassword={credentials.initialPassword} fullName={credentials.fullName} />}
        </div>
      ) : (
        <div
          className="mt-3 space-y-3"
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault();
              if (!disabled && fullName.trim().length >= 2) register();
            }
          }}
        >
          <p className="text-[12px] leading-relaxed text-ink-2">
            Register the human who works with {botName}. They sign in at <code className="font-mono">/employee</code> with the workspace ID, this employee ID and a one-time password.
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="label">Full name</span>
              <input className="field mt-1" name="fullName" maxLength={120} value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="off" disabled={disabled} placeholder="e.g. Rasya Putri Maharani" />
            </label>
            <label className="block">
              <span className="label">Gender</span>
              <select className="field mt-1" name="gender" value={gender} onChange={(e) => setGender(e.target.value)} disabled={disabled}>
                <option value="neutral">Neutral</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
            </label>
            <label className="block">
              <span className="label">Department <span className="font-normal text-ink-3">· optional</span></span>
              <input className="field mt-1" name="department" maxLength={80} value={department} onChange={(e) => setDepartment(e.target.value)} autoComplete="off" disabled={disabled} />
            </label>
            <label className="block sm:col-span-2">
              <span className="label">Job title <span className="font-normal text-ink-3">· optional</span></span>
              <input className="field mt-1" name="title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" disabled={disabled} placeholder={`Defaults to ${botName}'s title`} />
            </label>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={register} disabled={disabled || fullName.trim().length < 2}>
            {busy ? "Registering…" : "Register employee"}
          </button>
          {credentials && <OneTimeCredentials employeeId={credentials.employeeId} initialPassword={credentials.initialPassword} fullName={credentials.fullName} />}
        </div>
      )}

      {status && (
        <p role={status.error ? "alert" : "status"} className={`mt-2 text-[12px] leading-relaxed ${status.error ? "text-clay-800" : "text-mint-800"}`}>
          {status.text}
        </p>
      )}
    </section>
  );
}
