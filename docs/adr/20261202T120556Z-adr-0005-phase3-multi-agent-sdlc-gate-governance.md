# ADR-0005: Phase 3 — Multi-Agent SDLC & Gate Governance

```text
Version:    20261202T120556Z
Status:     draft — plan §12 decisions recorded (Amendment 2); plan/CR approval (Stage 3 GO) still awaiting explicit owner sign-off · CONDITIONAL on remaining prerequisites (plan §2.5); no implementation is authorized
Amendment:  pre-commit revisions 2026-12-02 UTC — (1) recorded owner-confirmed human-approval routing; (2) recorded owner assumption of the human role seats and the owner-delegated decisions (plan §12); no committed content changed
Supersedes: none
CR Issue:   none yet — file before Stage 3 (plan §12.10); #5 and #7 are closed and must not be reused
Baseline:   syukri1981/deep-agent-simulator @ 4b733fb686e269c79831c5e1a652f3322379e4a0 (origin/main)
Plan Doc:   docs/change-requests/20261202T120556Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md (§2, §4, §9, §10, phased roadmap)
```

> **Planning-only artifact.** This ADR records the proposed Phase 3 architecture. It does not authorize implementation, dependency installation, migrations, feature-flag changes, worker or sidecar changes, production enablement, or any model-reachable authority. Where the plan says BLOCKED/TBD, this ADR says the same.

---

## 1. Context

V2 assigns Phase 3: real identity-bound sub-agent fan-out/fan-in with durable asynchronous work; independent phase-gate evaluation combining rubric-style grading with the deterministic RASQ verdict; financial token-cost accounting with budgets and circuit breakers; and executable CR-workflow dogfooding — each behind human gates, with no model, rubric, or subordinate agent able to grant itself authority, approve its own plan, merge, release, or accept risk.

Inspection of the tree and the installed SDK at baseline `4b733fb` (2026-12-02 UTC; full evidence in the plan §2) shows four constraints that shape every decision below:

1. **`RubricMiddleware` does not exist in JavaScript.** `deepagents@1.17.1` (npm latest; tarball SHA-512 matches `package-lock.json`) contains zero `Rubric` symbols, and `langchain-ai/deepagentsjs` has zero rubric code. The middleware V2 §4 describes exists only in the **Python** SDK (`libs/deepagents/deepagents/middleware/rubric.py`; verdicts `satisfied|needs_revision|failed`, `max_iterations`). Python API assumptions must not be transferred to the JavaScript control plane.
2. **The JS async sub-agent middleware is remote-server-based.** `createAsyncSubAgentMiddleware` targets Agent Protocol servers (LangGraph Platform or self-hosted) via the LangGraph SDK, tracks tasks in a graph `asyncTasks` state channel, and marks `notifyParent`, `updateStrategy`, and fork mode experimental. It is not an in-process durable queue, and no live durable graph exists to host it: the merged Phase 1A graph is a single-node stub, `enqueueContinuation()` has no caller, and `chat-loop.ts` is unwired.
3. **The Phase 2 sandbox worker is not an execution sandbox for coding.** It supports only fixed in-process `wc`/SHA-256 operations, launches no shell or child process, and no public or model-facing route invokes the control-plane wrapper. The Phase 1B sidecar remains `noop`-only by contract and CI enforcement.
4. **Existing governance surfaces are mature and must be reused, not bypassed.** The frozen 21-tool registry (since CR-2A), the server-resolved principal contract (`ToolExecutionContext.principal`, `ToolSource` includes `"ai"`), per-rank default-deny tool gates, CAS approval with human decision, append-only ledgers, `visibleContexts()` rank filtering, the pure seven-value `projectVerdict()`, and the advisory-only CTO/COO review pattern (`poc-approval-review.ts`) all exist and stay authoritative. `writeProjectPhaseStatus` still auto-advances the next phase on `completed` with no programmatic gate check — the gap Phase 3 must close behind human gates.

## 2. Decision

Subject to the owner's explicit plan/CR approval (Stage 3 GO — still pending) **and** the plan's remaining open prerequisites (filed CR issue(s); a named staging environment for canaries; P-2 for 3F only), Phase 3 adopts — with P-1 (host), P-3 (gate design incl. D3b) and P-4 (async topology) resolved by the 2026-12-02 decision record (plan §12) and P-6 resolved for the human role seats (owner-assumed):

1. **RATIH-local delegation runtime (D1 Option A).** Child sub-agents are compiled from current `project_members` + `agents` rows and bound, per delegation and re-checked at dispatch time, to: the child's **own** identity and rank; the child's **own** `ai_models` configuration (`provider`, `modelId`, `keySlot`); the child's **own** rank-filtered context via `visibleContexts()` plus assigned skills and an isolated brief (never the parent transcript); and the child's **own** subordinate tool principal `{ agentId: childId, source: "ai" }` flowing through the **unchanged** orchestrator/approval/CAS path. Children return only bounded, zod-validated structured findings, risks, and evidence references. No child inherits the parent's rank, credentials, session, or tool grants; recursive delegation is refused. `deepagents` stays unimported in the control plane; `createSubAgentMiddleware`/`createDeepAgent` adoption remains a documented future option requiring its own validation CR (tool classification, permission-replacement semantics, first runtime import).
2. **RATIH-local durable task ledger for asynchronous work (D2 Option A).** New additive tables (`agent_async_tasks`, append-only `agent_async_task_events`) carry launch idempotency keys, durable task identity, parent bindings, attempts, deadlines, and CAS status transitions (`queued→running→succeeded|failed|timed_out|cancelled|paused→…→dead_letter`). A bounded reconciliation runner performs restart recovery, expired-claim reclaim, deadline sweeps, idempotent cancellation, and parent resumption through the existing continuation pattern. There is **no fire-and-forget API surface**; any future callback surface must be authenticated, replay-protected, attempt-bound, and advisory until CAS-verified. `orchestration_events` is **not** reused (employee-account-bound context); the Phase 1B sidecar is **not** extended; the JS `AsyncSubAgent` middleware is adopted only if a future Agent Protocol server decision (including egress) is made separately.
3. **RATIH-local independent gate evaluation (D3; D3b mapping decided fail-closed, 2026-12-02).** Typed `Criterion[]` for all seven SDLC phases extend `SDLC_PHASES` (pure catalogue; existing `reviewFocus` retained). A server-side gate evaluator combines deterministic evidence checks (published artifacts, traceability) with the **full seven-value** `VerificationVerdict` vocabulary (`verified|failed|stale|absent|inconclusive|not-configured|unlinked`), fail-closed by default, storing results with a method string (RASQ-verdict pattern). Reviewer separation is enforced server-side: the grading reviewer's agent identity (and model slot where configured) must differ from the artifact author's. Advisory model grading emits a bounded per-criterion schema using the Python rubric vocabulary **as a design reference only** — no `RubricMiddleware` dependency exists or is claimed. **No model or rubric output can complete a phase, accept risk, or advance a lifecycle**: `writeProjectPhaseStatus` gains a flag-gated guard requiring a recorded human gate decision (append-only `phase_gate_decisions`) and, for `failed`/`stale`/policy-absent verdicts, an explicit recorded human **risk acceptance** (`phase_risk_acceptances`, staff-only, reason + actor + optional expiry, fail-closed when expired). Existing auto-advance of the next phase runs only behind the same guard.
4. **Observational cost estimation with a separate idempotent ledger (D4/D4b).** Staff-managed additive `model_pricing` (effective ranges, source labels); `ai_calls` gains only additive correlation columns and keeps its contract that provider-reported token columns never hold estimates. Costs are computed **only** when usage and pricing both exist; otherwise the cost is `unknown` with a labeled method — exact costs are never claimed from missing data. Spend lands in an additive append-only `agent_cost_postings` ledger keyed by unique posting keys (idempotent, integer minor units); promotion into `finance_entries` is a **staff server action**, never automatic. Budgets and circuit breakers (default off) pause background async tasks and refuse new launches; resume is a recorded human/policy decision; foreground human-initiated work is never blocked.
5. **CR dogfooding last, read-mostly, and conditional (3F).** The CR graph is encoded only after 3A–3E exit evidence is independently verified. Its implementable scope while prerequisite P-2 (broader execution capability) is unresolved: read-only triage under a subordinate identity; plan/ADR drafting through governed, approval-required file writes on a branch (drafting never constitutes Plan Approval); clean-checkout verification evidence with a bounded (≤3) repair loop and fail-closed human escalation. Implementation, merge, release, risk acceptance, issue closure, and flag flips remain human; the controller has typed refusal paths plus audit events for every autonomous-authority attempt. Agent-authored code execution requires the separate P-2 CR with its own threat model.
6. **Frozen invariants and default-off gates (D5).** The 21-tool external registry, approval token/hash/TTL/CAS/CSRF/session semantics, MCP tokens, database deny-list, `cli.run`/`http.*` guards, sidecar `noop` contract, and sandbox-worker fixed-operations boundary are unchanged. New subsystems use new literal `SDLC_*` flags (exact `"true"`, default `false`, per-subsystem plus master gate, documented in `.env.example`); no existing flag name is redefined. All Phase 3 storage is additive (generated migrations only); rollback is flag-off plus revert with no data rollback; dropping additive objects is a later cleanup CR.
7. **Sub-CR decomposition.** Six sub-CRs — 3A identity substrate → 3B fan-out/fan-in ∥ 3C durable async ∥ 3D phase gates → 3E financial governance (breaker semantics after 3C) → 3F dogfooding (conditional, last) — each with its own plan approval, branch, PR, evidence file, and rollback; 3B/3C/3D parallelize after 3A; shared-file (schema, `.env.example`, CI) edits are sequenced.

## 3. Options Considered

| Decision | Chosen | Rejected alternatives | Why |
| :--- | :--- | :--- | :--- |
| D1 execution host | RATIH-local delegation runtime; `deepagents` unimported | `createDeepAgent`/`createSubAgentMiddleware` adoption; prompt-only swarm SQL | Library host adds `task` + filesystem `execute`/`delete` by implication, requires an unvalidated first runtime import and a live graph that does not exist; SQL-only is the criticized status quo. |
| D2 async topology | RATIH-local durable task ledger + bounded reconciliation runner | JS `AsyncSubAgentMiddleware` vs an Agent Protocol server; Phase 1B sidecar extension; reuse of `orchestration_events` | Remote-server protocol needs a new server surface and (for managed) new egress/credentials, and its experimental notification semantics are unproven here; the sidecar is `noop`-only by contract and CI; `orchestration_events` is employee-account-bound with a fixed action vocabulary. |
| D3 gate evaluation | Typed criteria + full-vocabulary RASQ combination + advisory local grading + human gate | Waiting for a JS `RubricMiddleware`; advisory-prose review only | The JS API does not exist (F-1); prose review cannot deliver typed criteria, verdict combination, or recorded risk acceptance. |
| D4 accounting | Observational estimates + separate idempotent ledger + staff-managed pricing; manual promotion | Automatic posting into `finance_entries`; telemetry-only | Automatic posting changes a staff-owned ledger's meaning and creates an unaudited write path; telemetry-only fails the Phase 3 budget mandate. |
| P-2 execution capability | Separate prerequisite CR; Phase 3 ships none | Extending `sandbox-worker` or the sidecar inside Phase 3 | Both are contract-frozen; broader execution needs its own threat model and approval before any coding/verification agent runs. |

> **Decision record (2026-12-02 UTC):** the options marked "Chosen" above are recorded decisions — the owner delegated selection of all pending decisions (plan §12 decision record) and assumed the human role seats. Plan/CR approval (Stage 3 GO) remains a separate explicit human gate and is not implied here.

## 4. Consequences

### Positive

- Every Phase 0/1/2 invariant is preserved by construction: registry frozen at 21, approvals/sessions/CSRF untouched, sidecar `noop`, worker fixed-operations, control plane remains the sole owner of sessions, principals, official tasks/sprints, approvals, phase transitions, and authoritative financial records.
- Delegation, async work, gates, and cost controls are individually flag-gated, individually testable without a model, provider key, container, or external service, and reversible without data rollback.
- The design reuses proven repository patterns (continuation CAS ledger, staff publish action, advisory CTO/COO review, distinct-model diversity, redaction helpers) instead of inventing new authority paths.
- Model and rubric outputs enter governed state only as labeled advisory evidence; humans retain every decision that matters.

### Negative / Trade-offs

- Phase 3 is **conditional**: P-1, P-3 and P-4 are decided (2026-12-02 decision record, plan §12) and the human role seats are owner-assumed, but Phase 3 cannot start until the owner's explicit plan/CR approval (Stage 3 GO), the filed CR issue(s), and — for any canary — a named staging environment; 3F's implementation automation additionally waits on P-2 (out of scope here).
- No DeepAgents JS middleware runs in the control plane; Phase 3 delivers RATIH-owned orchestration semantics, with library adoption deferred to a future validated CR.
- New additive tables (async tasks/events, gate decisions, risk acceptances, pricing, cost postings, plus correlation columns) increase schema surface; drops are deferred to a cleanup CR.
- Advisory model grading costs tokens and adds latency; it is optional, bounded, and never authoritative.
- RASQ is off by default, so several gate phases will commonly see `not-configured`/`absent`/`unlinked` verdicts; the D3b mapping is now decided (fail-closed defaults, plan §12.4): those verdicts block gate phases by default, and any lighter human-confirmation path would require a future explicit amendment.
- Dogfooding without P-2 cannot automate implementation; 3F's value is bounded to triage, planning drafts, and verification evidence until then.

### Reversibility

- **Immediate:** set the affected `SDLC_*` flag(s) `false`; subsystems perform no database, filesystem, or network activity beyond their flag-off proofs.
- **Async:** stop the reconciliation runner after in-flight tasks reach terminal states via deadline sweeps; ledger rows stay inert.
- **Gates/finance:** guard skipped when flags are off ⇒ `writeProjectPhaseStatus` behaves exactly as today; additive rows remain unreferenced.
- **Code:** revert sub-CR commits in reverse merge order; no existing runtime path depends on Phase 3 while flags are off.

## 5. Verification Summary (normative, not yet executed)

- Clean-checkout CI on Node 20 **and** 22 at every sub-CR head (`typecheck`, `lint`, `test`, `build`, scratch migration, operator health), plus unchanged `sidecar-*`/`sandbox-*` jobs; registry pinned at 21; `env-example` green.
- Delegation: DB-verified membership/rank/retirement per dispatch; rank-isolation fixtures on the real 10-rank ladder; isolated-context guarantee; bounded-findings schema with redaction and injection canaries; child-identity audit correlation in `ai_calls`.
- Async: idempotent launch, CAS claim, restart recovery, stale/duplicate completion rejection, timeout/cancel/cleanup, paused/resumed, dead-letter escalation, no-fire-and-forget statement-spy proof.
- Gates: criteria completeness for all seven phases; RASQ combination matrix over all seven verdicts; staleness rule; reviewer-separation and collusion negatives; guard refusal/acceptance/legacy-identical tests; risk-acceptance expiry fail-closed; no model path reaches the phase writer.
- Finance: unknown-cost matrix (missing usage or pricing), integer minor units, posting-key idempotency, breaker pause/resume, staff-only promotion, `finance_entries` schema untouched.
- Dogfooding: read-only grant proofs, typed refusals for every autonomous-authority attempt, naming-rule validation, escalation recording.
- No Docker, database, provider, or runtime command was executed while authoring these documents; all such rows are Stage 3/4 obligations.

## 6. Human Approval Required

The plan document §12 is authoritative and now carries a **decision record (2026-12-02 UTC)**: the repository owner (syukri.suwandha.1981@gmail.com) assumed the human role seats and delegated selection of every pending decision; each §12 item is recorded DECIDED with the plan's recommended option — D1/D2/D4 Option A, D3 approved, D3b fail-closed mapping, D4b staff-only promotion with breakers never blocking foreground human work, D5 flag set approved, additive schema approved, §5 sequencing approved, and issue filing decided as a tracking issue plus per-sub-CR sub-issues (filing action deferred; numbers TBD).

**Owner-assumed role seats (2026-12-02 UTC):** the repository owner is the human security reviewer, second approver, and canary owner/release operator for all sub-CRs. One person holding both XL approval seats is an owner-accepted separation-of-duties concentration (the workflow's two human approvals are satisfied in form only). **Approval routing:** all human approvals and decision requests go to syukri.suwandha.1981@gmail.com; the running app's approval-mail recipient (`TOOL_APPROVER_EMAILS` + `EMAIL_*` settings) is an operator action in a later operational CR, not part of this ADR.

**Still open before Stage 3 / canary:** the owner's explicit plan/CR approval (Stage 3 GO); filing of the Phase 3 CR issue(s); a named staging environment (infrastructure — TBD; none exists in evidence and none is invented); P-2 remains open for 3F's implementation stage only. Prerequisites P-1, P-3 and P-4 are resolved by the decision record; P-6 is resolved for roles and open for the environment. **No production enablement, release, auto-merge, or unattended execution is approved by this ADR.**
