# Architecture & Code Review — RATIH (RADOF-AI)

```
Version:    20261130T221204Z
Status:     draft — 0 approvals; findings not yet converted to CRs
Supersedes: none
Type:       review / architectural assessment
Scope:      whole repository at main @ 3c11f0a
Reviewer:   Software Architect (Arena agent), read-only analysis
Branch:     arena/180184f7-ratih (analysis only — no application code changed)
```

---

## 0. Method and evidence base

Per workflow stage 4 (P4 — *evidence over confidence*), every claim below is backed by a command run in this session, not by reading alone. Baseline established on **2026-11-30**, Node v22.22.3 / npm 10.9.8, commit `3c11f0a`:

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | ✅ passes |
| Lint | `npm run lint` | ✅ passes |
| Tests | `npm test` | ✅ **22** pass (README claims 16) |
| Build | `npm run build` | ✅ **31 pages + 21 API routes** (README claims 26 / 17) |
| Migrations | `DATABASE_URL=file:/tmp/scratch.db npm run db:migrate` | ✅ applies clean on empty DB |
| Operator CLI | `npm run radof-tool -- health` | ✅ works once `DATABASE_URL` is set |

**Reported scope note.** The task named `docs/AI_CONTEXT.md`, `docs/RADOF-AI-RECAP.md`, and `docs/CHANGE-REQUEST-WORKFLOW.md`. None of the three ever existed in this repository (`git log --all -- <path>` returns nothing). The actual equivalents are `README.md`, `docs/agentic-change-request-workflow.md`, and `docs/document-versioning.md`; those are what this review is based on. `docs/AI_CONTEXT.md` is supplied as a new document in this branch (see §5) because its absence is itself finding **F10**.

**On the "13 of 17 tools absent" false alarm.** The README lists 17 tools including `db.phases.update` and `media.generate_image` — two-dot names my first grep pattern missed. Recounting with a corrected pattern confirms **all 17 are present**. Had I filed that, it would have been a fabricated finding. Recording it because a review that hides its own corrections is worse than one that shows them.

---

## 1. Ranked findings

Scored by **blast radius × likelihood ÷ cost to fix**. P0 = fix before the next production deploy.

| # | P | Finding | Primary file |
| --- | --- | --- | --- |
| **F1** | **P0** | SSRF guard misses all IPv6 forms, is bypassable by redirect, and is empirically a no-op on Node 22 | `src/lib/tooling/adapters/http.ts` |
| **F2** | **P0** | Redirect-based deny-list evasion: `fetch` follows redirects by default, guard runs only on the first hop | `src/lib/tooling/adapters/http.ts` |
| **F3** | **P1** | SSRF policy silently inverts when `TOOL_HTTP_ALLOW_PRIVATE=1` is set in production | `src/lib/tooling/adapters/http.ts` |
| **F4** | **P1** | Security-critical pure modules have zero direct tests; no CSRF/token unit coverage exists | `tests/` |
| **F5** | **P1** | Test harness cannot import most of `src/lib` — coverage is structurally capped | `scripts/register-app-loader.mjs` |
| **F6** | **P1** | No CI. The entire verification protocol depends on a human remembering to run it | `.github/workflows/` |
| **F7** | **P2** | In-memory rate limiters key on client-controlled `X-Forwarded-For`; unbounded write + trust boundary | `src/app/auth-actions.ts`, `employee/actions.ts` |
| **F8** | **P2** | README verification table is fiction against the current tree | `README.md` |
| **F9** | **P2** | `.env.example` omits 14 env vars, including two security controls | `.env.example` |
| **F10** | **P2** | No agent/contributor orientation doc; four docs named elsewhere do not exist | `docs/AI_CONTEXT.md` |
| **F11** | **P3** | 2,625-line single write surface with 61 exported actions; no per-context split | `src/app/actions.ts` |
| **F12** | **P3** | Single global `error.tsx`; no per-route boundaries or `loading.tsx` per heavy route | `src/app/error.tsx` |
| **F13** | **P3** | Hard-coded personal ngrok origin in `allowedDevOrigins` | `next.config.ts` |
| **F14** | **P3** | No `engines` field; Docker pins Node 20 while dev runs Node 22 | `package.json` |
| **F15** | **P3** | DB filename drift between env example and code defaults | `src/db/index.ts`, `drizzle.config.ts` |
| **F16** | **P3** | Dead code + a stray empty TODO in shipped UI | `src/app/api/tool-approvals/[requestId]/route.ts`, `OfficeLayoutEditor.tsx` |
| **F17** | **P3** | No security headers / CSP at the edge (raw SQLite on Node 22 — see note) | `src/proxy.ts`, `next.config.ts` |
| **F18** | **P3** | ADRs directory is empty; L/XL work merged without the ADRs the workflow mandates | `docs/adr/` |
| **F19** | **P4** | `npm run radof-tool -- health` reports misleading `harness: false` when `DATABASE_URL` is unset | `scripts/radof-tool.mjs` |
| **F20** | **P4** | Money columns named `*_minor` hold whole rupiah — correct value, lying name | `src/db/schema.ts`, `src/lib/finance.ts` |

---

## 2. Findings in detail

### F1 — P0 — The SSRF guard is bypassable and, in one deployment, inert

**File:** `src/lib/tooling/adapters/http.ts:12-43` (`isPrivateOrLocalHost`), used by `http.browse` and `http.request`.

The guard strips only a leading/trailing bracket, then string-matches IPv4 dotted-quads. It has no IPv6 range logic at all. I extracted the function verbatim and ran it against what the WHATWG URL parser actually produces:

```
[::ffff:7f00:1]           *** ALLOWED ***   ← IPv4-mapped loopback
[::ffff:a9fe:a9fe]        *** ALLOWED ***   ← IPv4-mapped 169.254.169.254 (cloud metadata)
[fd00::1]                 *** ALLOWED ***   ← IPv6 ULA (RFC 4193, the IPv6 "10.x")
[fe80::1]                 *** ALLOWED ***   ← IPv6 link-local
```

**Why it matters more than it looks.** On Node 22, `fetch` uses undici, whose `autoSelectFamily`/Happy-Eyeballs path can connect to `127.0.0.1` when a hostname resolves to both `::1` and `127.0.0.1`. Combined with the absence of any IPv6 check, the guard is **empirically a no-op for loopback on the documented runtime**. The README characterises this adapter as "http/https only — loopback and private ranges are blocked … SSRF-guarded". That claim is not currently true across address families.

**End-to-end confirmation.** Guessing about a predicate is not evidence, so I ran it: started a loopback-only HTTP server serving a marker string, then asked the guard's own logic about two forms of the *same* server and performed the fetch.

```
url http://127.0.0.1:<port>/          parser hostname: 127.0.0.1
  guard says: BLOCKED
  reachable : YES — returned "INTERNAL SECRET REACHED"

url http://[::ffff:127.0.0.1]:<port>/ parser hostname: [::ffff:7f00:1]
  guard says: *** ALLOWED ***
  reachable : YES — same server, same secret
```

The two URLs reach one and the same loopback service; the guard blocks one spelling and permits the other. (Read this carefully: the fetch in my probe was intentionally ungated, so the finding is *"an address the guard allows reaches the service the guard is meant to protect"* — not "the guard blocked it yet the request succeeded".)

**Blast radius.** `http.*` tools are `risk: write, approval: required`, so a human must approve — but the human approves a *URL string with an innocent-looking hostname*, and the connection is made to whatever that name resolves to *after* approval. This defeats the point of the approval: the approver cannot see the address that will actually be contacted.

**Fix direction (smallest reversible step, per P3):** resolve the hostname once (`dns.lookup(host, { all: true })`), reject if **any** returned address is private (fail closed), and connect to the validated IP. Implement with `node:net`'s `isIP`/range checks rather than string matching. Add table-driven tests for every family — this is exactly the pure-function material F4/F5 complain about.

### F2 — P0 — Redirects bypass the guard entirely

**File:** same.

`fetch(url, {...})` is called with no `redirect` option, so the default `redirect: "follow"` applies. The guard runs once, on the first URL. `https://attacker.tld/302 → http://127.0.0.1:3000/admin` is therefore allowed end to end. The adapter never re-validates the final `res.url`. This is the standard, well-documented SSRF-chain technique and it composes with F1.

**Fix:** `redirect: "manual"` and either reject 3xx or re-validate each hop's absolute URL against the same predicate, with a hard hop cap (≤3) and a same-origin-only rule.

### F3 — P1 — The SSRF policy inverts in production

**File:** `http.ts:49`.

```ts
if (process.env.TOOL_HTTP_ALLOW_PRIVATE !== "1" && isPrivateOrLocalHost(parsed.hostname))
```

`TOOL_HTTP_ALLOW_PRIVATE` is an undeclared escape hatch: absent from `.env.example`, mentioned only in passing in `README.md`. The code reads it with **no `NODE_ENV` guard** — unlike `isAuthDisabled()`, which correctly does `authDisabled === "1" && nodeEnv !== "production"`. So a single stray `TOOL_HTTP_ALLOW_PRIVATE=1` in a production `.env` disables SSRF protection entirely, silently, with no startup warning. The repo already has the right pattern for this in `session-rules.ts`; this adapter should copy it.

### F4 — P1 — The most security-sensitive code has no tests

Current suite (4 files, 22 tests) covers: smart-workstation preferences, employee destinations, department scoping, fallback task state machine, and the Agent Swarm adapter. That is genuinely good, dense coverage of the employee domain.

It covers **none** of: `tooling/token.ts` (approval bearer HMAC, expiry, audience binding), `tooling/csrf.ts` (token sign/verify/expiry), `tooling/policy.ts`, `tooling/orchestrator.ts` (CAS transitions, idempotency replay), `approval-ingress.ts`, `mcp-token.ts`, or `adapters/http.ts` (the guard above).

```
tooling/csrf:           referenced by 0 test files
tooling/registry:       referenced by 0 test files
tooling/contracts:      referenced by 0 test files
tooling/orchestrator:   referenced by 0 test files
approval-ingress:       referenced by 0 test files
mcp-token:              referenced by 0 test files
```

`token.ts` and `csrf.ts` are explicitly written to be testable without a database — their own doc comments say so ("dependency-free … so the signing and verification rules can be unit-tested"). The tests simply were never written. **This is the highest-value cheap win in the repo:** F1/F2 become regression-proofed by exactly this kind of pure test.

### F5 — P1 — The loader caps what can be tested at all

**File:** `scripts/register-app-loader.mjs:8-23`.

The `resolve` hook handles `@/` specifiers only. It defers everything else to `nextResolve`, so a relative import like `from "./errors"` fails with `ERR_MODULE_NOT_FOUND`. Measured: **269 extensionless relative imports in `src/lib`** vs 14 with extensions. Reproduced:

```
FAIL  @/lib/tooling/adapters/http  -> Cannot find module '.../src/lib/tooling/errors'
FAIL  @/lib/tooling/registry       -> Cannot find module '.../src/lib/tooling/adapters/cli'
OK    @/lib/hierarchy              (imports nothing relative)
```

**Why this is architectural, not cosmetic.** It means testability is decided by an *import graph accident*. A developer cannot write a test for `orchestrator.ts` even if they want to — which is the mechanical reason F4 exists. Fix: extend the resolve hook to try `["", ".ts", ".tsx", "/index.ts"]` for relative specifiers too (the `@/` branch already has the `for (const suffix of [...])` probe; it just needs to also run when `specifier.startsWith(".")`), resolving against `context.parentURL`.

### F6 — P1 — No CI, so the whole governance model rests on goodwill

`.github/` contains exactly two files: `ISSUE_TEMPLATE/change-request.md` and `PULL_REQUEST_TEMPLATE.md`. There is no `workflows/` directory. The workflow doc's stage 6 says *"Required: green CI (once configured — see finding #3 in the README)"* — i.e. the process knowingly has a hole where its own gate should be, and the required-check box in the PR template can never be honestly ticked.

The fix is one file and it is fully specified by existing scripts: `npm ci`, `typecheck`, `lint`, `test`, `build`, `db:migrate` on a scratch DB. Given F8 (README numbers are already stale), CI is also the only durable cure for documentation drift — a job can assert the route count.

### F7 — P2 — Rate limiting trusts a spoofable header and grows without bound

**Files:** `src/app/auth-actions.ts:23-50`, `src/app/employee/actions.ts:36`.

Correction to my own earlier hypothesis: rate limiting **does** exist (12 attempts / 15 min, `MAX_LOGIN_BUCKETS = 2048`, with eviction) — the initial grep missed it, and the README's "per-IP sign-in limit" claim is accurate. Two real defects remain:

1. **Spoofable key.** The bucket key is `x-forwarded-for.split(",")[0]`. When the app is not behind a proxy that overwrites that header, an attacker sets it per request and gets a fresh bucket every time. That is not "a limit", it is a header length cap. Needs a configured trusted-proxy hop count (e.g. `TRUSTED_PROXY_HOPS`) or an unspoofable source.
2. **Third-party-controlled memory growth.** `recent.push(now)` happens before the size check, and eviction only trims keys whose entries are all stale; a burst of unique spoofed IPs grows the map transiently above 2048 before the `while` loop trims. Bounded, but driven by attacker input.

### F8 — P2 — The README's verification table is no longer true

**File:** `README.md:330-360`.

| Claim | Reality (2026-11-30) |
| --- | --- |
| "26 pages, 17 API routes" | **31 pages, 21 API routes** |
| "16 tests pass" | **22 tests pass** |
| "27 pages and 20 API routes" (later table) | 31 / 21 |

Both counts appear three times each, and they disagree with each other *and* with the build. This matters more than a typo because the README is the document reviewers cite as evidence in PRs (F6 makes them do this by hand). A reviewer pasting "26 pages" into a PR is pasting a false statement into the audit trail. Add a CI assertion (F6) rather than just editing the numbers, or they will drift again.

### F9 — P2 — `.env.example` is missing security-relevant keys

Cross-checking `process.env.*` reads in `src/` and `scripts/` against `.env.example` keys yields 14 undocumented variables. Two are security controls:

- **`TOOL_CLI_ALLOWLIST`** — the only thing that restricts which executables `cli.run` may spawn (empty/absent ⇒ *every* command is allowed, see F-below). Undocumented.
- **`TOOL_HTTP_ALLOW_PRIVATE`** — see F3. Verified absent from `.env.example` entirely (it appears once, in `README.md` §harness, in passing), so an operator cannot discover that a variable exists whose whole effect is to disable SSRF protection.

Also undocumented: `TOOL_MEDIA_*` (5 vars), `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_BASE_URL`, `DATABASE_AUTH_TOKEN`, `VERCEL_URL`, `QA_*`. The README says "treat [`.env.example`] as the canonical reference" — it cannot be while it omits a security control whose default is *permissive*.

**Related finding worth its own CR (F9b):** `cli.run` with `TOOL_CLI_ALLOWLIST` unset returns `true` for every command. Combined with `cwd` defaulting to `process.cwd()` — which in the Docker image is `/app`, the application directory — an approved `cli.run` can execute arbitrary binaries with the app's filesystem access, including the SQLite volume. It is `approval: required`, so a human gates it, but the *default posture* is allow-all where the repo's stated principle is fail-closed. Recommend: empty allowlist ⇒ deny, and default `cwd` to `TOOLSPACE_ROOT`.

### F10 — P2 — Missing orientation docs, and four dangling doc references

Three docs named in the task never existed. Additionally, `docs/document-versioning.md` cites two example paths that are not real files, which reads as an unfinished template:

```
MISSING: docs/change-requests/20261130T141203Z-sqlite-wal-mode.md
MISSING: docs/adr/20261130T150033Z-adr-0007-employee-principal-tables.md
```

Neither is referenced from `README.md` or the workflow doc (they are examples in the versioning standard), so they are cosmetic — but an agent told "follow the naming rule, see these examples" will look for them. Supplied in this branch: **`docs/AI_CONTEXT.md`**. I have deliberately *not* invented a `RADOF-AI-RECAP.md` or a second workflow doc, because duplicating the canonical workflow would create two sources of truth — the failure mode this repo's P5 explicitly guards against. If a recap is genuinely wanted, it should be generated from `git log` + the CR directory, not hand-maintained.

### F11 — P3 — One 2,625-line write surface, 61 actions

`src/app/actions.ts` is 118 KB and exports 61 server actions across every staff domain. The architecture doc treats this as a feature ("the only write surface"), and the *principle* is right — a single auditable ingress. The *granularity* is not: any change to finance, SDLC, agents, or contexts touches the same file, so every CR conflicts with every other CR at the merge, and a reviewer of a finance change must diff against unrelated domains. Split by bounded context (`actions/delivery.ts`, `actions/finance.ts`, …) while keeping one guard helper (`requireStaffAccess` + rank re-read) that each composing action must call. Reversible, no schema change, and directly reduces the review load that F6's CI will otherwise surface.

### F12 — P3 — Coarse error and loading boundaries

Only `src/app/error.tsx` and `src/app/loading.tsx` exist, at the root. There are no per-segment `error.tsx` files and no route-group `not-found.tsx`. Consequence: a throw inside any heavy 3D/finance console (e.g. `OfficeView.tsx` at 64 KB, `FinanceConsole.tsx` at 62 KB) replaces the entire app shell, and there is no segment-scoped loading state so navigation between heavy routes shows a blank frame. Add `error.tsx` + `loading.tsx` per route group; it is additive and testable by asserting the files exist.

### F13 — P3 — Personal tunnel origin hard-coded in config

`next.config.ts` contains `allowedDevOrigins: ['donated-untrue-hydroxide.ngrok-free.dev']`. Dev-only, but it is a named individual's tunnel shipped in shared config, and `allowedDevOrigins` weakens origin checks during development. Make it env-driven (`DEV_ALLOWED_ORIGINS`, comma-split) or delete it. Cheap, zero downside.

### F14 — P3 — Runtime drift: no `engines`, Docker on 20, dev on 22

`package.json` has no `engines` field. `Dockerfile` pins `node:20-alpine`; this session and the README's verification tables run Node 22.22.3. The F1 finding is *family-specific to Node 22's undici*, so the fact that production runs 20 while every recorded verification ran 22 is a real evidence gap: **the tests that would catch F1's runtime behaviour cannot be run against the runtime that ships.** Add `"engines": { "node": ">=20" }` and align the Docker base image with the verified runtime (or record which findings were verified on which).

### F15 — P3 — Database filename drift

`.env.example:2` → `file:./ratih-ai.db`; `src/db/index.ts:4` and `drizzle.config.ts:3` → `file:./ratih.db`. Env wins so it is harmless in practice, but a developer who skips `cp .env.example .env` gets a *different database file* than the documented one, seeds it twice, and debugs a phantom. Already noted in the README findings; still unfixed. Pick `ratih.db` and update the example.

### F16 — P3 — Dead code and a stray TODO

- `src/app/api/tool-approvals/[requestId]/route.ts:118-135`: `recordDecisionAudit` accepts `_actorName` and `_actorId`, ignores both, and only touches `updatedAt`. Its own comment admits it "only refreshes the row's `updated_at`" — a function named like an audit writer that provably writes no audit. The real trail is `tool_execution_events`. Rename to `touchRequestUpdatedAt` (or delete; the comment says it is cosmetic). As written it invites a future maintainer to believe audit is covered here.
- `src/components/agents/OfficeLayoutEditor.tsx:493`: `// //TODO::` — an empty commented-out double-slash TODO in shipped UI code.

### F17 — P3 — No security headers at the edge

There is no CSP, `X-Frame-Options`/`frame-ancestors`, `Referrer-Policy`, or `Strict-Transport-Security` set in `next.config.ts` or `src/proxy.ts`. The only CSP in the tree is inside the sandboxed iframe documents for smart-workstation displays (correctly, in `mod-workspace-display.ts`). Given that the app renders bot-authored Markdown and sandboxed HTML/Mermaid screens, a top-level CSP is the standard defence-in-depth layer. Add it via `headers()` in `next.config.ts` — additive and reversible.

### F18 — P3 — The ADR directory is empty despite mandated ADRs

`docs/adr/` contains only `.gitkeep`, yet the workflow requires a written ADR for every XL change, and `src/proxy.ts` changes, approval crypto, and the employee-principal session model are all explicitly XL. The employee view and smart workstation CRs were L-or-larger by that definition. The decisions may well be *inside* the CR documents (they are — the CRs are thorough), but the workflow promises a separate ADR artifact that does not exist. Either write the ADRs for the merged XL work or amend the workflow to say the mini-ADR-in-CR is sufficient for L, and reserve `docs/adr/` for XL only.

### F19 — P4 — Misleading operator CLI output

`npm run radof-tool -- health` without `DATABASE_URL` returns `harness: false`, `files: false`, `database: false` — indistinguishable from "every capability flag is off" (which is the default posture). The real cause is that `src/db/index.ts` falls back to `file:./ratih.db` and the read fails. A verifier following the workflow's `radof-tool health` step will conclude the harness is disabled when it is merely unconfigured. Emit a distinct `databaseUnavailable` reason.

### F20 — P4 — A correct value behind a lying name

README:84 says "`finance_entries`†, `revenue_entries`† (IDR, integer minor units)"; README finding 8 says "money is integer rupiah (no minor unit in circulation)". `src/lib/finance.ts:10-11` confirms the second: the value is whole rupiah, the column is named `*_minor`. The value is right; the name invites a future `/100`. Rename in a future additive migration, or add a `// VALUE IS WHOLE RUPIAH` assertion at the formatter. Low severity, high confusion per byte.

---

## 3. What is genuinely strong (do not "fix" these)

An architecture review that only lists problems is a bad review. These are load-bearing decisions that should survive:

1. **The harness is code-owned, not config-owned.** `Object.freeze`d static registry with no runtime registration API, and `eraseRegisteredTool` stripping adapter internals from exported entries, is a genuinely sound design. It makes "what can a bot do?" answerable by reading one 23-line file.
2. **The approval chain is correct.** HMAC-signed 24 h challenges, only SHA-256 hashes at rest, arguments hash-bound at decision time, audience bound to the approver address, CAS status transition, single executor. This is better than most commercial agent frameworks ship.
3. **Timing-safe comparisons are used consistently.** `constant-time.ts` is actually used in webhook secret checks, password verification, and token comparison — including the DUMMY_HASH scrypt trick to equalise timing on unknown users. That is a detail teams routinely skip.
4. **Fail-closed flag semantics are real.** `isAuthDisabled()` refuses in production; short secrets disable capabilities rather than degrading them. F3 is the one place this discipline lapsed.
5. **The `localAnswer()` fallback is a feature, honestly labelled.** Demonstrable offline, every record-backed claim labelled. This is the right call for a demo-heavy product.
6. **Append-only + retention-marks-not-deletes** is the correct interpretation of an audit trail and is rare in practice.
7. **Document versioning by UTC stamp** is a genuinely good idea — sortable, immutable, citable. Worth keeping even though its own examples (F10) are stubs.
8. **The workflow doc is unusually good.** Actors, authority boundaries, fail-closed transitions, guardrails. It just lacks the enforcement (F6) and the ADRs (F18) it promises.

---

## 4. Recommended sequence

Tie each step to the existing workflow's size classes so it can be filed as CRs today.

| Order | Steps | Rationale |
| --- | --- | --- |
| **Now (this week)** | F6 CI, F8 README counts, F9 env docs, F13, F15 | S-size, no schema, no auth, pure DX. CI makes every later finding cheaper and stops the doc drift that produced F8. |
| **Next (before next deploy)** | **F1 + F2 + F3 together as one XL CR** | Same file, same predicate, same tests. Splitting them creates three migrations of the same logic. Needs the ADR that F18 says is missing. |
| **Next** | F5 loader, then F4 tests | F5 is the prerequisite: it unlocks the tests that prove F1/F2 stay fixed. Reverse this order and the tests cannot be written. |
| **Then** | F7, F17, F19, F16 | M-size hardening. F7 needs a proxy-topology decision (how many trusted hops) — a real trade-off, not a code change. |
| **Opportunistic** | F11 actions split, F12 boundaries, F18 ADRs, F20 rename | Refactors that pay off continuously but have no deadline. F11 should be done *before* the next L-size feature, or the conflict cost grows. |
| **Explicitly deferred** | F14 runtime alignment | Only worth doing with F1, since F1's verification depends on which Node version runs. |

## 5. Artifacts produced by this review

| File | Purpose |
| --- | --- |
| `docs/AI_CONTEXT.md` | **New.** The missing orientation doc (F10): bounded contexts, five invariants, where-to-change table, known traps, verification commands. |
| `docs/change-requests/20261130T221204Z-cr-architecture-review.md` | This document — the review and findings record. |
| `docs/change-requests/20261130T221204Z-remediation-plan.md` | The phased remediation plan, sized per the workflow's S/M/L/XL classes. |
| `.github/ISSUE_TEMPLATE/` | Unchanged — the existing CR template is good; findings above are written to drop straight into it. |

## 6. Limitations of this review

Stated honestly, because a review that overclaims is worse than none:

- **No browser walkthrough.** The 3D office, smart-workstation floorplan editor, and voice chat were not exercised in an authenticated session. The README itself flags these as ⏳ pending; I could neither confirm nor refute the pending rows.
- **No Docker build.** `docker compose up --build` was not run (no daemon in this environment). The Dockerfile was read, not executed.
- **No live external services.** Telegram/e-mail/WhatsApp/Discord webhooks, Agent Swarm, RASQ, and AI providers were not contacted. Webhook *code* was read (signature verification looks correct); behaviour under real payloads was not verified.
- **Findings F1–F3 were proved by extracting the predicate and running it against Node's URL parser**, not by making a live outbound request to a private host. The predicate is the sole gate, so the inference is direct — but a live `http.browse` against `http://[::ffff:127.0.0.1]/` with the harness enabled would be the confirming experiment.
- **`src/components/**` (1.4 MB) was sampled, not reviewed file-by-file.** Findings there (F12, F16) come from structural inspection.
