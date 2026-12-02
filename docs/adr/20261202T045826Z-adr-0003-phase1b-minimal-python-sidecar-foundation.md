# ADR-0003: Phase 1B — Minimal Python DeepAgents Sidecar Foundation

```text
Version:    20261202T045826Z
Status:     draft — awaiting human approval
Supersedes: none
CR Issue:   https://github.com/syukri1981/deep-agent-simulator/issues/7
Baseline:   syukri1981/deep-agent-simulator @ 52a180930601eae338209f1e03ded9ad848ea434 (origin/main)
Plan Doc:   docs/change-requests/20261202T045826Z-cr-phase1b-minimal-python-sidecar-plan.md
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md
```

> **Planning-only artifact.** This ADR records the proposed Phase 1B architecture. It does not authorize implementation, dependency installation, feature-flag changes, production enablement, or any sidecar execution beyond a future, separately approved no-op contract.

---

## 1. Context

V2 selects a hybrid architecture: the existing Next.js/TypeScript application is the enterprise control plane and sole owner of browser/staff/employee sessions, server-resolved principals, the frozen 17-tool registry, approval tokens/CAS, official `tasks`/`project_sprints`, and primary chat/approval checkpoints. A backend Python DeepAgents sidecar is a constrained execution plane.

The repository has no Python packaging, runtime declaration, service contract, or sidecar deployment topology. Phase 1B must establish only the minimum foundation: pinned Python dependencies/runtime, authenticated versioned health/readiness, a bounded no-op execution envelope, request/result validation, trace correlation, strict timeouts, bounded errors, telemetry, isolated deployment, rollback, and restart/contract tests.

The sidecar must not receive `DATABASE_URL`/`TURSO_DATABASE_URL`, control-plane/approval/session secrets, browser cookies, an independent tool registry or approval authority, arbitrary shell/code execution, `SubAgent`/`AsyncSubAgent`, coding/verification workers, or production enablement.

## 2. Decision

Adopt the following Phase 1B architecture, subject to human approval:

1. **Runtime and packaging (Option P1):** CPython **3.12.x only** (`>=3.12,<3.13`), a `pyproject.toml`, and hash-pinned `requirements.lock` / `requirements-dev.lock` generated with `pip-tools==7.7.0`. `deepagents==0.7.44` and its resolved dependency closure are installed and import-probed in CI but never imported by the request path and never given provider credentials. No agent, graph, tool, backend, sub-agent, or model call is constructed.
2. **Service identity:** `deepagent-sidecar` `0.1.0`, contract `sidecar.v1`, URL major `/v1`. `GET /v1/health`, `GET /v1/ready`, and `POST /v1/execute` are the entire surface; FastAPI docs/OpenAPI are disabled.
3. **Authentication (Option A):** dedicated HMAC-SHA256 signed requests over a private `internal: true` compose network. The signature binds method, path, contract version, request id, agent id, idempotency key, timestamp, nonce, and raw-body SHA-256. A keyring with an active key id supports overlap rotation and revocation. The sidecar has no published port and no public egress. Static bearer auth is rejected; mTLS is deferred as compatible hardening.
4. **Subordinate principal:** the control plane signs `agentId=0` (`service:ratih-control-plane`) or a positive server-resolved bot id. The sidecar treats this only as a telemetry/binding assertion, never as rank, approval, or tool authority. Browser cookies, sessions, MCP tokens, approval tokens, and forwarded-identity headers are rejected.
5. **Execution envelope:** `operation` is the literal `noop`. Strict Pydantic (`extra="forbid"`) validates bounded payloads; payloads are hashed, never echoed, and no mutation/I/O occurs. Any other operation is rejected. In-memory `(agentId, idempotencyKey)` deduplication returns the original result for identical retries and `409` for a different body; restart resets the cache, which is safe only because the operation is non-mutating.
6. **Result authenticity:** responses are signed over the exact body bytes with `sidecar-response-v1` context. The control plane verifies body hash, HMAC, schema, request id, request hash, trace id, contract version, and principal before accepting a result.
7. **Timeouts/failures:** control-plane connect cap 500 ms, overall default 2000 ms (hard max 5000), sidecar deadline default 1000 ms (hard max 5000), 16 KiB request cap, 8 KiB error/response caps, bounded concurrency and graceful shutdown. No automatic retries and no fallback execution. Sidecar unavailability is a typed control-plane error.
8. **Telemetry:** bounded stdout JSON with `requestId`, W3C `traceId`/span, principal, operation, latency, status, error category, sizes, and hashes; no bodies, secrets, cookies, or stack traces. The control plane logs matching `sidecar.client.*` events. No new table and no synthetic `ai_calls` rows in Phase 1B.
9. **Deployment:** a separate non-root, read-only `sidecar/Dockerfile`; compose `sidecar` profile; `internal: true` network; no volumes, no `env_file`, no Docker socket, no host mounts, dropped capabilities, `no-new-privileges`, tmpfs `/tmp`, pids/memory/CPU limits, and bounded logs. The sidecar receives only `SIDECAR_*` configuration and its dedicated keyring.
10. **Default-off flags:** `DEEPAGENT_SIDECAR_ENABLED=false` (exact `"true"` enables the server-only client) and `SIDECAR_ENABLED=false` (exact `"true"` enables execution). Existing `TOOL_*`, `DEEPAGENT_CORE_ENABLED`, MCP, approval, and session semantics are unchanged.

## 3. Options Considered

| Option | Strengths | Weaknesses / what it gives up | Decision |
| :--- | :--- | :--- | :--- |
| **A. HMAC-signed requests + private internal network** | Per-request integrity, replay resistance, principal binding, key-id rotation/revocation, fits existing HMAC operations, no CA required. | No workload certificate identity or channel encryption beyond the isolated network; a key holder can mint requests until revoked. | **Recommended.** Smallest control satisfying the contract; mTLS can be layered later. |
| **B. mTLS + network-isolated container** | Strong cryptographic workload identity and channel security; certificate lifecycle. | Requires CA, issuance, distribution, renewal, revocation, and local-dev UX that the repo does not have; subordinate principal still needs an application claim. | Deferred as future hardening/environment overlay. |
| **C. Static shared bearer + network isolation** | Simplest to implement. | No per-request integrity, principal binding, or replay defense; one shared secret for every caller. | Rejected as insufficient. |
| **P1. Pin/import-probe DeepAgents** | Proves the selected dependency set on the supported runtime; honest foundation. | Larger reviewed transitive surface. | **Recommended.** Request path remains inert. |
| **P2. Defer DeepAgents installation** | Smaller initial image. | Defers the riskiest dependency validation and does not prove a DeepAgents foundation. | Rejected. |

## 4. Package & API Validation (primary sources, retrieved 2026-12-02 UTC)

| Package | Pin | Runtime | Evidence |
| :--- | :--- | :--- | :--- |
| `deepagents` | `0.7.44` | `>=3.11,<4.0` | `https://pypi.org/pypi/deepagents/0.7.44/json` · `langchain-ai/deepagents@f1137c03442eee73c72fe66687eabc786e880653` (`release(deepagents): 0.7.44 (#8080)`, tag `deepagents==0.7.44`) |
| `langgraph` | `1.2.25` | `>=3.10` | `https://pypi.org/pypi/langgraph/1.2.25/json` · `langchain-ai/langgraph@c8a9bdda08070810f3f138f7d8f86236adc9a3bd` |
| `langchain-core` | `1.8.5` | `>=3.11,<4.0` | `https://pypi.org/pypi/langchain-core/1.8.5/json` · `langchain-ai/langchain@a2d98c255a705e577019bd7b747c5073747e25b5` |
| `langchain` | `1.5.2` | `>=3.11,<4.0` | `https://pypi.org/pypi/langchain/1.5.2/json` (required by `deepagents>=1.5.2,<2`) |
| `fastapi` | `0.165.0` | `>=3.11` | `https://pypi.org/pypi/fastapi/0.165.0/json` · `fastapi/fastapi@05e6df7e906c3decba377c37548019973f40bf15` |
| `uvicorn` | `0.55.0` | `>=3.11` | `https://pypi.org/pypi/uvicorn/0.55.0/json` · `encode/uvicorn@f06b3933e0b3c9a100b950bb009d13431f007727` |
| `pydantic` | `2.14.4` | `>=3.10` | `https://pypi.org/pypi/pydantic/2.14.4/json` · `pydantic/pydantic@0368eb86897729bd72417db53fb83a3ce952201d` (requires `pydantic-core==2.50.5`) |
| `pytest` / `httpx` / `pip-tools` / `ruff` (dev) | `9.2.0` / `0.29.0` / `7.7.0` / `0.17.6` | `>=3.10` / `>=3.10` / `>=3.10` / `>=3.7` | `https://pypi.org/pypi/pytest/9.2.0/json` · `https://pypi.org/pypi/httpx/0.29.0/json` · `https://pypi.org/pypi/pip-tools/7.7.0/json` · `https://pypi.org/pypi/ruff/0.17.6/json` |

The runtime intersection is `>=3.11,<4.0`; Phase 1B narrows support to CPython 3.12.x so CI and the lock have one authoritative interpreter. The lockfile, not this table, is the authoritative full transitive inventory.

## 5. Consequences

### Positive

- Proves the hybrid topology with a small, auditable trust boundary and no real execution authority.
- Preserves every control-plane invariant: 17 tools, existing sessions/principals, approval token/hash/TTL/CAS, single tool execution, governance ledgers, and deterministic no-key fallback.
- Provides a versioned, testable contract with request integrity, replay resistance, result authenticity, bounded errors/timeouts, and correlated telemetry.
- Default-off flags, an inactive compose profile, no published port, and no database objects make rollback immediate and data-free.

### Negative / Trade-offs

- Adds a new service, a substantial transitive Python dependency tree, a signing-key lifecycle, and Docker/Compose CI surface.
- HMAC over an isolated private network does not provide certificate-based workload identity or transport encryption; mTLS remains future work.
- In-memory idempotency is explicitly not durable and is safe only for `noop`.
- Logs-only telemetry is not a durable query surface; a future telemetry store needs its own CR.
- Requires two human approvals and mandatory human security review before implementation.

### Reversibility

- **Immediate:** set `DEEPAGENT_SIDECAR_ENABLED=false` / `SIDECAR_ENABLED=false`; the client performs no network calls and the sidecar refuses execution.
- **Deployment:** stop/remove the `sidecar` profile service and network; no volumes or database migrations exist.
- **Credentials:** remove/replace the dedicated keyring to revoke outstanding requests; no other secret is shared.
- **Code:** revert the WP commits; no existing runtime path depends on the sidecar while the flags are off.

## 6. Verification Summary (normative, not yet executed)

- Node 20/22: `npm ci --ignore-scripts`, typecheck, lint, test, build; 17-tool and env-example invariants.
- Python 3.12: hash-enforced install, import probe, pytest, ruff, compileall; lockfile reproducibility.
- Contract: auth/replay/body-tamper/cookie rejection, schema bounds, 404/405/413/422/426/503/504, signed-result verification, idempotency replay/conflict, additive-response compatibility.
- Failure: server/client timeout, connect failure, no retry, flag-off zero network activity, sidecar stop/restart recovery, post-restart no-op safety.
- Topology: no published port, no public egress, no DB/control-plane secrets, non-root, read-only root, resource/log limits, correlated redacted logs.
- Evidence is attached to the implementation PR; Docker is unavailable in this planning sandbox, so no Docker result is claimed here.

## 7. Human Approval Required

The plan document §11 is authoritative. In particular: Option A auth, Option P1 packaging, exact pins/runtime, `sidecar.v1` no-op-only scope, new default-off flags/env names, compose topology, logs-only telemetry, QA/CI additions, named security reviewer/second approver/canary owner. **No production enablement is approved by this ADR.**