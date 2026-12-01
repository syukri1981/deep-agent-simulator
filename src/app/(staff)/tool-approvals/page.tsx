import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffAccess } from "@/lib/auth/session";
import { listPendingApprovals } from "@/lib/tooling/approval-ingress";
import { toolHarnessFlagLines } from "@/lib/tooling/loop-contract";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tool approvals" };

const AGE_UNITS: Array<{ unit: "d" | "h" | "m"; ms: number }> = [
  { unit: "d", ms: 24 * 60 * 60 * 1000 },
  { unit: "h", ms: 60 * 60 * 1000 },
  { unit: "m", ms: 60 * 1000 },
];

/**
 * A floored age from the request's own `createdAt`. The clock is read inside this helper, not in
 * the component body, so the render stays a pure function of its inputs apart from this one read;
 * the exact ISO instant is shown in the `title` attribute beside it.
 */
function ageLabel(createdAt: string): string {
  const created = Date.parse(createdAt);
  if (!Number.isFinite(created)) return "unknown";
  const elapsed = Math.max(0, Date.now() - created);
  for (const { unit, ms } of AGE_UNITS) {
    if (elapsed >= ms) return `${Math.floor(elapsed / ms)}${unit}`;
  }
  return "just now";
}

function isoOrNotIssued(value: string | null): string {
  return value ? value : "not issued";
}

/**
 * The tool-approval queue (PR C).
 *
 * This page is read-only: it lists requests that are waiting for a human and links to the review
 * page, which is also read-only. A decision can only be made through the POST endpoint, so a
 * scanner or a prefetch that opens these pages decides nothing.
 *
 * Like the review page, it requires a real staff session. Demo mode (`AUTH_DISABLED=1`) admits
 * untrusted access and cannot decide a tool request, so it renders the advisory and no list.
 */
export default async function ToolApprovalsPage() {
  const access = await requireStaffAccess();

  if (access.mode === "demo") {
    return (
      <main className="mx-auto max-w-3xl space-y-4 p-6">
        <h1 className="text-2xl font-semibold">Tool approvals</h1>
        <p className="rounded-lg bg-sun-100 px-3 py-2 text-[13px] font-medium text-sun-800">
          Authentication is disabled in this process, and tool approvals require a real staff
          session. Sign in with the workspace account before reviewing any tool request.
        </p>
      </main>
    );
  }

  const pending = await listPendingApprovals(50).catch(() => []);
  const flagLines = toolHarnessFlagLines(process.env);
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Tool approvals</h1>
        <p className="text-[13px] text-ink-2">
          {pending.length === 1 ? "1 request is" : `${pending.length} requests are`} waiting for a
          decision. Opening a request decides nothing; the decision is recorded only when you
          confirm on the review page.
        </p>
      </header>

      <section className="space-y-2 rounded-xl bg-paper p-4 ring-1 ring-line">
        <h2 className="text-[13px] font-semibold">Harness configuration</h2>
        <ul className="grid gap-1 text-[12px] text-ink-2 sm:grid-cols-2">
          {flagLines.map((line) => (
            <li key={line.label}>
              <span className={`font-semibold ${line.on ? "text-mint-700" : "text-clay-800"}`}>
                {line.on ? "on" : "off"}
              </span>{" "}
              {line.label}
            </li>
          ))}
        </ul>
        <p className="text-[12px] text-ink-3">
          Flags and secrets are read from the server environment on every request. This list shows
          whether each is configured, never a value.
        </p>
      </section>

      {pending.length === 0 ? (
        <p className="rounded-xl bg-paper p-4 text-[13px] text-ink-2 ring-1 ring-line">
          No tool request is awaiting a decision.
        </p>
      ) : (
        <ul className="space-y-2">
          {pending.map((row) => (
            <li
              key={row.requestId}
              className="space-y-1 rounded-xl bg-paper p-4 text-[13px] ring-1 ring-line"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold">
                  {row.toolName} v{row.toolVersion}
                </span>
                <span className="font-mono text-[11px] break-all text-ink-3">{row.requestId.slice(0, 8)}…</span>
              </div>
              <p className="text-ink-2">
                requested by {row.principalName || "System"} ·{" "}
                <time dateTime={row.createdAt} title={row.createdAt}>
                  {ageLabel(row.createdAt)}
                </time>{" "}
                old · expires {isoOrNotIssued(row.expiresAt)} ·{" "}
                {row.challengeIssued
                  ? "approval notice issued"
                  : "no notice sent — resolve it here"}
              </p>
              <Link
                className="font-semibold text-lake-700 hover:underline"
                href={`/tool-approvals/${row.requestId}`}
              >
                Review request
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
