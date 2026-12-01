"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { checkOutVisitor, reissueVisitorAccessCode } from "@/app/actions";

export default function VisitorActions({ visitorId, checkedOut }: { visitorId: number; checkedOut: boolean }) {
  const router = useRouter();
  const [hours, setHours] = useState("24");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: "checkout" | "reissue") {
    if (busy || checkedOut) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const result = action === "checkout"
        ? await checkOutVisitor(visitorId)
        : await reissueVisitorAccessCode(visitorId, Number(hours));
      if (!result.ok) {
        setError(result.error);
      } else {
        setMessage(action === "checkout" ? "Visitor checked out." : "A new tour pass is ready for the guard.");
        router.refresh();
      }
    } catch {
      setError("The visitor update could not be sent. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (checkedOut) return <p className="text-[13px] text-ink-2">Visit ended</p>;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <label className="flex items-center gap-2 text-[11px] text-ink-3">
        <span>Pass hours</span>
        <input
          aria-label="Guest pass validity in hours"
          className="field w-20 px-2 py-1 text-center font-mono"
          type="number"
          min={1}
          max={168}
          step={1}
          value={hours}
          onChange={(event) => setHours(event.target.value)}
          disabled={busy}
        />
      </label>
      <button type="button" className="btn btn-sm btn-outline" disabled={busy} onClick={() => void run("reissue")}>
        {busy ? "Updating…" : "Reissue pass"}
      </button>
      <button type="button" className="btn btn-sm btn-outline" disabled={busy} onClick={() => void run("checkout")}>
        {busy ? "Updating…" : "Check out"}
      </button>
      {message && <span role="status" className="text-[12px] text-mint-800">{message}</span>}
      {error && <span role="alert" className="text-[12px] text-clay-800">{error}</span>}
    </div>
  );
}
