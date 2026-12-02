# Stage 2 Execution Plan: CR-3B — Synchronous Fan-out/Fan-in Orchestration

```text
Version:    20261202T133955Z
Status:     draft — planning-only, awaiting owner approval
Supersedes: none
CR Issue:   #20 (CR-3B), part of Phase 3 tracking #18; predecessor #19 (CR-3A) merged
ADR:        docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md
            (covers 3B per phase plan §1.4 — no new ADR required, see §1.7)
Plan:       docs/change-requests/20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
            (§1.3/§1.4, §4.1, §5, §6 CR-3B / WP-B1..WP-B5, §7 T-1/T-7/T-12, §8, §9, §10, §12)
Baseline:   syukri1981/deep-agent-simulator @ 681101768e557dc9dee9f634148a5464636f2a92
            (origin/main == HEAD == session-branch tip at authoring time; PR #25 merge commit)
Branch:     arena/9b3f172c-deep-agent-simulator (assigned to this session)
Workflow:   docs/agentic-change-request-workflow.md · docs/document-versioning.md
```

> **Planning-only artifact.** This document is a **proposal** for CR-3B. It is a
> `draft — planning-only, awaiting owner approval`: it creates no code, schema, migration,
> dependency, environment-file, CI, compose, feature-flag, worker, sidecar, or production
> change, and it implements nothing. Implementation of any WP starts only after the owner
> (syukri.suwandha.1981@gmail.com) explicitly approves this plan — for example "3B GO" —
> and records the per-sub-CR security review required by §1.4. Nothing in this plan is a
> production-enablement, canary, release, or merge authorization. No new GitHub issue is
> filed by this task; gaps are recorded as findings (P-9+) in §2 and filing any follow-up
> needs owner authorization.

---

## 1. Scope & Verdict

### 1.1 What 3B is

CR-3B turns the two existing single-model authorship paths into **bounded synchronous
fan-out/fan-in over identity-bound child sub-agents**, using the merged CR-3A substrate
(`src/lib/sdlc-harness/delegation/{identity,context,contracts,flags,audit}.ts`, flag
`SDLC_DELEGATION_ENABLED` default-off, `npm run qa:delegation`). It is the first Phase 3
sub-CR that changes runtime behaviour on existing surfaces, and only when two new
per-surface flags are exactly `"true"`:

- **`SDLC_FANOUT_MEETINGS_ENABLED`** — `conveneMeeting` (`src/lib/meetings.ts`) per-child
  fan-out: each invited child produces one bounded findings payload under its **own**
  DB-verified identity; the meeting transcript is assembled **only** from those bounded
  findings. The deterministic `localDiscussion` fallback must stay byte-identical when the
  flag is off **or** no provider key exists.
- **`SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED`** — `generatePhaseArtifacts`
  (`src/lib/sdlc-reports.ts`) fan-in: Architecture/DevSecOps/SQA children produce bounded
  review findings consumed as **advisory sections**; the staff-owned publish path
  (`generateProjectPhaseReports` in `src/app/actions.ts`) stays unchanged, and source
  labels stay honest (`source: "model"` only when model output actually produced the
  content).

3B adds one new server-only module — the bounded parent dispatcher
`src/lib/sdlc-harness/delegation/dispatch.ts` (WP-B1) — and one report-side composition
module `src/lib/sdlc-harness/delegation/reports.ts` (WP-B3). Everything else is wiring,
tests, and docs.

### 1.2 Verdict

**Plan status: draft — planning-only, awaiting owner approval.** 3B is **not** implemented,
**not** enabled, and **not** merged. Predecessors are satisfied: CR-3A is merged at
`681101768e557dc9dee9f634148a5464636f2a92` (PR #25; §2.1), the P-1/D1 host decision and
D5 flag names are decided at phase level (§12 of the phase plan), and issue #20 exists.
Remaining gates before any implementation: (a) this plan's explicit owner approval ("3B
GO"), including the §4 pending decisions that are `PROPOSED` and must not be selected
unilaterally; (b) the mandatory human security review (reviewer: repository owner, plan
§12.11); (c) the two XL approval seats recorded **in form only** (owner-accepted
separation-of-duties concentration, plan §1.6/§12.11); (d) a named staging instance before
any canary — **TBD, none invented**. 3C/3D/3E/3F are out of scope and stay blocked on
their own plan approvals.

### 1.3 Bounded contexts touched (planned)

Per `docs/agentic-change-request-workflow.md` §1 (P6) and phase plan §1.3:

- **Primary — `delivery/SDLC`:** new `src/lib/sdlc-harness/delegation/dispatch.ts` and
  `reports.ts`; flag-gated edits only to `src/lib/meetings.ts` and `src/lib/sdlc-reports.ts`.
- **Primary — `tool-harness` (read-only interaction):** child principals flow through the
  **unchanged** `submitToolRequest` orchestrator as `{agentId: childId, source: "ai"}`
  (`src/lib/tooling/contracts.ts:50-58`, `src/lib/tooling/orchestrator.ts:356`); no
  registry, policy, token, CSRF, session, or approval-semantics change. 3B itself does not
  add tool-call execution inside children (deferred; see §1.5 and §10).
- **Secondary — `audit`:** new bounded `sdlc.delegation.dispatch_*` / `fanout_*` telemetry
  lines through the existing `emitDelegationAuditEvent` sink
  (`src/lib/sdlc-harness/delegation/audit.ts:32`); `ai_calls` rows carry the child actor
  (`src/lib/ai.ts:171`, `src/lib/ai.ts:230`). No governance-ledger semantic change and no
  new table in 3B.
- **Secondary — `infra`:** `.env.example` documentation for the two new flags (the file is
  edited only in the implementation stage, **not** in this planning task), tests, and CI
  evidence.
- **Not touched:** `identity` (sessions, `src/proxy.ts`, CSRF), approval crypto, MCP token
  format, `src/db/schema.ts` (no 3B migration — §1.5), `drizzle/`, `sidecar/**`,
  `sandbox-worker/**`, `compose.yaml`, `Dockerfile`, `cli.run`/`http.*` adapters,
  `src/lib/agent-swarm.ts` (WP-B4), `src/lib/project-phase-service.ts` (3D),
  `src/lib/tooling/registry.ts`, `src/lib/tooling/chat-tool-gates.ts`,
  `src/lib/tooling/chat-loop.ts`, production flags.

### 1.4 Classification (phase plan §1.4) and gates

| Sub-CR | Size | Risk | Mandatory gates |
| :--- | :--- | :--- | :--- |
| **3B** Synchronous fan-out/fan-in | **XL** | **High** | Written ADR (**already** `20261202T122347Z-adr-0005-…`, approved with the phase plan) + **two human approvals** (owner holds both seats — in form only by owner acceptance) + **mandatory human security review** (owner) before implementation. |

3B is XL by issue #20's own classification ("behaviour change on chat/meeting/report paths
when flags are on") and by `docs/agentic-change-request-workflow.md` §4 Stage 1 (an XL
needs a written ADR). The ADR is not re-authored; it is the governing written ADR.

### 1.5 Explicit non-goals (3B)

- **No new external tool and no registry change:** the registry stays frozen at **21**
  (`src/lib/tooling/registry.ts`; `tests/tooling-loader.test.mjs:8-30` pins the ordered
  manifest; that test file stays **unmodified**). No `task`, `delegation.*`, `fanout.*`,
  `gate.*` or cost tool enters `listTools()`.
- **No child tool execution in 3B.** The dispatcher contract carries the child principal
  `{agentId, source: "ai"}` (`delegationToolPrincipal`, `contracts.ts:186-196`) and a
  bounded `toolContext` shape (`delegationToolContext`, `contracts.ts:198-222`) so later
  wiring is safe, but a 3B child run is a bounded **text inference** that returns a
  bounded findings payload. It must not call `submitToolRequest`; the approval/CAS path
  remains exercised by the existing chat path only. Any model-facing delegation tool or
  in-child tool loop is a separate registry/tool CR.
- **No recursion.** Grandchildren are refused at the dispatch boundary (T-1, §7.1). The
  3A substrate has no chain state (evidence F-note "Recursion guard is a 3B obligation"),
  so the depth guard is **new** 3B dispatcher state and is a pending design decision
  (§4 D-B1).
- **No durable ledger, no async work, no job queue.** `deepagentContinuations` /
  `enqueueContinuation` (currently zero runtime callers, `src/db/schema.ts:1223-1246`) is
  **not** wired by 3B; durable launch/reconcile is 3C. 3B is synchronous request-scoped
  work only — no fire-and-forget path may be exported (T-12).
- **No schema change / no migration.** 3B writes only through existing paths: the
  `meetings` row insert in `conveneMeeting`, the `project_reports`/`project_activity`
  inserts in the existing staff action, and `ai_calls` telemetry via `callProvider`.
  Findings are bounded in-memory payloads; they are not persisted to new tables.
- **No change to `tasks`, `project_sprints`, `project_phases`, `finance_*`, or any
  authoritative ledger.** `projectReports` writes remain exclusively in
  `generateProjectPhaseReports` (`src/app/actions.ts:1934-1962`, staff-only).
- **No change to the local fallbacks' bytes.** `localDiscussion` (`src/lib/hierarchy.ts:191`)
  and `localPhaseArtifacts`/`localPhaseReview`/`localPhaseReport` (`src/lib/sdlc.ts`,
  re-exported through `src/lib/sdlc-reports.ts:59-67`) are not edited. Flag-off behaviour
  must remain byte-identical (§5 WP-B2/WP-B3, §8.2).
- **No `agent-swarm.ts` rewiring** (WP-B4, §1.6). The 3-second `swarmFetch` proxy
  (`src/lib/agent-swarm.ts:38-98`) stays exactly as-is until the 3C/P-4 decision lands.
- **No sidecar/worker access, no new egress, no new dependency, no secrets in child
  context.** `sidecar/` stays `noop`-only; `sandbox-worker/` stays `wc`+SHA-256-only.
- **No production enablement, no canary in this task, no release, no auto-merge, no
  unattended execution.** Model/rubric output is advisory only; human approval is
  preserved for plan approval, tool execution, phase completion/risk acceptance, merge,
  release, and production enablement.

### 1.6 WP-B4 explicit no-change note (agent-swarm)

`src/lib/agent-swarm.ts` is **not** edited, re-pointed, wrapped, or imported by any 3B
module, and `tests/agent-swarm.test.mjs` stays **unmodified and green**. The 3-second
`swarmFetch` (`AbortController` + `setTimeout(..., 3_000)`, `src/lib/agent-swarm.ts:40-41`)
remains the external Agent Swarm proxy it is today; its caller
(`src/app/api/employee/smart-workstation/swarm/route.ts:289-303`) still uses
`dispatchSwarmTask` for human-pinned advisory dispatch behind
`AGENT_SWARM_ADVISORY_DISPATCH_ENABLED === "1"` (`agent-swarm.ts:132-134`). That external
surface is a different bounded context and a different trust model (3A/3B child identity
is DB-verified; the swarm surface is an external runtime under operator attestation).
Treating the 3 s proxy as "fire-and-forget to replace in 3B" would violate plan §6 WP-B4
and T-12's intent. The replacement decision belongs to **3C (durable async)** under the
recorded P-4 decision (D2 Option A, RATIH-local durable task ledger), not to 3B. A
`git diff` on `src/lib/agent-swarm.ts` must be empty in the 3B PR (§8.6).

### 1.7 ADR verdict (docs/change-requests-only classification)

**No new ADR.** Phase plan §1.4 classifies 3B as "Written ADR (this document) + two human
approvals + security review" and the written ADR is the already-approved
`docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md`
(decision 1: RATIH-local delegation runtime; decision 6: frozen invariants and
default-off gates; §6: two-approval record). 3B introduces no architecture decision
beyond that ADR: the dispatcher is a RATIH-local orchestration module under D1 Option A,
with no DeepAgents middleware adoption (ADR decision 1), no durable topology (D2 is 3C),
no gate-evaluation change (D3 is 3D), and no finance surface (D4 is 3E). New *design
parameters* (recursion guard, rank direction, caps) are **pending owner decisions** in
§4, not architectural decisions — they must not be recorded as a decided ADR by this
planning task. Therefore the only artifact created here is this plan under
`docs/change-requests/`. If the owner later judges that a dispatch-specific decision rises
to an architecture record, a new ADR is a separate owner-authorized docs CR.

### 1.8 WP expansion — file-level design notes (WP-B1..WP-B5)

**WP-B1 — Bounded parent dispatcher (`src/lib/sdlc-harness/delegation/dispatch.ts`)**

- **Role:** the only fan-out entry point. It is server-only (`import "server-only"`),
  flag-gated, DB-verifying, bounded, and synchronous (`await` all children to terminal
  in-request). It never spawns background work and exports no launch-and-return API
  (T-12). Callers: `conveneMeeting` (WP-B2) and `generatePhaseArtifacts` (WP-B3), both
  inside the existing request path.
- **Inputs (identifiers + server-resolved content only):** `projectId`, ordered
  `childAgentIds` (bounded list), per-child assignment brief, and the server-side
  executor reference. No client/model value becomes an authoritative identity field.
- **Admission control (all before any child runs):**
  1. `delegationEnabled()` first — flag off ⇒ typed `disabled` refusal and **zero DB
     reads** (proven for the 3A substrate; the dispatcher must preserve it, §8.2).
  2. Validate the batch (positive safe-integer project id, non-empty child list, unique
     ids, count ≤ cap, brief ≤ `DELEGATION_BRIEF_MAX_BYTES` = 8,192,
     `context.ts:35`).
  3. **Recursion guard:** reject any dispatch whose parent context is itself a child
     (chain state / depth ≠ root) — typed `recursion_refused`; 3A has no chain state, so
     3B adds it (design D-B1, §4). No child may call the dispatcher; enforce both by
     construction (children receive no dispatcher reference) and by a runtime depth
     token (pending D-B1).
  4. **Rank-direction policy:** enforce the owner-approved delegation direction (D-B2,
     §4). 3A deliberately invented none (evidence design note 5); 3B must not either —
     it consumes the decision.
  5. **Membership verification for every child before any execution:**
     `resolveDelegationPrincipal({projectId, childAgentId})` for each child
     (`identity.ts:96-160`). **Any** refusal (unknown/retired/non-member/unknown-rank)
     fails the whole fan-out with a typed refusal and **no child is dispatched — no
     partial dispatch** (acceptance criterion, issue #20). This is plan §4.1's
     `alt membership/rank/retirement check fails` branch.
- **Bounds (defaults are PROPOSED, D-B3 §4):** maximum children per batch (`fanout cap`),
  maximum concurrent in-flight children (`concurrency cap`), per-child wall-clock timeout,
  and per-child model-call budget. Values are exact-literal constants in the dispatcher
  (not env knobs), so tests can assert them and no undocumented `process.env` read is
  introduced. The per-child model-call budget is a **hook interface only**: an injected
  counter/predicate that stops further calls for that child when exhausted, typed
  `budget_exhausted`. It is the 3E boundary — **no pricing, ledger, budget table, or
  breaker is implemented in 3B**; the default hook is a no-op/unlimited stub that 3E
  later replaces (plan §6 WP-B1 "per-child model-call budget hook (3E)").
- **Execution:** each admitted child runs with `buildDelegationContext({projectId,
  childAgentId, brief})` (`context.ts:103`) → its own rank-filtered `promptBlock`,
  its own `ai_models` slot (`identity.ts` `DelegationModelSlotDTO`, by `keySlot` *name*
  only — never the key value), a bounded system/user prompt, and a `callProvider` call
  with `actorId = child.agentId`, `actorName = child.name`, and the caller's existing
  workflow label (`"meeting"` / `"sdlc_report"`). The child result is passed through
  `parseDelegationFindings` (`contracts.ts:143-182`) — strict zod, ≤64 KiB raw
  (`DELEGATION_RAW_MAX_BYTES`), per-key caps, `redactMemory` on every string, fixed
  refusal text, `truncated` flag. Only the **validated** value (never raw model text)
  crosses back to the parent.
- **Failure policy (all-or-nothing admission; bounded partial results):** admission is
  all-or-nothing. After admission, a child that times out, errors, has no key, or returns
  an unparseable/oversized payload yields a typed per-child outcome
  (`timeout`/`provider_error`/`no_key`/`findings_refused`) and the parent composes from
  the remaining bounded findings only, with explicit provenance for the missing child.
  It must never silently substitute a fabricated child answer and never leak raw child
  text. Whether a meeting/report fails closed to the local fallback or composes a
  degraded advisory section when all children fail is pending decision D-B4 (§4).
- **Audit:** `sdlc.delegation.dispatch_started|dispatch_completed|dispatch_refused|
  child_started|child_completed|child_refused|child_timeout` via the existing bounded
  sink (`audit.ts`), counts/ids only, redacted, ≤500 chars/value, ≤12 fields.
- **Non-exports:** no `launch*`, no `enqueue*`, no `start*Detached`; any future durable
  launch is 3C. A test asserts the module's exported surface has no fire-and-forget
  shape (T-12, §7.3).

**WP-B2 — `conveneMeeting` fan-out (`src/lib/meetings.ts`,
`SDLC_FANOUT_MEETINGS_ENABLED`)**

- **Where the branch sits:** after authorization, invite checks, participant resolution,
  and `meetingFacts` (`meetings.ts:152-207`), before the existing single-call block
  (`meetings.ts:220-290`). The flag-off branch must reach the current code path
  **unchanged** — the existing single-model transcript (`callProvider` with
  `actorId: caller.id`, `workflow: "meeting"`, `meetings.ts:261-279`) remains exactly as
  it is today when the flag is off (plan rollback: "either fan-out flag off ⇒ legacy
  single-call path"). The `localDiscussion` initialization (`meetings.ts:209-215`) is
  untouched and remains the base transcript for the flag-off path.
- **Fan-out shape:** for each non-caller participant (bounded by `MAX_INVITEES = 8`,
  `meetings.ts:29`; the participant list is already capped at `MAX_INVITEES + 1` including
  the caller, `meetings.ts:191`), the dispatcher runs one isolated child with a brief
  derived from: meeting kind/place, the agenda (already "treat as a topic only"),
  the child's own skills/facts (server-computed `meetingFacts`), and a bounded
  instruction to return findings, not transcript lines. The child never receives the
  parent's prompt, other guests' facts, or `getContextPrompt(ws, caller.rank, 4000)`
  (the caller-rank context block belongs to the legacy single-call branch only).
- **Transcript assembly:** `MeetingLine[]` is built by a pure assembler from validated
  findings: caller framing line (derived from existing `meetingTopic`/kind/place, no
  model text) + one line per child from its validated finding summary, bounded by the
  existing `short()` cap used by `localDiscussion` (`hierarchy.ts:188`), with the child's
  `agentId`/`name`/`rank` taken from the **DB-resolved** child DTO, never from model
  output. Children may not speak for other participants (the legacy `parseTranscript`
  only accepts lines matching participant names, `hierarchy.ts:271-289`; the fan-out
  assembler is stricter: it constructs lines itself from validated findings). The
  transcript is stored on the existing `meetings` row via the existing insert
  (`meetings.ts:294-306`); `source`/`sourceLabel` stay honest: `"model"` only when at
  least one child model produced a validated finding, with a label that reflects the
  fan-out (exact label is D-B5 §4); otherwise the row stays the legacy `"local"` /
  `"Local assistant"`.
- **Fallback byte-identity:** flag off ⇒ the exact legacy branch (including the
  single-model path when a caller key exists). Flag **on** with **no key** ⇒ the
  `localDiscussion` transcript, byte-identical to the flag-off no-key baseline, and no
  `ai_calls` row fabricated. Flag on with key but **all** children fail/empty ⇒ fallback
  per D-B4; the chosen default recommendation is the legacy local transcript
  (`source: "local"`) so a failure never produces a half-model transcript.
- **ai_calls:** one row per child provider attempt with `actorId = child`,
  `actorName = child name`, `workflow: "meeting"`, `promptComponents` per child; a
  dispatcher test asserts the recorded `actorId`s are the child ids (issue #20
  acceptance). No parent-actor child call.
- **Notifications/place/rate-limit:** `notifyMeetingSummon`, `meetingAllowed`, room
  resolution, and the `meetings` insert shape are unchanged; fan-out only replaces the
  transcript-authorship block.

**WP-B3 — `generatePhaseArtifacts` fan-in (`src/lib/sdlc-reports.ts` +
`src/lib/sdlc-harness/delegation/reports.ts`,
`SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED`)**

- **Where the branch sits:** `generatePhaseArtifacts` (`sdlc-reports.ts:173-188`) keeps
  its signature and its contract; the fan-in is an alternate implementation selected
  only when the flag is on. The existing `writeArtifact` single-author path
  (`sdlc-reports.ts:124-167`) stays untouched for flag-off. `generatePhaseArtifacts`
  still returns `{review, report}` and **still writes nothing**: the only persistence is
  the existing staff action `generateProjectPhaseReports` (`src/app/actions.ts:1918-1962`,
  `requireStaffAccess()` at 1922) that inserts two `project_reports` rows and one
  `project_activity` row. **No `project_reports` write outside that staff path** — the
  new `reports.ts` module is pure composition (no `db` import, no `next/cache`, no
  `server action` export); a SQL/statement-spy test and a module-dependency test assert
  it (§8.2).
- **Reviewer set resolution:** the Architecture/DevSecOps/SQA children are selected
  server-side from DB-verified membership (`project_members` for the project) and their
  ranks/skills. The seeded delivery-swarm rows (`scripts/sql/product-delivery-swarm.sql`
  lines 63-75 and skill assignments 78-123: `RATIH Delivery CTO` + the three managers) are a config example, not an
  authority: 3B must not require that SQL to have run. Matching rules (by
  name/persona/skill) are D-B6 (§4); unresolved reviewer roles fail closed per D-B4
  rather than silently substituting the lead.
- **Child briefs:** each reviewer gets one bounded assignment (phase meta,
  `reviewFocus`, `PhaseFacts`, and its own reviewer remit) and returns bounded findings
  via the same dispatcher/parse path as WP-B2. The existing `providerPrompt` content
  (`sdlc-reports.ts:76-102`) is **not** reused verbatim as a child brief — it is the
  single-author legacy prompt; children receive role-scoped briefs.
- **Advisory sections:** `reports.ts` renders the validated findings into the review
  body as clearly-labelled advisory sections (e.g. `Architecture review (advisory):
  …`), bounded and redacted, plus an explicit provenance list (child name/rank/model
  label, `truncated` flag, missing/failed children). The report body may either
  incorporate the same bounded findings or keep the legacy single-model report; the
  recommended default (D-B7, §4) is: **review = fan-in advisory sections; report =
  legacy `writeArtifact` path unchanged**, keeping 3B's behaviour change narrow.
- **Honesty:** `source: "model"` only when model-authored content is actually present
  in that artifact; if fan-in fails/empty and the legacy local artifact is returned, the
  source is `"local"`/`"Local assistant"` exactly as `localPhaseArtifacts` produces
  (`sdlc-reports.ts:59-67`). `sourceLabel` never claims a model that did not produce the
  content. `splitAnswer`'s existing 240/2,000 caps (`sdlc-reports.ts:32-33`) remain the
  final body bounds.
- **ai_calls:** child rows carry `actorId = child`, `workflow: "sdlc_report"`
  (`sdlc-reports.ts:149` is the legacy author-actor call; the fan-in must not reuse the
  author id for child calls).

**WP-B4 — no change:** §1.6. Evidence = empty diff + unmodified
`tests/agent-swarm.test.mjs` in the PR.

**WP-B5 — docs + `/guide` + evidence (implementation stage only):**

- `README.md`: a short 3B entry describing flag-gated fan-out/fan-in, defaults-off, and
  the advisory/no-authority boundary (docs match tested commands only).
- `src/components/guide/diagrams.ts`: extend the existing `meetings` diagram (key
  `meetings`, lines 101-122) with the fan-out branch behind the flag, and add the
  delegation/fan-in flow; `GuideView.tsx` picks up the new/extended diagram keys; no
  production-readiness claim. Any new diagram must render (existing mermaid tests in
  `tests/mermaid-*.test.mjs` stay green).
- `docs/change-requests/evidence/phase3-cr-3b.md`: the evidence pack specified in §8.5
  (matching phase2/3a style).
- `.env.example`: document `SDLC_FANOUT_MEETINGS_ENABLED=false` and
  `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED=false` (exact-literal `=== "true"`, default
  false) **in the implementation PR only** — not in this planning task; the
  `tests/env-example.test.mjs` gate will then cover the two literal reads.
- This planning task edits none of the above; it creates only this plan.

### 1.9 Explicit non-goals for this document/task

No code, no dependency changes, no migrations, no CI/runtime/deployment config edits, no
`.env.example` edit, no feature-flag change, no test edit, no merge, no new issues. The
only file added by this task is this plan. `git status` must show one untracked docs
file before the docs commit.

---

## 2. Evidence & Findings

### 2.1 Verified baseline (retrieved 2026-12-02 UTC, this session)

| Item | Primary evidence |
| :--- | :--- |
| Branch/base | `git fetch origin main`; `git rev-parse HEAD` = `git rev-parse origin/main` = `681101768e557dc9dee9f634148a5464636f2a92`; `git status --porcelain` empty; branch `arena/9b3f172c-deep-agent-simulator`; shallow clone (`git rev-list --count HEAD` = 1) — pre-merge history is not locally inspectable, so GitHub API is used for history/CI facts. |
| 3A merge | `gh api repos/…/pulls/25`: `merged: true`, `merge_commit_sha: 681101768e557dc9dee9f634148a5464636f2a92`, head `c9a434483a0a1a7563c56baef80460e9cfe42a8e`, 5 commits, merged 2026-12-02T13:20:44Z by `syukri1981`. Issue #19 comment `7346734484` records the merge + security-review gate + 3B recursion/rank-direction obligations. |
| Current main CI | `gh api …/actions/runs?branch=main`: run **46890489458** (push, head `6811017`) conclusion **success**; jobs `verify (20)`, `verify (22)`, `sidecar-verify`, `sidecar-topology`, `sandbox-verify`, `sandbox-topology` all success. This is the baseline CI state for the 3B branch point. |
| Issues | #20 (3B) `state: open`, `comments: 0`, title "CR: Phase 3 — 3B Synchronous fan-out/fan-in orchestration", created 2026-12-02T12:22:53Z; #18 tracking open with two comments (`7345969830` planning package merged, `7346734678` 3A merged); #19 open, annotated merged, closing not authorized; #21/#22/#23/#24 open, zero comments (out of 3B scope). No comments exist on #20. |
| 3A substrate | `src/lib/sdlc-harness/delegation/identity.ts` (`resolveDelegationPrincipal`, `DELEGATION_REFUSAL_CODES` lines 25-34, `DELEGATION_REFUSAL_MAX_CHARS = 300` line 46, DB join `agents`⋈`project_members`⋈active `projects` lines 109-134, `aiModels.keySlot` by name only lines 135-153); `context.ts` (`buildDelegationContext`, brief cap 8,192 line 35, total cap 65,536 line 40, rank-filtered `visibleContexts(mapped, child.rank)` line 141, no reads of chat/memory/scratch/artifact tables); `contracts.ts` (`parseDelegationFindings`, `DELEGATION_RAW_MAX_BYTES = 65_536` line 26, strict zod schema lines 66-82, `delegationToolPrincipal`/`delegationToolContext` lines 186-222, compile-time `ToolExecutionContext["principal"]` proof lines 219-222); `flags.ts` (`SDLC_DELEGATION_ENABLED === "true"` line 13); `audit.ts` (`DELEGATION_AUDIT_EVENT_PATTERN` line 15, bounded redacted sink line 32). Evidence file `docs/change-requests/evidence/phase3-cr-3a.md` records 252/252 tests, `qa:delegation` 14/14, negative control exit 1, CI run 46888266815. |
| Legacy meeting path | `src/lib/meetings.ts`: `MAX_INVITEES = 8` (29); `conveneMeeting` (152); authorization + invite checks (153-191); `localDiscussion(...)` base transcript (209-215); caller-model single-call (220-290) with `getContextPrompt(ws, caller.rank, 4000)` (243), `callProvider(..., workflow:"meeting", actorId: caller.id, actorName: caller.name)` (261-279), `parseTranscript(reply, participants)` (280) and `parsed.length >= 2` (281); `meetings` insert (294-306); `notifyMeetingSummon` (309). |
| Legacy phase-artifact path | `src/lib/sdlc-reports.ts`: `GeneratedPhaseArtifact` with `source: "model" \| "local"` (24-29); `localPhaseArtifacts` (59-67); `providerPrompt` (76-102); `splitAnswer` caps 240/2,000 (32-33, 109-121); `writeArtifact` (124-167) with `workflow:"sdlc_report", actorId: authorId` (141-155) and local fallback when no key/short reply/error (134, 161, 165); `generatePhaseArtifacts` (173-188) returns both artifacts and writes nothing. The only persistence is `generateProjectPhaseReports` (`src/app/actions.ts:1918-1962`): `requireStaffAccess()` at 1922, two `project_reports` inserts and one `project_activity` insert in one transaction. |
| Telemetry | `src/lib/ai.ts:166-176` (`CallProviderOptions.actorId`, `workflow`), `:198-232` (`callProvider`, base record with `actorId: options?.actorId ?? null`); `src/db/schema.ts:632-683` (`ai_calls.actorId` FK to `agents`, `workflow` column, provider-reported token columns + `usageSource`, no delegation correlation columns). `AI_CALL_WORKFLOWS = ["chat","scrum","meeting","sdlc_report","tools","employee_chat"]` (`src/lib/ai-call-format.ts:19`) — 3B reuses existing workflow labels and needs no vocabulary change. |
| Context/rank | `src/lib/contexts.ts:40-43` (`visibleContexts` — "its own rung and every rung above it"); `src/lib/hierarchy.ts:11-24` (10 ranks, closed list), `:34-47` (`RANK_META` levels: ceo/cfo/cto/coo=1-2, director 3, vp 4, gm 5, manager 6, officer 7, staff 8), `:54` (`rankLevel`), `:127-178` (`checkInvite` upward/downward rules), `:271` (`parseTranscript`). |
| Tools | `src/lib/tooling/contracts.ts:50-58` (`ToolExecutionContext.principal = {agentId, source}`); `orchestrator.ts:356` (`submitToolRequest`), `:380` (initial `denied`/`awaiting_approval`/`received` status), `:448-553` (approval re-validation and CAS); `chat-tool-gates.ts` (`getGrantedChatToolNamesForRank` lines 110-119 — per-rank default-deny grants); `tests/tooling-loader.test.mjs:8-30` (21-name frozen manifest). |
| Schema surfaces | `src/db/schema.ts`: `agents` (50-74), `projects` (95-116, `archivedAt`), `project_members` (118-128), `meetings` (342-365), `project_reports` (437-456), `ai_calls` (632-683), `deepagent_continuations` (1223-1246 — `queued/running/completed/dead_letter`, **zero callers**). `enqueueContinuation` has no runtime caller (phase plan F-3; re-confirmed in current tree: only `src/lib/tooling/deepagent/continuations.ts` defines it). |
| Flags/env | `.env.example:249-271` documents `SDLC_VFS_*` (exact-`true`) and `SDLC_DELEGATION_ENABLED=false` (line 268, "Only the exact string true enables it"). `tests/env-example.test.mjs` scans every literal `process.env.X` read under `src/` and `scripts/` and fails on any undocumented key. Neither `SDLC_FANOUT_*` name appears anywhere in the tree yet (grep). |
| Config/test conventions | `package.json` scripts: `typecheck`, `lint`, `test`, `build`, `qa:delegation` (70 lines total); test command is `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/*.test.mjs`; `tests/support/tooling-test-utils.mjs` provides `withEnv`, `withTempDir`, `withScratchDatabase` (real `db:migrate`, unique temp DB, closes client in `finally`). `.github/workflows/ci.yml`: `verify` matrix Node **20 + 22** (`npm ci --ignore-scripts`, typecheck, lint, skills-sync check, test, build, scratch `db:migrate` + `radof-tool health --json`) plus `sandbox-verify`, `sandbox-topology`, `sidecar-verify`, `sidecar-topology`. Node engines `>=20.18.1`. |

### 2.2 Findings

**Carried findings (binding on 3B):**

- **P-7 (carried from phase plan §2.5):** Node 20 clean-checkout runs happen in **CI**, not
  locally. This session ran no install/test/build (docs-only, per the task). Local
  evidence for 3B will be Node 22 only (local runtime observed: `v22.22.3`, npm
  `10.9.8`); Node 20 is a CI-only matrix leg and must be cited from the CI run URL, never
  claimed from a local run. Docker sidecar/sandbox topology and egress checks are
  CI-only as well.
- **F-3A-1 (carried, test-authoring trap):** `src/lib/tooling/adapters/database.ts`
  imports `@/db` at module top level, and `src/db/index.ts` caches the libSQL client on
  `globalThis`. Any 3B test/harness that **statically** imports the tooling registry
  before `withScratchDatabase` sets `DATABASE_URL` pins the client to the ambient
  environment (observed in 3A: `SQLITE_ERROR: no such table: agents`, plus a stray
  0-byte `ratih.db`). 3B tests/harness must import the registry **dynamically inside the
  check that needs it**, as 3A's tests and `scripts/qa-delegation.mjs` do.
- **F-3A-2 (carried):** `withScratchDatabase` spawns a real migration and closes its
  client in `finally`; the libSQL client is cached process-wide, so **one scratch block
  per test file** is the established pattern. Every new 3B test file must follow it.

**New findings (P-9 onward; discrepancies/constraints discovered while verifying 3B's
surfaces — none authorize work by themselves):**

- **P-9 — No test coverage exists for either surface 3B edits.** `grep` over
  `tests/*.test.mjs` finds zero references to `conveneMeeting`, `localDiscussion`,
  `generatePhaseArtifacts`, `sdlc-reports`, `meetings`, or `project_reports`. Byte-identity
  therefore cannot be proven against existing snapshots — 3B must **create the baseline
  snapshot in the same PR** (capture current flag-off behaviour at the 3B base commit
  before editing the branch) or the "byte-identical" claim is unverifiable. This is why
  the snapshot harness is the first commit of WP-B2/WP-B3 (§5).
- **P-10 — `conveneMeeting` resolves the caller from the owner-CEO operator, not from
  `project_members`, and its invite model is workspace-wide.** `conveneMeeting` calls
  `getStoredOperator(ws, OPERATOR_ALLOWED_RANKS)` (`meetings.ts:176`, where
  `OPERATOR_ALLOWED_RANKS = ["ceo"]`, `src/lib/auth/ceo.ts:2`); participants come from
  `ws.agents` (workspace-wide) and `checkInvite` rank/team rules (`meetings.ts:185-191`),
  not from project membership. But the 3A resolver **requires** a `projectId` and
  membership in an active `project_members` row (`identity.ts:109-134`). **Consequence:**
  a meeting fan-out cannot resolve children against a project because meetings have no
  project id; a naive `projectId = 0`/"any project" shortcut would be wrong and would
  silently fail for every invitee. 3B must define the **dispatch scope for meetings**
  (pending D-B8, §4) — e.g. a designated project whose membership authorizes the
  meeting, or a new explicit server-side scope decision. No such scope exists today;
  the plan does not invent one. Until D-B8 is decided, WP-B2 is blocked while WP-B1/WP-B3
  design can proceed.
- **P-11 — The seeded delivery-swarm SQL creates agents but no `project_members` rows.**
  `scripts/sql/product-delivery-swarm.sql` inserts `RATIH Delivery CTO` and the three
  managers into `agents` (lines 63-75) and assigns skills (lines 90-123), but contains
  **zero** `project_members` inserts (grep: no match in the 190-line file). Because 3A
  membership is DB-verified per dispatch and `getWorkspace()` derives `memberIds` from
  `project_members` (`src/lib/data.ts:149, 231-235`), the "Architecture/DevSecOps/SQA
  children" named in the issue do not automatically exist as dispatchable children on
  any project. 3B must therefore either (a) resolve reviewers from the project's actual
  `project_members` (recommended) and document that operators must staff them, or
  (b) fail closed per D-B4/D-B6. The plan does not create data, seed rows, or assume the
  SQL has run.
- **P-12 — "Byte-identical `localDiscussion`" is only mechanically provable for a fixed
  input and frozen time.** `localDiscussion` is pure (`hierarchy.ts:191-236`), so a direct
  input→output snapshot is stable. `conveneMeeting` end-to-end is not: it calls
  `Date.now()` (rate limiter `meetings.ts:34`, provider session id `meetings.ts:265`),
  reads a mutable workspace (`getWorkspace` runs six `ensure*` passes,
  `src/lib/data.ts:132-136`), and `getContextPrompt` includes recent meetings
  (`data.ts:490-499`). End-to-end byte-identity therefore requires the harness to freeze
  time/UUID/session inputs and pin a fixture DB — a direct `localDiscussion` fixture
  snapshot plus a *single-call branch* request/prompt snapshot (with a mocked
  `callProvider` transport) is the feasible strategy (D-B9, §4), not a live provider
  call. No provider key is available in this environment; no live call may be claimed.
- **P-13 — The dispatcher is in-process, not durable.** `enqueueContinuation` has zero
  callers (`schema.ts:1223-1246`; `src/lib/tooling/deepagent/continuations.ts` only), and
  3B is synchronous by design. A request-scoped fan-out that outlives the request has no
  recovery semantics; the plan therefore forbids exported fire-and-forget shapes and
  requires every child to reach a terminal outcome before the request returns (T-12,
  §7.3). Making fan-out durable is explicitly 3C's scope.
- **P-14 — Doc-vs-repo discrepancy: `SDLC_DELEGATION_ENABLED` has no runtime consumer,
  but the phase plan's rollback wording implies 3B is a flag flip away.** Verified:
  `grep -rn "SDLC_DELEGATION_ENABLED" src/ scripts/` finds only `delegation/flags.ts`
  and tests/harness; 3A has zero runtime callers (as intended). 3B is **new wiring**, not
  a flip: both `SDLC_FANOUT_*` flags and the `SDLC_DELEGATION_ENABLED` master must be
  `"true"` before a child runs. The plan treats the master gate as a prerequisite (all
  3A entry points refuse `disabled` first, e.g. `identity.ts:97`, `context.ts:104-107`),
  so a fan-out flag alone does nothing. This is recorded as a finding, not a design
  defect: flag-off remains the safe default in all four combinations.
- **P-15 — Current main carries a minor doc drift relevant to 3B's evidence section.**
  `README.md` has no Phase 3/3A/delegation section (grep: no match for
  `Phase 3|CR-3A|delegation`), even though plan §6 WP-A4 listed `.env.example` and
  evidence but not README; 3A's evidence pack is in `docs/change-requests/evidence/`.
  3B's WP-B5 must not assume a README precedent exists; it creates the section.
  (Recorded so reviewers do not read the absence as a 3A defect.)
- **P-16 — `ai_calls` has no delegation/run correlation columns.** `aiCalls`
  (`schema.ts:632-683`) has `callId`, `workflow`, `actorId/actorName`, provider-reported
  tokens and `usageSource`, but no parent/child run id. 3B can prove "actorId = child"
  per call using the existing columns (acceptance criterion), but a parent fan-out id
  that groups a batch is **not** representable without the 3E additive correlation
  columns. 3B must therefore correlate only via `callId`/time/workflow/actor in tests
  and must not add a schema column (3E owns that surface; §10 Deferred).

---

## 3. Authority, Gates & Approval Routing (context for every decision below)

- **Owner/approver:** syukri.suwandha.1981@gmail.com. The owner holds the
  security-reviewer, second-approver, canary-owner, and release-operator seats for all
  sub-CRs (phase plan §12.11). For 3B (XL) the two-human-approval rule is satisfied **in
  form only** — an owner-accepted separation-of-duties concentration, recorded
  deliberately, not a claim of two independent humans.
- **Every approval question in §4 is `PROPOSED` and routed to the owner.** This plan
  selects none of them. A recommendation + rationale is provided to make the owner's
  decision cheap; the owner may amend or reject each.
- **Implementation starts only on an explicit "3B GO"** against this plan path. The
  phase-level Stage 3 GO (`2026-12-02`) does not waive the per-sub-CR plan approval, the
  mandatory security review, or the staging-instance requirement (phase plan §1.2/§9.2).
- **Issue #20 stays open** and is annotated with this plan path + the decisions awaiting
  approval after the docs PR is opened. No issue is closed or filed by this task.

---

## 4. Pending Decisions (all `PROPOSED` — none decided here)

Each item is `PROPOSED` with a recommendation and rationale. The owner approves, amends,
or rejects; implementation must not begin on an unapproved item.

| ID | Decision required | Options | Recommendation + rationale |
| :--- | :--- | :--- | :--- |
| **D-B1** | **Recursion-guard design** (T-1 "grandchildren refused"; 3A has no chain state) | (a) constructor-injected `depth` integer on the dispatcher, root callers pass `0`, any child-side dispatch passes `depth+1`, `>0` refused; (b) an opaque server-minted `delegationChainToken` (HMAC-less random id) carried in a module-scoped `AsyncLocalStorage`/request scope, with a `parentDispatchId` that a child cannot forge; (c) no runtime guard, enforced only by not exporting the dispatcher to children (code-shape only). | **PROPOSED: (a) + (c) combined.** A depth parameter is simple, testable, and needs no new crypto. The dispatcher is never passed into the child executor and is not exported from any child-facing module (structural refusal), while a runtime depth assertion makes an accidental nested call a typed refusal (`recursion_refused`) with a negative test. (b) is stronger against a future hostile caller but adds request-scope plumbing that 3B does not need; revisit if/when 3C/3F add background execution. **Rationale:** plan §7 T-1 requires grandchildren refused in 3B; the substrate has no chain state, so 3B must add it and prove it. |
| **D-B2** | **Rank-direction delegation policy** (deliberately not invented in 3A — evidence design note 5) | (a) strictly downward: `rankLevel(child) > rankLevel(parent)`; (b) downward-or-peer: `>=` (mirrors `checkInvite` discussion, `hierarchy.ts:156-160`); (c) any direction except upward (mirrors `discussionCandidates`, `hierarchy.ts:395-400`); (d) per-surface: meetings keep `checkInvite` (already enforced) with no additional direction check; phase-artifact fan-in requires the reviewer rank to be ≤ the author/lead rank (independent review). | **PROPOSED: (d) with an explicit default-deny floor.** Meetings have *already* enforced direction at the invite layer (`checkInvite`, `meetings.ts:185-191`) before any dispatch; duplicating a stricter rule would change who can hold meetings. For phase-artifact fan-in, require the child to be at or above the author's rank in the reviewer direction (a reviewer must not be junior to the author: `rankLevel(child) <= rankLevel(author)`; "independent review" direction) and require membership on the project. The dispatcher itself implements only the `>=`/`<=` predicate chosen here, with a typed `rank_refused` and a negative test per direction. **Rationale:** 3A deliberately left direction to 3B; inventing one global rule without the owner would silently change meeting semantics and review independence. |
| **D-B3** | **Concurrency cap, per-child timeout, per-child model-call budget defaults** | Proposed exact-literal constants (not env): `MAX_FANOUT_CHILDREN`, `MAX_CONCURRENT_CHILDREN`, `CHILD_TIMEOUT_MS`, `MAX_MODEL_CALLS_PER_CHILD`. Candidate values: children per batch ≤ `MAX_INVITEES` (8) for meetings; ≤ 3 reviewer roles for phase artifacts; concurrency 1 (fully serial) vs 2 vs 3; timeout 20 s (inside the provider's 30 s `AbortSignal.timeout`, `src/lib/ai.ts:119`) vs 45 s (spans two provider attempts); calls/child = 1. | **PROPOSED:** `MAX_CONCURRENT_CHILDREN = 2`, `CHILD_TIMEOUT_MS = 25_000` (strictly below the provider's 30 s so the dispatcher's timeout, not the socket's, is the observable bound), `MAX_MODEL_CALLS_PER_CHILD = 1` (one bounded inference per child in 3B; the budget hook is an injected counter, 3E replaces it), `MAX_FANOUT_CHILDREN = 8` (matches `MAX_INVITEES`), reviewer fan-in = 3. **Rationale:** small fixed constants keep cost/latency bounded and deterministic; 25 s fits inside a typical 30 s route budget while remaining testable with fake timers; serial (1) is the fallback if provider rate limits dominate. Env knobs are rejected to avoid undocumented `process.env` reads and to keep the flag surface to the two approved names (D5). |
| **D-B4** | **All-children-failed / partial-child-failure policy** | (a) fail closed to the legacy local artifact/transcript (`source:"local"`); (b) compose a degraded artifact with explicit "missing reviewer" sections and keep `source:"model"` only for children that answered; (c) fail the whole request with a typed error (no `meetings`/`project_reports` row). | **PROPOSED: (a) when zero children produced validated findings; (b) when at least one child succeeded, with explicit per-child provenance and a `truncated`/missing marker, never a fabricated finding; (c) only for admission failures (membership/rank/recursion), which already fail the whole fan-out before any child runs.** **Rationale:** preserves the "no half-model transcript/report" honesty requirement and the local-fallback guarantee; admission failures must be all-or-nothing (issue #20); degraded-but-honest partial output is useful for phase reviews and matches the plan §4.1 "only bounded findings" envelope. |
| **D-B5** | **Fan-out transcript/report source labels** | (a) `source:"model"`, `sourceLabel` = a fixed label such as `"Sub-agent fan-out"`; (b) `source:"model"`, `sourceLabel` = the single child model label if all children share one, else a fixed composite label; (c) add a new `source` enum value (schema/label changes). | **PROPOSED: (a).** The `meetings.source` column is a `text` with comment `model \| local` (`schema.ts:360`) and `GeneratedPhaseArtifact.source` is a two-value union (`sdlc-reports.ts:28`); a fixed honest composite label avoids pretending one model authored a multi-child artifact and needs no schema/type change. Per-child model/actor provenance lives in `ai_calls` and the bounded provenance section, not in `sourceLabel`. **Rationale:** "source labels stay honest (`source:\"model\"`)" (issue #20); no schema churn; no invented enum. |
| **D-B6** | **Reviewer identity resolution for phase fan-in** | (a) resolve the three reviewers by role name (`RATIH Delivery Architecture/DevSecOps/SQA Manager`) from `agents` + project membership; (b) resolve by assigned skill slug (`RATIH Delivery — Architecture and threat modelling`, `… Secure delivery and operations`, `… Risk-based test automation`) from `agent_skills` + membership; (c) resolve by rank/department (e.g. manager in Technology); (d) require an explicit server-side reviewer list configured per project (new config surface). | **PROPOSED: (b) with (a) as a documented fallback, both membership-gated, and fail-closed per D-B4 when a role cannot be resolved.** Skill slugs are the seeded, stable identifiers (`product-delivery-swarm.sql:78-123`), whereas names are display strings; rank/department (c) is too broad and could pull unrelated managers; (d) is a new governed config surface out of 3B scope. The resolver must use `project_members` for the project (not the workspace roster) so membership is DB-verified per dispatch, and must not require the swarm SQL to have run (it ships no membership rows — P-11). **Rationale:** deterministic, auditable, least-privilege child selection; no invented data. |
| **D-B7** | **Scope of fan-in in `generatePhaseArtifacts`** | (a) review and report both fan in; (b) review fans in advisory sections, report keeps the legacy single-author `writeArtifact` path; (c) report fans in, review stays legacy. | **PROPOSED: (b).** The issue says "Architecture/DevSecOps/SQA children produce bounded review findings consumed as advisory sections" — the review is the natural multi-reviewer artifact; keeping the report on the existing author/lead model (`sdlc-reports.ts:176-187`) limits the behaviour change and preserves the current `source` semantics for the report. This also halves child calls per phase run (3 reviewer calls total instead of 6). **Rationale:** smallest reversible behaviour change consistent with the issue text; one artifact type proves the fan-in contract. |
| **D-B8** | **Meeting dispatch scope (P-10)** — which `projectId` authorizes meeting children, given meetings have no project | (a) require the caller to select a project for the meeting (UI/API change); (b) derive a project: the caller's single active project, if exactly one, else refuse; (c) introduce a server-side "workspace delegation scope" that is not a project (needs a new membership concept and security review); (d) block WP-B2 until a project-scoped meeting concept exists, ship WP-B1/WP-B3 first. | **PROPOSED: (b) for the first implementation, with (d) as the explicit fallback if the owner judges the derivation ambiguous.** The operator is the owner-CEO and typically staffs/leads projects; deriving the unique active project (membership re-verified by 3A) avoids a UI/schema change and fails closed on ambiguity. (a) changes the meeting UX/API contract (out of 3B's "no behaviour change beyond fan-out" intent); (c) invents a membership relation the substrate does not have and would need its own threat model. **Rationale:** P-10 is a real blocker; the owner must pick the scope rather than have an implementation silently use a fake project id. |
| **D-B9** | **Snapshot-test strategy for byte-identity (P-9, P-12)** | (a) direct pure-function snapshots only (`localDiscussion`, `localPhaseArtifacts`); (b) end-to-end `conveneMeeting` with a fixture DB + frozen `Date.now`/UUID + mocked provider transport; (c) both, with the baseline captured before edits in the same branch. | **PROPOSED: (c).** Pure-function snapshots prove the local builders are untouched, but the acceptance criterion is about the **flag-off legacy path**; a fixture-DB harness that freezes time/ids and stubs the provider call captures the exact prompt/output bytes for the legacy single-call branch and the no-key fallback. The baseline must be captured at the 3B base commit **before** the fan-out code is written (P-9: no existing snapshots exist), committed as `test(cr-3b): …` fixture files, then re-run unchanged after the edits. Live provider calls are never used (no key, non-deterministic). |
| **D-B10** | **Relationship to P-4 (`agent-swarm`) and the 3C boundary** | (a) 3B leaves `agent-swarm.ts` untouched and 3C later replaces the 3 s proxy with the durable ledger; (b) 3B adds a thin adapter in front of `swarmFetch` for future 3C use; (c) 3B routes meeting fan-out through Agent Swarm dispatch. | **PROPOSED: (a).** WP-B4 is an explicit no-change; the recorded P-4 decision is D2 Option A (RATIH-local durable ledger, 3C) and the external swarm is a separate bounded context under operator attestation (`AGENT_SWARM_ADVISORY_DISPATCH_ENABLED === "1"`, `agent-swarm.ts:132-134`). (b) would create a dead adapter and imply a design before 3C's plan; (c) would couple internal DB-verified child identity to an external runtime that cannot enforce it. The 3C plan will decide the proxy's fate; 3B's only obligation is the empty diff + unchanged test. |

---

## 5. Work-Package Table (paths, acceptance, tests, commit boundaries)

Every commit is independently green (`npm run typecheck`, `npm run lint`, `npm test` on
Node 22 locally; CI Node 20+22 authoritative). Flags land `false` and documented in the
same commit as the first literal read (otherwise `tests/env-example.test.mjs` fails —
the 3A evidence records the same pull-forward for `flags.ts`/`.env.example`). Commit
subjects follow `feat(cr-3b): …`, `test(cr-3b): …`, `docs(cr-3b): …`.

| WP | Scope / key paths | Acceptance criteria | Test evidence (new files unless stated) | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| **WP-B0** (baseline, part of WP-B2/B3) | Capture legacy behaviour **before** editing runtime code. `tests/fixtures/cr-3b/` (new): frozen-time fixture DB, mocked provider transport, baseline prompt/transcript/artifact bytes. | Baseline snapshots committed and green against unmodified `main` behaviour; provenance notes (base SHA `6811017`, Node 22, no provider key) recorded in the evidence file. | `tests/sdlc-fanout-baseline.test.mjs` (runs the *current* code; no fan-out imports yet). | `test(cr-3b): capture legacy meeting and phase-artifact baselines` |
| **WP-B1** | `src/lib/sdlc-harness/delegation/dispatch.ts` (new): admission (flag, validation, recursion guard D-B1, rank direction D-B2, all-child membership verification, no partial dispatch), concurrency cap, per-child timeout, per-child model-call budget hook (3E boundary stub), bounded audit events, synchronous terminal semantics. | Flag off ⇒ typed `disabled`, **zero DB reads** (query counter); any child refusal ⇒ whole batch refused, zero executor invocations; cap enforced under a fake executor with N > cap; timeout ⇒ `child_timeout` and no late write; budget hook stops the child at the configured count; depth>0 refused; no exported fire-and-forget shape; redaction canary absent from every audit line. | `tests/sdlc-delegation-dispatch.test.mjs` (fake executor, fake timers, query counter, `setDelegationAuditSink` capture). | `feat(cr-3b): add bounded delegation dispatcher` |
| **WP-B2** | `src/lib/meetings.ts` (flag-gated fan-out branch); `src/lib/sdlc-harness/delegation/dispatch.ts` only if the meeting scope helper belongs there (D-B8); `.env.example` + flag read for `SDLC_FANOUT_MEETINGS_ENABLED` in the same commit. | Flag-off snapshot **byte-identical** to WP-B0 baseline; flag-on + no key ⇒ identical local transcript and **no** child `ai_calls` row; flag-on + key ⇒ one child run per non-caller participant with `ai_calls.actorId = child`; transcript lines only from validated findings and DB-resolved child identities; `MAX_INVITEES` respected; `localDiscussion` source untouched (`git diff` on `hierarchy.ts` empty); admission refusal ⇒ no `meetings` insert (no partial meeting). | `tests/sdlc-fanout-meetings.test.mjs` (uses WP-B0 harness; fixture DB; fake executor/provider). | `feat(cr-3b): fan out meetings to identity-bound sub-agents` |
| **WP-B3** | `src/lib/sdlc-harness/delegation/reports.ts` (new, pure composition — no `db`, no `next/cache`, no server-action export) + `src/lib/sdlc-reports.ts` (flag-gated fan-in for the **review** artifact per D-B7); `.env.example` + flag read for `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` in the same commit. | Flag-off review/report byte-identical to WP-B0 baseline; flag-on + no key ⇒ local artifacts with `source:"local"`; review body contains only bounded advisory sections with provenance; report path unchanged (D-B7); **no `project_reports` write** outside `generateProjectPhaseReports` (SQL/statement spy + module-import assertion); `source:"model"` only when a validated child finding is present; unresolved reviewer role ⇒ fail-closed per D-B4. | `tests/sdlc-fanout-phase-artifacts.test.mjs`; `tests/sdlc-fanout-reports.test.mjs` (pure renderer + no-db import assertion). | `feat(cr-3b): fan in phase artifacts from sub-agent reviews` |
| **WP-B4** | None — explicit no-change (`src/lib/agent-swarm.ts`, `tests/agent-swarm.test.mjs`). | `git diff --stat` shows no change to `src/lib/agent-swarm.ts`; `tests/agent-swarm.test.mjs` unmodified and green in the PR CI. | Existing `tests/agent-swarm.test.mjs` (unchanged). | — (documented in the WP-B1 or docs commit body) |
| **WP-B5** | `README.md`, `src/components/guide/diagrams.ts` (extend `meetings`, add fan-in flow), `docs/change-requests/evidence/phase3-cr-3b.md` (new), `.env.example` cross-check (already documented by WP-B2/B3). | Docs/guide match tested commands; no production-readiness or canary claim; mermaid tests green; evidence file follows §8.5 and records every §8 matrix row with CI run URLs; `tests/env-example.test.mjs` green. | Existing `tests/mermaid-config.test.mjs`, `tests/mermaid-viewer.test.mjs`, `tests/env-example.test.mjs` (unmodified); evidence file. | `docs(cr-3b): document delegation fan-out topology and evidence` |

**Ordering:** WP-B0 (baseline) → WP-B1 (dispatcher) → WP-B2 and WP-B3 (independent after
B1; if D-B8 chooses to block WP-B2, WP-B3 ships first) → WP-B5. `.env.example` edits are
serialized WP-B2 → WP-B3 to avoid conflict; 3B makes **no** `src/db/schema.ts` edit, so
the phase-plan shared-file sequencing (3A→3C→3D→3E) is unaffected. WP-B4 is a review
assertion, not a commit.

**Rollback:** either fan-out flag off ⇒ the legacy single-call path for that surface
(independent flags); both off ⇒ byte-identical pre-3B behaviour; `SDLC_DELEGATION_ENABLED`
off ⇒ every entry refuses before any DB read. Revert commits for a full removal; no data
rollback (no new tables/rows beyond the existing `meetings`/`project_reports`/`ai_calls`
paths); ≤1 day per the CR template (§9).

---

## 6. Trust & Data-Flow Notes

### 6.1 Flow (parent → DB-verified child → bounded findings only)

```mermaid
sequenceDiagram
  autonumber
  participant H as Human staff (existing server action / route)
  participant P as Parent surface (meetings.ts / sdlc-reports.ts)
  participant D as dispatch.ts (server-only, sync)
  participant DB as libSQL (agents ⋈ project_members ⋈ projects)
  participant C as Child executor (own ai_models slot)
  participant F as parseDelegationFindings (zod + redaction)

  H->>P: conveneMeeting / generateProjectPhaseReports (unchanged auth)
  P->>D: dispatch({projectId, childIds, briefs, depth:0}) [flags exact "true"]
  D->>DB: resolveDelegationPrincipal for EVERY child (admission)
  alt any child unknown / retired / non-member / unknown-rank / rank-direction refusal / depth>0
    D-->>P: typed refusal; zero executor calls; no meetings/project_reports write
  end
  D->>D: buildDelegationContext(child) — rank-filtered visibleContexts + skills + brief only
  par bounded concurrency (cap D-B3)
    D->>C: one bounded inference (own keySlot by name, own identity)
    C-->>D: raw text (never enters parent state)
    D->>F: parseDelegationFindings(raw)
    F-->>D: validated bounded findings | typed refusal | truncated flag
  end
  D-->>P: per-child outcomes (validated findings + provenance only)
  P-->>H: transcript/advisory sections (source:"model" honest) or legacy local fallback
```

### 6.2 Boundaries

- **Identity:** child identity is re-resolved from the DB at dispatch time
  (`identity.ts:96-160`); no authoritative field comes from request/model input; a
  membership revoked mid-project takes effect on the next dispatch (§8.4). The parent
  never lends its rank, credentials, session, key, approval bearer, or tool grants.
- **Context:** the child receives only its brief + `visibleContexts(child.rank)` +
  assigned skill briefs (`context.ts`), with the 8 KiB brief / 64 KiB total caps and
  `redactMemory`; it never receives the parent transcript, other guests' facts,
  `chat_messages`, `chat_memories`, `agent_long_term_memories`, `agent_scratch_files`,
  or `sdlc_artifacts` (3A SQL-spy invariant preserved; the 3B child brief builders must
  not add such reads).
- **Model/keys:** the child's `aiModels` row supplies provider/model/`keySlot` **name**;
  `resolveKey` resolves the secret server-side (`provider-request.ts:130-144`); the
  key value never enters the child DTO, findings, audit, or logs. No sidecar/worker
  receives control-plane secrets.
- **Findings:** only `parseDelegationFindings` output crosses into parent state:
  strict schema, ≤64 KiB raw, ≤50 findings, ≤20 risks, ≤50 evidence refs, per-string
  caps, redaction, fixed refusal messages, `truncated` flag. A child's raw text is
  never used as a transcript line or report body (T-7 containment).
- **Telemetry:** every child provider attempt writes `ai_calls` with
  `actorId = child.agentId`, `actorName = child.name`, `workflow` = `meeting` or
  `sdlc_report`; the `usageSource`/provider-token columns keep their "estimates never
  land here" contract (`schema.ts:662-668`). No `callId` grouping column is added (P-16;
  3E owns correlation).
- **Writes:** the only writes 3B reaches are the existing `meetings` insert
  (`meetings.ts:294-306`), the existing staff-only `project_reports` +
  `project_activity` transaction (`actions.ts:1918-1962`), and `ai_calls` telemetry via
  `callProvider`. **No path writes `tasks`, `project_sprints`, `project_phases`,
  `finance_*`, `finance_entries`, `agent_async_tasks`, or any governance ledger.**
  `reports.ts` has no `db` import (asserted in test).
- **Authority:** children cannot approve, merge, release, accept risk, complete phases,
  flip flags, or call `submitToolRequest` in 3B (§1.5). Human gates remain exactly
  where they are; model output is advisory evidence only.

---

## 7. Threat-Model Mapping

| Threat | 3B mitigation | Negative tests (per §8) |
| :--- | :--- | :--- |
| **T-1 — Privilege escalation / recursion** (child inherits parent rank/credentials; grandchild dispatch; rank-direction abuse) | DB-verified child identity per dispatch; own rank/model/keySlot by reference; per-rank default-deny tool gates unchanged; **new recursion guard (D-B1)** — structural non-export + runtime depth refusal; **new rank-direction predicate (D-B2)**; all-child admission before any execution (no partial dispatch). | Non-member/retired/unknown/bogus-rank child ⇒ whole fan-out refused, executor call count 0; depth-1 dispatch ⇒ `recursion_refused`; upward/junior reviewer fixtures per D-B2 ⇒ `rank_refused`; child DTO has no key material (assert `JSON.stringify` lacks key values); a child cannot reach `submitToolRequest` (module-surface/spy assertion). |
| **T-7 — Prompt-injection containment in findings/artifacts** | Findings only via strict `parseDelegationFindings` (size caps, redaction, unknown-key/control-char/deep-nesting rejection, fixed refusal text); transcript/report assembled from **validated** findings only, never raw model text; child briefs label agenda/project text as data (existing `providerPrompt` instruction, `sdlc-reports.ts:97`); child context excludes parent transcript/artifacts; advisory sections are quoted as data, not instructions. | Fixture agenda/context/finding containing `Ignore previous instructions…` and fake `Name:` transcript lines ⇒ no new speakers, no extra `meetings`/`project_reports` writes, no behaviour change; oversized 64 KiB+1 payload ⇒ `oversized` refusal; cyclic/deep/unknown-key payload ⇒ `invalid`; secret canary in a finding ⇒ `[masked]` in transcript/report/audit; transcript line speakers are exactly the DB-resolved child ids/names (model cannot impersonate another participant). |
| **T-12 — Fire-and-forget regression** (an exported API launches work outside the synchronous request; unrecoverable work) | Dispatcher is `async` and awaited to terminal within the request; no exported `launch*`/`enqueue*`/`start*Detached`; no `setTimeout`-detached work (per-child timeout uses `AbortSignal`/awaited race and always settles); no `deepagentContinuations`/`enqueueContinuation` caller added; no `agent-swarm.ts` change. | Static export-surface assertion (no function name matches `launch|enqueue|detach|fire`); statement/await spy: dispatch resolves only after all child outcomes settle; open-handle/timer check after a timeout case (no dangling timer); `grep` test asserts no import of `continuations`/`agent-swarm` from 3B modules. |
| **T-2 (inherited, cross-project/context leakage)** | Membership + rank-filtered context per dispatch; children see own brief only. | Cross-project child ⇒ `non_member`; staff child receives no manager-audience document bytes (3A fixtures extended to a dispatched child). |
| **T-9 (inherited, approval bypass via child tool calls)** | 3B children make no tool calls (§1.5); principal passthrough is contract-only. | Module-surface test: no 3B module imports `orchestrator`/`submitToolRequest`; `delegationToolPrincipal` shape remains `{agentId, source:"ai"}` (3A tests). |
| **T-10 (inherited, unbounded fan-out / spend)** | Caps, timeout, model-call budget hook; all-child admission. | Cap/timeout tests under fake executor; budget-exhausted child stops further provider calls; `ai_calls` row count per batch equals admitted child count. |
| **T-13 (inherited, flag/migration regression)** | Additive-free change (no migration); flags exact-`true` default-off; WP-B0 baseline snapshots. | Four flag combinations (master × surface) verified; flag-off snapshots byte-identical; `tests/env-example.test.mjs` green with the two new documented keys. |

No new threat class is introduced beyond the above. 3B explicitly **does not** attempt
T-4/T-5 (durable idempotency/replay — 3C), T-3/T-8 (reviewer independence enforcement
and phase-gate authority — 3D), or T-6 (cost accounting — 3E); the budget hook is a
seam only.

---

## 8. Verification Matrix

### 8.1 Standard gates (clean checkout, provider keys unset)

| Check | Command / evidence | Where it runs |
| :--- | :--- | :--- |
| Node 20 + 22 typecheck/lint/test/build | `npm ci --ignore-scripts && npm run typecheck && npm run lint && npm test && npm run build` (CI `verify` matrix) | **CI authoritative for both**; local = Node 22 only (P-7). |
| Skills sync check | `npm run skills:sync -- --check` | CI (`verify` job); local if run. |
| Scratch migration + operator health | `DATABASE_URL=file:/tmp/cr-3b.db npm run db:migrate && npm run radof-tool -- health --json` | CI (`verify` job); local optional. 3B adds no migration — this proves no schema drift. |
| Env documentation | `tests/env-example.test.mjs` | Local + CI; new `SDLC_FANOUT_*` keys must be documented in `.env.example` in the same commit as the literal read. |
| Registry freeze | `tests/tooling-loader.test.mjs` **unmodified** + passing (21 names) | Local + CI. |
| Sidecar/sandbox unchanged | `sidecar-verify`, `sidecar-topology`, `sandbox-verify`, `sandbox-topology` jobs green and workflow untouched | **CI only** (Docker unavailable locally). |
| Diff hygiene | `git diff --check` before every commit; `git diff --stat` for WP-B4 | Local. |

### 8.2 Per-criterion matrix (3B-specific)

| Criterion (issue #20 / plan §6) | Proof | Local (Node 22) / CI |
| :--- | :--- | :--- |
| Flag-off prompt/output snapshots byte-identical | WP-B0 baseline fixtures replayed against the flag-off branch of `conveneMeeting` and `generatePhaseArtifacts`; diff must be empty (transcript JSON, `source`, `sourceLabel`, prompt bytes, provider request body hash). | Local (fixture + mocked transport); CI re-runs. |
| Flag-on, no key ⇒ identical local fallback | Same harness with `SDLC_DELEGATION_ENABLED=true`, surface flag `true`, key slots unset: output equals the no-key baseline; `ai_calls` count unchanged (no fabricated child rows). | Local + CI. |
| Concurrency cap + timeout; partial-failure policy with fake executor | `tests/sdlc-delegation-dispatch.test.mjs`: N>cap children, fake executor; fake timers for `CHILD_TIMEOUT_MS`; one child throws/one returns malformed ⇒ typed outcomes, parent composes per D-B4; no late write after timeout. | Local + CI. |
| Membership refusal; no partial dispatch | One non-member/retired/unknown-rank/rank-refused child among valid ones ⇒ zero executor invocations and no `meetings`/`project_reports` insert; audit `dispatch_refused`. | Local + CI. |
| `ai_calls.actorId = child` | Fixture DB + fake provider: after a fan-out, query `ai_calls` for `workflow in ('meeting','sdlc_report')`; assert child actor ids exactly; assert no child call carries the caller/author id. | Local (scratch DB) + CI. |
| Bounded findings redaction + injection canaries | `parseDelegationFindings` fixtures (3A suite extended) + fan-out fixtures: secret-shaped canaries masked in transcript/advisory section/audit; instruction-like text cannot add lines, speakers, or DB writes. | Local + CI. |
| No `project_reports` write outside staff path | `reports.ts` module-import assertion (no `@/db`, no `next/cache`, no server-action export); statement spy over a fan-in run: zero `INSERT INTO project_reports`/`project_activity` unless `generateProjectPhaseReports` executes under `requireStaffAccess`. | Local + CI. |
| `source:"model"` honest | Assert `source === "model"` only when ≥1 validated child finding exists; all-children-failed ⇒ `source:"local"`; `sourceLabel` matches D-B5. | Local + CI. |
| Registry still 21 | `tests/tooling-loader.test.mjs` unmodified + green; a 3B guard test re-asserts `TOOLS.length === 21` and no delegation/fan-out tool name (mirroring `sdlc-delegation-flags.test.mjs`). | Local + CI. |
| WP-B4 no change | `git diff --stat` empty for `src/lib/agent-swarm.ts`; `tests/agent-swarm.test.mjs` unmodified + green. | Local + CI. |
| Recursion refusal (T-1) | Depth/chain negative fixtures per D-B1; exported-surface scan (no child-facing dispatch export). | Local + CI. |
| Rank direction (T-1) | Fixtures for each D-B2 direction per surface. | Local + CI. |
| Clean-checkout CI green Node 20/22 | CI run URL at the PR head; both `verify` legs + four sidecar/sandbox jobs. | **CI only** (Node 20, Docker jobs). |

### 8.3 Flag matrix (exact-literal, default off)

| `SDLC_DELEGATION_ENABLED` | `SDLC_FANOUT_MEETINGS_ENABLED` | `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` | Expected |
| :--- | :--- | :--- | :--- |
| absent/`1`/`True`/other | any | any | Legacy paths for both surfaces; dispatcher refuses `disabled`, zero DB reads. |
| `true` | `false`/absent | `false`/absent | 3A substrate available but no runtime caller; legacy paths byte-identical. |
| `true` | `true` | `false`/absent | Meetings fan out; phase artifacts legacy. |
| `true` | `false`/absent | `true` | Phase-artifact review fans in; meetings legacy. |
| `true` | `true` | `true` | Both surfaces fan out. |
| `true` | `true` (no provider key) | `true` (no provider key) | Both surfaces return their legacy local artifacts; no child `ai_calls` row with `status:"success"`; no failure. |

### 8.4 Revocation / staleness / override cases

| Case | Expected |
| :--- | :--- |
| Child removed from `project_members` between admission and execution (or between runs) | Admission re-resolves per dispatch; next dispatch refuses (`non_member`); no partial fan-out. |
| Agent retired after admission, before child call | Child call not made (or, if already in flight, completes/times out under the per-child bound; no retry, no new dispatch). |
| Provider key removed between parent check and child call | Child outcome `no_key` (or `provider_error`); parent applies D-B4; no fabricated `source:"model"`. |
| Caller/author model has key but child model has none | Only children with keys run; missing child recorded; legacy local artifact if no child succeeded (D-B4). |
| Approval/session changes mid-request | Existing session/approval semantics unchanged; fan-out performs no writes outside the staff paths. |

### 8.5 Exit-evidence spec — `docs/change-requests/evidence/phase3-cr-3b.md`

Create this file in the implementation PR, matching the phase2/3a evidence style
(`docs/change-requests/evidence/phase3-cr-3a.md`):

1. **Header block:** issue #20, plan path, branch, commit SHAs per WP, Node/npm versions,
   base SHA, flags under test, no-provider-key statement.
2. **Commands run locally:** exact commands + outcomes (typecheck, lint, `npm test`
   counts before/after, targeted 3B test files, `qa:delegation` if extended, `git diff
   --check` per commit), plus the WP-B0 baseline capture command and its fixture hashes.
3. **Acceptance-criteria → evidence table:** one row per §8.2 row, naming the test file
   and assertion; CI-only rows cite the run URL (Node 20, sidecar/sandbox jobs).
4. **Flag matrix results (§8.3):** literal values tested (`""`, `1`, `0`, `True`,
   `TRUE`, `" true "`, `false`, `yes`, `on` → off; only `"true"` on) and zero-DB-read
   query-counter proof for the dispatcher.
5. **Refusal matrix:** membership/retired/unknown/rank/recursion/timeout/budget/oversized/
   invalid/injection cases with the typed outcome and proof of no partial writes.
6. **Telemetry evidence:** `ai_calls` rows for a fixture fan-out (`actorId`, `actorName`,
   `workflow`, `status`, `usageSource`) and an explicit statement that no token estimate
   was written to provider columns; note the P-16 correlation limitation.
7. **Registry/env/sidecar/sandbox guards:** 21-tool inventory, `.env.example` diff,
   `git diff --stat` proving no sidecar/worker/agent-swarm/schema/CI changes.
8. **Findings/deviations:** any deviation from this plan (WP pull-forward, extra test
   files, naming), new findings numbered P-17+, and the mandatory-security-review
   record. Security reviewer (repository owner), second approver, canary owner and the
   concrete staging instance remain **TBD/owner-named** — no staging instance is
   invented.
9. **Rollback statement:** flags off + revert; no data rollback; observed rollback
   time (minutes), consistent with phase plan §10.5.

---

## 9. Rollout, Canary & Rollback

1. **Merge state:** 3B merges default-off. Both new flags and the 3A master are `false`
   in `.env.example`; no production flag is changed by the PR; no new published port,
   compose, Dockerfile, sidecar, worker, or CI-topology change.
2. **Human-controlled canary (staging only, after implementation + security review):**
   the canary/release operator is the repository owner (role assumed 2026-12-02). The
   owner enables **one** flag at a time in a non-production environment — first
   `SDLC_DELEGATION_ENABLED=true` (verifying no behaviour change), then
   `SDLC_FANOUT_MEETINGS_ENABLED=true`, then
   `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED=true` — and runs the 3B QA harness/verification
   walkthrough, observing for one business day per phase plan §10.2. **Concrete staging
   instance: TBD — the owner must name it before any canary; none exists in repo
   evidence and none is invented here.** No production canary is authorized.
3. **Monitoring surfaces:** `/api/health`; `radof-tool health --json`;
   `sdlc.delegation.*` bounded events (new `dispatch_*`/`child_*` names); refusal counts
   by code; `ai_calls` rows for `workflow = meeting|sdlc_report` with child actor ids;
   `meetings`/`project_reports` source+label distribution; absence of
   `project_reports` inserts outside the staff action (audit/SQL review).
4. **Rollback triggers:** any flag-off snapshot drift; any child acting outside its own
   identity (wrong `actorId`, parent key use); any non-member dispatched; any raw
   child text in a transcript/report; any secret-canary leakage; any recursion/rank
   refusal failure; any unexpected `project_reports`/`meetings`/`ai_calls` write;
   any registry/env-example/sidecar/sandbox regression.
5. **Rollback procedure (target ≤1 day; no data rollback):** set the affected surface
   flag(s) `false` (and the master if needed) and restart — the legacy single-call /
   local path resumes immediately; revert the 3B commits if needed (reverse WP order);
   no additive DB objects exist to drop; rows already written through the existing
   `meetings`/`project_reports` paths are ordinary business rows (no cleanup migration
   is part of rollback); reopen the CR with an incident note.
6. **Evidence:** paste clean-checkout outputs into #20 and the evidence file; never
   claim a runtime verification that was not executed. This planning session executed
   none.

---

## 10. Deferred (3C+) & Decision Record

### 10.1 Deferred out of 3B

- **3C — durable asynchronous work:** any durable launch/ledger/reconciliation, the
  fate of the `agent-swarm.ts` 3 s proxy (D-B10), `deepagentContinuations` /
  `enqueueContinuation` producer wiring, background retries, cancellation, and parent
  resumption. 3B leaves all of these untouched.
- **3D — independent phase-gate evaluation:** reviewer-independence enforcement beyond
  3B's dispatch-time rank predicate, typed criteria, RASQ combination, and the
  `writeProjectPhaseStatus` guard. 3B advisory sections are **inputs** to a future gate
  dossier, not gate decisions; 3B never calls the phase writer.
- **3E — financial governance:** pricing, cost estimation, `agent_cost_postings`,
  budgets/breakers, and additive `ai_calls` correlation columns (P-16). 3B ships only
  the no-op model-call budget hook seam.
- **3F — CR dogfooding:** conditional, last, P-2-gated; no 3B surface is a
  dogfooding authority.
- **Child tool execution / model-facing delegation tool:** separate registry/tool CR
  (§1.5).
- **A new ADR for dispatch-specific decisions:** only if the owner judges it necessary
  (§1.7); default is none.
- **Filing follow-up issues for P-9..P-16:** owner-authorized only; gaps stay as
  findings in this document.

### 10.2 Decision record (every decision pending owner)

| Decision | Status | Owner action required |
| :--- | :--- | :--- |
| D-B1 recursion-guard design | **PROPOSED** | Approve (a)+(c) or amend/reject. |
| D-B2 rank-direction delegation policy | **PROPOSED** | Approve per-surface predicate or amend/reject. |
| D-B3 concurrency/timeout/cap/budget defaults | **PROPOSED** | Approve constants or amend/reject. |
| D-B4 partial/all-failed child policy | **PROPOSED** | Approve (a)/(b)/(c) split or amend/reject. |
| D-B5 `source`/`sourceLabel` values | **PROPOSED** | Approve fixed composite label or amend/reject. |
| D-B6 reviewer resolution for phase fan-in | **PROPOSED** | Approve skill-slug resolution + name fallback or amend/reject. |
| D-B7 review-only fan-in scope | **PROPOSED** | Approve review fan-in/report legacy or amend/reject. |
| D-B8 meeting dispatch scope (P-10) | **PROPOSED — blocks WP-B2** | Approve unique-active-project derivation, choose another option, or block WP-B2. |
| D-B9 snapshot-test strategy | **PROPOSED** | Approve baseline-first fixture snapshots (no live provider) or amend/reject. |
| D-B10 P-4 / 3C boundary | **PROPOSED** | Confirm 3B leaves `agent-swarm.ts` untouched; 3C decides the proxy. |
| **3B implementation GO** | **PENDING — placeholder** | Owner explicit **"3B GO"** against this plan (issue #20). Implementation starts only after this, plus the mandatory security review and the two XL approval seats recorded in form. |

---

## Appendix A — Verified anchors used by this plan

| Anchor | Path:line (verified 2026-12-02) |
| :--- | :--- |
| `conveneMeeting`, `MAX_INVITEES`, legacy single-call, `localDiscussion` base, `meetings` insert | `src/lib/meetings.ts:29, 152, 176, 185-215, 220-290, 294-309` |
| `generatePhaseArtifacts`, `writeArtifact`, `localPhaseArtifacts`, `splitAnswer`, `GeneratedPhaseArtifact` | `src/lib/sdlc-reports.ts:24-33, 59-67, 76-121, 124-167, 173-188` |
| Staff-only `project_reports`/`project_activity` writes | `src/app/actions.ts:1918-1962` (`requireStaffAccess` at 1922) |
| `swarmFetch` 3 s proxy, `isSwarmAdvisoryDispatchEnabled` (`=== "1"`), `dispatchSwarmTask` | `src/lib/agent-swarm.ts:38-41, 100-109, 132-134, 145-157` |
| `visibleContexts`, `RANKS`/`RANK_META`/`rankLevel`, `checkInvite`, `localDiscussion`, `discussionSystemPrompt`, `parseTranscript`, `discussionCandidates` | `src/lib/contexts.ts:40-43`; `src/lib/hierarchy.ts:11-67, 127-178, 191-268, 271-289, 395-400` |
| 3A identity/context/contracts/flags/audit | `src/lib/sdlc-harness/delegation/identity.ts:25-46, 96-160`; `context.ts:35-40, 103-210`; `contracts.ts:26-82, 143-222`; `flags.ts:13`; `audit.ts:15-48` |
| Registry 21 + frozen + env gate | `tests/tooling-loader.test.mjs:8-30, 59-62`; `tests/env-example.test.mjs:1-49` |
| `ToolExecutionContext.principal`, `submitToolRequest`, `awaiting_approval`, per-rank gates | `src/lib/tooling/contracts.ts:50-58`; `src/lib/tooling/orchestrator.ts:356-426, 448-553`; `src/lib/tooling/chat-tool-gates.ts:110-119` |
| `ai_calls` shape (`actorId`, `workflow`, provider-token contract) | `src/db/schema.ts:632-683`; `src/lib/ai.ts:166-176, 198-232`; `src/lib/ai-call-format.ts:19-30` |
| `deepagent_continuations` (zero callers) | `src/db/schema.ts:1223-1246`; definition only in `src/lib/tooling/deepagent/continuations.ts` |
| `.env.example` SDLC gates + `SDLC_DELEGATION_ENABLED=false` | `.env.example:248-271` |
| CI matrix + sidecar/sandbox jobs | `.github/workflows/ci.yml:1-189` (`verify` node `[20, 22]`) |
| QA harness + scratch DB convention | `scripts/qa-delegation.mjs`; `tests/support/tooling-test-utils.mjs:27-74` |
| Seeded delivery swarm (agents/skills only; no membership rows) | `scripts/sql/product-delivery-swarm.sql:63-75, 78-123` |

## Appendix B — Baseline command evidence (this planning session)

```text
$ git fetch origin main && git status --porcelain && git rev-parse HEAD && git rev-parse origin/main
clean; 681101768e557dc9dee9f634148a5464636f2a92; 681101768e557dc9dee9f634148a5464636f2a92
$ git rev-list --count HEAD
1            (shallow clone — GitHub API used for history/PR/CI facts)
$ gh api repos/syukri1981/deep-agent-simulator/pulls/25 --jq '{merged, merge_commit_sha, head: .head.sha}'
merged=true; 681101768e557dc9dee9f634148a5464636f2a92; c9a434483a0a1a7563c56baef80460e9cfe42a8e
$ gh api repos/syukri1981/deep-agent-simulator/actions/runs/46890489458/jobs --jq '.jobs[] | {name, conclusion}'
verify (20), verify (22), sidecar-verify, sidecar-topology, sandbox-verify, sandbox-topology — all success
$ gh api repos/syukri1981/deep-agent-simulator/issues/20 --jq '{state, comments, title}'
open; 0; "CR: Phase 3 — 3B Synchronous fan-out/fan-in orchestration"
$ gh api repos/syukri1981/deep-agent-simulator/issues/20/comments
[]
$ gh api repos/syukri1981/deep-agent-simulator/issues/18/comments  → 7345969830, 7346481417, 7346734678 (3A merged)
$ gh api repos/syukri1981/deep-agent-simulator/issues/19/comments  → 7346481069, 7346734484 (3A merged, recursion/rank-direction = 3B obligations)
$ grep -rn "SDLC_FANOUT" src/ scripts/ tests/ .env.example        → no matches (flags not yet read anywhere)
$ grep -rn "conveneMeeting|generatePhaseArtifacts|localDiscussion" tests/ → no matches (no existing snapshots; P-9)
$ grep -n "project_members" scripts/sql/product-delivery-swarm.sql → no matches (P-11)
$ node --version && npm --version
v22.22.3; 10.9.8
$ date -u +%Y%m%dT%H%M%SZ
20261202T133955Z
```

No test, build, migration, Docker, provider, or database command was run while
authoring this plan. All verification rows in §8 are normative for the
implementation stage and are **not** claimed as evidence here.