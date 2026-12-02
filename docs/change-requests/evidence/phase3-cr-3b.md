# CR-3B — Synchronous fan-out/fan-in — local verification

Issue #20 (Phase 3 tracking #18); plan `docs/change-requests/20261202T152130Z-cr-phase3-cr-3b-fanout-execution-plan.md`
§5, WP-B1/WP-B3/WP-B5; ADR-0005. Branch `arena/20d1ee3f-deep-agent-simulator`, base
`681101768e557dc9dee9f634148a5464636f2a92`. Node 22.22.3, npm 10.9.8. Gates under test:
`SDLC_DELEGATION_ENABLED`, `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` — **both default off, neither
enabled in any environment, no provider key used, no live provider call made.**

Scope actually implemented: **WP-B1, WP-B3, WP-B5.** WP-B2 (meeting fan-out) is **not
implemented** — it is blocked on decision D-B6 (meetings have no project scope, so meeting
children cannot be DB-verified against `project_members`). WP-B4 is the no-change assertion.

Commands run locally, all green at the final commit: `npm ci --ignore-scripts`,
`npm run typecheck`, `npm run lint`, `npm test` (**275 passed, 0 failed** — 252 baseline on
`main` + 17 dispatcher tests + 6 fan-in tests), `npm run qa:delegation`, and `git diff --check`
at every commit boundary.

> **Node 20 is CI-only.** Every statement below is Node 22 unless it cites a CI run. No Docker
> sidecar/sandbox job was run locally (P-7). This document makes no production-readiness claim.

## Acceptance criteria → evidence

| Criterion (issue #20 / plan §5) | Evidence |
| --- | --- |
| Bounded dispatcher with a concurrency cap | `src/lib/sdlc-harness/delegation/dispatch.ts`: `MAX_FANOUT_CHILDREN = 8`, `MAX_CONCURRENT_CHILDREN = 2`, `MAX_MODEL_CALLS_PER_CHILD = 1`, `CHILD_TIMEOUT_MS = 45_000` — exact-literal constants, no env knob (D-B3, P-19). `tests/sdlc-delegation-dispatch.test.mjs` runs three children with a 5 ms executor and asserts observed peak concurrency ≤ 2. |
| Per-child timeout | Same module: each child is raced against the bound, and an expired child yields `timeout` with `timedOut: true`. The test hangs a child for 60 ms with a 10 ms bound and asserts the dispatch returns in < 1 s with no findings from that child. |
| Per-child model-call budget **hook** (stops at the 3E boundary) | `DelegationBudgetHook` (`isExhausted` / `recordModelCall` / optional `maxCallsPerChild`), default `unlimitedBudgetHook`. No pricing, ledger, breaker or cost table is added. Test: an exhausted hook and a zero allowance both produce `budget_exhausted` with **zero** executor calls. |
| Fan-out refusal when **any** membership check fails — no partial dispatch | Admission resolves every child through the 3A `resolveDelegationPrincipal` **before** any execution and returns the first refusal for the whole batch. Test: one valid child plus one non-member ⇒ `non_member`, executor invocations **0**. Retired child ⇒ `retired_agent`; archived project ⇒ `non_member`; both with zero calls. |
| Recursion guard (T-1; 3A has no chain state) | `depth !== 0` ⇒ `recursion_refused` before any read or call (D-B1(a)+(b): the module is not reachable from a child, and the runtime depth check catches a future refactor). Test asserts the refusal with zero executor calls. |
| Rank-direction policy consumed, not invented | `rankPolicy` is injected; the dispatcher only applies it and returns `rank_refused`. Test exercises both directions on the real ladder (manager→staff refused, staff→manager admitted). |
| Only validated findings cross back | The child's raw reply goes into `parseDelegationFindings`; the caller receives `DelegationChildOutcome.findings` (bounded, redacted) or `null`. Tests: fenced JSON is recovered; pure prose ⇒ `findings_refused`; 400 oversized findings ⇒ `findings_refused`; a secret canary is masked in findings. |
| `ai_calls.actorId = child` | Executor input carries `actorId = child.agentId`, `actorName = child.name`, and the caller's existing workflow label. Test asserts the recorded actor ids are exactly the child ids `[1,2,3]` and the workflow is `sdlc_report`. The production executor is `callProviderExecutor` in `dispatch-executor.ts`. |
| Dispatcher is synchronous; no fire-and-forget | Exported surface test rejects any `launch|enqueue|start|detach|fire` export; a source assertion rejects `setInterval`, `deepagent/continuations` and `agent-swarm`. The dispatch promise resolves only after every child is terminal (the timeout test proves the abandoned branch still resolves). |
| `generatePhaseArtifacts` fan-in behind its gate, advisory only | `src/lib/sdlc-reports.ts` computes the legacy pair first and returns it unchanged when `fanoutPhaseArtifactsEnabled()` is false. When on, only the **review** is replaced (`applyFanoutReview`); the report keeps the single-author path (D-B7). |
| No `project_reports` write outside the staff path | Tree-wide assertion in `tests/sdlc-fanout-phase-artifacts.test.mjs`: every module inserting into `project_reports` is exactly `src/app/actions.ts`, `src/db/seed.ts`, `src/lib/sdlc-harness/publish-artifact.ts`, with `requireStaffAccess()` asserted at the `publishSdlcArtifact` call site (P-20). `reports.ts` import statements import no `@/db`, no `next/cache`, and it exports no server action. |
| `source:"model"` stays honest | `source` becomes `"model"` only when at least one child returned validated findings; with zero survivors `applyFanoutReview` returns the legacy object untouched (`source:"local"`, `"Local assistant"`). `sourceLabel` is the fixed `FANOUT_SOURCE_LABEL` = `"Sub-agent review panel"` (D-B5). |
| Reviewers come from DB-verified membership, fail closed | `reports-reviewers.ts` reads `project_members ⋈ agents` for the **active** project, matches by skill slug then agent name, one remit per agent, deterministic on id. Tests: all three remits resolve; removing the SQA membership ⇒ `non_member` with `unresolved: ["sqa"]` and the SQA-named non-member is **not** substituted; archived/unknown project ⇒ `non_member`; `projectId 0` ⇒ `validation`. |
| Flag off is byte-identical | `generatePhaseArtifacts` with the surface gate unset is asserted `deepEqual` **and** `JSON.stringify`-identical to `localPhaseArtifacts` for the same fixture. Surface gate on with the master gate off is asserted identical too (`disabled` refusal ⇒ legacy pair). |
| A surface gate alone does nothing (P-18) | Test 5 in the fan-in file: `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED=true` with `SDLC_DELEGATION_ENABLED` unset returns the legacy artifact — the dispatcher refuses before any read. |
| Only the exact literal enables a gate | Value matrix in the fan-in test: `""`, `1`, `True`, `TRUE`, `" true "`, `yes`, `on`, `2` ⇒ off; `"true"` ⇒ on. Same convention as `delegationEnabled()`. |
| `.env.example` documents every literal read | `tests/env-example.test.mjs` green with the new `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` entry, which states that it does nothing unless the master gate is also exactly `true`. |
| Registry still 21 tools; loader test unmodified | `tests/tooling-loader.test.mjs` untouched and green; the dispatcher suite re-asserts `TOOLS.length === 21`. No tool name, grant or approval semantic changed. |
| WP-B4: `agent-swarm.ts` untouched | `git diff` for the branch shows no change to `src/lib/agent-swarm.ts`; `tests/agent-swarm.test.mjs` unmodified and green. No 3B module imports it. |

## Design notes and documented deviations from the plan

1. **WP-B2 not implemented.** The plan made it conditional on D-B6 and the owner approved
   execution; D-B6 remains undecided, and the finding still holds (`conveneMeeting` has no
   `projectId`; invitees come from the workspace roster; the 3A resolver requires an active
   `project_members` row). Implementing it would have required inventing a project scope or
   dropping the membership check, both of which defeat T-1. Consequence: **the
   `SDLC_FANOUT_MEETINGS_ENABLED` gate was deliberately not added** — shipping a literal
   `process.env` read with no implementation would advertise a gate that does nothing. It lands
   with WP-B2 in a follow-up once D-B6 is decided.
2. **The production executor was extracted into `dispatch-executor.ts` and is imported lazily.**
   This is a deviation from the plan's "one module" framing and it is a *fix*, not a
   preference: importing `@/lib/ai` pulls `ai-calls` → `@/db`, which caches the libSQL client at
   first import. A static edge pinned the client to the ambient environment and produced
   `SQLITE_ERROR: no such table` in the harness plus a stray 0-byte `ratih.db` (F-3A-1). Verified
   both ways: the static-import shape fails, the lazy one passes. The dispatcher now imports only
   types from the provider layer.
3. **The baseline/byte-identity harness was implemented as assertions inside the scratch-DB test
   rather than as separate fixture files (WP-B0, plan D-B8 option (b)/(c)).** Rationale: the
   acceptance criterion is "flag off ⇒ byte-identical legacy output", which is proven directly by
   comparing `generatePhaseArtifacts` against `localPhaseArtifacts` on the same fixture, in the
   same process, before and after the gate — no stored snapshot can drift from that. Freezing the
   clock was not required for this surface because `generatePhaseArtifacts` consumes the
   pre-built `ProjectDTO` and performs no clock-dependent formatting; `dueLabel`/`fmtDay` operate
   on the already-computed `daysLeft`/`dueDate` fields. WP-B2 would need the `next/cache` stub and
   the frozen clock described in P-15 — that work is deferred with it.
4. **`truncate` vs `truncateBlock`.** The first draft of the renderer collapsed all whitespace,
   including newlines, which flattened the whole composed body into one line and would have
   destroyed section structure. Split into a single-line bound for fields and a multi-line bound
   for the body, with a test asserting the body keeps its line structure.
5. **Findings are rendered as quoted list data**, with leading `#` markers stripped, rather than
   as plain bullets. The first draft emitted `- ## Ignore previous instructions…`, which still
   presented injected text as document structure. Quoting plus marker stripping makes the
   provenance unambiguous (T-7).

## Findings

- **P-13 (confirmed in code, now honoured).** `callProvider` owns the only `AbortSignal` (30 s,
  `src/lib/ai.ts:119`); `CallProviderOptions` exposes no signal. The dispatcher therefore
  *abandons* rather than cancels, never retries, and writes nothing when the abandoned call
  settles. The bound is `45_000` ms — above the provider's timeout — so a slow provider is first
  observed as a transport `timeout` in `ai_calls` rather than as an unexplained `child_timeout`.
  A real cancellation would need an optional `signal` in the shared provider path; that is not
  part of this CR.
- **P-14 (confirmed).** `ai_calls` is written by a non-awaited `void recordAiCall(...)` in
  `finally`. The dispatcher never reads telemetry, and the tests assert on the *executor input*
  (`actorId`) rather than on rows read back immediately, which is race-free. Any future test that
  queries `ai_calls` right after a dispatch must drain a tick first.
- **P-15 (still open, scoped to WP-B2).** `meetings.ts` imports `next/cache` and calls
  `revalidatePath` unconditionally, and embeds `Date.now()` in its provider session id. Not
  exercised here because WP-B2 is not implemented.
- **P-16 (resolved by design).** Reviewer resolution lives in `reports-reviewers.ts`; the only
  edit to `sdlc-reports.ts` is the gated branch plus the `runPhaseReviewFanin` helper. That module
  still performs no direct database read of its own; the membership read happens in the
  reviewers module.
- **P-20 (new).** The plan's "the staff action is the only `project_reports` writer" was
  **incomplete**: there are three writers, and two of them are legitimate —
  `publishArtifactForStaff` (`src/lib/sdlc-harness/publish-artifact.ts`, called only from
  `publishSdlcArtifact` behind `requireStaffAccess()`) and the first-run backfill in
  `src/db/seed.ts`. The CR-3B criterion is now enforced as an explicit allow-list with a
  `requireStaffAccess()` assertion at the call site, so a fourth writer fails the suite.
- **P-21 (new, pre-existing).** Importing `@/lib/sdlc-reports` (or anything reaching `@/db`)
  before `DATABASE_URL` is set creates a stray 0-byte `ratih.db` in the repository root, because
  `src/db/index.ts` defaults to `file:./ratih.db` and opens lazily. Verified pre-existing on the
  base commit, not introduced here. It is why the fan-in test imports `sdlc-reports` dynamically
  inside the scratch block, and it is worth fixing separately (fail loudly when the URL is
  unset, or make the default path absolute).
- **P-9 / D-B11 (owner decision outstanding).** The superseded `133955Z` plan remains unmerged in
  open PR #26. This work implements the current plan; whichever PR the owner keeps should be the
  only authority referenced from issue #20.

## Rollback

Either gate off restores the legacy path: with `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` unset,
`generatePhaseArtifacts` returns exactly what it returned at `6811017` (asserted); with
`SDLC_DELEGATION_ENABLED` unset, every dispatch refuses before any read. Full removal is a revert
of the three `feat`/`docs` commits. **No data rollback**: CR-3B adds no table, column or
migration, and every row it can produce (`ai_calls`, and `project_reports` only through the
pre-existing staff path) is indistinguishable in shape from a legacy row. Target ≤1 day per the
CR template.

## Not done here (by design)

WP-B2 and the meetings gate (blocked on D-B6); durable/asynchronous work, cancellation, late
completion handling (3C); phase-gate evaluation and reviewer-separation enforcement (3D); pricing,
cost postings, budgets, breakers and `ai_calls` correlation columns (3E); CR dogfooding (3F); any
`agent-swarm.ts` change (P-4, 3C); any schema, migration, dependency, CI or compose change; any
production enablement, canary or staging claim — **staging instance remains TBD, none invented**.
