# Stage 2 Execution Plan: Phase 3 — Multi-Agent SDLC & Gate Governance

```text
Version:    20261202T122347Z
Status:     approved — Stage 3 GO granted by the repository owner 2026-12-02 UTC (plan/CR approval); per-sub-CR plan approvals + mandatory security reviews still required before each sub-CR implementation; no production enablement, release, or unattended execution is authorized
Amendment:  Amendment 3 (2026-12-02 UTC, superseding revision): recorded Stage 3 GO; CR issues filed (#18 tracking + #19–#24 sub-CRs); staging-environment class designated by owner (concrete instance still TBD before any canary); readiness updated (§1.2, §2.5, §10.2, §12, Appendix B). Earlier same-day pre-commit amendments: (1) approval routing (syukri.suwandha.1981@gmail.com); (2) §12.1–§12.12 decision record + owner-assumed role seats.
Supersedes: 20261202T120556Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
CR Issue:   #18 (tracking) + #19–#24 (sub-CRs 3A–3F), filed 2026-12-02 after Stage 3 GO. Phase 1A used #5, Phase 1B used #7; both closed — not reused.
ADR:        docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md
Baseline:   syukri1981/deep-agent-simulator @ 4b733fb686e269c79831c5e1a652f3322379e4a0 (origin/main == HEAD == branch tip)
Branch:     arena/14483206-deep-agent-simulator
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md (§2, §4, §9, §10, phased roadmap)
Workflow:   docs/agentic-change-request-workflow.md · docs/document-versioning.md
```

> **Planning-only artifact.** This document defines the Stage 2 execution plan for Phase 3. No application code, schema, migration, dependency, environment file, CI workflow, compose service, feature flag, worker, or production setting is created or changed by this plan. The phase-level plan approval (Stage 3 GO) was granted by the repository owner on 2026-12-02 UTC. Implementation still awaits, per sub-CR: its own plan approval (§5/§6 — Phase 3 is explicitly not one change), the mandatory human security review, and the remaining gates in §2.5/§10 (a named staging instance before any canary; P-2 for 3F).

---

## 1. Problem Statement, Scope, Classification & Non-Goals

### 1.1 Problem Statement

V2 assigns Phase 3 four deliverables:

1. **Real isolated sub-agents** (§2): turn the seeded delivery swarm (`scripts/sql/product-delivery-swarm.sql`: `RATIH Delivery CTO` + Architecture/DevSecOps/SQA Managers) and the single-call roleplay in `src/lib/meetings.ts` (`conveneMeeting`, "Write the transcript now as `Name: turn` lines.") and `src/lib/sdlc-reports.ts` into genuine identity-bound fan-out/fan-in, and replace the 3-second fire-and-forget `swarmFetch` in `src/lib/agent-swarm.ts` with durable asynchronous work.
2. **Automated phase-gate grading** (§4): typed exit criteria for all seven SDLC phases, combined with the deterministic RASQ verdict (`src/lib/verification/verdict.ts`), with an independent reviewer — the implementing agent may not review itself — and a human-held gate. `writeProjectPhaseStatus` (`src/lib/project-phase-service.ts`) currently starts the next phase on `completed` with **zero programmatic check** that deliverables exist, that SQA/DevSecOps reviewed them, or that the RASQ verdict is not `failed`/`stale`/absent.
3. **Financial enforcement** (§9, deferred-to-Phase-3 row): pricing-metadata governance, cost estimation versus authoritative accounting, idempotent ledger postings, budget circuit breakers, and pausing/resuming background agents.
4. **Executable CR dogfooding** (§10): encode the CR pipeline of `docs/agentic-change-request-workflow.md` as a multi-agent graph — only after durable recovery, authorization, sandboxing, artifacts, evaluation and human gates are independently verified, and never allowing the graph to self-approve, merge, release, or accept risk.

Inspection of the current tree (§2) shows that **several V2 Phase 3 assumptions do not hold against the installed JavaScript SDK or the merged code**:

- `RubricMiddleware` **does not exist** in `deepagents@1.17.1` (npm latest) or anywhere in `langchain-ai/deepagentsjs`; it exists only in the **Python** SDK (`libs/deepagents/deepagents/middleware/rubric.py`). Python API assumptions must not be transferred to JavaScript (Finding F-1).
- The JS `AsyncSubAgent` middleware targets **remote Agent Protocol servers** via the LangGraph SDK; it is not an in-process durable task queue, and its task tracking lives in a graph state channel that requires a live durable graph host (Finding F-2).
- The Phase 1A durable graph is **merged but inert**: a single-node stub, `enqueueContinuation()` has no caller, and `chat-loop.ts` contains no `deepagent` reference, so no durable parent-graph host exists yet to attach sub-agents to (Finding F-3).
- The frozen external tool manifest is now **21 tools** (since CR-2A), not 17; Phase 3 inherits 21 as its frozen baseline (Finding F-4).
- The Phase 2 sandbox worker supports **only fixed in-process `wc` and SHA-256 operations**; it is not a coding or shell sandbox, so the dogfooding "implementation in sandbox" stage has no execution surface today (Finding F-8).

This plan therefore resolves each conflict with an implementable option and a named decision (§3), sequences sub-CRs behind explicit prerequisites (§2.5, §5), and labels the whole plan **conditional** until those prerequisites are closed by human decision and evidence.

### 1.2 Readiness Verdict (stated up front)

**Stage 3 entry is OPEN** (owner GO granted 2026-12-02 UTC; CR issues filed: #18 tracking + #19–#24 sub-CRs). **Phase 3 remains NOT ready to implement per sub-CR:** implementation proceeds strictly one sub-CR at a time — CR-3A first — gated on its own plan approval (§5/§6), the mandatory human security review, and the §8 evidence/CI rows; the phase-level GO waives none of the per-sub-CR gates. Prerequisite status after the GO: P-1/P-3/P-4 decided (§12 record); P-6 role seats owner-assumed and the staging-environment **class** designated (the concrete staging instance must still be named by the owner before any canary — none exists in repo evidence and none is invented); P-2 open, gating 3F's implementation stage only; P-7 carried into 3A; P-8 re-checked before any enablement. The Phase 2 evidence-file limits (Node 20 not run locally, Docker unavailable locally, CR-2B trusted-caller precondition rather than DB-verified membership) are findings to close during implementation, not assumptions. Sub-CR sequencing per §5 is approved (§12.9).

### 1.3 Bounded Contexts Touched (planned)

Per `docs/agentic-change-request-workflow.md` §1 (P6):

- **Primary:** `delivery/SDLC` — new `src/lib/sdlc-harness/delegation/**`, `src/lib/sdlc-harness/gates/**`, `src/lib/meetings.ts` and `src/lib/sdlc-reports.ts` (flag-gated fan-out only), `src/lib/sdlc.ts` (typed criteria), `src/lib/project-phase-service.ts` (guarded completion; sensitive path).
- **Primary:** `tool-harness` (read-only interaction) — child tool principals flow through the **unchanged** orchestrator/approval/CAS path; no registry, policy, token, CSRF, or session change.
- **Primary:** `finance` — additive pricing/cost tables, budgets, breaker; `finance_entries` semantics unchanged unless decision D4b says otherwise.
- **Secondary:** `audit` — bounded structured delegation/gate/cost events; no governance-ledger semantic change.
- **Secondary:** `infra` — `src/db/schema.ts` (additive tables only), `drizzle/`, `.env.example`, tests, CI evidence; no compose/worker changes in 3A–3E.
- **Not touched:** `identity` (sessions, `src/proxy.ts`, CSRF), approval crypto, MCP token format, `sidecar/**` (stays `noop`-only), `sandbox-worker/**` (stays `wc`/SHA-256-only), `cli.run`/`http.*` adapters, production flags.

### 1.4 CR Classification (per proposed sub-CR)

| Sub-CR | Size | Risk | Mandatory gates |
| :--- | :--- | :--- | :--- |
| **3A** Delegation identity & context substrate | L | High | Full plan + human approval + **mandatory human security review** (child-principal authorization, `src/lib/sdlc-harness/**`). |
| **3B** Synchronous fan-out/fan-in | XL | High | Written ADR (this document) + **two human approvals** + security review (chat/meeting/report paths change behaviour when flag is on). |
| **3C** Durable asynchronous work | XL | High | Written ADR + **two human approvals** + security review (new tables, reconciliation runner, callbacks). |
| **3D** Independent phase-gate evaluation | XL | High | Written ADR + **two human approvals** + security review (`src/lib/project-phase-service.ts` is a sensitive delivery path). |
| **3E** Financial governance | L | High | Full plan + human approval + security review (finance tables, ledger postings; integer minor units rules). |
| **3F** CR-workflow dogfooding (conditional) | XL | High | Its own plan/ADR **after** 3A–3E exit evidence + P-2 decision; two approvals + security review. **Blocked** until then. |

### 1.5 Explicit Non-Goals

- No change to the frozen **21-tool** external registry (`src/lib/tooling/registry.ts`); no `task`, `vfs.*`, `delegation.*`, `gate.*` or cost tool enters `listTools()`; any future model-facing tool is a separate registry CR.
- No change to approval token/hash/TTL/CAS/CSRF/session/principal semantics, the database deny-list, `cli.run`, or `http.*` guards.
- No child ever receives the parent's rank, credentials, session cookie, MCP token, approval bearer, or tool grants; children get **their own** subordinate tool principal through the existing orchestrator.
- No sidecar or sandbox-worker expansion: `sidecar/` remains `noop`-only; `sandbox-worker/` remains fixed in-process `wc`/SHA-256 only. **Any broader execution capability (coding/shell sandbox, provisioner) is a separate prerequisite CR with its own threat model and approval (P-2), not part of Phase 3.**
- No `createDeepAgent` / DeepAgents middleware runtime adoption in the control plane without a dedicated adoption CR (P-1/D1); no runtime import of `deepagents` in this phase unless D1 chooses Option B with its own validation.
- No model, rubric, or subordinate agent may approve a plan, complete a phase, accept risk, merge, release, enable production, or post authoritative finance rows. Model/rubric outputs are advisory evidence only.
- No `RubricMiddleware` adoption claim (it does not exist in JS §2.4); no Agent Protocol server, LangGraph Platform, or new provider/worker egress (deferred to separate network/security CRs per V2).
- No official `tasks`/`project_sprints` write from delegation, async, gate, or dogfooding subsystems; no Kanban/Smart-Workstation write-back.
- No new npm/Python dependency without its own plan justification (Phase 2 precedent: type-only or no import).
- No production enablement, unattended/background execution beyond human-approved flags, release, auto-merge, or production data migration.

### 1.6 Assumptions

- The current `origin/main` (`4b733fb`) and the merged Phase 0–2 evidence remain the baseline; nothing in this plan assumes an unreproduced V2 claim (§2.3 lists every correction).
- libSQL/Drizzle additive-migration practice, literal exact-`"true"`/`"1"` flag conventions, and the Phase 2 `SDLC_*` gate family continue as the configuration model.
- `projectVerdict()` stays a pure deterministic function; RASQ connectivity stays environment-gated and off by default (`RASQ_BASE_URL` unset ⇒ links-only, `verification/policy.ts`).
- Human roles (requester, reviewer, release operator) remain human. **Approval routing (owner-confirmed 2026-12-02 UTC):** all human approvals and decision requests are sent to the repository owner's email (syukri.suwandha.1981@gmail.com). **Role seats (owner-confirmed 2026-12-02 UTC):** the repository owner explicitly assumes the human security-reviewer, second-approver, and canary-owner/release-operator seats for all sub-CRs (§12.11; each sub-CR's approval record should re-affirm). Because one person then holds both approval seats for XL CRs, the workflow's two-human-approvals rule is satisfied in form only — an owner-accepted separation-of-duties concentration, recorded deliberately. The **staging environment remains TBD** (infrastructure, not a role; §2.5 P-6). For the running RATIH app, the existing tool-approval mail surface is the `TOOL_APPROVER_EMAILS` + `EMAIL_*` configuration (`.env.example` line 60 and the email block below it; `src/lib/notifications/tool-approver.ts`, `src/lib/tooling/approval-delivery.ts`); setting it is an operator/config action in a later operational CR, not a planning-session action.

---

## 2. Current-State Evidence & Prerequisite Readiness

All evidence below was gathered on **2026-12-02 (UTC)** from the working repository at `4b733fb`, the GitHub API (`gh`), and the npm registry. Retrieval dates are per-item. Nothing was installed, built, migrated, or executed against a database.

### 2.1 Repository, branch and GitHub state

| Item | Evidence (primary, retrieved 2026-12-02 UTC) |
| :--- | :--- |
| Baseline SHA | `git rev-parse HEAD` = `git rev-parse origin/main` = `4b733fb686e269c79831c5e1a652f3322379e4a0` ("Merge pull request #16"); `git status --porcelain` empty; shallow clone (`git rev-list --count HEAD` = 1), so pre-merge history is not locally inspectable. |
| Branch | `arena/14483206-deep-agent-simulator`, assigned to this session; no branch created/renamed/switched. |
| Issues | `gh issue list --state all`: **#5 CLOSED** (Phase 1A, list output shows closed 2026-12-02 04:49:32 +0000 UTC; title "CR: Phase 1A — Durable DeepAgent Core"), **#7 CLOSED / completed** (Phase 1B, `closed_at` 2026-12-02T11:56:08Z, no comments, closed by repo owner). **No Phase 2 or Phase 3 issue exists.** |
| PRs | `gh pr list --state all`: #1–#16 all MERGED. Merge commits verified via `gh pr view`: #9 `610261f` (CR-2A), #10 `daa61b7` (CR-2B), #11 `64e4643` (CR-2C), #12 `d104517` (CR-2C/2D), #13 `9b6ed68` (POC advisory reviews + CR-2E), #14 `65af7fb` (CR-2F/2G), #15 `619720e` (CI fix), #16 `4b733fb` (docs: Phase 2 roadmap split with exit evidence). These match the SHAs V2 cites for 2A/2B/2C/2F. |
| CI on current main | Run **46876825888** (push, main, head `4b733fb`): **success**, all six jobs — `verify (20)`, `verify (22)`, `sandbox-verify`, `sandbox-topology`, `sidecar-verify`, `sidecar-topology`. |
| CI cited by V2 | Run **46874809372** (workflow_dispatch, branch `arena/647a5fa9-…`, head `4a20712256ec01406be64dfe2f13ad349e9624e4`): **success**, same six jobs — confirms V2's "full workflow passed on head `4a20712`". The commit object is not present in this shallow clone; the run and head SHA were verified via the GitHub API instead. Earlier 0-second failures (runs 46861389852…46874250386) were the workflow-validation defect fixed by PR #15. |
| Branch protection / required checks | `gh api …/branches/main/protection` → **403 "Resource not accessible by integration"**; `gh api …/rulesets` → `[]`. Required-check governance is therefore **unverifiable from this session** and remains an open item (V2 lists it as unresolved); it is not claimed as done. |
| Critical npm audit item | Not re-verified in this planning session (no `node_modules`; dependency work is out of planning scope). V2 records it as a separately owned item; status unknown, must not be assumed resolved. |

### 2.2 Phase 1A / 1B / 2A–2G verified state

| Phase / sub-CR | Verified state at `4b733fb` (paths, tests, CI) | Gaps relevant to Phase 3 |
| :--- | :--- | :--- |
| **Phase 1A** (PR #6, issue #5 closed) | `src/lib/tooling/deepagent/{checkpoint-saver,graph,continuations,context-budget,offload,todos}.ts` exist; 4 additive `deepagent_*` tables (`src/db/schema.ts` lines ~1188–1263); `POST /api/deepagent/continue` is staff-gated (`requireStaffAccess`) and calls `processContinuationById`; `DEEPAGENT_CORE_ENABLED=false` documented (`.env.example:218`). | **Dormant:** `graph.ts` (79 lines) is a single-node stub (`agent_turn` either `interrupt()`s or echoes; no model call, no `files` channel); `grep -rn enqueueContinuation src/` finds **only the definition** — no producer calls it; `grep -n deepagent src/lib/tooling/chat-loop.ts src/lib/tooling/approval-chat-resume.ts` finds **nothing** — the chat path is unwired. There is no live durable parent graph to host sub-agents (→ P-1, F-3). |
| **Phase 1B** (PR #8, issue #7 closed 2026-12-02T11:56:08Z) | `sidecar/` FastAPI `noop`-only (`sidecar.v1`); `src/lib/tooling/sidecar/{flags,contracts,client,telemetry}.ts`; compose `sidecar` profile on `internal: true` network; CI jobs `sidecar-verify` (grep-for-spawn/DB-secrets) and `sidecar-topology` green in runs 46874809372 and 46876825888. | Sidecar stays `noop`-only; it must **not** become an async worker host. Discrepancy: the Phase 2 plan recorded #7 as OPEN at its baseline; it is now CLOSED — recorded as F-5, no action needed beyond this correction. |
| **CR-2A** (PR #9 `610261f`) | Registry frozen at **21 tools**; `tests/tooling-loader.test.mjs:59-62` pins the ordered 21-name manifest; `tests/deepagent-core.test.mjs` keeps the invariant + `write_todos` absence; `docs/AI_CONTEXT.md` §3 invariant 4 says 21. Evidence: `docs/change-requests/evidence/phase2-cr-2a.md`. | Phase 3 inherits **21** as the frozen baseline (F-4). V2's "17-tool" prose is historical. |
| **CR-2B/2C/2D** (PRs #10, #11, #12) | `src/lib/sdlc-harness/` exists: `composite-backend.ts` (203 lines; inline `SDLC_VFS_*` literal gates; `VirtualFsPrincipal`; deny-by-default router), `versioned.ts`, `virtual-path.ts`, `publish-artifact.ts` (staff `requireStaffAccess` publish appending one `project_reports` + one `project_activity` row), `skill-*.ts`. Tables `agent_scratch_files`, `agent_long_term_memories`, `sdlc_artifacts` in schema. Evidence files record: 228–234 local tests passing on Node 22; **Node 20 not run locally**; CR-2B thread identity is a "trusted server-caller precondition, not a database-verified membership relation"; CR-2C had no end-to-end browser session test; CR-2D no per-seeded-bot prompt snapshots. | Phase 3 child-membership binding must be **DB-verified** against `project_members` at delegation time (3A acceptance criterion), not inherited as a trusted precondition. |
| **CR-2E** (PR #13 `9b6ed68`) | `sandbox-worker/` (CPython, `sandbox.v1`): per `sandbox-worker/README.md` and `runner.py` — fixed in-process **`wc` / SHA-256** only; no shell, no child process, no artifacts; signed requests/responses; compose `sandbox` profile, internal network, UID/GID 65532, read-only root. Control-plane wrapper `src/lib/sdlc-harness/sandbox-client.ts` + `sandbox-transport.ts` require a real staff session, project membership, allowlists, default-off gates; **no public or model-facing route invokes it**. CI `sandbox-verify` + `sandbox-topology` green (run 46876825888). Evidence: `phase2-cr-2e.md` ("Docker is unavailable locally… actual result must be reviewed from the CI run"). | The worker is **not** a coding/shell sandbox (F-8). Dogfooding's implementation stage and any coding/verification agent execution require prerequisite CR **P-2** with its own threat model. |
| **CR-2F** (PR #14 `65af7fb`, CI fix #15 `619720e`) | CI jobs `verify(20/22)`, `sandbox-verify`, `sandbox-topology`, `sidecar-verify`, `sidecar-topology`; evidence file `phase2-cr-2f.md` lists what must be recorded before enabling the sandbox (tested commit, run URL, versions, flags, redacted assertions). | Phase 3 evidence packs must follow the same recording standard. |
| **CR-2G** (PR #14) | `src/lib/sdlc-harness/model-context.ts` (24 lines): `/playbook` staff text-inference excerpt only, gated by `SDLC_VFS_MODEL_CONTEXT_ENABLED=false` + master/skills/disclosure gates; ≤2,000 code points; no model tool, no registry change. Evidence: `phase2-cr-2g.md`. | The only model-visible Phase 2 surface remains this bounded excerpt; Phase 3 must not silently widen it. |
| **Advisory reviews** (PR #13) | `src/lib/poc-approval-review.ts`: `AdvisoryReview` CTO/COO, recommendation is only `"Proceed to human review" | "Hold"`, metadata-only; `reviewPhaseDecision(current, proposed, {reviews, reports})` already keys on closing-phase evidence counts. | This is the established **advisory-not-authority** pattern Phase 3 gate evaluation (3D) must extend, never convert into an approval. |

### 2.3 V2 claims corrected against the current tree (findings)

| # | V2 / task wording | Tree/package evidence (retrieved 2026-12-02 UTC) | Consequence for Phase 3 |
| :--- | :--- | :--- | :--- |
| **F-1** | §4: attach DeepAgents **`RubricMiddleware`** (JS). | `grep -rn Rubric` over the installed artifact `deepagents@1.17.1` (npm **latest**; tarball SHA-512 `vfyF2r/…` matches `package-lock.json`): **0 hits**. GitHub code search: `langchain-ai/deepagentsjs` → **0** hits for "rubric"; `langchain-ai/deepagents` (Python) → `libs/deepagents/deepagents/middleware/rubric.py` exists (1,439 lines; `GraderVerdict = satisfied \| needs_revision \| failed`; terminal results also `max_iterations_reached`, `grader_error`; `max_iterations`). | Rubric grading must be a **RATIH-local evaluator** (deterministic criteria + optional advisory model grading, D3), or a future JS-package adoption CR after the package actually ships the API. No `RubricMiddleware` may be referenced in any Phase 3 design or test. |
| **F-2** | §2: upgrade `agent-swarm.ts` to DeepAgents' `AsyncSubAgent` protocol (launch → durable `externalTaskId` → reconciliation/webhook → parent resume), implying in-process async sub-agents. | JS `createAsyncSubAgentMiddleware` (verified in `package/dist/agent-bBv-mZcr.d.ts` of the locked tarball) targets **remote Agent Protocol servers** via the LangGraph SDK: `AsyncSubAgent` requires `graphId`, optional `url`/`headers`/`webhook`/`notifyParent` (experimental)/`updateStrategy` (experimental)/`mode:"fork"` (experimental); tools are `start_async_task`, `check_async_task`, `update_async_task`, `cancel_async_task`, `list_async_tasks`; task state persists in the **`asyncTasks` graph state channel**; `AsyncTaskStatus = pending\|running\|waiting\|success\|error\|cancelled\|timeout\|interrupted`; notifications via `TaskEvent` (experimental). Peer `@langchain/langgraph-sdk` resolves to 1.17.0 in the lockfile but the package is imported by **no file** in `src/`. | Adopting the JS async middleware would require (a) a live durable graph host (P-1), (b) an Agent Protocol-compliant server — either the control plane serving one (new surface, auth design) or LangGraph Platform/self-hosted (new egress + credentials, a V2 deferred network CR), and (c) first-runtime-import validation. Recommended default is the RATIH-local durable task ledger (D2 Option A); the middleware remains a documented future option (P-4). |
| **F-3** | Roadmap treats Phase 1A as the durable foundation Phase 3 builds on. | Phase 1A merged but inert: single-node stub graph; `enqueueContinuation()` has **no caller**; `chat-loop.ts`/`approval-chat-resume.ts` contain no `deepagent` reference; the continue route exists but nothing enqueues. `deepagents` is imported nowhere in `src/`, `scripts/`, `tests/`. | P-1 decision: either a **Phase 1A completion CR** wires the chat path and outbox producer first, or the Phase 3 delegation/async substrate is built **independent of the chat graph** (own durable runs on the existing `LibSQLCheckpointSaver` + continuation pattern) with `DEEPAGENT_CORE_ENABLED` left off and the chat path untouched. Recommended: independent substrate (keeps Phase 3 reversible without touching the live chat path); the choice is a human decision. |
| **F-4** | "frozen 17-tool registry" (V2 prose, Phase 1A plan). | Registry is frozen at **21** since CR-2A (PR #9); tests pin 21; `AI_CONTEXT.md` says 21. | Phase 3's invariant is "no tool added by implication beyond the versioned 21-tool manifest"; any future model-facing delegation surface is a registry CR. |
| **F-5** | Phase 2 plan: "issue #7 (Phase 1B) **open**". | `gh api …/issues/7`: state **closed**, `state_reason: completed`, `closed_at 2026-12-02T11:56:08Z`. | Discrepancy resolved from primary evidence; no Phase 1B reopening implied. Phase 3 must file its **own** issue(s) (TBD numbers). |
| **F-6** | §4: RASQ verdicts are `verified \| failed \| stale \| absent`. | `src/lib/verification/verdict.ts`: `VerificationVerdict` has **seven** values — `not-configured`, `unlinked`, `absent`, `verified`, `failed`, `inconclusive`, `stale` — with `verdictRank()` ordering and `VERDICT_METHOD = "radof-verification.v1"`; `projectVerdict()` is pure; staleness threshold 336 h; snapshots store `verdict` (`verification_snapshots`, schema ~line 756). RASQ connectivity is env-gated off by default (`verification/policy.ts`: no `RASQ_BASE_URL` ⇒ links-only, "not configured", never "verified"). | The gate combination table (3D, §4.3) must be defined over all seven values, fail-closed; the V2 four-value shorthand is treated as incomplete prose, not the contract. |
| **F-7** | §2: store durable `externalTaskId` in `orchestration_events`. | `orchestration_events` (schema ~line 1120) is bound to **employee accounts** (`actorEmployeeAccountId` NOT NULL FK), has a fixed action vocabulary (`mapping_created … fallback_task_completed`), and a nullable `external_task_id`. | Reusing it for multi-agent SDLC tasks would mix bounded contexts and force FK/vocabulary changes to an existing table. Recommended: new additive task tables (D2); `orchestration_events` stays as-is. |
| **F-8** | §10: "Implementation only in the Phase 2 sandbox". | `sandbox-worker/README.md`: fixed in-process `wc`/SHA-256 only; "launches no shell or child process and produces no artifacts"; no route or model tool invokes the wrapper; evidence file: no local container execution, CI-only topology proof. | Dogfooding (3F) cannot include agent-authored code execution in Phase 3. Its implementable scope is read-only triage, plan/ADR drafting (with human Plan Approval), and verification-evidence stages; implementation/release remain human until prerequisite **P-2** lands with its own threat model and approval. |
| **F-9** | §2: enforce multi-model diversity "as already modeled in `AgentSwarmControl.tsx`'s 3-distinct-model rule". | Verified: `src/app/api/employee/smart-workstation/swarm/route.ts:185` sets `minimumWorkers: 3`; `src/components/employee/AgentSwarmControl.tsx:68-70` computes `distinctWorkerModels` and requires `workerCount >= minimumWorkers && distinctWorkerModels >= minimumWorkers`. That rule governs the **external** Agent Swarm API dispatch UI, not RATIH-internal sub-agents. | Phase 3 may reuse the *pattern* (distinct model slots per reviewer/implementer pair) for reviewer separation (3D), but must not claim the swarm rule already governs internal delegation. |
| **F-10** | §9: `ai_calls` telemetry "not yet a durable parent/child run trace". | Confirmed: `aiCalls` (schema ~line 632) has `callId`, `workflow`, `actorId/actorName`, provider-reported token counts only, `usageSource: provider\|missing`, and the comment "Estimates never land in these columns"; no parent/run/delegation correlation columns. | 3E adds additive correlation + observational cost labeling; authoritative postings stay separate (D4). No estimate may ever be written into the provider-reported columns. |

### 2.4 DeepAgents JavaScript package & API validation (summary — Appendix A is normative)

Retrieved **2026-12-02 UTC** from `https://registry.npmjs.org/deepagents` (dist-tags: `latest = 1.17.1`; 81 versions) and the exact locked artifact `deepagents-1.17.1.tgz` (899,111 bytes; SHA-512 recomputed = `package-lock.json` integrity). Declarations read from `package/dist/index.d.ts` and `package/dist/agent-bBv-mZcr.d.ts`; runtime presence confirmed in `dist/langsmith-BOCLhUQF.js` (the chunk that implements both middlewares, re-exported by `index.js`/`node.js`).

- **Present in JS 1.17.1:** `createSubAgentMiddleware(options)` (backs the **`task`** tool — d.ts comment "SubAgentMiddleware backs the `task` tool"; tool schema `{ description: string, subagent_type: string }`), `SubAgent` spec (`name`, `description`, `systemPrompt?`, `mode?: "isolated"|"fork"` (fork experimental), `tools?: StructuredTool[]`, `model?`, `middleware?`, `interruptOn?` (**requires a checkpointer**), `skills?`, `responseFormat?` (structured findings returned to the parent as a JSON-serialized ToolMessage), `permissions?` (full replacement, not merge)), `CompiledSubAgent`, `createSubAgent(spec)`, `GENERAL_PURPOSE_SUBAGENT` (auto-added by default), `createAsyncSubAgentMiddleware`, `AsyncSubAgent`, `isAsyncSubAgent`, `AsyncTask`, `AsyncTaskStatus`, `TaskEvent`, `ASYNC_TASK_SYSTEM_PROMPT`, `TASK_SYSTEM_PROMPT`.
- **Absent from JS 1.17.1:** any `Rubric*` symbol (F-1). Python-only alternative documented with permalinks in Appendix A.
- **Peer/runtime context:** peers `@langchain/core ^1.3.7`, `@langchain/langgraph ^1.6.1`, `@langchain/langgraph-checkpoint ^1.2.0`, `@langchain/langgraph-sdk ^1.9.23||^2.0.1` (lockfile resolves 1.17.0), `langchain ^1.6.4`, `langsmith >=0.11.0 <1.0.0`; optional peers `@langchain/anthropic`/`@langchain/openai` are **absent** from the lockfile. Phase 2's recorded finding that `createDeepAgent` cannot exclude `FilesystemMiddleware`/`SubAgentMiddleware` (and would register `delete`/`execute` filesystem tools) was read from the same artifact and stands (Phase 2 plan Appendix A); it was not re-extracted this session beyond confirming the export list.
- **Repository usage:** `deepagents@^1.17.1` is declared in `package.json` and locked, but **imported by no file** under `src/`, `scripts/`, or `tests/` (grep, this session). Any first runtime import is unvalidated (Phase 2 F-12 stands).

### 2.5 Prerequisite readiness table

| # | Prerequisite | Status | Evidence / what must happen | Blocks |
| :--- | :--- | :--- | :--- | :--- |
| **P-1** | Durable orchestration host decision (F-3) | **DECIDED 2026-12-02 — D1 Option A** (§12.1) | Owner-delegated decision recorded: the Phase 3-independent substrate is approved (own durable runs; chat path untouched; `DEEPAGENT_CORE_ENABLED` stays off); no Phase 1A completion CR is required for Phase 3; JS-middleware adoption remains a documented future option. Implementation still awaits plan approval and each sub-CR's own approval. | — (decided) |
| **P-2** | Broader execution capability (coding/shell sandbox or provisioner) | **BLOCKED — separate CR, explicitly out of Phase 3 scope (F-8)** | New threat model, approval, isolation and egress design; Phase 2's worker is `wc`/SHA-256-only. Until it exists, 3F's implementation stage stays human/branch-based. | 3F (implementation stage only) |
| **P-3** | Rubric design without `RubricMiddleware` (F-1) | **DECIDED 2026-12-02 — D3/D3b approved as recommended** (§12.3–§12.4) | The RATIH-local evaluator design in §3.3 is approved, including the fail-closed D3b mapping; no external package dependency. | — (decided) |
| **P-4** | Async durability topology (F-2/F-7) | **DECIDED 2026-12-02 — D2 Option A** (§12.2) | RATIH-local durable task ledger + bounded reconciliation runner approved; `orchestration_events` not reused; sidecar extension rejected (noop-only contract; CI grep forbids spawning under `sidecar/app`); Agent Protocol adoption deferred to a separate future CR including an egress decision. | — (decided) |
| **P-5** | Issue/PR state hygiene (F-5) | **RESOLVED** | #5 and #7 closed (not reused); Phase 3 issues filed 2026-12-02 after Stage 3 GO: tracking **#18** + sub-issues **#19–#24** (3A–3F, §12.10). | — |
| **P-6** | Named human security reviewer, second approver, canary owner, staging environment | **RESOLVED for role seats (owner-assumed 2026-12-02); staging class designated, concrete instance TBD** | Owner confirmed (2026-12-02 UTC) that all human approvals/decision requests are sent to the owner's email (syukri.suwandha.1981@gmail.com) and explicitly assumes the security-reviewer, second-approver, and canary-owner/release-operator seats for all sub-CRs (§12.11); one person holding both XL approval seats is a recorded, owner-accepted separation-of-duties consequence. Staging environment: the owner designated the **staging-environment class** (2026-12-02: "the environment will be staging environment"); the concrete staging instance (host/target) must still be named by the owner before any canary — none exists in repo evidence and none is invented (§10.2). Runtime approval mail, once the app is deployed, uses the existing `TOOL_APPROVER_EMAILS`/`EMAIL_*` config (an operator action in a later operational CR, not here). | Canary/staging runs (instance naming); security-review record: every sub-CR (reviewer named) |
| **P-7** | Phase 2 evidence limits not inherited as assumptions | **OPEN — carried into 3A** | CR-2B treated thread identity as a trusted caller precondition; 3A must make child membership **DB-verified** (`project_members` + `agents.isRetired`) at delegation time. Node 20 clean-checkout runs happen in CI, not locally. | 3A |
| **P-8** | Required-check branch protection / critical npm audit item | **OPEN — unverifiable here** | Branch-protection API returns 403 for this token; rulesets empty. npm audit item keeps its separate ownership (V2). Neither is claimed resolved; neither blocks planning, both must be re-checked before any enablement. | Production enablement only |

---

## 3. Options Considered, Recommendation, Trade-offs & Reversibility

### 3.1 D1 — Delegation identity & execution host

| Dimension | **A — RATIH-local delegation runtime; deepagents stays type-only/unimported (Recommended)** | B — Adopt JS `createSubAgentMiddleware` + `createDeepAgent` behind a durable graph | C — Extend the seeded swarm SQL + prompts only |
| :--- | :--- | :--- | :--- |
| Identity binding | Child principal built server-side from `agents` + `project_members` (membership re-checked per delegation), child's own `ai_models` row (`provider`, `modelId`, `keySlot`), child's own rank; tool calls flow through the **unchanged** orchestrator as `{ agentId: childId, source: "ai" }` (`ToolExecutionContext.principal`, `contracts.ts:51`; `ToolSource` already includes `"ai"`, used by `chat-loop.ts:91,201`). | Same identity rules, but enforced inside library middleware whose `task` tool is model-facing; `interruptOn` requires a checkpointer; child `permissions` **replace** (not merge) parent rules — a fail-open trap if misused (Phase 2 F-3). | No runtime identity at all (V2's current-state complaint). |
| Registry / tool surface | Zero new external tools; delegation is an internal server-only capability (Phase 1A `write_todos` / Phase 2 D2 precedent); absence from `listTools()` is asserted by tests. | `createDeepAgent` adds `task` + 8 filesystem tools incl. `execute`/`delete` by implication (Phase 2 Appendix A); excluding them is impossible (`REQUIRED_MIDDLEWARE_NAMES`); first runtime import unvalidated. | None — but also no capability. |
| Dependency risk | None (no import; optional type-only use proven by a WP spike like Phase 2 WP-B0). | Unvalidated runtime import of `deepagents` + peers into the request path; optional provider peers absent from the lockfile. | None. |
| Reversibility | Delete `src/lib/sdlc-harness/delegation/**`; flag off; no schema coupling beyond additive tables. | Would entangle the chat/graph path and require an adoption CR to unwind. | Reversible but achieves nothing. |

**Recommendation: A.** Option C is rejected (it is the status quo V2 criticizes). Option B stays a documented future path: if the team later wants the library middleware, it needs its own adoption CR proving the runtime import, the `task`-tool classification (internal vs registry), permission semantics, and checkpointer requirements. Under A, the parent/child contract is a RATIH-owned, testable module; the JS middleware APIs remain validated reference material (Appendix A) so a future adoption does not restart discovery.

### 3.2 D2 — Durable asynchronous work topology

| Dimension | **A — RATIH-local durable task ledger + bounded reconciliation runner (Recommended)** | B — JS `createAsyncSubAgentMiddleware` against an Agent Protocol server | C — Extend the Phase 1B sidecar |
| :--- | :--- | :--- | :--- |
| What "durable" means | New additive tables: `agent_async_tasks` (id, parent thread/run, child agent id, assignment hash, status, idempotency key, external task id, attempt count, deadlines, timestamps) + append-only `agent_async_task_events`. CAS claim (`queued→running→terminal`), exactly the proven Phase 1A continuation pattern (`continuations.ts`), reused for restart recovery. | Task state lives in the `asyncTasks` **graph state channel** on a live durable graph; completion delivery via `webhook`/`notifyParent` (both experimental per d.ts); requires an Agent Protocol-compliant server — the control plane serving one, or LangGraph Platform/self-hosted (new egress + credentials = V2 deferred network CR). | None available. |
| Idempotency / replay | Unique `(parent_thread_id, parent_run_id, assignment_hash)` launch key; launch is CAS; reconciliation re-scans non-terminal tasks after restart; stale/duplicate completion rejected by status CAS + task id + attempt binding. | Middleware dedupes by `taskId == threadId` on the remote server; RATIH would still need its own ledger to bind results to governed state and to survive graph-state loss. | In-memory idempotency only; resets on restart (ADR-0003 §4.5). |
| Cancellation / timeout / cleanup | Explicit `cancel_requested` → `cancelled` CAS; per-task deadline sweeper; parent resumption enqueues through the same bounded runner; no fire-and-forget: every state change is a ledger row. | `cancel_async_task` exists but is experimental-adjacent; cleanup semantics live on the remote server. | No-op only. |
| Contract violations | None: no sidecar change, no new egress, no graph-host dependency beyond P-1. | Violates "control plane is sole owner" only if a *managed* platform is chosen; a self-hosted Agent Protocol endpoint is a new authenticated surface needing its own design; experimental APIs (`notifyParent`, `updateStrategy`, fork mode) are subject to change per d.ts. | Breaks the `noop`-only contract, ADR-0003, and the `sidecar-verify` CI grep. |
| Reversibility | Flag off; tables remain unreferenced (Phase 2 §10.4 precedent); drop in a later cleanup CR. | Would leave a new server surface + egress decision in the tree. | Would require a contract fork. |

**Recommendation: A**, with the JS async middleware recorded as the future adoption path **only if** P-1's host exists and an Agent Protocol server decision (including egress) is made separately. Option C is rejected outright. F-7 stands: `orchestration_events` is not reused; new additive tables carry the async identity.

### 3.3 D3 — Independent phase-gate evaluation & rubric

| Dimension | **A — RATIH-local typed criteria + deterministic/RASQ combination + advisory model grading + human gate (Recommended)** | B — Wait for/adopt a JS `RubricMiddleware`-equivalent | C — Keep advisory CTO/COO review only (status quo extended) |
| :--- | :--- | :--- | :--- |
| Independence | Reviewer identity separation enforced server-side: the grading reviewer agent id (and where configured, model slot/keySlot) must differ from the artifact author/implementer id; mirrors the distinct-model pattern (F-9) and workflow §9 ("Can the implementing agent also be the reviewer? No."). | Does not exist in JS (F-1); adoption would first need a package release + validation CR. | No typed criteria; `reviewPhaseDecision` stays prose-level. |
| Determinism | Criteria are typed `Criterion[]` per phase (extending `SDLC_PHASES[i].reviewFocus` in `src/lib/sdlc.ts`): id, text, evidence kind (`sdlc_artifact` \| `project_report` \| `rasq_verdict` \| `traceability` \| `human`), mode (`deterministic` \| `advisory-model` \| `human`), blocking severity. Deterministic checks read stored state only; model grading emits a bounded schema (`satisfied/needs_revision/failed` per criterion + gap text — the Python rubric vocabulary reused **as a design reference only**, not as a package dependency) and is stored as advisory evidence with provenance (`VERDICT_METHOD`-style method string). | — | — |
| RASQ combination | Table over **all seven** `VerificationVerdict` values (F-6): `verified` → eligible; `failed` → blocked; `stale` → blocked pending refresh or recorded human risk acceptance; `absent`/`inconclusive`/`not-configured`/`unlinked` → blocked for gate phases by default (fail-closed); the exact per-phase mapping is decision D3b because RASQ is off by default and many projects legitimately have no link yet. | — | — |
| Authority | **No automatic phase completion.** `writeProjectPhaseStatus` gains a flag-gated server-side guard: `completed` on a gate phase requires (i) a recorded human gate decision (staff action, append-only) and (ii) when the RASQ verdict is `failed`/`stale`/absent-by-policy, an explicit recorded **risk acceptance** (staff-only, reason, actor, optional expiry). Next-phase auto-start (existing behaviour) only runs behind the same guard. Auto-advance by model/rubric is impossible: nothing in the path calls a model to decide completion. | — | — |
| Reversibility | Flag off ⇒ byte-identical legacy behaviour (guard skipped); additive tables/columns unreferenced. | Not applicable until a package exists. | — |

**Recommendation: A.** B is rejected as a Phase 3 dependency (it cannot be planned against a non-existent API; revisiting when the JS package ships it is a follow-up). C is insufficient: advisory prose cannot satisfy "typed criteria for all seven phases" or the RASQ combination rule, though `reviewPhaseDecision` output may be surfaced **as** advisory evidence inside A.

### 3.4 D4 — Financial governance

| Dimension | **A — Observational estimates + separate idempotent cost ledger + staff-managed pricing; promotion to `finance_entries` only as a governed staff action (Recommended)** | B — Post model spend directly into `finance_entries` automatically | C — No accounting; telemetry only |
| :--- | :--- | :--- | :--- |
| Pricing ownership | New additive `model_pricing` table (provider, modelId, currency minor units per 1M input/output tokens, effective-from/to, source label, created-by staff id). Staff (human) maintains it; models never set prices; absent pricing ⇒ cost is `unknown`, never guessed. | Same pricing need. | None. |
| Usage gaps | `ai_calls` already separates provider-reported counts (`usageSource: provider\|missing`, "Estimates never land in these columns"). Phase 3 adds **additive** correlation columns (delegation/task/run ids) and keeps estimates in separate observational fields/tables labeled with method + confidence, exactly per V2 §9. | Estimates would flow into an authoritative human ledger — untraceable rows violate the table's own contract ("a figure that cannot be traced to a row here does not exist" is the revenue-ledger rule; `finance_entries` is human/staff-created with `createdById`). | No budget enforcement possible. |
| Authoritative postings | New additive append-only `agent_cost_postings` (unique posting key ⇒ idempotent; references task/run/call ids; integer minor units; no UPDATE/DELETE). Promotion into `finance_entries` is a **staff server action** (mirrors the CR-2C publish pattern), never automatic. | Automatic postings change the meaning of a staff-owned ledger and create an unaudited write path. | — |
| Budgets / breakers | Additive budget config (scope: project \| agent \| run; default off); a breaker **pauses** background async tasks (3C `paused` status) and refuses new launches; resume is a human or recorded-policy action; every breaker event is append-only. Foreground human-initiated work is never blocked by a breaker (decision D4b confirms). | Same. | — |
| Reversibility | Flags off; tables unreferenced; postings are additive rows. | Would require ledger corrections (new adjustment rows) to undo. | — |

**Recommendation: A.** C fails the Phase 3 mandate ("financial token-cost accounting/budget controls"). B is rejected for the auditability reasons above; if the owner prefers direct `finance_entries` postings, that is decision **D4b** and needs the ledger-semantics change approved explicitly.

### 3.5 D5 — Flags & configuration

New `SDLC_*` names only, exact-literal semantics matching the existing convention (`SDLC_VFS_* === "true"`, `TOOL_* === "1"`), one master gate per subsystem, every default `false`, every literal `process.env` read documented in `.env.example` (enforced by `tests/env-example.test.mjs`). Proposed names (approval required, §12.7): `SDLC_DELEGATION_ENABLED`, `SDLC_FANOUT_MEETINGS_ENABLED`, `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED`, `SDLC_ASYNC_TASKS_ENABLED`, `SDLC_PHASE_GATES_ENABLED`, `SDLC_RISK_ACCEPTANCE_ENABLED`, `SDLC_MODEL_COST_ENABLED`, `SDLC_COST_BUDGETS_ENABLED`, `SDLC_CR_DOGFOOD_ENABLED`. No existing `TOOL_*`, `DEEPAGENT_*`, `SIDECAR_*`, `SANDBOX_*` or `SDLC_VFS_*` name is redefined, reused, or aliased. Rollback for every subsystem is flag-off + revert; additive DB objects stay (Phase 2 §10.4 precedent) and are dropped only in a later cleanup CR.

---

## 4. Trust Boundaries & Data Flow (normative for implementation)

Actors and trust levels: **H** = human (staff session, CSRF+session guarded), **S** = server-resolved identity (never client-supplied), **M** = model output (advisory only), **X** = external system (provider, RASQ, worker). Red lines: no child inherits parent rank/credentials; no sidecar/worker touches the primary DB or control-plane secrets; no model/rubric output writes governed state directly; the 21-tool registry, approval CAS, and session model are unchanged.

### 4.1 Synchronous identity-bound delegation (fan-out/fan-in)

```mermaid
sequenceDiagram
  autonumber
  participant H as Human staff (server action / chat)
  participant P as Parent orchestrator (S)
  participant D as delegation runtime (S, server-only)
  participant DB as libSQL
  participant C1 as Child sub-agent run #1 (S: childId)
  participant C2 as Child sub-agent run #2 (S: childId)
  participant O as Tool orchestrator (unchanged, CAS)
  participant A as Human approver (write tools)

  H->>P: conveneMeeting / generatePhaseArtifacts (flag SDLC_FANOUT_* = "true")
  P->>D: dispatch(assignment[], parentThreadId, parentRunId)
  D->>DB: re-check each child: agents row (rank, modelId, isRetired=false) + project_members(projectId, childId)  [P-7]
  alt membership/rank/retirement check fails
    D-->>P: typed refusal (no partial fan-out); bounded error, no child content
  end
  D->>D: build per-child context: visibleContexts(childRank) + assigned skills + assignment brief only (isolated; never the parent transcript)
  par fan-out (bounded concurrency)
    D->>C1: run(childIdentity, brief) with child's own ai_models config
    C1->>O: tool call as principal {agentId: child1, source:"ai"}
    O->>A: write-class tool → awaiting_approval (existing CAS + human decision)
    A-->>O: approve/reject (unchanged semantics)
  and
    D->>C2: run(childIdentity, brief)
  end
  C1-->>D: bounded structured findings + risks + evidence refs (zod schema; size-capped)
  C2-->>D: bounded structured findings + risks + evidence refs
  D-->>P: aggregated envelope (only bounded findings; no child transcripts, no secrets)
  P-->>H: transcript/report draft marked source="model", advisory; deterministic local fallback unchanged when flags off or no key
```

Boundaries enforced here: child identity is re-resolved from the DB at dispatch time (membership can change mid-project); each child sees only rank-filtered context and its own brief; child tool calls are authorized/audited under the **child's** id through the unchanged orchestrator (approval challenges, TTL, CAS, single executor); returned payloads are bounded structured data validated before they enter parent state (prompt-injection containment, §7 T-7); nothing in this path writes `tasks`, `project_sprints`, `project_phases`, or `finance_*`.

### 4.2 Durable asynchronous work (launch → reconcile → resume)

```mermaid
stateDiagram-v2
  [*] --> queued: launch (CAS on unique parent+assignment hash; idempotency key)
  queued --> running: bounded runner claims (worker_id, attempt, claimed_at)
  running --> succeeded: child run completes; bounded result stored
  running --> failed: terminal error (bounded category)
  running --> timed_out: deadline sweeper fires
  queued --> cancelled: cancel_requested CAS (before start)
  running --> cancel_requested: cancel (idempotent; runner observes at checkpoint)
  cancel_requested --> cancelled: process group/run stopped; cleanup recorded
  running --> paused: budget breaker (D4) or operator pause
  paused --> queued: human/policy resume (append-only event)
  succeeded --> [*]: parent resumption enqueued (continuation-style, bounded)
  failed --> [*]: parent notified; bounded repair loop at most N, then human escalation
  timed_out --> [*]: parent notified; no auto-retry without a new task id
  cancelled --> [*]
```

```mermaid
sequenceDiagram
  autonumber
  participant H as Human (launch/cancel/resume decisions)
  participant R as Reconciliation runner (S, bounded)
  participant T as agent_async_tasks (S ledger)
  participant X as Executor surface (control-plane child run only in 3C)
  participant P as Parent thread/run (S)

  H->>T: launch (idempotency key, parent bindings, child id, assignment hash)
  R->>T: CAS claim queued→running (one winner; duplicates no-op)
  R->>X: execute bounded child work (no shell; no new execution surface — P-2 boundary)
  Note over R,T: restart at any point
  R->>T: on boot/schedule: re-scan non-terminal rows; reclaim expired claims (attempt+1, bounded)
  R->>T: stale/duplicate completion → rejected by status CAS + attempt binding
  X-->>R: bounded result or error category
  R->>T: terminal row + append-only event (redacted)
  R->>P: enqueue parent resumption (same bounded runner; never duplicates tool execution)
  H->>T: cancel / pause / resume (each an append-only decision row)
```

Ownership & failure semantics (normative): the **control plane** owns the ledger, the runner, and parent resumption; there is no fire-and-forget path — every transition is a CAS-verified row plus an append-only event; timeouts are enforced by deadline sweeps, not by hope; a crashed runner's claims expire and are reclaimed at most `max_attempts` times, then `dead_letter` + human escalation; callbacks (if any future surface adds one) must be authenticated, replay-protected (timestamp+nonce+idempotency key, the sidecar/sandbox pattern), and bound to `taskId + attempt`, and are treated as **advisory status hints only** — the ledger remains authoritative until a CAS-verified terminal transition.

### 4.3 Independent phase-gate evaluation (human checkpoint + risk acceptance)

```mermaid
sequenceDiagram
  autonumber
  participant H as Human staff (gate decision)
  participant G as Gate evaluator (S, server-only)
  participant A as Artifact/evidence store (sdlc_artifacts, project_reports, verification_snapshots)
  participant M as Advisory model grader (M, separate reviewer identity + model slot)
  participant PS as project-phase-service (guarded)

  H->>G: request gate evaluation for (project, phase)
  G->>A: deterministic checks: required artifacts exist/published, criteria coverage, traceability counts
  G->>A: read latest RASQ snapshot → projectVerdict() (all 7 values; staleness rule)
  opt advisory grading enabled
    G->>M: grade transcript/artifacts against typed Criterion[] (reviewer id ≠ author id enforced; distinct model slot where configured)
    M-->>G: bounded schema per criterion (satisfied/needs_revision/failed + gap) — stored as ADVISORY evidence with method string
  end
  G-->>H: gate dossier: deterministic results + verdict combination + advisory grading + unresolved gaps (never a decision)
  alt verdict eligible AND no blocking gap
    H->>PS: writeProjectPhaseStatus(completed) via staff action
    PS->>G: flag-gated guard re-checks inside the same transaction path
    PS->>PS: append phase_gate_decision (actor, dossier ref) + existing project_activity
  else verdict failed/stale/blocked-by-policy
    H->>PS: explicit risk acceptance (staff-only, reason, actor, optional expiry) — append-only
    PS->>G: guard accepts only a recorded, unexpired risk acceptance
  end
  Note over G,M: no model/rubric output can call PS; auto-advance only runs behind the same guard
```

### 4.4 Financial governance flow

```mermaid
sequenceDiagram
  autonumber
  participant U as Provider usage (X)
  participant T as ai_calls (additive correlation cols)
  participant E as Cost estimator (S)
  participant L as agent_cost_postings (S, idempotent)
  participant B as Budgets/breaker (S)
  participant H as Human staff (CFO/CEO/CTO-gated views; pricing maintenance)
  participant W as Async tasks (3C ledger)

  U->>T: one row per provider attempt; usageSource=provider|missing (unchanged columns)
  T->>E: estimate = tokens × model_pricing (only when BOTH exist; else cost="unknown", method labeled)
  E->>L: idempotent posting per (task/run/call key); integer minor units; append-only
  L->>B: accumulate per scope; over budget → breaker opens
  B->>W: pause background tasks (paused status; append-only event); refuse new launches
  H->>B: review, adjust budget, resume (human action, recorded)
  H->>L: promote a posting into finance_entries via staff server action (D4b) — never automatic
  Note over E: estimates never touch provider-reported columns; missing usage/pricing ⇒ "unknown", never a number
```

### 4.5 CR-workflow dogfooding (conditional — 3F, last)

```mermaid
sequenceDiagram
  autonumber
  participant H as Human requester/reviewer (all gates)
  participant TR as Triage (read-only, subordinate child identity)
  participant PA as Plan/ADR author (child identity; drafting ≠ approval)
  participant IM as Implementation (HUMAN / branch-based until P-2)
  participant VF as Verifier (read-only; clean checkout evidence)
  participant GR as Gate graph controller (S)

  H->>TR: CR filed (issue template; issue number assigned by humans)
  TR-->>H: classification comment (size/risk/domain/paths) — may not approve scope
  H->>PA: proceed (human triage decision)
  PA-->>H: plan + mini-ADR draft committed under docs/change-requests|adr naming rule
  H->>PA: explicit human Plan Approval for L/XL (workflow §4 Stage 2) — graph cannot self-approve
  IM-->>VF: PR opened (human or, post-P-2, sandboxed agent)
  VF-->>H: verification evidence pasted (typecheck/lint/build/scratch migration; max 3 repair loops then escalate)
  H->>GR: human review & merge (workflow §4 Stage 6); release (§4 Stage 7) stay human
  Note over GR: graph observes/records status; it never merges, releases, accepts risk, or flips flags
```

---

## 5. Sub-CR Decomposition & Dependency Graph

Smallest safe decomposition: **six sub-CRs** (3A–3F) plus two out-of-scope prerequisites (P-1 host completion option, P-2 execution capability). Each sub-CR is one branch, one PR, its own plan approval, its own evidence file (`docs/change-requests/evidence/phase3-cr-3x.md`, Phase 2 convention), and its own rollback.

```mermaid
graph LR
  P1[P-1 host decision] --> B[CR-3B fan-out/fan-in]
  P1 --> C[CR-3C durable async]
  A[CR-3A identity substrate] --> B
  A --> C
  A --> D[CR-3D phase gates]
  A --> E[CR-3E financial governance]
  C --> E2[3E pause/resume integration]
  C -.-> E
  B --> F[CR-3F dogfooding - CONDITIONAL]
  C --> F
  D --> F
  E --> F
  P2[P-2 execution capability - separate CR] -.-> F
```

| Sub-CR | Depends on | Parallelizable with | Why / why not |
| :--- | :--- | :--- | :--- |
| **3A — Delegation identity & context substrate** | Plan approval (P-6 reviewer seats owner-assumed 2026-12-02, §12.11) | nothing (first) | Everything binds child identity to it; smallest vertical slice; no behaviour change (flag off). |
| **3B — Synchronous fan-out/fan-in** | 3A, P-1 (D1) | 3C, 3D after 3A merges | Touches `meetings.ts`/`sdlc-reports.ts`; distinct files from 3C/3D, but shares `schema.ts`/`.env.example` — sequence additive migrations (Phase 2 §7.2 risk 20 precedent). |
| **3C — Durable asynchronous work** | 3A, P-4 (D2) | 3B, 3D after 3A merges | New tables + runner; no chat-path coupling under recommended D1-A. |
| **3D — Independent phase-gate evaluation** | 3A, P-3 (D3), D3b (RASQ mapping) | 3B, 3C after 3A merges | Touches `project-phase-service.ts` + `sdlc.ts`; sensitive path ⇒ its own security review; criteria tables are additive. |
| **3E — Financial governance** | 3A (correlation ids); 3C for pause/resume | 3B/3D for schema+estimation slices; **posting/breaker semantics need 3C** | Finance is integer-minor-unit sensitive; keep pricing/telemetry slices separate from ledger semantics. |
| **3F — CR dogfooding** | 3A–3E exit evidence **independently verified**, P-2 decision for any implementation-stage automation | nothing (last) | V2 §10: encode only after durable recovery, authorization, sandboxing, artifacts, evaluation, human gates are verified. **Blocked** until then; first slice restricted to read-only triage + plan drafting + verification evidence (F-8). |

Merge-order constraints (to avoid concurrent edits to shared files): `src/db/schema.ts` + `drizzle/` migrations are sequenced **3A → 3C → 3D → 3E** (each adds only its own additive objects); `.env.example` and CI additions follow the same order; no sub-CR edits `compose.yaml`, `Dockerfile`, `sidecar/**`, or `sandbox-worker/**`.

---

## 6. Ordered Work Packages per Sub-CR (paths, acceptance criteria, commits, rollback)

Every WP lands with its flag `false`; every commit keeps the Node gate green; no WP changes an existing runtime path while its flag is off. Test evidence = the named test file(s) + CI jobs; "clean-checkout CI" means `ci.yml` green on Node 20 **and** 22 at the sub-CR head (the authoritative run, per P-8 hygiene).

### CR-3A — Delegation identity & context substrate

| WP | Scope | Key paths | Acceptance criteria & test evidence | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| WP-A1 | Child principal resolution: DB-verified `project_members` + `agents` (rank, `modelId`→`ai_models`, `isRetired`); typed refusal for unknown/retired/non-member/unknown-rank; no field from request input. | `src/lib/sdlc-harness/delegation/identity.ts` | Unit: member/non-member, retired, rank ladder (10 values), model-slot resolution; refusal text bounded ≤300 chars, no child content. `tests/sdlc-delegation-identity.test.mjs`. | `feat(cr-<n>): resolve identity-bound delegation principals` |
| WP-A2 | Rank-filtered child context builder: `visibleContexts(childRank)` + assigned skills + brief only; isolated (never parent transcript); byte caps. | `src/lib/sdlc-harness/delegation/context.ts` | Unit: staff child cannot see manager-audience context; cross-project refusal; cap enforcement. `tests/sdlc-delegation-context.test.mjs`. | `feat(cr-<n>): build rank-filtered isolated child context` |
| WP-A3 | Bounded structured findings schema (zod): findings/risks/evidence refs with size caps and redaction; child tool principal `{agentId, source:"ai"}` passthrough to the **unchanged** orchestrator. | `src/lib/sdlc-harness/delegation/contracts.ts` | Unit: oversized/hostile payloads rejected or truncated with `truncated:true`; principal shape matches `ToolExecutionContext`; registry still 21 (`tests/tooling-loader.test.mjs` unmodified and passing). | `feat(cr-<n>): add bounded delegation contracts` |
| WP-A4 | Flags, env docs, audit events (`sdlc.delegation.*`, redacted), QA harness `npm run qa:delegation` (scratch DB). | `src/lib/sdlc-harness/delegation/flags.ts`, `.env.example`, `scripts/qa-delegation.mjs` | `tests/env-example.test.mjs` passes; flag-off ⇒ zero DB reads (query-counting test); QA harness exits non-zero on any refusal/bound violation. | `test(cr-<n>): cover delegation flags bounds and qa harness` |

**Rollback 3A:** flag off; revert commits; no existing path depended on it.

### CR-3B — Synchronous fan-out/fan-in orchestration

| WP | Scope | Key paths | Acceptance criteria & test evidence | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| WP-B1 | Bounded parent dispatcher: concurrency cap, per-child timeout, per-child model-call budget hook (3E), fan-out refusal when any membership check fails (no partial dispatch of unverified children). | `src/lib/sdlc-harness/delegation/dispatch.ts` | Unit: cap enforcement, timeout, partial-failure policy; concurrency test with fake executor. `tests/sdlc-delegation-dispatch.test.mjs`. | `feat(cr-<n>): add bounded delegation dispatcher` |
| WP-B2 | `conveneMeeting` fan-out mode behind `SDLC_FANOUT_MEETINGS_ENABLED`: per-child isolated runs, transcript assembled **only** from bounded findings; deterministic `localDiscussion` fallback byte-identical when flag off or no key. | `src/lib/meetings.ts` | Snapshot: flag-off prompt/output identical to baseline; flag-on with no key ⇒ local fallback; child identities recorded in `ai_calls` (actorId = child). | `feat(cr-<n>): fan out meetings to identity-bound sub-agents` |
| WP-B3 | `generatePhaseArtifacts` fan-in mode behind `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED`: Architecture/DevSecOps/SQA children produce bounded review findings consumed as advisory sections; publish path unchanged (staff action). | `src/lib/sdlc-reports.ts`, `src/lib/sdlc-harness/delegation/reports.ts` | Snapshot tests; no `project_reports` write without the existing staff path; source labels stay honest (`source:"model"`). | `feat(cr-<n>): fan in phase artifacts from sub-agent reviews` |
| WP-B4 | Upgrade planning only: `src/lib/agent-swarm.ts` is **not** rewired to fire-and-forget in 3B; its 3 s proxy remains as-is until 3C/P-4 decision lands (documented here so reviewers do not expect a change). | — | Diff review; `tests/agent-swarm.test.mjs` unchanged and green. | — |
| WP-B5 | Docs + `/guide` + evidence file. | `README.md`, `src/components/guide/diagrams.ts`, `docs/change-requests/evidence/phase3-cr-3b.md` | Docs match tested commands; no production-readiness claim. | `docs(cr-<n>): document delegation fan-out topology` |

**Rollback 3B:** either fan-out flag off ⇒ legacy single-call path; revert commits.

### CR-3C — Durable asynchronous work

| WP | Scope | Key paths | Acceptance criteria & test evidence | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| WP-C1 | Additive schema: `agent_async_tasks` (+ unique launch key, idempotency key, external task id, attempt, deadline, status) and `agent_async_task_events` (append-only); generated migration only. | `src/db/schema.ts`, `drizzle/<new>/` | `npm run db:generate`; scratch migration forward/backward; no hand-written SQL; old code runs on new schema. | `feat(cr-<n>): add durable async task ledger schema` |
| WP-C2 | Launch + CAS claim + idempotency (duplicate launch = no-op returning the existing task); parent bindings server-resolved. | `src/lib/sdlc-harness/async/tasks.ts` | Concurrency test: N concurrent launches ⇒ one task; duplicate idempotency key ⇒ same id; conflicting body hash ⇒ typed conflict. `tests/sdlc-async-tasks.test.mjs`. | `feat(cr-<n>): add idempotent async task launch` |
| WP-C3 | Bounded reconciliation runner: restart re-scan, expired-claim reclaim (attempt+1 ≤ max), deadline sweeper, cancel CAS (idempotent), `paused/resumed`, `dead_letter`; parent resumption enqueued through the bounded runner (reuses the continuation pattern; never re-executes a tool). | `src/lib/sdlc-harness/async/runner.ts`, `scripts/qa-async-reconcile.mjs` | Restart-recovery test (kill mid-run); stale/duplicate completion rejection; timeout ⇒ `timed_out` + cleanup row; cancel-after-terminal is a no-op. | `feat(cr-<n>): add bounded async reconciliation runner` |
| WP-C4 | Failure semantics + telemetry: bounded error categories, redacted events, `sdlc.async.*` audit; no fire-and-forget API surface (no exported function launches work outside the ledger). | same dir | Statement-spy test: every state change writes ledger + event; redaction canary. | `test(cr-<n>): cover async failure semantics and redaction` |
| WP-C5 | Docs + evidence file (incl. the §8 reconciliation matrix results). | `README.md`, `docs/guides/`, evidence file | Docs match tested commands. | `docs(cr-<n>): document durable async work` |

**Rollback 3C:** `SDLC_ASYNC_TASKS_ENABLED=false`; runner stops claiming; tables stay unreferenced; in-flight tasks reach terminal states via deadline sweeps before removal (documented in runbook).

### CR-3D — Independent phase-gate evaluation

| WP | Scope | Key paths | Acceptance criteria & test evidence | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| WP-D1 | Typed criteria catalogue: extend `SDLC_PHASES` entries with `Criterion[]` for all seven phases (ids, evidence kinds, modes, severity); pure module; existing `reviewFocus` strings retained. | `src/lib/sdlc.ts`, `src/lib/sdlc-harness/gates/criteria.ts` | Unit: all 7 phases have ≥1 deterministic criterion; catalogue is pure (no DB import); `reviewFocus` unchanged. `tests/sdlc-gate-criteria.test.mjs`. | `feat(cr-<n>): add typed phase-gate criteria` |
| WP-D2 | Gate evaluator: deterministic checks (artifacts via `sdlc_artifacts`/`project_reports`, traceability counts) + RASQ combination table over **all seven** verdicts (D3b mapping) + staleness rule (336 h, `VERDICT_METHOD` stored with results). | `src/lib/sdlc-harness/gates/evaluate.ts` | Matrix test per verdict value × gate phase; `failed`/`stale` block; absent/inconclusive/not-configured/unlinked fail closed per D3b; dossier is advisory-only output. | `feat(cr-<n>): evaluate gates against criteria and RASQ` |
| WP-D3 | Reviewer separation: grading reviewer agent id ≠ artifact author/implementer id, enforced server-side; distinct model slot where configured (pattern from F-9); advisory model grading bounded schema + provenance; repair loop ≤3 then human escalation (workflow §4). | `src/lib/sdlc-harness/gates/review.ts` | Unit: self-review attempt refused; collusion fixtures (same id, same slot) refused; grader output schema-validated and stored as advisory. | `feat(cr-<n>): enforce independent reviewer separation` |
| WP-D4 | Guarded phase writes: flag-gated check inside `writeProjectPhaseStatus` path; append-only `phase_gate_decisions` + `phase_risk_acceptances` tables; staff-only actions; next-phase auto-start only behind the same guard; **no** automatic completion anywhere. | `src/lib/project-phase-service.ts`, `src/app/actions.ts`, `drizzle/<new>/` | Test: `completed` without decision ⇒ refused when flag on; with recorded risk acceptance ⇒ allowed + recorded; flag off ⇒ legacy behaviour byte-identical; statement spy: no model path calls the writer. Security review mandatory (sensitive path). | `feat(cr-<n>): gate phase completion on human decisions` |
| WP-D5 | Surface advisory `reviewPhaseDecision` (existing POC review) inside the dossier as clearly-labeled advisory; docs + evidence file. | `src/lib/poc-approval-review.ts` (read-only reuse), docs | Dossier labels: deterministic / advisory-model / human; no "approved" wording from any model artifact. | `docs(cr-<n>): document phase-gate governance` |

**Rollback 3D:** `SDLC_PHASE_GATES_ENABLED=false` ⇒ `writeProjectPhaseStatus` behaves exactly as today; tables/columns unreferenced; revert commits.

### CR-3E — Financial governance

| WP | Scope | Key paths | Acceptance criteria & test evidence | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| WP-E1 | Additive `model_pricing` (staff-maintained; effective ranges; source label) + additive `ai_calls` correlation columns (nullable: delegation/task/run ids) — no change to provider-reported token columns or `usageSource`. | `src/db/schema.ts`, `drizzle/<new>/` | Migration additivity; old code runs on new schema; `ai_calls` "Estimates never land in these columns" contract re-asserted by test. | `feat(cr-<n>): add model pricing and cost correlation schema` |
| WP-E2 | Observational cost estimation: tokens × pricing **only when both exist**; else `cost="unknown"` + method label; estimates stored in separate observational fields, never in provider-reported columns; no savings/cost percentages claimed without data. | `src/lib/sdlc-harness/cost/estimate.ts` | Unit: missing usage ⇒ unknown; missing pricing ⇒ unknown; both ⇒ labeled estimate with method string; integer minor units; no floats. | `feat(cr-<n>): add labeled observational cost estimation` |
| WP-E3 | Idempotent append-only `agent_cost_postings` (unique posting key; references task/run/call; no UPDATE/DELETE); reconciliation sweep keyed by posting key (restart-safe). | `src/lib/sdlc-harness/cost/ledger.ts` | Duplicate posting ⇒ no-op; crash between estimate and posting ⇒ re-derivable; statement spy: append-only. | `feat(cr-<n>): add idempotent agent cost ledger` |
| WP-E4 | Budgets + circuit breakers (scope project/agent/run; default off): breaker pauses 3C background tasks and refuses new launches; resume is human/recorded-policy; append-only breaker events; foreground human work never blocked (D4b). | `src/lib/sdlc-harness/cost/budget.ts`, integration with `async/runner.ts` | Test: over-budget ⇒ pause + refuse; resume requires recorded decision; breaker never touches foreground paths. | `feat(cr-<n>): add cost budgets and breakers` |
| WP-E5 | Promotion path: staff server action promoting a posting into `finance_entries` (D4b default: manual promotion only); finance access rules (`financeAccess`) unchanged; docs + evidence file. | `src/app/actions.ts`, docs | Test: non-staff refused; promotion appends exactly one ledger row; `finance_entries` schema untouched. | `test(cr-<n>): cover cost promotion and finance access` |

**Rollback 3E:** `SDLC_MODEL_COST_ENABLED`/`SDLC_COST_BUDGETS_ENABLED=false`; postings stay as inert additive rows; revert commits.

### CR-3F — CR-workflow dogfooding (CONDITIONAL — last)

Entry gate (all must be true and evidenced before 3F planning is approved): 3A–3E merged with flags off **and** each independently verified on clean-checkout CI; P-1 host decision recorded; P-4 async topology recorded; a **separate** human decision on whether any implementation-stage automation may proceed given P-2 is unresolved (default: no — implementation stays human/branch-based).

| WP | Scope | Key paths | Acceptance criteria & test evidence | Commit boundary |
| :--- | :--- | :--- | :--- | :--- |
| WP-F1 | Read-only triage stage: classification under a subordinate child identity (3A) using read-only tool grants; may not approve scope; output is a bounded comment draft for a **human** to post (no direct GitHub write authority in 3F). | `src/lib/sdlc-harness/cr-graph/triage.ts` | Test: triage principal has read-class grants only; no write tool reachable; refusal on scope-approval attempts. | `feat(cr-<n>): add read-only CR triage stage` |
| WP-F2 | Plan/ADR drafting stage: drafts committed under `docs/change-requests/`/`docs/adr/` naming rule **on a branch via the existing governed file tools** (approval-required writes); drafting never constitutes Plan Approval; human approval recorded separately. | `src/lib/sdlc-harness/cr-graph/plan.ts` | Test: draft path cannot merge/approve; naming-rule validation; human-approval row required before "implementing" status. | `feat(cr-<n>): add CR plan drafting stage` |
| WP-F3 | Verification-evidence stage: read-only verifier runs the §8 standard commands on a clean checkout and pastes evidence; bounded repair loop ≤3 then fail-closed human escalation. | `src/lib/sdlc-harness/cr-graph/verify.ts` | Test: verifier has no write grants; loop cap enforced; escalation recorded. | `feat(cr-<n>): add CR verification evidence stage` |
| WP-F4 | Graph controller: status ledger over the CR stages (append-only events); explicit refusal paths for self-approval, merge, release, risk acceptance, flag flips, issue closing; merge/release remain human (workflow §4 Stages 6–7). | `src/lib/sdlc-harness/cr-graph/controller.ts` | Negative tests: every autonomous-authority attempt ⇒ typed refusal + audit event; graph cannot call `gh pr merge`, approvals, or phase writes. | `feat(cr-<n>): add CR graph controller with human gates` |
| WP-F5 | Docs (`/guide`, workflow cross-reference — workflow edits need their own CR approval), evidence file; **no** claim that agents execute implementation code (P-2 boundary restated in docs). | docs | Docs match tested commands; no overclaim. | `docs(cr-<n>): document CR dogfooding boundaries` |

**Rollback 3F:** `SDLC_CR_DOGFOOD_ENABLED=false`; the graph is advisory status only; revert commits. The underlying CR/PR process is unaffected because nothing in 3F can merge or release.

---

## 7. Threat Model & Risk Register

| # | Threat / failure mode | Impact | Control / mitigation | Detector |
| :--- | :--- | :--- | :--- | :--- |
| T-1 | **Privilege escalation via delegation** — child inherits parent rank/credentials, or a child dispatches a higher-privileged child | Unauthorized writes/approvals | Child principal rebuilt server-side per delegation from `agents`+`project_members`; tool grants come from the existing per-rank default-deny gates (`chat-tool-gates.ts`), never from the parent; no recursive delegation in 3A–3E (grandchildren refused — typed error); registry stays 21 | Unit tests (non-member, retired, rank ladder); statement spy; `ai_calls` actorId = child id on every child call |
| T-2 | **Cross-project / cross-context leakage** — child sees another project's or a higher rank's context | Information disclosure | `visibleContexts(childRank)` + project-membership re-check at dispatch; isolated child context = brief + rank-visible context only; oversized/hostile payloads bounded; refusals carry no content | Rank-isolation fixtures (staff/manager/CTO on the real ladder); cross-project test; canary strings never appear in child transcripts |
| T-3 | **Reviewer collusion / self-review** — implementer grades its own artifact, or same model slot | Gates lose independence | Server-enforced reviewer id ≠ author id; distinct model slot where configured (F-9 pattern); advisory grading stored with provenance; dossier labels deterministic vs advisory vs human | Negative tests for self-review and same-slot collusion; dossier label audit |
| T-4 | **Replay / duplicate async work** — duplicate launch, duplicate reconciliation, double resume | Duplicate side effects, duplicate model spend | Unique `(parent_thread, parent_run, assignment_hash)` + idempotency key; CAS claim; attempt-bound completion; parent resumption deduped like Phase 1A continuations | Concurrency tests (N launches ⇒ 1 task); duplicate-completion rejection test; spend counters |
| T-5 | **Stale callbacks / stale status** — a late or replayed completion/cancel applied to a superseded attempt | Corrupted ledger, wrong parent state | Status CAS + attempt binding + deadline checks; callbacks (any future surface) authenticated, nonce-replay-protected, bound to `taskId+attempt`, and advisory-only until CAS-verified | Stale-callback matrix test (§8.4); `sdlc.async.*` rejection events |
| T-6 | **Cost-accounting errors** — estimates presented as authoritative; missing usage/pricing guessed; non-idempotent postings | Wrong financial decisions, double-counted spend | `usageSource=provider|missing` contract kept; estimates separate + labeled; `unknown` when inputs missing; integer minor units; unique posting keys; promotion to `finance_entries` is staff-only | Unit matrix (missing usage/pricing); posting-key duplicate test; finance-domain checklist (workflow §4) |
| T-7 | **Prompt injection in artifacts/findings** — a child (or a published artifact it read) embeds instructions that steer the parent, the grader, or the gate | Governance bypass via content | Findings return as **bounded structured data** (zod-validated, size-capped), never as instructions; gate criteria read stored state, not free text; grader output is schema-bound and advisory; injection canaries in fixtures must not alter decisions | Canary tests: instruction-like content in artifacts/findings produces no behaviour change; grader schema validation |
| T-8 | **Autonomous phase/approval/merge attempts** — graph or model completes a phase, approves a plan, merges, releases, accepts risk | Direct violation of P1/workflow §8 | `writeProjectPhaseStatus` guard requires recorded human decision/risk acceptance; no code path lets model output call staff actions or `gh` write commands; dogfooding controller has typed refusals + audit events; merge/release stay human | Negative tests for every authority attempt; security review of `project-phase-service.ts` diff; audit query for gate decisions without human actor |
| T-9 | **Approval bypass via child tool calls** | Unapproved write execution | Children go through the unchanged orchestrator: same policy predicates, CAS, TTL, single executor, human approval for write/destructive classes | `tooling-policy`/`tooling-orchestrator` tests extended for child principals; approval-queue inspection |
| T-10 | **Unbounded fan-out / runaway spend** | Cost + resource exhaustion | Concurrency caps, per-child timeouts, per-child call budgets (3E hook), breaker pauses background work; deterministic local fallback when no key | Cap-enforcement tests; budget breaker test; `ai_calls` volume monitoring |
| T-11 | **Secret leakage into findings, dossiers, postings, or events** | Credential disclosure | Redaction helpers reused (approval-preview family); canary tokens in fixtures; no raw approval tokens/cookies/MCP tokens in any new table, log, or error | Redaction unit tests; secret scan of diff + seeded scratch DB |
| T-12 | **Fire-and-forget regression** — an exported API launches work outside the ledger | Loss of recovery/audit guarantees | Only ledger-backed launch API exported; QA harness asserts every state change has an event row | Statement-spy test; code review against §4.2 |
| T-13 | **Migration/flag regression on existing paths** | Outage, behaviour drift | Additive-only migrations; flag-off paths byte-identical (snapshot tests); Node 20/22 CI on every sub-CR head; `env-example` test | §9.8-style forward/backward matrix; snapshots |
| T-14 | **Dogfooding overreach** — 3F gains write/merge authority by implication | Workflow §8 violation | 3F stages are read-only or branch+approval-bound; controller refusals tested; P-2 boundary restated in docs; workflow-doc changes need their own CR | Negative tests; diff review against §5.7-style "not touched" list |
| T-15 | **Concurrent sub-CR edits to shared files** (`schema.ts`, `.env.example`, CI) | Merge conflicts, unreviewed topology | Sequenced migrations 3A→3C→3D→3E; no sub-CR touches compose/Dockerfile/sidecar/sandbox-worker; one owner per PR | PR ownership rules; CI |

---

## 8. Verification Matrix (normative for Stage 3/4 — nothing here was executed while authoring this plan)

### 8.1 Standard gates (clean checkout, provider keys unset)

| Check | Command / evidence |
| :--- | :--- |
| Node 20 & 22 | `npm ci --ignore-scripts && npm run typecheck && npm run lint && npm test && npm run build` (CI `verify` matrix is the authoritative run) |
| Scratch migration + operator health | `DATABASE_URL=file:/tmp/cr-3x.db npm run db:migrate && npm run radof-tool -- health --json` |
| Env documentation | `tests/env-example.test.mjs` |
| Registry invariants | `tests/tooling-loader.test.mjs` + `tests/deepagent-core.test.mjs` still pin **21** tools; no new names |
| Sidecar/sandbox unchanged | `sidecar-verify`, `sidecar-topology`, `sandbox-verify`, `sandbox-topology` jobs stay green and untouched |

### 8.2 Unit & integration (per sub-CR)

| Area | Required cases |
| :--- | :--- |
| Delegation identity (3A) | member/non-member, retired, unknown rank/agent, model-slot resolution, bounded refusals, flag-off zero-DB-read |
| Child context (3A) | rank isolation (staff/manager/CTO fixtures on the 10-rank ladder), cross-project refusal, caps, isolated-context guarantee (no parent transcript bytes) |
| Findings schema (3A) | zod validation, size caps, `truncated` behaviour, redaction canary, hostile/injection canary inert |
| Fan-out (3B) | concurrency cap, per-child timeout, no-partial-dispatch on membership failure, flag-off snapshot identical, no-key local fallback identical, `ai_calls` actorId = child |
| Async tasks (3C) | idempotent launch, CAS claim, duplicate launch no-op, conflicting key ⇒ typed conflict |
| Gates (3D) | criteria catalogue completeness (7 phases), RASQ combination matrix (all 7 verdicts × gate phase), staleness rule, reviewer-separation negatives, repair-loop cap, dossier labeling |
| Phase writes (3D) | guard refuses `completed` without decision (flag on), accepts recorded risk acceptance, legacy behaviour byte-identical (flag off), no model path reaches the writer |
| Finance (3E) | unknown-cost matrix, integer minor units, posting-key idempotency, breaker pause/resume, staff-only promotion, `finance_entries` schema untouched |
| Dogfooding (3F) | read-only grants, refusal of every authority attempt (approve/merge/release/risk/flag/issue-close), naming-rule validation, escalation recording |

### 8.3 Restart / reconciliation / concurrency (3C core, 3B/3E involved)

| Case | Expected |
| :--- | :--- |
| Kill runner mid-task; restart | Claim expires; reclaimed with attempt+1; at most `max_attempts`, then `dead_letter` + escalation; no duplicate execution |
| Two runners claim same task | Exactly one CAS winner; loser no-ops |
| Terminal completion arrives after cancel/timeout | Rejected by status CAS + attempt binding; rejection event recorded |
| Parent resumes after child terminal | Resumption enqueued once; tool execution never duplicated (Phase 1A single-executor invariant) |
| Breaker opens mid-fan-out (3E) | Background tasks pause; new launches refused; recorded events; foreground unaffected |

### 8.4 Revocation / staleness / human override

| Case | Expected |
| :--- | :--- |
| Child removed from `project_members` mid-project | Next delegation refused (DB re-check at dispatch time — P-7) |
| Agent retired mid-flight | Refused at dispatch; in-flight child completes or times out under existing bounds; no new work |
| Approval revoked/rejected while child awaits | Existing CAS/terminal semantics unchanged; child sees terminal status, no bypass |
| Stale RASQ snapshot (`stale`, or `fetchedAt` predates phase change) | Gate blocked per D3b; refresh or recorded risk acceptance required |
| `failed` RASQ verdict | Gate blocked; only recorded human risk acceptance unblocks; acceptance is append-only with actor + reason |
| Human override of an advisory grader `needs_revision` | Human decision recorded; grader output never overwrites the human row |
| Risk acceptance expired | Guard treats as absent ⇒ blocked (fail closed) |

### 8.5 Accounting (3E)

| Case | Expected |
| :--- | :--- |
| Provider omits usage (`usageSource=missing`) | Cost `unknown`; no number produced; method labeled |
| Pricing row absent/expired | Cost `unknown`; no fallback guess |
| Duplicate posting key (restart replay) | No-op; totals unchanged |
| Postings vs `ai_calls` totals | Reconcilable by key; no estimate ever written to provider-reported columns |
| Budget breach | Breaker opens; pause + refusal events; resume only by recorded decision |

### 8.6 Sandbox / execution boundaries (regression protection)

| Case | Expected |
| :--- | :--- |
| Any Phase 3 module attempting shell/child-process | Refused by design + test (no spawn import in new modules; `sidecar-verify`-style grep extended to `src/lib/sdlc-harness/delegation|async|gates|cost|cr-graph`) |
| Delegation/async/gate modules touching `sidecar/**` or `sandbox-worker/**` | None (diff review); worker capabilities unchanged (`wc`/SHA-256 only) |
| New egress | None: no new outbound client in 3A–3F; `agent-swarm.ts` untouched in 3B (WP-B4) |

### 8.7 Human-gate / override matrix

| Gate | Authority | Automated path exists? |
| :--- | :--- | :--- |
| Plan approval (3F) | Human (workflow §4 Stage 2) | No — drafting ≠ approval; refusal tested |
| Tool execution (write/destructive, child or parent) | Human via existing CAS approval | No — unchanged orchestrator |
| Phase completion / risk acceptance (3D) | Human staff action, recorded | No — guard requires recorded decision |
| Merge / release / production flag (3F, all) | Human (workflow §4 Stages 6–7) | No — controller refuses; typed refusal + audit |

### 8.8 Clean-checkout CI & schema forward/backward

- CI `ci.yml` green on Node 20 **and** 22 at every sub-CR head (authoritative evidence; local runs are supplementary, per Phase 2 evidence-file precedent).
- New code on previous migration head with flags off ⇒ boots, standard gate passes, no new-table read.
- Previous commit's code on the new migration head ⇒ previous `npm test` + `radof-tool health --json` pass.
- Migration applied twice ⇒ no-op; SQL generated only (`npm run db:generate`), additive, nullable, no `DROP`/`RENAME`/row rewrite.
- Provider keys unset + all flags off ⇒ deterministic offline fallback output unchanged (snapshot).

### 8.9 Evidence pack required in each implementation PR

Clean-checkout Node 20/22 CI run URLs; scratch-migration log; the sub-CR's acceptance-criteria table with the proving command/test per row; flag-off snapshot diffs; refusal-matrix outputs; redaction/canary results; registry-inventory diff (still 21); confirmation that no Phase 0/1/2 control, approval path, session model, sidecar, sandbox worker, or production flag changed; and the named-reviewer record (P-6) — recorded, not assumed.

---

## 9. Exit Evidence

### 9.1 Per sub-CR (each recorded in `docs/change-requests/evidence/phase3-cr-3x.md`)

| Sub-CR | Exit evidence (all required) |
| :--- | :--- |
| **3A** | Identity/context/contracts test files green; flag-off zero-DB-read proof; `qa:delegation` run against scratch DB; registry still 21; env-example green; CI Node 20/22 green at head; security review signed (reviewer = repository owner, role assumed 2026-12-02, §12.11). |
| **3B** | Fan-out snapshots (flag-off identical; no-key fallback identical); membership-refusal test; bounded-findings canary tests; `ai_calls` child-actor correlation; CI green; security review signed. |
| **3C** | Restart/reconciliation matrix (§8.3) outputs; idempotency/concurrency tests; cancel/timeout/cleanup evidence; no-fire-and-forget statement-spy test; CI green; security review signed. |
| **3D** | Criteria completeness (7 phases); RASQ combination matrix (7 verdicts); reviewer-separation negatives; guard tests (refuse/accept/legacy-identical); risk-acceptance append-only proof; CI green; **security review of `project-phase-service.ts` diff** signed. |
| **3E** | Unknown-cost matrix; posting idempotency; breaker pause/resume; staff-only promotion; finance-domain checklist (workflow §4); CI green; security review signed. |
| **3F** | Entry-gate checklist (§5/§6 3F) fully evidenced **before** planning approval; read-only grant proof; authority-refusal negatives; naming-rule validation; CI green; security review signed; docs restate the P-2 boundary. |

### 9.2 Phase 3 overall

Phase 3 is complete **only** when: every sub-CR merged with its flag `false`; final-HEAD CI green on Node 20/22 plus all unchanged sidecar/sandbox jobs; all evidence files present; the dependency graph (§5) fully traversed with no skipped prerequisite; P-1/P-4 decisions recorded; and **no** production enablement, flag-on staging run, release, or unattended execution has occurred without a separate operational CR, a named staging environment (human role seats are owner-assumed per §12.11; the environment remains TBD), and the owner's explicit Stage 3 GO for the work itself. Until then the phase status is **planned/conditional**, never "ready" or "implemented".

---

## 10. Rollout, Canary, Monitoring, Rollback & Evidence Procedures

1. **Merge state:** every sub-CR merges default-off; `main` stays green; no new published port, no compose/Dockerfile/sidecar/sandbox-worker change.
2. **Human-controlled canary (per sub-CR, staging only):** the release/canary operator is the repository owner (role assumed 2026-12-02, §12.11; approval/decision notifications route to the owner's email per §1.6) and enables exactly one flag in a non-production environment, runs the sub-CR's QA harness (`qa:delegation`, `qa:async-reconcile`, gate dossier walkthrough, cost walkthrough), and observes for one business day. The canary environment is the owner-designated **staging environment** (class, 2026-12-02); **the concrete staging instance (host/target) must still be named by the owner before any canary proceeds — none exists in repo evidence and none is invented.** No production canary is authorized.
3. **Monitoring surfaces:** `/api/health`; `radof-tool health --json`; `sdlc.delegation.*`, `sdlc.async.*`, `sdlc.gate.*`, `sdlc.cost.*` bounded events; refusal counters by code; async task status counts (`queued/running/paused/dead_letter`); gate-decision and risk-acceptance counts; cost-posting and breaker events; `ai_calls` correlation completeness.
4. **Rollback triggers:** any refusal-matrix failure; any child acting outside its own identity; any duplicate task/resume; any gate decision without a human row; any estimate reaching a provider-reported column or `finance_entries` automatically; any injection canary influencing behaviour; any regression of Phase 0/1/2 controls; any flag semantics drift.
5. **Rollback procedure (target < 1 day; no data rollback):** set the affected flag(s) `false` and restart; for 3C, let in-flight tasks reach terminal states via deadline sweeps before the runner is removed; revert sub-CR commits if needed; additive DB objects stay unreferenced (drop only in a later cleanup CR); reopen the CR with an incident note.
6. **Evidence:** paste clean-checkout outputs into the CR issue and the evidence file; never claim a runtime verification that was not executed (this planning session executed none — §2.1 lists only repository/API queries).

---

## 11. Deferred Items & Follow-Up CRs

- **P-2 execution capability:** coding/shell sandbox, provisioner, or worker-pool automation — separate CR with its own threat model; prerequisite for any agent-authored implementation stage (3F) or coding/verification sub-agents.
- **DeepAgents JS middleware adoption** (`createSubAgentMiddleware` / `createAsyncSubAgentMiddleware` / any future JS rubric API): separate adoption CR with runtime-import validation, tool classification, permission-semantics review, and (for async) an Agent Protocol server + egress decision.
- **Phase 1A completion CR** (if D1 chooses Option A): wire `enqueueContinuation` producer + live graph in the chat path; its own plan/approval.
- **Agent Protocol server / LangGraph Platform** and any new provider/worker egress — V2 deferred network/security CR.
- **Recursive delegation (grandchildren)** — refused in 3A–3E; any future support needs its own identity/threat analysis.
- **Official `tasks`/`project_sprints` write-back from delegation or todos** — separate product/governance CR (V2 deferred table).
- **Approval argument `edit`** — separate follow-up (V2 deferred table).
- **Dropping Phase 2/3 additive tables** — later cleanup CR.
- **Required-check branch protection** and the **separately owned critical npm audit item** — retain existing ownership; re-verify before any enablement (P-8).
- **Workflow-document changes** (`docs/agentic-change-request-workflow.md` is itself subject to the workflow) — own CR.

---

## 12. Decisions Requiring Human Approval

> **Decision record (Amendment 2, 2026-12-02 UTC):** the repository owner (syukri.suwandha.1981@gmail.com) stated that they assume the human role seats themselves and delegated selection of every pending decision. Each item below is recorded **DECIDED** with the chosen option — the plan's documented recommendation (item 10's two-option choice resolved for traceability). This record is a decision log, **not** plan approval: per `docs/agentic-change-request-workflow.md`, L/XL plans require explicit human approval before Stage 3, so the owner's GO remains a separate explicit gate — as do the issue filing (item 10) and a named staging environment for any canary (item 11).

> **Plan/CR approval: GRANTED** — owner message "Approved. Stage 3 GO" (2026-12-02 UTC, Arena session), routed per §1.6/§12.11. This opens Stage 3 entry and ratifies the recorded decisions; it does **not** waive the per-sub-CR plan approvals, the mandatory human security reviews, the staging-instance naming before any canary, or P-2 for 3F. The issue filing (item 10) was executed immediately after the GO: tracking #18 + sub-issues #19–#24.

1. **D1 — Execution host (P-1):** approve RATIH-local delegation runtime with `deepagents` staying unimported (Option A), **or** a Phase 1A completion CR, **or** JS-middleware adoption (Option B, needs its own validation CR). *(Recommended: A, with the Phase 3 substrate independent of the chat graph.)* → **DECIDED (2026-12-02, owner-delegated): Option A** — RATIH-local delegation runtime; `deepagents` stays unimported; Phase 3 substrate independent of the chat graph (`DEEPAGENT_CORE_ENABLED` stays off); no Phase 1A completion CR required for Phase 3; JS-middleware adoption remains a documented future option requiring its own validation CR. **Resolves P-1.**
2. **D2 — Async durability topology (P-4):** approve the RATIH-local durable task ledger (Option A) over Agent Protocol adoption (B) or sidecar extension (C, rejected). *(Recommended: A.)* → **DECIDED (2026-12-02, owner-delegated): Option A** — RATIH-local durable task ledger + bounded reconciliation runner; `orchestration_events` not reused; sidecar not extended; Agent Protocol adoption deferred to a separate future CR including an egress decision. **Resolves P-4.**
3. **D3 — Gate evaluation design (P-3):** approve typed criteria + deterministic/RASQ combination + advisory local grading + human gate, with **no** `RubricMiddleware` reference (F-1). *(Recommended: approve.)* → **DECIDED (2026-12-02, owner-delegated): approved as recommended** — typed criteria + deterministic/RASQ combination + advisory local grading + human gate; no `RubricMiddleware` reference. **Resolves P-3.**
4. **D3b — RASQ verdict mapping:** approve the per-phase combination table over all seven `VerificationVerdict` values, including how `absent`/`inconclusive`/`not-configured`/`unlinked` behave for each gate phase given RASQ is off by default (fail-closed default recommended). *(Decision required before 3D WP-D2.)* → **DECIDED (2026-12-02, owner-delegated): fail-closed default mapping approved** — per §3.3: `verified` → eligible; `failed` → blocked; `stale` → blocked pending refresh or a recorded human risk acceptance; `absent`/`inconclusive`/`not-configured`/`unlinked` → blocked for gate phases by default. Any lighter per-phase confirmation would require a future explicit amendment; none is assumed here.
5. **D4 — Financial model:** approve observational estimates + separate idempotent cost ledger + staff-managed pricing (Option A). *(Recommended: approve.)* → **DECIDED (2026-12-02, owner-delegated): Option A** — observational estimates + separate idempotent `agent_cost_postings` ledger + staff-managed `model_pricing`; estimates never land in provider-reported columns; `finance_entries` untouched by automatic paths.
6. **D4b — Ledger promotion:** confirm model-spend postings reach `finance_entries` **only** via staff server action (recommended), or explicitly approve automatic posting with its audit-semantics change. Also confirm breakers never block foreground human-initiated work. → **DECIDED (2026-12-02, owner-delegated): staff server action confirmed** — promotion into `finance_entries` only via the governed staff server action; automatic posting is **not** approved; confirmed that circuit breakers never block foreground human-initiated work.
7. **D5 — Flags:** approve the proposed `SDLC_*` names, exact-literal semantics, defaults (`false`) and bounds (§3.5) as a set. → **DECIDED (2026-12-02, owner-delegated): approved as a set** — the nine `SDLC_*` names in §3.5, exact-literal `=== "true"` semantics, default `false`, per-subsystem master gates, `.env.example` documentation enforced by `tests/env-example.test.mjs`; no existing flag name redefined, reused, or aliased.
8. **Schema approvals:** approve the additive tables per sub-CR — 3A (none/audit-only), 3C (`agent_async_tasks`, `agent_async_task_events`), 3D (`phase_gate_decisions`, `phase_risk_acceptances`, criteria storage), 3E (`model_pricing`, `agent_cost_postings`, additive `ai_calls` correlation columns) — generated via `drizzle-kit generate` only. → **DECIDED (2026-12-02, owner-delegated): approved** — exactly the listed additive tables/columns, generated via `drizzle-kit generate` only; no existing table semantics change; drops deferred to a later cleanup CR.
9. **Sub-CR sequencing & parallelization:** approve §5 (3A first; 3B/3C/3D parallelizable after 3A; 3E schema slices parallel, breaker semantics after 3C; 3F last and conditional) and the shared-file sequencing rules. → **DECIDED (2026-12-02, owner-delegated): §5 approved** — 3A first; 3B/3C/3D parallelizable after 3A; 3E schema slices parallel with breaker semantics after 3C; 3F last and conditional; shared-file sequencing rules apply.
10. **File the Phase 3 CR issue(s)** (one per sub-CR, or a tracking issue + sub-issues) **before Stage 3**. Issue numbers are TBD; this plan invents none. *(Required.)* → **DECIDED (2026-12-02, owner-delegated): a tracking issue plus one sub-issue per sub-CR (3A–3F)** — chosen over a single issue for per-sub-CR traceability. The **filing action itself remains deferred**: this planning-only session opens no issues; numbers stay TBD and are assigned only at filing (owner action, or a subsequently authorized session). Stage 3 entry requires the filed issue(s). → **FILED 2026-12-02 (immediately after Stage 3 GO): tracking #18 + sub-issues #19 (3A), #20 (3B), #21 (3C), #22 (3D), #23 (3E), #24 (3F)** — filed without labels (repo precedent #5/#7; the template-declared `change-request`/`triage` labels do not exist in this repo).
11. **Name the human security reviewer, second approver, canary owner, and staging environment** for each sub-CR before Stage 3 (P-6). Approval *routing* is recorded: the owner confirmed on 2026-12-02 UTC that all human approvals are sent to syukri.suwandha.1981@gmail.com. → **RESOLVED for role seats (2026-12-02, owner statement): the repository owner assumes the security-reviewer, second-approver, and canary-owner/release-operator seats for all sub-CRs** (each sub-CR's approval record should re-affirm). Because one person then holds both XL approval seats, the workflow's two-human-approvals rule is satisfied in form only — an owner-accepted separation-of-duties concentration, recorded here deliberately. The **staging environment remains TBD**: it is infrastructure, not a role; none exists in evidence and none is invented; the owner must name one before any canary (§10.2). *(Required — satisfied for roles; open for environment.)* → **ENVIRONMENT UPDATE (2026-12-02):** the owner designated the staging-environment class ("the environment will be staging environment"); the concrete staging instance (host/target) remains to be named by the owner before the first canary — none exists in repo evidence and none is invented.
12. **Confirm the readiness verdict:** Phase 3 is conditional/blocked until P-1, P-2 (for 3F implementation automation), P-4, P-6, and item 10 are resolved; no production enablement, release, or unattended execution is authorized by this plan. *(Required.)* → **CONFIRMED (2026-12-02) with amended status:** P-1, P-3 and P-4 are resolved by the recorded decisions; P-6 is resolved for role seats (owner-assumed) but the staging environment is unnamed; item 10's filing is pending; P-2 remains open for 3F's implementation stage only. Phase 3 therefore remains **NOT ready to implement**: Stage 3 additionally requires the owner's explicit plan/CR approval (GO). No production enablement, release, or unattended execution is authorized by this plan. → **UPDATE (2026-12-02, post-GO):** Stage 3 entry is open — GO granted, issues filed (#18–#24). Remaining gates before any implementation: the sub-CR's own plan approval + mandatory security review (3A first). Before any canary: a named staging instance. 3F additionally gated on P-2 + 3A–3E exit evidence. Phase status: **approved at phase level; not implemented; nothing enabled.**

---

## Appendix A — DeepAgents JavaScript Package & API Validation (primary sources)

Retrieved **2026-12-02 UTC** (this planning session). No version or API claim in this plan comes from memory.

| Item | Evidence | Source |
| :--- | :--- | :--- |
| Installed/locked version | `package.json`: `"deepagents": "^1.17.1"`; `package-lock.json`: `node_modules/deepagents` 1.17.1, `resolved https://registry.npmjs.org/deepagents/-/deepagents-1.17.1.tgz`, integrity `sha512-vfyF2r/CbexofuVWgAGYjngSDeOlEVnQ5FbXp6j/gur/PgS+tEsKiChE6R5+343y6G0NHFOxInhGKQZL6aL6Tg==` | repository files, read this session |
| Tarball integrity re-check | Downloaded the exact artifact (899,111 bytes); recomputed SHA-512 = `vfyF2r/CbexofuVWgAGYjngSDeOlEVnQ5FbXp6j/gur/PgS+tEsKiChE6R5+343y6G0NHFOxInhGKQZL6aL6Tg==` — **matches the lockfile** | `https://registry.npmjs.org/deepagents/-/deepagents-1.17.1.tgz` + local hash |
| npm latest | dist-tags `latest: 1.17.1` (81 versions; previous 1.16.x, 1.17.0) — the installed version **is** the current latest | `https://registry.npmjs.org/deepagents` (registry metadata) |
| `SubAgentMiddleware` (JS) | `createSubAgentMiddleware(options: SubAgentMiddlewareOptions)`; d.ts comment: "SubAgentMiddleware backs the `task` tool for subagent delegation"; task-tool zod schema `{ description: z.ZodString, subagent_type: z.ZodString }`; options: `defaultModel` (required), `defaultTools?`, `defaultMiddleware?`, `generalPurposeMiddleware?`, `defaultInterruptOn?`, `subagents?`, `systemPrompt?`, `generalPurposeAgent?` (default true ⇒ `GENERAL_PURPOSE_SUBAGENT` auto-added), `taskDescription?`, `parentSystemPrompt?` | `package/dist/agent-bBv-mZcr.d.ts` (lines ~1143–1760) of the locked tarball |
| `SubAgent` spec | `name`, `description`, `systemPrompt?`, `mode?: "isolated"\|"fork"` (fork **experimental**; inherits parent history/prompt-mirroring middleware; cannot declare `skills` under fork), `tools?: StructuredTool[]`, `model?: LanguageModelLike\|string`, `middleware?`, `interruptOn?` ("Requires a checkpointer"), `skills?: readonly string[]`, `responseFormat?` (structured findings returned to parent as JSON-serialized ToolMessage), `permissions?: FilesystemPermission[]` (**full replacement** of parent permissions, not a merge); `CompiledSubAgent` and `createSubAgent(spec)` also exported; custom subagents do **not** inherit main-agent skills by default | same d.ts (lines ~1528–1720) |
| `AsyncSubAgentMiddleware` (JS) | `createAsyncSubAgentMiddleware({ asyncSubAgents: AsyncSubAgent[] (≥1, unique names, throws otherwise), systemPrompt? })`; tools: `start_async_task`, `check_async_task`, `update_async_task`, `cancel_async_task`, `list_async_tasks`; targets **remote Agent Protocol servers** (LangGraph Platform managed or self-hosted) via the LangGraph SDK; task state persists in the **`asyncTasks` state channel**; `AsyncSubAgent` requires `name`, `description`, `graphId`; optional `url?`, `headers?`, `webhook?`, `notifyParent?` (default true; **experimental**), `updateStrategy?: "interrupt"\|"enqueue"` (**experimental**), `mode?: "isolated"\|"fork"` (**experimental**); `AsyncTaskStatus = "pending"\|"running"\|"waiting"\|"success"\|"error"\|"cancelled"\|"timeout"\|"interrupted"`; `AsyncTask { taskId (== threadId), agentName, threadId, runId, supersededRunIds?, status, createdAt, description?, updatedAt?, checkedAt? }`; `TaskEvent` notifications (source `async_subagent`; **experimental** shape); `isAsyncSubAgent()` discriminates on `graphId` | same d.ts (lines ~2500–2810) + `dist/index.d.ts` export list + runtime presence in `dist/langsmith-BOCLhUQF.js` |
| **`RubricMiddleware` (JS)** | **Does not exist.** `grep -rn "Rubric"` over the entire `package/dist/` of the locked tarball: **0 hits**; GitHub code search `repo:langchain-ai/deepagentsjs rubric`: **0 results** | tarball grep + `https://api.github.com/search/code` (2026-12-02) |
| `RubricMiddleware` (Python — reference only) | Exists **only** in the Python SDK: `libs/deepagents/deepagents/middleware/rubric.py` (1,439 lines; default branch `main`): `GraderVerdict = Literal["satisfied","needs_revision","failed"]`; `RubricResult` adds `"max_iterations_reached"`, `"grader_error"`; grading repeats until terminal or `max_iterations`; incomplete grading downgrades `satisfied`→`needs_revision` (unverified flag). Used in this plan **only** as a design vocabulary reference for the RATIH-local evaluator — no Python API is transferred to the JavaScript control plane | `https://api.github.com/repos/langchain-ai/deepagents/contents/libs/deepagents/deepagents/middleware/rubric.py` (2026-12-02) |
| Peer/runtime deps | `deepagents@1.17.1` peers: `@langchain/core ^1.3.7`, `@langchain/langgraph ^1.6.1`, `@langchain/langgraph-checkpoint ^1.2.0`, `@langchain/langgraph-sdk ^1.9.23 \|\| ^2.0.1`, `langchain ^1.6.4`, `langsmith >=0.11.0 <1.0.0`; optional `@langchain/anthropic ^1.5.13`, `@langchain/openai ^1.6.3` (**absent** from the lockfile). Lockfile resolves `@langchain/langgraph-sdk` **1.17.0** | tarball `package.json` + `package-lock.json` (read this session) |
| Repository import status | `grep -rn "from \"deepagents\"" src/ scripts/ tests/` → **no hits**; the package is declared/locked but never imported (Phase 2 F-12 stands; first runtime import unvalidated) | repository grep (this session) |
| `createDeepAgent` constraints | Phase 2 plan Appendix A recorded from this same artifact: `REQUIRED_MIDDLEWARE_NAMES` includes `FilesystemMiddleware` and `SubAgentMiddleware` (cannot be excluded); default model `claude-sonnet-4-5-20250929`; filesystem tools include `execute`/`delete`. Cited here as prior primary-source evidence, not re-extracted this session beyond confirming the export list | `docs/change-requests/20261202T064011Z-cr-phase2-virtual-fs-playbooks-and-sandboxes-plan.md` Appendix A |

## Appendix B — Baseline Command Evidence

```text
$ git rev-parse HEAD && git rev-parse origin/main && git branch --show-current
4b733fb686e269c79831c5e1a652f3322379e4a0
4b733fb686e269c79831c5e1a652f3322379e4a0
arena/14483206-deep-agent-simulator
$ git status --porcelain
(empty)
$ git rev-list --count HEAD
1            (shallow clone)
$ gh issue list --state all --limit 30
7  CLOSED  CR: Phase 1B — Minimal Python Sidecar Foundation
5  CLOSED  CR: Phase 1A — Durable DeepAgent Core
$ gh api repos/syukri1981/deep-agent-simulator/issues/7 --jq '{state, state_reason, closed_at}'
{"state":"closed","state_reason":"completed","closed_at":"2026-12-02T11:56:08Z"}   (no comments)
$ gh run view 46876825888 --json headSha,conclusion,jobs
head 4b733fb686e269c79831c5e1a652f3322379e4a0 (main, push): success —
  sidecar-verify, verify (20), sandbox-verify, sandbox-topology, verify (22), sidecar-topology
$ gh run view 46874809372 --json headSha,conclusion,event
head 4a20712256ec01406be64dfe2f13ad349e9624e4 (workflow_dispatch): success (V2-cited run confirmed)
$ gh pr view 9/10/11/12/13/14/15/16 --json mergeCommit
610261f, daa61b7, 64e4643, d104517, 9b6ed68, 65af7fb, 619720e, 4b733fb   (all MERGED)
$ gh api repos/syukri1981/deep-agent-simulator/branches/main/protection
403 Resource not accessible by integration        (branch protection unverifiable here)
$ gh api repos/syukri1981/deep-agent-simulator/rulesets
[]
$ grep -rn "enqueueContinuation" src/ | grep -v continuations.ts
(no callers)
$ grep -n deepagent src/lib/tooling/chat-loop.ts src/lib/tooling/approval-chat-resume.ts
(no matches)
$ grep -rn "from \"deepagents\"" src/ scripts/ tests/
(no matches)
$ grep -rn "Rubric" <deepagents-1.17.1 tarball>/package/dist/
(0 matches)
$ gh api "search/code?q=repo:langchain-ai/deepagentsjs+rubric" --jq .total_count
0
$ curl -s https://registry.npmjs.org/deepagents | jq '."dist-tags"'
{"beta":"1.0.0-beta.2","alpha":"1.9.0-alpha.1","rc":"1.13.4-rc.0","latest":"1.17.1"}
$ node -e '<recompute sha512 of deepagents-1.17.1.tgz>'
lock : sha512-vfyF2r/CbexofuVWgAGYjngSDeOlEVnQ5FbXp6j/gur/PgS+tEsKiChE6R5+343y6G0NHFOxInhGKQZL6aL6Tg==
got  : sha512-vfyF2r/CbexofuVWgAGYjngSDeOlEVnQ5FbXp6j/gur/PgS+tEsKiChE6R5+343y6G0NHFOxInhGKQZL6aL6Tg==
match: true
$ date -u
Wed Dec  2 12:05:56 UTC 2026
```

No test, build, migration, Docker, sandbox, or database command was run while authoring this plan. All runtime verification rows in §8 are normative for Stage 3/4 and are **not** claimed as evidence here.

> **Pre-commit amendment (2026-12-02 UTC, after initial delivery and before any commit):** §1.6, §2.5 (P-6), §10.2, and §12.11 were updated to record the owner-confirmed human-approval routing (syukri.suwandha.1981@gmail.com). Because neither planning document was committed at amendment time, in-place editing is consistent with `docs/document-versioning.md` §3 (immutability applies to committed artifacts); the `Version` stamp still records original creation. No code, config, CI, flag, or other repository content was touched.

> **Pre-commit amendment 2 (2026-12-02 UTC):** the owner stated they assume the human role seats themselves (security reviewer, second approver, canary owner/release operator) and delegated selection of all pending decisions. §12 items 1–12 are recorded DECIDED (chosen options = the plan's documented recommendations; item 10's two-option choice resolved to a tracking issue plus per-sub-CR sub-issues), and §1.2, §1.6, §2.5 (P-1/P-3/P-4/P-6), §5 (3A row), §9.1, §9.2, and §10.2 were updated for consistency. Still open and deliberately not invented: the staging environment (TBD until the owner names one), the CR issue(s) (filing deferred — this planning-only session opens no issues), and plan/CR approval itself (Stage 3 GO remains an explicit human gate per `docs/agentic-change-request-workflow.md`). Same immutability rationale as Amendment 1 (documents uncommitted). No code, config, CI, flag, or other repository content was touched.

> **Amendment 3 (2026-12-02 UTC — superseding revision, post-commit):** after the planning documents were committed (`b8bb0fe`, PR #17), `docs/document-versioning.md` §3.2 forbids in-place meaning edits to committed artifacts, so this revision supersedes `20261202T120556Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md` (whose `Status` field alone was updated in place, as the rule requires). Changes: Stage 3 GO recorded (header, §1.2, §12 preamble); CR issues #18–#24 filed and recorded (header, §2.5 P-5, §12.10); staging-environment class designated by owner, concrete instance still TBD (§2.5 P-6, §10.2, §12.11); readiness verdict updated (§1.2, §12.12). Companion ADR revision supersedes the 20261202T120556Z ADR the same way. No code, config, CI, flag, or other repository content was touched; no runtime command beyond repository/issue bookkeeping was executed.
