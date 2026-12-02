# Multi-Agent Enterprise SDLC Harness — Architectural Gap Analysis V2 (RATIH + Hybrid DeepAgents)

```text
Version:    20261202T025906Z
Status:     draft — hybrid direction selected; Phase 1 implementation awaits a separately approved CR/ADR
Supersedes: docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis.md
Type:       architectural gap analysis & roadmap
Target:     syukri1981/deep-agent-simulator @ c9a33a0e681f74f7b70378f691ee6d90a572da92
Reference:  https://github.com/langchain-ai/deepagents (Python SDK) & https://github.com/langchain-ai/deepagentsjs (TypeScript SDK)
```

> **V2 decision record.** The human owner selected a **hybrid architecture**: the existing Next.js application remains the enterprise control plane, while a backend Python DeepAgents sidecar becomes a constrained execution plane. V2 corrects Phase 0-era findings, bounds the Python sidecar's Phase 1 role, and records which approval, task, registry, rollout, and network changes are *not* implicit in that selection. This document does not authorize implementation or production enablement.

---

## Executive Summary: Architectural Gap Analysis

**RATIH / RADOF-Ai** (`syukri1981/deep-agent-simulator`) already implements **enterprise governance primitives** that raw LangChain DeepAgents intentionally leaves out of scope (per DeepAgents' `THREAT_MODEL.md`, DeepAgents follows a *"trust the LLM; enforce boundaries at the tool/sandbox level"* model):

* **Keep as-is (do not replace):**
  * Frozen, code-owned tool registry (`src/lib/tooling/registry.ts`) with `Object.freeze` and stripped internal adapter references.
  * Double-checked server-side rank and policy predicates (`src/lib/project-policy.ts`, `src/lib/hierarchy.ts`, `src/lib/tooling/policy.ts`).
  * SHA-256 hash-bound 24-hour approval challenges with Compare-And-Swap (CAS) status transitions and single-executor semantics (`src/lib/tooling/orchestrator.ts`, `src/lib/tooling/approvals.ts`, `POST /api/tool-approvals/[requestId]`).
  * Append-only 7-trail audit and finance ledgers (`src/db/schema.ts`, `src/lib/audit.ts`, `src/lib/finance.ts`).
  * Deterministic, honestly labelled offline fallback (`localAnswer()`, `localDiscussion()`, `localPhaseArtifacts()`).

**Phase 0 is merged, not a future prerequisite.** PR #3 merged at `c9a33a0e681f74f7b70378f691ee6d90a572da92`; its Node 20/22 PR checks and the `main` push CI run both passed. Recorded verification on both runtimes was **89 top-level tests / 196 total cases**, plus typecheck, lint, build, scratch migration, loader probes, and 17-tool invariant checks. The current tree has portable app/MCP TypeScript loaders with real `server-only`, a fail-closed CLI allowlist with realpath-confined cwd and minimal child environment, guarded DNS-pinned Undici HTTP transport with manual per-hop redirect validation, direct token/CSRF/policy/orchestrator tests, a canonical literal-environment gate, and blocking Node 20/22 CI. V1 statements describing allow-all CLI behavior, inherited child secrets, unguarded HTTP redirects, broken loaders, missing security tests, or absent CI are therefore **historical**, not Phase 1 evidence.

This merge does not prove production readiness. Human-gated adapter/public-HTTPS smoke, any required sensitive-path reviews, required-check branch protection, and the separately owned critical npm audit finding remain explicit operational/governance items. Phase 1 planning must re-check their live status rather than assuming that merge or green CI closed them.

However, **RATIH's agent execution runtime is currently stateless, single-turn, and single-agent**:

1. **No graph persistence or resumable interrupts:** In `src/lib/tooling/chat-loop.ts` (`MAX_PROVIDER_ROUNDS = 10`), when a write-class tool enters `awaiting_approval`, the model loop **terminates**. When an authenticated human approves via `/api/tool-approvals/[requestId]`, `src/lib/tooling/approval-chat-resume.ts` looks up an **in-memory `globalThis.__radofPendingApprovalChats` `Map`** (lost on container restart) and appends a static `source: "local"` summary string to `chat_messages`—**the agent never wakes back up to continue its multi-step SDLC plan**.
2. **Simulated vs. real multi-agent delegation:** `src/lib/meetings.ts` (`conveneMeeting`), `/api/scrum` (`src/app/api/scrum/route.ts`), and `src/lib/sdlc-reports.ts` make **a single LLM call** from the convenor's or lead's model to *roleplay* an entire multi-person transcript (`Write the transcript now as Name: turn lines`). Furthermore, `scripts/sql/product-delivery-swarm.sql` (`RATIH Delivery CTO` + `Architecture`, `DevSecOps`, and `SQA` Managers) is purely prompt/context seeding with zero runtime sub-agent spawning, and `src/lib/agent-swarm.ts` is only a 3-second-timeout fire-and-forget proxy to an external container API.
3. **Naive context & memory scaling:** `src/lib/ai.ts` (`normaliseTurns`) hard-slices turn history to `6,000` characters, and `src/lib/chat-context.ts` (`refreshConversationMemory`) truncates aged turns to `125` characters joined by `" | "` up to `1,200` characters. Long-horizon SDLC work loses critical architectural, code, and test details immediately.

---

## Selected Integration Architecture: Next.js Control Plane + Python Execution Plane

The selected direction is the **hybrid** of the two original options, with deliberately unequal authority:

### Next.js / TypeScript — control plane and primary durable-chat owner

* Runs the in-process TypeScript DeepAgents/LangGraph management and chat graph, subject to Phase 1 package/API validation.
* Exclusively owns browser/staff/employee sessions, server-resolved principals, the frozen tool registry, policy, approval tokens, argument hashes, CAS transitions, official `tasks` / `project_sprints` mutations, and append-only governance evidence.
* Owns the primary chat/approval thread checkpoints and any durable resume/outbox/reconciliation state in libSQL. There must not be a second authority that independently mutates the same chat, approval, or checkpoint state.
* Admits bounded sidecar work, validates returned envelopes/artifacts, and decides whether any result may affect governed state.

### Python DeepAgents — constrained sidecar execution plane

* Phase 1 includes only the minimum foundation needed to prove the selected hybrid topology: packaging and version pinning, an authenticated and versioned service contract, health/readiness, bounded no-op or equivalently non-mutating execution, telemetry, timeouts, deployment, rollback, and restart/contract tests.
* It has **no direct primary-database access**, no `DATABASE_URL`, approval/session secrets, browser cookies, control-plane environment, independent registry, or approval authority. Any permitted tool call returns through the existing bot-bound MCP/orchestrator path under the subordinate identity.
* It does not yet run arbitrary shell/code, coding/verification workers, `SubAgent`, `AsyncSubAgent`, or multi-agent fan-out. Those capabilities require the Phase 2 sandbox and Phase 3 delegation controls.
* Its own inbound and outbound network policy must be defined before it executes real work. “No universal egress claim” does not permit a new unreviewed egress path.

If Python is instead intended to own the **primary chat graph and its checkpoints**, that is a sidecar-first architecture, not the ownership model selected here. It requires a different Phase 1 CR/ADR and an explicit single-checkpoint-authority decision; the two designs must not be mixed accidentally.

The 10 improvements below remain the long-term roadmap, but each is scoped by the phase allocation and decision matrix in this V2.

---

## Top 10 Concrete Improvements (Ranked by Enterprise SDLC Impact)

### 1. Replace Ephemeral `chat-loop.ts` + `globalThis` Map with Durable Threads and True HITL Resume — **Phase 1A**

* **Current bottleneck:**
  * `src/lib/tooling/chat-loop.ts` runs an in-memory `for (let round = 0; round < 10; round++)` loop and explicitly states: *"A mutation becomes `awaiting_approval`. The turn tells the user what is pending; the model turn is not resumed after a human approves."*
  * `src/lib/tooling/approval-chat-resume.ts` stores pending chat resume pointers in `globalThis.__radofPendingApprovalChats` (ephemeral RAM) and only inserts a static formatted result message when approved.
* **Required improvement:**
  * Introduce an incremental in-process TypeScript graph with a durable checkpointer keyed by a server-resolved thread/run identity. Validate the exact JS `interrupt()` / `Command({ resume })` and saver contracts against official package source before choosing interfaces.
  * Compare an official saver with a custom `BaseCheckpointSaver`-compatible libSQL adapter. Do not equate adding Drizzle tables with implementing LangGraph persistence. Any custom adapter must prove serialization, namespaces, parent linkage, writes, pending sends, versioning, idempotency, list/get/put behavior, and concurrent-writer semantics.
  * Keep additive runtime checkpoint/outbox tables separate from append-only governance trails, with explicit data classification, bearer/secret exclusion, size limits, migration order, and non-destructive rollback.
* **Approval and crash-recovery contract:**
  * Wrap write-class tools so `awaiting_approval` persists a durable interrupt bound to `requestId`, thread/run, agent, tool version, and `argumentsHash`; the client cannot choose those bindings.
  * Preserve the existing approval CAS and exactly-once tool executor. Define a durable resume/outbox or an equally strong alternative for the failure window after tool execution but before/during graph continuation.
  * Specify who invokes initial and resumed graph work in Next.js without holding an HTTP request open for hours. At-least-once resume requires durable deduplication and must never duplicate tool execution.
  * Test fresh-process recovery, restart while awaiting approval, failure after CAS/tool execution, failure during model continuation, duplicate approval/resume, stale checkpoint/request/thread/hash, rejection, and terminal replay.
* **Decision on argument editing:** Baseline Phase 1 requires only `approve` and structured safe `reject`. `edit` is optional and preferably a separate follow-up CR. If explicitly included, it must create a **new superseding request, canonical arguments hash, approval challenge, and human decision**; it must never mutate the original request, reuse its bearer, or weaken append-only evidence. It does not require or justify approval-token/CAS/session redesign.

---

### 2. Turn the Seeded Delivery Swarm (`CTO` → `Arch` / `DevSecOps` / `SQA`) into Real Isolated Sub-Agents — **Phase 3**

* **Current bottleneck:**
  * `scripts/sql/product-delivery-swarm.sql` defines a strong 4-role enterprise SDLC topology (`RATIH Delivery CTO` + `Architecture`, `DevSecOps`, and `SQA` Managers), and `src/lib/meetings.ts` / `src/lib/sdlc-reports.ts` simulate collaboration, **but no bot can actually spawn or delegate work to another bot with an isolated context window**. One LLM writes a single script pretending to be every participant.
  * `src/lib/agent-swarm.ts` (`swarmFetch`) aborts requests after a hard `3_000` ms timeout and has no callback/polling mechanism to return worker artifacts into RATIH's SDLC workflow.
* **DeepAgents improvement:**
  * Implement DeepAgents' `SubAgentMiddleware` (`task` tool) for synchronous specialist reviews and `AsyncSubAgentMiddleware` (`start_async_task` / `check_async_task` + `_parent_notifier`) for long-running background SDLC tasks.
* **Concrete repository changes:**
  * Create `src/lib/sdlc-harness/subagents.ts` that compiles each active RATIH `AgentDTO` staffed on a project (`project_members`) into a declarative `SubAgent` specification bound to:
    1. Its own `ai_models` record (`provider`, `modelId`, `keySlot`—enforcing multi-model diversity as already modeled in `src/components/employee/AgentSwarmControl.tsx`'s 3-distinct-model rule).
    2. Its own rank-scoped context (`visibleContexts(ws.contexts, subagent.rank)`—enforcing strict information barriers between `c_level`, `manager`, and `staff`!).
    3. Its own MCP tool principal (`principal = { agentId: subagent.id, source: "ai" }`) so every sub-agent tool call is authorized and recorded in `ai_calls` and `tool_execution_requests` under the **sub-agent's own identity**, never inheriting the parent CTO's rank.
  * Upgrade `conveneMeeting` (`src/lib/meetings.ts`) and `generatePhaseArtifacts` (`src/lib/sdlc-reports.ts`) to support genuine multi-agent fan-out/fan-in: the CTO dispatches bounded assignments to Architecture, DevSecOps, and SQA sub-agents in isolated context windows, and only their structured findings, risks, and evidence links return to the parent state (preventing context window pollution).
  * Upgrade `src/lib/agent-swarm.ts` from a 3s fire-and-forget POST to DeepAgents' `AsyncSubAgent` protocol (`launch` → durable `externalTaskId` in `orchestration_events` → background status reconciliation / webhook callback → parent thread resume).

---

### 3. Implement `CompositeBackend` Virtual Filesystem Routing over `/toolspace`, `context_documents`, and SDLC Artifacts — **Phase 2**

* **Current bottleneck:**
  * DeepAgents relies on a rich filesystem (`ls`, `read_file` with line offsets, `write_file`, `edit_file` exact string replacement, `glob`, `grep`) as externalized working memory for code and specifications.
  * RATIH's `src/lib/tooling/adapters/files.ts` only supports whole-file `files.read` / `files.create` / `files.update` (capped at `50,000` bytes, no line-range reads, no surgical `edit`, no `glob` or `grep`), and **every file write blocks on human approval**—making iterative multi-step drafting or code refactoring impractical.
* **DeepAgents improvement:**
  * Adopt DeepAgents' `CompositeBackend` + `FilesystemPermission` path-prefix routing over RATIH's storage tiers.
* **Concrete repository changes:**
  * Implement `src/lib/sdlc-harness/composite-backend.ts` mounting distinct trust zones by path prefix:
    * `/scratch/` → `StateBackend` (ephemeral per-thread scratchpad and drafts; **auto-allowed read/write** with zero human approval friction so agents can freely iterate on specs, threat models, and Mermaid diagrams).
    * `/memories/` → `StoreBackend` backed by a new `agent_long_term_memories` SQLite table scoped by `(projectId, department)` or `agentId`.
    * `/contexts/` → Read-only virtual mount over `context_documents` dynamically filtered by the calling bot's `rank` (`src/lib/contexts.ts`).
    * `/artifacts/<project_code>/<phase>/` → Versioned SDLC deliverables (`project_reports`, ADRs, test matrices); drafts write cleanly, while **promoting/publishing** an artifact to an official phase gate triggers RATIH's human approval workflow.
    * `/toolspace/` → Routed through `src/lib/tooling/adapters/files.ts` with `FilesystemPermission` policies and mandatory human approval for external host-mounted mutations.
  * Add `files.grep`, `files.glob`, `files.read_range` (`offset`, `limit`), and `files.edit` (`old_text` → `new_text` with `expectedHash` optimistic concurrency, extending the hash locking already in `files.ts`) to `src/lib/tooling/adapters/files.ts` and `src/lib/tooling/registry.ts`.

---

### 4. Enforce Automated SDLC Phase Gate Grading with `RubricMiddleware` + RASQ Verification (`verdict.ts`) — **Phase 3**

* **Current bottleneck:**
  * In `src/lib/project-phase-service.ts` (`writeProjectPhaseStatus`), marking any of the 7 SDLC phases (`planning` → `analysis` → `design` → `coding` → `testing` → `deployment` → `maintenance`) as `completed` automatically starts the next phase with **zero programmatic check** that required deliverables exist, that SQA/DevSecOps reviewed them, or that RASQ verification (`src/lib/verification/verdict.ts`) isn't `failed`, `stale`, or `absent`.
  * The strict SDLC gate contracts in `scripts/sql/product-delivery-swarm.sql` exist only as advisory prompt text.
* **DeepAgents improvement:**
  * Combine DeepAgents' **`RubricMiddleware`** (an independent grader sub-agent that evaluates transcripts and artifacts against structured criteria and emits `satisfied | needs_revision | failed`, iterating up to `max_iterations`) with RATIH's deterministic `projectVerdict()` (`src/lib/verification/verdict.ts`).
* **Concrete repository changes:**
  * Codify phase exit rubrics in `src/lib/sdlc.ts` (extending `SDLC_PHASES[i].reviewFocus` into typed `Criterion[]` per phase—e.g., *Design* requires component boundaries, ADR, and threat model with mitigation owners; *Testing* requires requirements-to-test traceability + `projectVerdict === "verified"`).
  * Attach `RubricMiddleware` configured with an **independent SQA/Audit model slot** (enforcing `docs/agentic-change-request-workflow.md` §9: *"Can the implementing agent also be the reviewer? No."*) before an agent may submit `db.phases.update(status: "review" | "completed")`.
  * Add a server-side policy guard in `writeProjectPhaseStatus` (`src/lib/project-phase-service.ts`) that blocks `coding`, `testing`, or `deployment` completion when RASQ verification is linked and `projectVerdict` is `failed` or `stale`, unless an explicit human risk-acceptance approval is recorded.

---

### 5. Upgrade Context & Memory with Summarization and Bounded Blob Offload — **Phase 1A; scoped memory/files in Phase 2**

* **Current bottleneck:**
  * `src/lib/chat-context.ts` (`refreshConversationMemory`) slices turns older than 8 messages to `125` characters (`turn.content.slice(0, 125)`), destroying multi-paragraph specs, diffs, and tool outputs.
  * `src/lib/ai.ts` (`normaliseTurns`) hard-truncates total serialized history to `6,000` characters regardless of model context window size.
  * `src/lib/tooling/chat-loop.ts` (`resultContent`) discards any tool payload over `50,000` bytes and replaces the entire result with `{ truncated: true }`.
  * `src/lib/contexts.ts` (`composeSharedContext`) injects *every* active project, 20 activities, and 12 meetings into every bot's system prompt, wasting tokens on unrelated projects.
* **Required improvement:**
  * Validate official JS middleware support and implement only small local equivalents where necessary. Preserve deterministic no-key behavior and account for summarization model calls in telemetry.
  * **Phase 1A token-budgeted summarization:** Replace character-only slicing with model/profile-aware budgets and structured summaries of decisions, blockers, artifact references, and pending approvals. Existing raw `chat_messages` remain authoritative; summaries are derived state, not a licence to delete or rewrite history. Define trigger, failure fallback, size cap, and token-cost measurement without assuming a savings percentage.
  * **Phase 1A large-output offload:** Replace silent loss of oversized tool results with bounded, content-addressed storage and an authorized head/tail preview plus opaque reference. The Phase 1 CR must choose storage, byte limits, Unicode/binary handling, access control, and retention without pulling the Phase 2 `CompositeBackend` forward.
  * **Phase 2 scoped memory:** `/scratch/history`, `/memories`, `AGENTS.md`, on-demand `grep`/`read_range`, and prompt-cache placement are designed with the virtual filesystem and reviewed only after their authorization model is explicit.

---

### 6. Add Durable Agent Working Plans without Bypassing Official Task Governance — **Phase 1A**

* **Current bottleneck:** Long-running work has no durable graph-local working plan; mapping every internal checklist update to an approved official task would create inappropriate approval traffic, while silently bypassing task governance would be unsafe.
* **Required improvement:**
  * Implement a validated graph-local `write_todos` state with an explicit tool ID, maximum count/length/depth, authoritative run/thread binding, and durable checkpoint semantics. Keep the **external callable registry frozen at exactly 17 tools**; this internal graph capability requires an explicit classification/test, not an accidental 18th governed tool.
  * Working todos describe the current agent run only. They do **not** create, assign, update, close, or award points for official `tasks` / `project_sprints`, and no Kanban or Smart Workstation write-back is part of Phase 1.
  * Phase 1 may expose bounded read-only run progress derived from durable state; any bidirectional synchronization, official task checklist semantics, or assigned-bot task writes require a separate product/governance CR.

---

### 7. Evolve `skills` (`600`-Char Prompt Snippets) into Progressive-Disclosure `SKILL.md` Playbooks — **Phase 2**

* **Current bottleneck:**
  * `src/lib/skills.ts` caps every skill at `MAX_SKILL_DEFINITION = 600` characters (`skillBrief` further trims to `160` chars in prompts!) and injects *every* assigned skill into *every* prompt.
  * Complex enterprise SDLC playbooks—OWASP threat modeling templates, Drizzle migration procedures (`docs/AI_CONTEXT.md`), RASQ verification runbooks, or PRINCE2/Scrum gate checklists—cannot fit inside 160–600 characters.
* **DeepAgents improvement:**
  * Adopt DeepAgents' **`SkillsMiddleware` + progressive tool/skill disclosure** (`SKILL.md` YAML frontmatter + on-demand full playbook loading).
* **Concrete repository changes:**
  * Extend `skills` in `src/db/schema.ts` via an additive Drizzle migration (`slug`, `playbookMarkdown` up to `32,000` chars, `recommendedTools` JSON array, `sdlcPhases` JSON array) and support syncing repository-scoped `.agents/skills/<slug>/SKILL.md` bundles (matching DeepAgents' `.agents/skills` convention).
  * Inject only compact frontmatter (`name`, `category`, `160`-char `definition`) into the initial system prompt, and expose a read-only `skills.read_playbook` tool (or `SkillsMiddleware` virtual file path) so the agent loads the full SOP, output schema, and domain rules only when executing that task.

---

### 8. Replace Host-Coupled Tool Execution with Isolated Container Sandboxes — **Phase 2**

* **Merged Phase 0 baseline, not a new Phase 1 fix:** `cli.run` already fails closed without `TOOL_CLI_ALLOWLIST`, resolves the executable and realpath-confined cwd under `TOOLSPACE_ROOT`, and supplies a minimal child environment without provider/MCP/approval/database/session secrets. `http.browse` already validates DNS answers per request, uses pinned guarded connections with manual redirects, validates each hop, blocks credentials/proxy bypass, and treats private/local opt-in as development-only. The frozen 17-tool invariant and Node 20/22 CI/security tests are merged. Any further adapter defect requires new reproduction evidence and its own fix CR.
* **Required Phase 2 improvement:** Implement and review a sandbox boundary before coding/verification agents execute shell commands. Ephemeral per-project workers must mount only the intended target workspace, receive no control-plane credentials, have explicit resource/timeout/network policy, and prevent container/namespace escape or access to RATIH's database.
* **Minimum controls:** Read-only control-plane configuration, separately provisioned least-privilege worker identity, isolated temporary state, bounded output/logs, tested cancellation and cleanup, and explicit allowed commands/build dependencies. Preserve Phase 0's CLI/HTTP security invariants rather than routing around them.
* **Phase 1 boundary:** The minimal Python sidecar does not expose `execute`, arbitrary code/shell, host mounts, target-repository credentials, or unrestricted network access. Coding agents, verifier agents, and broader network egress are not prerequisites for Phase 1A or 1B.

---

### 9. Add Provider/Model `HarnessProfiles` and Token Telemetry — **Phase 1A; financial enforcement in Phase 3**

* **Current bottleneck:** `src/lib/ai.ts` formats provider payloads directly; provider-specific tool-call recovery and cache behavior need validation. Existing `ai_calls` telemetry is not yet a durable parent/child run trace, and future multi-agent spend is not connected to budgets.
* **Phase 1A required improvement:**
  * Validate the actual JS profile/middleware surface before adopting DeepAgents abstractions. Add provider error/tool-call handling only where required by the durable chat path; do not claim universal provider compatibility.
  * Record main-graph and summarization calls in `ai_calls` with run/thread/parent-call correlation where schema permits, additive migration where necessary, bounded metadata, redaction, and no secrets/raw approval tokens. Preserve deterministic offline fallback and avoid duplicate telemetry during retry/reconciliation.
  * Define usage-reporting gaps and cost fields as observational data. Do not claim precise token cost when a provider omits usage or pricing is unknown.
* **Phase 1B sidecar telemetry:** Correlate authenticated service request, trace, latency, status, and failure/retry events without sharing control-plane secrets or granting database access.
* **Deferred to Phase 3:** Pricing metadata governance, authoritative IDR cost calculations, `finance_entries` postings, budget circuit breakers, and pausing background agents. They require financial-data ownership, idempotent accounting, and multi-agent semantics that do not exist in Phase 1.

---

### 10. Dogfood the Change-Request Workflow as an Executable Multi-Agent Graph — **Phase 3**

* **Current bottleneck:** `docs/agentic-change-request-workflow.md` defines a staged CR pipeline and human gates, but it is not yet an executable multi-agent state graph.
* **Corrected baseline:** The V1 loader and missing-CI blockers are resolved. Portable app/MCP loaders, direct tooling/orchestrator/token/CSRF/CLI/HTTP tests, the exact 17-tool invariant, and Node 20/22 `typecheck`, `lint`, `test`, `build`, and scratch-migration CI are merged at the target baseline. Do not redo them as part of this roadmap.
* **Phase 3 design after Phases 1A/1B and 2:** Encode the CR stages as a graph only after durable interruption/resume, service recovery, sandboxing, authorization, artifact storage, and evaluation controls have been independently verified.
  * Read-only triage under a server-resolved subordinate identity.
  * Plan/ADR authoring with human Plan Approval for applicable CR classes; drafting a plan never constitutes plan approval.
  * Implementation only in the Phase 2 sandbox and approved repository/workspace scope.
  * Independent verification on a clean checkout, bounded repair loops, explicit verdict provenance, and fail-closed human escalation.
  * Office/Smart Workstation event streaming consumes validated runtime events but cannot create authority, approvals, or evidence by itself.
* No stage may self-approve a plan, merge, release, risk acceptance, or production enablement. Existing CR/ADR and independent-review requirements remain authoritative.

---

## Phased Implementation Roadmap

Phase 1 must be delivered incrementally, not as one large replacement of chat, database, orchestration, and deployment. **1A and 1B are separate CRs with separate approval and verification; 1B does not need to wait for 1A if its contract can be verified independently.** Phase 2 is decomposed below into six independently evidenced sub-CRs (2A–2F). The names are planning units, not authorization.

| Phase | Scope and deliverables | Explicit boundary / exit evidence |
| :--- | :--- | :--- |
| **Phase 0 — merged baseline** | Portable app/MCP loaders; fail-closed CLI and guarded HTTP controls; direct approval/orchestrator/security tests; canonical literal environment gate; Node 20/22 CI; 17-tool invariant. | Merged at `c9a33a0e681f74f7b70378f691ee6d90a572da92`. Do not repeat. Human-gated deployment smoke, required-check governance, and separately owned dependency finding remain outside this completion claim. |
| **Phase 1A — Durable Chat Core** | Validate/pin JS DeepAgents/LangGraph; durable libSQL checkpoint/outbox or proven equivalent; bounded graph-local todos; token-budgeted context/summaries; bounded large-output offload; run/model telemetry; durable approve/reject interruption and resume; additive migrations, rollback, default-off rollout, and human-controlled canary. | Keep exactly 17 external tools, existing sessions/principals/authorization, approval token/hash/TTL/CAS, single tool execution, governance trails, and deterministic offline fallback. Exit requires fresh-process/crash/concurrency/rejection/idempotency/migration/rollback/no-key tests and an evidence-pack review. No sidecar checkpoint authority or production enablement. |
| **Phase 1B — Minimal Python Sidecar Foundation** | Independently scoped Python packaging/pins and supported runtime; authenticated versioned health/readiness and bounded execution envelope; request/result validation, trace correlation, timeouts, bounded errors, deployment/rollback/runbook, and integration/restart/contract tests. Start with no-op or explicitly non-mutating execution. | No direct primary DB, control-plane secrets, independent tools/approvals, arbitrary code/shell, sub-agents, coding/verification work, or production autonomy. Any real tool execution is separately bounded and returns through existing Next.js policy/orchestrator with a subordinate principal. Define sidecar network policy before real work. |
| **Phase 2A — Governed file tools** | Add the four approved `files.read_range`, `files.glob`, `files.grep`, and `files.edit` entries, approval previews, policy wiring, and inventory documentation. | Only the approved 17→21 registry expansion; no other tools or authorization semantics change. Exit: PR #9 merged (`610261f`); 21-tool invariant and file-tool approval/confinement tests; [CR-2A evidence](change-requests/evidence/phase2-cr-2a.md). No production enablement. |
| **Phase 2B — Internal virtual filesystem and scratch** | Server-only `CompositeBackend`, virtual path routing, per-thread scratch, rank-filtered contexts, read-only confined toolspace, quotas and default-off mount gates. | Not a model tool, no `execute` operation, no toolspace mutation except existing governed tools, and no production flag change. Exit: PR #10 merged (`daa61b7`); migrated scratch-DB VFS tests and regression suite; [CR-2B evidence](change-requests/evidence/phase2-cr-2b.md). |
| **Phase 2C — Scoped memories and artifacts** | Additive storage for bounded, versioned memories and project artifacts; membership/audience checks; authenticated staff publication. | No lifecycle/phase writes, no registry additions, and no expansion of approval/session authority. Exit: schema PR #11 (`64e4643`) and implementation PR #12 (`d104517`); transaction, quota, rank, publish and no-phase-mutation tests; [CR-2C evidence](change-requests/evidence/phase2-cr-2c.md). |
| **Phase 2D — Skills and playbooks** | Strict skill metadata, assigned/rank-filtered reads, bounded prompt pointers, database precedence, offline bundle sync and CI validation. | No `skills.read_playbook` tool, no automatic playbook execution, no registry changes, and no production enablement. Exit: PR #12 merged (`d104517`); parser, disclosure, collision/idempotency tests and `skills:sync -- --check`; [CR-2D evidence](change-requests/evidence/phase2-cr-2d.md). |
| **Phase 2E — Fixed-operation sandbox worker** | Separate authenticated `sandbox.v1` worker; signed bounded input staging from published rank-visible artifacts; fixed in-process `wc`/SHA-256 only; timeouts, cancellation, cleanup, bounded output and project/executable gates. | No shell/child process, arbitrary code, artifact endpoint, public port, model tool, local fallback, or production enablement. Worker is internal-only and resource-limited; Phase 1B sidecar remains unchanged. Exit: signed protocol and worker tests plus sandbox topology/egress CI evidence in [run 46874809372](https://github.com/syukri1981/deep-agent-simulator/actions/runs/46874809372); see [CR-2E evidence](change-requests/evidence/phase2-cr-2e.md). Gates remain off; no public route invokes the wrapper. |
| **Phase 2F — CI, docs and evidence** | Python worker tests, Docker topology assertions, egress-denial/cleanup probes, signed health, evidence logs, and V2/runbook boundary updates; retain Node 20/22 and sidecar verification. | CI verifies configured test topology, not production readiness or authorization to enable. Exit: full workflow passed on head `4a20712` in [run 46874809372](https://github.com/syukri1981/deep-agent-simulator/actions/runs/46874809372), including `sandbox-topology`, `sidecar-topology`, both Node versions and sidecar verification; workflow correction merged in PR #15 (`619720e`). See [CR-2F evidence](change-requests/evidence/phase2-cr-2f.md). |
| **Phase 3 — Multi-Agent SDLC & Gate Governance** | Real `SubAgent`/`AsyncSubAgent` fan-out/fan-in, durable parent/child completion and reconciliation; RASQ/rubric gates; financial token-cost accounting/budget controls; executable CR workflow and evaluation gates. | Each high-risk bounded context needs its own plan/ADR and human gates. A model, rubric, or subordinate agent cannot grant itself authority, approve its own plan, merge, release, or accept risk. |

**Follow-on note:** CR-2G (limited model binding) is tracked separately from the six Phase 2 delivery slices above. It permits only explicit read-only skill excerpts in authenticated staff text inference; it adds no model-directed filesystem operation, sandbox dispatch, or registry tool. See [CR-2G evidence](change-requests/evidence/phase2-cr-2g.md).

### Phase 1A/1B Contract Before Implementation

A future planning CR/ADR must inspect the then-current tree and resolve, with official package/source references where applicable:

* Exact supported JS and Python package/runtime versions and APIs; no version or middleware claim is accepted from memory.
* One checkpoint authority and one run/thread identity model; transaction and migration ordering; retry/outbox ownership; maximum checkpoint/output/event sizes; redaction and retention.
* Sidecar authentication (including rotation/revocation), principal binding, service contract version, request idempotency, result authenticity, and deployment trust boundaries. The sidecar cannot accept browser credentials as a shortcut.
* Whether Phase 1B remains no-op/non-mutating or includes a specifically named read-only/governed call. Any write path still requires the existing human approval flow and a separate explicit scope statement.
* Default-off configuration and literal-environment gate, local/prod-like test topology, observability, rollback, and human canary/rollback owner. Existing literal gate names must not be silently redefined.
* Verification matrix: unit, integration, fresh-process restart, crash points, duplicate/stale completion, approval expiry/rejection, cross-thread/principal/tool/hash rejection, concurrent requests, schema forward/backward behavior, no-key fallback, and bounded sidecar failure/recovery.

## Deferred Decisions Requiring Separate Explicit Scope / CRs

The following are **not silently included** in Phase 1A or 1B. Some may be small amendments to a proposed Phase 1 CR, but each requires an explicit decision, threat/authorization analysis, tests, and plan approval before implementation:

| Deferred item | Owner / required decision |
| :--- | :--- |
| Approval argument `edit` | Prefer a separate follow-up. If included in Phase 1A, explicitly approve superseding-request/hash/challenge semantics and tests. |
| Approval token, CAS, TTL, session, cookie, CSRF, or principal redesign | Separate security CR/ADR; durability work must preserve current controls unless such a CR is approved. |
| Official task/sprint writes or bidirectional todo synchronization | Separate product/governance CR; no assigned-bot write exception by implication. |
| External registry expansion or policy changes | Separate registry/policy CR with versioned inventory and double-authorization tests; frozen 17-tool baseline remains until then. |
| CompositeBackend, virtual file tools, `AGENTS.md`, `SKILL.md`, coding/verification workers, or sandbox execution | Phase 2 CR(s), not Phase 1 sidecar bootstrapping. |
| Real sub-agents, async fan-out/fan-in, SDLC gates, financial postings/budgets, or CR dogfooding | Phase 3 CR/ADR(s). |
| Universal/private HTTP egress, new provider/worker egress, or relaxed CLI/sandbox controls | Separate network/security decision and explicit runtime/deployment allowlists; Phase 0's bounded adapter controls do not establish universal egress safety. |
| Sidecar-first primary chat/checkpoint ownership | New architectural decision/ADR replacing the ownership boundary in this document; not an implementation detail of Phase 1B. |
| Production data migration, production enablement, unattended/background execution, deployment smoke, release, or auto-merge | Environment-specific operational CR, approved plan, human canary/rollback owner, and evidence pack. Durable execution is not unattended authorization. |
| Existing critical npm audit item | Retain its separate dependency/security ownership; do not mark it resolved by Phase 0 or this roadmap. |

## Non-Goals and Planning Status

This V2 does not select package versions, approve a schema, approve a CR, change code, or certify production readiness. It does not authorize dependency installation, migrations, live credentials, external calls, feature-flag changes, production deployment, merge, release, or unattended execution. Phase 1 planning must begin with a fresh baseline inspection and its own reviewed CR/ADR before implementation.

**Expected long-term outcome:** durable and recoverable human-governed chat in Phase 1A; a least-privilege hybrid service foundation in Phase 1B; safe coding workspaces in Phase 2; and only then isolated multi-agent SDLC automation, gates, financial controls, and executable CR dogfooding in Phase 3.

## Phase 2 implementation status

This status supplements the historical analysis above; it does not authorize production enablement.

- **CR-2A–2D:** The governed registry has 21 tools. Internal VFS, scoped memory/artifact workflows, and database-backed skill playbooks are implemented behind default-off gates. CTO/COO reviews remain advisory and do not replace staff approval.
- **CR-2E:** The separate worker supports authenticated, bounded `sandbox.v1` requests with staged published artifacts and fixed in-process `wc`/SHA-256 operations. It does not launch a shell or child process. The server-only wrapper checks a real staff session, active project membership, artifact audience, allowlists, and default-off gates; no public or model-facing route invokes it. Worker isolation and egress denial were exercised by the passing sandbox topology job in [workflow run 46874809372](https://github.com/syukri1981/deep-agent-simulator/actions/runs/46874809372). This is CI evidence, not production authorization.
- **CR-2F:** The full workflow passed in run 46874809372 on head `4a20712`: Node 20/22, sandbox tests/topology, and sidecar tests/topology. The earlier workflow validation and Docker capability assertions were corrected in PR #15, merged as `619720e`.
- **CR-2G:** A limited binding supports explicit read-only skill excerpts in authenticated staff text inference. It is not a model-directed filesystem or sandbox execution path; see its separate evidence note.

Do not deploy CR-2E or enable its gates without a separate operational/security approval. The control-plane wrapper has no public or model-facing route; a future operator-facing caller requires its own reviewed change and existing authorization policy. See the [worker status](../sandbox-worker/README.md), [CR-2E evidence](change-requests/evidence/phase2-cr-2e.md), and [CR-2F evidence](change-requests/evidence/phase2-cr-2f.md).
