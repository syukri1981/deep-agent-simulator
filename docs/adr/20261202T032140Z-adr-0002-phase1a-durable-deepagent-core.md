# ADR-0002: Phase 1A — Durable DeepAgent Core (LibSQL Checkpoint, Durable Outbox & Context Budgeting)

```text
Version:    20261202T032140Z
Status:     draft — awaiting human approval
Supersedes: none
CR Issue:   https://github.com/syukri1981/deep-agent-simulator/issues/5
Baseline:   syukri1981/deep-agent-simulator @ 75992e7e3c2bcffb03e2beff81ef43bb56728ce1 (origin/main)
Plan Doc:   docs/change-requests/20261202T032140Z-cr-phase1a-durable-deepagent-core-plan.md
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md
```

---

## 1. Context

RATIH's current chat/tool execution runtime (`src/lib/tooling/chat-loop.ts`, `src/lib/tooling/approval-chat-resume.ts`) is stateless across process boundaries:
1. `runChatToolLoop` runs an in-memory `for` loop (`MAX_PROVIDER_ROUNDS = 10`) and terminates immediately when a write-class tool enters `awaiting_approval`.
2. `approval-chat-resume.ts` stores pending chat pointers in an ephemeral `globalThis.__radofPendingApprovalChats` `Map`, which is lost on container restart, and on approval only appends a static `source: "local"` summary string to `chat_messages` without waking the agent to continue its plan.
3. Context management (`src/lib/ai.ts`, `src/lib/chat-context.ts`) relies on hard character slicing (`6,000` chars / `125` chars per turn up to `1,200` chars), losing architectural, code, and test details on long-horizon SDLC tasks.

Per V2 (`docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md`), Next.js/TypeScript remains the control plane and sole owner of primary chat/approval checkpoints, while Phase 1B (Python sidecar) is a separate CR.

## 2. Decision

Adopt an **incrementally integrated JS LangGraph/DeepAgents core in the Next.js/TypeScript control plane** with:

1. **Custom `LibSQLCheckpointSaver` (`BaseCheckpointSaver` over `@libsql/client` + Drizzle):**
   - Official `@langchain/langgraph-checkpoint-sqlite@1.1.1` depends on `better-sqlite3@^12.10.0` (native C++ addon, synchronous, local-file-only) and is incompatible with RATIH's `@libsql/client@^0.18.0` and remote Turso deployments.
   - Therefore, RATIH will implement `LibSQLCheckpointSaver` in `src/lib/tooling/deepagent/checkpoint-saver.ts` backed by additive Drizzle tables (`deepagent_checkpoints`, `deepagent_checkpoint_writes`).
2. **Explicit Durable Continuation Outbox (`deepagent_continuations`):**
   - Approval routes (`POST /api/tool-approvals/[requestId]`) remain fast, synchronous CAS + single-execution handlers.
   - Upon terminal tool completion (`succeeded`, `failed`, `rejected`, `expired`), the handler atomically enqueues a `deepagent_continuations` row keyed by `(thread_id, run_id, tool_request_id)` with `argument_hash` and `principal_id`.
   - An explicit, bounded continuation worker/route (`POST /api/deepagent/continue` or bounded in-process trigger) claims continuations via CAS (`queued -> running -> completed|dead_letter`), verifies thread/principal/tool/argument-hash/expiry, and resumes the LangGraph thread via `Command({ resume })` without ever re-executing the tool.
3. **Bounded Graph-Local Working Todos (`write_todos`):**
   - `write_todos` is a **graph-local state reducer** stored inside the LangGraph checkpoint, **not** an external callable tool in `src/lib/tooling/registry.ts` (preserving the frozen **17-tool** external manifest) and **not** mutating official `tasks` or `project_sprints`.
4. **Model-Aware Context Budgeting & Content-Addressed Offload:**
   - Raw `chat_messages` remain authoritative. A bounded summarization layer compacts aged turns when approaching model token budgets, with deterministic fallback if summarization fails or no API key is configured.
   - Large tool outputs exceeding a configurable byte threshold (`DEEPAGENT_OFFLOAD_THRESHOLD_BYTES`, default 32 KiB) are stored in a content-addressed `deepagent_offloads` table (SHA-256 keyed, principal/session-scoped, bounded retention) and replaced in graph state with an opaque reference.
5. **Default-Off Literal Feature Flag:**
   - Controlled by `DEEPAGENT_CORE_ENABLED` (default `"false"`). When `"false"`, `chat-loop.ts` and `approval-chat-resume.ts` execute the existing legacy path unchanged.

## 3. Package & API Validation (Primary Sources, Retrieved 2026-12-02 UTC)

| Package | Candidate Version | Node Engines | Key Compatibility Findings | Source / Registry |
| :--- | :--- | :--- | :--- | :--- |
| `deepagents` | `1.17.1` | — | Peer deps: `@langchain/langgraph@^1.6.1`, `@langchain/langgraph-checkpoint@^1.2.0`, `@langchain/core@^1.3.7`, `zod@^4.3.6` (compatible with RATIH `zod@^4.6.7`). | `https://registry.npmjs.org/deepagents/1.17.1` · `langchain-ai/deepagentsjs@9bd1bc4e66069af7fce4e7ca69074e44c2ae79e0` |
| `@langchain/langgraph` | `1.7.6` | `>=18` | Provides `StateGraph`, `interrupt()`, `Command({ resume })`, `Annotation`. | `https://registry.npmjs.org/@langchain/langgraph/1.7.6` · `langchain-ai/langgraphjs@62544f504d936e096f435bb261265704de632a72` |
| `@langchain/langgraph-checkpoint` | `1.2.3` | `>=18` | Provides `BaseCheckpointSaver`, `Checkpoint`, `CheckpointMetadata`, `CheckpointTuple`, `SerializerProtocol`. | `https://registry.npmjs.org/@langchain/langgraph-checkpoint/1.2.3` · `langchain-ai/langgraphjs@62544f504d936e096f435bb261265704de632a72` |
| `@langchain/core` | `1.5.1` | `>=20` | Matches RATIH `engines.node >= 20.18.1` and Node 20/22 CI. | `https://registry.npmjs.org/@langchain/core/1.5.1` |
| `@langchain/langgraph-checkpoint-sqlite` | `1.1.1` | `>=18` | **Rejected:** depends on `better-sqlite3@^12.10.0` (native C++ addon, incompatible with `@libsql/client` / Turso). | `https://registry.npmjs.org/@langchain/langgraph-checkpoint-sqlite/1.1.1` |

## 4. Consequences

### Positive
- Survives process restarts, deployments, and multi-hour human approval delays without losing graph state.
- Preserves all Phase 0 security invariants: 17-tool frozen registry, double authorization, CAS/token/hash/TTL/CSRF, exactly-once tool execution, append-only audit trails, and deterministic no-key fallback.
- Cleanly separates runtime checkpoint/outbox/offload state from append-only governance evidence.

### Negative / Trade-offs
- Requires maintaining a custom `LibSQLCheckpointSaver` (~250–350 LOC) and proving its serialization/concurrency/pending-writes contract with dedicated unit and crash-recovery tests.
- Adds 4 additive Drizzle tables (`deepagent_checkpoints`, `deepagent_checkpoint_writes`, `deepagent_continuations`, `deepagent_offloads`) and 4 new npm dependencies.
- Requires mandatory human security review per `docs/agentic-change-request-workflow.md` §5.

### Reversibility
- **Immediate:** Set `DEEPAGENT_CORE_ENABLED=false` (default) to revert to the legacy `chat-loop.ts` path.
- **Schema:** Additive tables only; no existing tables or columns are modified or dropped.
