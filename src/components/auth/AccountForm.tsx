"use client";

import { useActionState } from "react";
import { changeWorkspacePasswordAction, updateEnterpriseNameAction, type AuthActionState } from "@/app/auth-actions";

const EMPTY_STATE: AuthActionState = { error: null };

export default function AccountForm({ enterpriseName }: { enterpriseName: string }) {
  const [nameState, nameAction, namePending] = useActionState(updateEnterpriseNameAction, EMPTY_STATE);
  const [passwordState, passwordAction, passwordPending] = useActionState(changeWorkspacePasswordAction, EMPTY_STATE);

  return (
    <div className="mt-6 grid gap-5 lg:grid-cols-2">
      <section className="card p-5 sm:p-6">
        <h2 className="font-display text-xl font-bold">Workspace name</h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-2">This name is part of the shared sign-in check. It is not a separate user account.</p>
        <form action={nameAction} className="mt-4 space-y-3">
          <label className="block">
            <span className="label">Enterprise name</span>
            <input
              className="field mt-1"
              name="enterpriseName"
              autoComplete="organization"
              minLength={1}
              maxLength={80}
              defaultValue={enterpriseName}
              required
            />
          </label>
          {nameState.error && <p role="alert" className="error-text">{nameState.error}</p>}
          {nameState.success && <p role="status" className="text-sm font-medium text-mint-800">{nameState.success}</p>}
          <button type="submit" className="btn btn-outline" disabled={namePending}>{namePending ? "Saving…" : "Update workspace name"}</button>
        </form>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="font-display text-xl font-bold">Change password</h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-2">Changing the password revokes existing sessions and keeps this browser signed in with a fresh session.</p>
        <form action={passwordAction} className="mt-4 space-y-3">
          <label className="block">
            <span className="label">Current password</span>
            <input className="field mt-1" name="currentPassword" type="password" autoComplete="current-password" maxLength={1024} required />
          </label>
          <label className="block">
            <span className="label">New password</span>
            <input className="field mt-1" name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required />
            <span className="mt-1 block text-[12px] text-ink-3">Use at least 12 characters.</span>
          </label>
          <label className="block">
            <span className="label">Confirm new password</span>
            <input className="field mt-1" name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required />
          </label>
          {passwordState.error && <p role="alert" className="error-text">{passwordState.error}</p>}
          <button type="submit" className="btn btn-primary" disabled={passwordPending}>{passwordPending ? "Updating…" : "Change password"}</button>
        </form>
      </section>
    </div>
  );
}
