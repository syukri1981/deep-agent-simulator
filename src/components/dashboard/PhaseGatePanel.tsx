"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  acceptPhaseRiskAction,
  getPhaseGateDossierAction,
  recordPhaseGateDecisionAction,
  revokePhaseGateDecisionAction,
  revokePhaseRiskAcceptanceAction,
} from "@/app/actions";
import type { GateDossier } from "@/lib/sdlc-harness/gates/dossier";
import type { GateFinding } from "@/lib/sdlc-harness/gates/evaluate";
import type { SdlcPhaseKey } from "@/lib/sdlc";

type ReviewerOption = { id: number; name: string };

type GateScopeInput = {
  linkIds: number[];
  runRefs: string[];
  artifactIds: number[];
  stateRefs: string[];
};

/** Convert a finding's bounded stable refs into the staff risk-scope shape. */
function scopeForFinding(finding: GateFinding): GateScopeInput {
  const scope: GateScopeInput = { linkIds: [], runRefs: [], artifactIds: [], stateRefs: [] };
  for (const ref of finding.evidenceRefs) {
    if (ref.startsWith("verification-link:")) {
      const id = Number(ref.slice("verification-link:".length));
      if (Number.isSafeInteger(id) && id > 0) scope.linkIds.push(id);
    } else if (ref.startsWith("verification-run:")) {
      scope.runRefs.push(ref.slice("verification-run:".length));
    } else if (ref.startsWith("sdlc-artifact:")) {
      const id = Number(ref.slice("sdlc-artifact:".length));
      if (Number.isSafeInteger(id) && id > 0) scope.artifactIds.push(id);
    } else if (ref.startsWith("gate-state:")) {
      scope.stateRefs.push(ref.slice("gate-state:".length));
    }
  }
  return scope;
}

const shortDigest = (digest: string) => `${digest.slice(0, 12)}…`;

export default function PhaseGatePanel({
  projectId,
  phase,
  phaseName,
  canDecide,
  riskAcceptanceEnabled,
  reviewers,
}: {
  projectId: number;
  phase: SdlcPhaseKey;
  phaseName: string;
  canDecide: boolean;
  riskAcceptanceEnabled: boolean;
  reviewers: ReviewerOption[];
}) {
  const router = useRouter();
  const [dossier, setDossier] = useState<GateDossier | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reviewerId, setReviewerId] = useState("");
  const [reason, setReason] = useState("");
  const [expiry, setExpiry] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getPhaseGateDossierAction(projectId, phase);
      if (!result.ok) setMessage({ tone: "error", text: result.error });
      else setDossier(result.data);
    } catch {
      setMessage({ tone: "error", text: "The gate dossier could not be loaded. Check your connection and try again." });
    } finally {
      setLoading(false);
    }
  }, [projectId, phase]);

  useEffect(() => {
    // Defer the initial read so the effect does not synchronously set state.
    const timer = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const riskRows = useMemo(() => (dossier?.human.riskAcceptances ?? []) as {
    id: number;
    criterionId: string;
    verdict: string;
    expiresAt: string | null;
  }[], [dossier]);

  async function decide(decision: "approved" | "rejected") {
    if (!dossier) return;
    if (!reason.trim()) {
      setMessage({ tone: "error", text: "A bounded reason is required." });
      return;
    }
    if (decision === "approved" && !reviewerId) {
      setMessage({ tone: "error", text: "Select an independent reviewer before approving." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await recordPhaseGateDecisionAction({
        projectId,
        phase,
        decision,
        evidenceDigest: dossier.deterministic.evidenceDigest,
        reviewerAgentId: decision === "approved" ? Number(reviewerId) : null,
        reason,
        expiresAt: expiry ? new Date(expiry).toISOString() : null,
      });
      if (!result.ok) setMessage({ tone: "error", text: result.error });
      else {
        setMessage({ tone: "ok", text: `Gate ${decision} recorded.` });
        setReason("");
        await load();
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: "The gate decision could not be recorded. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function revokeDecision() {
    if (!dossier?.human.decisionId) return;
    if (!reason.trim()) {
      setMessage({ tone: "error", text: "A bounded revocation reason is required." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await revokePhaseGateDecisionAction({ decisionId: dossier.human.decisionId, reason });
      if (!result.ok) setMessage({ tone: "error", text: result.error });
      else {
        setMessage({ tone: "ok", text: "Gate decision revoked." });
        setReason("");
        await load();
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: "The gate decision could not be revoked. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function acceptRisk(finding: GateFinding) {
    if (!dossier || !finding.verdict) return;
    if (!reason.trim()) {
      setMessage({ tone: "error", text: "A bounded risk-acceptance reason is required." });
      return;
    }
    if (!expiry) {
      setMessage({ tone: "error", text: "Risk acceptance requires a short expiry." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await acceptPhaseRiskAction({
        projectId,
        phase,
        evidenceDigest: dossier.deterministic.evidenceDigest,
        criterionId: finding.criterionId,
        verdict: finding.verdict,
        scope: scopeForFinding(finding),
        reason,
        expiresAt: new Date(expiry).toISOString(),
      });
      if (!result.ok) setMessage({ tone: "error", text: result.error });
      else {
        setMessage({ tone: "ok", text: "Bounded risk acceptance recorded." });
        setReason("");
        await load();
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: "The risk acceptance could not be recorded. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function revokeRisk(acceptanceId: number) {
    if (!reason.trim()) {
      setMessage({ tone: "error", text: "A bounded revocation reason is required." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await revokePhaseRiskAcceptanceAction({ acceptanceId, reason });
      if (!result.ok) setMessage({ tone: "error", text: result.error });
      else {
        setMessage({ tone: "ok", text: "Risk acceptance revoked." });
        setReason("");
        await load();
        router.refresh();
      }
    } catch {
      setMessage({ tone: "error", text: "The risk acceptance could not be revoked. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-3 rounded-xl border border-line bg-paper p-3" aria-label={`${phaseName} independent phase gate`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[12px] font-semibold tracking-wide text-ink-3 uppercase">Independent phase gate</p>
          <p className="text-[12px] text-ink-2">Human decision bound to current evidence. No model can approve, complete, or advance.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={loading || busy} onClick={() => void load()}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={`mt-2 text-[12px] font-medium ${message.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
          {message.text}
        </p>
      )}

      {dossier && (
        <div className="mt-3 space-y-3">
          <div className="rounded-lg bg-surface p-2.5 text-[12px]">
            <p className="font-semibold">
              {dossier.deterministic.eligible ? "Deterministic evidence eligible" : "Deterministic evidence blocked"}
              {" · "}human decision: {dossier.human.status}
            </p>
            <p className="mt-1 font-mono text-[11px] text-ink-3">
              evidence {shortDigest(dossier.deterministic.evidenceDigest)} · {dossier.deterministic.method}
            </p>
          </div>

          {dossier.deterministic.blocking.length > 0 && (
            <ul className="space-y-2">
              {dossier.deterministic.blocking.map((finding) => (
                <li key={`${finding.criterionId}-${finding.verdict ?? "block"}`} className="rounded-lg border border-line p-2.5 text-[12px]">
                  <p className="font-semibold">{finding.criterionId}{finding.verdict ? ` · ${finding.verdict}` : ""}</p>
                  <p className="mt-1 text-ink-2">{finding.reason}</p>
                  {canDecide && riskAcceptanceEnabled && finding.requiresHumanRiskAcceptance && finding.verdict && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm mt-2"
                      disabled={busy}
                      onClick={() => void acceptRisk(finding)}
                    >
                      Accept this exact risk
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <details className="rounded-lg ring-1 ring-line p-2.5">
            <summary className="cursor-pointer text-[12px] font-semibold">Advisory — not approval</summary>
            <ul className="mt-2 space-y-1 text-[12px] text-ink-2">
              {dossier.advisory.items.map((item, index) => (
                <li key={`${item.source}-${item.reportId ?? index}`}>- &quot;{item.body}&quot;</li>
              ))}
            </ul>
          </details>

          {riskRows.length > 0 && (
            <div className="rounded-lg ring-1 ring-line p-2.5 text-[12px]">
              <p className="font-semibold">Current risk acceptances</p>
              <ul className="mt-1 space-y-1">
                {riskRows.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center gap-2">
                    <span>{row.criterionId} · {row.verdict}</span>
                    {canDecide && riskAcceptanceEnabled && (
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void revokeRisk(row.id)}>
                        Revoke
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {canDecide ? (
            <div className="space-y-2 rounded-lg border border-line p-2.5">
              <p className="text-[12px] font-semibold">Staff decision</p>
              <label className="block text-[12px]">
                Independent reviewer (required for approval)
                <select className="field mt-1" value={reviewerId} onChange={(event) => setReviewerId(event.target.value)}>
                  <option value="">Select a project member</option>
                  {reviewers.map((reviewer) => (
                    <option key={reviewer.id} value={reviewer.id}>{reviewer.name}</option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px]">
                Reason
                <textarea className="field mt-1 min-h-16" value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
              </label>
              <label className="block text-[12px]">
                Expiry (required for risk acceptance; optional for a decision)
                <input className="field mt-1" type="datetime-local" value={expiry} onChange={(event) => setExpiry(event.target.value)} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void decide("approved")}>
                  Record approval
                </button>
                <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => void decide("rejected")}>
                  Record rejection
                </button>
                {dossier.human.decisionId !== null && dossier.human.status === "approved" && (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void revokeDecision()}>
                    Revoke decision
                  </button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-ink-3">
              Sign in as IT Management to record a gate decision or risk acceptance. Demo mode has no human authority.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
