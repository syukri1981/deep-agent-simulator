# CR-3C.2 — Durable asynchronous work completion: execution evidence

```text
CR:         CR-3C.2 (issue #35; parent partial sub-CR #21 / PR #29; Phase 3 tracking #18)
Plan:       docs/change-requests/20261203T070033Z-cr-phase3-cr-3c-async-completion-execution-plan.md
            (Status: approved 2026-12-03 — owner GO; §11 recommendations D-C2.1(a)…D-C2.5(a) accepted)
Prior Evid: docs/change-requests/evidence/phase3-cr-3c.md (immutable partial POC record; untouched per workflow P5)
Baseline:   488f09984e92534975912adf31f78abcd8bf2e88 (origin/main at branch point)
Branch:     arena/3874840e-deep-agent-simulator (PR #34)
Written:    2026-12-03 (UTC), after Stage 4 local verification
```

**Status: implemented and locally verified; PR `#34` updated for clean-checkout CI and mandatory human security review.**
This file records what was built and what was actually run. Nothing here enables
`SDLC_ASYNC_TASKS_ENABLED`, authorizes a canary, or approves a production rollout — all flags
remain `false` everywhere, including after merge. Post-merge `main` 6/6 CI and recorded human
security review remain required before CR-3C flips from FAIL → PASS on CR-3F's §0 entry gate.

## 1. Approval record

Owner approval (2026-12-03 UTC, session):

> "Approved. **GO** for CR-3C.2 in `docs/change-requests/20261203T070033Z-cr-phase3-cr-3c-async-completion-execution-plan.md`"

Recorded per plan §11: all recommended options **D-C2.1(a)…D-C2.5(a)** apply, with all standing
Phase 3 invariants preserved (`SDLC_ASYNC_TASKS_ENABLED=false`, 21-tool registry frozen, zero
public HTTP route / cron / daemon / production executor / chat-path wiring, zero schema migration,
CR-3E single-pause-path invariant in `tests/sdlc-cost-boundaries.test.mjs:73-93` preserved
verbatim, committed `phase3-cr-3c.md` untouched, every commit carrying the `cr-3c2` slug and zero
issue-closing keywords).

## 2. §11 decision outcomes (all accepted as recommended)

| Decision | Chosen option | What shipped |
| :--- | :--- | :--- |
| **D-C2.1** admission visibility | **(a)** internal server-only seam in `async/tasks.ts` | Exported `admitTask` gated by `asyncTasksEnabled()`, `isResumed(tx)`, and `validBindings(tx)`; zero HTTP route, zero model tool, no fire-and-forget launch |
| **D-C2.2** retry-safety classification | **(a)** zero-schema `isRetrySafe(row)` callback defaulting `() => false` | `reconcileExpiredClaimsWithPolicy` reclaims `running -> queued` only when `isRetrySafe(row)` is true and `attempt < maxAttempts`; unknown/default tasks dead-letter immediately (`unsafe_retry`) |
| **D-C2.3** parent-resumption receipt | **(a)** zero-schema transactional CAS on `resumeStatus` + local receipt fixture | `consumePendingResumptions` couples `resumeStatus: "pending" -> "resumed"`, `sdlc.async.parent_resumed`, and caller handler inside one `BEGIN IMMEDIATE` tx; rolls back cleanly on mid-tx error; honours master §12.8 two-table approval |
| **D-C2.4** WP-C1 compatibility scope | **(a)** scratch-DB `db:migrate` ×2 + flag-off dropped-table boot + backup/restore | Proven in `tests/sdlc-async-schema.test.mjs` and Stage 4 live `next start` dropped-table `/api/health` 200 smoke |
| **D-C2.5** issue bookkeeping | **(a)** new tracking sub-issue linked to `#18` & `#21` | Filed issue `#35` (`CR: Phase 3 — 3C.2 Durable asynchronous work completion`) |

## 3. Delivered work packages & gap closure (`G-1`…`G-6`)

| WP | Commit | Gaps closed | Key artifacts |
| :--- | :--- | :--- | :--- |
| Stage 2 plans | `c4dbde7` | — | `20261203T063313Z-cr-phase3-cr-3f-dogfooding-execution-plan.md`, `20261203T070033Z-cr-phase3-cr-3c-async-completion-execution-plan.md` |
| **WP-C2.1** | `8e6ce07` | **G-1** (admission/idempotency + CR-3E `F-03E-2`) | `admitTask` in `src/lib/sdlc-harness/async/tasks.ts`; `tests/sdlc-async-tasks.test.mjs` |
| **WP-C2.2** | `432edfb` | **G-2, G-3, G-4** (bounded runner, safe reclaim, timeout late completion, parent-resume-once) | `src/lib/sdlc-harness/async/runner.ts` (`32/2/30s`); `scripts/qa-async-reconcile.mjs`; `tests/sdlc-async-reconcile.test.mjs`; real-SIGKILL safe-reclaim in `tests/sdlc-async-restart.test.mjs` |
| **WP-C2.3** | `f3ba0f9` | **G-5** (closed error codes, redacted sink, statement spy, flag-off zero-read, static boundaries) | `src/lib/sdlc-harness/async/audit.ts`; `sanitizeAsyncDetail` in `tasks.ts`; `tests/sdlc-async-audit.test.mjs`; `tests/sdlc-async-flags.test.mjs` |
| **WP-C2.4** | `0d09064` | **G-6a** (WP-C1 compatibility & backup/restore) | `tests/sdlc-async-schema.test.mjs` (`db:migrate` ×2, backup/restore, dropped-table flag-off probe) |
| **WP-C2.5** | (this commit) | **G-6b** (docs & completion evidence) | `README.md` async section; this file (`docs/change-requests/evidence/phase3-cr-3c-completion.md`) |

## 4. Master plan §8.3 reconciliation matrix (all 5 rows proved)

| §8.3 Row | Status | Verified proof |
| :--- | :--- | :--- |
| **1. Restart reclaim** | **PASS** | `tests/sdlc-async-restart.test.mjs`: (a) real `SIGKILL` on spawned claimant (`attempt=1`) + deterministic simulated lease expiry + `reconcileExpiredClaimsWithPolicy({ isRetrySafe })` ⇒ reclaimed `running -> queued` + `sdlc.async.reclaimed`, old token rejected (`stale`), claimed `attempt=2`, reclaimed, claimed `attempt=3` (`maxAttempts`), next expiry ⇒ `dead_letter` (`exhausted`) + `sdlc.async.dead_letter_escalation`; (b) default fail-closed `isRetrySafe: () => false` ⇒ immediate `dead_letter` (`unsafe_retry`). |
| **2. Two-runner CAS** | **PASS** | `tests/sdlc-async-restart.test.mjs`: two independent spawned Node processes race `claimTask` on one scratch DB ⇒ exactly 1 winner (`attempt=1`), 1 loser (`not_claimable` or `busy`), exactly 1 `sdlc.async.claimed` event. |
| **3. Late terminal completion** | **PASS** | `tests/sdlc-async-reconcile.test.mjs` + `tests/sdlc-async-controls.test.mjs`: (a) `sweepDeadlines` transitions to `timed_out` + `sdlc.async.timed_out_cleanup_intent`, then `completeTask` submitted **twice** with old `(token, attempt)` ⇒ both `stale`, terminal status unchanged, 2 `sdlc.async.completion_rejected` events; (b) cancel & pause late-completion rejection retained and green. |
| **4. Parent-resume-once** | **PASS** | `tests/sdlc-async-reconcile.test.mjs`: `consumePendingResumptions` with scratch-DB `qa_parent_receipts` (`task_id PRIMARY KEY`): (a) mid-tx throw rolls back both receipt and CAS (`resumeStatus` stays `"pending"`, 0 receipts); (b) success commits 1 receipt + `resumeStatus: "resumed"` + 1 `sdlc.async.parent_resumed` event atomically; (c) re-running twice ⇒ `{ resumed: 0, failed: 0 }`, 0 additional receipts/events. |
| **5. Breaker pause** | **PASS** | `tests/sdlc-async-reconcile.test.mjs` + `tests/sdlc-cost-boundaries.test.mjs`: `pauseBackgroundTasks()` refuses `admitTask` (`paused`, closing `F-03E-2`) and `claimTask` (`paused`), fences in-flight completion (`stale`), allows `sweepDeadlines()` on expired paused rows, leaves foreground `agents`/`ai_calls` unaffected, and `resumeBackgroundTasks()` restores admission/claims; `tests/sdlc-cost-boundaries.test.mjs:73-93` single-pause-path scan passes unmodified. |

## 5. Stage 4 local verification results (2026-12-03 UTC, Node v22.22.3)

| # | Check | Command | Observed result |
| :--- | :--- | :--- | :--- |
| 1 | Clean install | `npm ci --ignore-scripts` | **PASS** (`added 620 packages, and audited 621 packages`) |
| 2 | Typecheck & lint | `npm run typecheck && npm run lint` | **PASS** (0 errors, 0 warnings) |
| 3 | Full test suite | `RADOF_SCRATCH_TEMPLATE=... npm test` (`--test-concurrency=2`) | **PASS** (`206` top-level tests, `392` total tests, `392` pass, `0` fail, `0` skipped; includes all 7 `sdlc-async-*` test files, `sdlc-cost-boundaries`, `tooling-loader` 21 tools, `env-example`) |
| 4 | Offline reconcile QA | `node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-async-reconcile.mjs` (+ `--negative-control`) | **PASS** (`6/6 checks passed`, exit `0`; `--negative-control` `6/7`, exited non-zero as expected) |
| 5 | Delegation & skills | `npm run qa:delegation && npm run skills:sync -- --check` | **PASS** (`qa-delegation` `14/14` passed; `Validated 1 skill bundle(s).`) |
| 6 | Build & boot smoke | `npm run build` + `next start` (migrated DB and dropped-async-table DB, flags off) | **PASS** (`next build` succeeded; migrated DB: `/api/health` `{"ok":true}` HTTP `200`, `/` HTTP `307` → `/login`, `/login` HTTP `200`; dropped-table DB with `0` async tables: `/api/health` `{"ok":true}` HTTP `200`) |
| 7 | Migrations & health | `npm run db:generate` + `db:migrate` ×2 + `npm run radof-tool -- health --json` | **PASS** (`No schema changes, nothing to migrate`; both `db:migrate` runs succeeded; `radof-tool` `{"schemaVersion":1,"command":"health","ok":true,...}`) |
| 8 | Frozen-path diff | `git diff 488f09984e92534975912adf31f78abcd8bf2e88..HEAD --name-only -- .github compose.yaml Dockerfile sidecar sandbox-worker src/lib/sdlc-harness/cost tests/sdlc-cost-boundaries.test.mjs tests/tooling-loader.test.mjs docs/change-requests/evidence/phase3-cr-3c.md .env.example src/db/schema.ts drizzle` | **PASS** (empty diff) |

## 6. Clean-checkout CI & human security review status

- **PR `#34` head CI:** pending push of WP-C2.5 commit (will be verified by full 40-char SHA via `GET /actions/runs?head_sha=<sha>` across `verify (20)`, `verify (22)`, `sidecar-verify`, `sidecar-topology`, `sandbox-verify`, `sandbox-topology`; `verify` legs are not claimed as branch-protection requirements due to unresolved `F-3D-4`).
- **Mandatory human security review:** **pending** owner (`syukri.suwandha.1981@gmail.com`) review of PR `#34` diff before merge.
- **Post-merge `main` CI:** **pending** merge of PR `#34` (must reach 6/6 green on the post-merge `main` full 40-char SHA before CR-3C is marked PASS on CR-3F's §0 entry gate).
