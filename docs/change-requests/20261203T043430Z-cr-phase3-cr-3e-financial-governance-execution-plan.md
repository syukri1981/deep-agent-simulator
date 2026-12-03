# CR-3E — Financial governance: Stage 2 execution plan

```text
Version:    20261203T043430Z
Status:     approved 2026-12-03 — owner GO recorded in session: "Approved. Execute WP-E1
            through WP-E5 on this branch, run all Stage 4 verification checks cleanly, and open
            a PR." §11 recommendations D-E1…D-E10 are accepted as the chosen options. Stage 3
            (implementation) executed; Stage 4 local checks green — see
            docs/change-requests/evidence/phase3-cr-3e.md. No flag enablement authorized.
Supersedes: none
CR Issue:   #23 (OPEN, read 2026-12-03; 0 comments, no labels, updated 2026-12-03T02:44:31Z);
            Phase 3 tracking #18 (OPEN). Prerequisites as found: #19 (3A, merged PR #25),
            #21 (3C, CLOSED — evidence says partial, §3.5), #22 (3D, merged PR #30).
Plan:       docs/change-requests/20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
            (§3.4 D4/D4b; §6 CR-3E WP-E1…WP-E5; §8.5/§8.6/§8.8/§8.9; §9.1 3E row; §12 items 5, 8, 9)
ADR:        docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md
Model:      docs/change-requests/20261202T224116Z-cr-phase3-cr-3d-gate-execution-plan.md (1,117 lines)
Baseline:   syukri1981/deep-agent-simulator @ 87feef35197d5bb6a545ad4a3b54a1f003ad057f
            (origin/main == HEAD == branch tip; git rev-parse + status verified 2026-12-03)
Branch:     arena/f4310277-deep-agent-simulator (session branch; not switched, not renamed)
Workflow:   docs/agentic-change-request-workflow.md (Stage 2 seven items; §6 DoD; §8 guardrails)
Versioning: docs/document-versioning.md (§1 naming; §3 lifecycle — stamped files never renamed)
```

> **Planning-only artifact.** This document is Stage 2 for CR-3E. It creates no code, schema,
> migration, dependency, `.env.example` entry, flag, CI, compose, worker, issue, PR, or release.
> Implementation starts only after the owner (`syukri.suwandha.1981@gmail.com`) explicitly approves
> **this** document (Stage 2 → 3 GO) and its §11 decisions, and only after the mandatory human
> security review of the finance-sensitive diff is recorded. Phase-level GO (#18) and other-sub-CR
> approvals are not 3E approval. **No flag enablement, canary, staging run, or release is
> authorized by this plan — including after merge** (master plan §10.1, §12.12; issue #23 rollback
> plan). Issue #23 is read-only here.

## 0. Issue-mode preflight

| Preflight item | Finding (read-only, 2026-12-03) |
| :--- | :--- |
| Issue #23 | `gh issue view 23 --json state,title,body`: **OPEN**, title `CR: Phase 3 — 3E Financial governance`; `gh api …/issues/23`: `comments 0`, `labels []`, `milestone null`, `updated_at 2026-12-03T02:44:31Z`. Body scope matches plan §6 CR-3E (WP-E1…E5, D4/D4b, both flags default `false`); acceptance boxes were filed pre-checked; no approval comment exists. Part of #18 (OPEN). |
| Branch / PR | `git branch --show-current` = `arena/f4310277-deep-agent-simulator`; `git rev-parse HEAD` = `origin/main` = `87feef35197d5bb6a545ad4a3b54a1f003ad057f`; `git status --porcelain` empty. `gh pr list --state open` → `[]`. Recent merges read via `gh pr list --state all`: #25 (3A) MERGED, #27 (3B plan) MERGED, #29 (3C) MERGED, #30 (3D) MERGED 2026-12-03T02:43:33Z, #31/#32 (test/CI) MERGED. No 3E branch or PR exists. |
| Governing plan + ADR | Merged `20261202T122347Z-…-plan.md` read in full this session: §3.4 (D4 Option A, D4b staff promotion), §6 CR-3E WP-E1…WP-E5, §8.5 accounting rows, §8.6 no-spawn grep, §8.8 forward/backward, §8.9 evidence pack, §9.1 3E exit row, §12 items 5/8/9 (all DECIDED 2026-12-02). ADR `20261202T122347Z-adr-0005-…` present in `docs/adr/`. |
| Structural model | 3D plan `20261202T224116Z-…` read in full this session: `wc -l` = **1,117** lines, sections §0…§12; header block, preflight table, WP structure, test matrices, §11 decision format mirrored here. 3D owner-decision record `20261203T021733Z-…` read (F-3D-1…F-3D-5 register, §6). |
| Current 3E surface | Literal greps over `src/`, `tests/`, `.env.example` this session: `model_pricing` → **0 hits**; `agent_cost_postings` → **0 hits**; `SDLC_MODEL_COST_ENABLED` → **0 hits**; `SDLC_COST_BUDGETS_ENABLED` → **0 hits**; `src/lib/sdlc-harness/cost/` → **does not exist** (`ls src/lib/sdlc-harness/`: async, delegation, gates, … no `cost`). The two flag names appear only inside the two phase-plan documents. |
| Schema / migration head | `ls drizzle/`: head is `drizzle/20261202233104_living_red_skull/` (3D: `phase_gate_decisions`, `phase_risk_acceptances`), previous `drizzle/20261202172455_superb_cannonball/` (3C). Generated migrations only via `npm run db:generate` (`drizzle.config.ts`, `package.json`). 3E's migration must be generated **after** the 3D head (order 3A → 3C → 3D → 3E, master plan §5 merge-order paragraph). |
| Relevant existing tests | `tests/env-example.test.mjs:21` (literal `process.env` reads must be documented); `tests/tooling-loader.test.mjs` — `EXPECTED_TOOLS` at `:12-33`, frozen-registry test at `:62-66` (21 names); `tests/sdlc-async-{schema,controls,restart}.test.mjs` (3C pause/fencing precedents); 12 `tests/sdlc-gate-*.test.mjs` (append-only/flag-off precedents); `tests/sdlc-gate-call-graph.test.mjs` (source-scan precedent); helpers `tests/support/tooling-test-utils.mjs` (`withScratchDatabase` `:141`, `spawnTestTimeout` `:44`, `RADOF_SCRATCH_TEMPLATE` `:69`) and `tests/support/child-json-line.mjs` (`readJsonLine` `:15`, `readJsonLines` `:66`). **No cost/estimate/budget test file exists.** |
| CI at `main` (API) | `gh api "actions/runs?head_sha=87feef35197d5bb6a545ad4a3b54a1f003ad057f"` → run **47033351626** (`ci`, run_number 59, `push`, `completed` / **success**). `GET …/runs/47033351626/jobs` → `verify (20)` ✓, `verify (22)` ✓, `sandbox-verify` ✓, `sandbox-topology` ✓, `sidecar-verify` ✓, `sidecar-topology` ✓ (all `completed/success`). Branch protection still 403 for this token (F-3D-4) — the `verify` legs are **never claimed required**. |
| Flags | `.env.example:249-313` documents the `SDLC_*` block: `SDLC_DELEGATION_ENABLED=false` (`:268`), `SDLC_FANOUT_*` (`:276`,`:283`), `SDLC_PHASE_GATES_ENABLED=false` / `SDLC_RISK_ACCEPTANCE_ENABLED=false` (`:291-292`), `SDLC_ASYNC_TASKS_ENABLED=false` (`:313`). No cost flag documented. Exact-literal convention re-verified: `src/lib/sdlc-harness/async/flags.ts:5-7` (`=== "true"` and delegation AND), `src/lib/sdlc-harness/delegation/flags.ts:13-14`. |
| 3C surface (breaker dependency) | `src/lib/sdlc-harness/async/` contains **only** `flags.ts` and `tasks.ts` — no `runner.ts`. Exports of `tasks.ts`: `claimTask` `:65`, `cancelTask` `:83`, `completeTask` `:99`, `settleCancellations` `:116`, `reconcileBatch` `:130`, `sweepDeadlines` `:140`, `reconcileExpiredClaims` `:154`, `pauseBackgroundTasks` `:193`, `resumeBackgroundTasks` `:194`. Grep for `launchTask|enqueueTask|createTask` over `src/`, `scripts/` → **0 hits** (no launch API exists). |
| Local checks | **not run here — documentation-only planning session** (no install, typecheck, lint, test, build, or migration executed; every CI/API line above is a read). |

**Current-state verdict.** The 3E surface is **entirely absent**: no pricing table, no cost ledger,
no cost module, no flags, no tests. What exists to build on is exact and narrow — `ai_calls`
telemetry with its provider-column contract, the staff `publishSdlcArtifact` action shape, the 3C
global pause control (`pauseBackgroundTasks`/`resumeBackgroundTasks` → `claimTask` refusal), the 3D
append-only ledger precedent, and integer-minor-unit finance tables. What is missing is everything
the CR must add, plus two dependencies it must not paper over: **3C is partial** (no launch/admission
API, no runner — issue #21 closed while its own evidence file says "do not use this as 3E exit
evidence") and **no owner approval of this plan exists**. 3E is classified **L / high risk** (master
plan §1.4): additive, default-off, finance-sensitive, and it may not weaken a single control listed
in §2.

## 1. Scope, non-goals, classification, approval state

### 1.1 In scope (CR-3E only; master plan §6 WP-E1…WP-E5)

1. **WP-E1** additive `model_pricing` (staff-maintained, effective ranges, source label) +
   additive `agent_cost_postings` + nullable `ai_calls` correlation columns — nothing else.
2. **WP-E2** observational estimation: tokens × pricing only when both exist, else `unknown` +
   method label; integer minor units; estimates never in provider-reported columns.
3. **WP-E3** idempotent append-only `agent_cost_postings` keyed for restart-safe reconciliation.
4. **WP-E4** budgets + circuit breakers behind `SDLC_COST_BUDGETS_ENABLED`: breaker drives **3C's
   existing pause control**; resume only by recorded decision; foreground never blocked.
5. **WP-E5** promotion into `finance_entries` via one governed staff server action modeled on
   `publishSdlcArtifact`; `finance_entries` schema and `financeAccess` untouched; docs + evidence.

### 1.2 Explicit non-goals

- No `finance_entries` / `project_budgets` schema or semantic change; no automatic posting into
  `finance_entries` (D4b); no floats, no cost/savings-percentage claims without data.
- No change to `ai_calls` provider-reported token columns or `usageSource` (`provider|missing`);
  the table's own comment at `src/db/schema.ts:653` — "Estimates never land in these columns" — is
  re-asserted by test, not relaxed.
- No tool, no registry change (21 frozen: `tests/tooling-loader.test.mjs:62-66`), no new env-read
  surface beyond the two documented flags, no new outbound call, no new dependency, no
  spawn/child-process in `src/lib/sdlc-harness/cost/**`, no `compose.yaml`/`Dockerfile`/
  `sidecar/**`/`sandbox-worker/**` edit (master plan §5, §8.6).
- No flag enablement anywhere at any time, no staging run, no canary, no release — this CR ships
  dormant. No second pause path; no edit to `src/lib/sdlc-harness/async/tasks.ts` control logic.
- No `/finance` UI work unless §11 D-E7 decides otherwise; no `docs/agentic-change-request-workflow.md`
  edit (needs its own CR); no issue/PR creation by this plan.

### 1.3 Classification and approval state

**L / high risk** (master plan §1.4; issue #23): new finance tables + capability flags ⇒ full plan +
explicit human approval before code + **mandatory human security review** (owner, per §12.11 —
designation ≠ completion). **Plan status: draft — Stage 2 not yet approved; nothing implemented.**
Staging instance remains TBD; no canary is contemplated by this CR at all.

## 2. Binding decisions and constraints (rulings implemented, not re-litigated)

| # | Ruling | Citation (as read this session) |
| :--- | :--- | :--- |
| R1 | **D4 = Option A**: observational estimates + separate idempotent `agent_cost_postings` + staff-maintained `model_pricing`. | Master plan §3.4 table; §12 item 5 (DECIDED 2026-12-02) |
| R2 | **D4b**: promotion into `finance_entries` only through a governed staff server action, never automatic; breakers never block foreground human-initiated work. | Master plan §3.4; §12 item 6 (DECIDED) |
| R3 | Approved additive objects, nothing else: `model_pricing`, `agent_cost_postings`, nullable correlation columns on `ai_calls`. Generated only via `npm run db:generate`; additive, nullable, no `DROP`/`RENAME`/row rewrite; drops deferred to a later cleanup CR. | Master plan §12 item 8 (DECIDED); §5 merge-order paragraph |
| R4 | Flags `SDLC_MODEL_COST_ENABLED`, `SDLC_COST_BUDGETS_ENABLED`: exact-literal comparison per `SDLC_VFS_* === "true"` / `TOOL_* === "1"` convention; every default `false`; every literal read documented in `.env.example` (enforced by `tests/env-example.test.mjs:21-49`). **Never enable either flag in any environment, at any point, including after merge.** | Master plan §3.5, §12 item 7; `src/lib/sdlc-harness/async/flags.ts:5-7`; `src/lib/sdlc-harness/delegation/flags.ts:13-14` |
| R5 | `ai_calls` is a read-only contract for 3E: provider token columns and `usageSource` unchanged; estimates live in separate observational fields carrying method + confidence labels. | `src/db/schema.ts:653-661`; master plan §2.3 F-10, §3.4 |
| R6 | Money is integer minor units: `bigint`-safe integers; IDR stored as whole rupiah per the doc-comment above `finance_entries`/`project_budgets`. No floats, no rounding surprises, no percentage claims without data. | `src/db/schema.ts:507-510`, `:518`; workflow §4 Finance checklist row |
| R7 | `finance_entries` schema/semantics untouched; `financeAccess` (`src/lib/finance.ts:57`) unchanged; "a figure that cannot be traced to a row here does not exist" stays human/staff-created with `createdById`. | `src/db/schema.ts:537-557` (`createdById` `:551`); `src/lib/finance.ts:57`; master plan §3.4 |
| R8 | Shared-file sequencing: schema/migration order 3A → 3C → 3D → 3E, each adding only its own objects; no sub-CR touches `compose.yaml`, `Dockerfile`, `sidecar/**`, `sandbox-worker/**`; 21-tool registry frozen. | Master plan §5 merge-order paragraph; `tests/tooling-loader.test.mjs:62-66` |
| R9 | No new outbound calls, no new dependencies, no spawn/child-process in any `src/lib/sdlc-harness/cost/**` module; §8.6's no-spawn grep must be extended to `cost` — **the carrier is `tests/sdlc-cost-boundaries.test.mjs`** (new source-scan test inside `npm test`, pattern of `tests/sdlc-gate-call-graph.test.mjs`); no `ci.yml` edit is planned (the existing `sidecar-verify` grep at `.github/workflows/ci.yml:158` covers `sidecar/app` only and stays untouched). | Master plan §8.6; `grep -rn "spawn\|child_process" src/lib/sdlc-harness/` → 0 hits (this session) |
| R10 | The cost breaker drives **3C's existing pause control** — it calls exactly the exported `pauseBackgroundTasks()` (`src/lib/sdlc-harness/async/tasks.ts:193`) to open and `resumeBackgroundTasks()` (`:194`) to close after a recorded decision. No second pause path; no `compose.yaml` edit. | Master plan §4.2 state diagram (`running → paused: budget breaker`), §6 WP-E4; `tasks.ts:168-191` |
| R11 | 3C merged **partial** (PR #29): admission control, safe reclaim, parent resumption, exit evidence are not assumed complete; enumerate callable surface (§3.3) and carry the rest as an explicit dependency (§10.3). | 3C evidence `docs/change-requests/evidence/phase3-cr-3c.md` ("partial work in progress", "do not use this as 3E exit evidence"); 3D plan §0 |
| R12 | Reuse precedents, do not redesign: 3D append-only ledgers (`src/lib/sdlc-harness/gates/ledger.ts`) and the staff CAS action shape of `publishSdlcArtifact` (`src/app/actions.ts:2670`, `requireStaffAccess()`). Pricing-expiry semantics follow `isExpired` (`gates/ledger.ts:197-201`): **`expiresAt === null` ⇒ returns `false` ⇒ "no expiry" means "never expires"** — stated here, not re-derived. | `gates/ledger.ts:197`, `:314` (`appendGateDecision`), `:372`; `actions.ts:2670-2675` |
| R13 | Foreground human-initiated work is **never** blocked by a breaker — proven by a negative test (§6), not by prose. | Master plan §3.4/§12 item 6; issue #23 acceptance criteria |

## 3. Verified current state (file:line evidence, all read this session)

### 3.1 Telemetry, models, estimation hook

| Concern | Verified state | Citation |
| :--- | :--- | :--- |
| `ai_models` has no cost fields | `aiModels` columns: `label`, `provider`, `modelId`, `note`, `keySlot`, `headers`, `userAgent`, `createdAt` — no price/cost column. Pricing must join by `(provider, modelId)` from a separate table. | `src/db/schema.ts:21-34` |
| `ai_calls` shape | `callId` (unique), `createdAt`, `provider`, `modelId`, `workflow`, `actorId/Name`, `status`, `errorCategory`, `latencyMs`, provider-reported token columns, `usageSource`, `usageRawJson`, byte/hash/header/body fields, `promptComponentsJson`, `archivedAt`; indexes on call_id/created/provider/workflow/actor/status. **No task/run/delegation correlation columns exist today.** | `src/db/schema.ts:633-684` |
| Provider-column contract | `// Provider-reported counts only. Estimates never land in these columns.` directly above `inputTokens`; `usageSource` typed `provider \| missing` with default `missing`. | `src/db/schema.ts:653-661` |
| Writer / hook site | `recordAiCall` (`export` at `:122`) inserts one row per provider attempt at `:144` via `guardWrite` (best-effort, never throws, `writeBudgetMs` timeout); `recordNoKeyAiCall` (`:187`) inserts at `:196` with `usageSource: "missing"`, `errorCategory: "no_key"`. Estimation hooks belong at/after these two inserts, flag-gated. | `src/lib/ai-calls.ts:122`, `:144`, `:187`, `:196` |
| Usage extraction | `extractUsage(provider, responseJson)` computes token fields + `usageSource`; pure rules live in `src/lib/ai-call-format.ts` (imported at `ai-calls.ts:21-40`). | `src/lib/ai-calls.ts:139` |

### 3.2 Finance surface and promotion precedent

| Concern | Verified state | Citation |
| :--- | :--- | :--- |
| Money convention | Doc-comment: "IDR is stored as whole rupiah … every amount in this table and in `finance_entries` is a `bigint`-safe integer of rupiah." `project_budgets` has `budgetMinor`, `currency` default `"IDR"`, `updatedById`. | `src/db/schema.ts:507-529` |
| `finance_entries` | Append-only ledger: `category`, `description`, `amountMinor` (signed), `incurredOn`, `createdById`/`createdByName`, `createdAt`; comment: corrections are `adjustment` rows, "nothing is edited or deleted". | `src/db/schema.ts:532-556` (`export` `:537`, `createdById` `:551`) |
| Access gate | `financeAccess(view)` → `{kind:"full", canWrite:true}` for ceo/cfo/cto, else own/no-write; `REVENUE_WRITE_VIEWS = ["ceo","cfo"]`. **Unchanged by 3E.** | `src/lib/finance.ts:57-60`, `:66-69` |
| Staff-action shape to copy | `publishSdlcArtifact`: `requireStaffAccess()` → refuse non-`session` mode → dynamic import of the staff helper → CAS-style expected-value check inside `publishArtifactForStaff`. `requireStaffAccess` appears **64 times as a call** in `src/app/actions.ts` (66 mentions; 86 call expressions across `src/`, 108 total mentions) — see finding F-03E-2. | `src/app/actions.ts:2670-2675`; grep counts this session |

### 3.3 The 3C pause control the breaker must drive (callable today)

| Concern | Verified state | Citation |
| :--- | :--- | :--- |
| Control sentinel | `CONTROL_ID = "__sdlc_async_pause_control__"`; `kind: "control"` row. | `src/lib/sdlc-harness/async/tasks.ts:11` |
| Fail-closed claim gate | `isResumed(tx)` requires the control row to exist with `status === "resumed"`; missing/corrupt control fails closed. Claim refusal: `if (!await isResumed(tx)) return { ok: false, code: "paused" }`. | `tasks.ts:46-49`, `:69` (drift: brief said `isResumed ~:69`; definition is `:46`, the refusal is `:69`) |
| Pause/resume transitions | `setControl` (unexported, `:168`): one batch per call; from `["queued","running"]` → `paused` when pausing; on resume `["paused"]` → `dead_letter` when `attempt > 0` else `queued` (`:182-186`); every transition appends an `sdlc.async.*` event row. | `tasks.ts:168-191` |
| Exported seam | `pauseBackgroundTasks()` `:193`, `resumeBackgroundTasks()` `:194` — both no-op (`false`) unless `asyncTasksEnabled()`. | `tasks.ts:193-194`; `async/flags.ts:5-7` |
| Flag dependency | `asyncTasksEnabled()` = `SDLC_ASYNC_TASKS_ENABLED === "true"` **AND** `delegationEnabled()`. With flags off (default) the breaker's pause call is inert; both subsystems ship dormant together. | `src/lib/sdlc-harness/async/flags.ts:5-7` |
| Ledger keys | `agent_async_tasks`: unique `(parentKey, launchKey)`, unique `(parentKey, idempotencyKey)`, unique `externalTaskId`; `agent_async_task_events` unique `(taskId, sequence)` — "application code must not update or delete". | `src/db/schema.ts:1328-1365` |
| Reuse precedents | Idempotent append via `onConflictDoNothing` exists at `src/lib/notify.ts:43`, `src/lib/enterprise.ts:58`; CAS transition `UPDATE … WHERE id AND version AND status` at `tasks.ts:27-32`; `isExpired` null = never expires at `gates/ledger.ts:197-201`. | as cited |

### 3.4 Tests, CI, env documentation

| Concern | Verified state | Citation |
| :--- | :--- | :--- |
| Env gate | `tests/env-example.test.mjs` scans literal `process.env.X` under `src/`+`scripts/` and fails if `.env.example` lacks the key. New flags must be literal reads in `cost/flags.ts`, documented in the same commit. | `tests/env-example.test.mjs:21-49` |
| Registry pin | `EXPECTED_TOOLS` lists 21 names (`:12-33`); test asserts deepEqual, set-size 21, `Object.isFrozen`. Drift: brief cited `:59-62`; actual test is `:62-66` (finding F-03E-3). | `tests/tooling-loader.test.mjs:12-33`, `:62-66`; `src/lib/tooling/registry.ts:9` |
| CI | `ci.yml` `verify` matrix Node 20/22: `npm ci --ignore-scripts` → `typecheck` → `lint` → `skills:sync -- --check` → template migrate → `npm test` → `build` → scratch `db:migrate` + `radof-tool -- health --json`; plus sandbox/sidecar jobs. Main at baseline green (run 47033351626, §0). | `.github/workflows/ci.yml:13-54` |
| Scripts that exist | `db:generate`, `db:migrate`, `typecheck`, `lint`, `test` (pins `--test-concurrency=2`), `build`, `start`, `radof-tool`, `qa:delegation`, `skills:sync`. **No** `qa:security-review` / `qa:agent-review` / `qa:docs-consistency` / `qa:docs-scope` / `qa:open-source-readiness` script exists (finding F-03E-4). | `package.json` scripts (read this session) |
| Test mechanics | One `withScratchDatabase` block per test file (`@/db` ESM singleton); `spawnTestTimeout(baseMs)` for spawn tests; child spawns use `readJsonLine`/`readJsonLines` with stderr drained. Concurrency stays at 2; timeouts never shrunk to get green (workflow §8). | `tests/support/tooling-test-utils.mjs:44`, `:69`, `:141`; `tests/support/child-json-line.mjs:15`, `:66` |

### 3.5 Discrepancies carried (master plan / issues vs code)

1. **Issue #21 (3C) is CLOSED with acceptance boxes checked, but its evidence file says "partial
   work in progress"**: no admission caller, no executor, no scheduler, no parent-resumption
   adapter; "WP-C1 not fully verified … WP-C3 lacks the safe retry/reclaim path"; "do not use this
   as 3E exit evidence". 3E treats the *code* (verified §0/§3.3) as the dependency surface, not the
   issue state. (Finding F-03E-1.)
2. **`requireStaffAccess` count**: brief said "one of 66 existing call sites"; measured 64 call
   expressions in `actions.ts`, 86 across `src/`, 66 mentions in `actions.ts` (F-03E-2).
3. **Tooling-pin line drift**: `:59-62` → actual `:62-66` (F-03E-3).
4. **Workflow §5 "automatic" security checks have no scripted gate** in this repo (no security-review
   script; secret scan is not a repo script); the human security review is a process gate only
   (F-03E-4). Do not list or defer nonexistent commands.

## 4. Target topology and authority model

Trust levels per master plan §4: **H** = human staff session (CSRF+session), **S** = server-resolved
identity (never client-supplied), **M** = model output (advisory only), **X** = external provider.

```mermaid
flowchart TD
  X["Provider usage (X)"] --> AIC["ai_calls row<br/>recordAiCall — provider columns UNCHANGED<br/>ai-calls.ts:144/196"]
  AIC -->|flag SDLC_MODEL_COST_ENABLED = true| EST["cost/estimate.ts (S)<br/>tokens × model_pricing; both exist ⇒ labeled estimate<br/>else ⇒ unknown + method; integer minor units"]
  EST --> POST["cost/ledger.ts (S)<br/>agent_cost_postings — unique posting key<br/>idempotent append; reconciliation sweep"]
  POST --> BUD["cost/budget.ts (S)<br/>accumulate per scope; budget row breach ⇒ breaker OPEN<br/>SDLC_COST_BUDGETS_ENABLED = true"]
  BUD -->|"pauseBackgroundTasks() (tasks.ts:193)"| CTRL["3C control sentinel<br/>__sdlc_async_pause_control__"]
  CTRL --> CLAIM["claimTask → {ok:false, code:paused} (tasks.ts:69)<br/>queued|running → paused (tasks.ts:182-186)"]
  H["Human staff (H)"] --> PRICE["model_pricing maintenance<br/>staff-only write (S: server-resolved actor)"]
  H -->|"resumeBackgroundTasks() after recorded decision"| CTRL
  H --> PROMO["promoteCostPosting action (H→S)<br/>requireStaffAccess session + expected-value CAS<br/>one append + audit row — NEVER automatic"]
  POST --> PROMO
  PROMO --> FE["finance_entries<br/>SCHEMA UNTOUCHED; createdById staff row"]
  EST -. "never writes" .-> AIC
  BUD -. "foreground paths NOT touched<br/>negative test §6" .-> FORE["Foreground human work<br/>(chat, staff actions, publish)"]
```

### 4.1 Authority / write matrix

| Actor | May write | May never write | Authority source |
| :--- | :--- | :--- | :--- |
| Model output / child agent (M) | nothing in 3E | pricing, postings, budgets, breaker state, `finance_entries`, any flag | No tool exists (registry frozen); cost modules are server-only, unimported by adapters |
| Server estimator/ledger (S) | observational estimate fields, `agent_cost_postings` (append), `sdlc.cost.*` audit lines | provider token columns, `usageSource`, `finance_entries`, `model_pricing` | Flag-gated internal modules; `guardWrite`-style best-effort for telemetry paths |
| Staff human (H) | `model_pricing` rows (with `createdById`), budget rows, breaker resume (recorded), promotion into `finance_entries` (one append, `createdById`) | nothing via client input — actor identity is server-resolved | `requireStaffAccess()` session mode + `financeAccess` canWrite (composition: D-E9) |
| Breaker (S) | `sdlc.cost.*` breach events; calls `pauseBackgroundTasks()` | foreground paths; per-scope selective pause (single global control only) | R10; breach computed from posted totals vs budget rows |
| CI / this plan | nothing | everything | Planning-only |

**Breaker vs runner.** The breaker sits *upstream of the claim seam*: `cost/budget.ts` →
`pauseBackgroundTasks()` → the single 3C control sentinel → `claimTask` refuses `paused` and
in-flight claims are fenced to `paused`. Today there is **no runner/admission caller** (§0); when 3C
completes one, it must go through `claimTask` and thereby inherits the pause automatically. 3E adds
no parallel gate and does not edit `tasks.ts`.

## 5. Work packages (WP-E1…WP-E5, one-to-one with master plan §6)

All WPs land with both flags `false`; every commit keeps the Node gate green; no WP changes an
existing runtime path while flags are off. `n` in commit messages = the 3E PR number, assigned only
at implementation (never invented here).

### WP-E1 — Additive pricing + correlation schema

- **Scope:** `model_pricing` (provider, modelId, currency, input/output minor units **per 1M
  tokens**, `effectiveFrom`, `effectiveTo` nullable, `sourceLabel`, `createdById` staff FK);
  `agent_cost_postings` (append-only; unique posting key; references call/task/run; integer
  minor units; per D-E8 promotion marker fields if chosen); three nullable `ai_calls` correlation
  columns (proposed: `delegation_run_id`, `agent_task_id`, `run_id` — names confirmed at plan
  approval). Generated migration only, after `drizzle/20261202233104_living_red_skull/`.
- **Key paths:** `src/db/schema.ts`, `drizzle/<generated>/`, `tests/sdlc-cost-schema.test.mjs`.
- **Acceptance (proving command):**
  - `npm run db:generate` → only the new directory; `git diff --name-status <base>..HEAD -- drizzle/` shows `A` only, no `M` of prior dirs (master plan §8.8).
  - Scratch `DATABASE_URL=file:/tmp/cr-3e.db npm run db:migrate` **twice** ⇒ second run no-op success (§8.8 row).
  - §8.8 pair: previous-commit tests on new head (`git stash && npm test` at base with new schema applied) and new code on previous head with flags off (boots, no new-table read).
  - Contract test: estimation never writes provider columns — insert a `usageSource:"missing"` call, run estimation, assert token columns still `NULL` and `usageSource` unchanged (`tests/sdlc-cost-schema.test.mjs`).
- **Commit boundary:** `feat(cr-<n>): add model pricing and cost correlation schema`
- **Refuses to:** touch any existing column; add `DROP`/`RENAME`/backfill; add objects beyond R3;
  hand-write SQL; add an index/FK not justified in the plan review.

### WP-E2 — Observational cost estimation

- **Scope:** `src/lib/sdlc-harness/cost/estimate.ts` — pure function: provider tokens × matching
  `model_pricing` row **only when both exist** (and pricing unexpired per D-E5); else
  `cost:"unknown"` + method label (`method`, `confidence` labels mandatory); integer minor units
  (round-half-up documented in the method string, never a float); no savings/cost percentages.
  Hook at the two `ai_calls` insert sites (`ai-calls.ts:144`, `:196`) behind
  `SDLC_MODEL_COST_ENABLED === "true"`; storage of estimates follows D-E1/D-E2 (decision-dependent).
- **Key paths:** `src/lib/sdlc-harness/cost/estimate.ts`, `cost/flags.ts` (literal reads),
  `src/lib/ai-calls.ts` (flag-gated call only), `tests/sdlc-cost-estimate.test.mjs`.
- **Acceptance (proving command):** `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/sdlc-cost-estimate.test.mjs` — matrix rows: missing usage ⇒ unknown; missing pricing ⇒ unknown; expired pricing ⇒ unknown; both ⇒ labeled integer estimate; per-1M scaling asserted with a fixture (e.g. 1,500 in / 300 out tokens at known prices ⇒ exact integer); `npm run typecheck`.
- **Commit boundary:** `feat(cr-<n>): add labeled observational cost estimation`
- **Refuses to:** guess a price (no default/fallback pricing); write `input_tokens`/`usageSource`;
  emit floats; call any provider/`fetch`; claim savings percentages; run when flag is not `"true"`.

### WP-E3 — Idempotent ledger + reconciliation sweep

- **Scope:** `src/lib/sdlc-harness/cost/ledger.ts` — append posting with **unique posting key**
  (deterministic: call key + pricing identity + method per D-E1), `onConflictDoNothing`-style
  no-op on duplicate (precedent `src/lib/notify.ts:43`); reconciliation sweep re-derives missing
  postings from `ai_calls` × `model_pricing` keyed by posting key — restart-safe, bounded batch
  (BATCH_SIZE-style, precedent `tasks.ts:12`).
- **Key paths:** `src/lib/sdlc-harness/cost/ledger.ts`, `tests/sdlc-cost-ledger.test.mjs`.
- **Acceptance (proving command):** focused test file — (i) duplicate posting key ⇒ no-op, totals
  unchanged (§8.5 row 3); (ii) crash-between-estimate-and-posting ⇒ delete the posting row in the
  fixture, run sweep ⇒ exactly one row re-created, totals converge (§6 row); (iii) statement spy /
  source scan: zero `UPDATE`/`DELETE` statements touching `agent_cost_postings` (grep
  `(update|delete from)[^;]*agent_cost_postings` ⇒ 0, plus a driver-level statement listener in
  the test); (iv) `npm test` full suite green.
- **Commit boundary:** `feat(cr-<n>): add idempotent agent cost ledger`
- **Refuses to:** UPDATE/DELETE postings; auto-promote anything into `finance_entries`; store a
  non-integer amount; post an `unknown` figure as a number (per D-E2).

### WP-E4 — Budgets + circuit breakers

- **Scope:** `src/lib/sdlc-harness/cost/budget.ts` — budget rows per scope (project|agent|run,
  master plan §3.4; absent-row policy per D-E3); accumulation from postings; breach ⇒ breaker open:
  **calls `pauseBackgroundTasks()`** (R10) and records `sdlc.cost.*` breach event (bounded/redacted,
  sink pattern of `src/lib/sdlc-harness/delegation/audit.ts:17-40`, per D-E10); resume only after a
  recorded human decision ⇒ `resumeBackgroundTasks()`. New claims are already refused by
  `claimTask`'s `paused` code — 3E asserts it, does not re-implement it. Launch-refusal is scoped by
  D-E4/§10.3 (no launch API exists today).
- **Key paths:** `src/lib/sdlc-harness/cost/budget.ts`, `cost/flags.ts`, integration imports only
  of `pauseBackgroundTasks`/`resumeBackgroundTasks`; `tests/sdlc-cost-budget.test.mjs`.
- **Acceptance (proving command):** focused test — over-budget ⇒ breaker open with pause +
  refusal events, resume only by recorded decision (§8.5 row 5); **foreground-never-blocked
  negative**: with breaker open and control `paused`, `recordAiCall` still inserts and a staff
  foreground fixture succeeds (§6 row; 3C precedent `sdlc-async-controls` foreground fixture);
  `claimTask` while open ⇒ `{ok:false, code:"paused"}` deterministically (where `SQLITE_BUSY` can
  surface, assert the one-winner invariant instead — mechanics note).
- **Commit boundary:** `feat(cr-<n>): add cost budgets and breakers`
- **Refuses to:** invent a second pause path; edit `tasks.ts`/`setControl`; block any foreground
  path; enable flags; open per-scope pauses (until a master-plan amendment says otherwise, D-E4).

### WP-E5 — Staff-only promotion + docs/evidence

- **Scope:** one staff server action in `src/app/actions.ts` modeled **exactly** on
  `publishSdlcArtifact` (`:2670-2675`): `requireStaffAccess()` → session mode only → server-resolved
  actor → expected-value CAS on the posting (no double promotion, D-E8) → exactly one append into
  `finance_entries` (existing columns only, `createdById`/`createdByName` from session) → one audit
  row. `financeAccess` read, not modified. Docs: `/guide` + README only if a flow is surfaced
  (D-E7); evidence file created at implementation time (§8).
- **Key paths:** `src/app/actions.ts`, `src/lib/finance.ts` (read-only), `tests/sdlc-cost-promotion.test.mjs`,
  `docs/change-requests/evidence/phase3-cr-3e.md` (later), `/guide` sources (if UI decided).
- **Acceptance (proving command):** focused test — anonymous/non-staff/demo ⇒ refused, zero rows;
  staff + valid posting ⇒ exactly one `finance_entries` row; second promote of same posting ⇒
  no-op/conflict, still one row; `git diff` proves `finance_entries` schema and
  `src/lib/finance.ts` untouched; `tests/env-example.test.mjs` green.
- **Commit boundaries:** `test(cr-<n>): cover cost promotion and finance access` (tests first, per
  master plan §6 WP-E5), then the action commit `feat(cr-<n>): add staff cost promotion action`,
  then `docs(cr-<n>): document financial governance`.
- **Refuses to:** auto-post; promote without a staff session; change `financeAccess` or ledger
  schema; add a UI (unless D-E7 selects it); close issue #23 from any commit message.

## 6. Required test matrices

All rows are future tests; one scratch DB per file; `withScratchDatabase`/`withEnv`; dynamic `@/db`
import inside the test body; flags exercised only as `"true"`/absent **inside tests**, never in any
environment config. Single-test command:
`node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/<file>.test.mjs`.

### 6.1 Accounting matrix — master plan §8.5 (all five rows mandatory)

| # | Case (§8.5) | Expected | Proving test |
| :--- | :--- | :--- | :--- |
| 1 | Provider omits usage (`usageSource=missing`) | Cost `unknown`; no number produced; method labeled | `tests/sdlc-cost-estimate.test.mjs` |
| 2 | Pricing row absent **or expired** | Cost `unknown`; no fallback guess | `tests/sdlc-cost-estimate.test.mjs` |
| 3 | Duplicate posting key (restart replay) | No-op; totals unchanged | `tests/sdlc-cost-ledger.test.mjs` |
| 4 | Postings vs `ai_calls` totals | Reconcilable by key; **no estimate ever written to provider-reported columns** | `tests/sdlc-cost-ledger.test.mjs` + schema contract test |
| 5 | Budget breach | Breaker open with pause + refusal events; resume only by recorded decision | `tests/sdlc-cost-budget.test.mjs` |

### 6.2 Additional required rows

| # | Case | Expected | Proving test / command |
| :--- | :--- | :--- | :--- |
| 6 | Append-only proof | Statement spy: no `UPDATE`/`DELETE` on `agent_cost_postings` anywhere in `src/` | `tests/sdlc-cost-ledger.test.mjs` (spy) + source grep in `tests/sdlc-cost-boundaries.test.mjs` |
| 7 | Crash between estimate and posting | Re-derivable on restart: sweep recreates exactly one posting; totals converge | `tests/sdlc-cost-ledger.test.mjs` |
| 8 | Foreground-never-blocked (negative) | With breaker open/`paused`: `recordAiCall` insert succeeds; foreground staff fixture succeeds; cost module exports nothing foreground imports | `tests/sdlc-cost-budget.test.mjs` |
| 9 | Flag-off byte-identical legacy snapshot | Both flags absent: `recordAiCall` row identical to baseline fixture (timestamps normalized); zero reads/writes of 3E tables (query-count test) | `tests/sdlc-cost-flag-off.test.mjs` |
| 10 | Migration applied twice ⇒ no-op | Second `npm run db:migrate` on scratch DB succeeds with no changes | WP-E1 command; recorded in evidence |
| 11 | Code-on-previous-head-against-new-schema (§8.8) | Base commit's tests pass with the 3E migration applied; flags off ⇒ no new-table read | implementation PR evidence row |
| 12 | Previous-commit-tests-on-new-head (§8.8) | Previous `npm test` + `radof-tool health --json` pass at new head with flags off | implementation PR evidence row |
| 13 | No-spawn / no-egress (§8.6, extended to `cost`) | Source scan: no `child_process`/spawn/fetch imports in `cost/**`; frozen paths untouched | `tests/sdlc-cost-boundaries.test.mjs` (**the grep carrier, R9**) |
| 14 | Registry freeze | 21 tools unchanged | `tests/tooling-loader.test.mjs` (unmodified, green) |
| 15 | Env documentation | Both new literal reads documented | `tests/env-example.test.mjs` |
| 16 | Claim-refusal determinism | Breaker open ⇒ `claimTask` returns `paused`; concurrent claims assert **exactly one winner** (never a specific code where `SQLITE_BUSY` may throw) | `tests/sdlc-cost-budget.test.mjs` + existing `sdlc-async-*` |

## 7. Flags, rollout, rollback

### 7.1 Flag contract

| Flag | Literal | Role |
| :--- | :--- | :--- |
| `SDLC_MODEL_COST_ENABLED` | `=== "true"` only | Master for pricing maintenance, estimation, postings. Off ⇒ tables/columns unreferenced; behaviour byte-identical (row 9). |
| `SDLC_COST_BUDGETS_ENABLED` | `=== "true"` only | Budgets + breaker. Interaction with the master is §11 **D-E6** (not ruled by the master plan; 3D's D1 subordinate pattern is the precedent). |

Both are literal `process.env` reads in `src/lib/sdlc-harness/cost/flags.ts` so
`tests/env-example.test.mjs` sees them; both default `false` in `.env.example` in the same commit
as the first read. **No enablement step exists in this CR — not for local, staging, canary, or
production, not even after merge** (R4; master plan §10.1/§12.12; issue #23). No staging run is
authorized by this plan.

### 7.2 Rollout (what this CR actually ships)

| Stage | Content | Status |
| :--- | :--- | :--- |
| 0 | Owner approves this plan + §11 decisions; security-review plan recorded | **pending (this document)** |
| 1 | Schema-only merge (additive migration) | future PR, flags off |
| 2 | Code merge, flags off, CI green | future PR, flags off |
| 3+ | Any enablement | **out of scope — separate operational CR + named staging instance required; not authorized here** |

### 7.3 Rollback

- **Flag rollback:** unset both flags ⇒ estimation/promotion/breaker code paths unreachable;
  tables/columns unreferenced; legacy telemetry byte-identical (row 9 proves it).
- **Code rollback:** revert the 3E commits; additive rows and tables stay (Phase 2 §10.4
  precedent; master plan §10.5) — dropped only in a later cleanup CR (R3).
- **Data:** postings/estimate rows are inert audit history; never delete; corrections are new rows.
- **Migration:** forward-fix only; no edits to applied `drizzle/` directories.

## 8. Verification and evidence policy

### 8.1 Command table — what runs, and what is N/A for this plan

This repository has **no** `qa:security-review`, `qa:agent-review`, `qa:docs-consistency`,
`qa:docs-scope`, or `qa:open-source-readiness` script (`package.json` scripts read this session) —
those names are never listed, deferred, or marked "not run" anywhere in this CR. The workflow §5
security review is a **human** gate with no scripted counterpart (finding F-03E-4).

| Command (PR template / package.json) | Runs when | Status for this Stage-2 document |
| :--- | :--- | :--- |
| `npm ci --ignore-scripts` | implementation PR, clean checkout | **not run — docs-only planning session** |
| `npm run typecheck` / `npm run lint` | implementation PR | not run — docs-only planning session |
| `npm test` (concurrency stays 2) | implementation PR; also runs rows 6/8/9/13/14/15 | not run — docs-only planning session |
| `npm run build` | implementation PR | not run — docs-only planning session |
| `npm start` + `curl localhost:3000/api/health` → `{"ok":true}` | implementation PR boot smoke | not run — docs-only planning session |
| `/` 307 → `/login`, `/login` 200 | implementation PR (auth unchanged, regression) | not run — docs-only planning session |
| `npm run db:generate` / `npm run db:migrate` on scratch DB (twice) | WP-E1 | not run — docs-only planning session |
| `npm run radof-tool -- health --json` | implementation PR (CI does it too) | not run — docs-only planning session |
| `npm run qa:delegation` | implementation PR regression (3A harness untouched but cheap) | not run — docs-only planning session |
| `npm run skills:sync -- --check` | implementation PR (CI step) | not run — docs-only planning session |
| CI `verify (20)` + `verify (22)` on the PR head | implementation PR head (authoritative: the post-merge **push** run on `main` — green PR-head CI is not proof of healthy `main`) | not run; baseline main run 47033351626 success is a §0 read, not 3E evidence; **never claimed "required" (F-3D-4)** |
| Focused single tests (rows 1–16) | implementation PR | not run — docs-only planning session |

### 8.2 Evidence pack (master plan §8.9) → `docs/change-requests/evidence/phase3-cr-3e.md`

Created **at implementation completion**, not in this session. Per-row proving commands (the file
must paste actual output for each):

| §8.9 evidence row | Proving command |
| :--- | :--- |
| CI Node 20/22 run URLs at PR head | `gh api "actions/runs?head_sha=<full 40-char SHA>"` + per-step times from `GET …/runs/<id>/jobs` |
| Scratch-migration log (forward + second-run no-op) | `DATABASE_URL=file:/tmp/cr-3e.db npm run db:migrate` ×2 |
| Acceptance-criteria table, one command per row | §6 rows 1–16 focused tests |
| Flag-off snapshot diffs | `tests/sdlc-cost-flag-off.test.mjs` output |
| Refusal-matrix outputs (staff/non-staff/demo promotion, paused claims) | `tests/sdlc-cost-promotion.test.mjs`, `tests/sdlc-cost-budget.test.mjs` |
| Redaction/canary results | `sdlc.cost.*` event canary in budget/ledger tests (masker `src/lib/sdlc-harness/versioned.ts`) |
| Registry inventory diff (still 21) | `tests/tooling-loader.test.mjs` green + `git diff` shows no registry change |
| No control/approval/session/sidecar/worker/production-flag changed | `git diff <base>..HEAD --name-only -- .github compose.yaml Dockerfile sidecar sandbox-worker src/proxy.ts src/lib/auth` ⇒ empty |
| Named-reviewer record (P-6) | human security-review note — recorded, not assumed |
| Owner §11 decision outcomes | link to the decision record file (3D precedent `20261203T021733Z-…`) |

## 9. Risks, threats, mitigations

| ID | Threat / failure mode | Mitigation (control) | Detector (assertion / audit query — not a feeling) |
| :--- | :--- | :--- | :--- |
| **T-6** (carried, master plan §7) | **Cost-accounting errors** — estimates presented as authoritative; missing usage/pricing guessed; non-idempotent postings | `usageSource` contract kept (R5); estimates separate + labeled; `unknown` when inputs missing; integer minor units (R6); unique posting keys; promotion staff-only (R2) | §6 rows 1–4 + statement spy row 6; finance-domain checklist (workflow §4) recorded in evidence |
| **T-10** (carried, master plan §7) | **Unbounded fan-out / runaway spend** | Concurrency caps remain 3C's; breaker pauses background work via the single control (R10); no launch seam exists to bypass it today | §6 row 5 + row 16; `sdlc.cost.breach` event count vs `sdlc.async.paused` event count must pair 1:1 (audit query, D-E10) |
| **E-1** | **Pricing-unit/scale error** — staff records per-1K or wrong-currency price; every estimate silently off by 10× | `model_pricing` stores explicit per-1M integer minor units + `sourceLabel`; staff-only writes with `createdById`; no auto-import | Assertion: fixture recomputation — for every call with provider usage **and** unexpired pricing, sweep recompute equals stored posting exactly (`\|posted − recompute\| == 0`); range assertions (`price ≥ 0`, safe-integer) at write |
| **E-2** | **Double promotion** — same posting promoted into `finance_entries` twice, inflating project cost | Expected-value CAS + idempotency record inside the promotion action (D-E8); `finance_entries` itself stays append-only human ledger | Audit query: count `finance_entries` rows per posting reference — must be ≤ 1; promotion test row (§6 WP-E5) asserts second call is a no-op |
| **E-3** | **Breaker side-effect mismatch** — pause fires without a recorded breach, or breach recorded while control stays `resumed` (silent no-op) | Breaker only calls the exported control functions (R10); breach event and control transition emitted in one logical step; resume requires recorded decision | Audit query: `sdlc.cost.breach` events ⇔ `sdlc.async.paused` control events; test: open ⇒ `claimTask` = `paused`; resume-without-decision ⇒ refused |

Residual risks recorded, not solved: 3C partiality (§10.3), global-pause blast radius (D-E4), and
the never-enabled flag posture means runtime behaviour stays unproven until a future operational CR
— that is by design (fail-closed, workflow P2).

## 10. Findings register, merge order, shared-file constraints

### 10.1 Findings opened during this preflight

| ID | Severity | Finding | Disposition |
| :--- | :--- | :--- | :--- |
| F-03E-1 | High | Issue #21 (3C) CLOSED with checked acceptance boxes while `evidence/phase3-cr-3c.md` states "partial work in progress", "no production admission caller, executor, scheduler or parent-resumption adapter", "do not use this as 3E exit evidence" | 3E depends on the **verified code surface only** (§3.3); remaining 3C scope carried in §10.3; owner may want the issue/evidence discrepancy reconciled (owned by the 3C follow-up, unfiled — no number invented) |
| F-03E-2 | Info | Brief's "one of 66 existing call sites" for `requireStaffAccess` measured as 64 call expressions in `actions.ts` (66 mentions), 86 calls across `src/` | Corrected counts used in §3.2; no action needed beyond citing real numbers |
| F-03E-3 | Info | Tooling-pin anchor drift: `tests/tooling-loader.test.mjs:59-62` → actual inventory `:12-33`, test `:62-66` | Real anchors used throughout |
| F-03E-4 | Medium | Workflow §5 declares "automatic" secret-scan/deny-list checks, but this repo scripts no security-review gate (`package.json` has no `qa:security-review` and no docs-consistency/scope/readiness scripts) | Recorded here as a finding; the human security review stays a process gate; no nonexistent command listed anywhere in §8 |
| F-03E-5 | Info | `isResumed` anchor drift: brief `~:69` is the claim refusal line; definition is `tasks.ts:46` | Real anchors used (§3.3) |

### 10.2 Inherited findings F-3D-1 … F-3D-5 (3D owner-decision record §6, read this session)

| ID | Finding (short) | 3E disposition | Owning CR / action (never invented numbers) |
| :--- | :--- | :--- | :--- |
| F-3D-1 | Model-backed gate advisory path not delivered; needs own flag/CR | **Leaves** — out of 3E scope; 3E estimation likewise makes no provider call | A future gates-advisory CR (unfiled; owner to file) |
| F-3D-2 | Guard serialization amendment (`project_phases.version` CAS or deployment-wide mutex) | **Leaves** — 3E never touches `writeProjectPhaseStatus` or phase tables | The 3D guard-amendment CR named in the decision record §6 (unfiled) |
| F-3D-3 | Owner call on D2 reviewer-slot strictness (block vs ignore missing metadata) | **Leaves** — no reviewer-separation surface in 3E | Owner decision / gates follow-up (unfiled) |
| F-3D-4 | `verify (20)`/`verify (22)` **required**-check status unverifiable (protection API 403) | **Leaves** — but 3E **obeys** it: §8 never claims the legs are required; PR-head green is evidence, not policy | GitHub repository administrator action (settings, not a CR) |
| F-3D-5 | `npm start` without `DATABASE_URL` writes 0-byte `ratih.db` at repo root | **Leaves** — 3E mitigates procedurally: `git status --porcelain` before every commit; never commit `ratih.db`, `toolspace-dev/`, `tsconfig.tsbuildinfo`, scratch DBs, `-wal`/`-shm` | Original CR-3B finding P-21 / a DB-hygiene CR (unfiled) |

Leave ≠ ignore: each owner is named above; 3E closes none of F-3D-1…5 and claims none as resolved.

### 10.3 Merge order, 3C dependency, shared-file constraints

1. **Prerequisite order:** owner approval of this plan + §11 → security-review plan → implementation
   branch (one CR = one branch = one PR). Schema order: 3A (merged) → 3C (partial, merged) → 3D
   (merged) → **3E generates after `20261202233104_living_red_skull`**.
2. **What 3E can call today vs what it waits on:**

   | Can call today (verified §0/§3.3) | Waits on (3C completion — issue #21 remainder, unfiled follow-up) |
   | :--- | :--- |
   | `pauseBackgroundTasks()` / `resumeBackgroundTasks()` (`tasks.ts:193-194`) — inert while flags off | **Launch/admission API** — none exists (grep 0 hits); "refuse new launches" has no seam until it lands; WP-E4 must not fabricate one |
   | `claimTask` refusal `paused` + control fencing (`:69`, `:182-186`) for breaker tests | Safe reclaim / attempt+1 retry (3C evidence: unimplemented; dead-letter only) |
   | `agent_async_tasks`/`agent_async_task_events` rows + unique keys for correlation | Parent-resumption delivery (ledger marker only today) |
   | `sdlc.async.*` events written by `setControl` transitions | 3C exit evidence pack (its evidence file disclaims completeness) |
   | 3C test precedents (`sdlc-async-controls/restart`) for pause/foreground fixtures | Any `runner.ts`/scheduler — must inherit pause by going through `claimTask` |

3. **Shared-file constraints:** `src/db/schema.ts` — append only the three approved object groups,
   coordinate rebase if another branch moves the migration head (regenerate, never hand-edit);
   `.env.example` — only the two `=false` lines + comments, same commit as `cost/flags.ts`;
   `src/app/actions.ts` — promotion action near existing finance/staff actions, preserve
   `"use server"`/revalidation conventions; `src/lib/ai-calls.ts` — flag-gated one-liner hooks only,
   no signature changes to `recordAiCall`; `src/lib/finance.ts`, `finance_entries`,
   `src/lib/sdlc-harness/async/tasks.ts`, `gates/**`, `delegation/**`, `registry.ts`,
   `tests/tooling-loader.test.mjs`, `tests/support/*` — **read/reuse only, zero edits**;
   `compose.yaml`, `Dockerfile`, `sidecar/**`, `sandbox-worker/**`, CI workflows — untouched.

## 11. Owner decisions required before implementation

Each item is unresolved in the master plan or has two defensible semantics. Recommendations are
planning recommendations, **not approvals**. Reversibility = undo within one day (flags are off, so
all of these are code-revert-only until enablement, which this CR never authorizes).

### D-E1 — Posting granularity: per provider call or per task/run?

- **Options:** (a) **one posting per `ai_calls` row** (provider attempt), posting key derived from
  `callId` + pricing identity; task/run totals derived by query over correlation columns
  (recommended); (b) one aggregated posting per task/run, emitted at task terminal state;
  (c) both (per-call rows plus periodic roll-up postings).
- **Gives up:** (a) gives up pre-aggregated task rows (roll-ups computed on read); (b) gives up
  direct call-level reconciliation — §8.5 row 4 ("postings reconcile to `ai_calls` **by key**") is
  naturally per-call, and with no launch/terminal API today (§10.3) there is no task-terminal event
  to post on; (c) doubles storage and introduces roll-up idempotency as a second key space.
- **Reversibility:** high — posting key scheme is internal; no flag is on.
- **Recommendation:** (a). **Tag: `changes code`.**

### D-E2 — Are `unknown`-cost events posted, or recorded only as gaps?

- **Options:** (a) **no posting row for `unknown`**; the gap is derivable (an `ai_calls` row with
  missing usage or no unexpired pricing match and no posting) — recommended; (b) post a zero-amount
  row with `cost_status:"unknown"` + method label; (c) track gaps only in `sdlc.cost.*` audit lines.
- **Gives up:** (a) gives up an explicit gap counter table (queries must derive it); (b) gives up
  the invariant "every posting is a real integer amount" and risks zero rows being summed as money;
  (c) gives up durable, queryable gap rows (audit lines are telemetry, not ledger — `audit.ts:5-8`).
- **Reversibility:** high — additive either way.
- **Recommendation:** (a), with the gap documented as a derived reconciliation column in the
  evidence pack. **Tag: `changes code`.**

### D-E3 — Default budget policy for a scope with no budget row

- **Options:** (a) **no budget row ⇒ no limit** (observation continues; breaker cannot open for
  that scope; missing-coverage is reported as a derived metric) — recommended; (b) no budget row ⇒
  treated as zero budget when `SDLC_COST_BUDGETS_ENABLED` is on (fail-closed: every unconfigured
  scope refuses background work); (c) a global default ceiling constant in code.
- **Gives up:** (a) gives up spend protection for unconfigured scopes (T-10 residual until budgets
  are seeded); (b) gives up rollout viability — enabling the budgets flag with no seeded rows would
  pause all background work immediately; (c) gives up explicitness — a hidden code ceiling is
  unauditable policy.
- **Reversibility:** high — policy function, flags off.
- **Recommendation:** (a) plus mandatory visibility of unconfigured scopes in the evidence pack;
  if the owner wants (b), seeding budgets becomes a rollout precondition. **Tag: `changes code`.**

### D-E4 — Breaker behaviour: running tasks, new launches, and scope

- **Ruled already (not reopened):** breach ⇒ **pause** background tasks **and** refuse new
  launches; resume only by recorded decision; foreground never blocked (master plan §3.4, §8.5 row
  5, §12 item 6). Running tasks transition `running → paused` per the §4.2 state diagram, using the
  existing `setControl` fencing (a fenced claim resumes to `dead_letter` when `attempt > 0`,
  `tasks.ts:186` — existing 3C semantics, cited not changed).
- **Open options (scope):** (a) **global pause via the single existing control** — a breach in any
  scope pauses/refuses *all* background tasks (recommended: it is the only pause path R10 allows);
  (b) per-scope selective pause — requires a second, scoped pause mechanism (rejected unless the
  owner amends the master plan's reuse ruling); (c) refusal-only, no pause — running tasks drain
  (contradicts §8.5's pause requirement).
- **Gives up:** (a) gives up scope precision (one project's breach fences unrelated background
  work — blast radius accepted and detected via paired events, E-3); (b) gives up the single-control
  invariant; (c) gives up immediate spend stop.
- **Reversibility:** high — breaker is flag-gated; control row can be resumed.
- **Recommendation:** (a), with the blast radius documented. **Tag: `changes code`.**

### D-E5 — Pricing `effective-to` expiry semantics

- **Options:** (a) `effectiveTo` **nullable; `null` = never expires** — explicitly reusing the
  gates-ledger rule (`isExpired`, `gates/ledger.ts:197-201`, returns `false` for `null`; stated
  here, not re-derived); estimate uses rows where `effectiveFrom ≤ now < effectiveTo` (or
  `effectiveTo` null); expired ⇒ `unknown` (recommended); (b) both bounds always required
  (fail-closed on missing `effectiveTo`); (c) expiry softens to a "stale pricing" warning label
  while still estimating.
- **Gives up:** (a) gives up forced periodic re-review of evergreen prices; (b) gives up simple
  evergreen rows and adds write-time friction for no correctness gain; (c) gives up the
  "expired ⇒ unknown, no fallback guess" strictness of §8.5 row 2 (it would weaken a control).
- **Reversibility:** high — column semantics decided before any row exists.
- **Recommendation:** (a); reject (c) as a weakening of §8.5. **Tag: `changes code`.**

### D-E6 — Flag interaction: is `SDLC_COST_BUDGETS_ENABLED` subordinate to `SDLC_MODEL_COST_ENABLED`?

- **Options:** (a) **yes — budgets/breaker require the cost master exactly `"true"`** (mirrors 3D's
  ratified D1: risk flag subordinate to its master; `async/flags.ts:5-7` AND-pattern) — recommended;
  (b) the budgets flag works standalone (breaker can run from manually seeded budgets without
  estimation); (c) audit-only budget evaluation while the master is off.
- **Gives up:** (a) gives up standalone breaker rollout (breaker inert until master on — fine while
  both are never enabled anyway); (b) gives up a single master-gate mental model and creates two
  independent ways to reach pause; (c) gives up fail-closed clarity (records with no runtime effect
  confuse operators — rejected in 3D D1 for the same reason).
- **Reversibility:** high — one boolean helper.
- **Recommendation:** (a). **Tag: `changes code`.**

### D-E7 — Does promotion surface in `/finance` UI or only as a server action?

- **Options:** (a) **server action only in this CR** (no UI; reachable via server-side flow,
  documented) — recommended; (b) a `/finance` promotion control added in the same CR;
  (c) UI in a follow-up CR after 3E ships dormant.
- **Gives up:** (a) gives up discoverability (staff use an action endpoint until a UI ships);
  (b) gives up size discipline — UI widens the security-review surface of an L CR and couples
  finance page rendering to a flag that is never turned on; (c) gives up shipping UI in the first
  PR, but keeps scope as classified.
- **Reversibility:** high — UI is additive.
- **Recommendation:** (a), with (c) as the natural follow-up. **Tag: `changes code`.**

### D-E8 — How is promotion idempotent without touching `finance_entries` or breaking append-only?

- **Options:** (a) **promotion marker recorded inside `agent_cost_postings`** (entry/kind field +
  unique index on the promoted source posting key; the promotion CAS checks it before appending to
  `finance_entries`) — recommended: append-only, no new table (R3), unique key gives exactly-once;
  (b) `UPDATE` the posting with `promotedAt` — breaks the §6 row 6 append-only proof; (c) no local
  marker — rely on scanning `finance_entries.description` for the posting reference (weak: string
  matching, no DB guarantee, and `finance_entries` semantics must not absorb new meaning).
- **Gives up:** (a) gives up a pure "postings are only cost rows" aesthetic (the table gains a
  marker row kind — owner confirms this fits the approved object); (b) gives up append-only (R3/§6);
  (c) gives up referential certainty.
- **Reversibility:** high — decided before the table exists.
- **Recommendation:** (a). **Tag: `changes code`.**

### D-E9 — Which server-side authority set gates promotion?

- **Options:** (a) **`requireStaffAccess()` session mode + `financeAccess(...).canWrite`
  composition** (staff must hold a write-capable finance view; both rules exist today and stay
  byte-identical — this decision only *ratifies* their composition for the new action) —
  recommended; (b) `requireStaffAccess()` alone (any staff may promote); (c) a new finance-role
  list (e.g. reuse `REVENUE_WRITE_VIEWS` ceo/cfo).
- **Gives up:** (a) gives up nothing new — it reuses R7 unchanged; (b) gives up least-privilege
  (any staff session could inject ledger rows — weakens the human/staff-created rule); (c) gives up
  `financeAccess` as the single write gate and invents policy the master plan did not approve.
- **Reversibility:** n/a for (a) — no rule changes; the action simply consults existing gates.
- **Recommendation:** (a). **Tag: `ratifies only`** — the ruling (R7) already fixes
  `financeAccess`; this item asks the owner to confirm the composition, not to change a rule.

### D-E10 — Where do breaker/breach events live?

- **Options:** (a) **bounded `sdlc.cost.*` audit lines through the delegation-audit sink pattern**
  (`src/lib/sdlc-harness/delegation/audit.ts:17-40`: registered-name pattern, redacted, capped, no
  table) + the `sdlc.async.paused/resumed` rows `setControl` already appends — recommended, matches
  master plan §1.3 ("audit — bounded structured … cost events") and §10.3 monitoring list;
  (b) a new `cost_breaker_events` table — **not** in the approved object list (R3), would need a
  §12 item 8 amendment; (c) store breach records as postings — conflates telemetry with money (D-E2).
- **Gives up:** (a) gives up a durable queryable breaker ledger (audit lines are the established
  telemetry channel; the durable state is the control row + postings); (b) gives up scope/minimalism;
  (c) gives up ledger purity.
- **Reversibility:** high — no table either way for (a).
- **Recommendation:** (a), with the 1:1 pairing query from §9 E-3 as the detector. **Tag: `changes code`.**

## 12. Final planning statement

This document is a Stage 2 plan only. Nothing was implemented, enabled, staged, migrated, tested,
committed earlier, filed, or released by it; no issue, PR, comment, label, flag, `.env.example`
line, or CI file was created or changed; no local check beyond the read-only preflight of §0 was
executed, and every anchor above comes from a read performed in this session (drifts recorded in
§10.1). Implementation requires the owner's explicit approval of **this** document and its §11
decisions, its own PR from a dedicated branch, the mandatory human security review of the
finance-sensitive diff, and the full §8 evidence pack. Both cost flags remain `false` everywhere,
always — no enablement step exists in this CR, including after merge.
