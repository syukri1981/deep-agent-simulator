"use client";

import { useActionState } from "react";
import { employeeSignInAction, type EmployeeActionState } from "@/app/employee/actions";

const EMPTY_STATE: EmployeeActionState = { error: null };

export default function EmployeeGateForm({ returnTo = "employee" }: { returnTo?: "employee" | "smart-workstation" | "mod-workspace" }) {
  const [state, action, pending] = useActionState(employeeSignInAction, EMPTY_STATE);

  return (
    <form action={action} className="mt-6 space-y-4">
      <input type="hidden" name="returnTo" value={returnTo} />
      <label className="block">
        <span className="label">Workspace ID</span>
        <input
          className="field mt-1 font-mono uppercase"
          name="workspaceId"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="RWS-XXXXXXXX"
          minLength={12}
          maxLength={12}
          pattern="RWS-[A-Za-z2-7]{8}"
          required
          autoFocus
        />
        <span className="mt-1 block text-[12px] text-ink-3">Your CEO provisions this; it is not a secret, just a signpost.</span>
      </label>
      <label className="block">
        <span className="label">Employee ID</span>
        <input
          className="field mt-1 font-mono"
          name="employeeId"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="00000000-0000-4000-8000-000000000000"
          minLength={36}
          maxLength={36}
          required
        />
      </label>
      <label className="block">
        <span className="label">Password</span>
        <input
          className="field mt-1 font-mono"
          name="password"
          type="password"
          autoComplete="current-password"
          maxLength={256}
          required
        />
      </label>
      {state.error ? (
        <p role="alert" className="rounded-xl bg-clay-100 px-4 py-3 text-sm text-clay-800">{state.error}</p>
      ) : null}
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={pending}>
        {pending ? "Opening your workstation…" : "Open my workstation"}
      </button>
    </form>
  );
}
