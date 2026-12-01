"use client";

import { useActionState } from "react";
import { guestGatewayAction } from "@/app/tour/actions";
import { ACCESS_CODE_LENGTH, GUEST_GATE_FAILURE_MESSAGE } from "@/lib/guest-gate";

const INITIAL_STATE = { error: null };

export default function GuestGateForm() {
  const [state, action, pending] = useActionState(guestGatewayAction, INITIAL_STATE);
  return (
    <form action={action} className="mt-6 space-y-4">
      <label className="block">
        <span className="label">Your full name</span>
        <input
          className="field mt-1"
          name="name"
          autoComplete="name"
          minLength={2}
          maxLength={80}
          required
        />
      </label>
      <label className="block">
        <span className="label">Gender for your guide&apos;s greeting</span>
        <select className="field mt-1" name="gender" defaultValue="neutral" required>
          <option value="neutral">Neutral — use my name without an honorific</option>
          <option value="feminine">Feminine — Mrs.</option>
          <option value="masculine">Masculine — Mr.</option>
        </select>
      </label>
      <label className="block">
        <span className="label">Six-character tour access code</span>
        <input
          className="field mt-1 font-mono tracking-[0.2em] uppercase"
          name="accessCode"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          minLength={ACCESS_CODE_LENGTH}
          maxLength={ACCESS_CODE_LENGTH}
          required
        />
      </label>
      {state.error && <p role="alert" className="error-text">{GUEST_GATE_FAILURE_MESSAGE}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Checking your pass…" : "Enter the guest tour"}
      </button>
    </form>
  );
}
