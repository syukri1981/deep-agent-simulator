import type {
  AdrDraft,
  DiffArtifact,
  GapFinding,
  RiskTriggers,
  ScenarioDefinition,
  SdlcGraphState,
  TocItem,
  VerificationEvidence,
} from "./types";

/**
 * Deterministic content bank for simulation mode.
 *
 * Every string a reviewer sees — reasoning, diffs, ADR prose, SAST output, evidence packs —
 * is generated here from the scenario + accumulated state. The functions are pure so the
 * same checkpoint always replays byte-identically, which is what makes time travel honest.
 */

export interface ScenarioContent {
  designSummary: string;
  designPoints: string[];
  adrContext: string;
  adrDecision: string;
  adrAlternatives: Array<{ title: string; pros: string; cons: string; rejectedWhy: string }>;
  adrConsequences: string[];
  adrControls: string[];
  findings: GapFinding[];
  repoFiles: Array<{ path: string; note: string; ast: string }>;
  contextSummary: string;
  diffFiles: Array<{ path: string; patch: string; language: string }>;
  patchedFiles: Array<{ path: string; patch: string }>;
  failureOutput: string;
  failureReason: string;
  testFile: string;
  saasFindings: string[];
  todos: TocItem[];
  changerequest: { shortDescription: string; implementationPlan: string; backoutPlan: string; window: string };
  reviewerNotes: Record<string, string>;
}

function contentA(s: ScenarioDefinition): ScenarioContent {
  return {
    designSummary:
      "A new Next.js customer portal deployed as a third service on the existing EKS cluster, using OIDC against the corporate IdP and a server-side BFF to the billing API.",
    designPoints: [
      "Next.js 16 App Router · Node runtime · deployed to namespace `portal` on the shared EKS cluster",
      "OIDC authorization-code + PKCE against the corporate IdP; no local password store",
      "BFF session cookie: HttpOnly, Secure, SameSite=Lax, 15-minute access token rotation",
      "Invoice + payment reads proxied through the existing billing API — the portal owns no PII at rest",
      "Card data never leaves the PCI vault; the portal only renders provider-issued masked tokens",
    ],
    adrContext:
      "Customers cannot self-serve invoices or payment history; support handles ~1,800 requests/month. The business wants a portal with SSO at 40k MAU, which introduces new PII surfaces, a new auth boundary and a new internet-facing deployment.",
    adrDecision:
      "Build `kirin/customer-portal` as a Next.js BFF that authenticates exclusively through the corporate OIDC IdP, stores no regulated data at rest, and reads billing data through the existing billing API behind the platform gateway. Deploy to the shared EKS cluster in the `portal` namespace with WAF, mTLS to the billing API and structured audit logging shipped to the SIEM.",
    adrAlternatives: [
      {
        title: "Extend the legacy Rails monolith with a portal controller",
        pros: "No new deployment surface; reuses existing session handling.",
        cons: "Couples a 12-year-old monolith to a new internet-facing surface; session model is cookie-only with no PKCE support.",
        rejectedWhy: "Security review requires OIDC+PKCE and an isolated blast radius for an internet-facing surface.",
      },
      {
        title: "Buy a hosted customer-portal SaaS",
        pros: "Fastest time to market; vendor carries the compliance attestations.",
        cons: "Vendor requires a nightly PII export to their tenant; egress cost at 40k MAU exceeds build cost by year two.",
        rejectedWhy: "Nightly PII export violates the data-minimisation control (DP-07) and expands the regulated estate.",
      },
      {
        title: "Server-side rendered portal served from the billing API",
        pros: "Single service to operate.",
        cons: "Billing API would need to grow a UI tier, doubling its attack surface and stretching its SLO.",
        rejectedWhy: "Billing API is a PCI-scoped system; adding a UI tier widens PCI scope with no offsetting benefit.",
      },
    ],
    adrConsequences: [
      "One additional internet-facing service to patch, monitor and rate-limit",
      "BFF adds ~35 ms p95 to invoice reads through an extra hop",
      "Requires SIEM onboarding of four new event classes before launch",
      "Card masking must be re-verified on every PCI-scoped provider upgrade",
    ],
    adrControls: [
      "DP-07 Data minimisation — no regulated fields persisted; billing API is the system of record",
      "AC-04 Step-up authentication for payment-method changes",
      "SC-12 Secrets in AWS Secrets Manager via IRSA; no static credentials in the image",
      "SC-19 WAF managed rules + rate limiting at the gateway",
      "AU-06 Structured audit events for every invoice and payment read",
      "IR-03 Portal availability SLO 99.9% with a documented degradation mode",
    ],
    findings: [
      {
        id: "GAP-01",
        agent: "Privacy",
        severity: "BLOCKER",
        control: "DP-07 Data minimisation",
        finding: "The draft portal design caches invoice PDFs in a browser-friendly CDN bucket, persisting regulated billing records outside the system of record.",
        remediation: "Stream PDFs from the billing API with a 60-second signed URL; no CDN persistence.",
        status: "open",
      },
      {
        id: "GAP-02",
        agent: "Security",
        severity: "HIGH",
        control: "AC-04 Step-up authentication",
        finding: "Payment-method changes are planned behind the same session as read-only browsing, so a stolen 15-minute token can mutate billing details.",
        remediation: "Require re-authentication with a max_age=300 OIDC claim before any payment mutation.",
        status: "open",
      },
      {
        id: "GAP-03",
        agent: "Security",
        severity: "MEDIUM",
        control: "SC-19 Input validation",
        finding: "Invoice IDs are accepted as raw path segments with no format constraint, inviting IDOR probing.",
        remediation: "Validate invoice and payment identifiers with a Zod UUID schema at the BFF boundary.",
        status: "open",
      },
      {
        id: "GAP-04",
        agent: "Infra",
        severity: "MEDIUM",
        control: "IR-03 Availability",
        finding: "The portal shares the billing API's node pool, so a portal traffic spike can starve the billing SLO.",
        remediation: "Dedicate a `portal` node group with a PodDisruptionBudget and cluster-autoscaler headroom.",
        status: "open",
      },
      {
        id: "GAP-05",
        agent: "Privacy",
        severity: "LOW",
        control: "AU-06 Audit trail",
        finding: "Audit events are planned as unstructured console logs which the SIEM cannot parse reliably.",
        remediation: "Emit structured JSON audit events with a shared schema and a stable correlation id.",
        status: "open",
      },
    ],
    repoFiles: [
      { path: "src/app/(portal)/invoices/[id]/page.tsx", note: "invoice detail route, currently a server component reading JSON fixtures", ast: "ServerComponent → fetchInvoice → InvoiceTable" },
      { path: "src/lib/billing/client.ts", note: "billing API client with bearer injection from a module-level token", ast: "class BillingClient → getInvoice, listPayments" },
      { path: "src/lib/auth/session.ts", note: "session helpers already exported by the identity SDK", ast: "getSession, requireSession → OIDC claims" },
      { path: "src/middleware.ts", note: "currently only sets security headers", ast: "middleware → headers, no auth guard" },
      { path: "package.json", note: "next 16.4, react 19.2; no oidc client dependency yet", ast: "deps: next, react, zod, undici" },
      { path: "infra/portal/deployment.yaml", note: "copied from the billing API chart, shares its node pool", ast: "Deployment → 3 replicas, nodeSelector: pool=shared" },
    ],
    contextSummary:
      "6 files · 2 route handlers · 1 auth boundary · 0 existing migration contexts. The billing client holds a module-level token that must become per-request, and middleware.ts is the natural guard point for the OIDC session.",
    diffFiles: [
      {
        path: "src/app/(portal)/invoices/[id]/page.tsx",
        language: "typescript",
        patch: [
          "@@ -1,18 +1,31 @@",
          "-import { fetchInvoice } from \"@/lib/billing/client\";",
          "+import { notFound } from \"next/navigation\";",
          "+import { z } from \"zod\";",
          "+import { billing } from \"@/lib/billing/client\";",
          "+import { requireSession } from \"@/lib/auth/session\";",
          "+import { InvoiceTable } from \"@/components/invoice-table\";",
          "+",
          "+const InvoiceId = z.string().uuid();",
          " ",
          " export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {",
          "-  const { id } = await params;",
          "-  const invoice = await fetchInvoice(id);",
          "-  return <pre>{JSON.stringify(invoice, null, 2)}</pre>;",
          "+  const session = await requireSession({ stepUpMaxAgeSeconds: 900 });",
          "+  const parsed = InvoiceId.safeParse((await params).id);",
          "+  if (!parsed.success) notFound();",
          "+",
          "+  // Streamed from the billing API; never persisted outside the system of record (GAP-01).",
          "+  const invoice = await billing.getInvoice(parsed.data, { subject: session.subject });",
          "+  return <InvoiceTable invoice={invoice} viewer={session.claims} />;",
          " }",
        ].join("\n"),
      },
      {
        path: "src/lib/billing/client.ts",
        language: "typescript",
        patch: [
          "@@ -1,22 +1,34 @@",
          "-let token: string | null = null;",
          "-export async function fetchInvoice(id: string) {",
          "-  return request(`/invoices/${id}`, { headers: { authorization: `Bearer ${token}` } });",
          "-}",
          "+import { z } from \"zod\";",
          "+",
          "+const BillingConfig = z.object({",
          "+  baseUrl: z.string().url(),",
          "+  timeoutMs: z.number().int().positive().default(4_000),",
          "+});",
          "+",
          "+type BillingRequest = { subject: string; stepUpAsserted?: boolean };",
          "+",
          "+class BillingClient {",
          "+  constructor(private readonly config: z.infer<typeof BillingConfig>) {}",
          "+",
          "+  /** Per-request bearer minted from the caller's OIDC subject — no module-level token. */",
          "+  async getInvoice(id: string, req: BillingRequest) {",
          "+    const token = await mintScopedToken(req.subject, [\"billing.invoice.read\"]);",
          "+    const res = await fetch(`${this.config.baseUrl}/invoices/${id}`, {",
          "+      headers: { authorization: `Bearer ${token}`, accept: \"application/pdf+json\" },",
          "+      signal: AbortSignal.timeout(this.config.timeoutMs),",
          "+    });",
          "+    if (res.status === 404) return null;",
          "+    if (!res.ok) throw new BillingError(res.status, await res.text());",
          "+    return Invoice.parse(await res.json());",
          "+  }",
          "+}",
          "+",
          "+export const billing = new BillingClient(BillingConfig.parse(process.env));",
        ].join("\n"),
      },
      {
        path: "src/middleware.ts",
        language: "typescript",
        patch: [
          "@@ -1,9 +1,24 @@",
          " import { NextResponse, type NextRequest } from \"next/server\";",
          "+import { getSession } from \"@/lib/auth/session\";",
          " ",
          "-export function middleware(_req: NextRequest) {",
          "-  return NextResponse.next();",
          "+const PUBLIC = [/^\\/health$/, /^\\/login$/];",
          "+",
          "+export async function middleware(req: NextRequest) {",
          "+  const res = NextResponse.next();",
          "+  res.headers.set(\"x-frame-options\", \"DENY\");",
          "+  res.headers.set(\"x-content-type-options\", \"nosniff\");",
          "+",
          "+  if (PUBLIC.some((p) => p.test(req.nextUrl.pathname))) return res;",
          "+  const session = await getSession(req);",
          "+  if (!session) return NextResponse.redirect(new URL(\"/login\", req.url));",
          "+  if (req.nextUrl.pathname.startsWith(\"/payments\")) {",
          "+    // GAP-02: payment mutations require a fresh authentication event.",
          "+    if (!session.stepUpSatisfied(300)) return NextResponse.redirect(new URL(\"/reauth\", req.url));",
          "+  }",
          "+  return res;",
          " }",
        ].join("\n"),
      },
      {
        path: "src/app/(portal)/invoices/[id]/page.test.tsx",
        language: "typescript",
        patch: [
          "@@ -0,0 +1,34 @@",
          "+import { describe, expect, it, vi } from \"vitest\";",
          "+import { render, screen } from \"@testing-library/react\";",
          "+import InvoicePage from \"./page\";",
          "+",
          "+vi.mock(\"@/lib/auth/session\", () => ({",
          "+  requireSession: vi.fn(async () => ({ subject: \"user-1\", claims: {}, stepUpSatisfied: () => true })),",
          "+}));",
          "+vi.mock(\"@/lib/billing/client\", () => ({",
          "+  billing: { getInvoice: vi.fn(async () => sampleInvoice) },",
          "+}));",
          "+",
          "+describe(\"InvoicePage\", () => {",
          "+  it(\"renders the masked invoice for an authenticated subject\", async () => {",
          "+    render(await InvoicePage({ params: Promise.resolve({ id: VALID_UUID }) }));",
          "+    expect(screen.getByRole(\"table\")).toBeInTheDocument();",
          "+    expect(screen.getByText(/\\*\\*\\*\\* 4242/)).toBeVisible();",
          "+  });",
          "+",
          "+  it(\"404s on a non-UUID invoice id (GAP-03)\", async () => {",
          "+    await expect(InvoicePage({ params: Promise.resolve({ id: \"../admin\" }) })).rejects.toThrow();",
          "+  });",
          "+});",
        ].join("\n"),
      },
    ],
    patchedFiles: [
      {
        path: "scripts/find-invoice.ts",
        patch: [
          "@@ -6,9 +6,15 @@",
          " import { z } from \"zod\";",
          "+import { requireSession } from \"@/lib/auth/session\";",
          " ",
          "-const id = process.argv[2];",
          "-const invoice = await billing.getInvoice(id, { subject: legacyTokenSubject() });",
          "+const InvoiceId = z.string().uuid();",
          "+const parsed = InvoiceId.safeParse(process.argv[2]);",
          "+if (!parsed.success) {",
          "+  console.error(\"usage: find-invoice <uuid>\");",
          "+  process.exit(64);",
          "+}",
          "+const { subject } = await requireSession();",
          "+const invoice = await billing.getInvoice(parsed.data, { subject });",
        ].join("\n"),
      },
    ],
    failureReason:
      "CI lint rejected an implicit any: `const invoice = await billing.getInvoice(...)` in scripts/find-invoice.ts is inferred as any because the billing client's new Invoice type is only exported conditionally.",
    failureOutput: [
      "RUN  v3.2.4  /workspace/customer-portal",
      " ❯ scripts/find-invoice.ts (2 tests | 1 failed) 41ms",
      "   × validates the invoice id before calling the billing API",
      "     → expected 64, received 1",
      "",
      "Test Files  1 failed (1)",
      "      Tests  1 failed | 1 passed (2)",
      "   Duration  1.42s",
      "",
      "ESLint: 1 problem (1 error, 0 warnings)",
      "  scripts/find-invoice.ts:11:19  error  Unsafe argument of type `any` assigned to a parameter of type `BillingRequest`  @typescript-eslint/no-unsafe-argument",
      "",
      "SAST  semgrep v1.96 · 214 rules · typescript",
      "  ✗ js.lang.security.audit.detect-unvalidated-input (line 9) — argument flows into an outbound request",
      "",
      "exit code 1 · sandbox run sbx_7c21fb",
    ].join("\n"),
    testFile: [
      "import { describe, expect, it } from \"vitest\";",
      "import { execFileSync } from \"node:child_process\";",
      "",
      "describe(\"find-invoice\", () => {",
      "  it(\"validates the invoice id before calling the billing API\", () => {",
      "    expect(() => execFileSync(\"tsx\", [\"scripts/find-invoice.ts\", \"../admin\"])).toThrow(/64/);",
      "  });",
      "});",
    ].join("\n"),
    saasFindings: [
      "js.lang.security.audit.detect-unvalidated-input — no violations in src/ after GAP-03 remediation",
      "ts.react.dangerously-set-inner-html — 0 hits (InvoiceTable uses text nodes only)",
      "js.jwt.hardcoded-secret — 0 hits; tokens minted per request via IRSA-bound signer",
      "ts.next.missing-auth-middleware — cleared: middleware.ts now guards every non-public route",
    ],
    todos: [
      { id: "t1", label: "Read ADR-0042 + gap report and derive acceptance criteria", owner: "orchestrator", status: "done" },
      { id: "t2", label: "Map invoice/payment surface and auth boundaries", owner: "repoExplorer", status: "done" },
      { id: "t3", label: "Replace module-level billing token with per-request minting", owner: "implementationCoder", status: "in_progress" },
      { id: "t4", label: "Enforce OIDC session + step-up in middleware (GAP-02)", owner: "implementationCoder", status: "todo" },
      { id: "t5", label: "Add Zod invoice-id validation (GAP-03)", owner: "implementationCoder", status: "todo" },
      { id: "t6", label: "Persist no invoice PDFs outside the billing API (GAP-01)", owner: "implementationCoder", status: "todo" },
      { id: "t7", label: "Run unit + lint + SAST in LangSmith Sandbox", owner: "verifier", status: "todo" },
      { id: "t8", label: "Confirm no out-of-scope files touched", owner: "scopeGuard", status: "todo" },
    ],
    changerequest: {
      shortDescription: "Launch customer self-service portal (OIDC SSO, invoices, payment history) on EKS",
      implementationPlan:
        "1) Merge PR #482 behind the `portal_enabled` flag. 2) Apply the portal Helm release to namespace `portal` with 0 replicas. 3) Flip the flag for internal staff. 4) Ramp 5% → 25% → 100% of customers over 48h watching portal 5xx and billing p95.",
      backoutPlan:
        "Set `portal_enabled=0` (instant, no deploy). If infrastructure is implicated, `helm rollback portal` to the previous revision; no schema or data migration is involved, so rollback is lossless.",
      window: "2026-12-18 02:00–04:00 UTC (lowest billing traffic, change freeze ends 2026-12-17)",
    },
    reviewerNotes: {
      gate1: "Path confirmed. Portal is CRITICAL: PII, auth, integration and infra all in scope.",
      gate2: "GAP-01 and GAP-02 must be closed in code before Gate 3; the rest can land as follow-ups.",
      gate3: "Diff is scoped to the ADR. SAST clean, step-up enforced. Merge approved.",
      gate4: "Evidence pack complete and trace is immutable. Approved for the 02:00 UTC window.",
    },
  };
}

function contentB(s: ScenarioDefinition): ScenarioContent {
  return {
    designSummary:
      "A presentational-only change: make the invoice total row wrap safely and keep the currency glyph on the same baseline at narrow viewports.",
    designPoints: [
      "Scope is limited to `InvoiceTotal` styling and one snapshot test",
      "No dependency, schema, auth or network change — zero risk triggers at triage",
      "Layout fix uses logical CSS properties so RTL locales inherit the fix",
      "Feature-flagged only by the CSS layer; no runtime flag required",
    ],
    adrContext:
      "Fast-track path: triage found no PII, auth, integration or infra trigger, so no ADR is authored or committed for this change.",
    adrDecision: "Fast-track — no ADR required. Design intent recorded in the PR body and the Gate 3 review record.",
    adrAlternatives: [],
    adrConsequences: [
      "Patch is reversible by reverting one commit",
      "No operational or compliance surface changes",
    ],
    adrControls: ["Visual regression snapshot guards the fix", "No data or auth code is touched"],
    findings: [
      {
        id: "GAP-B1",
        agent: "Privacy",
        severity: "LOW",
        control: "DP-07 Data minimisation",
        finding: "No privacy surface implicated — the change only reflows rendered text.",
        remediation: "None required.",
        status: "accepted",
      },
      {
        id: "GAP-B2",
        agent: "Security",
        severity: "LOW",
        control: "SC-19 Input validation",
        finding: "No untrusted input handling is added or changed.",
        remediation: "None required.",
        status: "accepted",
      },
    ],
    repoFiles: [
      { path: "src/components/invoice-total.tsx", note: "flex row with a 1ch gutter; number uses tabular-nums", ast: "function InvoiceTotal → <span className=\"amount\">" },
      { path: "src/styles/tokens.css", note: "type scale and spacing tokens", ast: "custom properties only" },
      { path: "src/components/invoice-total.test.tsx", note: "renders snapshot at 320px", ast: "snapshot test" },
    ],
    contextSummary:
      "3 files · 1 presentational component · 0 migrations · 0 network calls. The collision is caused by `white-space: nowrap` on the amount span combined with a fixed 1ch gutter.",
    diffFiles: [
      {
        path: "src/components/invoice-total.tsx",
        language: "tsx",
        patch: [
          "@@ -8,12 +8,20 @@",
          " export function InvoiceTotal({ amount, currency, locale }: InvoiceTotalProps) {",
          "   const formatted = new Intl.NumberFormat(locale, { style: \"currency\", currency }).format(amount);",
          "   return (",
          "-    <div className=\"flex items-center gap-1\">",
          "-      <span className=\"text-lg\">{formatted}</span>",
          "-    </div>",
          "+    <div className=\"flex flex-wrap items-baseline gap-inline-2\">",
          "+      <span className=\"text-lg font-semibold tabular-nums tracking-tight break-words\">",
          "+        {formatted}",
          "+      </span>",
          "+      <span className=\"text-xs text-ink-3\">{currency}</span>",
          "+    </div>",
          "   );",
          " }",
        ].join("\n"),
      },
      {
        path: "src/styles/tokens.css",
        language: "css",
        patch: [
          "@@ -14,6 +14,12 @@",
          "   --space-1: 0.25rem;",
          "   --space-2: 0.5rem;",
          "+  /* Logical spacing so RTL locales inherit the same gutter. */",
          "+  --space-inline-2: 0.5rem;",
          "+  --amount-min-inline: 6ch;",
          " }",
          "+",
          "+@media (max-width: 360px) {",
          "+  :root { --amount-min-inline: 5ch; }",
          "+}",
        ].join("\n"),
      },
      {
        path: "src/components/invoice-total.test.tsx",
        language: "tsx",
        patch: [
          "@@ -1,8 +1,16 @@",
          " import { describe, expect, it } from \"vitest\";",
          " import { render } from \"@testing-library/react\";",
          " import { InvoiceTotal } from \"./invoice-total\";",
          " ",
          "-it(\"renders the total\", () => {",
          "-  expect(render(<InvoiceTotal amount={1284.5} currency=\"EUR\" locale=\"de-DE\" />)).toMatchSnapshot();",
          "+describe(\"InvoiceTotal\", () => {",
          "+  it(\"keeps the currency glyph on the same baseline at 320px\", () => {",
          "+    const { container } = render(",
          "+      <div style={{ width: 320 }}><InvoiceTotal amount={1284.5} currency=\"EUR\" locale=\"de-DE\" /></div>,",
          "+    );",
          "+    const row = container.firstElementChild!;",
          "+    expect(row.className).toContain(\"flex-wrap\");",
          "+    expect(row.className).not.toMatch(/nowrap/);",
          "+    expect(row).toMatchSnapshot();",
          "+  });",
          " });",
        ].join("\n"),
      },
    ],
    patchedFiles: [
      {
        path: "src/components/invoice-total.tsx",
        patch: [
          "@@ -14,4 +14,4 @@",
          "-      <span className=\"text-xs text-ink-3\">{currency}</span>",
          "+      <span className=\"text-xs text-ink-3\" aria-hidden=\"true\">{currency}</span>",
        ].join("\n"),
      },
    ],
    failureReason:
      "The snapshot test fails because the currency span is now aria-hidden, so the accessible name assertion no longer finds \"EUR\".",
    failureOutput: [
      "RUN  v3.2.4  /workspace/invoice-web",
      " ❯ src/components/invoice-total.test.tsx (1 test | 1 failed) 28ms",
      "   × keeps the currency glyph on the same baseline at 320px",
      "     → Unable to find an accessible element with the role \"text\" and name \"EUR\"",
      "",
      " ❯ src/components/invoice-total.test.tsx:14:5",
      "     12|   const row = container.firstElementChild!;",
      "     13|   expect(row.className).toContain(\"flex-wrap\");",
      "     14|   expect(screen.getByText(\"EUR\")).toBeVisible();",
      "",
      "Test Files  1 failed (1) · Tests  1 failed (1) · Duration 0.91s",
      "",
      "ESLint: 0 problems",
      "SAST  semgrep v1.96 · 214 rules · typescript",
      "  ✓ no findings",
      "",
      "exit code 1 · sandbox run sbx_55a9de",
    ].join("\n"),
    testFile: [
      "import { describe, expect, it } from \"vitest\";",
      "import { render, screen } from \"@testing-library/react\";",
      "import { InvoiceTotal } from \"./invoice-total\";",
      "",
      "describe(\"InvoiceTotal\", () => {",
      "  it(\"keeps the currency code readable to assistive tech\", () => {",
      "    render(<InvoiceTotal amount={1284.5} currency=\"EUR\" locale=\"de-DE\" />);",
      "    expect(screen.getByText(\"EUR\")).toBeVisible();",
      "  });",
      "});",
    ].join("\n"),
    saasFindings: [
      "ts.react.dangerously-set-inner-html — 0 hits",
      "css.no-untrusted-url — 0 hits",
      "ts.i18n.hardcoded-string — 1 advisory (currency code is a data value, not UI copy)",
    ],
    todos: [
      { id: "t1", label: "Fast-track: no ADR. Read ticket + acceptance criteria", owner: "orchestrator", status: "done" },
      { id: "t2", label: "Locate the total row and confirm the overlap cause", owner: "repoExplorer", status: "done" },
      { id: "t3", label: "Apply logical-property wrap fix to invoice-total", owner: "implementationCoder", status: "in_progress" },
      { id: "t4", label: "Add 320px regression test", owner: "implementationCoder", status: "todo" },
      { id: "t5", label: "Run unit + lint + SAST", owner: "verifier", status: "todo" },
      { id: "t6", label: "Confirm no out-of-scope files touched", owner: "scopeGuard", status: "todo" },
    ],
    changerequest: {
      shortDescription: "Fix invoice total currency overlap at ≤320px viewports",
      implementationPlan: "Merge PR #488 (CSS + component only). No deploy flag; ships with the next nightly frontend build.",
      backoutPlan: "Revert PR #488. Presentational only — no data or state to reconcile.",
      window: "2026-12-12 09:00–10:00 UTC (standard frontend release train)",
    },
    reviewerNotes: {
      gate1: "Fast-track confirmed — zero risk triggers. Proceed straight to coding.",
      gate2: "Not required on the fast-track path.",
      gate3: "Scope is exactly the total row. Snapshot proves the 320px fix. Approved.",
      gate4: "Low-risk presentational change, standard window. Approved.",
    },
  };
}

function contentC(s: ScenarioDefinition): ScenarioContent {
  return {
    designSummary:
      "Retroactive design for the real change: a cookie TTL race fix in the shared session middleware that also introduces a signed SIEM webhook for failed logins.",
    designPoints: [
      "`authMiddleware.ts` TTL comparison moves from `Date.now() - iat < ttl` to an explicit `expiresAt` check",
      "Failure events are emitted as HMAC-signed payloads to the SIEM collector with a 5s timeout and circuit breaker",
      "The webhook carries no PII — subject hashes only, no usernames or emails",
      "Rollback is a single flag: `siem_login_events=0` disables emission without touching the TTL fix",
    ],
    adrContext:
      "The ticket was classified as a LOW bug fix and fast-tracked, but the generated diff touched the auth boundary and added a new outbound integration. ScopeGuard escalated the run back to Node 2 so an ADR and InfoSec review exist before any merge.",
    adrDecision:
      "Fix the session TTL race by comparing an explicit `expiresAt` claim, and ship SIEM login-failure emission behind a signed, non-PII webhook guarded by a circuit breaker and a 20 events/minute per-tenant budget.",
    adrAlternatives: [
      {
        title: "Widen the cookie TTL to 60 minutes",
        pros: "One-line change, no middleware restructure.",
        cons: "Masks the race instead of fixing it; widens the window for a stolen session.",
        rejectedWhy: "InfoSec will not accept a security regression to paper over a correctness bug.",
      },
      {
        title: "Have the SIEM pull login failures from application logs",
        pros: "No new outbound integration; consumes existing structured logs.",
        cons: "Log pipeline lag is 4–11 minutes, which fails the incident team's 60-second detection SLO.",
        rejectedWhy: "Retained as the fallback if the webhook's error budget is exhausted; does not meet the SLO.",
      },
    ],
    adrConsequences: [
      "Auth middleware gains a dependency on the SIEM emitter, mitigated by the circuit breaker",
      "New secret (`SIEM_HMAC_KEY`) rotates every 90 days",
      "Failed logins are now visible to the SIEM team — a deliberate, reviewed data flow",
      "Escalation adds ~14 minutes to the change lead time",
    ],
    adrControls: [
      "AC-04 Session integrity — explicit expiresAt comparison, constant-time equality",
      "AU-06 Audit — HMAC-SHA256 signed SIEM events, replay-protected with a monotonic nonce",
      "SC-19 Egress — allow-listed SIEM host, 5s timeout, circuit breaker after 3 failures",
      "DP-07 Minimisation — subject hash only; usernames and emails are never transmitted",
    ],
    findings: [
      {
        id: "GAP-C1",
        agent: "Security",
        severity: "BLOCKER",
        control: "AC-04 Session integrity",
        finding: "The generated TTL fix compares timestamps with `==` on a stringified claim, so a forged claim can bypass expiry.",
        remediation: "Parse the claim as a number and use a constant-time comparison against a monotonic clock.",
        status: "open",
      },
      {
        id: "GAP-C2",
        agent: "Security",
        severity: "HIGH",
        control: "SC-19 Egress",
        finding: "The new SIEM webhook fires before the session is rejected, letting an attacker amplify traffic by replaying expired cookies.",
        remediation: "Emit after rejection with a per-IP token bucket and a 20 events/minute per-tenant cap.",
        status: "open",
      },
      {
        id: "GAP-C3",
        agent: "Privacy",
        severity: "HIGH",
        control: "DP-07 Data minimisation",
        finding: "The first draft included the attempted username in the SIEM payload, exporting identifiers to a second system.",
        remediation: "Send a salted subject hash only; document the salt rotation alongside the HMAC key.",
        status: "open",
      },
      {
        id: "GAP-C4",
        agent: "Infra",
        severity: "MEDIUM",
        control: "IR-03 Availability",
        finding: "A synchronous SIEM call on the login path couples login latency to SIEM availability.",
        remediation: "Fire-and-forget with a bounded queue and a circuit breaker; never block the request.",
        status: "open",
      },
    ],
    repoFiles: [
      { path: "src/lib/auth/authMiddleware.ts", note: "cookie TTL compare; the racy line is 41", ast: "verifySession → parseCookie → compareTtl" },
      { path: "src/lib/auth/session-store.ts", note: "Redis-backed session store with a 900s TTL", ast: "SessionStore.get/set → ioredis" },
      { path: "src/lib/telemetry/emit.ts", note: "existing structured emitter used by the audit service", ast: "emitEvent → sink registry" },
      { path: "src/app/api/login/route.ts", note: "login handler where failures are detected", ast: "POST → authenticate → setCookie" },
      { path: "src/lib/config.ts", note: "env schema (zod) — must learn the new SIEM keys", ast: "ConfigSchema.parse(process.env)" },
    ],
    contextSummary:
      "5 files · 2 auth-touching modules · 1 new egress path · 0 migrations. `authMiddleware.ts` is shared by 14 routes, so any change there is auth-critical regardless of ticket labels.",
    diffFiles: [
      {
        path: "src/lib/auth/authMiddleware.ts",
        language: "typescript",
        patch: [
          "@@ -36,14 +36,26 @@",
          " export async function verifySession(cookie: string): Promise<Session | null> {",
          "   const parsed = parseCookie(cookie);",
          "   if (!parsed) return null;",
          "-  // Racy: compares against request time, which drifts behind the store.",
          "-  if (Date.now() - Number(parsed.iat) * 1000 > SESSION_TTL_MS) return null;",
          "+",
          "+  // Compare the absolute expiry claim, not a derived age (PRT-2307 root cause).",
          "+  const expiresAt = Number(parsed.expiresAt);",
          "+  if (!Number.isFinite(expiresAt) || !constantTimeExpired(expiresAt)) {",
          "+    await emitLoginFailure({ reason: \"expired\", subjectHash: hashSubject(parsed.sub) });",
          "+    return null;",
          "+  }",
          "   return store.get(parsed.sid);",
          " }",
        ].join("\n"),
      },
      {
        path: "src/lib/telemetry/siem-emitter.ts",
        language: "typescript",
        patch: [
          "@@ -0,0 +1,46 @@",
          "+import { createHmac, randomUUID } from \"node:crypto\";",
          "+import { loadConfig } from \"@/lib/config\";",
          "+",
          "+const BREAKER = { failures: 0, openUntil: 0 };",
          "+const BUCKET = new Map<string, number[]>();",
          "+const MAX_PER_MINUTE = 20;",
          "+",
          "+/** HMAC-signed SIEM login-failure event. Subject is a salted hash — never an identifier. */",
          "+export async function emitLoginFailure(event: { reason: string; subjectHash: string }) {",
          "+  if (Date.now() < BREAKER.openUntil) return;",
          "+  if (!takeToken(event.subjectHash)) return;",
          "+",
          "+  const body = JSON.stringify({ type: \"auth.login.failure\", ...event, nonce: randomUUID(), at: Date.now() });",
          "+  const signature = createHmac(\"sha256\", loadConfig().siemHmacKey).update(body).digest(\"hex\");",
          "+",
          "+  try {",
          "+    await fetch(loadConfig().siemUrl, {",
          "+      method: \"POST\", body,",
          "+      headers: { \"content-type\": \"application/json\", \"x-signature\": signature },",
          "+      signal: AbortSignal.timeout(5_000),",
          "+    });",
          "+    BREAKER.failures = 0;",
          "+  } catch {",
          "+    BREAKER.failures += 1;",
          "+    if (BREAKER.failures >= 3) BREAKER.openUntil = Date.now() + 30_000;",
          "+  }",
          "+}",
        ].join("\n"),
      },
      {
        path: "src/lib/config.ts",
        language: "typescript",
        patch: [
          "@@ -12,6 +12,9 @@",
          " export const ConfigSchema = z.object({",
          "   REDIS_URL: z.string().url(),",
          "   SESSION_TTL_MS: z.coerce.number().int().positive().default(900_000),",
          "+  SIEM_URL: z.string().url(),",
          "+  SIEM_HMAC_KEY: z.string().min(32),",
          "+  SIEM_SUBJECT_SALT: z.string().min(16),",
          " });",
        ].join("\n"),
      },
      {
        path: "src/lib/telemetry/siem-emitter.test.ts",
        language: "typescript",
        patch: [
          "@@ -0,0 +1,28 @@",
          "+import { describe, expect, it, vi } from \"vitest\";",
          "+import { createHmac } from \"node:crypto\";",
          "+import { emitLoginFailure } from \"./siem-emitter\";",
          "+",
          "+describe(\"emitLoginFailure\", () => {",
          "+  it(\"signs the payload and never sends a raw username\", async () => {",
          "+    const spy = vi.fn(async () => new Response(null, { status: 202 }));",
          "+    vi.stubGlobal(\"fetch\", spy);",
          "+    await emitLoginFailure({ reason: \"expired\", subjectHash: \"sha256:abc\" });",
          "+    const [url, init] = spy.mock.calls[0];",
          "+    expect(url).toBe(loadConfig().siemUrl);",
          "+    expect(init.body).not.toMatch(/ana.duarte/i);",
          "+    const expected = createHmac(\"sha256\", loadConfig().siemHmacKey).update(init.body).digest(\"hex\");",
          "+    expect(init.headers[\"x-signature\"]).toBe(expected);",
          "+  });",
          "+});",
        ].join("\n"),
      },
    ],
    patchedFiles: [
      {
        path: "src/lib/auth/authMiddleware.ts",
        patch: [
          "@@ -40,9 +40,12 @@",
          "-  const parsed = parseCookie(cookie);",
          "+  const parsed = parseCookie(cookie);",
          "   if (!parsed) return null;",
          "-  const expiresAt = Number(parsed.expiresAt);",
          "-  if (!Number.isFinite(expiresAt) || !constantTimeExpired(expiresAt)) {",
          "+  // GAP-C1: reject non-numeric claims before comparing, then compare in constant time.",
          "+  const rawExpiry = parsed.expiresAt;",
          "+  const expiresAt = typeof rawExpiry === \"string\" ? Number(rawExpiry) : NaN;",
          "+  if (!Number.isSafeInteger(expiresAt) || timingSafeExpired(expiresAt)) {",
          "     await emitLoginFailure({ reason: \"expired\", subjectHash: hashSubject(parsed.sub) });",
        ].join("\n"),
      },
      {
        path: "src/lib/telemetry/siem-emitter.ts",
        patch: [
          "@@ -20,7 +20,9 @@",
          "-  if (!takeToken(event.subjectHash)) return;",
          "+  // GAP-C2: per-tenant bucket, and never emit before rejection is final.",
          "+  if (!takeToken(event.subjectHash)) return;",
          "+  queueMicrotask(() => void flush()); // GAP-C4: never block the login path",
        ].join("\n"),
      },
    ],
    failureReason:
      "The unit test fails because `hashSubject` is called before `parsed.sub` is validated, throwing on forged cookies instead of returning null.",
    failureOutput: [
      "RUN  v3.2.4  /workspace/customer-portal",
      " ❯ src/lib/auth/authMiddleware.test.ts (9 tests | 1 failed) 67ms",
      "   × returns null for a forged expiresAt claim without throwing",
      "     → TypeError: Cannot read properties of undefined (reading 'length')",
      "",
      " ❯ src/lib/auth/authMiddleware.ts:52:38",
      "     52|     await emitLoginFailure({ reason: \"expired\", subjectHash: hashSubject(parsed.sub) });",
      "",
      "Test Files  1 failed (1) · Tests  1 failed | 8 passed (9) · Duration 2.13s",
      "ESLint: 0 problems",
      "SAST  semgrep v1.96 · 214 rules · typescript",
      "  ⚠ js.jwt.missing-audience-check — advisory on parseCookie (pre-existing)",
      "exit code 1 · sandbox run sbx_a91c02",
    ].join("\n"),
    testFile: [
      "import { describe, expect, it } from \"vitest\";",
      "import { verifySession } from \"./authMiddleware\";",
      "",
      "describe(\"verifySession\", () => {",
      "  it(\"returns null for a forged expiresAt claim without throwing\", async () => {",
      "    const forged = signCookie({ sub: undefined, expiresAt: \"soon\" });",
      "    await expect(verifySession(forged)).resolves.toBeNull();",
      "  });",
      "});",
    ].join("\n"),
    saasFindings: [
      "js.jwt.missing-audience-check — advisory, pre-existing in parseCookie (tracked as SEC-884)",
      "js.request.no-timeout — cleared: SIEM fetch now uses AbortSignal.timeout(5_000)",
      "ts.hardcoded-credential — 0 hits; HMAC key comes from the env schema",
      "js.pii.logging — cleared: only salted subject hashes leave the process",
    ],
    todos: [
      { id: "t1", label: "Fast-track assumptions invalidated — await retroactive ADR", owner: "orchestrator", status: "blocked" },
      { id: "t2", label: "Locate the racy TTL comparison", owner: "repoExplorer", status: "done" },
      { id: "t3", label: "Fix expiresAt comparison with constant-time check", owner: "implementationCoder", status: "in_progress" },
      { id: "t4", label: "Add signed SIEM emitter with breaker + bucket", owner: "implementationCoder", status: "todo" },
      { id: "t5", label: "Remove PII from the SIEM payload (GAP-C3)", owner: "implementationCoder", status: "todo" },
      { id: "t6", label: "Re-verify after ScopeGuard escalation", owner: "verifier", status: "todo" },
    ],
    changerequest: {
      shortDescription: "Fix session TTL race + add signed SIEM login-failure telemetry (escalated)",
      implementationPlan:
        "1) Merge PR #491 (auth + telemetry). 2) Rotate `SIEM_HMAC_KEY` and `SIEM_SUBJECT_SALT` into Secrets Manager. 3) Deploy to canary with `siem_login_events=0`. 4) Enable emission for 5% of tenants, watch login p95 and SIEM acceptance.",
      backoutPlan:
        "Set `siem_login_events=0` (disables emission, keeps the TTL fix). Full revert: roll back the auth deployment revision; sessions remain valid because the cookie format is unchanged.",
      window: "2026-12-15 03:00–05:00 UTC (escalated changes require the security-quiet window)",
    },
    reviewerNotes: {
      gate1: "Tickets like this are exactly why Gate 1 exists. Fast-tracked, pending diff inspection.",
      gate2: "ScopeGuard was right. GAP-C1 and GAP-C3 are blockers; GAP-C2 needs the bucket before merge.",
      gate3: "Constant-time expiry check verified by test. SIEM payload is hash-only. Approved.",
      gate4: "Escalated change with a complete audit trail. Approved for the security-quiet window.",
    },
  };
}

function contentD(s: ScenarioDefinition): ScenarioContent {
  return {
    designSummary:
      "Add `discount_bps` to `invoice_line_items` with a nullable-free Prisma migration, recompute totals server-side, and surface discounts in the invoice summary endpoint.",
    designPoints: [
      "Prisma migration adds `discount_bps INTEGER NOT NULL DEFAULT 0` with a partial index",
      "`billing.recompute.total()` applies basis-point discounts before tax, matching the finance rulebook",
      "Invoice summary endpoint returns a `discount` object only when any line has a non-zero discount",
      "Migration is backwards compatible: the old code path treats a 0 bps discount as absent",
    ],
    adrContext:
      "Per-line discounts cannot be represented today, forcing finance into spreadsheet reconciliation for ~$2.4M/quarter of negotiated revenue. The change alters the billing schema, which is a HIGH-risk classification.",
    adrDecision:
      "Add a non-null `discount_bps` column defaulting to 0 to `invoice_line_items`, apply discounts in the billing total calculator, and expose them through the summary endpoint. Migration is additive and forward-compatible so rollback does not require a data migration.",
    adrAlternatives: [
      {
        title: "Store the discount as a JSON blob on the invoice",
        pros: "No schema migration at all.",
        cons: "Loses relational integrity and makes per-line reporting require JSON path queries.",
        rejectedWhy: "Finance reporting needs indexed per-line access; JSON blobs would force a later migration anyway.",
      },
      {
        title: "Model discounts as separate credit notes",
        pros: "Immutable accounting model that auditors know well.",
        cons: "Doubles invoice volume and breaks the customer's mental model of a single discounted invoice.",
        rejectedWhy: "Product requires in-place per-line discounts; credit notes remain the fallback for post-issue adjustments.",
      },
    ],
    adrConsequences: [
      "One additive migration on the billing database (largest customer-facing datastore)",
      "Totals change for new invoices only — historical invoices keep their frozen totals",
      "Finance dashboards need a follow-up ticket for the new column",
      "Migration must run inside a maintenance window with a verified rollback",
    ],
    adrControls: [
      "SC-12 Secret handling — migration runs with a scoped DBA role, not the app role",
      "AU-06 Audit — `prisma migrate` output archived to the change record",
      "IR-03 Availability — additive, default-valued column keeps deploy and rollback instant",
      "DP-07 Minimisation — discount values are commercial data, not personal data",
    ],
    findings: [
      {
        id: "GAP-D1",
        agent: "Infra",
        severity: "HIGH",
        control: "IR-03 Availability",
        finding: "`prisma migrate dev` defaults to a shadow database and will attempt DDL against production if `DATABASE_URL` leaks from the sandbox.",
        remediation: "Run `prisma migrate deploy` with an explicit `DIRECT_URL`; keep the shadow database disabled in CI.",
        status: "open",
      },
      {
        id: "GAP-D2",
        agent: "Privacy",
        severity: "MEDIUM",
        control: "DP-07 Data minimisation",
        finding: "Discount rationale is free text in the first draft, inviting negotiated terms and names into the invoice row.",
        remediation: "Store only the numeric basis points; rationale lives in the CRM.",
        status: "open",
      },
      {
        id: "GAP-D3",
        agent: "Security",
        severity: "MEDIUM",
        control: "SC-19 Input validation",
        finding: "The summary endpoint accepts `discount_bps` from clients instead of reading it from the database.",
        remediation: "Treat the column as server-authoritative; reject client-supplied discount fields.",
        status: "open",
      },
    ],
    repoFiles: [
      { path: "prisma/schema.prisma", note: "InvoiceLineItem model with amountCents, quantity", ast: "model InvoiceLineItem → Invoice (n:1)" },
      { path: "src/billing/recompute.ts", note: "total = sum(amountCents*qty) → tax → rounding", ast: "recomputeTotals → applyTax → roundHalfEven" },
      { path: "src/app/api/invoices/[id]/summary/route.ts", note: "summary DTO used by the portal", ast: "GET → buildSummary" },
      { path: "prisma/migrations/", note: "34 applied migrations, latest 20261118_add_invoice_currency", ast: "additive migrations only" },
      { path: "src/billing/recompute.test.ts", note: "property-based tests over money amounts", ast: "fast-check arbitraries" },
    ],
    contextSummary:
      "5 files · 1 schema · 34 applied migrations · 1 money-critical module. `recompute.ts` is covered by property tests, so the discount rule must be expressed there rather than in the HTTP layer.",
    diffFiles: [
      {
        path: "prisma/schema.prisma",
        language: "prisma",
        patch: [
          "@@ -44,6 +44,9 @@",
          " model InvoiceLineItem {",
          "   id           String  @id @default(uuid())",
          "   invoiceId    String",
          "   amountCents  Int",
          "   quantity     Int     @default(1)",
          "+  discountBps  Int     @default(0) // basis points, 0–10000",
          "   invoice      Invoice @relation(fields: [invoiceId], references: [id])",
          "+",
          "+  @@index([invoiceId, discountBps])",
          " }",
        ].join("\n"),
      },
      {
        path: "prisma/migrations/20261210_add_invoice_line_discount/migration.sql",
        language: "sql",
        patch: [
          "@@ -0,0 +1,6 @@",
          "+-- Additive, default-valued column: safe for rolling deploy and instant rollback.",
          "+ALTER TABLE \"InvoiceLineItem\"",
          "+  ADD COLUMN \"discountBps\" INTEGER NOT NULL DEFAULT 0;",
          "+",
          "+CREATE INDEX \"InvoiceLineItem_invoiceId_discountBps_idx\"",
          "+  ON \"InvoiceLineItem\" (\"invoiceId\", \"discountBps\");",
        ].join("\n"),
      },
      {
        path: "src/billing/recompute.ts",
        language: "typescript",
        patch: [
          "@@ -18,10 +18,18 @@",
          " export function recomputeTotals(lines: LineInput[]): Totals {",
          "-  const subtotal = lines.reduce((sum, l) => sum + l.amountCents * l.quantity, 0);",
          "+  const subtotal = lines.reduce((sum, l) => sum + applyDiscount(l), 0);",
          "   const tax = applyTax(subtotal, lines);",
          "   return { subtotal, tax, total: roundHalfEven(subtotal + tax) };",
          " }",
          "+",
          "+/** Discounts apply before tax, per the finance rulebook (FIN-RB-11). */",
          "+export function applyDiscount(line: LineInput): number {",
          "+  const bps = clampBps(line.discountBps ?? 0);",
          "+  const gross = line.amountCents * line.quantity;",
          "+  return gross - Math.round((gross * bps) / 10_000);",
          "+}",
          "+",
          "+function clampBps(bps: number): number {",
          "+  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new RangeError(\"discountBps out of range\");",
          "+  return bps;",
          "+}",
        ].join("\n"),
      },
      {
        path: "src/app/api/invoices/[id]/summary/route.ts",
        language: "typescript",
        patch: [
          "@@ -22,6 +22,15 @@",
          "   const summary = await buildSummary(params.id);",
          "-  return NextResponse.json(summary);",
          "+  // GAP-D3: discounts are server-authoritative — never read from the request.",
          "+  const discounts = summary.lines",
          "+    .filter((l) => l.discountBps > 0)",
          "+    .map((l) => ({ lineId: l.id, discountBps: l.discountBps, discountCents: gross(l) - applyDiscount(l) }));",
          "+  return NextResponse.json({",
          "+    ...summary,",
          "+    ...(discounts.length ? { discount: { lineItems: discounts, totalCents: discounts.reduce((s, d) => s + d.discountCents, 0) } } : {}),",
          "+  });",
        ].join("\n"),
      },
    ],
    patchedFiles: [
      {
        path: "src/billing/recompute.test.ts",
        patch: [
          "@@ -31,7 +31,12 @@",
          "   it(\"applies tax after discounts\", () => {",
          "-    const totals = recomputeTotals([{ amountCents: 10_000, quantity: 1, discountBps: 1_500 }]);",
          "-    expect(totals.subtotal).toBe(9_000);",
          "+    const totals = recomputeTotals([{ amountCents: 10_000, quantity: 1, discountBps: 1_500 }]);",
          "+    expect(totals.subtotal).toBe(8_500);",
          "+    // 15% of 10_000 = 1_500 discount → subtotal 8_500, matching FIN-RB-11 worked example.",
          "   });",
        ].join("\n"),
      },
    ],
    failureReason:
      "The property test asserts an invariant that `discountBps` is ignored for negative quantities, but `applyDiscount` multiplies before the discount and produces a positive line for a returned item.",
    failureOutput: [
      "RUN  v3.2.4  /workspace/billing-api",
      " ❯ src/billing/recompute.test.ts (18 tests | 1 failed) 122ms",
      "   × never produces a positive amount for a full return",
      "     → expected -8500 to be <= 0 — property failed after 4 tests",
      "       counterexample: { amountCents: 10000, quantity: -1, discountBps: 1500 }",
      "",
      " ❯ src/billing/recompute.ts:26:10",
      "     26|   return gross - Math.round((gross * bps) / 10_000);",
      "",
      "Test Files  1 failed (1) · Tests  1 failed | 17 passed (18) · Duration 4.02s",
      "ESLint: 0 problems",
      "SAST  semgrep v1.96 · 214 rules · typescript",
      "  ⚠ js.lang.security.audit.raw-sql — advisory on prisma migrate import",
      "exit code 1 · sandbox run sbx_d31e77",
    ].join("\n"),
    testFile: [
      "import { describe, expect, it } from \"vitest\";",
      "import fc from \"fast-check\";",
      "import { recomputeTotals } from \"./recompute\";",
      "",
      "describe(\"recomputeTotals with discounts\", () => {",
      "  it(\"keeps returns non-positive after a discount\", () => {",
      "    fc.assert(fc.property(",
      "      fc.integer({ min: 1, max: 1_000_000 }),",
      "      fc.integer({ min: 0, max: 10_000 }),",
      "      (amountCents, discountBps) => {",
      "        const totals = recomputeTotals([{ amountCents, quantity: -1, discountBps }]);",
      "        expect(totals.subtotal).toBeLessThanOrEqual(0);",
      "      },",
      "    ));",
      "  });",
      "});",
    ].join("\n"),
    saasFindings: [
      "js.lang.security.audit.raw-sql — advisory only; migration SQL is additive with no interpolation",
      "ts.prisma.missing-where — 0 hits in the new query path",
      "js.money.float-arithmetic — cleared: all amounts remain integer cents",
      "ts.api.unvalidated-body — cleared: the summary route ignores request bodies",
    ],
    todos: [
      { id: "t1", label: "Read ADR + gap report; derive migration + totals acceptance criteria", owner: "orchestrator", status: "done" },
      { id: "t2", label: "Map billing schema and money modules", owner: "repoExplorer", status: "done" },
      { id: "t3", label: "Add discountBps to schema + migration", owner: "implementationCoder", status: "done" },
      { id: "t4", label: "Apply discounts before tax in recompute", owner: "implementationCoder", status: "in_progress" },
      { id: "t5", label: "Request developer approval for prisma migrate (ShellGate)", owner: "shellGate", status: "todo" },
      { id: "t6", label: "Run migration + property tests in sandbox", owner: "verifier", status: "todo" },
      { id: "t7", label: "Confirm no out-of-scope files touched", owner: "scopeGuard", status: "todo" },
    ],
    changerequest: {
      shortDescription: "Add per-line invoice discounts (Prisma migration + billing totals + summary API)",
      implementationPlan:
        "1) Merge PR #495. 2) Run `prisma migrate deploy` with the scoped DBA role inside the window. 3) Deploy billing-api behind `discounts_enabled=0`. 4) Enable for Revenue Ops tenants first, then all tenants after 24h of clean totals reconciliation.",
      backoutPlan:
        "Set `discounts_enabled=0`; totals fall back to undiscounted computation. The additive column can be dropped later with a follow-up migration once finance confirms no rows carry discounts.",
      window: "2026-12-20 01:00–03:00 UTC (billing maintenance window, migration included)",
    },
    reviewerNotes: {
      gate1: "Schema risk confirmed HIGH. Full governance path with the migration shell gate.",
      gate2: "GAP-D1 requires `migrate deploy`, not `migrate dev`. Approve once the ShellGate enforces that.",
      gate3: "Property test now covers returns. Migration is additive. Approved.",
      gate4: "Billing schema change with verified rollback. Approved for the maintenance window.",
    },
  };
}

const CONTENT_FACTORIES: Record<string, (s: ScenarioDefinition) => ScenarioContent> = {
  "scenario-a": contentA,
  "scenario-b": contentB,
  "scenario-c": contentC,
  "scenario-d": contentD,
};

/** Custom tickets borrow Scenario A's depth when they trip every trigger, B's when they trip none. */
export function resolveContent(scenario: ScenarioDefinition): ScenarioContent {
  const fixed = CONTENT_FACTORIES[scenario.id];
  if (fixed) return fixed(scenario);
  const triggers = scenario.classification.riskTriggers;
  const count = Object.values(triggers).filter(Boolean).length;
  return count === 0 ? contentB(scenario) : contentA(scenario);
}

/** Builds the initial visualised graph state (channels mirror the Annotation.Root). */
export function buildInitialState(scenario: ScenarioDefinition, runId: string, threadId: string): SdlcGraphState {
  return {
    runId,
    ticket: scenario.input,
    classifiedChangeType: scenario.classification.classifiedChangeType,
    riskTier: scenario.classification.riskTier,
    riskTriggers: { ...scenario.classification.riskTriggers },
    routingDecision: "PENDING",
    escalationReason: null,
    revisionCount: 0,
    gapFindings: [],
    adr: null,
    diff: null,
    verifications: [],
    todos: [],
    approvals: [],
    changeRecord: null,
    vfs: {},
    sandboxCommands: [],
    traceUrl: "",
    threadId,
    createdAt: 0,
    selfHealing: true,
  };
}

/** Renders ADR-0042.md, parameterised by scenario and revision so remediation bumps the doc. */
export function renderAdr(input: {
  scenario: ScenarioDefinition;
  content: ScenarioContent;
  revision: number;
  decision: string;
  approvers: string[];
  exceptionRationale?: string | null;
}): string {
  const { scenario, content, revision, decision, approvers, exceptionRationale } = input;
  const status = decision === "GRANT_EXCEPTION" ? "Accepted with exception" : revision > 1 ? "Accepted" : "Draft";
  const triggers = scenario.classification.riskTriggers;
  const triggerList = Object.entries(triggers)
    .filter(([, on]) => on)
    .map(([key]) => key)
    .join(", ") || "none";

  return [
    `# ADR-0042 — ${scenario.headline}`,
    "",
    `- **Status:** ${status}`,
    `- **Revision:** r${revision}`,
    `- **Ticket:** ${scenario.input.ticketId}`,
    `- **Change type:** ${scenario.classification.classifiedChangeType}`,
    `- **Risk tier:** ${scenario.classification.riskTier}`,
    `- **Risk triggers:** ${triggerList}`,
    `- **Product line:** ${scenario.governance.productLine}`,
    `- **Repository:** ${scenario.input.targetRepo}`,
    `- **Approvers:** ${approvers.join(" · ") || "pending"}`,
    "",
    "## Context",
    "",
    content.adrContext,
    "",
    "## Decision",
    "",
    content.adrDecision,
    "",
    "### Design summary",
    "",
    content.designSummary,
    "",
    ...content.designPoints.map((p) => `- ${p}`),
    "",
    content.adrAlternatives.length ? "## Alternatives considered" : "## Alternatives considered",
    "",
    ...(content.adrAlternatives.length
      ? content.adrAlternatives.flatMap((alt, i) => [
          `### ${i + 1}. ${alt.title}`,
          "",
          `- **Pros:** ${alt.pros}`,
          `- **Cons:** ${alt.cons}`,
          `- **Rejected because:** ${alt.rejectedWhy}`,
          "",
        ])
      : ["Fast-track change — no architectural alternatives were evaluated.", ""]),
    "## Consequences",
    "",
    ...content.adrConsequences.map((c) => `- ${c}`),
    "",
    "## Compliance controls",
    "",
    ...content.adrControls.map((c) => `- ${c}`),
    "",
    ...(exceptionRationale
      ? ["## Accepted exception", "", `> ${exceptionRationale}`, "", "_Risk accepted by InfoSec with the rationale above; follow-up tracked in the change record._", ""]
      : []),
    "## Verification",
    "",
    "| Gate | Reviewer | Outcome |",
    "| ---- | -------- | ------- |",
    "| Gate 1 | App Owner | Path confirmed |",
    "| Gate 2 | Enterprise Architect / InfoSec | " + (decision === "GRANT_EXCEPTION" ? "Exception granted" : "Approved") + " |",
    ...(approvers.length > 2 ? ["| Gate 3 | Tech Lead / Security Champion | pending |"] : []),
    "",
    "---",
    "",
    `_Generated by the DeepAgents architecture reviewer · LangSmith trace \`adr-draft-${scenario.id}-r${revision}\`_`,
  ].join("\n");
}

export function renderGapReport(input: {
  scenario: ScenarioDefinition;
  content: ScenarioContent;
  findings: GapFinding[];
  revision: number;
}): string {
  const { scenario, content, findings, revision } = input;
  const byAgent = (agent: GapFinding["agent"]) => findings.filter((f) => f.agent === agent);
  const severityCounts = findings.reduce<Record<string, number>>((acc, f) => {
    acc[f.severity] = (acc[f.severity] ?? 0) + 1;
    return acc;
  }, {});
  return [
    `# Compliance Gap Report — ${scenario.input.ticketId}`,
    "",
    `**Revision:** r${revision} · **Risk tier:** ${scenario.classification.riskTier} · **Threat model:** STRIDE + control catalogue v4.2`,
    "",
    "## Summary",
    "",
    `${findings.length} findings across ${new Set(findings.map((f) => f.agent)).size} review sub-agents — ` +
      `${severityCounts.BLOCKER ?? 0} blocker, ${severityCounts.HIGH ?? 0} high, ${severityCounts.MEDIUM ?? 0} medium, ${severityCounts.LOW ?? 0} low.`,
    "",
    "| ID | Agent | Severity | Control | Finding | Remediation |",
    "| -- | ----- | -------- | ------- | ------- | ----------- |",
    ...findings.map((f) => `| ${f.id} | ${f.agent} | ${f.severity} | ${f.control} | ${f.finding} | ${f.remediation} |`),
    "",
    ...(["Privacy", "Security", "Infra"] as const).flatMap((agent) => {
      const rows = byAgent(agent);
      if (!rows.length) return [];
      return [
        `## ${agent} sub-agent`,
        "",
        `Ran with ${agent === "Privacy" ? "the data-classification catalogue" : agent === "Security" ? "the STRIDE threat model and SAST ruleset" : "the platform SLO catalogue"} against ${content.repoFiles.length} identified surfaces.`,
        "",
        ...rows.map((f) => `- **${f.id} (${f.severity})** ${f.finding}\n  - _Remediation:_ ${f.remediation}\n  - _Status:_ ${f.status}`),
        "",
      ];
    }),
    `> PII systems in scope: ${scenario.governance.piiSystems.join(", ") || "none identified"}.`,
    "",
    `_Produced by DeepAgents parallel review · parent span \`GapReview-${scenario.input.ticketId}\`_`,
  ].join("\n");
}

export function renderDiff(diff: DiffArtifact, ticket: string): string {
  return [
    `# Scoped code diff — ${ticket}`,
    "",
    `Attempt ${diff.attempt} · ${diff.files.length} files · +${diff.additions} / −${diff.deletions}`,
    "",
    "```diff",
    diff.patch,
    "```",
    "",
    "_Generated by Implementation Coder inside LangSmith Sandbox; every hunk maps to an ADR-0042 control._",
  ].join("\n");
}

export function renderEvidencePack(input: {
  scenario: ScenarioDefinition;
  state: SdlcGraphState;
  verifications: VerificationEvidence[];
  traceUrl: string;
  changeNumber: string;
}): { markdown: string; evidence: Record<string, string> } {
  const { scenario, state, verifications, traceUrl, changeNumber } = input;
  const gateRows = state.approvals.map(
    (a) => `| ${a.gate.toUpperCase()} | ${a.reviewer} | ${a.decision} | ${new Date(a.at).toISOString()} |`,
  );
  const evidence: Record<string, string> = {
    "SDD summary": `${state.classifiedChangeType} · ${state.riskTier} · revision r${state.revisionCount || 1}`,
    "Committed ADR": state.adr?.commitSha ? `ADR-0042.md @ ${state.adr.commitSha.slice(0, 10)}` : "n/a (fast-track)",
    "PR diff SHA": state.diff ? shaFor(state.diff.patch) : "n/a",
    "Gate approvals": `${state.approvals.length} of ${scenario.changeType === "BUG_FIX" && state.routingDecision === "FAST_TRACK" ? 3 : 4}`,
    "Verification": verifications.length ? `${verifications.filter((v) => v.status === "pass").length}/${verifications.length} checks green` : "n/a",
    "LangSmith trace": traceUrl,
  };
  const markdown = [
    `# ServiceNow Change Request — ${changeNumber}`,
    "",
    `**Short description:** ${scenario.headline}`,
    `**Change type:** ${state.classifiedChangeType} · **Risk:** ${state.riskTier} · **Routing:** ${state.routingDecision}`,
    `**Ticket:** ${scenario.input.ticketId} · **Repo:** ${scenario.input.targetRepo}`,
    "",
    "## Evidence pack",
    "",
    "| Evidence | Value |",
    "| -------- | ----- |",
    ...Object.entries(evidence).map(([k, v]) => `| ${k} | ${v} |`),
    "",
    "## Gate approvals",
    "",
    "| Gate | Approver | Decision | When |",
    "| ---- | -------- | -------- | ---- |",
    ...gateRows,
    "",
    "## Verification evidence",
    "",
    ...(verifications.length
      ? verifications.map((v) => `- \`${v.command}\` → **${v.status}** (attempt ${v.attempt}, ${v.durationMs} ms) — ${v.summary}`)
      : ["- Fast-track path; verification ran once inside the coding subgraph."]),
    "",
    "## Immutable audit trace",
    "",
    `Every span in this change is replayable at ${traceUrl}. The trace is retained for 400 days and cannot be edited.`,
    "",
    "_Packaged by the Release Evidence Packager (DeepAgents) from checkpointed LangGraph state._",
  ].join("\n");
  return { markdown, evidence };
}

export function shaFor(content: string): string {
  // Deterministic 40-char hash (FNV-1a ×2) so simulation output is stable without node:crypto.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < content.length; i++) {
    const c = content.charCodeAt(i);
    h1 = (h1 ^ c) * 0x01000193 >>> 0;
    h2 = (h2 + c * 0x9e3779b1) >>> 0;
    h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  }
  const chunk = (seed: number, salt: number) => {
    let x = (seed ^ salt) >>> 0;
    x = (x * 0x85ebca6b) >>> 0;
    x ^= x >>> 13;
    x = (x * 0xc2b2ae35) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    return x.toString(16).padStart(8, "0");
  };
  return [chunk(h1, 1), chunk(h2, 2), chunk(h1, 3), chunk(h2, 4), chunk(h1 ^ h2, 5)].join("");
}

export function countDiffLines(patch: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) additions++;
    else if (line.startsWith("-")) deletions++;
  }
  return { additions, deletions };
}
