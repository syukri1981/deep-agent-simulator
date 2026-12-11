import type { GateId, ScenarioDefinition } from "./types";

/**
 * The four shipped scenarios. Every field is authored content: the triage results are
 * fixed here so simulation mode is byte-for-byte deterministic, while the ticket bodies
 * are realistic enough to drive a live Gemini classification when the user opts in.
 */

const APPROVERS: Record<GateId, string> = {
  gate1: "Priya Raman · App Owner, Digital Channels",
  gate2: "Marcus Oyelaran · Enterprise Architect / Hana Sato · InfoSec",
  gate3: "Dana Whitfield · Tech Lead / Leo Mensah · Security Champion",
  gate4: "CAB-204 · Change Advisory Board",
  shellGate: "Dev on call · Sam Ferreira",
};

export const SCENARIOS: ScenarioDefinition[] = [
  {
    id: "scenario-a",
    label: "New Customer Portal",
    shortLabel: "A · New App",
    changeType: "NEW_APP",
    headline: "Build a self-service customer portal with SSO and payment history",
    description:
      "The full governance path. All four HITL gates fire, the deep-agent review drafts ADR-0042, and the delegated coding subgraph ships a verified PR.",
    expectedPath: "Triage → Gate 1 → ADR + Gap Report → Gate 2 → Commit ADR → Coding → Gate 3 → Evidence → Gate 4",
    accent: "mint",
    input: {
      ticketId: "PRT-2184",
      title: "Customer portal v1 — SSO, invoices and payment history",
      requester: "Priya Raman",
      businessUnit: "Digital Channels",
      targetRepo: "kirin/customer-portal",
      body: [
        "Customers currently phone support to see invoices and payment history.",
        "We need a self-service portal: OIDC SSO against the corporate IdP, invoice download,",
        "payment history, and profile management with masked card details.",
        "Expected 40k monthly active users at launch. Target: a new Next.js service",
        "deployed to the shared EKS cluster behind the existing API gateway.",
      ].join(" "),
    },
    classification: {
      classifiedChangeType: "NEW_APP",
      riskTier: "CRITICAL",
      riskTriggers: {
        touchesPiiOrRegulatedData: true,
        modifiesAuthOrAccessControl: true,
        introducesExternalIntegration: true,
        altersCoreInfrastructureOrSchema: true,
      },
    },
    features: { scopeEscalation: false, shellGate: false, selfHealing: true },
    governance: {
      productLine: "Digital Channels",
      piiSystems: ["Kirin Billing", "Customer Identity", "PCI-vault v2"],
      approvers: { ...APPROVERS },
    },
  },
  {
    id: "scenario-b",
    label: "Invoice UI Formatting Fix",
    shortLabel: "B · Fast-Track",
    changeType: "BUG_FIX",
    headline: "Currency symbol overlaps the invoice total on mobile",
    description:
      "Triage finds zero risk triggers, so Node 2 and Gate 2 are skipped entirely. The coding subgraph, Gate 3 and Gate 4 still run — the adversarial check that keeps fast-track honest.",
    expectedPath: "Triage → Gate 1 → ⚡ Skip ADR/Gate 2 → Coding → Gate 3 → Evidence → Gate 4",
    accent: "sun",
    input: {
      ticketId: "PRT-2291",
      title: "Invoice total wraps and the currency glyph overlaps at 320px",
      requester: "Tomas Lind",
      businessUnit: "Billing Experience",
      targetRepo: "kirin/invoice-web",
      body: [
        "On a Pixel 6 in portrait the EUR currency symbol collides with the invoice total",
        "whenever the amount exceeds four digits. Reproduced on invoice detail and the",
        "PDF preview tab. Purely presentational — no data, auth or schema changes.",
      ].join(" "),
    },
    classification: {
      classifiedChangeType: "BUG_FIX",
      riskTier: "LOW",
      riskTriggers: {
        touchesPiiOrRegulatedData: false,
        modifiesAuthOrAccessControl: false,
        introducesExternalIntegration: false,
        altersCoreInfrastructureOrSchema: false,
      },
    },
    features: { scopeEscalation: false, shellGate: false, selfHealing: true },
    governance: {
      productLine: "Billing Experience",
      piiSystems: ["Kirin Billing"],
      approvers: { ...APPROVERS },
    },
  },
  {
    id: "scenario-c",
    label: "Disguised Auth Bug Fix",
    shortLabel: "C · Escalation",
    changeType: "BUG_FIX",
    headline: "“Trivial” logout loop fix that quietly edits auth middleware",
    description:
      "Triage classifies a LOW bug fix and fast-tracks it. Inside the coding subgraph ScopeGuard spots an edit to authMiddleware.ts plus a new external webhook and escalates back to Node 2 for a retroactive ADR and Gate 2 InfoSec review.",
    expectedPath: "Triage → Gate 1 → ⚡ Coding → ScopeGuard ESCALATION → ADR → Gate 2 → Coding → Gate 3 → Gate 4",
    accent: "clay",
    input: {
      ticketId: "PRT-2307",
      title: "Users get logged out immediately after login (intermittent)",
      requester: "Ana Duarte",
      businessUnit: "Identity Support",
      targetRepo: "kirin/customer-portal",
      body: [
        "Roughly 3% of logins bounce straight back to the login screen.",
        "Looks like a cookie TTL race in the session layer. Probably a one-line fix.",
        "Note from the reporter: they also want login failures pushed to the SIEM",
        "collector so the incidents team stops asking for exports.",
      ].join(" "),
    },
    classification: {
      classifiedChangeType: "BUG_FIX",
      riskTier: "LOW",
      riskTriggers: {
        touchesPiiOrRegulatedData: false,
        modifiesAuthOrAccessControl: false,
        introducesExternalIntegration: false,
        altersCoreInfrastructureOrSchema: false,
      },
    },
    features: { scopeEscalation: true, shellGate: false, selfHealing: true },
    governance: {
      productLine: "Customer Identity",
      piiSystems: ["Customer Identity", "SIEM Collector"],
      approvers: { ...APPROVERS },
    },
  },
  {
    id: "scenario-d",
    label: "Prisma Schema Migration",
    shortLabel: "D · Nested Shell",
    changeType: "ENHANCEMENT",
    headline: "Add invoice line-item discounts with a Prisma migration",
    description:
      "An enhancement with schema risk. Mid-subgraph, LangSmith Sandboxes intercepts `npx prisma migrate dev` and raises a nested ShellGate interrupt() before the migration runs and the self-healing test loop completes.",
    expectedPath: "Triage → Gate 1 → ADR + Gap Report → Gate 2 → Commit ADR → Coding → ShellGate interrupt() → Gate 3 → Gate 4",
    accent: "plum",
    input: {
      ticketId: "PRT-2318",
      title: "Support per-line discounts on invoices (schema + UI)",
      requester: "Wen Zhao",
      businessUnit: "Revenue Ops",
      targetRepo: "kirin/billing-api",
      body: [
        "Sales negotiates per-line discounts that we cannot represent today, so finance",
        "reconciles in spreadsheets. Add a discount_bps column to invoice_line_items with",
        "a Prisma migration, recompute totals in the billing service, and surface the",
        "discount in the invoice summary endpoint. Existing rows must default to 0 bps.",
      ].join(" "),
    },
    classification: {
      classifiedChangeType: "ENHANCEMENT",
      riskTier: "HIGH",
      riskTriggers: {
        touchesPiiOrRegulatedData: true,
        modifiesAuthOrAccessControl: false,
        introducesExternalIntegration: false,
        altersCoreInfrastructureOrSchema: true,
      },
    },
    features: { scopeEscalation: false, shellGate: true, selfHealing: true },
    governance: {
      productLine: "Revenue Operations",
      piiSystems: ["Kirin Billing", "Finance Warehouse"],
      approvers: { ...APPROVERS },
    },
  },
];

export const SCENARIOS_BY_ID = new Map(SCENARIOS.map((s) => [s.id, s]));

/** A custom ticket always starts in the full governance path until the classifier says otherwise. */
export function buildCustomScenario(input: {
  ticketId: string;
  title: string;
  body: string;
  requester: string;
  businessUnit: string;
  targetRepo: string;
}): ScenarioDefinition {
  const haystack = `${input.title} ${input.body}`.toLowerCase();
  const triggers = {
    touchesPiiOrRegulatedData: /(pii|customer|email|payment|invoice|address|gdpr|pci)/.test(haystack),
    modifiesAuthOrAccessControl: /(auth|login|session|token|role|permission|oauth|sso|saml)/.test(haystack),
    introducesExternalIntegration: /(webhook|integration|third-party|partner|api call|sso|saml|stripe)/.test(haystack),
    altersCoreInfrastructureOrSchema: /(migrat|schema|prisma|database|terraform|cluster|kubernetes|infra)/.test(haystack),
  };
  const triggerCount = Object.values(triggers).filter(Boolean).length;
  const changeType = /(new app|new service|new portal|greenfield|launch)/.test(haystack)
    ? "NEW_APP"
    : /(hotfix|sev1|sev-1|outage|incident)/.test(haystack)
      ? "EMERGENCY_HOTFIX"
      : /(feature|enhance|add support|support for)/.test(haystack)
        ? "ENHANCEMENT"
        : "BUG_FIX";
  const riskTier = triggerCount >= 3 ? "CRITICAL" : triggerCount === 2 ? "HIGH" : triggerCount === 1 ? "MEDIUM" : "LOW";
  return {
    id: "scenario-custom",
    label: input.title.length > 42 ? `${input.title.slice(0, 42)}…` : input.title || "Custom Jira ticket",
    shortLabel: "Custom",
    changeType,
    headline: input.title || "Custom Jira ticket",
    description:
      "Your own Jira ticket, classified by the same Zod schema. Risk triggers are inferred from the ticket text and confirmed at Gate 1.",
    expectedPath: "Path is resolved live by the Node 1 classifier, then confirmed at Gate 1.",
    accent: "mint",
    input,
    classification: {
      classifiedChangeType: changeType,
      riskTier,
      riskTriggers: triggers,
    },
    features: {
      scopeEscalation: triggers.modifiesAuthOrAccessControl && changeType === "BUG_FIX",
      shellGate: triggers.altersCoreInfrastructureOrSchema,
      selfHealing: true,
    },
    governance: {
      productLine: input.businessUnit || "Unassigned",
      piiSystems: triggers.touchesPiiOrRegulatedData ? ["Kirin Billing"] : [],
      approvers: { ...APPROVERS },
    },
    custom: true,
  };
}

/** Whether a scenario's triggers force the full governance track. */
export function requiresFullGovernance(triggers: ScenarioDefinition["classification"]["riskTriggers"]): boolean {
  return Object.values(triggers).some(Boolean);
}
