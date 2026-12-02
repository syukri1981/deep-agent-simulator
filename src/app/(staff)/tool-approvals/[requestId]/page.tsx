import PocAdvisoryReviews from "@/components/tool-approvals/PocAdvisoryReviews";
import { reviewToolRequest } from "@/lib/poc-approval-review";
import { getTool } from "@/lib/tooling/registry";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaffAccess } from "@/lib/auth/session";
import { isAuthDisabled } from "@/lib/auth/session-rules";
import { issueToolCsrfToken } from "@/lib/tooling/csrf";
import { readPendingApproval, currentToolApprover } from "@/lib/tooling/approval-ingress";
import { listPendingApprovals } from "@/lib/tooling/approval-ingress";
import { buildApprovalPreview } from "@/lib/tooling/approval-preview";
import { getToolRequest } from "@/lib/tooling/persistence";
import { toolHarnessFlagLines } from "@/lib/tooling/loop-contract";
import { ToolApprovalDecision } from "@/components/tool-approvals/ToolApprovalDecision";
import { TOOL_REQUEST_STATUS_LABEL, type ToolRequestStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The tool approval review page (M2).
 *
 * This page never mutates anything. A link scanner, a mail client's prefetch or a curious click
 * can open it as often as it likes; the request stays `awaiting_approval` until the operator
 * deliberately confirms through `POST /api/tool-approvals/:requestId`.
 *
 * It requires a real staff session. Demo mode (`AUTH_DISABLED=1`) is deliberately excluded: the
 * demo bypass admits untrusted access, and approving a tool mutation is not a harmless edit.
 */
export default async function ToolApprovalPage({
  params,
  searchParams,
}: {
  params: Promise<{ requestId: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const access = await requireStaffAccess();
  const { requestId } = await params;
  const { token } = await searchParams;

  if (access.mode === "demo") {
    return (
      <main className="mx-auto max-w-3xl space-y-4 p-6">
        <h1 className="text-2xl font-semibold">Tool approvals</h1>
        <p className="rounded-lg bg-sun-100 px-3 py-2 text-[13px] font-medium text-sun-800">
          Authentication is disabled in this process, and tool approvals require a real staff
          session. Sign in with the workspace account before confirming any tool request.
        </p>
      </main>
    );
  }

  const approver = await currentToolApprover();
  if (!approver) redirect(`/login?next=${encodeURIComponent(`/tool-approvals/${requestId}`)}`);

  const read = await readPendingApproval(requestId, token ?? "");
  const pending = await listPendingApprovals().catch(() => []);
  // Minted per page load. A page render cannot write a cookie, so the token is signed instead of
  // double-submitted; an empty value means the signing secret is missing and the form is disabled.
  const csrf = issueToolCsrfToken();
  const flagLines = toolHarnessFlagLines(process.env);

  if (!read.ok) {
    return (
      <main className="mx-auto max-w-3xl space-y-4 p-6">
        <h1 className="text-2xl font-semibold">Tool approvals</h1>
        <p className="rounded-lg bg-clay-100 px-3 py-2 text-[13px] font-medium text-clay-800">{read.message}</p>
        <PendingList pending={pending} />
      </main>
    );
  }

  const view = read.view;
  // Derived for this render only, from the row this authenticated page already reads.
  // `PendingApprovalView` deliberately exposes argument *keys* only, so the values never travel
  // into a DTO, a notification or a log.
  const requestRow = await getToolRequest(view.requestId).catch(() => null);
  const preview = requestRow
    ? await buildApprovalPreview({ toolName: requestRow.toolName, argumentsJson: requestRow.argumentsJson })
    : null;
  const statusLabel = TOOL_REQUEST_STATUS_LABEL[view.status as ToolRequestStatus] ?? view.status;
  const open = view.status === "awaiting_approval" && !view.alreadyDecided;
  // A bearer-less page (the console list) can still decide; only a *wrong* bearer cannot.
  const decidable = open && (view.tokenValid || !token);

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <header className="space-y-1">
        <p className="text-[12px] font-semibold tracking-wide text-ink-3 uppercase">Controlled tool harness</p>
        <h1 className="text-2xl font-semibold">
          {decidable ? "Review and confirm — no action taken yet" : "This request has been decided"}
        </h1>
        <p className="text-[13px] text-ink-2">
          {decidable
            ? "Opening this page changes nothing. The request only runs when you confirm below, and it runs once."
            : `Nothing further can be decided here. The recorded outcome is “${statusLabel}”, and the tool ran at most once.`}
        </p>
      </header>

      <section className="space-y-3 rounded-xl bg-paper p-4 ring-1 ring-line">
        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label="Tool" value={`${view.toolName} v${view.toolVersion}`} />
          <Field label="Requested by" value={view.principalName || "System"} />
          <Field label="Status" value={statusLabel} />
          <Field label="Requested at" value={new Date(view.createdAt).toISOString()} />
          <Field label="Approval window" value={view.expiresAt ? `until ${new Date(view.expiresAt).toISOString()}` : "not issued"} />
          <Field label="Request id" value={view.requestId} mono />
        </dl>
        <div>
          <p className="text-[12px] font-semibold text-ink-3 uppercase">What it would do</p>
          <p className="text-[13px] text-ink">{view.summary}</p>
          <p className="mt-1 text-[12px] text-ink-3">
            Argument values stay server-side: they are hash-bound to this request and re-validated
            immediately before execution. The bounded preview below is derived for this review only.
          </p>
          {view.argumentKeys.length > 0 && (
            <p className="mt-1 text-[12px] text-ink-3">Fields: {view.argumentKeys.join(", ")}</p>
          )}
        </div>
      </section>

      {preview && (
        <section className="space-y-2 rounded-xl bg-paper p-4 ring-1 ring-line">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-semibold">What would change</h2>
            {preview.truncated && (
              <span className="text-[11px] font-semibold text-clay-800">
                Truncated at 40 lines / 8,000 characters
              </span>
            )}
          </div>
          {preview.unavailable ? (
            <p className="text-[12px] text-ink-3">{preview.unavailable}</p>
          ) : (
            <pre className="max-h-80 overflow-auto rounded-lg bg-paper p-3 font-mono text-[11px] leading-5 text-ink ring-1 ring-line">
              {preview.lines.join("\n")}
            </pre>
          )}
          <p className="text-[12px] text-ink-3">
            Derived from the stored request when this page renders, masked and bounded. It is never
            stored a second time, and it is never added to mail, Telegram, the notification log, tool
            events or AI telemetry.
          </p>
        </section>
      )}

      {decidable && (
        <details className="space-y-2 rounded-xl bg-paper p-4 ring-1 ring-line">
          <summary className="cursor-pointer font-semibold">Review with CTO and COO (POC)</summary>
          <PocAdvisoryReviews reviews={reviewToolRequest(getTool(view.toolName, view.toolVersion)?.risk, !!preview && !preview.unavailable && !preview.truncated)} />
        </details>
      )}

      {!view.tokenValid && (
        <p className="rounded-lg bg-clay-100 px-3 py-2 text-[13px] font-medium text-clay-800">
          {view.tokenError ?? "This page was opened without a valid approval link."} You can still
          review the request; a decision from this page is recorded against your signed-in account.
        </p>
      )}

      <ToolApprovalDecision
        requestId={view.requestId}
        token={token ?? ""}
        csrfToken={csrf}
        enabled={!isAuthDisabled()}
        csrfReady={csrf.length > 0}
        alreadyDecided={view.alreadyDecided || view.status !== "awaiting_approval"}
        publishedStatus={view.status}
      />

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

      <PendingList pending={pending} />
    </main>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{label}</dt>
      <dd className={`text-[13px] text-ink ${mono ? "font-mono text-[11px] break-all" : ""}`}>{value}</dd>
    </div>
  );
}

function PendingList({ pending }: { pending: Awaited<ReturnType<typeof listPendingApprovals>> }) {
  if (!pending.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-[13px] font-semibold">Other pending tool requests</h2>
      <ul className="space-y-2">
        {pending.map((row) => (
          <li key={row.requestId} className="rounded-lg bg-paper p-3 text-[13px] ring-1 ring-line">
            <Link className="font-semibold text-lake-700 hover:underline" href={`/tool-approvals/${row.requestId}`}>
              {row.toolName} v{row.toolVersion}
            </Link>{" "}
            <span className="text-ink-2">
              requested by {row.principalName || "System"} · {row.challengeIssued ? "approval notice issued" : "no notice sent — resolve it here"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
