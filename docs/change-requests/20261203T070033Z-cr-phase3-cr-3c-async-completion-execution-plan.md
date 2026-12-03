# CR-3C.2 — Durable asynchronous work completion: Stage 2 execution plan

```text
Version:    20261203T070033Z
Status:     draft — awaiting explicit owner approval (Stage 2 → 3 requires a GO)
Supersedes: none (completion follow-up to partial PR #29 / 20261202T170752Z-cr-phase3-cr-3c-async-execution-plan.md;
            does not alter or rewrite committed docs/change-requests/evidence/phase3-cr-3c.md)
CR Issue:   TBD — new CR-3C.2 issue (or #21 reopen per §11 D-C2.5); Phase 3 tracking #18 (OPEN);
            parent partial sub-CR #21 (CLOSED, PR #29); unblocks #24 (CR-3F entry gate) & F-03E-1/2 (#23)
ADR:        docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md
            (Decision 2: RATIH-local durable task ledger + bounded reconciliation runner)
Plan:       docs/change-requests/20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
            (§3.2 D2 Option A; §4.2; §6 CR-3C WP-C1…WP-C5; §7 T-4/T-5/T-11/T-12; §8.3/§8.6/§8.8; §9.1 3C row)
Prior Plan: docs/change-requests/20261202T170752Z-cr-phase3-cr-3c-async-execution-plan.md
            (D-C1…D-C7 owner-approved recommendations recorded in phase3-cr-3c.md)
Baseline:   syukri1981/deep-agent-simulator @ 488f09984e92534975912adf31f78abcd8bf2e88
            (origin/main == HEAD; verified 2026-12-03 UTC)
Branch:     arena/3874840e-deep-agent-simulator (session branch; active; not renamed)
Workflow:   docs/agentic-change-request-workflow.md (§1 P1–P7; §4 Stage 2; §6 DoD; §8)
Versioning: docs/document-versioning.md (§1 UTC stamp naming; §3 immutability)
```

> **Planning-only artifact.** This document is the Stage 2 execution plan for **CR-3C.2**, the
> completion follow-up to partial PR `#29` (CR-3C) designed to flip CR-3C's CR-3F entry-gate status
> from **FAIL → PASS** (`F-03F-1`) and unblock CR-3E's admission-refusal seam (`F-03E-1/2`). It
> creates **no** application code, schema, migration, dependency, `.env` / `.env.example` entry,
> feature flag, CI edit, compose/Dockerfile/sidecar/sandbox-worker edit, issue, PR, or release.
> Implementation starts **only** after the owner (`syukri.suwandha.1981@gmail.com`) selects §11
> decisions `D-C2.1`…`D-C2.5`, grants explicit **Stage 2 → 3 GO** for this document, and (before
> merge) records the mandatory human security review. **`SDLC_ASYNC_TASKS_ENABLED` remains `false`
> everywhere, including after merge.** No issue-closing keyword appears anywhere in this document
> or its planned commits.

---

## 0. Issue-mode preflight & 3C gap audit

### 0.1 Baseline & repository state (read-only, 2026-12-03 UTC)

| Preflight item | Verified finding (command / file:line / API) |
| :--- | :--- |
| Baseline SHA & CI | `HEAD = origin/main = 488f09984e92534975912adf31f78abcd8bf2e88` (PR #33 CR-3E merged `2026-12-03T06:04:08Z`). Main push CI run **47047220559** (`ci`, `push`) **completed/success 6/6** (`verify (20)`, `verify (22)`, `sidecar-verify`, `sidecar-topology`, `sandbox-verify`, `sandbox-topology`). Branch protection API returns HTTP 403 (`F-3D-4`; `verify` legs not claimed required). |
| Existing 3C code | `src/lib/sdlc-harness/async/` contains **only** `flags.ts` (8 lines) and `tasks.ts` (195 lines). **Absent:** `runner.ts`, `audit.ts`, `scripts/qa-async-reconcile.mjs`, and any `admitTask` function. |
| Existing 3C schema | `agent_async_tasks` (`src/db/schema.ts:1328-1355`) and `agent_async_task_events` (`:1358-1365`), created by `drizzle/20261202172455_superb_cannonball/`. Current migration head is `drizzle/20261203050951_loose_kabuki/` (3E). |
| Existing 3C tests | `tests/sdlc-async-schema.test.mjs` (24 lines), `tests/sdlc-async-controls.test.mjs` (100 lines), `tests/sdlc-async-restart.test.mjs` (70 lines), helper `tests/support/sdlc-async-claim-child.mjs` (25 lines). **Absent:** `tests/sdlc-async-tasks.test.mjs`, `tests/sdlc-async-flags.test.mjs`, `tests/sdlc-async-reconcile.test.mjs`, `tests/sdlc-async-audit.test.mjs`. |
| CR-3E coupling guard | `tests/sdlc-cost-boundaries.test.mjs:73-93` asserts globally across `src/**/*.ts` that: (1) `pauseBackgroundTasks(` and `resumeBackgroundTasks(` appear **only** in `async/tasks.ts` and `cost/budget.ts`, and (2) `"__sdlc_async_pause_control__"` appears **only** in `async/tasks.ts`. CR-3C.2 must preserve this invariant verbatim (`F-03C2-1`). |
| Issues & PRs | `#18` OPEN; `#21` (3C) CLOSED (`completed`, 0 comments, PR `#29` merge `4ffc76b2501cc7c1dbf2646aa5834d18d05cdc62`, push CI run `46985783103` ended `cancelled`); `#24` (3F) OPEN & BLOCKED on 3C (`F-03F-1`). |
| Flags & registry | `SDLC_ASYNC_TASKS_ENABLED=false` (`.env.example:313`); `asyncTasksEnabled()` requires `SDLC_ASYNC_TASKS_ENABLED === "true" && delegationEnabled()` (`async/flags.ts:4-7`). Registry frozen at **21 tools** (`tests/tooling-loader.test.mjs:12-33,62-66`). |
| Local checks | **not run — docs-only planning session** (no install, typecheck, lint, test, build, or migrate executed). |

### 0.2 Exact gap inventory from `docs/change-requests/evidence/phase3-cr-3c.md`

| # | WP / §8.3 row | Self-reported gap (`phase3-cr-3c.md` line ref) | CR-3C.2 deliverable closing it |
| :--- | :--- | :--- | :--- |
| **G-1** | WP-C2 Admission & idempotency | *"WP-C2 lacks the private server-resolved admission/idempotency implementation and its concurrency tests"* (`:13`); tests insert raw rows instead of calling an admission seam. | **WP-C2.1**: server-resolved `admitTask` + paused-sentinel refusal + unique launch/idempotency/hash-conflict concurrency tests (`tests/sdlc-async-tasks.test.mjs`). |
| **G-2** | WP-C3 / §8.3 Row 1 Safe reclaim | *"WP-C3 lacks the safe retry/reclaim path"* (`:13`); *"safe reclaim/attempt+1 is not proved"* (`:33`); `tasks.ts:154-164` dead-letters all expired claims unconditionally. | **WP-C2.2**: `runner.ts` bounded reconciliation with explicit safe-retry reclaim (`running → queued`, `attempt+1 ≤ maxAttempts`, then dead-letter) + real-SIGKILL safe-reclaim test in `tests/sdlc-async-restart.test.mjs` + `scripts/qa-async-reconcile.mjs`. |
| **G-3** | WP-C3 / §8.3 Row 3 Timeout late completion | *"timeout-specific late completion still to test"* (`:41`). | **WP-C2.2**: `tests/sdlc-async-reconcile.test.mjs` sweeps deadline → `timed_out` + `timed_out_cleanup_intent`, then submits `completeTask()` twice with the old `(token, attempt)` ⇒ `stale` + `completion_rejected`. |
| **G-4** | WP-C3 / §8.3 Row 4 Parent-resume-once | *"Pending parent resumption is only a ledger marker, not delivery or an exactly-once parent effect"* (`:11`); *"parent intent delivery/receipt and once-only effect not implemented"* (`:42`). | **WP-C2.2**: `consumePendingResumptions` transactional CAS (`resumeStatus: "pending" → "resumed"`) paired with an idempotent local parent-receipt fixture (per 3C plan D-C7; chat path remains untouched) + crash-between-claim-and-receipt test. |
| **G-5** | WP-C4 Statement spy, redaction & boundaries | *"WP-C4 lacks comprehensive statement-spy and redaction canary coverage"* (`:13`); `async/audit.ts` absent. | **WP-C2.3**: `async/audit.ts` (closed error vocabulary + redacted sink) + `tests/sdlc-async-audit.test.mjs` + `tests/sdlc-async-flags.test.mjs` (append-only statement spy, redaction canary, zero-DB-read flag matrix, no-spawn/no-fire-and-forget boundary scan). |
| **G-6** | WP-C1 Compatibility + WP-C5 Exit evidence & CI | *"WP-C1 is not fully verified: old-code/new-schema and new-code/old-schema compatibility and backup restoration have not been tested"* (`:13`); *"do not use this as 3C exit evidence"* (`:13`); PR #29 merged-SHA push run `46985783103` cancelled. | **WP-C2.4 + WP-C2.5**: compatibility & backup-restore evidence, README update, **new** immutable evidence file `docs/change-requests/evidence/phase3-cr-3c-completion.md`, PR-head + post-merge `main` 6/6 CI runs by full 40-char SHA, recorded human security review. |

---

## 1. Scope, non-goals, classification, and approval state

### 1.1 In scope (CR-3C.2 only)

Close gaps **G-1 through G-6** above so every acceptance row of master plan §6 CR-3C, §8.3, §8.6,
§8.8, and §9.1 is backed by executable tests, clean-checkout Node 20/22 CI on `main`, and a complete
exit-evidence file — moving CR-3C from **FAIL → PASS** on the CR-3F entry gate.

### 1.2 Explicit non-goals (preserved from 3C plan & Phase 3 rulings)

- **No public HTTP route, cron scheduler, daemon, or production work-launch caller** (3C plan D-C5
  stands: `admitTask` is an internal/test-injected server seam; no exported fire-and-forget launch
  API; `src/lib/agent-swarm.ts` untouched).
- **No chat-path or Phase 1A continuation wiring** (D1-A & D-C7 stand: `enqueueContinuation` and
  `src/app/api/deepagent/continue/route.ts` stay untouched; parent resumption uses an idempotent
  local receipt adapter/fixture and fails closed without one).
- **No edit to CR-3E modules or boundary tests** (`src/lib/sdlc-harness/cost/**` and
  `tests/sdlc-cost-boundaries.test.mjs` untouched; `pauseBackgroundTasks`, `resumeBackgroundTasks`,
  and `__sdlc_async_pause_control__` stay exclusively in `async/tasks.ts` — `F-03C2-1`).
- **No schema change by default** (recommended §11 `D-C2.2(a)` & `D-C2.3(a)` reuse the existing
  `agent_async_tasks` and `agent_async_task_events` tables verbatim with zero new migration; if the
  owner chooses an additive option in `D-C2.2(b)` or `D-C2.3(b)`, it must be generated via
  `npm run db:generate` after `drizzle/20261203050951_loose_kabuki/`).
- **No flag enablement, no new flag, no `.env.example` change** (`SDLC_ASYNC_TASKS_ENABLED=false` is
  already documented at `.env.example:313` and stays `false` everywhere, including after merge).
- **Frozen boundaries:** 21-tool registry untouched (`tests/tooling-loader.test.mjs`); no new
  dependencies or outbound HTTP calls; zero `child_process`/spawn inside
  `src/lib/sdlc-harness/async/**` (master §8.6); no edits to `compose.yaml`, `Dockerfile`,
  `sidecar/**`, `sandbox-worker/**`, `.github/workflows/**`, `src/proxy.ts`, `src/lib/auth/**`,
  `src/lib/project-phase-service.ts`, `src/lib/finance.ts`, or committed `phase3-cr-3c.md`.

### 1.3 Classification & governance gates

**L / high risk** (completes an already-merged XL subsystem without adding public ingress or
changing auth/approval/registry contracts; reuses approved `ADR-0005` Decision 2 and approved 3C
plan `20261202T170752Z`). Requires: explicit owner approval of **this** plan + §11 decisions
`D-C2.1`…`D-C2.5` (Stage 2 → 3 GO), clean-checkout PR-head + post-merge `main` CI (6/6), and a
**recorded human security review** (owner per master plan §12.11) of the diff before merge.

---

## 2. Verified current code surface (file:line citations)

| File & lines | Verified behaviour (read 2026-12-03 UTC) | Impact on CR-3C.2 |
| :--- | :--- | :--- |
| `src/lib/sdlc-harness/async/flags.ts:4-7` | `asyncTasksEnabled()` = `process.env.SDLC_ASYNC_TASKS_ENABLED === "true" && delegationEnabled()`. | Keep exact-literal AND; reuse in `admitTask` and `runner.ts`. |
| `src/lib/sdlc-harness/async/tasks.ts:11-14` | `CONTROL_ID = "__sdlc_async_pause_control__"`, `TERMINAL` (5 statuses), `BATCH_SIZE = 32`, `LEASE_MS = 30_000`. | Keep `CONTROL_ID` private to `tasks.ts` (`F-03C2-1`). |
| `tasks.ts:16-31` | `now(tx)` reads SQLite UTC epoch ms; `transition(tx, row, patch, event, at)` performs CAS `WHERE id AND version AND status` + atomic insert into `agent_async_task_events` at `sequence = row.version + 1`. | Reuse `now` and `transition` as the sole state-mutating mechanism for `admitTask`, safe reclaim, and `consumePendingResumptions`. |
| `tasks.ts:46-62` | `isResumed(tx)` requires control row `kind === "control" && status === "resumed"`; `validBindings(tx, row)` DB-verifies active project (`archivedAt IS NULL`), non-retired parent & child in `project_members`, `parentAgentId !== childAgentId`, and `rankLevel(parent.rank) <= rankLevel(child.rank)`. | Reuse `isResumed` and `validBindings` verbatim inside `admitTask` so admission and claim enforce identical authorization (`F-03C2-2`). |
| `tasks.ts:65-113` | `claimTask`, `cancelTask`, `completeTask` (writes `resumeStatus: "pending"` on terminal transitions and logs `completion_rejected` without status overwrite on stale/expired/paused completions). | Preserve all existing exports and signatures; zero regressions to `tests/sdlc-async-controls.test.mjs`. |
| `tasks.ts:130-164` | `reconcileBatch` calls `sweepDeadlines` (available with flags off for drain), `reconcileExpiredClaims` (currently dead-letters all expired claims with `unsafe_retry`), and `settleCancellations`. | Extend expiry reconciliation via `runner.ts` so safe-retry tasks reclaim (`running → queued`, `attempt < maxAttempts`) while unsafe tasks still dead-letter immediately. |
| `tasks.ts:168-195` | `setControl`, `pauseBackgroundTasks`, `resumeBackgroundTasks`. | **Do not call from `runner.ts`** (`F-03C2-1`); keep exclusive to `tasks.ts` + `cost/budget.ts`. |
| `src/db/schema.ts:1328-1365` | `agent_async_tasks` unique indexes: `(parentKey, launchKey)`, `(parentKey, idempotencyKey)`, `(externalTaskId)`; columns include `bodyHash`, `attempt`, `maxAttempts` (default 3), `deadlineAt`, `claimToken`, `claimExpiresAt`, `errorCode`, `resumeStatus` (default `"none"`). `agent_async_task_events` unique `(taskId, sequence)`. | All columns needed for `admitTask`, safe reclaim, and `resumeStatus: "pending" → "resumed"` already exist! Zero schema migration required under recommended `D-C2.2(a)` & `D-C2.3(a)`. |
| `tests/sdlc-cost-boundaries.test.mjs:73-93` | Source scan asserts exact caller lists for `pauseBackgroundTasks` / `resumeBackgroundTasks` (`async/tasks.ts` + `cost/budget.ts`) and `__sdlc_async_pause_control__` (`async/tasks.ts` only). | Hard compatibility gate verified in `npm test`. |
| `tests/support/sdlc-async-claim-child.mjs:1-25` | Child claimant catches `SQLITE_BUSY` → `{ok:false, code:"busy"}`, prints one JSON line, stays alive on win for parent `SIGKILL`. | Reuse directly for the new real-SIGKILL safe-reclaim test in `tests/sdlc-async-restart.test.mjs`. |

---

## 3. Threat model & risk register (delta for CR-3C.2)

| ID | Threat / failure mode | Mitigation / control | Detector / proving test |
| :--- | :--- | :--- | :--- |
| **T-4** (master §7) | **Replay / duplicate admission or reclaim** | Unique `(parentKey, launchKey)` & `(parentKey, idempotencyKey)` + `bodyHash` equality check (`admitTask`: matching hash ⇒ return existing id no-op; different hash ⇒ `conflict`); `claimTask` CAS + unique fencing token | Concurrent N-admission test (`tests/sdlc-async-tasks.test.mjs`); two-process race (`tests/sdlc-async-restart.test.mjs`) |
| **T-5** (master §7) | **Stale completion after timeout / cancel / pause** | `completeTask` rechecks `isResumed`, `status === "running"`, exact `(attempt, claimToken)`, `deadlineAt > at`, `claimExpiresAt > at`; late submission appends `completion_rejected` without mutating terminal state | Timeout double-submission & cancel/pause late-completion tests (`tests/sdlc-async-reconcile.test.mjs`, `sdlc-async-controls.test.mjs`) |
| **T-11** (master §7) | **Secret leakage in `detail`, error messages, or audit logs** | Closed error-code vocabulary (`ASYNC_ERROR_CODES`); fixed bounded messages (never echo raw exceptions/inputs); every `detail` / audit string masked via `redactMemory` (`src/lib/sdlc-harness/versioned.ts`) | Secret-canary test across `agent_async_task_events.detail` and captured `async/audit.ts` sink lines (`tests/sdlc-async-audit.test.mjs`) |
| **T-12** (master §7) | **Fire-and-forget regression** | `admitTask` is non-public/internal (`admitTaskForInternal` or test-injected per `D-C2.1`); `runner.ts` awaits every bounded pass with no detached promises, `setInterval`, or `child_process` | Export-inventory + source-scan boundary test (`tests/sdlc-async-audit.test.mjs`) |
| **C2-1** | **Breaking CR-3E single-pause-path invariant** | `runner.ts` & `audit.ts` never import/call `pauseBackgroundTasks`/`resumeBackgroundTasks` or reference `__sdlc_async_pause_control__` | Existing `tests/sdlc-cost-boundaries.test.mjs:73-93` stays unmodified and green |
| **C2-2** | **Unsafe retry of a crashed non-idempotent task** | Reclaim (`running → queued`) executes **only** when the caller explicitly classifies the task as retry-safe AND `attempt < maxAttempts`; unknown/default tasks still dead-letter immediately (`unsafe_retry`) | Both safe-reclaim (attempt 1 → 2 → 3 → dead-letter) and unsafe dead-letter assertions in `tests/sdlc-async-restart.test.mjs` |
| **C2-3** | **Double parent resumption on crash between effect and receipt** | `consumePendingResumptions` updates `resumeStatus: "pending" → "resumed"` + appends `sdlc.async.parent_resumed` in the **same `BEGIN IMMEDIATE` transaction** as the caller's idempotent parent receipt (`onConflictDoNothing` / unique task key); if the handler throws, transaction rolls back and `resumeStatus` stays `"pending"` | Crash-injection & duplicate-sweep tests (`tests/sdlc-async-reconcile.test.mjs`) |
| **C2-4** | **Multi-process SQLite contention hang in CI** | Reuse `spawnTestTimeout(30_000)`, `readJsonLine`/`readJsonLines`, and `sdlc-async-claim-child.mjs` `SQLITE_BUSY` verdict classification (PRs #31/#32); keep `--test-concurrency=2` untouched | Clean-checkout CI `verify (20)` + `verify (22)` on PR head & post-merge `main` |

---

## 4. Target topology & proposed interfaces (delta over PR #29)

```mermaid
flowchart TD
  ADMIT["admitTask (tasks.ts — WP-C2.1)<br/>flags ON + isResumed + validBindings + deadline 1..60m<br/>unique launch/idempotency + bodyHash CAS"] -->|"queued + sdlc.async.created"| LEDGER["agent_async_tasks +<br/>agent_async_task_events (existing 3C schema)"]
  LEDGER --> CLAIM["claimTask (existing tasks.ts:65)<br/>CAS queued -> running, attempt+1, token"]
  LEDGER --> RUNNER["runner.ts (WP-C2.2 — bounded: 32 rows, 2 conc, 30s)<br/>injected clock, zero spawn, zero pause calls"]
  RUNNER -->|"expired & retrySafe & attempt < maxAttempts"| RECLAIM["running -> queued<br/>sdlc.async.reclaimed"]
  RUNNER -->|"expired & (!retrySafe or exhausted)"| DLQ["running -> dead_letter<br/>sdlc.async.dead_letter_escalation"]
  RUNNER -->|"deadline <= now"| TIMEOUT["-> timed_out + timed_out_cleanup_intent<br/>late completeTask => stale + completion_rejected"]
  RUNNER -->|"terminal & resumeStatus=pending"| RESUME["consumePendingResumptions<br/>1 BEGIN IMMEDIATE tx: CAS pending->resumed<br/>+ atomic idempotent parent receipt"]
  LEDGER -. "transactional authoritative trail" .-> EVENTS["agent_async_task_events (append-only)"]
  RUNNER -. "best-effort redacted telemetry" .-> AUDIT["audit.ts (WP-C2.3)<br/>sdlc.async.* sink + closed error codes"]
  COST["CR-3E cost/budget.ts (UNTOUCHED)"] -->|"pause/resumeBackgroundTasks"| LEDGER
```

### 4.1 Proposed TypeScript interfaces (future — zero code written in this session)

```ts
// src/lib/sdlc-harness/async/audit.ts (WP-C2.3 — mirrors delegation/audit.ts & cost/audit.ts)
export const ASYNC_ERROR_CODES = [
  "disabled", "validation", "conflict", "not_authorized", "paused",
  "not_claimable", "not_found", "deadline", "cancelled", "stale",
  "executor_failure", "unsafe_retry", "exhausted", "resumption_failed",
] as const;
export type AsyncErrorCode = (typeof ASYNC_ERROR_CODES)[number];
export const ASYNC_AUDIT_EVENT_PATTERN = /^sdlc\.async\.[a-z0-9_]{1,48}$/;
export function setAsyncAuditSink(next: ((line: string) => void) | null): void;
export function emitAsyncAuditEvent(event: string, fields?: Record<string, string | number | boolean | null>): void;

// src/lib/sdlc-harness/async/tasks.ts additions (WP-C2.1)
export const ASYNC_DEADLINE_DEFAULT_MS = 15 * 60_000;
export const ASYNC_DEADLINE_MIN_MS = 60_000;
export const ASYNC_DEADLINE_MAX_MS = 60 * 60_000;
export const ASYNC_MAX_ATTEMPTS_DEFAULT = 3;

export interface AsyncAdmissionInput {
  parentKey: string;
  launchKey: string;
  idempotencyKey: string;
  bodyHash: string;
  projectId: number;
  parentAgentId: number;
  childAgentId: number;
  deadlineMs?: number;       // server-clamped to [1m, 60m]; default 15m (D-C3)
  maxAttempts?: number;      // server-clamped to [1, 3]; default 3 (D-C2)
  externalTaskId?: string | null;
}
export type AsyncAdmissionResult =
  | { ok: true; taskId: string; deduplicated: boolean }
  | { ok: false; code: AsyncErrorCode };
// Server-only admission seam (visibility per §11 D-C2.1; refuses when !isResumed)
export async function admitTask(input: AsyncAdmissionInput, opts?: { nowMs?: number }): Promise<AsyncAdmissionResult>;

// src/lib/sdlc-harness/async/runner.ts (WP-C2.2 — zero pause/resume/sentinel references!)
export const RUNNER_MAX_BATCH = 32;
export const RUNNER_MAX_CONCURRENCY = 2;
export const RUNNER_WALL_BUDGET_MS = 30_000;

export interface ReconcileOptions {
  nowMs?: number;                               // injectable clock for deterministic tests
  isRetrySafe?: (row: AsyncTaskRow) => boolean; // default () => false (fail-closed -> dead_letter; D-C2.2)
  budgetMs?: number;                            // clamped <= RUNNER_WALL_BUDGET_MS
}
export async function reconcileExpiredClaimsWithPolicy(opts?: ReconcileOptions): Promise<{
  reclaimed: number;
  deadLettered: number;
}>;
export type ParentResumptionHandler = (
  tx: AsyncTx,
  row: AsyncTaskRow,
) => Promise<{ applied: boolean }>;
export async function consumePendingResumptions(
  handler: ParentResumptionHandler,
  opts?: { nowMs?: number; limit?: number },
): Promise<{ resumed: number; failed: number }>;
export async function runBoundedReconcile(opts?: ReconcileOptions & {
  onResume?: ParentResumptionHandler;
}): Promise<{ timedOut: number; reclaimed: number; deadLettered: number; cancelled: number; resumed: number }>;
```

---

## 5. Work packages (WP-C2.1…WP-C2.5 — paths, tests, exact commit boundaries)

All WPs keep `SDLC_ASYNC_TASKS_ENABLED=false` and the 21-tool registry frozen. **Every commit
message carries the `cr-3c2` slug and zero closing keywords.**

| WP | Scope & key paths | Acceptance criteria & proving tests | Exact commit boundary |
| :--- | :--- | :--- | :--- |
| **WP-C2.1** | **Server-resolved admission & idempotency seam (closes G-1).** Add `admitTask` to `src/lib/sdlc-harness/async/tasks.ts`: checks `asyncTasksEnabled()`, validates bounded identifiers & `bodyHash`, clamps deadline (1–60 min, default 15 min) & `maxAttempts` (1–3), rechecks `isResumed(tx)` (refuses `paused` — also closes CR-3E `F-03E-2`) and `validBindings(tx)` (active project, non-retired members, rank order), inserts atomically with `sdlc.async.created` event; duplicate `(parentKey, launchKey)` or `(parentKey, idempotencyKey)` with matching `bodyHash` returns `{ok:true, taskId, deduplicated:true}`; mismatched `bodyHash` returns `{ok:false, code:"conflict"}`. | N concurrent admissions ⇒ 1 task row + 1 `created` event; duplicate idempotency/launch key ⇒ same `taskId`, `deduplicated:true`; conflicting `bodyHash` ⇒ `conflict`; revoked/retired/non-member/invalid-rank ⇒ `not_authorized`; paused control ⇒ `paused`; flag off ⇒ `disabled` with 0 DB reads. Proving test: `tests/sdlc-async-tasks.test.mjs`. | `feat(cr-3c2): add idempotent server-resolved async task admission` |
| **WP-C2.2** | **Bounded reconciliation runner, safe reclaim, timeout late-completion & parent-resumption receipt (closes G-2, G-3, G-4).** Add `src/lib/sdlc-harness/async/runner.ts` (`reconcileExpiredClaimsWithPolicy`, `consumePendingResumptions`, `runBoundedReconcile`, injectable clock, 32-row / 2-concurrency / 30 s budget; zero `pauseBackgroundTasks`/`resumeBackgroundTasks`/`CONTROL_ID` references per `F-03C2-1`). Add offline harness `scripts/qa-async-reconcile.mjs`. Extend `tests/sdlc-async-restart.test.mjs` with real-SIGKILL safe-reclaim (`attempt 1 → 2 → 3 → dead_letter`) alongside unsafe dead-letter. Add `tests/sdlc-async-reconcile.test.mjs` covering timeout late-completion (submitted twice), transactional parent receipt + crash-between-claim-and-receipt, and breaker-pause + admission refusal + foreground unaffected. | All 5 rows of master plan §8.3 pass deterministically; `scripts/qa-async-reconcile.mjs` exits 0 offline against a scratch DB (and non-zero on deliberate negative control); `tests/sdlc-cost-boundaries.test.mjs` passes unmodified; zero tool re-execution. Proving tests: `tests/sdlc-async-reconcile.test.mjs`, `tests/sdlc-async-restart.test.mjs`, `scripts/qa-async-reconcile.mjs`. | `feat(cr-3c2): add bounded async runner safe reclaim and parent resumption` |
| **WP-C2.3** | **Closed error vocabulary, redacted audit sink, statement spy & boundary tests (closes G-5).** Add `src/lib/sdlc-harness/async/audit.ts` (mirrors `delegation/audit.ts` & `cost/audit.ts`, masking via `redactMemory` with 12-field × 500-char cap and test sink seam); mask any `detail` string written to `agent_async_task_events`. Add `tests/sdlc-async-audit.test.mjs` & `tests/sdlc-async-flags.test.mjs`. | Driver-level statement spy proves zero `UPDATE`/`DELETE` on `agent_async_task_events` and 1:1 task-mutation ↔ event-append atomicity (rollback leaves neither); secret canaries (`sk-...`, `ghp_...`, bearer) masked in events & audit lines; flag-off matrix proves 0 DB reads & 0 `fetch` across all non-`"true"` literals; source scan proves zero `child_process`/spawn/`fetch`/sidecar/Agent-Protocol/tool-executor imports in `async/**`, no fire-and-forget launch export, and 21-tool registry untouched. | `test(cr-3c2): add async audit redaction flags and boundary coverage` |
| **WP-C2.4** | **WP-C1 compatibility verification (closes G-6a).** Add/extend compatibility checks in `tests/sdlc-async-schema.test.mjs` (or dedicated scratch script run in Stage 4): `db:migrate` ×2 ⇒ no-op; flags-off boot on scratch DB with `agent_async_tasks`/`agent_async_task_events` dropped ⇒ zero reads & `/api/health` 200; scratch backup-copy & restore smoke. Existing `drizzle/20261202172455_superb_cannonball/` untouched. | All §8.8 compatibility assertions pass and are pasted verbatim in the evidence file. | `test(cr-3c2): verify async schema compatibility and backup restore` |
| **WP-C2.5** | **Docs & complete exit evidence (closes G-6b).** Update `README.md` (inactive async seam, bounds 32/2/30 s, `maxAttempts=3`, deadline 1–60 m, drain/rollback, `SDLC_ASYNC_TASKS_ENABLED=false`). Create **new** immutable evidence file `docs/change-requests/evidence/phase3-cr-3c-completion.md` (cross-linking frozen `phase3-cr-3c.md` without editing it — `F-03C2-4`) containing all 5 completed §8.3 rows, Stage 4 local outputs, PR-head + post-merge `main` 6/6 CI run IDs & per-step times, and owner security-review record. | Docs match tested commands; no production-readiness or live-execution overclaim; full-SHA CI green on Node 20/22 + sandbox/sidecar jobs. | `docs(cr-3c2): document completed CR-3C async evidence and boundaries` |

---

## 6. Required test & verification matrices (Stage 3/4 — not executed here)

One scratch DB per test file (`withScratchDatabase`/`withEnv`); dynamic `@/db` imports inside test
bodies bound as `loaded`; `--test-concurrency=2` and `spawnTestTimeout` untouched; no provider keys
or network calls. Single-file command:
`node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/<file>.test.mjs`.

### 6.1 Master plan §8.3 reconciliation matrix (all 5 rows required for PASS)

| §8.3 Row | Required proof in CR-3C.2 | Proving test |
| :--- | :--- | :--- |
| **1. Restart reclaim** | (a) **Safe-retry path:** child process commits claim (`attempt=1`), parent sends real `SIGKILL`, lease expires, `reconcileExpiredClaimsWithPolicy({isRetrySafe: () => true})` reclaims `running → queued`, new runner claims `attempt=2`, repeats to `maxAttempts=3`, next expiry → `dead_letter` + `dead_letter_escalation`; (b) **Unsafe path:** default `isRetrySafe: () => false` dead-letters immediately at `attempt=1` (`unsafe_retry`). Simulated-expiry step explicitly labeled as deterministic clock/lease expiry after real `SIGKILL`. | `tests/sdlc-async-restart.test.mjs` |
| **2. Two-runner CAS** | Two independent spawned Node processes race `claimTask` on one scratch DB: exactly 1 winner (`ok:true`, `attempt=1`), 1 loser (`not_claimable` or `busy`), exactly 1 `sdlc.async.claimed` event. | `tests/sdlc-async-restart.test.mjs` (existing, retained & green) |
| **3. Late terminal completion** | (a) **Timeout:** `sweepDeadlines()` transitions to `timed_out` + `timed_out_cleanup_intent`, then `completeTask(id, token, attempt, "succeeded")` submitted **twice** ⇒ both return `stale`, status stays `timed_out`, `completion_rejected` events appended; (b) **Cancel & Pause:** same rejection already proven in `sdlc-async-controls.test.mjs`. | `tests/sdlc-async-reconcile.test.mjs` + `tests/sdlc-async-controls.test.mjs` |
| **4. Parent-resume-once** | Terminal task has `resumeStatus: "pending"`. Run `consumePendingResumptions` with a transaction-backed local parent receipt fixture (unique on `taskId`): (a) handler throws mid-tx ⇒ rollback, `resumeStatus` remains `"pending"`, 0 receipts; (b) handler succeeds ⇒ `resumeStatus: "resumed"`, 1 receipt, 1 `sdlc.async.parent_resumed` event; (c) re-running sweep twice ⇒ 0 additional receipts, 0 tool executions. | `tests/sdlc-async-reconcile.test.mjs` |
| **5. Breaker pause** | Control paused via `pauseBackgroundTasks()`: (a) `admitTask` refuses `paused` (closing `F-03E-2`); (b) `claimTask` refuses `paused`; (c) in-flight running task fenced & late completion rejected; (d) `sweepDeadlines()` still sweeps expired paused tasks; (e) foreground human fixture (`agents` / `recordAiCall`) unaffected; (f) `resumeBackgroundTasks()` re-enables admission/claims. | `tests/sdlc-async-reconcile.test.mjs` + `tests/sdlc-async-controls.test.mjs` |

### 6.2 Additional required matrices (WP-C1, WP-C2, WP-C4)

| # | Matrix | Required assertions | Proving test |
| :--- | :--- | :--- | :--- |
| 1 | **Admission & idempotency** | 10 concurrent `admitTask` calls with identical keys ⇒ 1 row, 1 `created` event; repeat with same `bodyHash` ⇒ `deduplicated:true`, same `taskId`; repeat with different `bodyHash` ⇒ `conflict`; revoked membership / retired agent / archived project / inverted rank (`staff → manager`) / `parent === child` ⇒ `not_authorized`; deadline clamped to `[60_000, 3_600_000]`. | `tests/sdlc-async-tasks.test.mjs` |
| 2 | **Flags & zero-read identity** | `SDLC_ASYNC_TASKS_ENABLED` ∈ `{undefined, "", "false", "0", "1", "True", "TRUE", " true "}` OR `SDLC_DELEGATION_ENABLED !== "true"` ⇒ `admitTask`, `claimTask`, `cancelTask`, `completeTask`, `reconcileExpiredClaimsWithPolicy`, `consumePendingResumptions` return disabled/0 with **0 DB queries** (logger spy) and **0 `fetch` calls**. `sweepDeadlines` stays callable off-flag for operator drain. | `tests/sdlc-async-flags.test.mjs` |
| 3 | **Statement spy, redaction & boundaries** | Zero `UPDATE`/`DELETE` statements on `agent_async_task_events`; injected event-insert failure rolls back task CAS; secret canary masked in `detail` and `audit.ts` sink; static scan of `src/lib/sdlc-harness/async/**` proves zero `child_process`/spawn/`fetch`/sidecar/Agent-Protocol/tool-executor imports, no exported fire-and-forget launcher; `tests/sdlc-cost-boundaries.test.mjs` & `tests/tooling-loader.test.mjs` (21 tools) pass unmodified. | `tests/sdlc-async-audit.test.mjs` + existing boundary/loader tests |
| 4 | **WP-C1 compatibility** | `db:migrate` ×2 on scratch DB ⇒ 2nd run no-op; scratch DB copy with `agent_async_tasks`/`agent_async_task_events` dropped + flags off ⇒ boots `/api/health` 200 with zero missing-table errors; backup-copy + restore preserves prior rows cleanly. | `tests/sdlc-async-schema.test.mjs` + Stage 4 log |

---

## 7. Flags, rollout, and rollback

- **Flags:** `SDLC_ASYNC_TASKS_ENABLED=false` (`.env.example:313`, exact `=== "true"` AND
  `SDLC_DELEGATION_ENABLED === "true"`). **No new flag added; never enabled in CR-3C.2** (including
  after merge).
- **Rollback:** set `SDLC_ASYNC_TASKS_ENABLED=false` ⇒ ordinary paths perform 0 reads/writes; if
  any non-terminal rows ever existed in a future operational rollout, operator-invoked
  `sweepDeadlines()` drains elapsed deadlines; revert `cr-3c2` commits; existing additive 3C tables
  remain inert audit history (no data rollback).

---

## 8. Stage 4 verification checklist & evidence policy

**Status for this Stage 2 planning session: every runtime row below is `not run — docs-only planning session`.**

| # | Check | Exact command | Stage 2 status |
| :--- | :--- | :--- | :--- |
| 1 | Clean install | `npm ci --ignore-scripts` | not run — docs-only planning session |
| 2 | Typecheck & lint | `npm run typecheck && npm run lint` | not run — docs-only planning session |
| 3 | Full test suite | `npm test` (`--test-concurrency=2`; includes all `sdlc-async-*`, `sdlc-cost-boundaries`, `tooling-loader`, `env-example`) | not run — docs-only planning session |
| 4 | Offline reconcile QA | `node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-async-reconcile.mjs` (plus negative control exit 1) | not run — docs-only planning session |
| 5 | Delegation & skills checks | `npm run qa:delegation && npm run skills:sync -- --check` | not run — docs-only planning session |
| 6 | Build & boot smoke | `npm run build` + `DATABASE_URL=file:/tmp/cr-3c2-smoke.db npm start` + `curl /api/health` (200) + `/` (307) + `/login` (200) + flag-off dropped-table boot smoke | not run — docs-only planning session |
| 7 | Migration & health tool | `npm run db:generate` (no unexpected diff) + `DATABASE_URL=file:/tmp/cr-3c2.db npm run db:migrate` ×2 + `npm run radof-tool -- health --json` | not run — docs-only planning session |
| 8 | Clean-checkout CI (PR head **and** post-merge `main`) | `GET /actions/runs?head_sha=<full-40-char-SHA>` + `GET /actions/runs/<id>/jobs` (`verify (20)`, `verify (22)`, `sidecar-*`, `sandbox-*` all 6/6 success; never claim `verify` required — `F-3D-4`) | not run — docs-only planning session |
| 9 | Frozen-path diff | `git diff <base>..HEAD --name-only -- .github compose.yaml Dockerfile sidecar sandbox-worker src/lib/sdlc-harness/cost tests/sdlc-cost-boundaries.test.mjs tests/tooling-loader.test.mjs docs/change-requests/evidence/phase3-cr-3c.md` ⇒ empty | not run — docs-only planning session |

**Evidence file:** create `docs/change-requests/evidence/phase3-cr-3c-completion.md` **at
implementation completion only** (not now), leaving `phase3-cr-3c.md` untouched per workflow P5.
Once merged with 6/6 post-merge `main` CI and recorded security review, **CR-3C moves to PASS** on
CR-3F's §0 entry gate.

---

## 9. Findings register (`F-03C2-n`)

| ID | Severity | Finding (verified 2026-12-03 UTC) | Disposition |
| :--- | :--- | :--- | :--- |
| **F-03C2-1** | **High** | `tests/sdlc-cost-boundaries.test.mjs:73-93` asserts globally that `pauseBackgroundTasks`/`resumeBackgroundTasks` are called **only** in `async/tasks.ts` and `cost/budget.ts`, and `__sdlc_async_pause_control__` appears **only** in `async/tasks.ts`. | `runner.ts` and `audit.ts` must never call pause/resume or reference `CONTROL_ID`; all control-sentinel logic remains inside `async/tasks.ts`. |
| **F-03C2-2** | **Medium** | `tasks.ts:53-62` `validBindings` enforces `rankLevel(parent.rank) <= rankLevel(child.rank)` and `parentAgentId !== childAgentId`. | `admitTask` reuses `validBindings(tx)` verbatim so admission and claim authorization cannot drift. |
| **F-03C2-3** | **Medium** | Existing `agent_async_tasks` (`schema.ts:1328-1355`) has no `retry_safe` boolean column; `reconcileExpiredClaims` dead-letters all expired claims unconditionally. | Resolved via §11 `D-C2.2`: zero-schema policy callback `isRetrySafe(row)` (default `false`, fail-closed) vs additive `retry_safe` column. |
| **F-03C2-4** | **Medium** | `docs/change-requests/evidence/phase3-cr-3c.md` is a committed audit artifact; workflow §1 P5 forbids retro-editing committed history. | Completion evidence lands in a new file `docs/change-requests/evidence/phase3-cr-3c-completion.md` cross-referencing `phase3-cr-3c.md`. |
| **F-03C2-5** | **Info** | Issue `#21` is already CLOSED (`completed`) while PR `#29` merged partial. | Owner selects issue bookkeeping in §11 `D-C2.5` (new sub-issue linked to `#18`/`#21` vs reopen `#21`). |

---

## 10. Merge order & shared-file constraints

1. **Sequence:** WP-C2.1 → WP-C2.2 → WP-C2.3 → WP-C2.4 → WP-C2.5 (each commit green on `typecheck`,
   `lint`, `npm test`, slug `cr-3c2`, zero closing keywords).
2. **Schema constraint:** zero edits to `src/db/schema.ts` or `drizzle/` under recommended
   `D-C2.2(a)` & `D-C2.3(a)`. If owner picks an additive option, generate strictly after
   `drizzle/20261203050951_loose_kabuki/` via `npm run db:generate` only.
3. **Read-only / untouched paths:** `src/lib/sdlc-harness/{delegation,gates,cost}/**`,
   `tests/sdlc-cost-boundaries.test.mjs`, `tests/tooling-loader.test.mjs`, `src/lib/agent-swarm.ts`,
   `src/lib/tooling/**`, `src/proxy.ts`, `src/lib/auth/**`, `.env.example`, `.github/workflows/**`,
   `compose.yaml`, `Dockerfile`, `sidecar/**`, `sandbox-worker/**`,
   `docs/change-requests/evidence/phase3-cr-3c.md`.

---

## 11. Pending owner decisions (recommendations only — none decided unilaterally)

| ID | Decision point | Options (≥2) | What each option gives up | Reversibility | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **D-C2.1** | **Admission seam visibility (`admitTask`)** | **(a) Export `admitTask` as an internal server-only seam in `async/tasks.ts` (zero HTTP route, zero model tool, no fire-and-forget execution)** — mirrors `claimTask` (`tasks.ts:65`).<br>**(b) Keep `admitTask` strictly unexported via a test-only subpath/hook** (per original 3C plan WP-C2). | (a) exposes an internal server function (gated by both flags + `isResumed` + `validBindings`), making it directly reusable by future CR-3E/runner integration.<br>(b) avoids exporting admission but forces another refactor CR before any future caller can use it. | High — export surface only; flag off. | **(a)** — matches `claimTask` / `pauseBackgroundTasks` seam pattern with zero public ingress. |
| **D-C2.2** | **Retry-safety classification for safe reclaim** (`F-03C2-3`) | **(a) Zero-schema runner policy callback `isRetrySafe(row)` defaulting to `() => false` (fail-closed ⇒ unsafe dead-letter unless caller proves idempotency)**.<br>**(b) Add additive column `retry_safe` (`integer boolean default false`) on `agent_async_tasks`** via `npm run db:generate` after `20261203050951_loose_kabuki/`. | (a) avoids any schema migration and preserves exact 3C schema, while requiring callers to pass explicit retry-safety predicates.<br>(b) persists retry-safety per row in SQLite, at the cost of a new migration after 3E. | (a) High (code-only); (b) Medium (additive column). | **(a)** — zero schema risk, fail-closed default `false`. |
| **D-C2.3** | **Parent-resumption receipt storage** (master §8.3 Row 4 / 3C plan D-C7) | **(a) Zero-schema: `consumePendingResumptions(handler)` runs CAS `resumeStatus: "pending" → "resumed"` + `sdlc.async.parent_resumed` event inside one `BEGIN IMMEDIATE` tx with a caller-provided idempotent local receipt fixture** (production adapter stays unbound/fail-closed until a real parent exists).<br>**(b) Add additive table `agent_async_resume_receipts`** (unique `taskId`) via `npm run db:generate`. | (a) zero new tables (honours master §12.8 two-table approval for 3C) and proves transactional exactly-once coupling with a local receipt table/fixture.<br>(b) adds a third table outside master §12.8 (needs a schema amendment). | (a) High; (b) Medium. | **(a)** — honours D-C7 & §12.8 without adding a third table. |
| **D-C2.4** | **WP-C1 compatibility proof scope** | **(a) Scratch-DB proofs in-tree: `db:migrate` ×2 no-op, flag-off boot with async tables dropped ⇒ 0 reads & `/api/health` 200, plus scratch SQLite backup-copy & restore smoke** (matches CR-3D's proven P-006 method).<br>**(b) Full two-checkout git-worktree test running pre-3C commit's `npm test` against post-3C migrated DB.** | (a) fast, reproducible in clean checkouts/CI without needing unshallow git history (note sandbox clone is shallow).<br>(b) stronger old-code proof, but requires unshallowing git history to `0789c8d` before PR #29. | High — verification procedure only. | **(a)** — reproducible in shallow checkouts and matches CR-3D precedent. |
| **D-C2.5** | **GitHub issue bookkeeping (`#21` already CLOSED)** | **(a) File a new tracking sub-issue (`CR-3C.2`) linked to `#18` and `#21` when Stage 3 starts**.<br>**(b) Reopen `#21` and attach CR-3C.2 PR/evidence to it.** | (a) preserves `#21`'s closed PR `#29` audit trail cleanly.<br>(b) keeps a single issue number `#21` for all 3C work, at the cost of mixing two PRs on one issue. | High — GitHub bookkeeping only. | **(a)** — clean 1-CR = 1-issue = 1-PR mapping (workflow §4 Stage 3). |

---

## 12. Final planning statement

This document is a Stage 2 plan only. Nothing was implemented, migrated, flagged, tested, staged,
committed, pushed, filed, or released by it. Implementation of CR-3C.2 remains blocked pending the
owner's explicit selections for §11 decisions `D-C2.1`…`D-C2.5` and explicit **Stage 2 → 3 GO**.
`SDLC_ASYNC_TASKS_ENABLED` remains `false` everywhere — no flag will ever be enabled without a
separate approved operational CR.
