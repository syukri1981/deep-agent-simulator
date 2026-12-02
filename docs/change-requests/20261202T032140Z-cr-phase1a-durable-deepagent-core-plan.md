# Stage 2 Execution Plan: Phase 1A — Durable DeepAgent Core

```text
Version:    20261202T032140Z
Status:     draft — awaiting human approval
Supersedes: none
CR Issue:   https://github.com/syukri1981/deep-agent-simulator/issues/5
ADR:        docs/adr/20261202T032140Z-adr-0002-phase1a-durable-deepagent-core.md
Baseline:   syukri1981/deep-agent-simulator @ 75992e7e3c2bcffb03e2beff81ef43bb56728ce1 (origin/main)
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md
```

> **Planning-only artifact.** This document defines the Stage 2 execution plan for Phase 1A. No application code, schema, migration, dependency, environment file, CI, or feature flag is modified by this plan. Implementation awaits explicit human plan approval and mandatory human security review.

---

## 1. Problem Statement, Baseline Evidence, Bounded Contexts, Classification & Non-Goals

### 1.1 Problem Statement
RATIH's current chat/tool execution runtime is stateless across process boundaries and loses multi-step execution state whenever a human approval is required:
- `src/lib/tooling/chat-loop.ts` (lines 16, 35, 41, 256, 381, 493–499) executes an in-memory `for` loop (`MAX_PROVIDER_ROUNDS = 10`) and explicitly terminates when any tool enters `awaiting_approval`.
- `src/lib/tooling/approval-chat-resume.ts` (lines 11–22, 67–87) stores pending chat resume pointers in `globalThis.__radofPendingApprovalChats` (ephemeral RAM, lost on restart) and on approval only inserts a static `source: "local"` summary string into `chat_messages`—never resuming the agent's reasoning loop.
- `src/lib/ai.ts` (`normaliseTurns`) and `src/lib/chat-context.ts` (`refreshConversationMemory`, lines 21–35) hard-slice turn history (`6,000` chars / `125`-char excerpts up to `1,200` chars), dropping critical architectural, code, and test context on long-horizon SDLC tasks.

### 1.2 Baseline Evidence
- **Inspected `origin/main` SHA:** `75992e7e3c2bcffb03e2beff81ef43bb56728ce1` (verified clean working tree on `arena/047eea04-deep-agent-simulator`).
- **Node/Runtime:** `package.json` specifies `engines.node >= 20.18.1`, `next@^16.4.6`, `react@19.2.6`, `@libsql/client@^0.18.0`, `drizzle-orm@^1.0.0-rc.5`, `zod@^4.6.7`, `typescript@^5.9.3`.
- **Frozen Tool Registry:** `src/lib/tooling/registry.ts` exports `Object.freeze([...])` with **17** external callable tools.
- **Database:** `drizzle.config.ts` uses `dialect: "turso"` with `TURSO_DATABASE_URL ?? DATABASE_URL ?? "file:./ratih.db"`.

### 1.3 Bounded Contexts Touched
Per `docs/agentic-change-request-workflow.md` §1 (P6):
- `chat/knowledge` (`chat-loop.ts`, `ai.ts`, `chat-context.ts`, `chat_messages`)
- `tool-harness` (`approval-chat-resume.ts`, `orchestrator.ts` integration, `registry.ts` invariant)
- `audit` (`ai_calls` telemetry correlation)
- `infra` (`src/db/schema.ts`, `drizzle/`, `.env.example`, `README.md`, `/guide`)

### 1.4 CR Classification
- **Size:** **XL** (new npm dependencies, 4 new Drizzle tables, approval-adjacent resume flow).
- **Risk:** **High** (touches tool-harness continuation and persistence).
- **Mandatory Gate:** Requires **two human approvals** and **mandatory human security review** per `docs/agentic-change-request-workflow.md` §4–5.

### 1.5 Explicit Non-Goals
- No Phase 1B Python sidecar, no `SubAgent`/`AsyncSubAgent`, no sandboxing, no `CompositeBackend`, no virtual file tools, no `SKILL.md` / `AGENTS.md`.
- No approval argument `edit` (deferred to a separate follow-up CR).
- No changes to official `tasks` or `project_sprints` semantics.
- No changes to the frozen **17-tool** external manifest (`write_todos` is graph-local state only).
- No changes to approval token/hash/TTL/CAS/CSRF/principal/double-authorization controls.
- No production enablement or unattended autonomous execution.

---

## 2. Options Considered, Recommendation, Trade-offs & Reversibility

| Dimension | Option A: Custom `LibSQLCheckpointSaver` + LangGraph + Explicit Outbox (**Recommended**) | Option B: `better-sqlite3` (`@langchain/langgraph-checkpoint-sqlite`) + Inline HTTP Resume |
| :--- | :--- | :--- |
| **DB Compatibility** | Uses existing `@libsql/client` + Drizzle (`file:` and remote Turso `libsql://`). | Requires native C++ `better-sqlite3` addon; incompatible with remote Turso and adds a second SQLite driver. |
| **HTTP & Restart Durability** | Approval route enqueues `deepagent_continuations` atomically and returns immediately; worker/route resumes asynchronously. | Holding HTTP open or relying on in-process callbacks fails on multi-hour approvals or container restarts. |
| **What it gives up** | Requires implementing and testing ~300 LOC `LibSQLCheckpointSaver` (`getTuple`, `list`, `put`, `putWrites`, `deleteThread`). | Gives up Turso compatibility, native-free builds, and decoupled HTTP lifecycle. |
| **Reversibility** | Immediate via `DEEPAGENT_CORE_ENABLED=false`; additive tables only. | Harder to remove native addon and dual-driver lockfile churn. |

**Recommendation:** **Option A**. It aligns with RATIH's single `@libsql/client` persistence layer, avoids native C++ build dependencies, and cleanly separates fast approval CAS from durable graph continuation.

---

## 3. Current-State Evidence & Touch-Map

| File / Area | Current State (Evidence) | Planned Phase 1A Change |
| :--- | :--- | :--- |
| `package.json` | `@libsql/client@^0.18.0`, `zod@^4.6.7`, `next@^16.4.6` | Add `deepagents@1.17.1`, `@langchain/langgraph@1.7.6`, `@langchain/langgraph-checkpoint@1.2.3`, `@langchain/core@1.5.1`. |
| `src/db/schema.ts` | 1,179 lines; no checkpoint/outbox/offload tables. | Add `deepagent_checkpoints`, `deepagent_checkpoint_writes`, `deepagent_continuations`, `deepagent_offloads`. |
| `drizzle/` | 33 timestamped migration folders (`npm run db:generate`). | Generate 1 additive migration via `drizzle-kit generate`. |
| `src/lib/tooling/chat-loop.ts` | 529 lines; stateless `for` loop (`MAX_PROVIDER_ROUNDS = 10`). | Gate on `DEEPAGENT_CORE_ENABLED`; delegate to `runDurableDeepAgentTurn()` when enabled. |
| `src/lib/tooling/approval-chat-resume.ts` | 87 lines; `globalThis.__radofPendingApprovalChats` `Map`. | When enabled, enqueue/trigger `deepagent_continuations` instead of `globalThis` `Map` + static message. |
| `src/app/api/tool-approvals/[requestId]/route.ts` | Executes CAS + single tool execution. | On terminal status (`succeeded`/`failed`/`rejected`/`expired`), notify durable continuation outbox if thread-linked. |
| `src/lib/ai.ts` & `src/lib/chat-context.ts` | Hard char-slicing (`6,000` / `125` chars). | Add token-budgeted summarization with deterministic no-key fallback; keep `chat_messages` authoritative. |
| `src/lib/tooling/deepagent/*` | Does not exist. | New modules: `checkpoint-saver.ts`, `graph.ts`, `continuations.ts`, `context-budget.ts`, `offload.ts`, `todos.ts`. |
| `src/app/api/deepagent/continue/route.ts` | Does not exist. | New authenticated/internal continuation endpoint with CAS claim + bounded execution. |
| `.env.example`, `README.md`, `/guide` | No `DEEPAGENT_*` vars documented. | Document `DEEPAGENT_CORE_ENABLED=false` and `DEEPAGENT_OFFLOAD_THRESHOLD_BYTES=32768`. |

---

## 4. State Machines & Sequence Diagrams

### 4.1 Approval & Durable Resume Sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as User / Browser
  participant API as Next.js Chat API
  participant G as LangGraph (LibSQLCheckpointSaver)
  participant O as Tool Orchestrator (CAS)
  participant DB as libSQL (Checkpoints + Outbox)
  participant A as POST /api/tool-approvals/[requestId]
  participant W as Continuation Runner

  U->>API: Send chat message (sessionId, agentId)
  API->>G: invoke(input, { thread_id })
  G->>O: Request write tool
  O-->>G: status = awaiting_approval (requestId, argHash)
  G->>DB: Save checkpoint + interrupt({ requestId, argHash, principalId })
  G-->>API: Interrupted (awaiting_approval)
  API-->>U: Return assistant message + approval card

  Note over U,A: Hours later or after container restart...
  U->>A: Approve / Reject (CSRF + CAS + token)
  A->>O: Execute tool once (if approved) -> terminal status
  A->>DB: Enqueue deepagent_continuations (status=queued, threadId, requestId, argHash)
  A-->>U: 200 OK (decision recorded)

  W->>DB: Claim continuation via CAS (queued -> running)
  W->>DB: Verify threadId, principalId, toolName, argHash, !expired
  W->>G: invoke(Command({ resume: { requestId, status, resultRef } }), { thread_id })
  G->>DB: Load checkpoint, continue model loop, save new checkpoint
  G-->>W: Completed turn
  W->>DB: Mark continuation completed + insert assistant message to chat_messages
```

### 4.2 Continuation Outbox State Machine

```mermaid
stateDiagram-v2
  [*] --> queued: Terminal tool_request + thread_id exists
  queued --> running: CAS claim (worker_id, claimed_at)
  running --> completed: Graph resumed & chat_message persisted
  running --> queued: Transient error (retry_count < max_retries, backoff)
  running --> dead_letter: Max retries exceeded OR principal/hash/thread mismatch
  completed --> [*]: Terminal replay returns idempotent no-op
  dead_letter --> [*]: Alert / operator inspection
```

---

## 5. Ordered Work Packages (Smallest Reversible Vertical Slices)

| WP | Scope & Deliverables | Key Files / Interfaces | Acceptance Criteria & Tests | Commit Boundary |
| :--- | :--- | :--- | :--- | :--- |
| **WP1: Dependencies & Additive Schema** | Add 4 npm packages; add 4 Drizzle tables (`deepagent_checkpoints`, `deepagent_checkpoint_writes`, `deepagent_continuations`, `deepagent_offloads`); generate migration; add `DEEPAGENT_CORE_ENABLED=false` to `.env.example`. | `package.json`, `src/db/schema.ts`, `drizzle/*`, `.env.example` | `npm run db:generate`, `npm run db:migrate` on scratch DB, `npm run typecheck`, `env-example.test.mjs` pass. | `chore(cr-5): add deepagent deps and additive libsql schema` |
| **WP2: `LibSQLCheckpointSaver`** | Implement `BaseCheckpointSaver` (`getTuple`, `list`, `put`, `putWrites`, `deleteThread`) with bounded payload checks (max 1 MiB/checkpoint) and transactional writes. | `src/lib/tooling/deepagent/checkpoint-saver.ts` | Unit + crash-recovery tests: round-trip serialization, pending writes, namespace isolation, fresh-process reload. | `feat(cr-5): implement LibSQLCheckpointSaver for LangGraph` |
| **WP3: Context Budget, Offload & `write_todos`** | Implement model-aware token budgeting + deterministic no-key summarization fallback; content-addressed `deepagent_offloads` (SHA-256, 32 KiB threshold, UTF-8/binary safe); graph-local `write_todos` reducer. | `src/lib/tooling/deepagent/context-budget.ts`, `offload.ts`, `todos.ts` | Unit tests: token budget compaction, offload round-trip & size cap, `write_todos` does not touch `tasks` or 17-tool `registry.ts`. | `feat(cr-5): add context budgeting, offload, and graph-local todos` |
| **WP4: Durable Graph & `interrupt()`/Resume** | Build `StateGraph` wrapping tool calls; `interrupt()` on `awaiting_approval`; wire `chat-loop.ts` behind `DEEPAGENT_CORE_ENABLED=false`. | `src/lib/tooling/deepagent/graph.ts`, `src/lib/tooling/chat-loop.ts` | Integration tests: flag-off runs legacy; flag-on pauses at `interrupt()`, persists checkpoint, preserves 17 tools & no-key fallback. | `feat(cr-5): integrate durable DeepAgent graph behind flag` |
| **WP5: Continuation Outbox & Telemetry** | Implement `deepagent_continuations` CAS claim, cross-thread/principal/tool/hash/expiry rejection, `POST /api/deepagent/continue`, `approval-chat-resume.ts` hook, and correlated `ai_calls` telemetry. | `src/lib/tooling/deepagent/continuations.ts`, `src/app/api/deepagent/continue/route.ts`, `approval-chat-resume.ts` | Concurrency, duplicate/stale resume rejection, crash-after-tool-execution recovery, and telemetry redaction tests. | `feat(cr-5): add durable continuation outbox and telemetry` |
| **WP6: Docs & Verification Evidence** | Update `README.md`, `/guide` (`diagrams.ts`), and run full Node 20/22 verification matrix. | `README.md`, `src/components/guide/diagrams.ts` | All CI checks green on Node 20 & 22; evidence pack attached to PR. | `docs(cr-5): document Phase 1A durable chat architecture` |

**Per-package & whole-CR rollback:** Every WP is behind `DEEPAGENT_CORE_ENABLED=false` (default). Reverting the flag immediately restores legacy `chat-loop.ts` behavior without touching the database.

---

## 6. Threat Model & Risk Register

| Threat / Failure Mode | Impact | Control / Mitigation | Detector |
| :--- | :--- | :--- | :--- |
| **Duplicate tool execution on resume** | Mutating tool runs twice. | `approval_requests` CAS + `deepagent_continuations` CAS; resume injects `resultRef` into `Command({ resume })` without re-invoking orchestrator. | `tool_execution_events` count > 1 per `requestId` alert. |
| **Cross-thread / cross-principal resume** | Unauthorized user resumes another user's graph. | `deepagent_continuations` stores `thread_id`, `principal_id`, `tool_name`, `argument_hash`; verified against session & `tool_requests` before `Command({ resume })`. | Audit log `continuation_rejected` event. |
| **Checkpoint / offload unbounded growth** | DB bloat / OOM. | Enforce `MAX_CHECKPOINT_BYTES` (1 MiB) and `MAX_OFFLOAD_BYTES` (2 MiB); 30-day retention sweep on `deepagent_offloads`. | `ai_calls` / DB size metrics; explicit size-limit error. |
| **Secret leakage in checkpoints or telemetry** | Credentials persisted in libSQL. | Reuse existing redaction before `put()` and `ai_calls` insert; never store raw approval tokens or env secrets in graph state. | Diff/secret scan + redaction unit tests. |
| **Retry storm on provider failure** | Exhausted rate limits / costs. | Bounded `max_retries = 3` with exponential backoff -> `dead_letter`. | `deepagent_continuations` `dead_letter` count. |

---

## 7. Verification Matrix

| Check | Requirement |
| :--- | :--- |
| **Runtimes** | Node 20 and Node 22 (`ci.yml` matrix). |
| **Standard Gate** | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `GET /api/health` (`{"ok":true}`). |
| **Migrations** | `npm run db:migrate` on scratch `DATABASE_URL=file:/tmp/cr-5.db`; forward/backward compatibility with `DEEPAGENT_CORE_ENABLED=false`. |
| **Crash & Restart Recovery** | Kill process after `awaiting_approval` and after tool execution before continuation; restart and verify `deepagent_continuations` completes resume. |
| **Concurrency & Idempotency** | Concurrent `POST /api/deepagent/continue` calls for same `requestId`: exactly one claims CAS; duplicate returns idempotent no-op. |
| **Rejection Matrix** | Explicit tests rejecting: wrong `thread_id`, wrong `principal_id`, wrong `tool_name`, wrong `argument_hash`, expired approval, already-consumed continuation. |
| **Invariants** | Frozen **17-tool** manifest unchanged; `write_todos` never mutates `tasks`/`project_sprints`; deterministic no-key fallback passes offline. |

---

## 8. Rollout, Canary, Monitoring, Rollback & Evidence-Pack Procedures

1. **Pre-enablement:** Merge with `DEEPAGENT_CORE_ENABLED=false`. Verify `main` CI green on Node 20 & 22.
2. **Human-Controlled Canary:** Release operator sets `DEEPAGENT_CORE_ENABLED=true` in staging/canary only.
3. **Monitoring (1 business day):** Watch `/api/health`, `/audit`, `/ai-calls` error categories, `deepagent_continuations` (`queued`/`dead_letter` counts), and approval-to-resume latency.
4. **Rollback Triggers:** Any `/api/health` failure, duplicate tool execution, `dead_letter` spike, or unauthorized resume rejection spike -> **Release operator** sets `DEEPAGENT_CORE_ENABLED=false` and restarts.
5. **Evidence Pack:** Paste clean-checkout Node 20/22 test outputs, scratch migration log, and canary health/audit screenshots into CR Issue #5.

---

## 9. Deferred Items & Follow-Up CRs

- **Phase 1B — Minimal Python Sidecar Foundation** (separate CR).
- **Approval argument `edit`** (separate follow-up CR).
- **Phase 2:** `CompositeBackend`, virtual file tools, `AGENTS.md`, `SKILL.md`, coding/verification sandboxes.
- **Phase 3:** `SubAgent`/`AsyncSubAgent` fan-out/fan-in, SDLC gates, financial token-cost budgets.
- **Separately owned critical npm audit item** (retains its existing ownership).

---

## 10. Decisions Requiring Human Approval

1. **Approve `LibSQLCheckpointSaver` + `deepagent_continuations` outbox architecture** (Option A) over `better-sqlite3`. *(Recommended default: Option A)*
2. **Approve adding 4 npm dependencies** (`deepagents@1.17.1`, `@langchain/langgraph@1.7.6`, `@langchain/langgraph-checkpoint@1.2.3`, `@langchain/core@1.5.1`) and **4 additive Drizzle tables**. *(Recommended default: Approve)*
3. **Approve literal feature flag `DEEPAGENT_CORE_ENABLED=false`** and **offload threshold `DEEPAGENT_OFFLOAD_THRESHOLD_BYTES=32768`**. *(Recommended default: Approve)*
4. **Confirm mandatory human security review** assignment for Stage 3/5 per `docs/agentic-change-request-workflow.md` §5.
