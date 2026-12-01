"use client";

import { useState } from "react";

/**
 * The confirm control on the approval page.
 *
 * The link in the email only *opens* this page; nothing runs from a `GET`. A decision is a
 * `POST` that carries the signed bearer from the URL plus the CSRF token rendered into the page,
 * and the server re-checks the staff session, the challenge, the request hash and the policy.
 * Both buttons are disabled once a decision is recorded, and a replay answers 409.
 */
export function ToolApprovalDecision({
  requestId,
  token,
  csrfToken,
  enabled,
  alreadyDecided,
  publishedStatus,
  csrfReady = true,
}: {
  requestId: string;
  token: string;
  csrfToken: string;
  enabled: boolean;
  alreadyDecided: boolean;
  publishedStatus: string;
  csrfReady?: boolean;
}) {
  const [busy, setBusy] = useState<null | "approved" | "rejected">(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [done, setDone] = useState(alreadyDecided);
  const [status, setStatus] = useState(publishedStatus);

  async function decide(decision: "approved" | "rejected") {
    if (busy || done) return;
    setBusy(decision);
    setResult(null);
    try {
      const res = await fetch(`/api/tool-approvals/${encodeURIComponent(requestId)}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ token, decision, csrf_token: csrfToken }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; status?: string };
      if (!res.ok || !data.ok) {
        const reason = data.error ?? "The decision could not be recorded.";
        setResult({ ok: false, message: reason });
        // A resolved request is final; the page stops offering both buttons.
        if (res.status === 409) setDone(true);
        return;
      }
      setStatus(data.status ?? (decision === "approved" ? "succeeded" : "rejected"));
      setResult({
        ok: true,
        message: decision === "approved"
          ? `Approved. The tool ran once; the result is on the request record (status ${data.status ?? "succeeded"}).`
          : "Rejected. Nothing ran, and the requester sees the refusal.",
      });
      setDone(true);
    } catch {
      setResult({ ok: false, message: "The decision could not be sent. Check your connection and try again." });
    } finally {
      setBusy(null);
    }
  }

  if (!enabled) {
    return (
      <p className="rounded-lg bg-sun-100 px-3 py-2 text-[13px] font-medium text-sun-800">
        Sign in with the workspace account to confirm this request. Demo mode cannot approve tools.
      </p>
    );
  }

  if (!csrfReady) {
    return (
      <p className="rounded-lg bg-sun-100 px-3 py-2 text-[13px] font-medium text-sun-800">
        Confirmation is unavailable because APPROVAL_TOKEN_SECRET is not configured. Nothing can be
        approved or rejected from this page until it is.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => decide("approved")}
          disabled={busy !== null || done}
          className="rounded-lg bg-mint-700 px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
        >
          {busy === "approved" ? "Approving…" : "Approve and run once"}
        </button>
        <button
          type="button"
          onClick={() => decide("rejected")}
          disabled={busy !== null || done}
          className="rounded-lg bg-clay-500 px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
        >
          {busy === "rejected" ? "Rejecting…" : "Reject"}
        </button>
      </div>
      {result && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 text-[13px] font-medium ${result.ok ? "bg-mint-100 text-mint-800" : "bg-clay-100 text-clay-800"}`}
        >
          {result.message}
        </p>
      )}
      {done && !result && (
        <p className="rounded-lg bg-ink-100 px-3 py-2 text-[13px] font-medium text-ink-700">
          This request is already {status.replace(/_/g, " ")}. Nothing further can be decided from this page.
        </p>
      )}
    </div>
  );
}
