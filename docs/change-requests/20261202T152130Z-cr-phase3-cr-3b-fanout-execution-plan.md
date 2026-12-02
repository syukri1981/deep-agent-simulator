# Stage 2 Execution Plan: CR-3B — Synchronous Fan-out/Fan-in Orchestration

```text
Version:    20261202T152130Z
Status:     approved for execution by the owner ("Approved. Execute the plan", 2026-12-02) —
            implementation complete on arena/20d1ee3f (WP-B1, WP-B2, WP-B3, WP-B5; WP-B4 no-change);
            decisions D-B6 and D-B11 recorded in §10.4/§10.5 — see the evidence file for results
Supersedes: 20261202T120556Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md (amended by,
            and superseded in favour of, 20261202T122347Z — this document restates only CR-3B)
            20261202T133955Z-cr-phase3-cr-3b-fanout-execution-plan.md (unmerged draft, open
            PR #26 on branch arena/9b3f172c-deep-agent-simulator — superseded by record, §1.6;
            its Status line can only be flipped by the owner merging that branch)
CR Issue:   #20 (CR-3B); Phase 3 tracking #18; predecessor #19 (CR-3A) merged via PR #25
ADR:        docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md
            (already names 3B's written ADR — no new ADR required, §1.3)
Plan:       docs/change-requests/20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
            (§1.3, §1.4, §5, §6 CR-3B / WP-B1..WP-B5, §7 T-1/T-7/T-12, §8, §10, §12 D1-A/D5,
            Appendix A)
Baseline:   syukri1981/deep-agent-simulator @ 681101768e557dc9dee9f634148a5464636f2a92
Branch:     arena/20d1ee3f-deep-agent-simulator (session branch for this task)
Workflow:   docs/agentic-change-request-workflow.md · docs/document-versioning.md (§3.2)
```

> **Planning-only artifact.** This document is a **proposal** for CR-3B. It creates no code,
> schema, migration, dependency, environment-file, CI, compose, feature-flag, sidecar, worker,
> or production change, and it implements nothing. The header status is
> `draft — planning-only, awaiting owner approval`. Implementation of any work package starts
> only after the owner (syukri.suwandha.1981@gmail.com) explicitly approves **this** document —
> for example "3B GO" — and records the mandatory human security review. Nothing here is an
> enablement, canary, release, or merge authorization. No GitHub issue is filed by this task;
> gaps are recorded as findings (P-9…P-19) in §2.

---

## 1. Scope & Verdict

### 1.1 What CR-3B is

CR-3A (merged, §2.1) delivered an identity and context **substrate** with zero runtime callers.
CR-3B is the first Phase 3 sub-CR that changes behaviour on **existing** user-facing surfaces,
and only when gates are exactly `"true"`. Three things:

1. **A bounded, synchronous parent dispatcher** —
   `src/lib/sdlc-harness/delegation/dispatch.ts` (new, server-only). It is the single entry
   point for fan-out: it verifies **every** child against the database before **any** child
   runs, enforces a concurrency cap, a per-child wall-clock bound, and a per-child model-call
   budget hook that exists only as a seam for 3E. It never launches detached work (T-12).
2. **`conveneMeeting` fan-out** (`src/lib/meetings.ts`) behind
   `SDLC_FANOUT_MEETINGS_ENABLED`: each invited bot produces one bounded findings payload under
   its **own** DB-verified identity; the meeting transcript is assembled **only** from those
   validated findings.
3. **`generatePhaseArtifacts` fan-in** (`src/lib/sdlc-reports.ts` +
   `src/lib/sdlc-harness/delegation/reports.ts`) behind `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED`:
   Architecture / DevSecOps / SQA children produce bounded review findings consumed as
   **advisory sections**; the staff-owned publish path is untouched, and `source` labels stay
   honest.

Everything else in 3B is wiring, tests and documentation. No new table, no migration, no new
tool, no registry change.

### 1.2 Verdict

**Plan status: draft — planning-only, awaiting owner approval. Nothing is implemented,
enabled, or merged.**

Predecessors are satisfied: CR-3A is merged at `6811017` (PR #25, §2.1) with its substrate,
`npm run qa:delegation` harness and default-off gate; the phase-level host decision (D1-A) and
flag-name convention (D5) stand; issue #20 is open. Baseline CI at the branch point is green
(run `46890489458`, all six jobs, §2.1).

**Approved and executed.** The original verdict gated WP-B2 on an unresolved ambiguity
(P-11/D-B6: meetings carried no project scope, so no DB-verifiable child membership existed for
meeting invitees). D-B6 is now decided (§10.4) — the unique common active project of all
attendees — so all five work packages have shipped or been discharged: WP-B1, WP-B2, WP-B3 and
WP-B5 landed, and WP-B4 is the recorded no-change. What remains is not design work but process:
the recorded human security review and the owner's release decision.

Remaining gates before any implementation: (a) explicit owner approval of this document ("3B
GO"); (b) the mandatory human security review recorded against the `src/lib/sdlc-harness/**`
and chat/meeting/report diffs; (c) the two XL approval seats recorded **in form only**
(owner-accepted separation-of-duties concentration, phase plan §1.6/§12.11); (d) a named
staging instance before any canary — **TBD, none invented**.

### 1.3 Classification and ADR verdict (phase plan §1.4)

| Attribute | Value | Source |
| :--- | :--- | :--- |
| Size | **XL** | phase plan §1.4 |
| Risk | **High** | phase plan §1.4 — "chat/meeting/report paths change behaviour when flag is on" |
| Mandatory gates | written ADR + **two human approvals** + security review | phase plan §1.4 |
| New ADR required? | **No.** §1.4 names "written ADR (this document)" for 3B, i.e. the phase ADR already merged as `docs/adr/20261202T122347Z-adr-0005-…`; 3B's design decisions are recorded in §4/§10 of *this* plan, and any decision that outgrows a plan row escalates to an ADR-0006 amendment **only if the owner requires it** | §1.4 read in this session |
| Docs-only carve-out | This planning task is itself docs-only (`docs/change-requests/**` only) and mandates no `docs/adr/` edit | task scope |

So: **no new ADR**; this plan is the 3B execution record, ADR-0005 is the governance record.
The two-approval gate is satisfied "in form only" by owner acceptance (owner holds
security-reviewer, second-approver, canary-owner and release-operator seats).

### 1.4 Bounded contexts touched (planned)

- **`delivery/SDLC` (primary):** new `delegation/dispatch.ts`, new `delegation/reports.ts`;
  flag-gated edits to `src/lib/meetings.ts` and `src/lib/sdlc-reports.ts`.
- **`tool-harness` (read-only interaction):** child principals are typed as
  `ToolExecutionContext["principal"]` = `{agentId, source}` (`src/lib/tooling/contracts.ts:50-58`)
  and **3B issues no tool calls at all** (§1.5); the 21-tool registry is untouched.
- **`ai-provider` (unchanged contract, new callers):** `callProvider`
  (`src/lib/ai.ts:198`) is used as-is; its 30 s transport timeout, error shape and
  best-effort telemetry are **not** modified (see P-13/P-14).
- **`persistence` (no schema change):** existing `ai_calls`, `meetings`, `project_reports`,
  `project_activity` rows only.
- **`sidecar` / `sandbox-worker`: not touched** (no dependency, no compose, no CI change).

### 1.5 Explicit non-goals for 3B

No durable/async launch (3C), no new tables or migrations, no `agent-swarm.ts` rewire (WP-B4),
no phase-gate evaluation (3D), no pricing/ledger/breaker (3E), no CR dogfooding (3F), no child
tool execution or approval, no new external tool, no change to approval/session/CSRF/token
semantics, no sidecar/worker access to control-plane secrets, no child inheritance of parent
rank/credentials, no autonomous approval/merge/release/risk acceptance/flag flip, no UI change
outside the existing `/guide` documentation surface.

### 1.6 Reconciliation with the existing CR-3B plan (P-9)

Issue #20 already carries a comment pointing at an earlier CR-3B plan:
`20261202T133955Z-cr-phase3-cr-3b-fanout-execution-plan.md`, unmerged on branch
`arena/9b3f172c-deep-agent-simulator` inside **open PR #26** (1 commit, 1 file, +850 lines, base
`6811017`, `mergeable_state: clean`, head `bb8ed00`, no reviews, no comments).

That artifact covers the same scope and is **substantially correct** — this document was
authored after reading it, and its verified claims (SHAs, anchors, findings P-9…P-16, the
WP-B0 baseline idea) are carried forward rather than re-derived. It is superseded here because
verification in this session found four corrections that change the design, plus one governance
gap:

| # | What the earlier draft says | What this session verified | Consequence |
| :--- | :--- | :--- | :--- |
| 1 | Per-child timeout "uses `AbortSignal`/awaited race and always settles" | `callProvider` has **no caller-supplied abort signal**: `CallProviderOptions` (`ai.ts:166-176`) exposes only UA/workflow/actor/components, and `postJson` (`ai.ts:114-125`) hardcodes `AbortSignal.timeout(30_000)`. A dispatcher bound **shorter** than 30 s cannot cancel the fetch | P-13; D-B3 must specify an abandonment rule, and the plan may not claim cancellation |
| 2 | Snapshot harness "freezes `Date.now`/ids + mocked provider transport" | `conveneMeeting` imports `next/cache` and calls `revalidatePath` **unconditionally after the insert** (`meetings.ts:318-322`); the legacy session id embeds `Date.now()` (`meetings.ts:265`) | P-15; WP-B0 needs a `next/cache` path stub and a frozen clock *before* byte-identity is assertable — a "mock transport only" harness cannot import `meetings.ts` green |
| 3 | `ai_calls` row counts asserted directly after a fan-out | Telemetry is written by a **non-awaited** `void recordAiCall(...)` in `finally` (`ai.ts:331-334`) | P-14; the harness needs a settle barrier or the actorId assertion flakes |
| 4 | Fan-in resolves reviewers from `project_members` inside the report path | `generatePhaseArtifacts` receives pre-built `ProjectDTO`/`Workspace` and performs **no DB reads** (`sdlc-reports.ts:173-188`, call site `actions.ts:1930`) | P-16; keep the DB resolution in `reports.ts` and pass resolved reviewers in, so `sdlc-reports.ts` keeps its db-free shape |
| 5 | Two plans exist for one CR; neither records supersession | — | P-9 / D-B11: the owner must dispose of PR #26 (recommend: close it in favour of the PR carrying this document), otherwise #20 has two competing authorities |

**This document does not touch, push to, or modify PR #26 or its branch.** Disposition is the
owner's (D-B11).

### 1.7 Work-package expansion (file-level design notes)

#### WP-B0 — Baseline capture (new, proportional to P-10/P-15)

A test-only work package that lands **before any runtime edit**, because "byte-identical" is
otherwise unverifiable (no existing test touches either surface).

- Capture current behaviour at the 3B base commit: the `localDiscussion` transcript for a fixed
  fixture, the legacy single-model meeting prompt/turns/transcript with a stubbed transport, and
  the `localPhaseArtifacts` review/report for a fixed phase + `PhaseFacts`.
- Harness requirements (from P-15): stub `next/cache` via the existing loader hook, freeze the
  clock used by `radof-meeting-<id>-<Date.now()>`, pin ids, and **no provider key** so no live
  call is possible.
- Fixtures live under `tests/fixtures/cr-3b/`; the snapshot test runs the **unmodified** code.

#### WP-B1 — Bounded parent dispatcher `src/lib/sdlc-harness/delegation/dispatch.ts` (new)

- **Shape:** `import "server-only"`; `export async function dispatchDelegation(input)` awaited to
  terminal inside the caller's request. **No** `launch*`, `enqueue*`, `start*Detached`,
  `setTimeout`-detached work, or promise returned before children settle (T-12). No child
  receives a dispatcher reference (structural non-export, D-B1).
- **Inputs:** `projectId`, ordered `childAgentIds[]`, one bounded brief per child, and the
  caller's workflow label (`"meeting"` | `"sdlc_report"`). Identifiers only — nothing
  model- or client-derived becomes authoritative.
- **Admission, strictly before any execution, all-or-nothing:**
  1. `delegationEnabled()` (`delegation/flags.ts:16`) — off ⇒ typed `disabled`, **zero DB reads**
     (the 3A substrate's first check in `identity.ts:97` is preserved, not bypassed).
  2. Batch validation: positive safe-integer `projectId`, non-empty unique child list, count ≤
     cap, each brief ≤ `DELEGATION_BRIEF_MAX_BYTES` (8,192, `context.ts:35`).
  3. **Recursion guard** — dispatch depth ≠ 0 ⇒ typed `recursion_refused` (D-B1).
  4. **Rank direction** — per-surface predicate (D-B2), typed `rank_refused`.
  5. **Membership for every child** via `resolveDelegationPrincipal` (`identity.ts:96-160`,
     `agents ⋈ project_members ⋈ active projects`). **Any** refusal (`unknown_agent`,
     `retired_agent`, `non_member`, `unknown_rank`, `validation`) fails the **whole** batch with
     zero child invocations — the issue #20 "no partial dispatch" criterion.
- **Bounds (constants in the module, not env — D-B3):** max children per batch, max concurrent
  children, per-child wall-clock bound, per-child model-call budget. The budget is an **injected
  hook interface only** (`isBudgetExhausted(childId)` / `recordModelCall(childId)`); 3B ships a
  no-op default and **no** pricing, ledger, budget table or breaker — that is 3E.
- **Per-child execution:** `buildDelegationContext({projectId, childAgentId, brief})`
  (`context.ts:103`) gives a rank-filtered `visibleContexts` block (`contexts.ts:40`) and skills;
  the child's own model slot comes from `DelegationModelSlotDTO` **by `keySlot` name**, and
  `resolveKey` resolves the secret server-side. One `callProvider` call with `actorId =
  child.agentId`, `actorName = child.name`, caller's `workflow`. The reply goes through
  `parseDelegationFindings` (`contracts.ts:143`) — strict zod, ≤64 KiB raw, per-key caps,
  `redactMemory`, fixed refusal text. **Only validated findings cross back**; raw text never
  does (T-7).
- **Timeout semantics (P-13, corrected):** the dispatcher races each child against
  `CHILD_TIMEOUT_MS` and, on expiry, records `child_timeout` and **abandons** the promise. It
  **cannot** cancel the underlying fetch, because `callProvider` owns the only `AbortSignal`
  (30 s, `ai.ts:119`) and offers no abort parameter. Honest consequences to document in code and
  evidence: (i) total request time is bounded by `ceil(n/cap) × CHILD_TIMEOUT_MS` plus the
  parent's own work, not by the child's transport; (ii) an abandoned child may still complete
  server-side and its `ai_calls` row may land **after** the parent returns (P-14) — the
  dispatcher must not read that row, retry, or write anything on a late settle; (iii) if the
  owner ever wants true cancellation, `CallProviderOptions` gains an optional `signal` — a
  change to a shared provider path that deserves its own review, so it is **out of 3B** unless
  the owner rules otherwise (D-B3 option (c)).
- **Failure policy:** admission failures are all-or-nothing (above). After admission, a child that
  times out, errors, has no key, or returns unparseable/oversized findings yields a typed
  per-child outcome; the parent composes from the surviving validated findings with explicit
  provenance for the missing child, and never fabricates or retries (D-B4).
- **Audit:** `sdlc.delegation.{dispatch_started,dispatch_completed,dispatch_refused,child_started,child_completed,child_refused,child_timeout}` through the existing bounded sink
  (`audit.ts`: name pattern, ≤12 fields, ≤500 chars, redacted, never throws). Counts and ids
  only — no brief text, no findings text, no secrets.

#### WP-B2 — `conveneMeeting` fan-out (`src/lib/meetings.ts`) — **shipped under D-B6 (§10.4)**

- **Insertion point:** after authorization/invite checks and `meetingFacts`
  (`meetings.ts:152-191`), around the existing single-model block (`meetings.ts:217-290`). The
  `localDiscussion` initialization (`meetings.ts:209-215`) stays as the base transcript and as
  the flag-off value.
- **Blocking ambiguity (P-11):** `conveneMeeting` resolves the caller as the owner-CEO operator
  (`getStoredOperator(ws, OPERATOR_ALLOWED_RANKS)`, `meetings.ts:168`) and its participants come
  from the **workspace roster** via `checkInvite` (`meetings.ts:184-191`) — there is no
  `projectId` anywhere in `ConveneInput`. The 3A resolver **requires** an active
  `project_members` row, so a meeting invitee has no DB-verifiable delegation membership today.
  Fan-out therefore could not be implemented honestly until a scope was chosen. It has been: the
  unique common active project of all attendees (§10.4), which needs no schema or UI change and
  fails closed to the local transcript when the scope is absent or ambiguous.
  Substituting a fake `projectId` is explicitly rejected.
- **If D-B6 resolves to a project scope:** one dispatcher run per non-caller participant
  (≤ `MAX_INVITEES = 8`, `meetings.ts:29`), brief derived from kind/place/agenda and the child's
  own server-computed facts — never the parent prompt, other guests' facts, or
  `getContextPrompt(ws, caller.rank, 4000)` (`meetings.ts:243`, caller-rank context belongs to
  the legacy branch only). Transcript = caller framing line (no model text) + one line per child
  from its validated findings, speakers taken from the **DB-resolved** child DTO, then the
  existing insert (`meetings.ts:292-306`). `source: "model"` only when at least one child
  produced validated findings (D-B5); otherwise the legacy `"local"` / `"Local assistant"` row is
  written unchanged.
- **ai_calls:** `actorId = child` per attempt — the issue #20 acceptance criterion. The legacy
  caller-actor call must not run in the same request as a fan-out (D-B3).
- **Untouched:** `notifyMeetingSummon`, place resolution, rate limiting, `checkInvite`, the
  `meetings` insert shape, and `revalidatePath` calls.

#### WP-B3 — `generatePhaseArtifacts` fan-in (`src/lib/sdlc-reports.ts` + `delegation/reports.ts`)

- **Keeps its contract:** same signature, still returns `{review, report}`, **still writes
  nothing**. Persistence remains exclusively the staff action `generateProjectPhaseReports`
  (`src/app/actions.ts:1918-1962`, `requireStaffAccess()` at 1922). The new `reports.ts` is pure
  composition: no `@/db` import, no `next/cache`, no server-action export — asserted by test.
- **DB resolution stays out of `sdlc-reports.ts` (P-16):** `reports.ts` resolves the reviewer set
  from `project_members` and hands `sdlc-reports.ts` an already-resolved list, so the report
  module keeps its current db-free shape and its existing testability.
- **Reviewer selection:** Architecture / DevSecOps / SQA roles resolved from **project
  membership**, by assigned skill slug with a name fallback (D-B7), fail-closed when a role
  cannot be resolved. The seeded swarm (`scripts/sql/product-delivery-swarm.sql:63-75`) creates
  agents but **no `project_members` rows** (P-12) — 3B must not require that SQL to have run.
- **Output:** the **review** artifact gains clearly-labelled advisory sections rendered from
  validated findings plus a provenance list (child name/rank/model label, `truncated`, missing
  children). The **report** keeps the legacy single-author path (D-B7 recommendation). Child
  briefs are role-scoped; the legacy `providerPrompt` (`sdlc-reports.ts:76-102`) is not reused as
  a child brief. `splitAnswer`'s 240/2,000 caps (`sdlc-reports.ts:32-33`) remain the final body
  bounds.
- **Honesty:** `source: "model"` only when model-authored content is actually present; the local
  fallback keeps `"local"` / `"Local assistant"` exactly as `localPhaseArtifacts` produces it
  (`sdlc-reports.ts:59-67`).
- **ai_calls:** child rows carry `actorId = child`, `workflow: "sdlc_report"`; the author-actor
  call (`sdlc-reports.ts:141-155`) is not reused for children.

#### WP-B4 — `agent-swarm.ts`: explicit no-change

`src/lib/agent-swarm.ts` is **not rewired**. Its 3 s proxy (`agent-swarm.ts:46`,
`setTimeout(..., 3_000)`) and its `AGENT_SWARM_ADVISORY_DISPATCH_ENABLED === "1"` gate
(`agent-swarm.ts:127`) stay exactly as they are until the 3C / P-4 decision lands (D-B9).
Evidence is an **empty diff** plus an unmodified, green `tests/agent-swarm.test.mjs`. No 3B
module imports `agent-swarm.ts`; a grep/import test enforces it. Rationale: the swarm is an
external bounded context that cannot enforce DB-verified child identity, so routing 3B fan-out
through it would break the T-1 control this CR exists to establish.

#### WP-B5 — Docs, `/guide` and evidence (implementation stage only)

`README.md` (short 3B entry: flags default off, advisory-only, no production claim);
`src/components/guide/diagrams.ts` (extend the `meetings` diagram with the fan-out branch behind
the gate; existing mermaid tests stay green); `docs/change-requests/evidence/phase3-cr-3b.md`
(§8.5); `.env.example` gets both gate keys **in the implementation PR**, in the same commit as
the first literal read (D5 exact-literal convention, `=== "true"`, default false, "Only the
exact string true enables it", plus the P-18 note that a surface gate alone does nothing).

### 1.8 What this planning task changed

Exactly one file added (`docs/change-requests/20261202T152130Z-cr-phase3-cr-3b-fanout-execution-plan.md`)
and one `Status:` line in `20261202T120556Z-…-plan.md` flipped to `superseded by …` per
`docs/document-versioning.md` §3.2. No code, no `.env.example`, no CI, no flag, no schema, no
dependency, no issue, no merge.

---

## 2. Evidence & Findings

### 2.1 Verified in this session (2026-12-02 UTC)

| Item | Primary evidence |
| :--- | :--- |
| Branch/base | `arena/20d1ee3f-deep-agent-simulator`, HEAD = `6811017`, working tree clean; `git log` shows the PR #25 merge commit. Shallow clone — history/PR/CI facts taken from the GitHub API, not `git log` |
| 3A merge | PR #25: `merged: true`, `merge_commit_sha 681101768e557dc9dee9f634148a5464636f2a92`, head `c9a4344`, 5 commits, merged 2026-12-02T13:20:44Z by `syukri1981` |
| Baseline CI | Run `46890489458` (push, head `6811017`): `verify (20)`, `verify (22)`, `sidecar-verify`, `sidecar-topology`, `sandbox-verify`, `sandbox-topology` — **all success** |
| Issues | #20 open ("CR: Phase 3 — 3B Synchronous fan-out/fan-in orchestration"), 1 comment (the earlier plan's annotation); #18 tracking open; #19 open, annotated merged, closing not authorized; #21–#24 out of scope |
| Prior artifact | PR #26 open, 1 file +850, base `6811017`, head `bb8ed00`, no reviews/comments (§1.6) |
| Dispatcher preconditions | `delegation/flags.ts:16` (`=== "true"`); `identity.ts:25-34` refusal codes, `:46` ≤300 chars, `:96-160` DB resolution, `:97` flag-first; `context.ts:35` brief cap 8,192, `:103` `buildDelegationContext`; `contracts.ts:26` raw cap 65,536, `:143` `parseDelegationFindings`; `audit.ts:15` event pattern, `:17-18` caps |
| Provider bounds | `ai.ts:119` `AbortSignal.timeout(30_000)` (hardcoded in `postJson`, `:114`); `CallProviderOptions` `:166-176` has **no** signal; telemetry `:331-334` `void recordAiCall(...)` in `finally`, again at `:525-526` |
| Meeting path | `meetings.ts:29` `MAX_INVITEES = 8`; `:152` `conveneMeeting`; `:168` operator-CEO caller; `:184-191` `checkInvite` + cap; `:209-215` `localDiscussion`; `:217-218` `source`/`sourceLabel` defaults; `:243` caller-rank context; `:261-279` single `callProvider` with `actorId: caller.id`; `:265` `Date.now()` session id; `:280-284` `parseTranscript` gate; `:292-306` insert; `:318-322` `revalidatePath` |
| Report path | `sdlc-reports.ts:24-29` `source` union; `:32-33` caps; `:59-67` `localPhaseArtifacts`; `:124-167` `writeArtifact`; `:173-188` `generatePhaseArtifacts` (no DB reads); `actions.ts:1918-1962` staff publish path |
| Registry | `tests/tooling-loader.test.mjs:59-62` pins 21 tools — unmodified |
| Gates/env | `.env.example:249-271` documents `SDLC_VFS_*` + `SDLC_DELEGATION_ENABLED=false`; `tests/env-example.test.mjs:21-50` scans **literal** `process.env.X` reads under `src/` and `scripts/`; `SDLC_FANOUT_*` appears in **no** source file (grep) |
| CI matrix | `.github/workflows/ci.yml:17-25` Node matrix with `verify (20)`/`verify (22)`; engines `>=20.18.1`; local Node **v22.22.3** |
| Test commands | `package.json`: `test` = `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/*.test.mjs`; `qa:delegation`, `typecheck`, `lint` as in 3A |
| No coverage today | `tests/` has no `meetings`, `sdlc-reports`, `conveneMeeting`, or `generatePhaseArtifacts` test — only `sdlc-delegation-*` / `sdlc-vfs-*` / `agent-swarm` etc. |

### 2.2 Carried findings (binding on 3B)

- **P-7 — Node 20 clean-checkout runs happen in CI, not locally.** This session is Node 22.22.3
  and ran no install/test/build (docs-only task). 3B evidence may claim Node 22 locally and must
  cite the CI URL for Node 20, Docker sidecar/sandbox and topology jobs. No local Node 20 claim.
- **F-3A-1 — dynamic registry import in tests/harness.** `src/lib/tooling/adapters/database.ts`
  imports `@/db` at module scope and `src/db/index.ts` caches the libSQL client on `globalThis`;
  a static import of the tooling registry before `withScratchDatabase` pins the client to the
  ambient environment (3A observed `SQLITE_ERROR: no such table: agents`). 3B tests must import
  the registry **dynamically inside the check that needs it**.
- **F-3A-2 — one scratch DB per test file.** `withScratchDatabase` runs a real migration and
  closes its client in `finally`; the cached client makes a second block in the same file
  unsafe. Every new 3B test file follows the established pattern.

### 2.3 New findings (P-9 … P-19)

- **P-9 — Two competing CR-3B plans exist with no supersession recorded.** `133955Z` (unmerged,
  PR #26) and this document both claim issue #20. #20's single comment points at the unmerged
  one, so a reader following the issue would never find this plan. Two decision artifacts for one
  CR is a governance defect: no authority is established, and whichever PR merges silently
  wins. Needs an owner disposition (D-B11). Recorded, not resolved here.
- **P-10 — Neither surface 3B edits has any test today,** and no snapshot exists. "Byte-identical
  when the flag is off" is therefore unprovable unless the baseline is captured **before** the
  runtime edit lands (WP-B0). This is a ordering constraint, not a preference.
- **P-11 — Meetings have no project scope, so meeting children cannot be DB-verified.**
  `conveneMeeting` derives the caller from the owner-CEO operator (`meetings.ts:168`) and
  participants from the workspace roster (`meetings.ts:184-191`); `ConveneInput` carries no
  `projectId`. The 3A resolver requires an active `project_members` row. **WP-B2 is blocked**
  until the owner picks a scope (D-B6). Inventing a project id, or dropping the membership check
  for meetings, would defeat T-1.
- **P-12 — The seeded delivery-swarm SQL creates agents but zero `project_members` rows**
  (`scripts/sql/product-delivery-swarm.sql:63-75`; grep for `project_members` in `scripts/sql/`
  returns nothing). Reviewer fan-in cannot depend on that seed having run, and a fresh database
  will have no reviewer membership at all — meaning 3B's fan-in must fail closed, not silently
  fall back to the project lead.
- **P-13 — A dispatcher timeout cannot cancel a child call.** `callProvider` owns the only
  `AbortSignal` (30 s, `ai.ts:119`); `CallProviderOptions` (`ai.ts:166-176`) has no `signal`, and
  `postJson` is module-private. A `CHILD_TIMEOUT_MS` below 30 s bounds **waiting**, not work.
  Design consequence in WP-B1: abandonment must be explicit, and latency claims must be stated
  per-batch (`ceil(n/cap) × CHILD_TIMEOUT_MS` + parent work). True cancellation would need an
  optional `signal` in the shared provider path — a separate, reviewed change (D-B3(c)).
- **P-14 — `ai_calls` telemetry is fire-and-forget by contract.** `ai.ts:331-334` (and
  `:525-526`) do `void recordAiCall(...)` in `finally`, deliberately not awaited. Two
  consequences: (i) a test that counts rows immediately after a child settles is racy and needs a
  settle barrier (one macrotask/tick drain, then assert with "at most one row per attempt");
  (ii) an abandoned child may still write its row **after** the parent returned — which is
  correct telemetry and must not be mistaken for a leak or a late write by the dispatcher.
- **P-15 — The legacy meeting path is not import-safe outside a Next request.**
  `meetings.ts` imports `next/cache` (line 1) and calls `revalidatePath` unconditionally after
  the insert (`:318-322`); the legacy provider session id embeds `Date.now()` (`:265`). A
  snapshot harness must stub the `next/cache` module path and freeze the clock before it can
  import `meetings.ts` at all — "mock the transport" alone is insufficient.
- **P-16 — `generatePhaseArtifacts` is db-free today; fan-in must not change that.** It consumes
  a pre-built `ProjectDTO` + `Workspace` (`actions.ts:1930`) and only reaches the DB indirectly
  through `callProvider`'s telemetry. Resolving reviewers inside it would give the module its
  first direct DB dependency and change its test contract. Resolution belongs in `reports.ts`,
  with the resolved list passed in.
- **P-17 — `ai_calls` has no delegation/run correlation column** (`schema.ts:632-683`: actorId,
  workflow, provider-token columns, `usageSource`; nothing else). Per-run correlation is derivable
  only from `actorId + workflow + timestamp`. 3B must prove `actorId = child` **per row** and must
  not add a column — correlation columns are 3E (WP-E1).
- **P-18 — A surface gate alone does nothing.** `resolveDelegationPrincipal` returns `disabled`
  before any DB read (`identity.ts:97`), so `SDLC_FANOUT_*="true"` with
  `SDLC_DELEGATION_ENABLED` unset yields a typed refusal, not fan-out. This must be stated in
  `.env.example` and the guide, or an operator will read a refusal as a broken feature.
- **P-19 — The `.env.example` gate only catches literal reads.**
  `tests/env-example.test.mjs` scans environment reads textually (dot and bracket forms); a computed
  or dynamic read would silently escape documentation. Both new gates must be literal reads
  inside a flags module (mirroring `delegation/flags.ts`), never inline computed lookups.

---

## 3. Authority & Gates

Owner/approver for every row in §4 and §10: **syukri.suwandha.1981@gmail.com** (security
reviewer, second approver, canary owner, release operator — "in form only" by owner acceptance).
No model output, agent, child, or this document can approve a plan, execute a tool, complete a
phase, accept risk, merge, release, or enable a flag. Children in 3B make **no tool calls** and
hold **no** approval authority; their output is advisory evidence only.

---

## 4. Pending Decisions (all `PROPOSED` — none selected here)

| ID | Decision | Options | Recommendation + rationale |
| :--- | :--- | :--- | :--- |
| **D-B1** | Recursion guard for T-1 "grandchildren refused" (3A holds no chain state) | (a) structural only: children never receive a dispatcher reference and it is not exported to child scope; (b) runtime depth token: `dispatchDelegation({depth})` refuses `depth !== 0` with `recursion_refused`; (c) both; (d) DB-backed chain table | **PROPOSED (c)**: (a) is the real control (no capability ⇒ no recursion), (b) is the detector that catches a future refactor handing the dispatcher to a child. (c) also gives a negative test that does not need to simulate a grandchild. (d) needs schema and belongs to 3C. Emits `sdlc.delegation.dispatch_refused` with a bounded reason. |
| **D-B2** | Rank-direction delegation policy (deliberately not invented in 3A) | (a) strictly downward `rankLevel(child) > rankLevel(parent)`; (b) downward-or-peer `>=`; (c) any except upward; (d) per-surface: meetings rely on the existing `checkInvite` (`hierarchy.ts:127`) with no extra check, phase-review children must not be junior to the author | **PROPOSED (d) with a default-deny floor.** Meetings already enforce direction at the invite layer (`meetings.ts:184`), so a second, different rule would silently change who may hold meetings. Phase review needs the opposite direction to mean anything — a reviewer must not be junior to the author (`rankLevel(reviewer) <= rankLevel(author)`), which is also the T-3 independence seed for 3D. Dispatcher implements only the predicate the owner picks, as one exported constant plus a typed `rank_refused`, with a negative fixture per direction. |
| **D-B3** | Concurrency cap, per-child wall-clock bound, per-child model-call budget, and the timeout **mechanism** (P-13) | Caps: children/batch 8 (= `MAX_INVITEES`) vs 3 (reviewer roles); concurrency 1 (serial) / 2 / 3; timeout 20 s / 25 s / 45 s; calls per child 1. Mechanism: (a) race + abandon (no cancellation); (b) 45 s so the provider's own 30 s timeout always fires first; (c) add an optional `signal` to `CallProviderOptions` for real cancellation | **PROPOSED: concurrency 2, `MAX_FANOUT_CHILDREN = 8` (meetings) / 3 (reviewers), `MAX_MODEL_CALLS_PER_CHILD = 1`, and mechanism (a) with `CHILD_TIMEOUT_MS = 45_000` rather than a value below 30 s.** Rationale: with no caller-side abort, a bound *below* 30 s only stops the parent from waiting while the child keeps spending — it bounds latency but not cost, and it makes `child_timeout` the normal outcome for slow providers. Setting the bound above the provider's own 30 s means a timeout is first observed by the transport (honest `timeout` status in `ai_calls`), and the dispatcher's bound is a backstop for a hung child rather than the primary mechanism. Concurrency 2 keeps at most two provider calls in flight per request; serial (1) is the documented fallback if rate limits dominate. Env knobs are **rejected** (P-19 + D5: keep the flag surface to the two approved names). Budget hook ships as a no-op interface; 3E replaces it. |
| **D-B4** | Partial vs total child failure | (a) any child failure fails the whole surface request; (b) compose from surviving validated findings with explicit provenance, legacy local artifact only when **zero** children succeeded; (c) fail closed to the local artifact whenever any child fails | **PROPOSED (b).** (a) makes a meeting hostage to one bot's missing key; (c) throws away good reviews and makes multi-agent review useless in practice. (b) keeps the honesty rule — no fabricated line, no raw text, explicit "missing reviewer" provenance — while admission failures stay strictly all-or-nothing (that is the no-partial-**dispatch** criterion, which is about unverified children, not about verified children who errored afterwards). |
| **D-B5** | `source` / `sourceLabel` for fan-out output | (a) `source:"model"` + fixed composite label ("Sub-agent fan-out"); (b) `source:"model"` + the single child model label when all children share one; (c) new `source` enum value | **PROPOSED (a).** `meetings.source` is `text` documented as `model | local` and `GeneratedPhaseArtifact.source` is a two-value union; (c) is schema/type churn for no governance gain, (b) claims a single author for a multi-child artifact. Per-child model provenance belongs in `ai_calls` and the advisory provenance list, not in `sourceLabel`. `"local"` is retained whenever no validated child finding exists. |
| **D-B6** | **Meeting dispatch scope (P-11)** — **DECIDED 2026-12-02: (e) unique-common-active-project derivation**, see §10.4 | (a) require the caller to pick a project for the meeting (UI/API change); (b) derive the caller's unique active project, refuse when 0 or >1; (c) a non-project "workspace delegation scope" (new membership concept); (d) defer WP-B2 entirely: ship WP-B1 + WP-B3 + WP-B5 now, meetings later under their own amendment | **PROPOSED (d) as the default, with (b) as the cheap follow-up if the owner wants meetings in 3B at all.** (b) is tempting but fails exactly when it matters: the owner-CEO who leads several projects has no unique scope, and a meeting is inherently workspace-wide, so the derived project would be an accident rather than an authorization. (c) invents a membership relation the substrate does not have and needs its own threat model. (a) changes the meeting UX contract beyond "fan-out". Choosing (d) keeps 3B shippable and reversible, and makes the meeting-scope problem a design question rather than an implementation shortcut. |
| **D-B7** | Reviewer resolution + fan-in scope for phase artifacts | Resolution: (a) role names; (b) assigned skill slugs (`product-delivery-swarm.sql:78-123`) with name fallback; (c) rank/department; (d) explicit per-project reviewer config. Scope: review-only vs review+report | **PROPOSED: (b) with (a) as fallback, membership-gated and fail-closed; review-only fan-in.** Skill slugs are the stable identifiers; names are display strings; (c) is too broad; (d) is a new governed config surface. Review-only halves child calls (3 instead of 6) and limits the behaviour change to the artifact that is inherently multi-reviewer; the report keeps the legacy single-author path, so `source` semantics there are untouched. |
| **D-B8** | Baseline/snapshot strategy (P-10, P-15, P-14) | (a) pure-function snapshots only (`localDiscussion`, `localPhaseArtifacts`); (b) end-to-end `conveneMeeting` + `generatePhaseArtifacts` with fixture DB, stubbed `next/cache`, frozen clock/ids, stubbed transport; (c) both, baseline captured before edits | **PROPOSED (c), (b) built on the existing loader hook.** Pure snapshots prove the local builders did not move; only (b) proves the **flag-off legacy branch** is byte-identical, which is the acceptance criterion. Both must run with no provider key so a live call is impossible, and the actorId assertion must drain a tick first (P-14). Cost: WP-B0 is a real work package, not a footnote. |
| **D-B9** | P-4 / 3C boundary (`agent-swarm.ts`) | (a) no change in 3B, 3C decides the 3 s proxy; (b) thin adapter added now; (c) route meeting fan-out through the swarm | **PROPOSED (a), as the phase plan already states.** (b) ships dead code that pre-empts 3C's design; (c) hands child identity to an external runtime that cannot enforce `project_members`, which is the exact control 3B exists to establish. Evidence is an empty diff plus the unmodified `tests/agent-swarm.test.mjs`. |
| **D-B10** | `ai_calls` correlation (P-17) | (a) nothing in 3B; (b) add nullable delegation/run columns now | **PROPOSED (a).** WP-E1 already owns those columns; adding them in 3B would pre-empt the 3E migration sequence (3A→3C→3D→3E) and give 3B a schema change it does not need. 3B proves `actorId = child` per row and states the correlation limit in its evidence. |
| **D-B11** | Disposition of the competing plan, PR #26 (P-9) | (a) close PR #26 and continue with this document; (b) close this PR and let #26 proceed; (c) merge both (rejected — two authorities) | **DECIDED 2026-12-02: (a).** The owner directed the disposition and PR #26 was **closed with an explanatory comment, not merged** (`7351175462`); its branch and commit remain in history as audit trail. This document is the single authority for CR-3B, and issue #20 points at it. |

---

## 5. Work-Package Table

Each commit is independently green: `npm run typecheck`, `npm run lint`, `npm test` (local
Node 22 + CI Node 20/22). Flags land `false` and documented in the **same commit** as the first
literal read, or `tests/env-example.test.mjs` fails (3A precedent: flags pulled forward).

| WP | Key paths | Acceptance criteria | Test evidence | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| **WP-B0** (baseline, test-only) | `tests/fixtures/cr-3b/` (new), `tests/sdlc-fanout-baseline.test.mjs` (new) | Runs against **unmodified** code; captures `localDiscussion` transcript, legacy meeting request bytes + transcript, and local review/report for a fixed phase; no provider key; `next/cache` stubbed, clock frozen; baseline SHA + Node version recorded | `tests/sdlc-fanout-baseline.test.mjs` | `test(cr-3b): capture legacy meeting and phase-artifact baselines` |
| **WP-B1** | `src/lib/sdlc-harness/delegation/dispatch.ts` (new) | Flag off ⇒ typed `disabled`, **zero DB reads**; any membership/rank/retirement/recursion refusal ⇒ whole batch refused, executor call count 0; concurrency cap honoured; per-child bound abandons without cancelling (P-13) and never retries; budget hook stops a child at the configured count; no fire-and-forget export; redaction canary absent from audit; findings-only payload leaves the child | `tests/sdlc-delegation-dispatch.test.mjs` (fake executor, fake timers, query counter, audit sink capture) | `feat(cr-3b): add bounded delegation dispatcher` |
| **WP-B2** — **blocked on D-B6** | `src/lib/meetings.ts` (flag-gated branch), `delegation/flags.ts` + `.env.example` (`SDLC_FANOUT_MEETINGS_ENABLED`) | Only if D-B6 resolves to an in-scope design: flag-off snapshot **byte-identical** to WP-B0; flag-on + no key ⇒ identical local transcript, **no** child `ai_calls` row; flag-on + key ⇒ one child run per non-caller participant, `ai_calls.actorId = child`; speakers only from DB-resolved children; `MAX_INVITEES` respected; `hierarchy.ts` diff empty; refusal ⇒ no `meetings` insert | `tests/sdlc-fanout-meetings.test.mjs` | `feat(cr-3b): fan out meetings to identity-bound sub-agents` |
| **WP-B3** | `src/lib/sdlc-harness/delegation/reports.ts` (new, pure), `src/lib/sdlc-reports.ts` (flag-gated review fan-in), `delegation/flags.ts` + `.env.example` (`SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED`) | Flag-off review/report byte-identical to WP-B0; flag-on + no key ⇒ `source:"local"`; review carries only bounded advisory sections + provenance; report path unchanged; **no `project_reports` write** outside `generateProjectPhaseReports`; `source:"model"` only with a validated finding; unresolved reviewer ⇒ fail closed; `reports.ts` imports no `@/db` | `tests/sdlc-fanout-phase-artifacts.test.mjs`, `tests/sdlc-fanout-reports.test.mjs` | `feat(cr-3b): fan in phase artifacts from sub-agent reviews` |
| **WP-B4** | none (`src/lib/agent-swarm.ts`) | Empty diff for `agent-swarm.ts`; `tests/agent-swarm.test.mjs` unmodified and green; no 3B import of the module | existing test, unchanged | recorded in the WP-B1 commit body — no own commit |
| **WP-B5** | `README.md`, `src/components/guide/diagrams.ts`, `docs/change-requests/evidence/phase3-cr-3b.md` (new) | Docs match tested commands; no production-readiness claim; mermaid tests green; evidence follows §8.5 with CI URLs; `tests/env-example.test.mjs` green | `tests/mermaid-config.test.mjs`, `tests/mermaid-viewer.test.mjs`, `tests/env-example.test.mjs` (unmodified) | `docs(cr-3b): document delegation fan-out topology and evidence` |

**Ordering:** WP-B0 → WP-B1 → WP-B3 → WP-B2 (only after D-B6) → WP-B5. `.env.example` edits are
serialized (B2 then B3) to avoid conflict. 3B touches no `src/db/schema.ts`, so the phase-plan
shared-file sequence (3A→3C→3D→3E) is unaffected. WP-B4 is a review assertion, not a commit.

---

## 6. Trust & Data-Flow Notes

```mermaid
sequenceDiagram
  autonumber
  participant H as Human staff (existing action/route)
  participant P as Parent (meetings.ts / sdlc-reports.ts)
  participant D as dispatch.ts (server-only, sync)
  participant DB as libSQL (agents ⋈ project_members ⋈ active projects)
  participant C as Child executor (own ai_models slot)
  participant F as parseDelegationFindings (zod + redaction)

  H->>P: conveneMeeting / generateProjectPhaseReports (auth unchanged)
  P->>D: dispatch({projectId, childIds, briefs, depth:0})
  D->>D: gate check — off ⇒ typed "disabled", zero DB reads
  D->>DB: resolveDelegationPrincipal for EVERY child (admission)
  alt any unknown / retired / non-member / unknown-rank / rank-refused / depth>0
    D-->>P: typed refusal — zero child calls, no meetings/project_reports write
  end
  D->>D: buildDelegationContext(child): brief + rank-filtered visibleContexts + skills
  par bounded concurrency (D-B3), per-child bound (abandon, no cancel)
    D->>C: one bounded inference, own keySlot (name only), own identity
    C-->>F: raw text (never enters parent state)
    F-->>D: validated findings | typed refusal | truncated
  end
  D-->>P: per-child outcomes — validated findings + provenance only
  P-->>H: transcript/advisory sections, source honest, or legacy local fallback
```

- **Identity:** re-resolved from the DB at dispatch time; nothing from request, model, or client
  becomes authoritative. A membership revoked mid-project takes effect on the next dispatch
  (§8.4). No child inherits parent rank, credentials, session, key, approval bearer, or tool
  grants.
- **Context:** child sees only its brief + `visibleContexts(child.rank)` + assigned skills, with
  the 8 KiB brief / 64 KiB total caps; never the parent transcript, other guests' facts,
  `chat_messages`, `chat_memories`, `agent_long_term_memories`, `agent_scratch_files`, or
  `sdlc_artifacts`.
- **Findings:** only `parseDelegationFindings` output crosses back — strict schema, ≤64 KiB raw,
  bounded collections, per-string caps, redaction, `truncated`. Raw child text is never a
  transcript line or a report body (T-7).
- **Telemetry:** one `ai_calls` row per child attempt with `actorId = child`, `actorName =
  child.name`, `workflow ∈ {meeting, sdlc_report}`; provider-token columns keep their
  "estimates never land here" contract; no new column (P-17).
- **Writes:** only the existing `meetings` insert, the existing staff-only `project_reports` +
  `project_activity` transaction, and `ai_calls`. **No path writes `tasks`,
  `project_sprints`, `project_phases`, `finance_*`, `finance_entries`, or any governance ledger.**
- **Authority:** children cannot approve, merge, release, accept risk, complete a phase, flip a
  flag, or call `submitToolRequest` in 3B.

---

## 7. Threat-Model Mapping

| Threat | 3B mitigation | Negative tests |
| :--- | :--- | :--- |
| **T-1 — privilege escalation / recursion** | DB-verified child identity per dispatch; own rank/slot/key by reference; per-rank default-deny tool gates unchanged; recursion guard (D-B1); rank-direction predicate (D-B2); all-child admission before any execution | non-member / retired / unknown / bogus-rank child ⇒ whole fan-out refused, executor calls 0; `depth:1` ⇒ `recursion_refused`; each direction fixture ⇒ `rank_refused`; child DTO contains no key material (`JSON.stringify` scan); no 3B module imports `submitToolRequest` |
| **T-7 — prompt injection through findings** | validated findings only; transcript/report assembled by us, never from raw text; agenda/project text labelled as data in the brief; child context excludes parent transcript and artifacts; advisory sections quoted as data | injected `Ignore previous instructions…` and fake `Name:` lines ⇒ no new speaker, no extra `meetings`/`project_reports` row; 64 KiB+1 ⇒ `oversized`; deep/cyclic/unknown-key ⇒ `invalid`; secret canary ⇒ `[masked]`; speaker set == DB-resolved child ids |
| **T-12 — fire-and-forget regression** | dispatcher is awaited to terminal; no `launch*`/`enqueue*`/`*Detached`; no detached timer; no `deepagentContinuations` caller; `agent-swarm.ts` untouched | export-surface assertion (`launch|enqueue|detach|fire`); dispatch resolves only after all outcomes settle (spy); no dangling handle after a timeout case; grep test: no 3B import of `continuations`/`agent-swarm` |
| **T-10 — unbounded fan-out / spend** | batch cap, concurrency cap, per-child bound, model-call budget hook; all-child admission | cap enforced at N+1; bound abandons and never retries; budget-exhausted child makes no further call; `ai_calls` rows ≤ admitted children |
| **P-13 (new) — timeout that does not stop work** | documented abandonment semantics; bound set above the provider's 30 s backstop; no cancellation claim; no retry, no late write | after a simulated hang, parent returns with `child_timeout`, zero retries, and a late settle writes nothing but its own telemetry |
| **P-14 (new) — telemetry race** | settle barrier before row assertions; "at most one row per attempt" | actorId assertion is stable under repeated runs; a late-arriving row from an abandoned child does not fail the suite |
| **T-2 (inherited) — cross-project leakage** | membership + rank-filtered context per child | cross-project child ⇒ `non_member`; staff child receives no manager-audience bytes |
| **T-13 (inherited) — flag/migration regression** | no migration; gates exact-`true`, default off; WP-B0 baseline | four-combination flag matrix; flag-off byte-identical; `env-example` green |
| **P-18 (new) — operator misreads a double gate** | documented dependency of the surface gates on the master gate | flag matrix row: surface gate on + master off ⇒ typed `disabled` refusal, not fan-out |

Not attempted in 3B: T-3/T-8 (reviewer independence enforcement, gate authority — 3D),
T-4/T-5 (durable idempotency/replay — 3C), T-6 (cost accounting — 3E). The budget hook is a seam.

---

## 8. Verification Matrix

### 8.1 Standard gates

| Check | Command | Where |
| :--- | :--- | :--- |
| typecheck / lint / test / build, Node 20 **and** 22 | `npm ci --ignore-scripts && npm run typecheck && npm run lint && npm test && npm run build` | **CI only for Node 20**; local Node 22 (P-7) |
| Scratch migration + operator health (no schema drift) | `DB_PATH=<tmp> npm run db:migrate && npm run radof-tool -- health --json` | CI (`verify` job); local optional |
| Env documentation | `tests/env-example.test.mjs` | local + CI — new gate keys documented in the same commit as the literal read |
| Registry freeze | `tests/tooling-loader.test.mjs` unmodified, 21 tools | local + CI |
| Sidecar / sandbox unchanged | `sidecar-verify`, `sidecar-topology`, `sandbox-verify`, `sandbox-topology` | **CI only** (no Docker locally) |
| Delegation harness still green | `npm run qa:delegation` | local + CI |
| Diff hygiene | `git diff --check` before every commit | local |

### 8.2 Per-criterion (3B-specific)

| Criterion (issue #20 / plan §6) | Proof | Local (Node 22) / CI |
| :--- | :--- | :--- |
| Flag-off byte-identical | WP-B0 baseline replayed against the flag-off branches: transcript JSON, `source`, `sourceLabel`, request body hash | local (fixture + stubbed transport); CI re-runs |
| Flag-on, no key ⇒ identical local fallback | surface gate `true`, master `true`, key slots unset: output equals the no-key baseline; no fabricated `ai_calls` | local + CI |
| Cap, bound, budget, partial-failure | fake executor with N > cap; fake timers for the bound; one child throws / one malformed ⇒ typed outcomes per D-B4; no retry | local + CI |
| Membership refusal, no partial dispatch | one non-member among valid children ⇒ executor calls 0, no surface write, `dispatch_refused` audit | local + CI |
| `ai_calls.actorId = child` | fixture DB + stubbed transport; drain a tick (P-14); assert child ids exactly, and no child row carries the caller/author id | local (scratch DB) + CI |
| Bounded findings + redaction + injection canaries | 3A contracts suite extended with fan-out fixtures | local + CI |
| No `project_reports` write outside staff path | `reports.ts` import assertion (no `@/db`, no `next/cache`, no action export) + statement spy over a fan-in run | local + CI |
| `source` honesty | `"model"` iff ≥1 validated child finding exists; else `"local"`; label per D-B5 | local + CI |
| Registry still 21 | unchanged loader test + 3B guard re-asserting `TOOLS.length === 21`, no fan-out tool name | local + CI |
| WP-B4 no change | `git diff --stat` empty; `tests/agent-swarm.test.mjs` unmodified + green | local + CI |
| Recursion / rank direction | D-B1, D-B2 negative fixtures | local + CI |
| Node 20 + Docker jobs | CI run URL at the PR head | **CI only** |

### 8.3 Flag matrix (exact-literal)

| `SDLC_DELEGATION_ENABLED` | `SDLC_FANOUT_MEETINGS_ENABLED` | `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` | Expected |
| :--- | :--- | :--- | :--- |
| anything but `"true"` | any | any | legacy both surfaces; dispatcher refuses `disabled`, zero DB reads |
| `"true"` | absent/`"false"` | absent/`"false"` | substrate present, no caller; byte-identical legacy |
| `"true"` | `"true"` | absent | meetings fan out; artifacts legacy |
| `"true"` | absent | `"true"` | review fans in; meetings legacy |
| `"true"` | `"true"` | `"true"` | both fan out |
| `"true"` | `"true"` (no key) | `"true"` (no key) | legacy local artifacts; no successful child row; no failure |
| `"1"`/`"True"`/absent | `"true"` | `"true"` | **refusal** (P-18) — not fan-out |

### 8.4 Revocation / staleness

| Case | Expected |
| :--- | :--- |
| Child removed from `project_members` between runs | next dispatch refuses `non_member`; no partial fan-out |
| Agent retired after admission | no further call; in-flight child completes or is abandoned under the bound; no retry |
| Provider key removed before a child call | child outcome `no_key`/`provider_error`; D-B4 applies; never `source:"model"` |
| Parent has a key, child slot has none | only keyed children run; missing children recorded; legacy local artifact if none succeeded |
| Child settles after the parent returned (P-13/P-14) | parent writes nothing on a late settle; the late `ai_calls` row is telemetry, not state |

### 8.5 Exit-evidence spec — `docs/change-requests/evidence/phase3-cr-3b.md`

Matching `evidence/phase3-cr-3a.md` style:

1. **Header** — issue #20, this plan's path, branch, per-WP SHAs, Node/npm versions, base SHA,
   gates under test, "no provider key" statement, "nothing enabled in production".
2. **Commands run locally** — exact commands and outcomes (typecheck, lint, `npm test` counts
   before/after, `qa:delegation`, `git diff --check` per commit).
3. **Acceptance criteria → evidence table** — one row per criterion in §8.2 with file:line or
   test name.
4. **Design notes and documented deviations** — especially any D-B* resolution that differs from
   this plan's recommendation, plus the P-13 abandonment semantics as implemented.
5. **Findings** — P-9…P-19 status (resolved / carried / deferred) and any new ones.
6. **CI evidence** — run URL(s) at the PR head: `verify (20)`, `verify (22)`, sidecar/sandbox
   verify and topology; explicit statement that Node 20 was CI-only.
7. **Rollback rehearsal** — flag-off run showing legacy bytes, no data rollback needed.
8. **Not done here (by design)** — 3C/3D/3E scope, staging TBD, no production enablement.

---

## 9. Rollout, Canary & Rollback

- **Default state after merge:** all three gates absent/false ⇒ behaviour byte-identical to
  `6811017`; the dispatcher has no caller.
- **Rollout order (only after "3B GO" + security review):** merge with gates off → CI green on
  `main` → staging instance **TBD — none named, none invented** → flags on in staging only →
  observe child `ai_calls` rows (`actorId` = child, status mix, latency) and refusal audit events
  → owner decision on any further environment. No production enablement is proposed by this plan.
- **Canary:** requires a named instance and a canary owner decision; both are **TBD**. A canary
  cannot be scheduled from a docs-only plan.
- **Rollback:** flip the surface gate off (per-surface, independent) ⇒ legacy single-call path
  for that surface; also flip `SDLC_DELEGATION_ENABLED` off ⇒ every dispatch refuses before any
  DB read. Full removal = revert the `feat`/`test` commits. **No data rollback** — 3B adds no
  table, no column, no migration; existing `meetings`/`project_reports`/`ai_calls` rows stay
  valid and are indistinguishable in shape from legacy rows. Target ≤1 day per the CR template.

---

## 10. Deferred (3C+) & Decision Record

### 10.1 Deferred out of 3B

Durable launch, ledger, reconciliation, cancellation and late-completion handling (3C — also the
home of the P-13 cancellation gap if it is ever funded); independent phase-gate evaluation and
reviewer-separation *enforcement* (3D); pricing, cost postings, budgets, breakers, and the
`ai_calls` correlation columns (3E — replaces the budget hook stub); CR dogfooding (3F); the
`agent-swarm.ts` 3 s proxy and P-4 (3C); meeting project scope if D-B6 chooses deferral; any
UI/API change to select a project for a meeting; ADR amendments beyond ADR-0005 unless the owner
requires them.

### 10.2 Decision record (every row pending owner)

| ID | Decision | Status | Owner action |
| :--- | :--- | :--- | :--- |
| D-B1 | Recursion guard: structural non-export + runtime depth refusal | `PROPOSED` | approve / choose / amend |
| D-B2 | Rank-direction policy: per-surface, default-deny floor | `PROPOSED` | approve / choose / amend |
| D-B3 | Concurrency 2, bound 45 s (abandon, no cancel), 1 call/child, caps 8/3, no env knobs | `PROPOSED` | approve / choose / amend |
| D-B4 | Compose surviving findings; local fallback only at zero survivors | `PROPOSED` | approve / choose / amend |
| D-B5 | `source:"model"` + fixed composite label; no new enum | `PROPOSED` | approve / choose / amend |
| D-B6 | Meeting scope: defer WP-B2 (or adopt unique-active-project derivation) | `PROPOSED` — **blocks WP-B2** | decide |
| D-B7 | Skill-slug reviewer resolution, membership-gated, review-only fan-in | `PROPOSED` | approve / choose / amend |
| D-B8 | Baseline captured before edits; pure + end-to-end snapshots | `PROPOSED` | approve / choose / amend |
| D-B9 | WP-B4: `agent-swarm.ts` untouched; 3C owns the proxy | `PROPOSED` | approve |
| D-B10 | No `ai_calls` correlation columns in 3B (3E owns them) | `PROPOSED` | approve |
| D-B11 | Disposition of PR #26 / the `133955Z` plan (recommend: close #26, this plan governs) | `PROPOSED` | decide |
| **3B GO** | **Explicit owner approval to begin implementation of §5**, gated on issue #20 | **GRANTED 2026-12-02** — the owner said "Approved. Execute the plan" | executed: WP-B1, WP-B3, WP-B5 landed; WP-B2/waiting on D-B6 |

### 10.3 Execution outcome (2026-12-02)

- **Landed:** WP-B1 (`dispatch.ts` + `dispatch-executor.ts`), WP-B3 (`reports.ts`,
  `reports-reviewers.ts`, the gated branch in `sdlc-reports.ts`, `.env.example`), WP-B5
  (README, `/guide` `delegation-fanout` diagram, `evidence/phase3-cr-3b.md`). WP-B4 holds: no
  change to `agent-swarm.ts`.
- **Not landed:** WP-B2 and `SDLC_FANOUT_MEETINGS_ENABLED`. D-B6 was not decided at execution
  time, and the finding still holds, so shipping the gate without the implementation would
  advertise a no-op. Recorded as a deviation in the evidence file.
- **Deviations from this plan, each documented with its reason:** the production executor is
  extracted and imported lazily (the F-3A-1 fix at the source); the byte-identity harness is
  asserted inside the scratch-DB test rather than as stored fixtures (it proves the criterion
  more directly and cannot drift); WP-B0 as a separate test-only commit was therefore folded
  into WP-B3.
- **D-B3 as recommended:** concurrency 2, 8-child batch cap, 1 call per child, 45 s bound with
  abandonment. **D-B1:** structural + runtime depth refusal. **D-B2:** per-surface policy, with
  the phase-review rule (reviewer not junior to the author) implemented in `sdlc-reports.ts`.
  **D-B5:** fixed composite label. **D-B7:** skill-slug resolution, review-only fan-in.
  **D-B9/D-B10:** unchanged, as recommended.
- **New finding P-20:** the "staff action is the only `project_reports` writer" claim was
  incomplete — there are three legitimate staff-gated writers, now an asserted allow-list.
  **P-21:** a pre-existing stray `ratih.db` appears when `@/db` is imported before `DATABASE_URL`
  is set.

---

## Appendix A — Anchors used

`delegation/flags.ts:16` · `delegation/identity.ts:25-34,46,96-160` · `delegation/context.ts:35,103` ·
`delegation/contracts.ts:26,50-58,143` · `delegation/audit.ts:15,17-18` · `src/lib/ai.ts:114-125,166-176,198,331-334,525-526` ·
`src/lib/meetings.ts:1,29,152,168,184-191,209-218,243,261-284,292-306,318-322` ·
`src/lib/sdlc-reports.ts:24-33,59-67,76-102,124-167,173-188` · `src/app/actions.ts:1918-1962` ·
`src/lib/contexts.ts:40` · `src/lib/hierarchy.ts:34,127,191,271` · `src/lib/agent-swarm.ts:21-22,46,127` ·
`src/db/schema.ts:50,95,118,343,437,632-683,1223` · `.env.example:249-271` ·
`tests/env-example.test.mjs:21-50` · `tests/tooling-loader.test.mjs:59-62` · `.github/workflows/ci.yml:17-25`.

## Appendix B — Reconciliation record (PR #26)

PR #26 (`arena/9b3f172c-deep-agent-simulator`, head `bb8ed00`, base `6811017`, 1 file +850,
open, no reviews, no comments) holds `20261202T133955Z-cr-phase3-cr-3b-fanout-execution-plan.md`.
Verified against this session's checks: its SHAs, CI run id, issue states, WP-B0 baseline idea and
findings P-9…P-16 are consistent with the tree. Four technical corrections (`callProvider`
owns the only abort signal; `next/cache` + `Date.now()` in the meeting path; non-awaited
telemetry; `generatePhaseArtifacts` is db-free) and one governance gap (two competing plans) are
recorded in §1.6 as P-9/P-13/P-14/P-15/P-16. This branch does not modify that branch; disposition
is D-B11.


### 10.4 D-B6 decision record — meeting fan-out scope (2026-12-02)

The owner directed that D-B6 be decided so WP-B2 could ship. Decision:

> A meeting may fan out when, and only when, **every attendee — the caller included — is an
> active member of exactly one common active project.** That project's `project_members` rows are
> what the dispatcher re-verifies. Zero common projects, or more than one, means no scope: the
> meeting keeps the deterministic `localDiscussion` transcript, exactly as the legacy no-key path
> does.

This is option (e), which the plan did not enumerate. It was added because the two shortlisted
options each failed on their own terms:

- **(b) unique active project of the caller** is not a membership check at all. It resolves on
  what the caller happens to own, then authorises children against a project the meeting may
  have nothing to do with — and it silently succeeds for the common single-project tenant while
  being wrong for everyone else. It also cannot verify that the *guests* belong to the project.
- **(a) require a project selection** changes the meeting UX and API contract, which the plan's
  §1.5 non-goals exclude, and it makes a human responsible for an authorization decision the
  server can derive.
- **(c) a non-project delegation scope** invents a membership relation with no threat model.
- **(e)** keeps the control that matters (every child is DB-verified against a project both
  parties belong to), needs no schema, UI or API change, and **fails closed to identical legacy
  behaviour** whenever the scope is not unique. The cost is honest and documented: in a tenant
  where the attendees share several projects, meetings simply do not fan out.

Consequences recorded in the evidence file: `SDLC_FANOUT_MEETINGS_ENABLED` now exists (exact
`=== "true"`, default off, documented in `.env.example`); `conveneMeeting` derives the scope and
fans out only when a key is configured; and the `next/cache` import problem (P-15) is solved in
tests by a stub module rather than by changing production code.

### 10.5 D-B11 decision record — disposition of PR #26 (2026-12-02)

PR #26 was **closed, not merged**, with a comment explaining the supersession and the four
technical corrections plus the governance gap that led to the reissue (`7351175462`). Its commit
`bb8ed00` stays in the repository history; nothing from it was rewritten or deleted, so the audit
trail of what was planned, when, is intact. `20261202T133955Z-…` keeps its recorded status in
this document's `Supersedes` block; the file itself lives only on the closed branch, so no
`Status:` line can be edited on `main` without re-adding the file — noted rather than papered
over. Issue #20 now references this plan as the only CR-3B authority.
