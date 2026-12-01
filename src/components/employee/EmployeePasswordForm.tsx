"use client";

import { useActionState } from "react";
import { employeePasswordChangeAction, type EmployeeActionState } from "@/app/employee/actions";

const EMPTY_STATE: EmployeeActionState = { error: null };

export default function EmployeePasswordForm({ returnTo = "employee" }: { returnTo?: "employee" | "smart-workstation" | "mod-workspace" }) {
  const [state, action, pending] = useActionState(employeePasswordChangeAction, EMPTY_STATE);

  return (
    <form action={action} className="mt-6 space-y-4">
      <input type="hidden" name="returnTo" value={returnTo} />
      <label className="block">
        <span className="label">Current password</span>
        <input
          className="field mt-1 font-mono"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          maxLength={1024}
          required
          autoFocus
        />
      </label>
      <label className="block">
        <span className="label">New password</span>
        <input
          className="field mt-1"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={1024}
          required
        />
        <span className="mt-1 block text-[12px] text-ink-3">Use at least 12 characters.</span>
      </label>
      <label className="block">
        <span className="label">Confirm new password</span>
        <input
          className="field mt-1"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={1024}
          required
        />
      </label>
      {state.error ? (
        <p role="alert" className="rounded-xl bg-clay-100 px-4 py-3 text-sm text-clay-800">{state.error}</p>
      ) : null}
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={pending}>
        {pending ? "Saving…" : "Set my password"}
      </button>
    </form>
  );
}
