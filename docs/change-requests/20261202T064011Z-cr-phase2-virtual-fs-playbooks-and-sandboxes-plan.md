# Stage 2 Execution Plan: Phase 2 — Virtual FS, Playbooks & Sandboxes

```text
Version:    20261202T064011Z
Status:     draft — awaiting human approval
Supersedes: none
CR Issue:   none yet — file before Stage 3 (§12.9); Phase 1A used #5, Phase 1B uses #7
ADR:        docs/adr/20261202T064011Z-adr-0004-phase2-virtual-fs-playbooks-and-sandboxes.md
Baseline:   syukri1981/deep-agent-simulator @ 8fb9bc0f3b07f9a5d4bb5242239074889453db1f (main)
Branch:     arena/647a5fa9-deep-agent-simulator
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md
```

> **Planning-only artifact.** This document defines the Stage 2 execution plan for Phase 2. No application code, schema, migration, dependency, environment file, CI workflow, Dockerfile, compose service, feature flag, skill bundle, worker service, or production setting is created or changed by this plan. Implementation awaits explicit human plan approval, mandatory human security review, and — because Phase 2 is explicitly *not* one change — a separate plan approval for each sub-CR in §8.

---

## 1. Problem Statement, Baseline Evidence, Bounded Contexts, Classification & Non-Goals

### 1.1 Problem Statement

V2 §3, §5, §7 and §8 assign Phase 2 four deliverables: (1) a `CompositeBackend`-style virtual filesystem that mounts trust zones by path prefix over RATIH's existing storage tiers; (2) bounded file tools (`files.grep`, `files.glob`, `files.read_range`, `files.edit`) so multi-step drafting is practical; (3) progressive-disclosure `SKILL.md` playbooks replacing 160–600-character skill snippets; and (4) isolated container sandboxes for coding/verification workers.

Each deliverable touches a different control: the virtual FS creates a **new internal capability surface that must not become an accidental 18th governed tool**; the file tools are an **explicit registry change** to a frozen 17-tool manifest; playbooks change **prompt composition and add a rank-sensitive disclosure path**; sandboxes introduce a **new network-reachable service and a container runtime boundary**. V2's Phase 2 row requires separate CRs for schema, registry, sandbox and worker deployment, states that no tool is added by implication, and keeps toolspace confinement and guarded HTTP as invariants.

Inspection of the current tree shows that three of the four deliverables **cannot be implemented exactly as V2 words them** (no live durable graph for `StateBackend`; `StoreBackend` requires a LangGraph `BaseStore`, not a Drizzle table; no container provisioner exists and the app must not hold a Docker socket). §2 lists every conflict. This plan resolves each one with an implementable option and a named decision, rather than assuming the V2 wording is executable.

### 1.2 Baseline Evidence (inspected 2026-12-02 UTC)

**Repository state**

- `git rev-parse HEAD` = `8fb9bc0f3b07f9a5d4bb5242239074889453db1f` ("Merge pull request #8"); `git status --porcelain` empty; `git rev-list --count HEAD` = **1** (shallow clone — history before the merge commit is not inspectable in this session).
- Current branch `arena/647a5fa9-deep-agent-simulator`; no branch created, renamed or switched.
- GitHub: PR #8 (Phase 1B) and PR #6 (Phase 1A) merged; issue #5 (Phase 1A) **closed**; issue #7 (Phase 1B) **open**; **no Phase 2 issue exists**.
- `package.json`: `engines.node >= 20.18.1`, `next@^16.4.6`, `deepagents@^1.17.1`, `@langchain/langgraph@^1.7.6`, `@langchain/core@^1.5.1`, `@langchain/langgraph-checkpoint@^1.2.3`, `@libsql/client@^0.18.0`, `drizzle-orm@^1.0.0-rc.5`, `zod@^4.6.7`, `undici@7.30.2`. Lockfile resolves `deepagents 1.17.1`, `langchain 1.6.9` (peer), `@langchain/langgraph-sdk 1.17.0`, `langsmith 0.14.2`; optional peers `@langchain/anthropic` and `@langchain/openai` are **absent**.
- **Authoring sandbox:** Node `v22.22.3`, npm `10.9.8`, Python `3.11.2` (the sidecar requires 3.12), **no `docker` CLI and no Compose**, **no `node_modules`**. No test, build, migration, Docker or sandbox command was executed while writing this plan. Every verification row in §9 is normative for Stage 3/4 and is **not** claimed as evidence here.

**Tool harness (Phase 0 baseline — invariant, not to be re-done)**

- `src/lib/tooling/registry.ts` (23 lines) freezes `TOOLS = Object.freeze([...FILE_TOOLS, ...DATABASE_TOOLS, cliRunTool, ...HTTP_TOOLS, ...MEDIA_TOOLS])`. The exact 17 names are asserted in `tests/tooling-loader.test.mjs` (`EXPECTED_TOOLS`, plus `new Set(name@version).size === 17`, `Object.isFrozen`) and `tests/deepagent-core.test.mjs` (`tools.length === 17`, no `write_todos`).
- `src/lib/tooling/adapters/files.ts` (634 lines): six tools — `files.list`, `files.read`, `files.create`, `files.update`, `files.move`, `files.archive`. `FILE_BYTES_MAX = FILE_RESULT_MAX_BYTES = 50_000`, `FILE_PATH_MAX = 255`. `parsePath` rejects absolute paths, backslashes, control characters, empty/`.`/`..` segments, reserved Windows names and `.git` / `.trash` / `.tooling-*`; `inspectPath` rejects symlinks and special files; writes use `withPathLocks` + `atomicCreate` / `atomicReplace`; `files.update` takes an **optional** `expectedHash`; `files.archive` never deletes. `ensureToolspace` requires `TOOL_FILES_ENABLED === "1"` and `context.toolRoot === TOOLSPACE_ROOT`.
- `src/lib/tooling/policy.ts`: `TOOL_HARNESS_ENABLED === "1"` denies everything; capability flags are exact `"1"`; `risk: "read"` needs no approval; every `write`/`destructive` tool requires approval **unless** `principal.trustTier === "operator_direct"`.
- `src/lib/tooling/orchestrator.ts`: tool names must match `^[a-z]+(?:\.[a-z_]+){1,2}$` and be 3–40 characters; `DENIED_DATABASE_RESOURCES` blocks auth/approval/audit/tool tables; approval is CAS with a single executor.
- `src/lib/tooling/ai-adapters.ts`: `TOOL_NAME_PATTERN` (same regex), `MAX_TOOL_NAME_LENGTH = 40`, `MAX_TOOL_DESCRIPTION_LENGTH = 200` (descriptions are truncated, names are validated).
- `src/lib/tooling/approval-preview.ts` renders bounded previews for `files.create`, `files.update` (with a current-vs-proposed diff), `db.tasks.*`, `db.phases.update`; every other tool returns *"Preview unavailable for this tool."*
- `src/lib/tooling/chat-tool-gates.ts` derives `KNOWN_TOOL_NAMES` from `TOOLS`; grants are per rank and default-deny. `src/lib/tooling/mcp-server.ts` filters by `allowedToolNames` ("external transports always pass a set"), `decide()` and `authorize()`.
- `src/lib/tooling/adapters/cli.ts`: `TOOL_CLI_ALLOWLIST` (empty denies all), realpath-confined cwd under `TOOLSPACE_ROOT`, `shell: false`, child env = `HOME` + `PATH`/`LANG`/`TZ`, 16 KiB per stream, 30 s cap.

**Phase 1A — merged, but dormant in the chat path**

- `src/lib/tooling/deepagent/` contains `checkpoint-saver.ts` (`MAX_CHECKPOINT_BYTES = 1 MiB`), `graph.ts`, `continuations.ts`, `context-budget.ts`, `offload.ts` (32 KiB threshold, 2 MiB cap), `todos.ts` (`MAX_WORKING_TODOS = 25`).
- `graph.ts` is a **single-node stub** (`agent_turn` either `interrupt()`s on a pending approval or echoes `state.assistantReply`); its state has **no `files` channel**.
- `enqueueContinuation()` has **no caller anywhere in `src/`**. `isDeepAgentCoreEnabled()` is referenced only by `src/app/api/deepagent/continue/route.ts` (staff-session gated). `src/lib/tooling/chat-loop.ts` contains **no** `deepagent` reference. The durable resume path therefore cannot currently be reached from chat.
- `deepagents` is declared and locked but **imported by no file** under `src/`, `scripts/` or `tests/`.

**Phase 1B — merged, default-off**

- `sidecar/` (FastAPI, CPython `>=3.12,<3.13`, contract `sidecar.v1`, `noop` only), `src/lib/tooling/sidecar/{flags,contracts,client,telemetry}.ts`, `compose.yaml` profile `sidecar` on an `internal: true` network with no published port, no volumes, `read_only`, `cap_drop: ALL`, `pids_limit: 64`, `mem_limit: 256m`, `cpus: 0.50`; CI jobs `sidecar-verify` and `sidecar-topology`; `tests/tooling-sidecar.test.mjs` (419 lines).
- `sidecar-verify` greps `sidecar/app` for `process.env`, `subprocess`, `child_process`, `exec(`, `eval(` and every DB/secret name — a new execution service must **not** live under `sidecar/`.

**Data model and prompts**

- `src/db/schema.ts` (1,258 lines): `skills(id, name unique, category, definition)`; `agent_skills(agentId, skillId)` PK; `context_documents(id, title, body, audience, authorId, authorName, createdAt, updatedAt)` indexed on `audience`; `project_reports(id, projectId, phase, kind, summary, body, source, sourceLabel, authorId, createdAt)` indexed on `(projectId, phase)`; `chat_memories(sessionId, agentId, content, updatedAt)` PK `(sessionId, agentId)`; `agents.rank` (10 values) / `agents.tier` (5 values) / `agents.department` (free text); four `deepagent_*` tables.
- `drizzle/` holds 34 per-folder migrations (`migration.sql` + `snapshot.json`, no `meta/_journal.json`); newest is `20261202032509_material_shen` (Phase 1A). `docs/agentic-change-request-workflow.md` §Stage 3 forbids hand-written migration SQL.
- `src/lib/skills.ts` (client-imported by `src/components/skills/SkillsConsole.tsx`): `MAX_SKILL_NAME = 40`, `MAX_SKILL_CATEGORY = 40`, `MAX_SKILL_DEFINITION = 600`, `skillBrief(..., 160)`. `skillPromptLine` is used by `src/lib/assistant.ts:159` (160) and `src/app/api/scrum/route.ts` (120); `skillBrief` is used by `src/lib/meetings.ts` (100).
- `src/lib/contexts.ts` (client-imported): `visibleContexts(documents, rank)` keeps rows where `RANK_META[document.audience].level >= RANK_META[rank].level`; `CONTEXT_BODY_MAX = 20_000`. `src/lib/hierarchy.ts` levels: `ceo 1`, `cfo/cto/coo 2`, `director 3`, `vp 4`, `gm 5`, `manager 6`, `officer 7`, `staff 8`.
- `src/lib/project-phase-service.ts` (`writeProjectPhaseStatus`) starts the next phase on `completed` with no rubric or verdict check — that is Phase 3 scope.
- `generateProjectPhaseReports(projectId, phase)` in `src/app/actions.ts` is the existing staff-only (`requireStaffAccess()`) writer of `project_reports`.

**Packaging and topology**

- `Dockerfile`: three-stage `node:20-alpine`, non-root `radof`, read-only root; the runner copies `.next`, `public`, `drizzle`, `src`, `next.config.ts`, `package.json` and four scripts — **not** `.agents/`.
- `.dockerignore` excludes `docs`, `tests` and `*.md` (only `!README.md` is re-included), so **any `SKILL.md` bundle is excluded from the image build context**.
- `next.config.ts` traces only `./drizzle/**/*`. `compose.yaml` `app` has no Docker socket, `cap_drop: ALL`, `no-new-privileges`, `read_only`, tmpfs `/tmp` 64 m, and one bind mount at `/toolspace`.
- `tests/env-example.test.mjs` fails if any literal `process.env.NAME` read under `src/` or `scripts/` is undocumented in `.env.example`.
- `src/lib/agent-swarm.ts` is a 3-second fire-and-forget client to an external container API using one shared `AGENT_SWARM_API_KEY` — it is not a governed sandbox.

### 1.3 Bounded Contexts Touched (planned)

Per `docs/agentic-change-request-workflow.md` §1 (P6):

- **Primary:** `tool-harness` — `src/lib/tooling/adapters/files.ts`, `src/lib/tooling/registry.ts` (CR-2A only), `src/lib/tooling/approval-preview.ts`, `src/lib/tooling/chat-tool-suggestions.ts`.
- **Primary:** `chat/knowledge` — new `src/lib/sdlc-harness/**`, `src/lib/skills.ts` (pure helpers only), `src/lib/assistant.ts` prompt line.
- **Primary:** `delivery/SDLC` — artifact drafts and the staff publish action; **no** change to `project-phase-service.ts` gate semantics.
- **Secondary:** `audit` — bounded structured virtual-FS and sandbox events; no governance-ledger or `ai_calls` semantic change.
- **Secondary:** `infra` — `src/db/schema.ts`, `drizzle/`, `.env.example`, `compose.yaml`, `Dockerfile` (worker only), `.github/workflows/ci.yml`, `.agents/skills/**`, new `sandbox-worker/`.
- **Not touched:** `identity` (sessions, `src/proxy.ts`, CSRF), `finance`, `notifications` runtime behaviour, `verification` (RASQ), approval crypto (`token.ts`, `approvals.ts` CAS/TTL), MCP token format.

### 1.4 CR Classification

| Sub-CR | Size | Risk | Mandatory gates |
| :--- | :--- | :--- | :--- |
| **2A** Governed file tools (registry) | L | High | Full plan + explicit human approval; **mandatory human security review** (`src/lib/tooling/**`); versioned 17→21 inventory. |
| **2B** Virtual-FS core + `/scratch`, `/contexts`, `/toolspace` read | XL | High | Written ADR + **two human approvals** + security review (new internal capability surface, new tables, `.env.example`). |
| **2C** `/memories` + `/artifacts` | L | High | Full plan + human approval + security review (`src/db/schema.ts`, staff server action). |
| **2D** Skills / `SKILL.md` | L | Medium-High | Full plan + human approval + security review (schema, prompt composition, new `.agents/` tree). |
| **2E** Sandbox worker | XL | High | Written ADR + **two human approvals** + security review (`Dockerfile`, `compose.yaml`, `.env.example`, new service, network policy). |
| **2F** CI, docs, evidence | M | Low | Plan note; must not weaken any existing check. |
| **2G** Model binding of the virtual FS *(deferred)* | XL | High | Its own CR/ADR after §12.4 is decided. |

### 1.5 Explicit Non-Goals

- No `createDeepAgent` adoption, no DeepAgents middleware in the request path, no `SubAgent` / `AsyncSubAgent` / `task` tool, no `RubricMiddleware`, no rubric or RASQ gate enforcement (Phase 3).
- No change to approval token, hash, TTL, CAS, CSRF, session, cookie, principal or MCP-token semantics; no approval argument `edit`.
- No change to `TOOL_*`, `DEEPAGENT_CORE_ENABLED`, `DEEPAGENT_SIDECAR_*` or `SIDECAR_*` names or literal semantics; no new capability flag that defaults on.
- No change to `src/lib/project-phase-service.ts` gate logic, `src/proxy.ts`, the database deny-list, or `cli.run` / `http.*` adapters.
- No writes to `tasks`, `project_sprints`, `project_phases`, `chat_messages`, `chat_memories`, `audit_*`, `finance_*` or `ai_calls` from any Phase 2 subsystem; no `deepagent_offloads` reuse for `/scratch`.
- No `skills.read_playbook`, `vfs.*` or sandbox `execute` entry in the external registry; no `db.artifacts.*` tool.
- No host filesystem access outside `TOOLSPACE_ROOT`; no `FilesystemBackend`, `LocalShellBackend`, `LangSmithSandbox` or `ContextHubBackend` in the control plane; no ripgrep or other child process spawned by the virtual FS.
- No Docker socket, no privileged container, no host mount and no outbound network for the sandbox worker; no container creation by the control plane.
- No production enablement, unattended execution, release, auto-merge, production data migration or backfill of existing rows beyond the deterministic `skills.slug` assignment in CR-2D.
- No new npm dependency (type-only use of `deepagents` is permitted; see §3.1) and no Python dependency added to `sidecar/`.

---

## 2. V2 Claims That Conflict With the Current Tree (flagged for inspection, not assumed)

Each row must be resolved by a human decision (§12) before the affected sub-CR starts. "Proposed resolution" is this plan's recommendation, not an assumption.

| # | V2 / task wording | Tree evidence | Impact | Proposed resolution |
| :--- | :--- | :--- | :--- | :--- |
| **F-1** | "`/scratch/` → `StateBackend` (ephemeral per-thread)". | `StateBackend` requires a LangGraph execution context (zero-arg mode reads via `PREGEL_READ_KEY`, writes via `__pregel_send`; the runtime constructor is `@deprecated`). Its own doc says files are *"automatically checkpointed after each agent step"*. The merged graph is a dormant single-node stub with **no `files` channel** and no caller. | Literal `StateBackend` is not implementable today, and "ephemeral" is false in either reading (state is checkpointed to libSQL). | **D4:** back `/scratch/` with a new per-thread table (`agent_scratch_files`) with byte caps and TTL; keep a `BackendProtocolV2`-shaped interface so a later `StateBackend` swap is possible. |
| **F-2** | "`/memories/` → `StoreBackend` backed by a new `agent_long_term_memories` SQLite table". | `StoreBackend` requires a LangGraph `BaseStore` (`store` option or `getLangGraphStore()`). A Drizzle table is not a `BaseStore`. Namespace resolution falls back to `["filesystem"]` when nothing is supplied. | "StoreBackend over a table" conflates two things; the fallback namespace is fail-open. | **D5:** implement a RATIH backend over the table; never use `StoreBackend`; require an explicit, server-resolved scope key and fail closed when absent. |
| **F-3** | "`/toolspace/` routed through `files.ts` with `FilesystemPermission` policies". | `FilesystemPermission` is **permissive by default** (*"If no rule matches, access is allowed"*), is **not enforced on `execute`**, and `CompositeBackend.execute()` always goes to the default backend. `files.ts` tools are orchestrator-governed; calling `execute()` directly would bypass approval. | Adopting the library's permission model as the boundary would be fail-open; calling adapters directly would bypass CAS approval. | **D3:** authorization is RATIH's deny-by-default router plus per-mount predicates; `FilesystemPermission` is not the boundary. `/toolspace/` exposes **read-class only** inline; mutations are refused and must go through the governed `files.*` tools. `execute` and `delete` are never exposed. |
| **F-4** | "Add `files.grep`, `files.glob`, `files.read_range`, `files.edit` … to `files.ts` **and `registry.ts`**". | The frozen 17-tool invariant is asserted in two test files, `README.md:247` and `docs/AI_CONTEXT.md` §3.4. `mcp-server.ts` exposes `listTools()` to external transports only through an explicit `allowedToolNames` set; in-process chat advertises every policy-allowed tool. | Adding four tools changes the manifest to 21 and widens the in-process chat surface immediately. | **D2 / CR-2A:** a dedicated registry CR with a versioned 17→21 inventory, updated invariants, an `files.edit` approval preview, and an explicit statement of MCP/chat exposure. No other Phase 2 surface enters the registry. |
| **F-5** | "`files.ts` only supports whole-file `files.read` / `files.create` / `files.update` … and **every file write blocks on human approval**". | There are **six** file tools (`list`, `read`, `create`, `update`, `move`, `archive`). `policy.decide()` returns `requiresApproval: false` for `trustTier === "operator_direct"`. `files.update`'s `expectedHash` is optional. | The inventory and the approval claim are both imprecise; the registry CR must not inherit them. | Restate in CR-2A: six existing tools; approval is required for every write/destructive file tool **except** the operator-direct path; `files.edit` makes `expectedHash` **mandatory**. |
| **F-6** | "Full playbook loaded on demand via read-only `skills.read_playbook` (**or** virtual path)". | No live agent loop can call an internal virtual path today (F-1). `skills.read_playbook` would be a 22nd external tool. | Two mutually exclusive delivery mechanisms with different governance. | **D8:** ship the `/skills/` read-only mount plus compact prompt frontmatter now; **no** `skills.read_playbook` tool; model-facing playbook loading waits for CR-2G. |
| **F-7** | "`.agents/skills/<slug>/SKILL.md` … matching DeepAgents' `.agents/skills` convention". | `deepagents@1.17.1` contains **no** `.agents/skills` default; `listSkills({ userSkillsDir, projectSkillsDir })` and `parseSkillMetadata()` read the **host** filesystem directly, and project skills silently override user skills. `.dockerignore` excludes `*.md`; the runner stage does not copy `.agents/`. | The convention is a caller choice, not a library guarantee; repo bundles would not exist in the production image; host-FS loaders are unusable in a read-only control plane. | **D8:** `.agents/skills/<slug>/SKILL.md` is an **authoring** convention validated by `npm run skills:sync`; the DB is the runtime source of truth; no `.dockerignore` / `Dockerfile` change; never call `listSkills` / `parseSkillMetadata` on host paths at request time. |
| **F-8** | "Ephemeral per-project workers" / "isolated container sandboxes". | The app container has no Docker socket and must not get one; nothing in the tree can create containers. `sidecar/` is `noop`-only and CI-greps it against process spawning. `agent-swarm.ts` is an ungoverned 3 s proxy. `LangSmithSandbox` is a hosted service needing new egress and credentials; `LocalShellBackend` runs on the host. | "Ephemeral per-project worker" needs a provisioner that does not exist. | **D9:** new `sandbox-worker/` service plus a control-plane client that dispatches to an **operator-provisioned per-project worker** with an ephemeral per-job workspace; on-demand container creation is deferred to an infra CR that defines a provisioner trust boundary. |
| **F-9** | "CompositeBackend mounts … `/artifacts/<project_code>/<phase>/` (versioned SDLC deliverables: `project_reports`, ADRs, test matrices)". | `project_reports` has no version, status or path column and is written only by the staff action `generateProjectPhaseReports` and by seed. ADRs live in `docs/adr/`, not in the DB. | Versioned drafts cannot be stored in `project_reports` without changing an existing table's meaning. | **D7:** new `sdlc_artifacts` table for versioned drafts; publish is a new **staff server action** that appends to `project_reports`; `project-phase-service.ts` is untouched. |
| **F-10** | "Rank-scoped information barriers (`c_level` / `manager` / `staff`)". | The tree's ladder is `agents.rank` with **ten** values plus `agents.tier` with five; `visibleContexts()` is the existing predicate. Its inline comment ("its own rung and every rung above it") contradicts the implemented filter and the module header. | A three-level model would be a new, inconsistent authorization vocabulary. | **D6:** reuse `RANK_META` and `visibleContexts()` verbatim for every mount; `c_level` / `manager` / `staff` are test fixtures, not a model. Do not "fix" the comment in Phase 2. |
| **F-11** | "Phase 1A (durable chat core) … complete and merged". | Merged, but `enqueueContinuation()` has no caller, `chat-loop.ts` is unwired, and the graph is a stub. | Any Phase 2 design that assumes a live in-process agent graph has no host. | **D2:** Phase 2 ships the virtual FS as a server-only library with an operator harness; model binding is CR-2G and requires either a Phase 1A completion CR or a registry/policy CR. |
| **F-12** | "`deepagents` … `CompositeBackend`, `SkillsMiddleware`, `FilesystemPermission`" used as if available. | The package is installed but **never imported**; optional peers are absent; `createDeepAgent` cannot exclude `FilesystemMiddleware` or `SubAgentMiddleware`, defaults a model, and adds `task` plus eight filesystem tools including `execute` and `delete`. | First runtime import is unvalidated; adopting `createDeepAgent` would pull Phase 3 delegation and an execution surface in by implication. | **D1:** type-only import of `deepagents` types (or a local structural mirror) and a RATIH-local router; no runtime import, no middleware, no `createDeepAgent`. |

---

## 3. Options Considered, Recommendation, Trade-offs & Reversibility

### 3.1 D1 — Where the virtual FS lives

| Dimension | **A — RATIH-local router with a `BackendProtocolV2`-shaped interface (Recommended)** | B — Adopt `createDeepAgent` + `createFilesystemMiddleware` | C — Adopt `createFilesystemMiddleware` inside the existing `StateGraph` |
| :--- | :--- | :--- | :--- |
| Evidence | `deepagents@1.17.1` exports `CompositeBackend`, `StateBackend`, `StoreBackend`, `FilesystemBackend`, `createFilesystemMiddleware`, `createSkillsMiddleware` (Appendix A). | `REQUIRED_MIDDLEWARE_NAMES` includes `FilesystemMiddleware` and `SubAgentMiddleware`; `createDeepAgent` defaults a model and registers `ls`, `read_file`, `write_file`, `edit_file`, `delete`, `glob`, `grep`, `execute`. | Middleware is typed as `AgentMiddleware` for `createAgent`-style agents; the merged graph is a raw `StateGraph` with `Annotation.Root`. |
| Phase boundary | Stays inside Phase 2; nothing from Phase 3 arrives. | Adds `task` (Phase 3) and `execute` by implication; replaces the Phase 1A graph. | Unvalidated; would require migrating the Phase 1A graph to `createAgent`. |
| Authorization | RATIH predicates, deny-by-default, no `execute`, no cross-mount `delete`. | Library permissions are permissive by default and not enforced on `execute`. | Same library-permission problem. |
| Dependency risk | Type-only import; zero runtime dependency on an unimported package. | First runtime import of `deepagents` + peers in the request path. | Same as B. |
| Reversibility | Delete `src/lib/sdlc-harness/**`; no other module changes. | Would touch the chat path. | Would touch the chat path. |

**Recommendation: A.** Use `import type { BackendProtocolV2, LsResult, ReadResult, … } from "deepagents"` if the app loader and `tsconfig` accept a type-only import (WP-2B.0 proves it); otherwise mirror the result types in `src/lib/sdlc-harness/backend-protocol.ts`. Either way add a structural conformance test. No runtime import of `deepagents` in Phase 2.

### 3.2 D2 — Model-facing surface: internal capability vs external registry tools

| Dimension | **A — Internal server-only API + operator harness; model binding deferred (Recommended)** | B — Add `vfs.*` tools to the external registry | C — Bind to the dormant durable graph now |
| :--- | :--- | :--- | :--- |
| Registry impact | None; `listTools()` stays 17 until CR-2A. | 17 → 23 and a policy change, because `/scratch` writes must be auto-allowed while `policy.decide()` requires approval for every write. | None. |
| Precedent | Matches Phase 1A's `write_todos` classification (internal, tested absent from the registry). | Conflicts with "no tool added by implication" and with the approval table. | Requires completing Phase 1A wiring (out of scope). |
| Verifiability | Fully testable through `npm run qa:vfs` under a server-resolved principal. | Testable, but the approval-bypass question must be settled first. | Not reachable from chat today. |
| What it gives up | No model can use the virtual FS until CR-2G. | Immediate model access. | Immediate model access if the wiring lands. |

**Recommendation: A.** Phase 2 delivers the mounts, authorization, caps and evidence; the model-facing binding is CR-2G and must choose between (i) a Phase 1A completion CR that puts the durable graph in the chat path, or (ii) a registry + policy CR that introduces an explicitly classified internal-write risk class. Until then the only model-visible Phase 2 capability is the four governed file tools from CR-2A.

### 3.3 D3 — `/toolspace/` route semantics

| Dimension | **A — Read-class inline; mutations refused and delegated to governed tools (Recommended)** | B — Backend submits an orchestrator request and interrupts the graph | C — Backend calls adapter `execute()` directly |
| :--- | :--- | :--- | :--- |
| Approval invariant | Preserved: only `files.create` / `files.update` / `files.move` / `files.archive` / `files.edit` can mutate the host, each through CAS approval. | Preserved, but requires a live graph to interrupt. | **Violated.** |
| Complexity | Smallest; one refusal path. | Needs graph interrupt plumbing that does not exist. | Trivial and wrong. |
| Failure mode | Model receives a bounded "use the governed tool" error. | Pending-approval state must be durable. | Unapproved host writes. |

**Recommendation: A.** The composite backend may read `/toolspace/` through the adapter's `inspectPath` / `parsePath` logic (symlink-rejecting, `TOOL_FILES_ENABLED === "1"`, `TOOLSPACE_ROOT` confinement) and must refuse `write`, `edit` and `delete` on `/toolspace/` with a bounded error naming the governed tool. `files.archive` remains the only removal path; `delete` is never exposed.

### 3.4 D4 — `/scratch/` backing

| Dimension | **A — `agent_scratch_files` table, per thread, TTL + caps (Recommended)** | B — LangGraph `files` state channel (literal `StateBackend`) | C — In-process `Map` |
| :--- | :--- | :--- | :--- |
| Preconditions | None. | Needs a live graph, a `files` channel, and counts against the 1 MiB checkpoint cap. | None. |
| Durability | Survives restart; explicit TTL and byte budget. | Survives restart via checkpoints; no independent budget. | Lost on restart — breaks durable resume. |
| "Ephemeral" | TTL-bounded and auto-expired; content never leaves the thread's principal. | Persisted inside checkpoints indefinitely. | Truly ephemeral. |
| Reversibility | Drop the table in a later CR; flags off. | Would require graph-state changes. | Trivial. |

**Recommendation: A**, with the V2 wording recorded as F-1. Scratch rows are keyed by `(thread_id, principal_id, path)`, capped at 64 KiB per file, 1 MiB and 256 paths per thread, and expire after 72 h.

### 3.5 D5 — `/memories/` backing and approval

| Dimension | **A — RATIH backend over `agent_long_term_memories`, append-only versions, scope + rank predicates (Recommended)** | B — `BaseStore` adapter over the same table, used through `StoreBackend` | C — Approval required for every memory write |
| :--- | :--- | :--- | :--- |
| Correctness | Direct; no LangGraph store contract to satisfy. | Must prove `BaseStore` semantics (namespaces, search, pagination, TTL) over Drizzle — the same trap Phase 1A flagged for checkpointing. | Correct but recreates the friction V2 §3 complains about. |
| Isolation | Explicit `scope_type` / `scope_key`; fail closed when unresolved. | Namespace fallback `["filesystem"]` is fail-open. | n/a |
| Audit | One append-only row per version. | Depends on store internals. | Approval rows. |

**Recommendation: A**, with writes auto-allowed **inside the caller's own scope** (agent, or project, or project+department) subject to byte budgets, an append-only version row per write, secret-shaped redaction, and an `audience` rank floor copied from the writer's rank at write time. Reads apply the same `RANK_META` predicate as `visibleContexts()` and require current project membership for project scopes. A quota breach is a typed error, never a silent prune. `department` is normalized free text from `agents.department`; an empty department cannot form a `project_department` scope.

### 3.6 D6 — `/contexts/` predicate

**Recommendation:** call `visibleContexts(documents, rank)` from `src/lib/contexts.ts` unchanged; the mount lists only visible rows, and a direct read of a non-visible path returns `not_found` (never `denied`, to avoid existence disclosure). No writes, no `grep`/`glob` across non-visible rows. `context_documents` has no `projectId`, so the mount is workspace-wide and rank-filtered.

### 3.7 D7 — `/artifacts/` store and publish path

| Dimension | **A — New `sdlc_artifacts` table + staff publish action (Recommended)** | B — Reuse `project_reports` with new columns | C — New external tool `db.artifacts.publish` |
| :--- | :--- | :--- | :--- |
| Registry | No change. | No change. | 21 → 22; separate registry CR. |
| Existing semantics | `project_reports` stays an append-only history written by staff. | Adds version/status columns to a table read by `data.ts` and the dashboard. | n/a |
| Approval | Authenticated staff session (`requireStaffAccess()`), mirroring `generateProjectPhaseReports`. | Same. | Harness CAS approval. |

**Recommendation: A.** Drafts are auto-allowed for current project members within caps; publish is a staff server action that validates the draft, appends one `project_reports` row (`kind: "report"`, `source: "model"`, `sourceLabel` naming the artifact and version) and one `project_activity` row. No model-reachable publish path exists. `writeProjectPhaseStatus` is untouched.

### 3.8 D8 — Skills disclosure and bundles

| Dimension | **A — DB is runtime truth; `.agents/skills` is an authoring source synced by an operator command (Recommended)** | B — Read `.agents/skills` from disk at request time | C — Copy `.agents/skills` into the image |
| :--- | :--- | :--- | :--- |
| Image / build | No `Dockerfile` or `.dockerignore` change. | Impossible in the container (bundles are excluded by `*.md`). | Sensitive-path change; repo content ships in the image. |
| Mutation | Explicit, reviewable `npm run skills:sync`. | Implicit on every request. | Build-time. |
| Trust | Frontmatter validated before it reaches the DB. | Host files trusted at read time. | Build-time validation only. |

**Recommendation: A.** Prompt composition keeps the 160-character `definition` and adds `slug` plus a pointer to `/skills/<slug>/SKILL.md`. Disclosure is limited to skills assigned to the calling agent (`agent_skills`) whose `playbookAudience` rank is visible to the caller. `allowed-tools` / `metadata.include_tools` and `module` are **rejected** by the sync validator: DeepAgents states skill-tool disclosure "is not a security boundary", and `module` is a QuickJS entrypoint. The library's `MAX_SKILL_FILE_SIZE` (10 MiB) is not the cap; RATIH enforces 32,000 characters.

### 3.9 D9 — Sandbox topology

| Dimension | **A — New `sandbox-worker/` service; control plane dispatches to an operator-provisioned per-project worker; ephemeral workspace per job (Recommended for the first slice)** | B — Provisioner service that creates/destroys containers on demand | C — Extend the Phase 1B sidecar with `sidecar.v2` execution | D — `LangSmithSandbox` / `LocalShellBackend` |
| :--- | :--- | :--- | :--- | :--- |
| Control-plane privilege | None; no Docker socket. | Provisioner holds the runtime API; a new privileged component. | None. | None / host shell. |
| Phase 1B invariants | Sidecar untouched. | Sidecar untouched. | Breaks the `noop`-only contract and the CI grep that forbids spawning in `sidecar/app`. | n/a |
| Isolation | Worker container + per-job workspace. | Same, plus lifecycle automation. | Same container, new purpose. | Hosted SaaS (new egress, new credential) / none. |
| "Ephemeral per-project worker" | Worker lifetime is operator-managed; workspace is per job. | Literal. | Literal. | n/a |
| Reversibility | Stop the worker; flags off; no volumes. | Remove the provisioner. | Would require a contract fork. | n/a |

**Recommendation: A**, with B recorded as the follow-up that makes worker lifetime automatic. In both cases the worker receives **no** control-plane, database, provider, approval, session or MCP secret, has **no** outbound network by default, accepts **no** shell strings, and never calls back into the control plane.

### 3.10 D10 — Flags

**Recommendation:** new `SDLC_*` names only, exact-literal semantics matching the existing convention (`DEEPAGENT_CORE_ENABLED === "true"`, `TOOL_* === "1"`), one master gate plus one gate per subsystem so each can be disabled independently (§4.13). No existing name is redefined, reused or aliased.

---

## 4. Target Architecture (normative for implementation)

### 4.1 Mount table

| Prefix | Backing | Read | Write | Approval | Scope key (server-resolved) | Default caps |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/scratch/` | `agent_scratch_files` (new) | auto | auto | none | `(threadId, principalId)` | 64 KiB/file · 1 MiB/thread · 256 paths · 72 h TTL |
| `/memories/` | `agent_long_term_memories` (new) | scope + rank | auto, append-only version | none per write; one audit row per version | `agent:<id>` \| `project:<id>` \| `project:<id>\|department:<name>` | 32 KiB/file · 512 KiB/scope · 20 versions/path |
| `/contexts/` | `context_documents` (existing) | rank-filtered (`visibleContexts`) | denied | n/a | workspace | body ≤ 20,000 chars (existing) |
| `/artifacts/<project_code>/<phase>/` | `sdlc_artifacts` (new) | project members + rank | drafts auto | publish = staff action | `(projectId, phase, path)` | 64 KiB/file · 20 versions/path · 200 paths/project |
| `/skills/` | `skills.playbook_markdown` (new column) | assigned + `playbookAudience` rank | denied | n/a | `agentId` | 32,000 chars |
| `/toolspace/` | `files.ts` adapter logic | auto (read-class) | **denied inline** → governed `files.*` tools | required (existing CAS) | `TOOLSPACE_ROOT` | 50,000 bytes (existing) |
| anything else | `DenyBackend` | denied | denied | n/a | n/a | n/a |

Routing rules: prefixes match on **path-segment boundaries** (`/toolspaceX/` is not `/toolspace/`); the default backend is deny-all; `execute` and `delete` are not implemented on the router, so there is no cross-mount fan-out and no default-backend escape hatch.

### 4.2 Principal, rank and thread binding

Every virtual-FS call receives a `VirtualFsPrincipal` built **server-side** from the acting bot row and the durable thread identity:

```ts
interface VirtualFsPrincipal {
  agentId: number;          // agents.id, server-resolved
  rank: Rank;               // agents.rank (10-value ladder)
  department: string;       // agents.department, trimmed + lower-cased
  threadId: string;         // durable thread id
  sessionId: string;
  projectIds: number[];     // current project_members rows
}
```

No field may come from a browser request, tool argument, model message or worker response. A missing or unknown `agentId` / `rank` / `threadId` fails closed. Retired agents (`isRetired`) are refused.

### 4.3 Internal virtual-FS API

`src/lib/sdlc-harness/composite-backend.ts` exports `createCompositeBackend(principal, options)` and a small operation set — `ls`, `read`, `write`, `edit`, `glob`, `grep` — each returning a bounded result object (`{ ok: true, … } | { ok: false, code, message }`). It is `server-only`, is **not** exported from `src/lib/tooling/registry.ts`, and has no MCP, HTTP, e-mail or Telegram ingress. `tests/sdlc-vfs.test.mjs` asserts that no `vfs.*` or `skills.*` name appears in `listTools()`.

### 4.4 Path normalization and traversal rules

Absolute POSIX paths only; 1–255 characters; at most 8 segments of at most 64 characters; reject `..`, `.`, empty segments, backslashes, NUL and control characters, trailing dot/space segments, reserved Windows device names, and any segment beginning `.tooling-`; compare after NFC normalization; `/toolspace/` paths must additionally satisfy the adapter's `parsePath` rules. No URL decoding is performed, so `%2e%2e` is an ordinary literal segment and can never escape a mount.

### 4.5 `/toolspace/` route

`src/lib/sdlc-harness/backends/toolspace.ts` reuses the adapter's confinement logic by importing the pure helpers from `files.ts` (exported without changing any registered tool) or by calling the registered read tools through `submitToolRequest`. It requires `TOOL_FILES_ENABLED === "1"` and a `toolRoot` equal to `TOOLSPACE_ROOT`, rejects symlinks and special files, and refuses `write`, `edit` and `delete` with `code: "use_governed_tool"` and a bounded message naming `files.create` / `files.update` / `files.edit` / `files.archive`.

### 4.6 `/scratch/`

`agent_scratch_files(id, thread_id, principal_id, path, content, content_sha256, byte_length, created_at, updated_at, expires_at)` with a unique index on `(thread_id, principal_id, path)`. Writes are last-writer-wins within a thread but return the new `contentHash` so a caller can pass `expectedHash` on the next `edit`; a mismatched `expectedHash` is `conflict`. Expired rows are invisible to reads and are removed by a bounded sweep that runs only when `SDLC_VFS_SCRATCH_ENABLED === "true"`. Scratch content is never copied into `chat_messages`, `deepagent_offloads` or `deepagent_checkpoints`.

### 4.7 `/memories/`

`agent_long_term_memories(id, scope_type, scope_key, path, version, content, content_sha256, byte_length, audience, author_agent_id, source_thread_id, deleted, created_at)` with a unique index on `(scope_type, scope_key, path, version)`. Writes insert `version + 1`; deletion inserts a tombstone version. There is **no** `UPDATE` or `DELETE` path. Reads select the highest visible version. `audience` is the writer's rank at write time unless an explicit lower-visibility value is supplied; reads require `RANK_META[audience].level >= RANK_META[caller.rank].level` and, for project scopes, current membership. Secret-shaped keys and values are masked before persistence using the same helper family as `approval-preview.ts`.

### 4.8 `/contexts/`

Read-only listing and read of `context_documents` filtered by `visibleContexts(documents, rank)`. Paths are `/contexts/<slug>-<id>.md`; a non-visible id returns `not_found`. No write, no delete, no cross-row `grep` over invisible rows.

### 4.9 `/artifacts/`

`sdlc_artifacts(id, project_id, phase, path, version, content, content_sha256, byte_length, status, author_agent_id, source_thread_id, published_report_id, created_at)` with a unique index on `(project_id, phase, path, version)`; `status` is `draft` or `published` and only the publish action sets `published_report_id`. `project_code` and `phase` in the virtual path are resolved server-side to `projectId` and an `SdlcPhaseKey`; an unknown code or phase is `not_found`. Draft writes require current project membership and a rank that can see the project's existing artifacts.

### 4.10 `/skills/` and progressive disclosure

- **Prompt (live path):** `skillPromptLine` keeps the 160-character definition and appends ` [playbook: /skills/<slug>/SKILL.md]` when a slug and a non-empty playbook exist. With `SDLC_SKILLS_DISCLOSURE_ENABLED` off, the prompt line is byte-identical to the baseline.
- **Mount:** `/skills/<slug>/SKILL.md` is synthesized per request from `skills` rows joined to `agent_skills` for the calling agent and filtered by `playbookAudience`. A skill with no slug, no playbook, or an invisible audience is absent from the mount.
- **Frontmatter contract** (validated by `npm run skills:sync` and a CI lint): `name` equals the directory slug and matches `^[a-z0-9]+(-[a-z0-9]+)*$` (≤ 64); `description` 1–1024 characters; RATIH extras under `metadata:` (`category`, `sdlc_phases`, `recommended_tools`); `license` and `compatibility` optional; `allowed-tools`, `metadata.include_tools` and `module` are rejected.
- **Precedence:** DB rows win over repo bundles for the same slug; the sync command reports every conflict and never overwrites a non-empty DB playbook without `--force` and a recorded reason.

### 4.11 Governed file tools (CR-2A)

| Tool | Risk / approval | Input (bounded) | Result (bounded) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `files.read_range` | read / never | `path`; `offset` 1-based line 1–1,000,000; `limit` 1–2,000 (default 200) | `content`, `startLine`, `endLine`, `totalLines`, `bytes`, `truncated`, `contentHash` | File must be UTF-8 and ≤ 50,000 bytes; result ≤ 50,000 bytes; reuses `inspectPath` + `O_NOFOLLOW`. |
| `files.glob` | read / never | `pattern` 1–200 chars (`*`, `**`, `?` only); optional `path`; `limit` 1–200 (default 100) | `entries[{path,size,modifiedAt}]`, `truncated` | Depth ≤ 8, scan cap 5,000 entries, skips `.git` / `.trash` / `.tooling-*`, no symlink following. |
| `files.grep` | read / never | `pattern` **literal** 1–200 chars; optional `path`, `glob`; `maxMatches` 1–500 (default 100) | `matches[{path,line,text}]`, `truncated`, `filesScanned` | In-process scan (no ripgrep, no child process); UTF-8 files ≤ 50,000 bytes; match text truncated to 200 chars; scan cap 5,000 files. |
| `files.edit` | write / **required** | `path`; `oldText` 1–50,000 bytes; `newText` 0–50,000 bytes; `expectedHash` **required** (64 hex); `replaceAll` default `false` | `path`, `bytes`, `contentHash`, `occurrences` | 0 occurrences → `conflict`; >1 without `replaceAll` → `conflict`; uses `withPathLocks` + `atomicReplace`; approval preview must show a bounded diff. |

All four keep `capability: "files"`, `timeoutMs: 5_000`, `maxResultBytes: 50_000`, and the existing `parsePath` rules. Names satisfy `^[a-z]+(?:\.[a-z_]+){1,2}$` and ≤ 40 characters; descriptions stay ≤ 200 characters.

### 4.12 Sandbox worker (CR-2E)

- **Service:** `sandbox-worker/` — CPython 3.12, its own `pyproject.toml` and hash-pinned lock, FastAPI + Uvicorn at the sidecar's pins, **no** `deepagents` import, its own HMAC keyring (`SANDBOX_AUTH_KEYRING` / `SANDBOX_AUTH_ACTIVE_KEY_ID`), contract `sandbox.v1`, docs/OpenAPI disabled.
- **Surface:** `GET /v1/health`, `GET /v1/ready`, `POST /v1/execute`, `POST /v1/cancel`, `GET /v1/artifacts/{sha256}`. Every response is signed over its exact body bytes; the control plane verifies signature, body hash, schema, request id, trace id, contract version and principal before use.
- **Execute request:** `{ contractVersion, requestId, principal: { agentId, projectId }, command: { executable, args[], cwd }, timeoutMs, limits: { maxOutputBytes, maxArtifactBytes, maxArtifacts } }`. There is **no** shell string and no `env` field. `executable` must be in the worker's compiled allowlist **and** in `SDLC_SANDBOX_COMMAND_ALLOWLIST`; `cwd` is relative to the job workspace; the environment is fixed by the worker (`HOME`, `PATH`, `LANG`, `TZ` plus non-secret `SANDBOX_*` bounds).
- **Result:** `{ status, exitCode, signal, stdout, stderr, truncated: { stdout, stderr }, durationMs, artifacts: [{ path, bytes, sha256 }], workspace: { id, cleanedUp } }`, capped at 256 KiB; artifact bytes are fetched separately under a 1 MiB cap and a content-type allowlist.
- **Lifecycle:** one workspace per job under a size-bounded tmpfs; the process group is killed on timeout or cancel; the workspace is removed before the result is signed; `cancel` is idempotent; the worker never reuses a workspace; the control plane never auto-retries an execute.
- **Isolation:** non-root uid ≥ 10000, `read_only: true`, tmpfs workspace, `cap_drop: ALL`, `no-new-privileges`, `pids_limit`, `mem_limit`, `cpus`, default seccomp/AppArmor, no host mounts, no devices, no Docker socket, no host PID or network namespace, no `SYS_ADMIN`, ulimits on files and processes.
- **Network:** an `internal: true` network with no gateway and no published port; egress denial is tested, not assumed.
- **Control-plane client:** `src/lib/sdlc-harness/sandbox.ts` + `sandbox-contracts.ts`, `server-only`, `redirect: "manual"`, no proxy, no cookies, connect cap 500 ms, overall timeout default 30 s (max 120 s), typed errors, no fallback execution.
- **Scope:** `SDLC_SANDBOX_PROJECT_IDS` (default empty) lists the projects allowed to use a worker; an empty list denies every project.

### 4.13 Flags and configuration

All flags default off. A flag that is off performs no database read, no filesystem access and no network call.

| Variable | Default | Semantics / bounds |
| :--- | :--- | :--- |
| `SDLC_VFS_ENABLED` | `false` | Exact `"true"` enables the router. Any other value, including `1`, keeps it disabled. |
| `SDLC_VFS_SCRATCH_ENABLED` | `false` | Exact `"true"`; requires the master gate. |
| `SDLC_VFS_MEMORIES_ENABLED` | `false` | Exact `"true"`; requires the master gate. |
| `SDLC_VFS_CONTEXTS_ENABLED` | `false` | Exact `"true"`; requires the master gate. |
| `SDLC_VFS_ARTIFACTS_ENABLED` | `false` | Exact `"true"`; requires the master gate. |
| `SDLC_VFS_SKILLS_ENABLED` | `false` | Exact `"true"`; requires the master gate. |
| `SDLC_VFS_TOOLSPACE_READ_ENABLED` | `false` | Exact `"true"`; requires the master gate **and** `TOOL_FILES_ENABLED === "1"`. |
| `SDLC_SKILLS_DISCLOSURE_ENABLED` | `false` | Exact `"true"`; adds slug + playbook pointer to the prompt line and enables the `/skills/` mount. |
| `SDLC_VFS_MAX_FILE_BYTES` | `65536` | Integer clamped to 4,096–262,144. |
| `SDLC_VFS_MAX_THREAD_BYTES` | `1048576` | Integer clamped to 65,536–4,194,304. |
| `SDLC_VFS_MAX_PATHS` | `256` | Integer clamped to 16–2,048. |
| `SDLC_VFS_SCRATCH_TTL_SECONDS` | `259200` | Integer clamped to 3,600–2,592,000. |
| `SDLC_VFS_GREP_MAX_MATCHES` | `100` | Integer clamped to 1–500. |
| `SDLC_VFS_READ_MAX_LINES` | `500` | Integer clamped to 1–2,000. |
| `SDLC_SANDBOX_ENABLED` | `false` | Exact `"true"` enables the control-plane client. |
| `SDLC_SANDBOX_URL` | `http://sandbox-worker:8080` | Operator-only origin; no credentials, path, query or fragment; no redirects. |
| `SDLC_SANDBOX_TIMEOUT_MS` | `30000` | Integer clamped to 1,000–120,000. |
| `SDLC_SANDBOX_AUTH_KEYRING` / `SDLC_SANDBOX_AUTH_ACTIVE_KEY_ID` | empty | `keyId:base64url(secret)`, ≥ 32 random bytes per key; empty means unavailable (fail closed). Never logged. |
| `SDLC_SANDBOX_COMMAND_ALLOWLIST` | empty | Comma-separated executables; empty denies every command. Intersected with the worker's compiled allowlist. |
| `SDLC_SANDBOX_PROJECT_IDS` | empty | Comma-separated project ids; empty denies every project. |
| `SDLC_SANDBOX_MAX_OUTPUT_BYTES` | `65536` | Integer clamped to 4,096–262,144 per stream. |
| `SDLC_SANDBOX_MAX_CONCURRENT` | `2` | Integer clamped to 1–8. |
| `SANDBOX_ENABLED` (worker) | `false` | Exact `"true"` enables `/v1/execute`; health/readiness stay available. |
| `SANDBOX_WORKSPACE_MAX_BYTES` (worker) | `268435456` | Integer clamped to 16 MiB–1 GiB. |
| `SANDBOX_MAX_ARGS` / `SANDBOX_MAX_ARG_BYTES` (worker) | `64` / `4096` | Bounded argv. |

Every literal `process.env.NAME` read must appear in `.env.example` or `tests/env-example.test.mjs` fails.

### 4.14 Sequence diagrams

**Virtual-FS read routing and authorization**

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Server-side caller / qa:vfs
  participant F as flags.ts
  participant R as composite-backend.ts
  participant A as authorize.ts
  participant B as mount backend
  participant DB as libSQL

  Caller->>F: require SDLC_VFS_ENABLED === "true" and the mount gate
  F-->>Caller: disabled → typed error, zero I/O
  Caller->>R: read(principal, "/contexts/strategy-3.md")
  R->>R: normalize path; reject traversal; match prefix on segment boundary
  R->>A: authorize(principal, "contexts", "read", path)
  A->>DB: load agent row (rank, department, isRetired) + project_members
  A-->>R: allow / deny (deny → not_found for contexts)
  R->>B: contexts.read(path)
  B->>DB: SELECT context_documents WHERE id = ? (visibleContexts applied)
  B-->>R: bounded content or not_found
  R-->>Caller: { ok, content, bytes, truncated } or { ok:false, code }
```

**`/toolspace/` mutation is refused inline and delegated to the governed tool**

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Server-side caller
  participant R as composite-backend.ts
  participant T as backends/toolspace.ts
  participant O as orchestrator (unchanged)
  participant H as Human approver

  Caller->>R: write(principal, "/toolspace/spec.md", content)
  R->>T: toolspace.write(...)
  T-->>R: { ok:false, code:"use_governed_tool", message:"Use files.create / files.update" }
  R-->>Caller: bounded refusal; no host write
  Caller->>O: submitToolRequest({ toolName:"files.create", source:"ai", principal })
  O-->>Caller: status awaiting_approval (requestId, argumentsHash)
  H->>O: approve via /api/tool-approvals/[requestId] (CSRF + CAS)
  O->>O: single execution through files.create
  O-->>Caller: terminal status + tool_execution_events row
```

**Sandbox job lifecycle**

```mermaid
sequenceDiagram
  autonumber
  participant CP as sandbox.ts (control plane)
  participant W as sandbox-worker
  participant WS as per-job workspace (tmpfs)

  CP->>CP: require SDLC_SANDBOX_ENABLED, project in SDLC_SANDBOX_PROJECT_IDS, executable in allowlist
  CP->>W: POST /v1/execute (signed, structured argv, no shell, no env)
  W->>W: verify HMAC, nonce, timestamp, body hash, contract, bounds
  W->>WS: create fresh workspace; spawn(executable, args, shell:false)
  alt completes
    W->>WS: collect bounded output + artifacts; remove workspace
    W-->>CP: signed result (cleanedUp: true)
  else timeout or POST /v1/cancel
    W->>W: kill process group; await exit
    W->>WS: remove workspace
    W-->>CP: signed terminal result (timeout / cancelled, cleanedUp: true)
  end
  CP->>CP: verify signature, schema, request id, principal; record bounded event; never auto-retry
```

---

## 5. Touch-Map (planned only)

### 5.1 CR-2A — Governed file tools (registry)

| Path | Current state | Planned change |
| :--- | :--- | :--- |
| `src/lib/tooling/adapters/files.ts` | 6 tools; no search, no range read, no surgical edit. | Add `filesReadRange`, `filesGlob`, `filesGrep`, `filesEdit`; append to `FILE_TOOLS`. Export the pure path helpers used by CR-2B **without** changing any registered tool. |
| `src/lib/tooling/registry.ts` | Frozen spread of adapter arrays. | **No code change**; the manifest grows from 17 to 21 because `FILE_TOOLS` grows. |
| `src/lib/tooling/approval-preview.ts` | Previews for `files.create` / `files.update` only. | Add a `files.edit` branch rendering a bounded `oldText → newText` diff plus `expectedHash`; refuse to render when the current file cannot be read. |
| `src/lib/tooling/chat-tool-suggestions.ts` | Keyword hints for the 6 file tools. | Add hints for the 4 new tools (advisory only). |
| `tests/tooling-loader.test.mjs` | `EXPECTED_TOOLS` (17) + count + frozen + metadata. | Extend to the 21-name inventory and keep the metadata assertions. |
| `tests/deepagent-core.test.mjs` | `tools.length === 17`. | Amend to 21 **with a comment naming CR-2A**; keep the `write_todos` absence assertion. |
| `tests/tooling-files-search.test.mjs` | Does not exist. | New: bounds, traversal, symlink, binary, UTF-8, truncation, `expectedHash` conflict, occurrence rules, lock contention, approval preview. |
| `tests/chat-tool-suggestions.test.mjs` | Existing hints test. | Extend for the new names. |
| `README.md:247`, `docs/AI_CONTEXT.md` §3.4 | "exactly 17". | Update to the versioned inventory in the same PR (AI_CONTEXT §7 requires it). |
| `scripts/qa-seed-tool-request.mjs` | Seeds file-tool requests. | Optional: add a `files.edit` seed for operator smoke. |

### 5.2 CR-2B — Virtual-FS core, `/scratch`, `/contexts`, `/toolspace` read

| Path | Current state | Planned change |
| :--- | :--- | :--- |
| `src/lib/sdlc-harness/flags.ts` | Does not exist. | Literal gates and bounded config from §4.13. |
| `src/lib/sdlc-harness/paths.ts` | Does not exist. | Normalization, segment-boundary prefix routing, traversal rejection. |
| `src/lib/sdlc-harness/limits.ts` | Does not exist. | Per-file, per-thread, per-scope, per-result byte and count caps. |
| `src/lib/sdlc-harness/authorize.ts` | Does not exist. | Principal resolution, rank predicates over `RANK_META`, project membership, retirement check. |
| `src/lib/sdlc-harness/backend-protocol.ts` | Does not exist. | Local mirror of the `BackendProtocolV2` result types if the type-only `deepagents` import is not used. |
| `src/lib/sdlc-harness/composite-backend.ts` | Does not exist. | Router: deny-all default, six mounts, no `execute`, no `delete`. |
| `src/lib/sdlc-harness/backends/{deny,scratch,contexts,toolspace}.ts` | Do not exist. | Mount implementations. |
| `src/lib/sdlc-harness/audit.ts` | Does not exist. | Bounded structured events (`sdlc.vfs.*`) with no content, secrets or paths beyond a hashed prefix. |
| `src/db/schema.ts` | No scratch table. | Add `agent_scratch_files`. |
| `drizzle/<new>/migration.sql` | 34 folders. | One generated additive migration (`npm run db:generate`; no hand-written SQL). |
| `scripts/qa-vfs.mjs`, `package.json` | Do not exist. | `npm run qa:vfs` operator harness exercising every mount under a server-resolved principal; exits non-zero on any refusal or bound violation. |
| `tests/sdlc-vfs.test.mjs`, `tests/sdlc-vfs-rank.test.mjs`, `tests/sdlc-vfs-toolspace.test.mjs` | Do not exist. | New suites (§9). |
| `.env.example` | No `SDLC_*` entries. | Document every literal read. |
| `compose.yaml` (`app.environment`) | Passes `TOOL_*` and `DEEPAGENT_SIDECAR_*`. | Add the `SDLC_VFS_*` block, all defaulting to `false`. |

### 5.3 CR-2C — `/memories` and `/artifacts`

| Path | Current state | Planned change |
| :--- | :--- | :--- |
| `src/db/schema.ts` | No memory or artifact tables. | Add `agent_long_term_memories` and `sdlc_artifacts` (append-only versions). |
| `drizzle/<new>/migration.sql` | — | One generated additive migration. |
| `src/lib/sdlc-harness/backends/{memories,artifacts}.ts` | Do not exist. | Scope resolution, rank predicates, version append, quota errors. |
| `src/app/actions.ts` | `generateProjectPhaseReports` writes `project_reports`. | Add `publishSdlcArtifact` (staff-only, `requireStaffAccess()`, validates draft, appends one `project_reports` row + one `project_activity` row). |
| `src/lib/sdlc-harness/audit.ts` | From CR-2B. | Add `sdlc.memory.*` and `sdlc.artifact.*` events. |
| `tests/sdlc-vfs-memory.test.mjs`, `tests/sdlc-vfs-artifact.test.mjs` | Do not exist. | New suites. |
| `src/lib/project-phase-service.ts` | Auto-advances phases. | **No change.** Gate grading is Phase 3. |

### 5.4 CR-2D — Skills / `SKILL.md`

| Path | Current state | Planned change |
| :--- | :--- | :--- |
| `src/db/schema.ts` (`skills`) | `id`, `name`, `category`, `definition`. | Add nullable `slug` (unique), `playbook_markdown`, `recommended_tools` (JSON), `sdlc_phases` (JSON), `playbook_audience` (default `staff`). |
| `drizzle/<new>/migration.sql` | — | One generated additive migration; **no** data backfill in SQL. |
| `src/lib/skills.ts` | Pure, client-imported. | Add `slugifySkillName`, `isValidSkillSlug`, `skillFrontmatterLine`; keep the module dependency-free. |
| `src/lib/sdlc-harness/skills.ts` | Does not exist. | Server-only: slug backfill (idempotent, collision → leave `NULL`), playbook disclosure, `/skills/` mount builder, frontmatter validation, sync. |
| `src/lib/assistant.ts:159` | `Skills: ${skillPromptLine(skills)}.` | Behind `SDLC_SKILLS_DISCLOSURE_ENABLED`, append the playbook pointer; unchanged when off. |
| `src/lib/data.ts` | Maps skill rows to `SkillDTO`. | Select the new columns; expose `slug` and playbook presence (not the body) on the DTO. |
| `src/lib/types.ts` | `SkillDTO`. | Add optional `slug`, `hasPlaybook`, `playbookAudience`. |
| `src/components/skills/SkillsConsole.tsx` | Edits name/category/definition. | Read-only display of slug and playbook status. |
| `.agents/skills/<slug>/SKILL.md` | Directory does not exist. | Authoring bundles for the seeded catalogue; frontmatter per §4.10. |
| `scripts/skills-sync.mjs`, `package.json` | Do not exist. | `npm run skills:sync` (validate → upsert; `--force` required to overwrite; prints a conflict report). |
| `tests/sdlc-skills.test.mjs` | Does not exist. | Frontmatter validation, slug rules, disclosure filtering, sync conflicts, prompt-line stability. |
| `.dockerignore`, `Dockerfile` | Exclude `*.md`; runner omits `.agents/`. | **No change** (F-7). |

### 5.5 CR-2E — Sandbox worker

| Path | Current state | Planned change |
| :--- | :--- | :--- |
| `sandbox-worker/pyproject.toml`, `requirements*.lock`, `Dockerfile`, `.dockerignore`, `README.md` | Do not exist. | CPython 3.12 service; hash-pinned lock; non-root; read-only root; tmpfs workspace; no shell entrypoint. |
| `sandbox-worker/app/{main,config,auth,schemas,contract,workspace,runner,telemetry,healthcheck}.py` | Do not exist. | `sandbox.v1` surface; structured argv only; process-group kill; workspace cleanup before signing. |
| `sandbox-worker/tests/*.py` | Do not exist. | Auth, bounds, allowlist, timeout, cancel, cleanup, redaction, no-shell, no-env-leak. |
| `src/lib/sdlc-harness/sandbox.ts`, `sandbox-contracts.ts` | Do not exist. | Server-only client, zod schemas, signing, typed errors, no retry, no fallback. |
| `compose.yaml` | `app` + `sidecar` profile + `dev` Mailpit. | Add `sandbox-worker` under `profiles: ["sandbox"]`, an `internal: true` network with no gateway, no `ports`, no volumes, no `env_file`, `read_only`, `cap_drop: ALL`, `no-new-privileges`, `pids_limit`, `mem_limit`, `cpus`, bounded JSON logs; attach `app` to that network and pass only `SDLC_SANDBOX_*`. |
| `.env.example` | No sandbox variables. | Document `SDLC_SANDBOX_*` and `SANDBOX_*` placeholders. |
| `scripts/qa-sandbox-probe.mjs`, `package.json` | Do not exist. | `npm run qa:sandbox-probe`; exits non-zero on auth, contract, timeout, cancellation or cleanup failure. |
| `tests/sdlc-sandbox.test.mjs` | Does not exist. | Flag default-off, config bounds, signing vectors, response verification, timeout/abort, no-retry, registry invariants. |
| `Dockerfile` (app) | Copies selected scripts. | Copy `scripts/qa-sandbox-probe.mjs` into the runner image; no other change. |
| `sidecar/**` | `noop`-only. | **No change.** |

### 5.6 CR-2F — CI, docs, evidence

| Path | Current state | Planned change |
| :--- | :--- | :--- |
| `.github/workflows/ci.yml` | `verify (20/22)`, `sidecar-verify`, `sidecar-topology`. | Add a `sandbox-verify` job (Python 3.12) and a `sandbox-topology` job (compose assertions, egress denial, cleanup); add a `skills-lint` step; keep every existing job unchanged. |
| `README.md`, `docs/AI_CONTEXT.md`, `src/components/guide/diagrams.ts` | No Phase 2 topology. | Document the mounts, flags, trust boundaries and the sandbox profile; state that nothing is enabled by default. |
| `docs/guides/deepagent-sidecar-operations.md` | Sidecar runbook. | Add a cross-reference; the sandbox runbook is `sandbox-worker/README.md`. |

### 5.7 Explicitly not touched

`src/lib/tooling/registry.ts` semantics and the frozen-tool contract (except the CR-2A inventory), `src/lib/tooling/{token,approvals,csrf,mcp-token,mcp-auth,net-guard,http-egress}.ts`, `src/lib/tooling/adapters/{cli,http,media,database}.ts`, `src/proxy.ts`, `src/lib/auth/**`, `src/lib/notifications/**`, `src/lib/project-phase-service.ts`, `src/lib/verification/**`, `src/lib/finance.ts`, `src/lib/audit.ts`, `sidecar/**`, production deployment flags, and any primary-DB write outside the additive tables and columns listed above.

---

## 6. Ordered Acceptance Criteria

Each criterion is verifiable from a clean checkout. "Method" names the evidence that proves it.

### 6.1 CR-2A — Governed file tools

| ID | Criterion | Method |
| :--- | :--- | :--- |
| **AC-A1** | `listTools()` returns exactly 21 names in the approved order; `TOOLS` is frozen; every tool declares risk, approval, timeout and `maxResultBytes`. | `tests/tooling-loader.test.mjs`, `tests/deepagent-core.test.mjs`. |
| **AC-A2** | `files.read_range` returns the requested 1-based line window, reports `totalLines`, `truncated` and `contentHash`, and refuses `offset < 1`, `limit > 2000`, binary files, non-UTF-8 files and files over 50,000 bytes. | `tests/tooling-files-search.test.mjs`. |
| **AC-A3** | `files.glob` and `files.grep` never exceed their scan caps, never follow symlinks, never read `.git` / `.trash` / `.tooling-*`, and always set `truncated` when a cap is hit. | Same suite, with a fixture tree containing symlinks, a 60 KB file and 6,000 files. |
| **AC-A4** | `files.grep` matches literals only: the pattern `a.b` does not match `axb`; no child process is spawned (asserted by a spawn-spy). | Same suite. |
| **AC-A5** | `files.edit` requires `expectedHash`; a stale hash is `conflict`; 0 occurrences is `conflict`; more than one occurrence without `replaceAll` is `conflict`; the write is atomic under `withPathLocks`. | Same suite, including a concurrent-writer test. |
| **AC-A6** | `files.edit` cannot execute without an approval decision: `policy.decide()` returns `requiresApproval: true` for a normal principal, and the orchestrator records `awaiting_approval` before any write. | `tests/tooling-policy.test.mjs`, `tests/tooling-orchestrator.test.mjs`. |
| **AC-A7** | The `files.edit` approval preview shows a bounded diff and the expected hash; an unreadable target states that the diff is unavailable instead of guessing. | `tests/tooling-files-search.test.mjs`. |
| **AC-A8** | Path traversal is impossible through all four tools: `..`, absolute paths, backslashes, NUL, control characters, reserved names and symlinked parents are refused. | Same suite. |
| **AC-A9** | With `TOOL_FILES_ENABLED` unset or `!== "1"`, all four tools are denied and never advertised. | `tests/tooling-policy.test.mjs`. |
| **AC-A10** | `README.md` and `docs/AI_CONTEXT.md` state the new inventory; no other doc still claims "exactly 17". | `grep -rn "exactly 17\|17-tool" README.md docs/AI_CONTEXT.md`. |

### 6.2 CR-2B — Virtual-FS core

| ID | Criterion | Method |
| :--- | :--- | :--- |
| **AC-B1** | With every `SDLC_VFS_*` flag unset or not exactly `"true"`, `createCompositeBackend` returns a disabled result and no module performs a database, filesystem or network call. | `tests/sdlc-vfs.test.mjs` with a query-counting libsql wrapper. |
| **AC-B2** | Each prefix routes to exactly one backend on segment boundaries: `/scratch/x`, `/memories/x`, `/contexts/x`, `/artifacts/CODE/phase/x`, `/skills/x`, `/toolspace/x`; `/toolspaceX/x`, `/scratchy/x` and `/` are denied. | Same suite. |
| **AC-B3** | Every traversal vector is refused: `..`, `.`, empty segments, backslashes, NUL, control characters, `%2e%2e`, NFC/NFD variants, trailing dot/space, reserved device names, over-long paths and over-deep paths. | Same suite, table-driven. |
| **AC-B4** | `/scratch/` read and write succeed with no approval and no orchestrator request; writes return a `contentHash`; a stale `expectedHash` on `edit` is `conflict`. | Same suite. |
| **AC-B5** | `/scratch/` caps hold: the 65th KiB of a file, the 257th path and the 1 MiB thread budget each produce a typed error, and expired rows are invisible and swept. | Same suite. |
| **AC-B6** | `/contexts/` exposes only documents visible to the caller's rank via `visibleContexts()`; a direct read of a non-visible id returns `not_found`; `grep` and `glob` never reveal a non-visible row; no write path exists. | `tests/sdlc-vfs-rank.test.mjs` with `c_level`, `manager` and `staff` fixtures on the real 10-rank ladder. |
| **AC-B7** | `/toolspace/` reads require `TOOL_FILES_ENABLED === "1"` and `toolRoot === TOOLSPACE_ROOT`, reject symlinks and special files, and never read outside the root. | `tests/sdlc-vfs-toolspace.test.mjs`. |
| **AC-B8** | `/toolspace/` `write`, `edit` and `delete` are refused inline with `use_governed_tool`; no host file changes; the governed tools remain the only mutation path. | Same suite, with a toolspace snapshot diff. |
| **AC-B9** | The router implements no `execute` and no `delete`; calling either is a typed `unsupported_operation`. | `tests/sdlc-vfs.test.mjs`. |
| **AC-B10** | No `vfs.*`, `skills.*` or sandbox name appears in `listTools()`; the manifest is unchanged by CR-2B. | Same suite. |
| **AC-B11** | A principal with an unknown `agentId`, an unknown `rank`, a missing `threadId` or `isRetired = true` is refused on every mount. | Same suite. |
| **AC-B12** | Every refusal is bounded (≤ 300 characters), carries no path content, no secret and no stack trace. | Same suite. |
| **AC-B13** | `npm run qa:vfs` exercises all six mounts against a scratch database and exits non-zero on any refusal, bound violation or leaked byte. | CI step. |

### 6.3 CR-2C — `/memories` and `/artifacts`

| ID | Criterion | Method |
| :--- | :--- | :--- |
| **AC-C1** | A memory write inserts `version + 1`; no `UPDATE` or `DELETE` statement is issued against `agent_long_term_memories` (asserted by a statement spy). | `tests/sdlc-vfs-memory.test.mjs`. |
| **AC-C2** | A memory written by a `manager` is invisible to `staff` and `officer` and visible to `manager` and above; a project-scoped memory is invisible to a non-member. | Same suite. |
| **AC-C3** | An unresolved scope (unknown agent, unknown project, empty department for `project_department`) fails closed with a typed error. | Same suite. |
| **AC-C4** | Quota breaches (file bytes, scope bytes, versions per path) return `quota_exceeded` and never prune or overwrite. | Same suite. |
| **AC-C5** | Secret-shaped keys and values are masked before persistence; a canary token never appears in the row, the audit event or the error text. | Same suite. |
| **AC-C6** | Artifact drafts are writable only by current project members; a non-member and an unknown `project_code` or phase are refused. | `tests/sdlc-vfs-artifact.test.mjs`. |
| **AC-C7** | `publishSdlcArtifact` requires a staff session, rejects an unpublished or foreign draft, appends exactly one `project_reports` row and one `project_activity` row, and never mutates `project_phases`. | Same suite. |
| **AC-C8** | No model-reachable path can publish an artifact; `listTools()` still contains no artifact tool. | Same suite. |

### 6.4 CR-2D — Skills

| ID | Criterion | Method |
| :--- | :--- | :--- |
| **AC-D1** | The migration adds only nullable columns and a unique index on `slug`; existing rows migrate unchanged; the previous commit's tests pass against the migrated schema. | Scratch migration + backward-compatibility run (§9.8). |
| **AC-D2** | Slug backfill is deterministic and idempotent; a collision leaves `slug` `NULL` and the skill is not disclosed. | `tests/sdlc-skills.test.mjs`. |
| **AC-D3** | With `SDLC_SKILLS_DISCLOSURE_ENABLED` off, the system prompt is byte-identical to the baseline for every seeded bot. | Same suite, snapshot comparison. |
| **AC-D4** | With the flag on, the prompt line contains only `name`, `category`, the 160-character definition and the playbook pointer — never playbook body text. | Same suite. |
| **AC-D5** | `/skills/` contains only skills assigned to the calling agent whose `playbook_audience` is visible to its rank; an unassigned or higher-audience playbook is absent from `ls`, `glob`, `grep` and direct `read`. | Same suite. |
| **AC-D6** | `npm run skills:sync` rejects: a `name` that differs from the directory, an invalid slug, a description over 1,024 characters, `allowed-tools`, `metadata.include_tools`, `module`, a body over 32,000 characters, and any unknown top-level key. | Same suite. |
| **AC-D7** | Sync never overwrites a non-empty DB playbook without `--force`, and prints every conflict. | Same suite. |
| **AC-D8** | The sync command reads `.agents/skills/**` from the repository only; no request-time host filesystem read of skill bundles exists in `src/`. | `grep -rn "readFile\|readdir" src/lib/sdlc-harness/skills.ts` plus a runtime test with the directory removed. |

### 6.5 CR-2E — Sandbox

| ID | Criterion | Method |
| :--- | :--- | :--- |
| **AC-E1** | With `SDLC_SANDBOX_ENABLED` unset or not exactly `"true"`, the client performs no DNS lookup and no socket connection. | `tests/sdlc-sandbox.test.mjs` with a fetch double. |
| **AC-E2** | An empty `SDLC_SANDBOX_COMMAND_ALLOWLIST` or an empty `SDLC_SANDBOX_PROJECT_IDS` denies every execution. | Same suite. |
| **AC-E3** | The worker accepts only structured argv: a request containing a shell metacharacter, an `env` field, an absolute `cwd`, `..` in `cwd`, or an executable outside the intersected allowlist is rejected with a bounded error and no process is spawned. | `sandbox-worker/tests/test_runner.py`. |
| **AC-E4** | Authentication, replay, body-tamper, cookie and forwarded-header rejection behave exactly like `sidecar.v1`, with a **separate** keyring; a `SIDECAR_*` or `MCP_*` key is never accepted. | `sandbox-worker/tests/test_auth.py`. |
| **AC-E5** | Output is bounded: stdout and stderr stop at `SDLC_SANDBOX_MAX_OUTPUT_BYTES`, `truncated` is set, the response stays under 256 KiB, and artifact bytes are fetched separately under 1 MiB. | `sandbox-worker/tests/test_bounds.py`. |
| **AC-E6** | Timeout kills the process group and the workspace is removed before the response is signed; `cancel` is idempotent; a cancelled or timed-out job never leaves a workspace, a child process or a temp file. | `sandbox-worker/tests/test_lifecycle.py` plus a compose-level assertion. |
| **AC-E7** | The worker container has no published port, no volume, no Docker socket, no host mount, `read_only: true`, `cap_drop: ALL`, `no-new-privileges`, a non-root uid ≥ 10000, and pids/memory/CPU limits; `mount`, `unshare`, `chroot` and `ptrace` are unavailable. | `sandbox-topology` CI job. |
| **AC-E8** | Egress is denied and **tested**: a public TCP connect, a DNS lookup, a link-local metadata request and a connect to the app's database port all fail from inside the worker. | Same job. |
| **AC-E9** | The worker environment contains no `DATABASE_URL`, `TURSO_*`, `APPROVAL_*`, `MCP_*`, `TELEGRAM_*`, provider key, session secret or `SDLC_SANDBOX_AUTH_*`; logs contain no command arguments, output bodies, secrets or stack traces. | Same job, env dump plus log scan. |
| **AC-E10** | The control plane never retries an execute, never falls back to local execution, and treats an unsigned or schema-invalid response as `sandbox_unauthentic`. | `tests/sdlc-sandbox.test.mjs`. |
| **AC-E11** | The sidecar is unchanged: `sidecar-verify` and `sidecar-topology` remain green and `sidecar/app` still contains no process-spawning code. | CI. |
| **AC-E12** | No model-reachable path can start a sandbox job; `listTools()` contains no sandbox tool. | `tests/sdlc-sandbox.test.mjs`. |

### 6.6 Cross-cutting

| ID | Criterion | Method |
| :--- | :--- | :--- |
| **AC-X1** | Node 20 and Node 22 `typecheck`, `lint`, `test`, `build`, scratch migration and `radof-tool health --json` are green on every sub-CR head. | CI `verify` matrix. |
| **AC-X2** | No existing gate name changes meaning; `TOOL_*`, `DEEPAGENT_*` and `SIDECAR_*` reads are untouched. | Diff review + `tests/env-example.test.mjs`. |
| **AC-X3** | With all Phase 2 flags off, the deterministic no-key fallback produces the same output as the baseline for chat, meetings and phase artifacts. | Snapshot test with provider keys unset. |
| **AC-X4** | No Phase 2 module writes to `tasks`, `project_sprints`, `project_phases`, `chat_messages`, `chat_memories`, `audit_*`, `finance_*`, `ai_calls` or `deepagent_offloads`. | Statement spy across the new modules. |
| **AC-X5** | Every new server-only module imports `server-only`; no `src/lib/sdlc-harness/**` module is imported by a client component. | `grep` + build. |
| **AC-X6** | `npm run db:generate` output is committed; no migration file is hand-edited; no applied migration folder is modified. | Diff review. |

---

## 7. Threat Controls & Risk Register

### 7.1 Controls that preserve Phase 0/1 invariants

| Invariant | Phase 2 control |
| :--- | :--- |
| No tool added by implication | Only CR-2A touches the registry, with a versioned 17→21 inventory. Every other surface is internal and tested absent from `listTools()` (AC-B10, AC-C8, AC-E12). |
| Rank-scoped information barriers | `visibleContexts()` for `/contexts/`; `audience` / `playbook_audience` predicates for `/memories/`, `/artifacts/`, `/skills/`; non-visible reads return `not_found` (AC-B6, AC-C2, AC-D5). |
| No secret leakage into the virtual FS or the worker | Secret-shaped masking before persistence; no raw approval tokens, cookies, MCP tokens or provider keys in any row, log or error; worker env allowlist and log scan (AC-C5, AC-E9). |
| Default-off, literal gates | New `SDLC_*` names only; exact `"true"`; no redefinition of existing names (AC-B1, AC-E1, AC-X2). |
| Execution plane has no DB or control-plane authority | Worker gets no database credentials, no egress and no callback; sidecar stays `noop`-only; control plane gains no Docker socket (AC-E7–AC-E9, AC-E11). |
| Toolspace confinement and guarded HTTP | `/toolspace/` reads reuse the adapter's symlink-rejecting, root-confined logic; no new HTTP client in the virtual FS; the sandbox client uses `redirect: "manual"`, no proxy, no cookies (AC-B7, AC-B8). |
| Approval token / hash / TTL / CAS / single executor | Untouched; `/toolspace/` mutations and artifact publication are the only governed-state paths and both require an authenticated human (AC-A6, AC-C7). |

### 7.2 Risk register

| # | Threat / failure mode | Impact | Control | Detector |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Permissive-by-default library permissions treated as the boundary | Unauthorized read/write | RATIH deny-by-default router; `FilesystemPermission` not used as authorization; if ever adopted, a trailing `deny "/**"` rule is mandatory and tested. | Router unit tests; diff review. |
| 2 | Internal capability becomes an accidental governed tool | Unapproved mutation, MCP exposure | No `vfs.*` in `TOOLS`; absence asserted; no MCP/HTTP/e-mail/Telegram ingress for the internal API. | AC-B10; registry diff. |
| 3 | `/toolspace/` write path bypasses approval | Unapproved host mutation | Inline writes refused; only governed tools mutate; no `delete`. | AC-B8; toolspace snapshot diff. |
| 4 | Prefix confusion or traversal escapes a mount | Cross-zone read/write | Segment-boundary matching, normalization, traversal table, deny-all default. | AC-B2, AC-B3. |
| 5 | Rank barrier bypass through `glob`, `grep` or error text | Information disclosure | Mounts are pre-filtered before listing; non-visible ids return `not_found`; errors carry no content. | AC-B6, AC-C2, AC-D5. |
| 6 | Unbounded scratch/memory/artifact growth | DB bloat, checkpoint pressure, cost | Per-file, per-thread, per-scope and per-path-version caps; quota errors; no silent pruning; scratch TTL. | AC-B5, AC-C4; row-count dashboards. |
| 7 | Secret persisted in a virtual file | Credential disclosure | Secret-shaped masking; canary tests; no raw tokens accepted as content by design. | AC-C5; secret scan of the diff and of a seeded scratch DB. |
| 8 | Cross-thread or cross-principal read of scratch | Conversation leakage | `(thread_id, principal_id)` key; server-resolved identity only. | AC-B11; cross-thread test. |
| 9 | Playbook discloses a tool or executes code | Privilege escalation | `allowed-tools`, `metadata.include_tools` and `module` rejected; disclosure is not treated as a security boundary; assignment + audience filtering is. | AC-D5, AC-D6. |
| 10 | Skill bundle ships in the image or is read from the host at request time | Unreviewed content in production | DB is runtime truth; no `Dockerfile` / `.dockerignore` change; no request-time host read. | AC-D8; image content check. |
| 11 | Sandbox escapes its container or namespace | Host compromise | Non-root, read-only root, caps dropped, no-new-privileges, no socket, no host mounts, pids/mem/CPU limits, default seccomp. | AC-E7; `sandbox-topology`. |
| 12 | Sandbox reaches the internet, the metadata service or the database | Data exfiltration, SSRF | `internal: true` network with no gateway; egress denial tested for TCP, DNS, link-local and the DB port. | AC-E8. |
| 13 | Worker receives control-plane secrets | Credential theft | Env allowlist; separate keyring; no `env` field in the request; log scan. | AC-E4, AC-E9. |
| 14 | Runaway or orphaned sandbox job | Resource exhaustion, stale state | Timeout, process-group kill, workspace removal before signing, idempotent cancel, concurrency cap, per-job workspace. | AC-E6; worker health and workspace count. |
| 15 | Duplicate execution after a worker restart | Double side effects | No auto-retry; `requestId` idempotency; a retry requires a new request id after a confirmed terminal state. | AC-E10; client error categories. |
| 16 | Registry growth widens the chat/MCP surface unexpectedly | New capability by implication | CR-2A states chat and MCP exposure explicitly; external transports keep their `allowedToolNames`; chat tool gates stay default-deny. | AC-A1; MCP exposure test. |
| 17 | `files.edit` approved without a usable diff | Unreviewable mutation | Mandatory `expectedHash`; bounded diff preview; unavailable diff is stated. | AC-A5, AC-A7. |
| 18 | Phase 2 silently re-opens Phase 1A wiring | Scope creep, unreviewed chat-path change | Model binding is CR-2G with its own plan; Phase 2 touches no chat-loop or graph file. | Diff review against §5.7. |
| 19 | Migration breaks an older app instance during rollout | Outage | Additive-only, nullable columns, new tables; old code runs on the new schema; flags off by default. | §9.8. |
| 20 | Two sub-CRs edit `compose.yaml` or CI concurrently | Merge conflicts, unreviewed topology | Sequence CR-2E and CR-2F; no concurrent edits to `compose.yaml` / `.github/workflows/ci.yml`. | PR ownership. |

---

## 8. Commit Boundaries, Sub-CRs & Work Packages

Each sub-CR is one branch, one PR, its own plan approval and its own evidence pack. No sub-CR may be bundled with another. Suggested order: **2A → 2B → 2C → 2D → 2E → 2F**; 2E may run in parallel only if a different implementer owns it and neither touches `compose.yaml` or CI.

| Sub-CR | Work packages (each a commit) | Suggested commit subjects | Exit evidence |
| :--- | :--- | :--- | :--- |
| **2A — Governed file tools** | WP-A1 adapter tools + bounds; WP-A2 approval preview + suggestions; WP-A3 inventory/tests/docs. | `feat(cr-<n>): add bounded files search range and edit tools` · `feat(cr-<n>): add files.edit approval preview` · `test(cr-<n>): update tool inventory to 21 and cover bounds` | AC-A1…A10; Node 20/22 green; security review of `src/lib/tooling/**`. |
| **2B — Virtual-FS core** | WP-B0 type-only-import spike; WP-B1 flags/paths/limits/authorize; WP-B2 schema + migration; WP-B3 router + deny/scratch/contexts/toolspace backends; WP-B4 audit + `qa:vfs`; WP-B5 tests. | `chore(cr-<n>): validate deepagents type-only import` · `feat(cr-<n>): add virtual fs flags paths and authorization` · `feat(cr-<n>): add agent_scratch_files migration` · `feat(cr-<n>): add composite backend and first mounts` · `test(cr-<n>): add virtual fs traversal rank and toolspace suites` | AC-B1…B13; AC-X1…X6; two approvals; security review. |
| **2C — Memories & artifacts** | WP-C1 schema + migration; WP-C2 memories backend; WP-C3 artifacts backend + publish action; WP-C4 tests. | `feat(cr-<n>): add scoped long-term memory mount` · `feat(cr-<n>): add versioned sdlc artifacts and staff publish` · `test(cr-<n>): cover memory scope rank and artifact publish` | AC-C1…C8. |
| **2D — Skills** | WP-D1 migration; WP-D2 pure helpers + slug backfill; WP-D3 disclosure + `/skills/` mount; WP-D4 bundles + sync + lint; WP-D5 prompt line + DTO/console; WP-D6 tests. | `feat(cr-<n>): add skill slug and playbook columns` · `feat(cr-<n>): add playbook disclosure and skills mount` · `feat(cr-<n>): add agents skills bundles and sync command` · `test(cr-<n>): cover frontmatter disclosure and sync conflicts` | AC-D1…D8. |
| **2E — Sandbox** | WP-E1 worker packaging; WP-E2 contract/auth/runner/workspace; WP-E3 endpoints + lifecycle; WP-E4 compose topology; WP-E5 control-plane client + probe; WP-E6 tests + topology evidence. | `chore(cr-<n>): add pinned sandbox worker toolchain` · `feat(cr-<n>): add sandbox worker contract and runner` · `feat(cr-<n>): add isolated sandbox compose topology` · `feat(cr-<n>): add server-only sandbox client and probe` · `test(cr-<n>): add sandbox lifecycle egress and isolation evidence` | AC-E1…E12; two approvals; security review of `Dockerfile`, `compose.yaml`, `.env.example`. |
| **2F — CI, docs, evidence** | WP-F1 CI jobs; WP-F2 README/AI_CONTEXT/`/guide`; WP-F3 evidence-pack template. | `test(cr-<n>): add sandbox and skills ci jobs` · `docs(cr-<n>): document phase 2 topology flags and rollback` | All CI jobs green; docs match tested commands. |
| **2G — Model binding (deferred)** | Decided by §12.4; own plan. | — | — |

**Per-WP rollback:** revert the WP commit. Every WP lands with all `SDLC_*` flags off; no WP changes an existing runtime path while its flag is off; no WP creates a database object that an existing code path reads.

---

## 9. Verification Matrix

### 9.1 Standard gates (clean checkout, provider keys unset)

| Check | Command / evidence |
| :--- | :--- |
| Node 20 & 22 | `npm ci --ignore-scripts && npm run typecheck && npm run lint && npm test && npm run build` |
| Scratch migration + operator health | `DATABASE_URL=file:/tmp/cr-<n>.db npm run db:migrate && npm run radof-tool -- health --json` (remote aliases unset) |
| Env documentation | `tests/env-example.test.mjs` (auto-scans `src/` and `scripts/`) |
| Loader probes | `tests/tooling-loader.test.mjs` (app loader + MCP loader, real `server-only`) |
| Registry invariants | `tests/tooling-loader.test.mjs`, `tests/deepagent-core.test.mjs` |
| Sidecar unchanged | `sidecar-verify`, `sidecar-topology` jobs |

### 9.2 Virtual FS: routing, traversal, bounds

| Case | Expected |
| :--- | :--- |
| Flag off / unset / `"1"` / `"TRUE"` / `"yes"` | Disabled; zero DB, FS and network calls. |
| Each prefix, plus `/toolspaceX/`, `/scratchy/`, `/`, `/blobs/`, `/conversation_history/` | Correct backend or deny; no prefix confusion. |
| `..`, `.`, `//`, `\`, NUL, `\n`, `%2e%2e`, NFC vs NFD, trailing `.`/` `, `CON`, `.git`, `.tooling-x`, 256-char path, 9 segments, 65-char segment | Refused with a bounded error. |
| Symlink in a `/toolspace/` path; symlinked parent; special file (FIFO, socket) | Refused. |
| File at the byte cap; cap + 1 byte; result at the result cap | Typed error or `truncated: true`; never an unbounded payload. |
| `grep` with 10,000 matches; `glob` over 6,000 files | Capped; `truncated: true`; result ≤ 50,000 bytes (CR-2A) or the mount cap (CR-2B). |
| Two writers on the same scratch path with the same `expectedHash` | Exactly one succeeds; the other is `conflict`. |

### 9.3 Rank-filtered isolation

| Case | Expected |
| :--- | :--- |
| `staff` caller, `manager`-audience context document | Absent from `ls`/`glob`/`grep`; direct read → `not_found`; no byte of the body in any error or log. |
| `manager` caller, `staff`-audience document | Visible. |
| `c_level` caller | Sees every audience. |
| Unknown rank string; retired agent; unknown agent id | Refused on every mount. |
| Memory written by `manager`, read by `officer` | `not_found`. |
| Project-scoped memory, non-member caller | `not_found`. |
| Playbook assigned to the agent but `playbook_audience = director`; `manager` caller | Absent from the mount and the prompt pointer. |
| Prompt snapshot with disclosure off | Byte-identical to baseline. |

### 9.4 Concurrency, crash and restart

| Case | Expected |
| :--- | :--- |
| Kill the process mid-scratch-write | No partial row; the next read sees the previous version or nothing. |
| Restart with scratch rows present | Rows are readable by the same `(thread, principal)`; expired rows are invisible. |
| Two concurrent memory writes to the same path | Two distinct versions; the unique index prevents a duplicate `(scope, path, version)`. |
| Two concurrent artifact drafts on the same path | Two versions; publish accepts an explicit version id. |
| Publish during a concurrent draft write | Publish uses the named version; the draft is unaffected. |
| `qa:vfs` run twice against the same scratch DB | Idempotent; no duplicate rows; no growth beyond caps. |

### 9.5 Registry and approval

| Case | Expected |
| :--- | :--- |
| `files.edit` with a normal principal | `awaiting_approval`; no write before a decision. |
| `files.edit` approved, then replayed | Exactly one execution; the second attempt is idempotent or rejected. |
| `files.edit` with a stale `expectedHash` after an external change | `conflict`; no write. |
| `files.edit` preview with an unreadable target | States that the diff is unavailable; never guesses. |
| MCP transport with an explicit `allowedToolNames` | New tools are invisible unless added. |
| Chat tool gates | New tools are not granted to any rank by default. |
| `TOOL_FILES_ENABLED` off | All file tools denied and unadvertised. |

### 9.6 Skills

| Case | Expected |
| :--- | :--- |
| Valid bundle | Sync upserts slug, playbook, `recommended_tools`, `sdlc_phases`, audience. |
| `name` ≠ directory; uppercase or spaced slug; `--` in slug; slug over 64 chars | Rejected with a field-level reason. |
| `allowed-tools`, `metadata.include_tools`, `module`, unknown top-level key | Rejected. |
| Body over 32,000 characters; description over 1,024 characters | Rejected. |
| DB playbook present, bundle differs | Conflict reported; no overwrite without `--force`. |
| Two skills whose names slugify identically | Both keep `slug = NULL`; neither is disclosed; sync reports the collision. |
| `.agents/skills` removed at runtime | No request-time failure; disclosure uses the DB only. |

### 9.7 Sandbox

| Case | Expected |
| :--- | :--- |
| Flag off | Zero DNS/socket activity. |
| Empty command allowlist / empty project list | Denied before any network call. |
| Shell metacharacter, `env` field, absolute `cwd`, `..` in `cwd`, non-allowlisted executable | Rejected; no process spawned. |
| Bad signature, stale timestamp, replayed nonce, tampered body, `Cookie` / `Forwarded` headers | 401/400; bounded; no execution. |
| Command exceeding the timeout | Process group killed; workspace removed; signed `timeout` result with `cleanedUp: true`. |
| `cancel` during execution; `cancel` twice; `cancel` after completion | First cancels and cleans up; later calls are idempotent no-ops. |
| Output flood (100 MB to stdout) | Truncated at the cap; response ≤ 256 KiB; worker stays healthy. |
| Worker restarted mid-job | The control plane reports a typed unavailable/timeout error; no auto-retry; no orphaned workspace after the worker's own startup sweep. |
| Public TCP connect, DNS lookup, `169.254.169.254`, app database port | All fail from inside the worker. |
| `mount`, `unshare`, `chroot`, `ptrace`, write outside the workspace | Fail. |
| Env dump and log scan | No DB, provider, approval, session, MCP or control-plane variable; no arguments, output bodies or stack traces in logs. |

### 9.8 Schema forward/backward and no-key behaviour

| Case | Expected |
| :--- | :--- |
| New code, database at the previous migration head, all flags off | Boots and passes the standard gate; no read of a new table or column. |
| Previous commit's code, database migrated to the new head | Previous `npm test` and `radof-tool health --json` pass. |
| Migration applied twice | No-op (Drizzle journal/folder behaviour unchanged). |
| Migration SQL | Generated only; additive; nullable columns; no `DROP`, `RENAME` or data rewrite. |
| Provider keys unset, all flags off | Deterministic offline fallback output is unchanged. |
| Provider keys unset, flags on | Virtual-FS and sandbox operations that need no model still work; no synthetic `ai_calls` rows are written. |

### 9.9 Evidence pack required in each implementation PR

Clean-checkout Node 20/22 logs; scratch-migration log; the sub-CR's acceptance-criteria table with the command or test that proves each row; traversal and rank-isolation outputs; registry inventory diff; `docker compose config` assertions and topology/egress/cleanup output for CR-2E; a statement of which flags were exercised and which stayed off; and confirmation that no Phase 0/1 control, approval path, session model or production flag changed.

> **Not executed in this session.** The authoring sandbox has no Docker CLI, no `node_modules` and Python 3.11. Rows in §9.7 that require a container runtime, and every row that requires `npm ci`, are normative for Stage 3/4 and must be run in CI or by the named release operator.

---

## 10. Rollout, Canary, Monitoring, Rollback & Evidence Pack

### 10.1 Merge state

Every sub-CR merges with all `SDLC_*` flags `false`, the `sandbox` compose profile inactive, and no new published port. `main` must stay green on Node 20 and 22 with the sidecar jobs unchanged.

### 10.2 Human-controlled canary (per sub-CR, staging only)

1. **Owner:** a named human release operator, recorded in the CR before enablement.
2. Apply the migration to a staging database; run `npm run qa:vfs` (2B/2C), `npm run skills:sync -- --dry-run` (2D) or `npm run qa:sandbox-probe` (2E).
3. Enable exactly one flag — the sub-CR's own — in staging only.
4. Observe for one business day: refusal counts by code, quota errors, scratch row counts and TTL sweeps, memory scope counts, artifact publish events, `sdlc.vfs.*` and `sandbox.*` events, worker restart count, workspace count, egress-denial test result.
5. No production canary is authorized by this plan.

### 10.3 Rollback triggers

Any of: a rank-barrier failure; a traversal or prefix-confusion failure; an unapproved host write; a quota or byte-cap bypass; a secret found in a virtual file, log or error; a `files.edit` executed without an approval decision; a registry inventory mismatch; a sandbox egress success, escape attempt, orphaned workspace or uncleaned job; a worker env-allowlist violation; an `unauthentic` worker response; or any Phase 0/1 control regression.

### 10.4 Rollback procedure (target: under one day; no data rollback)

1. Set the affected `SDLC_*` flag to `false` and restart the app; the subsystem performs no database, filesystem or network call.
2. For CR-2E, stop and remove the `sandbox` profile service and its network; revoke the sandbox keyring.
3. For CR-2A, the four tools disappear from advertisement once `TOOL_FILES_ENABLED` is off; reverting the commit restores the 17-tool manifest.
4. Revert the sub-CR commits if the code must leave the tree.
5. **Database objects stay.** New tables and nullable columns are additive and unreferenced while the flags are off; dropping them is a separate, later CR with its own approval. No Phase 2 migration rewrites or deletes existing rows.
6. Reopen the CR with an incident note and attach the evidence.

### 10.5 Monitoring surfaces

`/api/health`; `radof-tool health --json`; `sdlc.vfs.*` and `sandbox.*` structured events; per-mount refusal and quota counters; scratch row count and oldest `expires_at`; memory scope and version counts; artifact draft/publish counts; `tool_execution_requests` for the four new tools; worker health, restart count and workspace count.

---

## 11. Deferred Items & Follow-Up CRs

- **CR-2G — model binding of the virtual FS and the sandbox** (requires §12.4).
- **On-demand sandbox provisioning** (a provisioner service or orchestrator API) and any worker pool automation.
- **A provisioner-backed `LangSmithSandbox` or other hosted sandbox** — new egress, new credential, separate network CR.
- **`skills.read_playbook` as an external tool**, `db.artifacts.*` tools, or any `vfs.*` registry entry.
- **A policy risk class for internal auto-allowed writes** (would be a policy CR under V2's deferred table).
- **`AGENTS.md` memory middleware**, prompt-cache placement, and `/scratch/history` — V2 §5 defers these until the authorization model is explicit.
- **Rubric / RASQ phase gates, sub-agents, financial controls, CR dogfooding** — Phase 3.
- **Artifact → gate coupling** in `project-phase-service.ts` — Phase 3.
- **Dropping the Phase 2 tables and columns** — a later cleanup CR.
- **The existing critical npm audit item** — retains its separate ownership.

---

## 12. Decisions Requiring Human Approval

1. **Approve D1** — RATIH-local composite backend with a `BackendProtocolV2`-shaped interface and a type-only `deepagents` import (or a local mirror); no `createDeepAgent`, no DeepAgents middleware, no runtime import. *(Recommended: approve.)*
2. **Approve D2** — the virtual FS ships as an internal server-only capability with an operator harness; model binding is deferred to CR-2G. *(Recommended: approve. Rejecting it means choosing option B or C in §3.2, each of which needs its own registry/policy or Phase 1A completion CR.)*
3. **Approve D3** — `/toolspace/` is read-class only inside the virtual FS; mutations must use the governed `files.*` tools; `execute` and `delete` are never exposed. *(Recommended: approve.)*
4. **Approve D4 and F-1** — `/scratch/` is backed by a new `agent_scratch_files` table with caps and TTL instead of a literal `StateBackend`. *(Recommended: approve; the literal option is blocked by the dormant Phase 1A graph.)*
5. **Approve D5 and F-2** — `/memories/` is a RATIH backend over `agent_long_term_memories`, not `StoreBackend`; writes are auto-allowed inside the caller's own scope with append-only versions, quotas and an `audience` rank floor. *(Recommended: approve. The alternative — approval per memory write — is supported by the same design and only changes the gate.)*
6. **Approve D6 and F-10** — every mount reuses `RANK_META` and `visibleContexts()`; the three-level `c_level`/`manager`/`staff` wording is treated as test fixtures. *(Recommended: approve.)*
7. **Approve D7 and F-9** — new `sdlc_artifacts` table for drafts; publish is a staff server action appending to `project_reports`; `project-phase-service.ts` is untouched. *(Recommended: approve.)*
8. **Approve D8, F-6 and F-7** — DB is the runtime source of playbooks; `.agents/skills/<slug>/SKILL.md` is an authoring convention synced by `npm run skills:sync`; no `skills.read_playbook` tool; no `Dockerfile` / `.dockerignore` change; `allowed-tools` and `module` are rejected. *(Recommended: approve.)*
9. **Approve D9 and F-8** — a new `sandbox-worker/` service with structured argv, no shell, no egress, no control-plane secrets, dispatched to an operator-provisioned per-project worker with an ephemeral per-job workspace; on-demand container creation is deferred to an infra CR. *(Recommended: approve.)*
10. **Approve D10** — the `SDLC_*` flag names, exact-`"true"` semantics, defaults and bounds in §4.13. *(Recommended: approve as a set.)*
11. **Approve the CR-2A registry change** — `files.read_range`, `files.glob`, `files.grep`, `files.edit`, the 17→21 inventory, mandatory `expectedHash` on `files.edit`, and the `files.edit` approval preview. *(Recommended: approve as its own CR.)*
12. **Approve the additive schema** — `agent_scratch_files`, `agent_long_term_memories`, `sdlc_artifacts`, and the `skills` columns `slug`, `playbook_markdown`, `recommended_tools`, `sdlc_phases`, `playbook_audience`. *(Recommended: approve; note that §5 lists three tables and five columns beyond the two objects named in the task brief.)*
13. **Name the human security reviewer, second approver, canary owner and staging environment** for each of 2A–2E before Stage 3. *(Required.)*
14. **File the Phase 2 CR issue(s)** — one per sub-CR — before Stage 3. *(Required.)*
15. **Confirm that no production enablement, release or unattended execution is authorized by this plan.** *(Required.)*

---

## Appendix A — Package & API Validation (primary source, retrieved 2026-12-02 UTC)

Source: the exact artifact npm would install — `https://registry.npmjs.org/deepagents/-/deepagents-1.17.1.tgz` (899,111 bytes). Its SHA-512 integrity was recomputed and **matches** `package-lock.json` (`sha512-vfyF2r/CbexofuVWgAGYjngSDeOlEVnQ5FbXp6j/gur/PgS+tEsKiChE6R5+343y6G0NHFOxInhGKQZL6aL6Tg==`). Declarations were read from `package/dist/index.d.ts` and `package/dist/agent-bBv-mZcr.d.ts`; behaviour notes from `package/dist/src-B5QDkjen.js` and `package/dist/langsmith-BOCLhUQF.js`. No claim below comes from memory.

| Symbol / behaviour | Evidence in `deepagents@1.17.1` | Consequence for this plan |
| :--- | :--- | :--- |
| Exports | `CompositeBackend`, `StateBackend`, `StoreBackend`, `FilesystemBackend`, `ContextHubBackend`, `LocalShellBackend`, `BaseSandbox`, `LangSmithSandbox`, `createFilesystemMiddleware`, `createSkillsMiddleware`, `createMemoryMiddleware`, `createAgentMemoryMiddleware` (deprecated), `createDeepAgent`, `createSubAgentMiddleware`, `createAsyncSubAgentMiddleware`, `createSummarizationMiddleware`, `FilesystemPermission`, `PermissionMode`, `BackendProtocolV1/V2`, `SandboxBackendProtocolV1/V2`, `adaptBackendProtocol`, `resolveBackend`, `listSkills`, `parseSkillMetadata`, `filesValue`, `skillsMetadataValue`, `pinnedSkillsValue`, `applyGrepMaxCount`, `normalizeReadPagination`. | The names V2 uses exist as **types/classes**, but none is imported by this repository. |
| `FILESYSTEM_TOOL_NAMES` | `readonly ["ls","read_file","write_file","edit_file","delete","glob","grep","execute"]` | Middleware would register `delete` and `execute`; RATIH never adopts it. |
| `FilesystemPermission` | "Rules are evaluated in declaration order… If no rule matches, access is **allowed** (permissive default)." Paths must be absolute globs without `..` or `~`. | Not an authorization boundary (F-3). |
| `permissions` scope | Applies to `ls`, `read_file`, `write_file`, `edit_file`, `glob`, `grep`. "permissions are not enforced on `execute`… throws a `ConfigurationError` unless `execute` is disabled via `tools`, or the backend is a `CompositeBackend` and every permission path is scoped to a route prefix." | Reinforces "no `execute` on the control-plane composite". |
| `tools` allowlist | "`read_file` must be included in every explicit array"; `execute` is removed when the backend cannot execute. | Recorded for CR-2G only. |
| Eviction / offload | `toolTokenLimitBeforeEvict` default 20,000 tokens (~80 KB); `humanMessageTokenLimitBeforeEvict` default 50,000 tokens (~200 KB); `offloadBinaryContent` writes to `/blobs/<sha256>`; `grepMaxCount` default 1000. | Automatic writes to a backend are another reason not to adopt the middleware now; `/blobs` is denied by the router. |
| `StateBackend` | "Files persist within a conversation thread but not across threads. State is automatically checkpointed after each agent step." Zero-arg mode reads via `PREGEL_READ_KEY` and writes via `__pregel_send`; the runtime constructor is `@deprecated`. | F-1; requires a live LangGraph context and a `files` channel. |
| `StoreBackend` | Requires a `BaseStore` (`store` option or `getLangGraphStore()`). Namespace order: explicit → factory → assistant id from config metadata → legacy runtime `assistantId` → `["filesystem"]`. | F-2; the final fallback is fail-open. |
| `CompositeBackend` | `constructor(defaultBackend, routes: Record<string, AnyBackendProtocol>)`; `resolveBackendForPath` matches on segment boundaries; `execute()` "always delegates to the default backend"; `delete()` fans out across the base backend and mounted routes and "earlier deletions cannot be rolled back". | RATIH's router has no `execute` and no `delete`. |
| `FilesystemBackend` | `{ rootDir, virtualMode, maxFileSizeMb }`; `virtualMode: false` "preserve legacy behavior: absolute paths are allowed as-is"; `grep` "Uses ripgrep if available, falling back to substring search". | Never used in the control plane (host FS, possible child process). |
| `BackendProtocolV2` | `ls`, `read(filePath, offset?, limit?)` (offset 0-indexed, default limit 500), `readRaw`, `write`, `edit(filePath, oldString, newString, replaceAll?)`, `grep(pattern, path?, glob?, maxCount?)`, `glob`, optional `delete`, `uploadFiles`, `downloadFiles`. | The shape RATIH's router mirrors; RATIH's own `read` uses 1-based `startLine`. |
| Skills | `MAX_SKILL_NAME_LENGTH = 64`, `MAX_SKILL_DESCRIPTION_LENGTH = 1024`, `MAX_SKILL_FILE_SIZE = 10485760`. `SkillMetadata.name` must be lowercase alphanumeric + hyphens and "must match the parent directory name"; `allowedTools` is "experimental"; `module` is "Path to a JS/TS entrypoint file for a QuickJS REPL module". `createSkillsMiddleware({ backend, sources, tools })`; sources are backend paths; "Later sources override earlier ones". Skill-tool disclosure "is not a security boundary, since the model can read any `SKILL.md` at any time". `pinnedSkills` appends the full `SKILL.md` as a `HumanMessage`. | §4.10: assignment + audience filtering is the barrier; `allowed-tools` and `module` are rejected; 32,000 characters, not 10 MiB. |
| `listSkills` / `parseSkillMetadata` | `listSkills({ userSkillsDir, projectSkillsDir })` and `parseSkillMetadata(skillMdPath, source)` read the **host** filesystem with `fs.realpathSync` / `readdirSync`; "project skills with the same name as user skills will override them". No `.agents/skills` default exists in the package. | F-7; never called at request time. |
| Memory middleware | `createMemoryMiddleware({ backend, sources, addCacheControl })`; `createAgentMemoryMiddleware` is deprecated because it "uses direct filesystem access". | Deferred (§11). |
| `createDeepAgent` | `REQUIRED_MIDDLEWARE_NAMES` includes `FilesystemMiddleware` and `SubAgentMiddleware` and "cannot be excluded via `excludedMiddleware`"; model defaults to `claude-sonnet-4-5-20250929`; `interruptOn` maps tool names to interrupt configs; `memory: string[]`, `skills: string[]`, `backend`, `store`, `checkpointer`, `subagents`. | F-12; not adopted. |
| Sandbox | `BaseSandbox` implements `ls`, `read`, `grep`, `glob`, `delete` **via `execute()`** using POSIX `find`/`stat`/`awk`/`grep`/`rm -rf`; `execute(command: string)` is a "Full shell command string"; `SandboxErrorCode` = `NOT_INITIALIZED \| ALREADY_INITIALIZED \| COMMAND_TIMEOUT \| COMMAND_FAILED \| FILE_OPERATION_FAILED`; `LangSmithSandbox extends BaseSandbox`. | RATIH's worker takes structured argv and does not claim `SandboxBackendProtocolV2` conformance. |
| Peer dependencies | `langchain ^1.6.4` (present, 1.6.9), `@langchain/core ^1.3.7` (1.5.1), `@langchain/langgraph ^1.6.1` (1.7.6), `@langchain/langgraph-checkpoint ^1.2.0` (1.2.3), `@langchain/langgraph-sdk ^1.9.23 \|\| ^2.0.1` (1.17.0), `langsmith >=0.11.0 <1.0.0` (0.14.2); optional `@langchain/anthropic ^1.5.13` and `@langchain/openai ^1.6.3` are **absent**. | A first runtime import is unvalidated; WP-B0 must prove the type-only path. |

---

## Appendix B — Baseline Command Evidence

```text
$ git rev-parse HEAD
8fb9bc0f3b07f9a5d4bb5242239074889453db1f
$ git branch --show-current
arena/647a5fa9-deep-agent-simulator
$ git status --porcelain
(empty)
$ git rev-list --count HEAD
1
$ node --version && npm --version && python3 --version
v22.22.3
10.9.8
Python 3.11.2
$ docker --version
docker: command not found
$ ls node_modules
(absent)
$ gh issue list --state all --limit 30
7  OPEN    CR: Phase 1B — Minimal Python Sidecar Foundation
5  CLOSED  CR: Phase 1A — Durable DeepAgent Core
$ gh pr list --state all --limit 20
8  docs(cr-7): Phase 1B … Stage 2 Plan & ADR-0003   MERGED
6  docs(cr-5): Phase 1A … Stage 2 Plan & ADR-0002   MERGED
4  docs: record hybrid enterprise SDLC roadmap V2    MERGED
3  Phase 0: tooling foundation and safety controls   MERGED
2  docs(cr): Phase 0 foundation and safety plan      MERGED
1  docs: add … architectural gap analysis            MERGED
$ node -e '<recompute sha512 of deepagents-1.17.1.tgz>'
lock : sha512-vfyF2r/CbexofuVWgAGYjngSDeOlEVnQ5FbXp6j/gur/PgS+tEsKiChE6R5+343y6G0NHFOxInhGKQZL6aL6Tg==
got  : sha512-vfyF2r/CbexofuVWgAGYjngSDeOlEVnQ5FbXp6j/gur/PgS+tEsKiChE6R5+343y6G0NHFOxInhGKQZL6aL6Tg==
match: true
```

No test, build, migration, Docker or sandbox command was run while authoring this plan.
