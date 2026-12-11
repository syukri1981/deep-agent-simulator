"use client";

import { Bug, FilePlus2, Sparkles, Ticket, Wand2, X } from "lucide-react";
import { useState } from "react";
import { buildCustomScenario } from "@/lib/sdlc-sim/scenarios";
import type { ScenarioDefinition } from "@/lib/sdlc-sim/types";
import { JsonBlock } from "./primitives";

const TEMPLATES: Array<{ label: string; icon: React.ElementType; input: { ticketId: string; title: string; body: string; requester: string; businessUnit: string; targetRepo: string } }> = [
  {
    label: "Feature + migration",
    icon: FilePlus2,
    input: {
      ticketId: "PRT-2401",
      title: "Add saved payment methods with a Prisma migration",
      body: "Customers want to save a card reference for faster checkout. Needs a schema migration on the billing database, a new endpoint, and a Stripe-backed tokenisation integration.",
      requester: "Wen Zhao",
      businessUnit: "Revenue Ops",
      targetRepo: "kirin/billing-api",
    },
  },
  {
    label: "Docs-only fix",
    icon: Bug,
    input: {
      ticketId: "PRT-2410",
      title: "Fix a typo in the invoice email footer",
      body: "The footer says 'Reciept' instead of 'Receipt'. Copy-only change in the locale bundle, no data or layout changes.",
      requester: "Tomas Lind",
      businessUnit: "Billing Experience",
      targetRepo: "kirin/invoice-web",
    },
  },
  {
    label: "Auth + webhook",
    icon: Ticket,
    input: {
      ticketId: "PRT-2422",
      title: "Support SAML SSO for enterprise tenants",
      body: "Two enterprise customers require SAML SSO. This touches the auth middleware, adds an external identity provider integration and changes the session cookie format.",
      requester: "Priya Raman",
      businessUnit: "Digital Channels",
      targetRepo: "kirin/customer-portal",
    },
  },
];

export function CustomTicketModal({ onClose, onCreate }: { onClose: () => void; onCreate: (scenario: ScenarioDefinition) => void }) {
  const [form, setForm] = useState({
    ticketId: "PRT-2430",
    title: "Rate-limit the public invoice PDF endpoint",
    body: "Bots are hammering the invoice PDF endpoint and we see 5xx bursts. Add a per-tenant token bucket in the API gateway middleware. No schema change, but it touches the auth middleware's tenant resolution.",
    requester: "Ana Duarte",
    businessUnit: "Platform Reliability",
    targetRepo: "kirin/billing-api",
  });
  const [showPreview, setShowPreview] = useState(true);

  const preview = buildCustomScenario(form);
  const triggers = Object.entries(preview.classification.riskTriggers).filter(([, on]) => on);

  const update = <K extends keyof typeof form>(key: K, value: string) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-labelledby="custom-ticket-title">
      <div className="sdlc-panel my-auto w-full max-w-3xl">
        <div className="flex items-center justify-between gap-2 border-b border-[#1d2230] px-3 py-2.5">
          <div>
            <h2 id="custom-ticket-title" className="flex items-center gap-1.5 text-[13px] font-semibold text-[#e8ecf5]">
              <Ticket size={13} className="text-[#8bd5ff]" /> Custom Jira ticket
            </h2>
            <p className="mt-0.5 text-[10.5px] text-[#67718a]">The same Zod classifier runs on your text, then Gate 1 confirms whatever it decides.</p>
          </div>
          <button onClick={onClose} className="sdlc-btn sdlc-btn-ghost !h-7 !px-1.5" aria-label="Close custom ticket composer">
            <X size={14} />
          </button>
        </div>

        <div className="grid gap-3 px-3 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,260px)]">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[9.5px] font-semibold tracking-[0.1em] text-[#5a6478] uppercase">templates</span>
              {TEMPLATES.map((template) => (
                <button
                  key={template.label}
                  onClick={() => setForm(template.input)}
                  className="flex items-center gap-1 rounded-md border border-[#242b3a] px-1.5 py-[3px] text-[10px] font-semibold text-[#8b96ac] hover:border-[#3b465e] hover:text-[#e8ecf5]"
                >
                  <template.icon size={9} /> {template.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Ticket id</span>
                <input value={form.ticketId} onChange={(e) => update("ticketId", e.target.value)} className="sdlc-input sdlc-mono" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Requester</span>
                <input value={form.requester} onChange={(e) => update("requester", e.target.value)} className="sdlc-input" />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Title</span>
              <input value={form.title} onChange={(e) => update("title", e.target.value)} className="sdlc-input" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Description</span>
              <textarea value={form.body} onChange={(e) => update("body", e.target.value)} rows={5} className="sdlc-textarea" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Business unit</span>
                <input value={form.businessUnit} onChange={(e) => update("businessUnit", e.target.value)} className="sdlc-input" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase">Target repo</span>
                <input value={form.targetRepo} onChange={(e) => update("targetRepo", e.target.value)} className="sdlc-input sdlc-mono" />
              </label>
            </div>
          </div>

          <aside className="space-y-2">
            <div className="rounded-lg border border-[#1d2230] bg-[#0a0d13] p-2">
              <div className="mb-1 flex items-center justify-between">
                <p className="flex items-center gap-1 text-[9.5px] font-semibold tracking-[0.1em] text-[#67718a] uppercase"><Wand2 size={9} /> classifier preview</p>
                <button onClick={() => setShowPreview((v) => !v)} className="text-[9.5px] text-[#8bd5ff] hover:underline">{showPreview ? "json" : "hidden"}</button>
              </div>
              <div className="mb-1.5 flex flex-wrap gap-1">
                <span className="rounded bg-[#161a24] px-1.5 py-[2px] text-[9.5px] font-semibold text-[#8bd5ff]">{preview.classification.classifiedChangeType}</span>
                <span className="rounded bg-[#161a24] px-1.5 py-[2px] text-[9.5px] font-semibold text-[#ffce93]">{preview.classification.riskTier}</span>
              </div>
              <ul className="space-y-[3px]">
                {Object.entries(preview.classification.riskTriggers).map(([key, on]) => (
                  <li key={key} className={`flex items-center gap-1 text-[10px] ${on ? "text-[#ffce93]" : "text-[#4a5470]"}`}>
                    <span className={`size-1 rounded-full ${on ? "bg-[#ffa53d]" : "bg-[#2a3242]"}`} aria-hidden="true" />
                    {key}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[9.5px] leading-snug text-[#5a6478]">
                {triggers.length ? `Full governance: ${triggers.length} trigger(s) → Node 2 + Gate 2 required.` : "Fast-track proposed: zero triggers. Gate 1 can still override."}
              </p>
              {preview.features.scopeEscalation && <p className="mt-1 text-[9.5px] text-[#ff9b9b]">ScopeGuard escalation armed (auth edit in a BUG_FIX).</p>}
              {preview.features.shellGate && <p className="mt-1 text-[9.5px] text-[#c8a2ff]">ShellGate armed (schema/migration signal detected).</p>}
            </div>
            {showPreview && <JsonBlock value={{ classifiedChangeType: preview.classification.classifiedChangeType, riskTier: preview.classification.riskTier, riskTriggers: preview.classification.riskTriggers }} maxHeight={160} />}
          </aside>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[#1d2230] px-3 py-2">
          <p className="flex items-center gap-1 text-[10px] text-[#4a5470]"><Sparkles size={9} /> Deterministic simulation uses the full artifact set for high-risk tickets.</p>
          <div className="flex items-center gap-1.5">
            <button onClick={onClose} className="sdlc-btn">Cancel</button>
            <button
              onClick={() => onCreate(preview)}
              className="sdlc-btn sdlc-btn-primary"
              disabled={!form.title.trim() || !form.body.trim()}
            >
              <Sparkles size={12} /> Launch this ticket
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
