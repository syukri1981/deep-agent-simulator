# Remediation Plan — RATIH Architecture Review

```
Version:    20261130T221204Z
Status:     draft — awaiting human plan approval before Stage 3
Supersedes: none
Type:       change plan / mini-ADR (workflow stage 2)
Source:     docs/change-requests/20261130T221204Z-cr-architecture-review.md
Domain:     tool-harness (primary) · infra · identity · office/experience
Size:       L overall — decomposed into 8 CRs below, all ≤ M individually
Risk:       medium (touches the harness security boundary)
Rollback:   per-CR; all changes are code/config, no destructive migration
```

---

## 1. Problem restated in domain terms

The **tool-harness** bounded context is the system's only path to external effects, and its central security claim — *a bot cannot reach anything a human did not approve* — rests on a single hostname predicate in `adapters/http.ts`. That predicate does not understand IPv6, does not survive a redirect, and can be disabled by an environment variable with no production guard. Meanwhile the **infra** context has no CI, so none of this is caught automatically, and the repo's own verification documents have already drifted from reality.

**Explicit non-goals.** Not in scope: redesigning the approval model (it is sound), changing the registry (sound), multi-tenancy, UI redesign, dependency upgrades, or the deferred pending-walkthrough items the README already tracks.

## 2. Options considered

### Option A — "Patch the predicate" (S)
Add IPv6 range checks to `isPrivateOrLocalHost`.

- **Gains:** smallest possible diff; fixes the most visible hole.
- **Gives up:** leaves F2 (redirects) and F3 (env bypass) untouched. The predicate remains a *string test* when the real question is *"what address will we actually connect to?"* Fails again at the next address family or encoding.

### Option B — "Validate the resolved address, not the string" (M) — **chosen**
Resolve the hostname first, reject if any resolved address is private, connect to the validated IP; disable automatic redirects and re-validate each hop; gate the private-network escape hatch behind a non-production check.

- **Gains:** closes all three findings with one coherent rule; the rule is a pure function over `(hostname, addresses) → allow|deny` and therefore unit-testable without network access — which is exactly what F4/F5 say is missing.
- **Gives up:** adds a DNS lookup per request (~1–20 ms) and introduces DNS-rebinding exposure between resolve and connect, which must be handled by pinning the resolved IP for the actual connection rather than resolving twice. Slightly more code than Option A.

### Option C — "Egress proxy / network policy" (L)
Run `http.*` through a dedicated egress proxy with a network-level allowlist.

- **Gains:** the strongest guarantee; guard cannot be bypassed by application bugs.
- **Gives up:** an entire new infrastructure component, new failure modes, new secrets, a new thing to monitor — for a tool that a human must approve anyway. Violates the "every abstraction must justify its complexity" rule at this stage. Revisit if the harness ever runs unattended.

**Why B now:** it is the smallest option that fixes the *class* of bug rather than one instance, and its core is a pure function that makes the existing test gap closable.

## 3. Touch-map

| Area | Files | Tables | Flags | Docs |
| --- | --- | --- | --- | --- |
| HTTP guard (CR-2) | `src/lib/tooling/adapters/http.ts`, **new** `src/lib/tooling/net-guard.ts` | — | `TOOL_HTTP_ALLOW_PRIVATE` (add `NODE_ENV` guard) | `.env.example`, README §harness, `/guide` |
| Loader (CR-3) | `scripts/register-app-loader.mjs` | — | — | `docs/AI_CONTEXT.md` §5 |
| Tests (CR-4) | **new** `tests/tooling-guard.test.mjs`, `tests/approval-token.test.mjs`, `tests/csrf.test.mjs`, `tests/orchestrator-transitions.test.mjs` | — | — | README verification table |
| CI (CR-1) | **new** `.github/workflows/verify.yml` | — | — | README §Verification, PR template |
| Rate limit (CR-5) | `src/app/auth-actions.ts`, `src/app/employee/actions.ts`, **new** `src/lib/rate-limit.ts` | — | **new** `TRUSTED_PROXY_HOPS` | `.env.example` |
| Env docs (CR-6) | `.env.example` | — | 14 keys | README §Configuration |
| Hygiene (CR-7) | `next.config.ts`, `package.json`, `src/db/index.ts`, `drizzle.config.ts`, `src/app/api/tool-approvals/[requestId]/route.ts`, `OfficeLayoutEditor.tsx` | — | — | README §known findings |
| Headers (CR-8) | `next.config.ts` | — | — | — |

**No schema migrations in any CR.** No append-only table is touched by an UPDATE/DELETE path. No change to `src/proxy.ts`, approval crypto, or the deny-list without the XL gate described in §6.

## 4. CR breakdown

Each is independently mergeable and independently revertible. Order matters only where stated.

### CR-1 — CI verification pipeline · **S** · risk low
`.github/workflows/verify.yml`: `npm ci --ignore-scripts` → `typecheck` → `lint` → `test` → `build` → `db:migrate` on `file:/tmp/ci.db` → `radof-tool health` with `DATABASE_URL` set. Node 20 **and** 22 matrix — this is what surfaces F14's runtime gap instead of assuming it away.

**Acceptance:** a red test fails the workflow; the workflow summary prints the route count so drift is visible in the check itself. *Verify:* open a throwaway PR with a failing assertion.
**Rollback:** delete the file.

### CR-2 — Harness network guard · **XL (security-critical)** · risk high
Prerequisite: **CR-1 merged** (so the new tests are enforced).

1. New `src/lib/tooling/net-guard.ts` exporting a pure `classifyAddress(ip: string)` covering IPv4 private/reserved **and** IPv6 (`::1`, `::ffff:0:0/96` mapped IPv4, `fc00::/7` ULA, `fe80::/10` link-local, `::` unspecified, `ff00::/8` multicast) plus `assertPublicUrl(url, resolvedAddresses)`.
2. `adapters/http.ts` resolves once (`dns.lookup(host, { all: true })`), denies if **any** address classifies private (fail closed), and pins the resolved address for the request so a second resolution cannot rebind.
3. `redirect: "manual"`; re-validate each `Location` hop, cap at 3, reject cross-origin hops by default.
4. `TOOL_HTTP_ALLOW_PRIVATE` honoured only when `NODE_ENV !== "production"`, mirroring `isAuthDisabled()` in `session-rules.ts`.

**Acceptance:** table-driven tests for every address family and encoding (`2130706433`, `0177.0.0.1`, `127.1`, `[::ffff:7f00:1]`, `[fd00::1]`, `[fe80::1]`, `[::]`, `[ff02::1]`) all deny; a mocked 302 to a private host denies; the flag is inert under `NODE_ENV=production`. *Verify:* `npm test` + one manual approved `http.browse` against `http://[::ffff:127.0.0.1]/` returning a refusal.
**Rollback:** revert the PR — no persisted state.

### CR-3 — Loader resolves relative specifiers · **S** · risk low
Extend the `resolve` hook in `scripts/register-app-loader.mjs` so relative specifiers get the same suffix probe as `@/` (resolve against `context.parentURL`). Prerequisite for CR-4.

**Acceptance:** `import("@/lib/tooling/registry")` succeeds under the loader and lists 17 tools; `npm test` still green.
**Rollback:** revert — tests that depended on it will fail loudly rather than silently.

### CR-4 — Security-critical unit tests · **M** · risk low
With CR-3 in place, test the modules currently at zero coverage: approval-token sign/verify (expiry, audience mismatch, tamper, malformed), CSRF (mint/verify/expiry/forged), orchestrator transition rules and idempotency replay, and the CR-2 guard.

**Acceptance:** ≥ 25 new assertions; each test names the failure mode it guards. Deliberately **no** test touches the DB (keeps CI fast and dependency-free).
**Rollback:** revert.

### CR-5 — Rate-limit correctness · **M** · risk medium
Extract `src/lib/rate-limit.ts` with an explicit `keyFor(request, trustedHops)`; add `TRUSTED_PROXY_HOPS` (default `0` ⇒ use the socket address, ignore `X-Forwarded-For`). Replace both call sites. Bound the map before insertion.

**Acceptance:** spoofing `X-Forwarded-For` with `TRUSTED_PROXY_HOPS=0` does not create new buckets; map size stays ≤ cap under a burst of unique keys.
**Rollback:** revert (no persisted state). Note: in-memory limits reset on deploy — acceptable at single-workspace scale, and worth stating in the code comment so nobody expects otherwise.

### CR-6 — `.env.example` completeness · **S** · risk low
Document the 14 missing variables with generation instructions; state the fail-closed/allow-all default of `TOOL_CLI_ALLOWLIST` explicitly (and see CR-6b, `cli.run` default posture, filed separately as M because flipping the default changes behaviour).

**Acceptance:** `comm -23 <code env keys> <example env keys>` is empty, and CI asserts it.

### CR-7 — Hygiene bundle · **S** · risk low
`DEV_ALLOWED_ORIGINS` replaces the ngrok literal (F13); `engines: { node: ">=20" }` (F14); unify the DB filename to `ratih.db` (F15); rename or delete `recordDecisionAudit` → verify no behaviour change (F16); remove the stray `// //TODO::` (F16); make `radof-tool health` distinguish "unconfigured" from "disabled" (F19).

**Acceptance:** all six checks in `docs/AI_CONTEXT.md` §6 pass; `radof-tool health` without `DATABASE_URL` prints a distinct reason.
**Rollback:** revert; none of these change behaviour except the filename default (documented).

### CR-8 — Security headers · **S** · risk low
Add `headers()` in `next.config.ts`: `X-Frame-Options: DENY` (or `frame-ancestors 'none'`), `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, HSTS in production, and a report-only CSP first (report-until-clean, then enforce) because the 3D/Mermaid/Markdown surfaces will need `unsafe-inline` scrutiny.

**Acceptance:** curl headers on `/login`; `/guide` and `/` still render (report-only first, so this is a non-event).
**Rollback:** revert — one config block.

## 5. Risk register

| # | Failure mode | Detector |
| --- | --- | --- |
| 1 | CR-2 breaks legitimate harness calls (DNS pinning mishandles SNI/vhost or HTTPS) | CI guard tests + one manual approved `http.browse` against a known public URL in the PR evidence; rollback is a revert |
| 2 | CR-5 locks out legitimate users behind a proxy when `TRUSTED_PROXY_HOPS` is misconfigured | Default of `0` is the safe, working case (single workspace, direct deploy); docs state the compose/proxy case explicitly |
| 3 | CR-8 CSP breaks the 3D office or Mermaid rendering | Report-only deployment; `/audit` + `/ai-calls` for error spikes; `/guide` and `/` smoke checks in the PR |
| 4 | CR-3 loader change makes an existing test resolve a *different* file silently | Suite must go 22 → 22+ with no assertion changes; any test whose imports shift is called out in the PR |
| 5 | Adding CI surfaces pre-existing failures that block all PRs | CR-1 lands first and alone; if it is red, the workflow starts with `continue-on-error` on the failing job, and the red job becomes its own CR — never weaken an assertion to get green |

## 6. Gates (workflow §1, P1/P2)

- **CR-1, CR-3, CR-4, CR-6, CR-7, CR-8** — M or below, single human approval.
- **CR-2** — touches the harness security boundary and `adapters/http.ts`, which is in the workflow's mandatory-security-review list. **Two human approvals + a written ADR** at `docs/adr/<stamp>-adr-0001-harness-network-guard.md` (this also closes F18 by starting the directory with real content).
- **CR-5** — touches auth-adjacent code; one approval plus a stated proxy-topology decision from the operator.
- **No agent merges any of these.** This plan is `Status: draft` until a human approves it.

## 7. Verification plan (stage 4, from a clean checkout)

```bash
git clone <repo> && cd ratih && git checkout <pr-branch>
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test                       # expect ≥ 22 + new assertions
npm run build                  # record the route count; must equal the README claim
DATABASE_URL=file:/tmp/cr-check.db npm run db:migrate
DATABASE_URL=file:/tmp/cr-check.db npm run radof-tool -- health
```

Plus per-CR evidence as listed in §4, pasted into the PR template's "Verification evidence" block.

## 8. Scorecard deltas this plan should move

| Metric (workflow §7) | Now | After this plan |
| --- | --- | --- |
| Verification pass rate (first run) | unknown — unmeasured by hand | measurable via CR-1 |
| Escaped security defects | 3 open (F1/F2/F3) | 0 open, regression-guarded |
| Tests covering security-critical modules | 0 of 6 | 6 of 6 |
| Documentation drift | 3 stale counts in README | asserted by CI |

---

**Approval required before implementation.** Reply on the CR with `approved (CR-n)` per item, or request changes to the plan. Per P1, no branch is cut and no code is written until this block carries an approver.
