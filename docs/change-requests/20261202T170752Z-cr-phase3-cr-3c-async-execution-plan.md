# Stage 2 Execution Plan: CR-3C — Durable Asynchronous Work

```text
Version:    20261202T170752Z
Status:     draft — planning-only, awaiting owner approval
Supersedes: none (CR-3C-specific proposal; implements no change to the phase plan)
CR Issue:   #21 (3C); tracking #18; prerequisite #19 / PR #25
ADR:        docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md
Plan:       docs/change-requests/20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
Baseline:   syukri1981/deep-agent-simulator @ 0789c8db69e92a9665c6a36d8ec354a32f9995ea
Branch:     arena/2c5e5780-deep-agent-simulator
Workflow:   docs/agentic-change-request-workflow.md · docs/document-versioning.md §3.2
```

> **Planning only.** This is a proposal, not authorization to execute it. Implementation requires explicit approval of this document by syukri.suwandha.1981@gmail.com **and a recorded human security review**, plus the XL two-human-approval gate recorded under the owner-assumed seats and the workflow's merge gates. No code, schema, migration, dependency, environment file, flag, issue action, staging, canary, release or production enablement is made by this document.

## 1. Scope and verdict

### 1.1 Scope

XL/high-risk `delivery/SDLC`, with additive `infra` persistence and bounded `audit`: RATIH-local task ledger plus a bounded reconciliation runner, with idempotent admission, CAS transitions, crash recovery, deadlines, cancellation, pause/refuse/resume and durable parent-resumption intent. This is the smallest vertical slice for governance plan §6 CR-3C, §8.3 and §9.1. Issue [#21](https://github.com/syukri1981/deep-agent-simulator/issues/21) was read without modification; its checked boxes are not independent evidence for this proposal.

### 1.2 Verdict

**Draft; implementation is blocked pending the owner decisions in §9, explicit plan approval and recorded security review.** 3A and 3B merged (PR #25 merge `681101768e557dc9dee9f634148a5464636f2a92`, PR #27 merge `f09aac625f50f163756174c39e9fb614d7b70f90`); 3C depends on 3A, not 3B. The stated green-main prerequisite was not independently established at baseline: GitHub returned no run for `0789c8d` when queried by head SHA. Prior main run [46924302332](https://github.com/syukri1981/deep-agent-simulator/actions/runs/46924302332) at `f09aac6` failed overall at sidecar lockfile reproducibility, although Node 20/22 verify jobs succeeded. `0789c8d` is a subsequent sidecar-lockfile fix; a green final-head run must be established, not inferred. Baseline counts 286/286 and qa:delegation 14/14 are supplied expectations, **not runs performed here**.

### 1.3 Non-goals and fixed decisions

D2/P-4 Option A is settled (phase plan §§3.2, 12.2): no `orchestration_events` reuse, no sidecar extension; Agent Protocol/`AsyncSubAgent` is a non-choice deferred to another CR and separate egress decision (F-2). D1-A excludes chat-path coupling. No 3D gates, 3E budgets/breakers, autonomous operations, new external tools, provider integration, callback endpoint, scheduler, shell, dependency, sidecar or sandbox worker expansion. No changes to approval, session, CSRF, token or credential semantics; no parent rank, credentials or grants inherited by children. Registry remains frozen at 21; `tests/tooling-loader.test.mjs` stays untouched. Model output is advisory: only a human can authorize completion, risk acceptance, release or production enablement. No staging run, canary or release; staging instance **TBD**. Future authenticated, replay-protected, attempt-bound callbacks require a separate reviewed ingress and remain advisory until CAS-verified.

The recommended scope has **no existing production launch caller and no exported launch function**. Internal admission is exercised through a test-only seam; the bounded runner and state control APIs do not initiate an external job. This preserves existing paths but makes the delivered substrate inert in production; do not imply it replaces the legacy proxy. A future caller/host and real executable child type need their own reviewed integration; §8.3 tests use a controlled, idempotent test executor. If that limitation is judged insufficient for §9.1, stop for an explicit scope amendment rather than claiming live execution.

## 2. Verified current state

- `src/lib/sdlc-harness/async/` is absent (directory listing in this session). 3A resolves the child from active project membership and own model slot rather than inherited authority (`src/lib/sdlc-harness/delegation/identity.ts:10-18,96-137`). Its master flag is exact literal (`delegation/flags.ts:7-14`). 3B's bounded dispatcher checks that flag, resolves identities and caps fanout/concurrency (`delegation/dispatch.ts:52-65,235-267`); findings validation occurs at `dispatch.ts:472-476`. 3C borrows these invariants, not a detached 3B call.
- Existing delegation audit is redacted **best-effort log telemetry**, not a durable ledger (`delegation/audit.ts:4-10,31-47`); 3C must durably store its event separately. Masking patterns are in `src/lib/sdlc-harness/versioned.ts:19-35`.
- Phase 1A continuation uses a queued→running CAS (`src/lib/tooling/deepagent/continuations.ts:44-62`) and reads an existing tool result before resuming (`continuations.ts:73-104,112-118`), but resume, message insertion and completion are separate (`continuations.ts:112-133`): it is a pattern, **not proof of crash-safe exactly-once resumption**. `enqueueContinuation` has no caller outside its defining file in the inspected `src/`, `scripts/`, `tests/`; `processContinuationById` has an existing route caller (`src/app/api/deepagent/continue/route.ts:5,36`). Do not wire 3C into that chat path or assert its existing implementation is exactly once.
- `swarmFetch` awaits a bounded HTTP request and aborts at three seconds, clears its timer, and maps errors (`src/lib/agent-swarm.ts:42-59,84-96`); `dispatchSwarmTask` posts and awaits an external task id (`agent-swarm.ts:143-154`). The API route awaits it and returns 202 (`src/app/api/employee/smart-workstation/swarm/route.ts:291-310`). The *remote task* can continue after the request; the request itself is not detached. No 3C edits or new callers in either file are proposed; replacing that legacy path is explicitly deferred.
- The old orchestration table is used by employee routes (`src/app/api/employee/smart-workstation/fallback/route.ts:146,191` and `swarm/route.ts:304`); its schema is `src/db/schema.ts:1120-1140`. The scratch helpers set environment before migrations (`tests/support/tooling-test-utils.mjs:10,40-63`); the frozen manifest is asserted at `tests/tooling-loader.test.mjs:59-63`.

## 3. Topology and state machine

The server owns bindings: resolve parent principal/project/continuation identity from trusted stored records, re-check active membership and child rank at admission and before execution; request bodies can contain identifiers and bounded assignment data, never authoritative parent bindings, credentials or rank. Unknown/revoked context refuses. No new public ingress. Unique `(parent binding, launch key)` and scoped idempotency key plus canonical body hash fence duplicates; hash mismatch is typed `conflict`. External task ID is nullable, unique when present, bounded, and never itself proof of success. Store only minimal bounded payload/reference; do not persist credentials or raw model output.

Proposed task columns additionally include immutable parent/child identifiers, hash, attempt (initial 0), max attempts, absolute UTC deadline, claim owner/token and expiry, version, bounded result/error category, pause reason, and resume state/key. Event rows have task id, per-task unique sequence/version, type, bounded redacted metadata and timestamp; unique constraints and transactional inserts enforce idempotency. Creation uses unique insert as the initial CAS. Each successful transition uses `WHERE id, status, version` and, for claimed work, exact claim token + attempt; update, sequence increment and event insertion occur in **one transaction**, failing closed on either failure. Rejected late completions append an audit rejection event under an event-sequence CAS without changing task status. Terminal states cannot reopen. Events have no application update/delete path.

| From → to | Predicate / effect |
| --- | --- |
| absent → queued | Unique insert + created event; duplicate matching hash returns existing id without new execution; mismatch conflict. |
| queued → running | Gates on, unpaused, deadline future; bounded CAS claim, new fencing token and increment attempt (never above max). |
| running → queued | Expired lease, deadline future, attempts remaining, and execution proven safe to retry; append reclaim event. Otherwise dead-letter rather than duplicate a possibly executed side effect. |
| running → succeeded / failed | Current unexpired token/attempt + pre-deadline CAS; bounded advisory result/category. Late or duplicate completion is rejected and audited. |
| queued/running/paused/cancel_requested → timed_out | Deadline sweep CAS; same transaction appends timeout **and cleanup intent event**. Cleanup must be idempotent and cannot claim that an unabortable remote process stopped. |
| queued/paused → cancelled; running → cancel_requested → cancelled | CAS; checkpoint cleanup event; after terminal, cancel is no-op. Fencing rejects late results; cancellation does not promise transport abort. |
| queued/running → paused; paused → queued | Breaker/operator seam, fenced CAS + event; in-flight work is abandoned/fenced, not assumed stopped. Resume only after authorization and revalidation; deadlines continue during pause. |
| queued/running/paused → dead_letter | Exhausted attempts, unsafe retry or unrecoverable validation; durable escalation event for human inspection, not automatic risk acceptance. |
| terminal → terminal | No status rewrite; uniquely keyed durable parent-resumption intent inserted atomically with terminal event. A bounded runner claims it using version/token CAS; its application must be idempotent with a durable unique receipt in the same transaction as any local parent effect. |

```mermaid
stateDiagram-v2
  [*] --> queued: unique admission
  queued --> running: bounded fenced claim
  running --> queued: lease expired and safe retry
  running --> succeeded: matching completion
  running --> failed: terminal failure
  queued --> paused: breaker
  running --> paused: breaker and fence
  paused --> queued: authorized resume
  queued --> cancelled: cancel
  paused --> cancelled: cancel
  running --> cancel_requested: cancel
  cancel_requested --> cancelled: cleanup
  queued --> timed_out: deadline sweep
  running --> timed_out: deadline sweep
  paused --> timed_out: deadline sweep
  cancel_requested --> timed_out: deadline sweep
  queued --> dead_letter: unsafe or exhausted
  running --> dead_letter: unsafe or exhausted
  paused --> dead_letter: unrecoverable
  succeeded --> resume_intent: atomic intent
  failed --> resume_intent: atomic intent
  timed_out --> resume_intent: atomic intent
  cancelled --> resume_intent: atomic intent
  dead_letter --> resume_intent: escalation and intent
  resume_intent --> resumed: runner claims and idempotent receipt
  resumed --> [*]
```

**Exactly-once boundary:** a lease cannot prove a crashed executor did not already produce an external effect. 3C's test executor must be either pure or use a durable idempotency key with an atomic effect/receipt; unknown execution outcomes are dead-lettered rather than replayed. Never rerun a tool. Parent enqueue-once is enforced by a unique key; parent effect-once requires a transactionally coupled idempotent receipt, not merely a queue CAS. If no suitable non-chat parent receipt exists without new schema or modifying the chat continuation, the production resumption adapter remains unavailable/fail-closed and the test uses a transaction-backed local parent fixture; record the remaining integration gap in C5. No cross-system exactly-once claim is permitted.

## 4. Work packages and commit boundaries (future work only)

Single-test shorthand below means exactly `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/<file>.test.mjs`; substitute the named file. Commits are proposed boundaries, not actions in this session. At each boundary keep tests passing and security-sensitive edits under the scheduled review.

### WP-C1 — additive ledger

**Paths:** `src/db/schema.ts`, generated `drizzle/` migration and metadata, `tests/sdlc-async-schema.test.mjs`. Add only the two tables and their indexes/constraints described in §3; no backfill and no existing-table changes. Generate using `npm run db:generate`; inspect generated SQL for additive operations, never hand-write SQL or alter applied migrations. Test scratch forward twice (second no-op), constraints and fresh databases. Backward compatibility means new code with flags off on the old migration head and previous code with new migration head; use separate clean checkouts and scratch database snapshots, run previous `npm test` and `npm run radof-tool -- health --json` as phase plan §8.8 requires. SQLite generated migration has no automatic down guarantee: test restoration of the pre-migration scratch DB from a backup and old-code operation; do not claim destructive SQL rollback. Evidence: single-test `sdlc-async-schema.test.mjs`, generated diff and recorded clean-checkout commands/results. Commit `feat(cr-21): add durable async task ledger`.

### WP-C2 — admission and claim

**Paths:** new `src/lib/sdlc-harness/async/tasks.ts`, `flags.ts`, `tests/sdlc-async-tasks.test.mjs`, `tests/sdlc-async-flags.test.mjs`, `.env.example` (security review required). Server-only internal `admitTask` is **not exported**; expose admission solely to a test harness through dependency injection in tests, not a production work-launch API. Export `asyncTasksEnabled()` and a bounded `claimTask` for runner use; neither launches work. Tests race N admissions against one scratch DB, assert one task/id, duplicate key equality and conflicting hash typed refusal; forged bindings and revoked membership fail closed. Concurrent claims have one winner. Test every gate literal and zero queries/network when off. Before adding the gate run `grep -RIn 'SDLC_.*ENABLED\|SDLC_ASYNC_TASKS_ENABLED' tests/` and inspect negative gate-existence assertions; necessary updates belong in this same commit, without weakening tests. Single-tests `sdlc-async-tasks.test.mjs` and `sdlc-async-flags.test.mjs`; `tests/env-example.test.mjs` verifies the documented default. Commit `feat(cr-21): add idempotent async admission and claim`.

### WP-C3 — bounded reconciliation

**Paths:** `src/lib/sdlc-harness/async/runner.ts`, `tasks.ts`, `scripts/qa-async-reconcile.mjs`, `tests/sdlc-async-reconcile.test.mjs`, `tests/sdlc-async-restart.test.mjs`. Export awaited `reconcileBatch`, `sweepDeadlines`, `cancelTask`, `pauseBackgroundTasks`, `resumeBackgroundTasks`; no export may launch work outside the ledger. Cap batch size, concurrency and wall-clock budget (recommend 32 rows, 2 concurrent, 30 seconds per invocation; check deadlines at each CAS); no unbounded loops, detached promises or hidden timers. An injected clock permits deterministic expiry and backoff; restart re-scans ordered non-terminal rows; claim attempts start at 1 and increase only on a successful new claim. Exhaustion → dead letter and escalation. Atomic terminal+cleanup/resume intent and deduplicated receipt implement §3. `pauseBackgroundTasks` also sets a durable refusal condition using the task/event objects only; absence/ambiguity fails closed, and foreground human work is never gated. Define how durable global pause survives when no task exists **before implementation**; do not silently add a third table. Tests assert expiry/reclaim, bounded attempts, timeout+cleanup, cancel-after-terminal, pause/resume, retry safety, token fencing, parent receipt and no tool re-execution. Implement a spawned fixture process using the same scratch DB, signal SIGKILL after it signals a committed claim, wait for expiry, restart another process; no SIGKILL availability means mark this test unsupported and **do not claim real kill evidence**. A separate injected-expiry test simulates a crash and remains explicitly labelled simulation. Single-tests `sdlc-async-reconcile.test.mjs`, `sdlc-async-restart.test.mjs`; execute `node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-async-reconcile.mjs` offline and record output. Commit `feat(cr-21): add bounded async reconciliation`.

### WP-C4 — failures and telemetry

**Paths:** `src/lib/sdlc-harness/async/audit.ts`, `tasks.ts`, `runner.ts`, `tests/sdlc-async-audit.test.mjs`. Use a closed vocabulary such as `disabled`, `validation`, `conflict`, `not_authorized`, `deadline`, `cancelled`, `executor_failure`, `unsafe_retry`, `exhausted`; fixed bounded messages, no raw exceptions, prompts, secrets or credentials. Transactional `sdlc.async.*` event rows are authoritative; optional redacted structured logs are best effort and must never be mistaken for ledger evidence. Statement-spy as in `tests/sdlc-vfs-versioned.test.mjs:18-19,48-49`, plus transaction-failure injection: each successful mutation has its event and rollback leaves neither, while duplicate/no-op produces no state transition. Redaction canary checks persisted row, event and captured logs. Import-statement-only purity scan verifies no exported fire-and-forget launch surface, no sidecar/remote protocol import, and no tool executor; supplement with explicit export inventory and runtime spies (a scan alone cannot prove behavior). Single-test `sdlc-async-audit.test.mjs`; commit `test(cr-21): cover async failure semantics and redaction` (implement mandatory atomic event logic no later than the first state-writing commit, not retroactively).

### WP-C5 — documentation and evidence

**Paths:** `README.md`, existing `/guide` diagram/view if describing the new flow (`src/components/guide/diagrams.ts`, `src/components/guide/GuideView.tsx`), `docs/change-requests/evidence/phase3-cr-3c.md`. Document inactive seam, exact flag behavior, bound values, rollback/drain and human escalation, no new caller and all limitations. Evidence records exact commands and outputs actually run, §5 five rows, migration and old/new compatibility, statement spy, redaction, registry, security reviewer and decision record, clean-checkout PR-head CI URLs/Node 20 and 22, and manual-only gaps; no staging/canary claim. Verify using the commands in §8 and diff review. Commit `docs(cr-21): document durable async evidence`. The 3B plan and its evidence are merged, append-only artifacts: cite, never amend them.

## 5. Governance §8.3 reconciliation matrix

All rows are **planned**, no results claimed. Each is run with the single-test form in §4; capture exact subtest outputs and CI run URL in C5.

| Case | Test and required evidence |
| --- | --- |
| Restart reclaim | `sdlc-async-restart.test.mjs`: child commits claim, parent SIGKILLs it, lease expires, new runner claims attempt+1; cap leads to dead letter and human escalation. Assert pure/idempotent effect once; unsafe unknown effect is never retried. Separately label simulated-expiry coverage. |
| Two-runner CAS | `sdlc-async-reconcile.test.mjs`: two independent runners race on one DB, one token wins, loser no-ops, one claim event. |
| Late terminal completion | Same test: cancel or sweep timeout, then submit old token/attempt twice; no terminal overwrite, bounded rejection event, cleanup event present. |
| Parent-resume-once | Same test: duplicate terminal notifications and crash between claim/receipt; one unique intent and one transactional parent receipt/effect, zero tool executions; test process crash boundary and distinguish fixture from real parent integration. |
| Breaker pause | Same test: injected breaker opens mid-work, fences work, pauses and refuses new admissions, events recorded; deadline still sweeps; closing permits authorized resume. Verify foreground fixture unaffected; 3E itself is not implemented. |

## 6. Flags, rollback and legacy identity

`SDLC_ASYNC_TASKS_ENABLED === "true"` only; `1`, `True`, `" true "`, empty and absent are off. Proposed admission/claims require **both** this flag and `SDLC_DELEGATION_ENABLED === "true"`, consistent with ADR-0005 D5 and re-resolution of child identity; surface gate alone refuses before DB/network. Master off also stops new work. The future `.env.example` line defaults false and is included in mandatory security review; no current edit.

Flag off: no existing runtime imports or call sites are added, including `agent-swarm.ts`, its route, chat, meetings and reports; baseline files remain byte-identical (verify `git diff <baseline> -- <paths>` empty). `sdlc-async-flags.test.mjs` spies on DB and fetch for every disabled value; existing regression snapshots and `tests/agent-swarm.test.mjs` remain green. Schema is additive; old code on new schema and new code on old schema with flag off are verified separately. This is stronger and narrower than claiming the existing remote task is durable.

Rollback: set async flag false; no new admissions or claims; legacy paths stay unchanged. There is a necessary distinction between ordinary off-path and drain: **a separately invoked, explicit operator-only maintenance sweep**, with no executor and no new claims, may access existing tables to mark elapsed deadlines, write cleanup/resume intents and audit; it is not wired to a route/cron here. Thus “tables unreferenced” applies to ordinary flag-off traffic, not maintenance. Keep the maintenance capability until all nonterminal rows are terminal; without an approved invocation host, drain is manual/future-CR work and rollback cannot promise a time-to-drain. Do not remove code/tables while work remains. Then revert future feature commits if desired; keep additive tables/rows; dropping them is a later CR. Clock-independent outstanding work cannot magically terminate if no sweep is invoked. No autonomous production operation is authorized.

## 7. Risks and threats

| Risk / detector | Mitigation and unresolved owner action |
| --- | --- |
| Duplicate execution; count effect receipts per key | Fenced attempts, pure/idempotent executor, unsafe unknown outcome → dead letter. No external exactly-once guarantee; owner must approve any future real executor. |
| Double parent resume; duplicate intent/receipt query | Unique intent plus atomic local receipt/effect; fail closed when no transactionally idempotent adapter. Owner decides later integration, not chat rewire. |
| Ledger growth; status/event counts and oldest age | Bounded payloads, cap batch, monitor counts; no deletion of append-only evidence. Owner must decide retention/archive in a later CR before real use. |
| Retry storm; attempts and reclaim-rate counts | Hard max, bounded batch/concurrency, deterministic bounded backoff, deadlines, escalation; owner selects max (§9). |
| Clock skew; expired-lease and deadline anomalies | Single DB-authoritative UTC clock for comparisons, bounded leases, injectable tests; refuse ambiguous clock/DB failure; operators investigate skew. |
| Indefinite pause/starvation; oldest paused/deadline query | Deadline continues while paused; bounded sweeper marks timeout and human escalation. No host means no liveness guarantee; owner must resolve invocation before actual use. |
| Secret leakage / unauthorized principals | Server-resolved identity, no credential inheritance, allowlisted bounded fields and redaction canary, mandatory security review. |
| Crash between parent effect and receipt | Transactional local effect+receipt only; external effect is not safe unless separately idempotent; unsupported parent stays pending/escalated. |
| Stale completion/cancel and clock race | Transactional status/version/token/deadline predicates; terminal immutable; late rejection audit. |

## 8. Verification plan

Nothing in this section was executed in this planning session. In future clean checkouts record environment, exact commands, exit codes, counts and run URLs. Supplied baseline expectations: 286/286 `npm test` and 14/14 `npm run qa:delegation`; new tests increase the former, so assert all pass rather than inventing a new total.

```bash
npx tsc --noEmit
npx eslint .
npm test
npm run qa:delegation
npm run build
```

Run individual files with `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/<file>.test.mjs`. For new scratch tests use `withScratchDatabase` and `withEnv` from `tests/support/tooling-test-utils.mjs`, **one scratch invocation per file**; import every module reaching `@/db` dynamically inside the test body after DB environment is set, binding `loaded`, never `module`. Tests need no provider credentials: isolate with `withEnv` and stub `globalThis.fetch`; otherwise expect `no_key` refusal. Pure-import scans examine import statements only. Migration generation and scratch/compatibility checks are the separate C1 acceptance procedures, not additional standard gates.

CI must prove actual tests, type/lint/build and migration coverage at the PR head on Node 20/22, plus unchanged sidecar/sandbox jobs, with run IDs. CI only proves real SIGKILL if the spawned-process test actually runs and passes there; skipped/unsupported is a gap. Human-only: recorded plan approval, security review, two XL approval seats, inspection of migration/retention and operational drain; a fixture does not prove deployment liveness. qa:delegation or a dedicated QA command is not assumed to be run by existing CI unless the actual run shows it. No staging instance, provider, release or production result is inferred.

## 9. Decisions required from owner (all proposed)

| ID | Options; recommendation; consequence |
| --- | --- |
| D-C1 | Async flag alone vs also delegation master: **require both** for admission/claim, per ADR D5 and identity dependency. Turning either off refuses new work; drain-only sweep remains separate. |
| D-C2 | `max_attempts`: 1, 3, or another finite bound; **3 total claims**. Balances recovery and storm risk; unknown side effects still dead-letter immediately. |
| D-C3 | Deadline: caller-specified bounded value, fixed default, or no deadline; **15 minutes default, server-clamped to 1–60 minutes**. Pauses consume deadline; no indefinite work. |
| D-C4 | Dead-letter target: named human-operated queue, durable ledger only, or email; **durable event + owner review of ledger**, no automatic email/notification. Requires an eventual authorized operational query and leaves alert latency unresolved. |
| D-C5 | Invocation: route, cron/admin action, or none; **none in this CR**. Lowest attack surface and exact legacy identity, but no production progress/drain; real integration requires separate review and an operator. |
| D-C6 | Durable global breaker refusal with only two new objects: reserved sentinel ledger row vs per-scope rows vs defer; **sentinel row with a fixed reserved key and event-CAS**, never claimable and never treated as a task. Requires design/security validation of constraints and empty-ledger bootstrapping; if incompatible, stop for an amendment rather than add an unplanned table. |
| D-C7 | Parent effect: transaction-backed local receipt vs invoking existing chat continuation vs defer; **local fixture + fail-closed unbound production adapter** until a safe parent exists. Shows the contract without asserting chat continuation's crash safety. |

The owner must explicitly approve this document and record the security review before implementation, including the flag and `.env.example` change. Human role-seat concentration is as recorded in phase plan §12.11, not an assumption of completed review. Any owner choice that expands scope requires a revised plan/security review.

## 10. Findings register

| ID | Finding and disposition |
| --- | --- |
| P-4 / F-2 / F-7 | Settled D2 Option A; remote Agent Protocol, sidecar and employee-bound events are not selected (phase plan §§2.3, 12.2). |
| F-3 / F-3A-1 / F-3A-2 | No active generic durable graph host; first `@/db` import pins client; one scratch DB per file. Observe §2 and §8. |
| P-13 | Provider cancellation is not guaranteed (3B plan §1.6); lease fencing is not process cancellation. |
| P-21 | DB import before URL setup can create a stray DB (3B evidence); dynamic import after scratch env. |
| P-22 | No CI run returned for baseline SHA; older 3B main run failed overall. Resolve with real green PR-head/main evidence, not the supplied green assertion. |
| P-23 | Existing Phase 1A continuation's multi-step resume has a crash window (`continuations.ts:112-133`); it cannot establish exactly-once parent effects. D-C7 gates integration. |
| P-24 | Disabled flag vs required deadline sweeps requires a separate restricted drain seam; without a host no deadline liveness is assured. D-C5 gates operations. |
| P-25 | Lease expiry cannot establish absence of an external effect; only idempotent/pure executors may retry, otherwise escalate. |
| P-26 | A global pause must survive an empty task set without adding an unplanned table; D-C6 proposes a sentinel subject to review. |

## 11. Merge order and shared files

Phase plan §5/T-15: schema and generated migrations **3A → 3C → 3D → 3E**, each only its own additive objects; coordinate `.env.example` and CI shared edits in that order, rebase/regenerate against the latest migration head before implementation, never edit an applied migration. No sub-CR touches `compose.yaml`, `Dockerfile`, `sidecar/**` or `sandbox-worker/**`. 3C depends on 3A only; 3B is a merged reference, not a new dependency. Security review covers schema, runner, authorization, flag and `.env.example` before implementation; any change to `src/proxy.ts`, `src/lib/auth/**`, `src/lib/tooling/**`, webhooks, notifications or `next.config.ts` is outside scope and needs a separately scheduled review/amendment. 3D may consume read-only advisory task evidence but may not turn it into a human gate decision; 3E needs the stable pause/resume/refuse seam, fenced claims and events, not a new 3C budget or an automatic foreground block.

## 12. Open questions

1. Who will operate and monitor the dead-letter ledger, and through what authorized interface? D-C4 avoids inventing one.
2. Will the owner accept an inert, fixture-proven parent adapter and no invocation host as satisfying the intended 3C scope, or require a separately reviewed integration? D-C5/D-C7 recommend the former.
3. Can the reserved sentinel representation satisfy durable global pause and audit constraints without distorting task lifecycle? D-C6 requires review before implementation.
