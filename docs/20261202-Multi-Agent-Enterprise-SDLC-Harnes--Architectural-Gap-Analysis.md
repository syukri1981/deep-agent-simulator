# Multi-Agent Enterprise SDLC Harness — Architectural Gap Analysis (RATIH vs. LangChain DeepAgents)

```
Version:    20261201T212500Z
Status:     draft
Supersedes: none
Type:       architectural gap analysis & roadmap
Target:     syukri1981/deep-agent-simulator @ cf57cc8865594f53cdbf751fc20b34d3b0beefe0
Reference:  https://github.com/langchain-ai/deepagents (Python SDK) & https://github.com/langchain-ai/deepagentsjs (TypeScript SDK)
```

---

## Executive Summary: Architectural Gap Analysis

**RATIH / RADOF-Ai** (`syukri1981/deep-agent-simulator`) already implements **enterprise governance primitives** that raw LangChain DeepAgents intentionally leaves out of scope (per DeepAgents' `THREAT_MODEL.md`, DeepAgents follows a *"trust the LLM; enforce boundaries at the tool/sandbox level"* model):

* **Keep as-is (do not replace):**
  * Frozen, code-owned tool registry (`src/lib/tooling/registry.ts`) with `Object.freeze` and stripped internal adapter references.
  * Double-checked server-side rank and policy predicates (`src/lib/project-policy.ts`, `src/lib/hierarchy.ts`, `src/lib/tooling/policy.ts`).
  * SHA-256 hash-bound 24-hour approval challenges with Compare-And-Swap (CAS) status transitions and single-executor semantics (`src/lib/tooling/orchestrator.ts`, `src/lib/tooling/approvals.ts`, `POST /api/tool-approvals/[requestId]`).
  * Append-only 7-trail audit and finance ledgers (`src/db/schema.ts`, `src/lib/audit.ts`, `src/lib/finance.ts`).
  * Deterministic, honestly labelled offline fallback (`localAnswer()`, `localDiscussion()`, `localPhaseArtifacts()`).

However, **RATIH's agent execution runtime is currently stateless, single-turn, and single-agent**:

1. **No graph persistence or resumable interrupts:** In `src/lib/tooling/chat-loop.ts` (`MAX_PROVIDER_ROUNDS = 10`), when a write-class tool enters `awaiting_approval`, the model loop **terminates**. When an authenticated human approves via `/api/tool-approvals/[requestId]`, `src/lib/tooling/approval-chat-resume.ts` looks up an **in-memory `globalThis.__radofPendingApprovalChats` `Map`** (lost on container restart) and appends a static `source: "local"` summary string to `chat_messages`—**the agent never wakes back up to continue its multi-step SDLC plan**.
2. **Simulated vs. real multi-agent delegation:** `src/lib/meetings.ts` (`conveneMeeting`), `/api/scrum` (`src/app/api/scrum/route.ts`), and `src/lib/sdlc-reports.ts` make **a single LLM call** from the convenor's or lead's model to *roleplay* an entire multi-person transcript (`Write the transcript now as Name: turn lines`). Furthermore, `scripts/sql/product-delivery-swarm.sql` (`RATIH Delivery CTO` + `Architecture`, `DevSecOps`, and `SQA` Managers) is purely prompt/context seeding with zero runtime sub-agent spawning, and `src/lib/agent-swarm.ts` is only a 3-second-timeout fire-and-forget proxy to an external container API.
3. **Naive context & memory scaling:** `src/lib/ai.ts` (`normaliseTurns`) hard-slices turn history to `6,000` characters, and `src/lib/chat-context.ts` (`refreshConversationMemory`) truncates aged turns to `125` characters joined by `" | "` up to `1,200` characters. Long-horizon SDLC work loses critical architectural, code, and test details immediately.

---

## Integration Architecture Choice: In-Process TypeScript vs. Sidecar Python

Because RATIH is a strict Next.js 16 / TypeScript + libSQL monolith (`src/components` → `src/app` → `src/lib` → `src/db`), there are two viable ways to adopt LangChain DeepAgents:

* **Path A — In-Process TypeScript (`deepagents` + `@langchain/langgraph`):** Install the official JS/TS DeepAgents and LangGraph packages inside `src/lib/` while routing all tool execution through RATIH's existing `connectInProcessMcpClient` (`src/lib/tooling/mcp-client.ts`) and shared orchestrator. Best for lowest operational friction in chat, stand-ups, meetings, and SDLC phase orchestration.
* **Path B — Isolated Python Worker Sidecar (`langchain-ai/deepagents`):** Deploy the Python DeepAgents SDK (which includes `RubricMiddleware`, `AsyncSubAgentMiddleware`, `BaseSandbox`, and `libs/acp`) in `compose.yaml` as the concrete implementation of the isolated runtime that `src/lib/agent-swarm.ts` (`AGENT_SWARM_API_URL`) and `/api/mcp` (via `npm run mcp:token`) already anticipate. Best for heavy coding, repository testing, and sandboxed CLI execution.
* **Hybrid (Recommended for Enterprise SDLC):** Run TypeScript `deepagents` in-process for orchestrator/management bots (CTO, PM, Architecture) checkpointed in libSQL, while delegating coding/verification tasks (`AsyncSubAgent`) to isolated Python `deepagents` sandbox workers authenticating back to RATIH via bot-bound HMAC MCP tokens (`/api/mcp`).

Regardless of deployment topology, the **10 concrete improvements below** deliver the highest value for a long-term multi-agent Enterprise SDLC harness.

---

## Top 10 Concrete Improvements (Ranked by Enterprise SDLC Impact)

### 1. Replace Ephemeral `chat-loop.ts` + `globalThis` Map with LangGraph Checkpointed Threads & True HITL `interrupt()`

* **Current bottleneck:**
  * `src/lib/tooling/chat-loop.ts` runs an in-memory `for (let round = 0; round < 10; round++)` loop and explicitly states: *"A mutation becomes `awaiting_approval`. The turn tells the user what is pending; the model turn is not resumed after a human approves."*
  * `src/lib/tooling/approval-chat-resume.ts` stores pending chat resume pointers in `globalThis.__radofPendingApprovalChats` (ephemeral RAM) and only inserts a static formatted result message when approved.
* **DeepAgents improvement:**
  * Back every SDLC workflow and chat session with a **LangGraph SQLite/libSQL Checkpointer** (keyed by `thread_id = chat_sessions.session_id` or `sdlc_run_id`) and DeepAgents' `interruptOn` / `humanInTheLoopMiddleware`.
* **Concrete repository changes:**
  * Add Drizzle-managed checkpoint tables (`langgraph_checkpoints`, `langgraph_writes`) in `src/db/schema.ts` (preserving RATIH's single-DB libSQL architecture) and remove the ephemeral `Map` in `src/lib/tooling/approval-chat-resume.ts`.
  * Wrap RATIH's write-class tools (`risk !== "read"` in `src/lib/tooling/policy.ts`) so that when `submitToolRequest` returns `awaiting_approval` with `requestId`, the graph raises a LangGraph `interrupt({ requestId, toolName, argsHash })` and persists its exact execution state.
  * In `POST /api/tool-approvals/[requestId]/route.ts`, after `decideToolRequest` commits the CAS transition (`approved` / `rejected`) and executes the tool once in `src/lib/tooling/orchestrator.ts`, invoke the graph with `new Command({ resume: toolOutcome })` so the agent **actually wakes up and continues its multi-step SDLC plan** across hours or days, surviving container restarts.
  * Support DeepAgents' 3-way HITL decision modes: `approve`, `reject` (feeding structured reviewer rejection reasons back to the agent), or `edit` arguments (re-computing `argumentsHash` in a new superseding `tool_execution_requests` row so append-only audit integrity is preserved).

---

### 2. Turn the Seeded Delivery Swarm (`CTO` → `Arch` / `DevSecOps` / `SQA`) into Real Isolated Sub-Agents (`SubAgentMiddleware` & `AsyncSubAgentMiddleware`)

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

### 3. Implement `CompositeBackend` Virtual Filesystem Routing over `/toolspace`, `context_documents`, and SDLC Artifacts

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

### 4. Enforce Automated SDLC Phase Gate Grading with `RubricMiddleware` + RASQ Verification (`verdict.ts`)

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

### 5. Upgrade Context & Memory from 125-Char String Slicing to `SummarizationMiddleware`, `_blob_offload`, and Scoped `AGENTS.md` Memory

* **Current bottleneck:**
  * `src/lib/chat-context.ts` (`refreshConversationMemory`) slices turns older than 8 messages to `125` characters (`turn.content.slice(0, 125)`), destroying multi-paragraph specs, diffs, and tool outputs.
  * `src/lib/ai.ts` (`normaliseTurns`) hard-truncates total serialized history to `6,000` characters regardless of model context window size.
  * `src/lib/tooling/chat-loop.ts` (`resultContent`) discards any tool payload over `50,000` bytes and replaces the entire result with `{ truncated: true }`.
  * `src/lib/contexts.ts` (`composeSharedContext`) injects *every* active project, 20 activities, and 12 meetings into every bot's system prompt, wasting tokens on unrelated projects.
* **DeepAgents improvement:**
  * Adopt DeepAgents' 3-tier context management stack: `SummarizationMiddleware`, content-addressed `_blob_offload` / large tool-output eviction, and `MemoryMiddleware` (`AGENTS.md` project memory) paired with prompt-caching middleware (`anthropicPromptCachingMiddleware` / cache breakpoints).
* **Concrete repository changes:**
  * **Token-budgeted summarization:** Replace `refreshConversationMemory` and the `6,000`-char slice in `normaliseTurns` with model-profile-aware `SummarizationMiddleware` that triggers at ~80% of the model's context budget, archives raw evicted messages to `/scratch/history/` in the backend (so agents can still `grep` or `read_range` exact historical details), and writes structured state summaries (Decisions, Blockers, Artifact Paths, Pending Approvals) to `chat_memories`.
  * **Large tool output offload:** Instead of dropping >50 KB tool results in `chat-loop.ts`, write large `cli.run`, `files.read`, and `http.browse` outputs to `/scratch/blobs/<sha256>` and return a head/tail preview plus the virtual path so the model can inspect sections on demand.
  * **Project-scoped `AGENTS.md` + Prompt Caching:** Add persistent project-level memory files (capturing architectural invariants and repo traps like `docs/AI_CONTEXT.md` §5) placed before provider cache breakpoints (`cache_control: { type: "ephemeral" }`), cutting multi-turn input token spend by 70–90%.

---

### 6. Add Native Planning (`write_todos`) Synced Bidirectionally with RATIH's `tasks` & `project_sprints` Tables

* **Current bottleneck:**
  * DeepAgents' core driver for long-horizon reliability is `TodoListMiddleware` (`write_todos`), which keeps a live, structured decomposition of steps (`pending | in_progress | completed`) in agent state across turns.
  * In RATIH, `db.tasks.create` and `db.tasks.update` (`src/lib/tooling/adapters/database.ts`) are `risk: "write", approval: "required"` tools—an agent cannot maintain a granular 10-step engineering checklist without spamming human approvers with 10 separate approval challenges.
* **DeepAgents improvement:**
  * Separate **autonomous working-plan todos** (`write_todos`) from **human-governed sprint commitments** (`tasks` / `project_sprints`), while linking them cleanly in the UI.
* **Concrete repository changes:**
  * Add an `agent_run_todos` table (or structured JSON state on `chat_sessions` / `sdlc_runs`) updated freely by DeepAgents' `write_todos` tool without approval gates, and render live step progress in the Chat console, `/management` Kanban view, and `/smart-workstation` panels.
  * Keep `db.tasks.create` / `db.tasks.update` human-gated for **official sprint scope, story point, or assignee mutations**, while optionally allowing an assigned bot (`task.assigneeId === principal.agentId`) to append sub-checklist progress on its own active task.

---

### 7. Evolve `skills` (`600`-Char Prompt Snippets) into Progressive-Disclosure `SKILL.md` Playbooks (`SkillsMiddleware`)

* **Current bottleneck:**
  * `src/lib/skills.ts` caps every skill at `MAX_SKILL_DEFINITION = 600` characters (`skillBrief` further trims to `160` chars in prompts!) and injects *every* assigned skill into *every* prompt.
  * Complex enterprise SDLC playbooks—OWASP threat modeling templates, Drizzle migration procedures (`docs/AI_CONTEXT.md`), RASQ verification runbooks, or PRINCE2/Scrum gate checklists—cannot fit inside 160–600 characters.
* **DeepAgents improvement:**
  * Adopt DeepAgents' **`SkillsMiddleware` + progressive tool/skill disclosure** (`SKILL.md` YAML frontmatter + on-demand full playbook loading).
* **Concrete repository changes:**
  * Extend `skills` in `src/db/schema.ts` via an additive Drizzle migration (`slug`, `playbookMarkdown` up to `32,000` chars, `recommendedTools` JSON array, `sdlcPhases` JSON array) and support syncing repository-scoped `.agents/skills/<slug>/SKILL.md` bundles (matching DeepAgents' `.agents/skills` convention).
  * Inject only compact frontmatter (`name`, `category`, `160`-char `definition`) into the initial system prompt, and expose a read-only `skills.read_playbook` tool (or `SkillsMiddleware` virtual file path) so the agent loads the full SOP, output schema, and domain rules only when executing that task.

---

### 8. Replace Host-Coupled `cli.run` with Isolated Container Sandboxes (`SandboxBackendProtocol`) & Harden P0 Adapter Gaps

* **Current bottleneck:**
  * Connecting an autonomous multi-turn harness like DeepAgents amplifies two existing security exposures in `src/lib/tooling/adapters/`:
    1. **`cli.run` (`src/lib/tooling/adapters/cli.ts`):** Executes `spawn()` with `WORKSPACE_ROOT = process.cwd()` (the RATIH Next.js application root containing `ratih.db` and `.env`!), defaults `isCommandAllowed` to `true` for **all binaries** when `TOOL_CLI_ALLOWLIST` is unset, and inherits `process.env`—exposing `OPENAI_API_KEY`, `APPROVAL_TOKEN_SECRET`, and `MCP_AUTH_SECRET` to subprocesses (matching threat `DC5` in DeepAgents' `THREAT_MODEL.md`).
    2. **SSRF & Redirect Bypass (`src/lib/tooling/adapters/http.ts`, Review Findings F1–F3):** `isPrivateOrLocalHost` misses IPv6 loopback/private forms (`[::ffff:127.0.0.1]`, `fd00::/8`, `fe80::/10`), `fetch()` follows `302` redirects to internal hosts unvalidated, and `TOOL_HTTP_ALLOW_PRIVATE=1` lacks a `NODE_ENV !== "production"` guard.
* **DeepAgents improvement:**
  * Implement DeepAgents' `BaseSandbox` / `SandboxBackendProtocol` isolation boundary so SDLC coding and verification agents execute shell commands inside **ephemeral, network-restricted per-project containers** rather than RATIH's control-plane container.
* **Concrete repository changes:**
  * **Immediate adapter hardening:** Make `cli.ts` fail-closed when `TOOL_CLI_ALLOWLIST` is unset, pass a stripped environment allowlist (`PATH`, `HOME=/tmp`, `LANG`—never API keys or harness secrets), confine default `cwd` to `TOOLSPACE_ROOT` instead of `process.cwd()`, and remediate `http.ts` with `dns.lookup(..., { all: true })` IPv4/IPv6 range checks + `redirect: "manual"`.
  * **Isolated sandbox runner:** Route DeepAgents' `execute` capability to an isolated container backend mounted only to a workspace clone of the **target project repository**, allowing implementation and verifier agents to run `npm test`, `tsc --noEmit`, `eslint`, and `git diff` safely inside the sandbox without touching RATIH's own database or secrets.

---

### 9. Add Provider/Model `HarnessProfiles` + Roll Up Multi-Agent Token Spend into `finance_entries` Budgets

* **Current bottleneck:**
  * `src/lib/ai.ts` (`callProvider` / `callProviderTurn`) manually formats raw `fetch()` payloads across OpenAI, Anthropic, Google, and OpenCode with uniform prompting and no recovery for malformed tool calls.
  * While `ai_calls` logs provider token usage and `src/lib/finance.ts` computes labour cost from sprint points, **multi-agent LLM token spend is disconnected from `project_budgets` and `finance_entries`**. Long-running multi-agent SDLC loops can burn significant API budget invisibly.
* **DeepAgents improvement:**
  * Adopt DeepAgents' **`profiles/harness` & `profiles/provider`** layer (per-model prompt tuning, tool description overrides, `PatchToolCallsMiddleware` for dangling/malformed tool calls, `UnsupportedContentMiddleware`, and `modelRefusalMiddleware`) wrapped with RATIH telemetry and financial governance.
* **Concrete repository changes:**
  * Implement `RatihTelemetryMiddleware` around DeepAgents model calls so **every** main-agent, sub-agent, summarization, and rubric-grader invocation writes an append-only row to `ai_calls` with `projectId`, `phase`, and `parentCallId` (full multi-agent call tree!), while preserving offline fallback to `localAnswer()` / `localPhaseArtifacts()` when keys are unconfigured.
  * Add token pricing metadata (IDR per 1M input / cached-input / output tokens) to `ai_models`, automatically post aggregated agent run token costs into `finance_entries` against `project_budgets`, and enforce **per-project IDR budget circuit breakers** that pause non-critical background sub-agents when a sprint or phase AI budget cap is reached.

---

### 10. Dogfood `docs/agentic-change-request-workflow.md` as an Executable DeepAgents Graph + `libs/evals` CI Gate

* **Current bottleneck:**
  * `docs/agentic-change-request-workflow.md` specifies a rigorous 8-stage enterprise SDLC pipeline (`Intake → Triage → Plan/ADR → PlanApproval → Implementing → Verifying (max 3 loops) → HumanReview → Merge → Release/Monitor`) and §5 explicitly describes dogfooding it on RATIH.
  * Yet today: (a) none of those 8 stages exist as an executable multi-agent state graph in `src/lib/`, (b) `scripts/register-app-loader.mjs` fails on extensionless relative imports in `src/lib` (Finding **F5**), preventing unit tests on `src/lib/tooling/**`, and (c) `.github/workflows/` has **no CI workflow** (Finding **F6**).
* **DeepAgents improvement:**
  * Encode the 8-stage Change Request workflow as a **compiled DeepAgents / LangGraph supervisor state machine** verified by an automated evaluation suite modeled on DeepAgents' `libs/evals`.
* **Concrete repository changes:**
  * **Unblock testing & CI first:** Extend `scripts/register-app-loader.mjs` to resolve `.ts`/`.tsx`/`/index.ts` on relative specifiers (`./*`, `../*`), add unit tests for `tooling/orchestrator.ts`, `token.ts`, `csrf.ts`, `http.ts`, and `cli.ts`, and add `.github/workflows/ci.yml` (`typecheck`, `lint`, `test`, `build`, scratch `db:migrate`).
  * **Build `src/lib/sdlc-harness/cr-workflow-graph.ts`:** Implement Stages 1–4 + 8 as orchestrated DeepAgents sub-agents running under distinct bot identities:
    1. `TriageSubAgent` (read-only codebase inspection → classifies `size: S|M|L|XL`, `risk`, `boundedContexts`).
    2. `ArchitectSubAgent` (authors UTC-stamped plan/ADR in `/artifacts/change-requests/<UTC>-cr-<slug>.md` → pauses on LangGraph `interrupt()` for Stage 2 Human Plan Approval on `M/L/XL`).
    3. `ImplementationSubAgent` (executes in isolated sandbox git branch using `write_todos` + `files.edit` + sandboxed checks).
    4. `VerifierSubAgent` + `RubricMiddleware` (read-only clean-checkout verification running `typecheck`, `lint`, `test`, `build`, `db:migrate`, capped at `max_iterations = 3` before fail-closed human escalation).
  * **Live 3D Office & Smart Workstation Streaming:** Stream LangGraph runtime events (`subagent_spawned`, `on_tool_start`, `todo_updated`, `interrupt_waiting`) into RATIH's office state and `/smart-workstation` Mermaid/HTML monitors so bots visibly convene in the Scrum room during sub-agent fan-out, work at their desks during `Implementing`, and surface live approval badges when paused at a human gate.

---

## Phased Implementation Roadmap

| Phase | Size Class (per CR Workflow) | Scope & Key Deliverables |
| :--- | :--- | :--- |
| **Phase 0: Foundation & Safety** | **S / M** | Fix `scripts/register-app-loader.mjs` relative TypeScript imports; add `.github/workflows/ci.yml` + harness security tests; lock down `cli.ts` (`TOOL_CLI_ALLOWLIST` fail-closed, stripped `env`, `TOOLSPACE_ROOT` cwd) and `http.ts` IPv6/DNS SSRF + manual redirect validation. |
| **Phase 1: Durable DeepAgent Core** | **L** | Integrate `deepagents` + `@langchain/langgraph` with a Drizzle/libSQL checkpointer; replace ephemeral `chat-loop.ts` / `approval-chat-resume.ts` Map with LangGraph `interrupt()` + `Command({ resume })` in `/api/tool-approvals/[requestId]`; enable `write_todos`, `SummarizationMiddleware`, `_blob_offload`, and `RatihTelemetryMiddleware` (`ai_calls`). |
| **Phase 2: Virtual FS, Playbooks & Sandboxes** | **L** | Add `RatihCompositeBackend` (`/scratch`, `/memories`, `/contexts`, `/artifacts`, `/toolspace`) + `files.edit` / `grep` / `glob` / `read_range`; upgrade `skills` to progressive-disclosure `SKILL.md` playbooks; add isolated container `SandboxBackend` for target-repo build/test runs. |
| **Phase 3: Multi-Agent SDLC & Gate Governance** | **XL (with ADR)** | Activate `SubAgentMiddleware` & `AsyncSubAgentMiddleware` for the `CTO → Arch / DevSecOps / SQA` swarm with per-bot rank/context isolation; gate `writeProjectPhaseStatus` with `RubricMiddleware` + RASQ `projectVerdict`; connect `ai_calls` token costs to `finance_entries` budgets; ship the 8-stage CR dogfooding graph. |
