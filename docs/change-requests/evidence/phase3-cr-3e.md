# CR-3E — Financial governance: execution evidence

```text
CR:         CR-3E (issue #23; Phase 3 tracking #18)
Plan:       docs/change-requests/20261203T043430Z-cr-phase3-cr-3e-financial-governance-execution-plan.md
            (Status: approved 2026-12-03 — owner GO; §11 recommendations D-E1…D-E10 accepted)
Baseline:   87feef35197d5bb6a545ad4a3b54a1f003ad057f (origin/main at branch point)
Branch:     arena/f4310277-deep-agent-simulator
Written:    2026-12-03 (UTC), after Stage 4 local verification
```

**Status: implemented and locally verified; PR open for the mandatory human security review.**
This file records what was built and what was actually run. Nothing here enables a flag,
authorizes a canary, or approves a release — that gate stays closed (master plan §10.1/§12.12).

## 1. Approval record

Owner approval (2026-12-03, session):

> "Approved. Execute WP-E1 through WP-E5 on this branch, run all Stage 4 verification checks
> cleanly, and open a PR."

Interpretation recorded per the tasking: the approval covers the plan with its §11
recommendations **D-E1…D-E10 as the chosen options (all "recommended" variants accepted)**,
plus the plan's standing binding rulings (exact-literal flags defaulting false and never
enabled; additive-only schema; integer minor-unit IDR; `finance_entries`/`financeAccess`
untouched; `ai_calls` provider columns read-only; no spawn/fetch in `cost/**`; single
3C pause/resume path; foreground never blocked; no compose/Dockerfile/sidecar/worker edits;
21-tool registry frozen; no new deps or outbound calls; promotion server-action only, no UI;
one scratch DB per test file; every commit message carries the `cr-3e` slug and no closing
keyword). Open a PR only — **do not merge**; human security review of the finance-sensitive
diff is mandatory and outstanding.

## 2. §11 decision outcomes (all accepted as recommended)

| Decision | Chosen option | What shipped |
| --- | --- | --- |
| D-E1 granularity | (a) one posting per `ai_calls` row | `agent_cost_postings` unique `posting_key = <call_id>:<method>:p<pricing_id>`; task/run totals derived by query, never stored |
| D-E2 unknown | (a) no posting row | `estimateCost` returns `unknown` (reason `usage_missing`/`pricing_absent`/`pricing_expired`/`pricing_not_yet_active`/`scale`); gap derivable via `ai_calls` LEFT JOIN postings |
| D-E3 budget source | (a) `project_budgets` only | absent row or `budgetMinor = 0` ⇒ no limit (`no_budget`), never a pause; agent/run scopes never limit |
| D-E4 pause path | (a) global pause via 3C | breaker calls `pauseBackgroundTasks()` only (`cost/budget.ts`); control sentinel stays private to `async/tasks.ts` |
| D-E5 pricing expiry | (a) nullable `effectiveTo` = never expires | `findApplicablePricing` reuses `gates/ledger.ts` `isExpired` (inclusive boundary pinned by test); expired/future ⇒ unknown |
| D-E6 budgets gate | (a) budgets flag ANDs master | `costBudgetsEnabled = master === "true" && budgets === "true"` (exact literals) |
| D-E7 promotion surface | (a) server action only | `resumeCostBreakerAction` + `promoteCostPostingAction` in `actions.ts`; boundaries test forbids `"use client"` wiring |
| D-E8 idempotency | (a) marker row inside `agent_cost_postings` | `entry_kind = "promotion"`, `promotes_posting_key` UNIQUE; repeat ⇒ `already_promoted`, exactly one pair |
| D-E9 finance gate | (a) existing `requireStaffAccess()` session mode + `financeAccess().canWrite` (+ `botForView` snapshot) | composed in the promotion action before the core; core re-checks as defence in depth |
| D-E10 audit | (a) `sdlc.cost.*` lines copying the delegation sink pattern | own `setCostAuditSink` seam in `cost/audit.ts` (delegation sink stays delegation-only); events: `posted`, `estimate_unknown`, `breach`, `breaker_open`, `resume_decision`, `resume_applied`, `promoted`, `budget_check_failed` |

## 3. Delivered work packages

| WP | Commit | Contents |
| --- | --- | --- |
| Stage 2 plan | `1105b4f` | 629-line execution plan (planning-only artifact) |
| WP-E1 schema | `1a6e95b` | `model_pricing`, `agent_cost_postings`, three nullable `ai_calls` correlation columns; migration `drizzle/20261203050951_loose_kabuki/`; `tests/sdlc-cost-schema.test.mjs` |
| WP-E2 estimate | `af17095` | `cost/flags.ts`, pure `cost/estimate.ts`, `cost/pricing.ts`; `AiCallAttempt.correlation` pass-through; `.env.example` flags block; `tests/sdlc-cost-estimate.test.mjs` |
| WP-E3 ledger | `baf00b3` | `cost/audit.ts`, `cost/ledger.ts` (post + reconcile sweep), flag-gated hook in `recordAiCall`; `tests/sdlc-cost-ledger.test.mjs` |
| WP-E4 breaker | `abcdb13` | `cost/budget.ts`, resume staff action, ledger budget trigger; `tests/sdlc-cost-budget.test.mjs` |
| WP-E5 promotion | `bde3910` | `cost/promote.ts`, promotion staff action; `tests/sdlc-cost-promotion.test.mjs`, `tests/sdlc-cost-boundaries.test.mjs` |
| docs | (this file, README, plan Status) | evidence + flag rows + Phase 3E README section + plan `Status:` field |

## 4. Stage 4 verification (§8.1 table) — local runs, 2026-12-03

| # | Check | Command | Result |
| --- | --- | --- | --- |
| 1 | Toolchain install | `npm ci --ignore-scripts` | exit 0 |
| 2 | Typecheck | `npm run typecheck` (`tsc --noEmit`) | exit 0 |
| 3 | Lint | `npm run lint` (`eslint .`) | exit 0 |
| 4 | Full test suite | `npm test` (node `--test --test-concurrency=2`) | **368/368 pass, 0 fail**, 58.4 s (includes all 7 new `sdlc-cost-*` files) |
| 5 | Build | `npm run build` | exit 0 (Next.js 16.4.6, all routes emitted) |
| 6 | Start + health | `DATABASE_URL=file:/tmp/cr3e-stage4.db npm start` + curl | `/api/health` → 200 `{"ok":true}`; `/` → 307 `/login`; `/login` → 200 |
| 7 | Generate idempotence | `npm run db:generate` after migration | "No schema changes, nothing to migrate" — no diff, no second migration |
| 8 | Migrate ×2 (scratch) | `DATABASE_URL=file:… npm run db:migrate` twice | both exit 0, "migrations applied successfully" (2nd is a no-op) |
| 9 | Health tool | `npm run radof-tool -- health --json` | exit 0, `"warnings": []` |
| 10 | Delegation QA | `npm run qa:delegation` | exit 0 — `checks: 14, passed: 14, failed: 0` |
| 11 | Skills sync | `npm run skills:sync -- --check` | exit 0 — "Validated 1 skill bundle(s)" |
| 12 | CI verify (20)/(22) | push + PR; run queried by full 40-char SHA | recorded in §7 after the PR run completes (see note) |

Notes: `DATABASE_URL` for runs 6–8 pointed at a `/tmp` scratch so `ratih.db` was never touched;
`git status --porcelain` after runs 7–8 shows only the intended docs edits (no scratch DB,
`-wal`/`-shm`, `tsconfig.tsbuildinfo`, or `toolspace-dev/` ever staged). The PR thread carries
the CI run id and per-step job times for run 12 (branch protection prevents a local
equivalent; `verify` legs are not claimed as locally reproducible — F-3D-4 remains open).

## 5. Flag matrix — both flags off, everywhere, always

| Flag | Default | Documented | Read pattern | Ever set to `true` in this CR? |
| --- | --- | --- | --- | --- |
| `SDLC_MODEL_COST_ENABLED` | `false` | `.env.example` (added in `af17095`, before the first flag read in `baf00b3`), README table + Phase 3E section | exact `=== "true"` (`cost/flags.ts`) | **No** — nowhere, in any environment, including after merge |
| `SDLC_COST_BUDGETS_ENABLED` | `false` | same as above | exact `=== "true"` AND master | **No** |

Proofs: `tests/sdlc-cost-boundaries.test.mjs` (literal reads, `.env.example` `=false` rows,
README rows); `tests/sdlc-env-example.test.mjs` (documented ⇔ `process.env` scan) green in the
full run; no `withEnv` in any test sets either flag to `"true"` outside cost-test processes
(each test file is its own process, `withEnv` restores in `finally`).

## 6. Behavioural proofs (by test)

| §8.5 row | Claim | Proof |
| --- | --- | --- |
| 1 | Provider usage + unexpired price ⇒ exactly one posting | `sdlc-cost-ledger`: hook posts one row with method/confidence labels; `sdlc-cost-schema` unique key rejects duplicates |
| 2 | Missing usage/price ⇒ no row, gap derived | `sdlc-cost-ledger` unknown subtest: no row + `sdlc.cost.estimate_unknown` line; LEFT JOIN derivable |
| 3 | Duplicate key/promotion ⇒ no-op, single-counted | ledger duplicate + pricing-change subtests (totals unchanged); promotion repeat ⇒ `already_promoted`, one finance row + one marker |
| 4 | Budget absent ⇒ no limit, visible gap | `sdlc-cost-budget` D-E3 subtest (`no_budget` at 999,999,999 spend, no pause) |
| 5 | Over budget ⇒ breaker opens; resume only by recorded decision | breach ⇒ `sdlc.cost.breach` + `sdlc.async.paused` control event + `claimTask` → `paused`; resume without reason refused, with reason records `sdlc.cost.resume_decision` **before** `resume_applied`, then claims flow |
| 6 | Append-only | API statement spy (no `update`/`delete` reachable) in ledger + promotion tests; SQL `logQuery` capture across the whole breaker flow; source scan of `cost/**` in boundaries |
| 7 | Crash ⇒ re-derivable | delete posting (test-only), `reconcileCostPostings` recreates exactly once; second sweep no-op |
| 8 | Foreground never blocked | breaker open: `recordAiCall` insert succeeds and `finance_entries` staff write lands while `claimTask` stays `paused` |
| — | Single pause path | boundaries: `pauseBackgroundTasks`/`resumeBackgroundTasks` callers = `async/tasks.ts` + `cost/budget.ts` only; control sentinel referenced only in `async/tasks.ts` (no `tasks.ts` edit in the diff) |
| — | Zero reads when off | `postCostForCall`/`promoteCostPosting` flag-off tests: counting spies observe **zero** DB method calls |

## 7. CI (run 12)

Run `ci` id **47045089152** on the full 40-char SHA
`f6be1c073a9914f2ea1ed2b18d76e69c52683c96` — **conclusion: success** (6/6 jobs).
Queried by full SHA via `GET /actions/runs?head_sha=…`; per-step times from
`GET /actions/runs/47045089152/jobs` (log endpoints are empty from this sandbox):

| Job | Window (UTC) | Key steps (started → completed) |
| --- | --- | --- |
| verify (20) | 05:47:01 → 05:50:08 | `npm ci` 05:47:14→05:47:28; typecheck →05:47:47; lint →05:48:10; skills:sync →05:48:11; template →05:48:13; **npm test →05:49:15 (62 s)**; build →05:50:03 (48 s); scratch migration + operator health →05:50:05 |
| verify (22) | 05:47:00 → 05:50:10 | `npm ci` 05:47:15→05:47:33; typecheck →05:47:52; lint →05:48:15; **npm test →05:49:19 (62 s)**; build →05:50:07; scratch health →05:50:08 |
| sidecar-verify | 05:47:01 → 05:47:40 | pytest / ruff / compileall / no-DB-settings assertions green |
| sandbox-verify | 05:47:00 → 05:47:15 | contract + authentication-primitive verification green |
| sidecar-topology | 05:47:00 → 05:47:41 | image build, isolated start, authenticated container health green |
| sandbox-topology | 05:47:00 → 05:47:43 | profile build + secret-isolation assertions green |

Green PR-head CI is not a claim about `main` (F-3D-4 remains open; `verify` legs are not
asserted as locally reproducible branch-protection requirements).

## 8. Findings

| ID | Finding | Disposition |
| --- | --- | --- |
| F-03E-1 | 3C evidence explicitly says "do not use this as 3E exit evidence"; breaker could not be integrated into a real executor flow (none exists) | Integrated against the callable surface only (`pause`/`resume`/`claimTask`); real-workflow proof waits on 3C's admission/executor WPs |
| F-03E-2 | No launch/admission API exists, so "refuse new launches on breach" has no seam | Not built (out of CR-3E scope); breaker fences `claimTask` only — documented limitation |
| F-03E-3 | Budget scope limited to `project_budgets` (D-E3) | Agent/run budgets have no approved storage; coverage gap visible via `no_budget` |
| F-03E-4 | Promotion requires posting `projectId`, resolved via `agent_task_id` correlation; no caller populates correlation today | Fail-closed `no_project` refusal until 3C launch API supplies correlation; documented in README/evidence |
| F-03E-5 | 3C's `claimTask` returns `paused` for missing control (fail-closed) | Leveraged by tests; no change required |
| F-03E-6 | 3D's proposed `tests/sdlc-gate-actions.test.mjs` never shipped | Test-harness gap; staff actions covered by source-scan pattern instead (`sdlc-cost-promotion`, `sdlc-cost-boundaries`) |

## 9. Out of scope / not proven by this workspace

- **Human security review of the finance-sensitive diff — mandatory, outstanding.**
- Any flag enablement, canary, staging run, or release: **not run, not authorized** (never).
- Real executor/workflow breaker integration: impossible today (F-03E-1/2).
- `finance_entries`/`financeAccess`/`src/lib/finance.ts` semantics: **untouched** (diff shows
  no change; promotion composes the existing gate).
- Merging: PR stays open for review; no closing keyword is used anywhere.
