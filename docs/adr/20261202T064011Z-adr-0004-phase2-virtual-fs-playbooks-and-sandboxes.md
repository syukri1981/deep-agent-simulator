# ADR-0004: Phase 2 — Virtual FS, Playbooks & Sandboxes

```text
Version:    20261202T064011Z
Status:     draft — awaiting human approval
Supersedes: none
CR Issue:   none yet — one issue per sub-CR before Stage 3
Baseline:   syukri1981/deep-agent-simulator @ 8fb9bc0f3b07f9a5d4bb5242239074889453db1f (main)
Plan Doc:   docs/change-requests/20261202T064011Z-cr-phase2-virtual-fs-playbooks-and-sandboxes-plan.md
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md
```

> **Planning-only artifact.** This ADR records the proposed Phase 2 architecture. It does not authorize implementation, dependency installation, migrations, feature-flag changes, container changes, production enablement, or any model-reachable capability.

---

## 1. Context

V2 assigns Phase 2 four deliverables: a `CompositeBackend`-style virtual filesystem over `/scratch`, `/memories`, `/contexts`, `/artifacts` and `/toolspace`; bounded file tools (`files.grep`, `files.glob`, `files.read_range`, `files.edit`); progressive-disclosure `SKILL.md` playbooks; and isolated container sandboxes. V2 also requires that no tool be added by implication, that the frozen 17-tool registry change only through its own CR, and that toolspace confinement and guarded HTTP remain invariants.

Inspection of the tree at `8fb9bc0` shows that the V2 wording cannot be implemented literally in three places:

1. `StateBackend` needs a live LangGraph execution context and a `files` state channel; the merged Phase 1A graph is a dormant single-node stub, `enqueueContinuation()` has no caller, and `chat-loop.ts` is unwired. State-backed files are also checkpointed, so "ephemeral" is inaccurate.
2. `StoreBackend` requires a LangGraph `BaseStore`; a Drizzle table is not one, and its namespace resolution falls back to `["filesystem"]`.
3. Nothing in the repository can create containers, and the app container must not hold a Docker socket.

`deepagents@1.17.1` is installed but imported by no file; its permission model is permissive by default and is not enforced on `execute`; `createDeepAgent` cannot exclude `FilesystemMiddleware` or `SubAgentMiddleware` and would add `task`, `delete` and `execute` by implication. `BaseSandbox` implements file operations through shell strings.

## 2. Decision

Subject to human approval, Phase 2 adopts the following architecture:

1. **RATIH-local composite backend (D1).** `src/lib/sdlc-harness/composite-backend.ts` is a server-only router with a deny-all default and six prefix mounts matched on path-segment boundaries. It mirrors the `BackendProtocolV2` result shapes through a **type-only** `deepagents` import (or a local mirror if the loader rejects it) and has **no runtime dependency** on `deepagents`. No `createDeepAgent`, no DeepAgents middleware, no `FilesystemBackend`, `LocalShellBackend`, `LangSmithSandbox` or `ContextHubBackend` in the control plane. The router implements no `execute` and no `delete`.
2. **Internal capability, not a governed tool (D2).** The virtual FS is an internal server-only API with an operator harness (`npm run qa:vfs`). No `vfs.*` or `skills.*` name enters `src/lib/tooling/registry.ts`, and tests assert their absence, mirroring the Phase 1A `write_todos` classification. Model binding is a separate, deferred CR (2G) that must choose between completing the Phase 1A chat wiring and a registry/policy CR.
3. **`/toolspace/` is read-class only (D3).** Reads reuse the adapter's `parsePath` / `inspectPath` confinement and require `TOOL_FILES_ENABLED === "1"` and `toolRoot === TOOLSPACE_ROOT`. `write`, `edit` and `delete` are refused inline; the governed `files.*` tools remain the only mutation path, with their existing CAS approval.
4. **`/scratch/` is table-backed (D4).** A new `agent_scratch_files` table keyed by `(thread_id, principal_id, path)` with per-file, per-thread and path-count caps and a TTL. It is never copied into checkpoints, `chat_messages` or `deepagent_offloads`.
5. **`/memories/` is a RATIH backend over a new append-only table (D5).** `agent_long_term_memories` stores versioned rows with an explicit `scope_type` / `scope_key` and an `audience` rank floor; reads apply the same `RANK_META` predicate as `visibleContexts()` and require project membership for project scopes. Writes are auto-allowed inside the caller's own scope, append a version, are redacted, and fail closed on quota. `StoreBackend` is not used.
6. **`/contexts/` reuses `visibleContexts()` verbatim (D6).** Read-only; non-visible ids return `not_found`; no write path.
7. **`/artifacts/` uses a new versioned table (D7).** `sdlc_artifacts` holds drafts; publishing is a staff server action (`requireStaffAccess()`) that appends one `project_reports` row and one `project_activity` row. No model-reachable publish path exists, and `writeProjectPhaseStatus` is unchanged.
8. **Playbooks live in the database; bundles are an authoring convention (D8).** Additive `skills` columns (`slug`, `playbook_markdown`, `recommended_tools`, `sdlc_phases`, `playbook_audience`); `.agents/skills/<slug>/SKILL.md` is validated and synced by `npm run skills:sync`; the prompt carries only compact frontmatter plus a pointer; disclosure is limited to assigned skills whose audience is visible. `allowed-tools`, `metadata.include_tools` and `module` are rejected; the cap is 32,000 characters, not the library's 10 MiB. No `Dockerfile` or `.dockerignore` change.
9. **A separate sandbox worker with structured argv (D9).** A new `sandbox-worker/` service (CPython 3.12, contract `sandbox.v1`, its own keyring) accepts `{ executable, args[], cwd }` with no shell string and no `env` field, enforces an intersected command allowlist, bounds output and artifacts, kills the process group on timeout or cancel, removes the per-job workspace before signing, and has no published port, no volume, no Docker socket, no host mount, no egress and no control-plane, database, provider, approval, session or MCP secret. The control plane gains a server-only client and **no** container-creation privilege; on-demand provisioning is deferred to an infra CR. The Phase 1B sidecar stays `noop`-only.
10. **Default-off, exact-literal `SDLC_*` gates (D10).** One master gate plus one gate per subsystem, with bounded numeric configuration. No existing `TOOL_*`, `DEEPAGENT_*` or `SIDECAR_*` name is redefined or reused.
11. **One registry CR, explicitly (CR-2A).** `files.read_range`, `files.glob`, `files.grep` and `files.edit` are added to `files.ts` and therefore to the manifest (17 → 21), with a versioned inventory, amended invariant tests, a mandatory `expectedHash` on `files.edit`, and a bounded `files.edit` approval preview. No other Phase 2 capability is registered.
12. **Six sub-CRs, each with its own approval.** 2A registry · 2B virtual-FS core · 2C memories and artifacts · 2D skills · 2E sandbox · 2F CI/docs/evidence; 2G model binding is deferred. Additive-only migrations; no hand-written SQL; no destructive rollback.

## 3. Options Considered

| Decision | Chosen | Rejected alternatives | Why |
| :--- | :--- | :--- | :--- |
| D1 backend | RATIH-local router, type-only `deepagents` types | `createDeepAgent` + middleware; middleware inside the existing `StateGraph` | `task`, `delete` and `execute` by implication; permissive permissions; first unvalidated runtime import; Phase 3 leakage. |
| D2 surface | Internal API + operator harness; binding deferred | `vfs.*` registry tools; bind to the dormant graph now | Auto-allowed scratch conflicts with the approval table; the graph is not in the chat path. |
| D3 `/toolspace/` | Read-class inline; mutations via governed tools | Backend submits an orchestrator request and interrupts; direct adapter call | Needs graph interrupt plumbing that does not exist; direct call bypasses approval. |
| D4 `/scratch/` | Table with caps and TTL | `StateBackend`; in-process `Map` | No live graph or `files` channel; `Map` breaks durable resume. |
| D5 `/memories/` | RATIH backend, append-only versions | `BaseStore` adapter under `StoreBackend`; approval per write | `BaseStore` semantics unproven over Drizzle; fail-open namespace; per-write approval recreates the friction V2 removes. |
| D7 `/artifacts/` | New table + staff publish action | Columns on `project_reports`; `db.artifacts.publish` tool | Changes an existing table's meaning; adds a registry entry. |
| D8 skills | DB runtime truth + sync command | Read bundles at request time; copy bundles into the image | Bundles are excluded from the image; host reads in a read-only control plane; sensitive-path changes. |
| D9 sandbox | New worker, operator-provisioned, per-job workspace | Provisioner service now; extend the sidecar; `LangSmithSandbox`; `LocalShellBackend` | New privileged component; breaks the sidecar's inert contract and CI gate; hosted egress and credentials; host shell. |

## 4. Consequences

### Positive

- Every Phase 0/1 invariant is preserved by construction: the registry changes only in CR-2A, approvals and sessions are untouched, toolspace confinement and guarded HTTP are reused rather than re-implemented, and the execution plane gains no database or control-plane authority.
- The authorization model is deny-by-default and testable without a model, a container or a provider key.
- Each subsystem is independently disable-able, and rollback is flag-off plus revert with no data rollback.
- The deviations from V2 are explicit, evidenced and reversible; the interfaces keep a later `StateBackend`, `StoreBackend` or DeepAgents-middleware adoption possible without redesign.

### Negative / Trade-offs

- No model can use the virtual FS, the playbooks' full text or the sandbox until CR-2G; Phase 2 delivers capability plus evidence, not model access.
- Three new tables and five new columns are added beyond the two objects named in the task brief.
- `/scratch/` is durable until its TTL, not truly ephemeral.
- `/memories/` writes are auto-allowed inside the caller's scope; this is a deliberate policy choice that trades per-write approval for practicality and is mitigated by scope, rank floor, quotas, redaction and an append-only trail.
- The first slice's "ephemeral per-project worker" is operator-provisioned; true on-demand creation needs a provisioner whose trust boundary is not yet defined.
- The worker does not conform to `SandboxBackendProtocolV2`; an adapter would have to translate and re-validate.
- A type-only `deepagents` import must still be proven under the app loader (WP-B0).

### Reversibility

- **Immediate:** set the affected `SDLC_*` flag to `false`; the subsystem performs no database, filesystem or network call.
- **Registry:** `TOOL_FILES_ENABLED=0` hides the four new tools; reverting CR-2A restores the 17-tool manifest.
- **Sandbox:** stop the `sandbox` profile, remove its network, revoke its keyring.
- **Database:** new tables and nullable columns remain and are unreferenced while flags are off; dropping them is a later CR.
- **Code:** revert the sub-CR commits; no existing runtime path depends on Phase 2 while the flags are off.

## 5. Verification Summary (normative, not yet executed)

- Node 20/22 `typecheck`, `lint`, `test`, `build`, scratch migration and `radof-tool health --json`; `env-example` and loader probes; the 21-tool inventory after CR-2A.
- Virtual FS: flag-off zero-I/O, prefix routing, the full traversal table, byte and count caps, optimistic-concurrency conflicts, rank isolation across `c_level` / `manager` / `staff` fixtures on the real ladder, `/toolspace/` read confinement and inline-mutation refusal, absence of `execute` / `delete`, absence from the registry.
- Memories and artifacts: append-only versions, scope and rank predicates, quota errors, redaction canary, staff-only publish with exactly one `project_reports` row.
- Skills: migration additivity, deterministic slug backfill, prompt stability with the flag off, disclosure filtering, frontmatter rejection set, sync conflicts, no request-time host read.
- Sandbox: flag-off zero network, allowlist and project gating, no-shell and no-env enforcement, auth/replay/tamper/cookie rejection, output and artifact caps, timeout and idempotent cancel with workspace cleanup, container isolation assertions, **tested** egress denial (TCP, DNS, link-local, database port), env and log scans, no auto-retry, sidecar unchanged.
- Schema forward/backward and no-key behaviour; evidence pack per sub-CR.

> The authoring sandbox has no Docker CLI, no `node_modules` and Python 3.11. No Docker, Compose, sandbox, test or build result is claimed by this ADR.

## 6. Human Approval Required

The plan document §12 is authoritative. In particular: D1–D10, the CR-2A registry change and its 17→21 inventory, the additive schema (three tables, five `skills` columns), the sandbox topology and its deferred provisioner, the new `SDLC_*` flag names and bounds, the named security reviewer / second approver / canary owner / staging environment for each sub-CR, and the filing of one CR issue per sub-CR. **No production enablement is approved by this ADR.**
