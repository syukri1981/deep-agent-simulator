"use client";

import { useActionState } from "react";
import { changeWorkspacePasswordAction, signInAction, type AuthActionState } from "@/app/auth-actions";

const EMPTY_STATE: AuthActionState = { error: null };

export default function LoginForm({
  enterpriseName,
  username,
  mustChangePassword = false,
}: {
  enterpriseName: string;
  username: string;
  mustChangePassword?: boolean;
}) {
  const [loginState, loginAction, loginPending] = useActionState(signInAction, EMPTY_STATE);
  const [passwordState, passwordAction, passwordPending] = useActionState(changeWorkspacePasswordAction, EMPTY_STATE);

  if (mustChangePassword) {
    return (
      <form action={passwordAction} className="mt-6 space-y-4">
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
        <label className="block">
          <span className="label">Temporary password</span>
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
        {passwordState.error && <p role="alert" className="error-text">{passwordState.error}</p>}
        <button type="submit" className="btn btn-primary w-full" disabled={passwordPending}>
          {passwordPending ? "Updating sign-in…" : "Set password and continue"}
        </button>
      </form>
    );
  }

  return (
    <form action={loginAction} className="mt-6 space-y-4">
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
      <label className="block">
        <span className="label">Username</span>
        <input
          className="field mt-1"
          name="username"
          autoComplete="username"
          minLength={1}
          maxLength={80}
          defaultValue={username}
          required
        />
      </label>
      <label className="block">
        <span className="label">Password</span>
        <input
          className="field mt-1"
          name="password"
          type="password"
          autoComplete="current-password"
          maxLength={1024}
          required
        />
      </label>
      {loginState.error && <p role="alert" className="error-text">{loginState.error}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={loginPending}>
        {loginPending ? "Signing in…" : "Sign in to workspace"}
      </button>
    </form>
  );
}
