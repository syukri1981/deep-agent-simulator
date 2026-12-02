# Stage 2 Execution Plan: Phase 1B — Minimal Python Sidecar Foundation

```text
Version:    20261202T045826Z
Status:     draft — awaiting human approval
Supersedes: none
CR Issue:   https://github.com/syukri1981/deep-agent-simulator/issues/7
ADR:        docs/adr/20261202T045826Z-adr-0003-phase1b-minimal-python-sidecar-foundation.md
Baseline:   syukri1981/deep-agent-simulator @ 52a180930601eae338209f1e03ded9ad848ea434 (origin/main)
Branch:     arena/d6f3e269-deep-agent-simulator
V2 Ref:     docs/20261202-Multi-Agent-Enterprise-SDLC-Harnes--Architectural-Gap-Analysis-V2.md
```

> **Planning-only artifact.** This document defines the Stage 2 execution plan for Phase 1B. No application code, Python package installation, dependency lockfile, Dockerfile, compose service, environment file, CI workflow, feature flag, database object, or production setting is created or changed by this plan. Implementation awaits explicit human plan approval and mandatory human security review.

---

## 1. Problem Statement, Baseline Evidence, Bounded Contexts, Classification & Non-Goals

### 1.1 Problem Statement

V2 selects a hybrid architecture: Next.js/TypeScript is the enterprise control plane and Python DeepAgents is a constrained execution plane. The repository currently has no Python packaging, supported-runtime declaration, service contract, or deployment topology for that sidecar. Without a separately approved Phase 1B foundation, any future sidecar work would risk inventing an unreviewed trust boundary (shared database credentials, browser-cookie forwarding, ad-hoc bearer secrets, public ports, or an implicit tool/approval authority).

Phase 1B must prove only the smallest useful foundation: a pinned Python runtime and dependency set, an authenticated and versioned health/readiness contract, a bounded **no-op** execution envelope, correlation/telemetry, strict timeouts and errors, an isolated compose topology, and restart/contract/rollback evidence. It must not execute real work.

### 1.2 Baseline Evidence (inspected 2026-12-02 UTC)

- `git fetch origin main`; `git rev-parse origin/main` = `52a180930601eae338209f1e03ded9ad848ea434`; `git rev-parse HEAD` is identical; `git status --porcelain` is empty; `git diff --check` passes. No branch was created, renamed, or switched.
- Current branch is `arena/d6f3e269-deep-agent-simulator`, assigned to this session.
- `package.json` declares `engines.node >= 20.18.1`, `next@^16.4.6`, `react@19.2.6`, `deepagents@^1.17.1`, `@langchain/langgraph@^1.7.6`, `@langchain/core@^1.5.1`, `@libsql/client@^0.18.0`, `drizzle-orm@^1.0.0-rc.5`, `zod@^4.6.7`, and `undici@7.30.2`.
- `src/lib/tooling/registry.ts` exports an `Object.freeze([...])` manifest of exactly **17** external callable tools; `tests/deepagent-core.test.mjs` asserts the invariant and the absence of `write_todos`.
- Phase 1A code exists under `src/lib/tooling/deepagent/` and is gated by `process.env.DEEPAGENT_CORE_ENABLED === "true"` (`src/lib/tooling/deepagent/graph.ts`). The existing `TOOL_*` flags use exact `"1"` semantics. Phase 1B must not redefine either literal gate.
- Existing machine identity for MCP is an HMAC-signed bot-bound bearer (`src/lib/tooling/mcp-token.ts`, `mcp-auth.ts`) verified against a current non-retired `agents` row; `MCP_AUTH_SECRET` rotation revokes all tokens. The sidecar must use a **separate** keyring and must not reuse this secret or accept browser sessions.
- `src/lib/tooling/http-egress.ts` already provides DNS-pinned, manually redirected, timeout-bounded egress for the `http.*` tools. The sidecar client is a separate, operator-configured internal origin; it must not weaken `TOOL_HTTP_ALLOW_PRIVATE`, `http-egress.ts`, or `net-guard.ts`.
- `compose.yaml` currently defines only `app` (published port 3000) and a `dev`-profile Mailpit. There is no sidecar service, no explicit network, and no Docker socket mount. `Dockerfile` is a three-stage `node:20-alpine` build running as non-root `radof` with `no-new-privileges`, `cap_drop: ALL`, read-only root, and tmpfs `/tmp`.
- `.github/workflows/ci.yml` runs `verify (20)` and `verify (22)` with `npm ci --ignore-scripts`, typecheck, lint, test, build, scratch migration, and `radof-tool health --json`.
- `find` found no `pyproject.toml`, `requirements*.txt`, `Pipfile`, `setup.py`, or Python sidecar tree. The only Python file is the unrelated `tests/product-delivery-swarm-sql.test.py`.
- This planning sandbox has CPython 3.11.2 but **no `docker` CLI**. Docker/Compose verification is therefore specified for CI or a human operator with Docker; it was not executed while authoring this plan.

### 1.3 Bounded Contexts Touched (planned)

Per `docs/agentic-change-request-workflow.md` §1 (P6):

- **Primary:** `infra` — Python packaging, Dockerfile, compose topology/network, CI, env documentation.
- **Secondary:** `tool-harness` — a server-only sidecar client/contract under `src/lib/tooling/sidecar/`; no registry, policy, approval, or orchestrator change.
- **Secondary:** `audit` — bounded structured sidecar request/trace/latency/status telemetry; no governance-ledger or `ai_calls` semantic change.
- **Not touched:** `chat/knowledge`, `delivery/SDLC`, `finance`, `identity`, `notifications`, `verification` runtime behavior.

### 1.4 CR Classification

- **Size:** **XL** — new service, new Python dependency tree, new service-auth boundary, new Dockerfile/compose surface.
- **Risk:** **High** — introduces a new network-reachable service and signing keys.
- **Mandatory gates:** written ADR, explicit human plan approval, **two human approvals**, and mandatory human security review per `docs/agentic-change-request-workflow.md` §4–5 (sensitive paths include `Dockerfile`, `compose.yaml`, `.env.example`, and dependency additions).

### 1.5 Explicit Non-Goals (Phase 1B)

- No direct primary database access and no `DATABASE_URL`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, or `DATABASE_AUTH_TOKEN` in the sidecar environment.
- No control-plane, approval, session, cookie, CSRF, MCP, provider, or encryption secrets in the sidecar. Only the dedicated sidecar auth keyring and non-secret sidecar config are permitted.
- No browser cookie, staff session, employee session, or client-supplied principal acceptance. No CORS surface and no public/published port.
- No independent tool registry, approval authority, policy engine, official `tasks`/`project_sprints` mutation, or primary chat/checkpoint ownership.
- No arbitrary shell/code execution, `execute` operation, host mounts, target-repository credentials, coding/verification workers, `SubAgent`, `AsyncSubAgent`, or multi-agent fan-out.
- No real tool execution and no named read-only/governed business call. The only execution operation is `noop`.
- No production enablement, unattended/background execution, release, auto-merge, or production data migration.
- No new database tables, migrations, npm dependencies, or changes to the frozen 17-tool manifest.

---

## 2. Options Considered, Recommendation, Trade-offs & Reversibility

### 2.1 Service Authentication & Deployment Trust Boundary

| Dimension | **Option A — HMAC-signed service requests + private internal network (Recommended)** | Option B — Mutual TLS + network-isolated container | Option C — Static shared bearer token + network isolation |
| :--- | :--- | :--- | :--- |
| Caller authentication | Per-request HMAC-SHA256 over method, path, contract version, request id, agent id, idempotency key, timestamp, nonce, and raw-body SHA-256; key id selects a dedicated keyring entry. | X.509 client certificate validation; identity is the certificate subject/SPIFFE-like name. | Single `Authorization: Bearer <secret>` compared in constant time. |
| Replay resistance | Timestamp ±60 s, nonce cache, body hash, request id, and idempotency key. | TLS channel binding plus application request id; still needs replay/idempotency semantics. | None beyond transport; a captured bearer is replayable until rotation. |
| Principal binding | Signed `agentId` claim (`0` = control-plane service, positive = subordinate bot) bound into the canonical string; sidecar treats it as a control-plane assertion, not authority. | Certificate identifies the control plane; subordinate principal still needs a signed application claim. | No per-request principal binding unless a second token format is invented. |
| Rotation / revocation | Keyring with active key id; add new key, switch active id, remove old key. Removing a key revokes it; replacing the keyring revokes all outstanding requests. | Issue/renew/revoke certificates; strongest identity lifecycle but needs CA, distribution, and expiry monitoring. | Rotate one shared secret; no overlapping-key identity and every holder is revoked together. |
| Operational fit | Reuses the repository's existing HMAC operational pattern (`mcp-token.ts`) without reusing `MCP_AUTH_SECRET`; works with `docker compose` and a Python stdlib healthcheck signer. | Requires certificate generation, secure distribution, trust-store configuration, local-dev UX, and renewal runbooks that do not exist in this repository. | Simple, but cannot satisfy the required principal binding, replay defense, or per-key rotation by itself. |
| Network requirement | Still requires the private `internal: true` compose network, no published port, and no egress. HMAC is not a substitute for network isolation. | Also requires private networking; mTLS is not a substitute for egress denial. | Same private network requirement; bearer secrecy is the only application control. |
| What it gives up | No cryptographic workload identity or channel encryption beyond the isolated Docker network; a keyring holder can mint requests until revoked. | Higher implementation and operational complexity; slower local iteration; certificate tooling becomes a Phase 1B deliverable. | Per-request integrity, principal binding, and bounded replay resistance. |
| Reversibility | High: flag off, stop the profile, remove the keyring; the contract can later require mTLS without changing the envelope. | Medium: certificate infrastructure remains after the sidecar is disabled unless separately removed. | High, but migration to a real contract is a breaking auth change. |

**Recommendation: Option A**, combined with the network and container controls in §4.8. It is the smallest control that satisfies authentication, rotation/revocation, request integrity, replay resistance, and subordinate-principal binding while matching existing repository operations. Option C is rejected as insufficient. Option B remains a documented future hardening step (or an environment-specific overlay) and can be added without changing the versioned envelope.

### 2.2 Packaging / Runtime Options

| Dimension | **Option P1 — Pin and import-probe `deepagents` (Recommended)** | Option P2 — Service-only image; defer `deepagents` |
| :--- | :--- | :--- |
| Foundation honesty | Proves the selected Python DeepAgents dependency set resolves and imports on the supported runtime while never constructing an agent, graph, tool, backend, or sub-agent. | Proves only FastAPI/Pydantic; the first real DeepAgents import would be an unverified future step. |
| Supply-chain surface | Larger transitive tree (`langchain`, provider SDKs, `langgraph`, etc.), all pinned with hashes in a lockfile and reviewed. | Smaller image, but creates a false sense of minimality and defers the riskiest dependency validation. |
| Runtime behavior | `deepagents` is imported only by a build-time/CI probe, not by the request path. No model provider key is present, so no provider call is possible. | No DeepAgents code present at all. |
| Reversibility | Remove the import probe and dependency pins in a later CR; no runtime state. | Adding DeepAgents later is a new dependency/security review. |

**Recommendation: Option P1.** The sidecar is a *DeepAgents* foundation, so the exact candidate set must be proven now, but it must remain inert.

---

## 3. Current-State Evidence & Touch-Map (planned only)

| File / Area | Current State (Evidence) | Planned Phase 1B Change |
| :--- | :--- | :--- |
| `sidecar/pyproject.toml` | Does not exist. | Project metadata, `requires-python = ">=3.12,<3.13"`, direct pins, optional dev/test pins. |
| `sidecar/requirements.lock` | Does not exist. | Hash-pinned transitive runtime lock generated with pinned `pip-tools==7.7.0`; installed with `pip install --require-hashes`. |
| `sidecar/requirements-dev.lock` | Does not exist. | Hash-pinned test/lint tooling (`pytest`, `httpx`, `ruff`, `pip-tools`). |
| `sidecar/Dockerfile`, `sidecar/.dockerignore` | Do not exist. | Multi-stage CPython 3.12 slim image, non-root uid/gid, no shell entrypoint, no secrets, `HEALTHCHECK` via `python -m app.healthcheck`. Base image digest recorded at implementation. |
| `sidecar/app/*.py` | Do not exist. | `main.py`, `config.py`, `auth.py`, `schemas.py`, `contract.py`, `idempotency.py`, `telemetry.py`, `healthcheck.py`; FastAPI app with docs/OpenAPI disabled and only `/v1/health`, `/v1/ready`, `/v1/execute`. |
| `sidecar/tests/*.py` | Do not exist. | Stdlib/pytest unit and ASGI/live-server tests for auth, schema, idempotency, timeout, errors, telemetry redaction, and no-op purity. |
| `sidecar/README.md` | Does not exist. | Operator runbook: config, key generation/rotation/revocation, local start, logs, health, rollback, contract compatibility. |
| `compose.yaml` | Only `app` + `dev` Mailpit; no explicit network. | Add `deepagent-sidecar` under `profiles: ["sidecar"]`, `internal: true` network, no `ports`, no volumes, no `env_file`, read-only root, tmpfs, `cap_drop: ALL`, `no-new-privileges`, resource/log limits, healthcheck. Attach `app` to the internal network and pass only the sidecar client config. |
| `Dockerfile` | Copies selected MCP scripts only. | Copy `scripts/qa-sidecar-noop.mjs` into the runtime image so the control-plane→sidecar smoke can run via `docker compose exec app`. No other runtime change. |
| `.env.example` | No sidecar variables. | Document every literal `process.env` read (`DEEPAGENT_SIDECAR_*`) and sidecar-only variables; placeholders only, no real secrets. |
| `.gitignore` | Node/Next artifacts only. | Add `.venv/`, `__pycache__/`, `*.py[cod]`, `.pytest_cache/`, `.ruff_cache/`, `sidecar/.coverage`. |
| `.github/workflows/ci.yml` | Node 20/22 only. | Keep existing `verify` matrix; add a Python 3.12 sidecar test job and a Docker/Compose contract/restart job. No deployment step. |
| `src/lib/tooling/sidecar/flags.ts` | Does not exist. | `DEEPAGENT_SIDECAR_ENABLED === "true"` (default off) and bounded config parsing. |
| `src/lib/tooling/sidecar/contracts.ts` | Does not exist. | Zod request/result/error schemas, contract version constants, deterministic request hashing and response verification helpers. |
| `src/lib/tooling/sidecar/client.ts` | Does not exist. | `import "server-only"`; signed `fetch` to the single configured origin, `redirect: "manual"`, connect/overall timeout, response signature/schema verification, typed errors; never accepts browser input or a browser principal. |
| `scripts/qa-sidecar-noop.mjs` + `package.json` script | Do not exist. | `npm run qa:sidecar-noop` operator/CI probe; exits non-zero on auth/contract/timeout failure. |
| `tests/sidecar-*.test.mjs` | Do not exist. | Node tests for flag default-off, config bounds, canonical signing, response authenticity, schema forward/backward behavior, timeout/abort, no-retry behavior, and 17-tool/registry invariants. |
| `README.md`, `src/components/guide/diagrams.ts` | No sidecar topology. | Document default-off topology and trust boundary in the same implementation PR. |
| `src/lib/tooling/registry.ts`, `src/db/schema.ts`, `src/proxy.ts`, approval/session/MCP modules | 17 tools; approvals/sessions/MCP are control-plane owned. | **No change.** Explicitly out of scope. |

### 3.1 Planned Flags and Configuration

All flags default off. A flag that is off has no network side effects.

| Variable | Side | Default | Semantics / bounds |
| :--- | :--- | :--- | :--- |
| `DEEPAGENT_SIDECAR_ENABLED` | Next.js | `false` | Exact `"true"` enables the client. Any other value, including `1`, `TRUE`, `yes`, or unset, keeps it disabled. |
| `DEEPAGENT_SIDECAR_URL` | Next.js | `http://deepagent-sidecar:8080` | Operator-only origin. Reject credentials, path, query, fragment, non-HTTP(S), and redirects. Loopback is allowed only for tests/development. |
| `DEEPAGENT_SIDECAR_TIMEOUT_MS` | Next.js | `2000` | Integer clamped to 100–5000 ms. Applies to health, readiness, and execute; connect timeout is separately capped at 500 ms. |
| `DEEPAGENT_SIDECAR_AUTH_KEYRING` | Next.js → sidecar | empty | Comma-separated `keyId:base64url(secret)` entries; each secret ≥32 random bytes. Empty means the sidecar is unavailable (fail closed). Never logged. |
| `DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID` | Next.js → sidecar | empty | Selects the signing key; must exist in the keyring. |
| `SIDECAR_ENABLED` | Python | `false` | Exact `"true"` enables `/v1/execute`; health/readiness remain available for diagnosis, readiness reports not-ready when disabled. |
| `SIDECAR_AUTH_KEYRING` / `SIDECAR_AUTH_ACTIVE_KEY_ID` | Python | empty | Same keyring material injected from `DEEPAGENT_SIDECAR_*`; separate from every existing secret. |
| `SIDECAR_CONTRACT_VERSION` | Python | `sidecar.v1` | Must equal the compiled contract; mismatch prevents startup readiness. |
| `SIDECAR_MAX_BODY_BYTES` | Python | `16384` | Integer clamped to 1024–65536. |
| `SIDECAR_REQUEST_TIMEOUT_MS` | Python | `1000` | Integer clamped to 50–5000; the server deadline is authoritative even if the caller waits longer. |
| `SIDECAR_IDEMPOTENCY_TTL_SECONDS` | Python | `600` | Integer clamped to 30–3600. |
| `SIDECAR_IDEMPOTENCY_MAX_ENTRIES` | Python | `1024` | Integer clamped to 64–8192; bounded LRU. |

---

## 4. Service Contract (normative for implementation)

### 4.1 Identity, Versioning, and Surface

- `SERVICE_NAME = "deepagent-sidecar"`, `SERVICE_VERSION = "0.1.0"`, `CONTRACT_VERSION = "sidecar.v1"`.
- URL major version is `/v1`; the required request/response header `X-Sidecar-Contract-Version: sidecar.v1` is the exact contract version. Responses also carry `X-Sidecar-Service-Version`.
- Additive optional response fields are backward-compatible. Removing/renaming a field, changing a type, or changing auth/idempotency semantics requires `sidecar.v2` and `/v2`; `/v1` must remain until a deprecation CR.
- FastAPI's `/docs`, `/redoc`, and `/openapi.json` are disabled (`docs_url=None`, `redoc_url=None`, `openapi_url=None`). Unknown paths return a bounded 404; non-POST execute and non-GET health/ready return 405 with `Allow`.
- A contract-version mismatch returns `426 Upgrade Required` with the supported version list. Missing/invalid auth returns 401; disabled/unready execution returns 503.

| Endpoint | Auth | Success | Purpose |
| :--- | :--- | :--- | :--- |
| `GET /v1/health` | Required | `200 {"status":"ok",...}` | Process liveness only; no dependency or flag claim. |
| `GET /v1/ready` | Required | `200 {"status":"ready",...}` or `503 {"status":"not_ready",...}` | Config/auth/keyring/idempotency readiness and `SIDECAR_ENABLED=true`. |
| `POST /v1/execute` | Required | `200` signed no-op result | The only execution envelope; `operation` is the literal `"noop"`. |

### 4.2 Request Authentication (HMAC-SHA256)

Every request, including health/readiness, carries:

```text
X-Sidecar-Contract-Version: sidecar.v1
X-Sidecar-Key-Id: <key id>
X-Sidecar-Timestamp: <unix seconds>
X-Sidecar-Nonce: <base64url, 16–32 random bytes>
X-Sidecar-Request-Id: <UUID/ULID, 16–64 chars>
X-Sidecar-Agent-Id: <0 or positive integer>
X-Sidecar-Body-SHA256: <base64url SHA-256 of raw body; empty body hash for GET>
Idempotency-Key: <1–128 visible ASCII chars; required for POST, optional for GET>
Authorization: Sidecar-HMAC-SHA256 <base64url signature>
traceparent: <W3C trace context>
tracestate: <optional, bounded>
```

Canonical string (UTF-8, `\n` separators, no trailing newline):

```text
signature =
HMAC-SHA256(key,
  "sidecar-request-v1\n" +
  keyId + "\n" +
  timestamp + "\n" +
  nonce + "\n" +
  HTTP_METHOD + "\n" +
  request_path + "\n" +
  contract_version + "\n" +
  request_id + "\n" +
  agent_id + "\n" +
  idempotency_key_or_empty + "\n" +
  body_sha256)
```

Verification requirements:

1. Reject missing/duplicate/malformed auth headers, unknown key ids, and secrets shorter than 32 bytes; use constant-time comparison.
2. Reject timestamps outside ±60 seconds and nonces already seen for that key id within a bounded 5-minute LRU (4096 entries).
3. Recompute the raw-body SHA-256 before JSON parsing; mismatch is 401. The signature covers the body hash, so the body cannot be altered.
4. `X-Sidecar-Request-Id` must equal the body `requestId`; `X-Sidecar-Agent-Id` must equal the body `principal.agentId`; mismatch is 401.
5. Never read or forward `Cookie`. Reject requests carrying `Cookie`, `Forwarded`, `X-Forwarded-For`, `X-Forwarded-Host`, or `X-Original-URL` with a bounded 400 so a browser/proxy path cannot become an implicit credential channel.
6. No CORS middleware and no `Access-Control-Allow-*` response headers.

**Rotation:** add a new `keyId:secret` to both keyrings and restart; switch `DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID` / `SIDECAR_AUTH_ACTIVE_KEY_ID`; verify; remove the old entry after the overlap window. **Revocation:** remove the compromised key id and restart both services; replacing the entire keyring revokes all outstanding requests immediately. Stopping the sidecar or setting either flag off is the emergency revocation path.

### 4.3 Subordinate Principal Binding

- The Next.js caller must pass a **server-resolved** `agentId` to `client.ts`; the client never accepts an agent id, user id, role, rank, or session from a browser request.
- `agentId = 0` means `service:ratih-control-plane` and is used for health/readiness and service-level probes. A positive id is an opaque subordinate assertion `agent:<id>` for telemetry only. The sidecar has no database and cannot re-check rank/retirement; it must not treat the assertion as approval or tool authority.
- The sidecar echoes the bound principal in the signed result and telemetry. It never accepts a browser cookie, MCP token, approval token, or `Authorization` value other than the dedicated sidecar HMAC scheme.
- Phase 1B performs no tool call. Any future real operation must return through the existing Next.js policy/orchestrator under a separately approved subordinate-principal contract.

### 4.4 Request / Result / Error Schemas

Pydantic models use `extra="forbid"`, strict types, bounded strings/collections, and no arbitrary `dict` payloads. Unknown request fields are rejected; unknown **response** fields are tolerated by the control-plane Zod schema for additive forward compatibility, while missing/mistyped required fields are rejected.

`POST /v1/execute` request body (maximum 16 KiB):

```json
{
  "contractVersion": "sidecar.v1",
  "requestId": "01JEXAMPLEULID0000000000000",
  "operation": "noop",
  "principal": { "agentId": 0, "source": "control-plane" },
  "payload": {
    "message": "optional bounded text, max 1024 chars",
    "attributes": [{ "key": "k1", "value": "v1" }]
  }
}
```

- `principal.source` is `"control-plane"` when `agentId=0`, otherwise `"ai"`.
- `attributes` has at most 8 entries; keys ≤32 chars, values ≤128 chars; duplicate keys rejected.
- The payload is validated and hashed but **never echoed**. The result returns only `payloadSha256` and `payloadBytes`.
- Any operation other than `noop`, any extra field, or any bound violation returns 422 with a bounded error envelope.

Success result body (maximum 8 KiB):

```json
{
  "contractVersion": "sidecar.v1",
  "service": "deepagent-sidecar",
  "serviceVersion": "0.1.0",
  "requestId": "01JEXAMPLEULID0000000000000",
  "executionId": "deterministic-within-idempotency-window",
  "traceId": "32-lowercase-hex",
  "operation": "noop",
  "status": "succeeded",
  "principal": { "agentId": 0, "source": "control-plane" },
  "requestHash": "base64url-sha256-of-raw-request-body",
  "result": {
    "noop": true,
    "payloadSha256": "base64url-sha256",
    "payloadBytes": 42,
    "acceptedAt": "RFC3339 UTC"
  },
  "idempotency": { "keyHash": "16-hex-prefix", "replayed": false },
  "timing": { "receivedAt": "RFC3339 UTC", "completedAt": "RFC3339 UTC", "durationMs": 1 }
}
```

Bounded error envelope (HTTP status is authoritative; body maximum 2 KiB):

```json
{
  "contractVersion": "sidecar.v1",
  "service": "deepagent-sidecar",
  "requestId": "echo-only-if-valid",
  "traceId": "32-lowercase-hex-or-null",
  "status": "error",
  "error": {
    "code": "invalid_request | unauthenticated | forbidden | not_found | method_not_allowed | unsupported_contract_version | payload_too_large | unsupported_media_type | validation_failed | idempotency_conflict | timeout | unavailable | internal",
    "message": "bounded safe text, <=256 chars",
    "retryable": false,
    "details": [{ "field": "payload.message", "issue": "too_long" }]
  }
}
```

`details` is capped at 8 entries and 1 KiB total. Stack traces, exception text, environment values, secrets, request bodies, and internal hostnames are never returned. `internal` is always `retryable: false`; `unavailable` may be retryable after readiness; `timeout` is retryable only with the same idempotency key.

### 4.5 Idempotency

- `Idempotency-Key` is required for `POST /v1/execute`. The control plane generates a fresh high-entropy UUID per logical call and reuses it only for an explicit retry of that same call.
- Cache key is `(agentId, idempotencyKey)`, not the auth key id, so rotation cannot bypass deduplication. The cache stores the raw-body hash, a random `executionId` generated on first execution, the result body, and completion time in a bounded LRU (1024 entries / 600 s defaults). `executionId` is stable only within that cache window.
- Same key + same raw-body hash within the window returns the original `executionId`/result with `idempotency.replayed=true` and an `Idempotent-Replayed: true` header, re-signed with the current key.
- Same key + different body hash returns `409 idempotency_conflict` and never executes.
- A process restart clears the cache. This is safe **only because `noop` has no side effects**; replaying after restart may produce a new `executionId`/timestamp and must be documented as such. A durable idempotency store is a prerequisite for any future mutating operation and is out of scope.

### 4.6 Result Authenticity

Every configured sidecar response (success and error) carries:

```text
X-Sidecar-Key-Id: <signing key id>
X-Sidecar-Body-SHA256: <base64url SHA-256 of exact response body bytes>
X-Sidecar-Signature: <base64url HMAC-SHA256>
signature = HMAC-SHA256(key, "sidecar-response-v1\n" + keyId + "\n" + requestId + "\n" + requestHash + "\n" + bodySha256)
```

The control plane must, in order: enforce the byte cap while reading; recompute the body hash; verify the signature against any keyring entry; parse the Zod schema; match `requestId`, `requestHash`, `traceId`, `contractVersion`, and principal to the request. Any failure is a hard `sidecar_unauthentic` error. An unsigned 503 is accepted only when the sidecar is known to be unconfigured; it is never treated as a successful result.

### 4.7 Timeouts, Cancellation, and Failure Handling

| Layer | Bound | Behavior on expiry |
| :--- | :--- | :--- |
| Control-plane connect | 500 ms | Abort; typed `sidecar_unavailable`; no fallback execution. |
| Control-plane overall | `DEEPAGENT_SIDECAR_TIMEOUT_MS` (default 2000, max 5000) | `AbortController`; typed `sidecar_timeout`; no automatic retry. |
| Sidecar request deadline | `SIDECAR_REQUEST_TIMEOUT_MS` (default 1000, max 5000) | `asyncio.wait_for`; bounded 504 `timeout`; cancellation is awaited. |
| Sidecar keep-alive / graceful shutdown | 5 s / 5 s | Stop accepting, finish or cancel in-flight work, exit. |
| Request body | 16 KiB default | 413 before JSON parsing; streaming counter also covers chunked bodies. |
| Concurrency / headers | `limit_concurrency=32`, 8 KiB header budget | 503/400; protects the event loop from slowloris-style exhaustion. |

- The control plane does not retry automatically in Phase 1B. A caller may retry a no-op once with the **same** idempotency key; a new key is a new logical request.
- Sidecar unavailable/timeout never falls back to local execution, a tool call, a browser path, or a different host. With `DEEPAGENT_SIDECAR_ENABLED=false`, the client performs no DNS lookup or socket connection.
- The sidecar has no outbound client and no background tasks. It cannot call the control plane, a provider, a database, or the internet.

### 4.8 Network and Container Policy

- Compose adds an `internal: true` network (working name `sidecar-internal`). `app` joins it plus its normal network; `deepagent-sidecar` joins only `sidecar-internal`.
- `deepagent-sidecar` has **no `ports:`**, no host network, no Docker socket, no volumes, no `env_file`, and no provider/DB/control-plane secrets. It is not started unless the `sidecar` profile is selected.
- Runtime container: non-root uid/gid ≥10000, `read_only: true`, `tmpfs: /tmp:size=16m,mode=1777`, `cap_drop: [ALL]`, `no-new-privileges:true`, `pids_limit: 64`, memory/CPU limits, and bounded JSON-file logs (10 MiB × 3). No shell entrypoint and no package manager at runtime.
- The sidecar environment is an explicit allowlist (`SIDECAR_*` only). Proxy variables (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`) are not passed.
- The control-plane client is the only intended caller. It uses `redirect: "manual"`, no proxy, no cookies, and the operator-configured origin only. It is not exposed to model/tool input and does not reuse or relax `http-egress.ts`.
- Egress is denied at the Docker network layer and verified by an attempted public connection test. Any future egress requirement is a separate network/security CR with explicit allowlists.

### 4.9 Telemetry and Redaction

- The sidecar emits one bounded JSON object per line to stdout (maximum 4 KiB/line), with no request/response bodies, payload text, auth headers, nonces, idempotency keys, cookies, environment dumps, or stack traces.
- Required fields: `ts`, `level`, `event` (`sidecar.request.received`, `sidecar.request.completed`, `sidecar.request.failed`, `sidecar.auth.rejected`, `sidecar.idempotency.replayed`, `sidecar.idempotency.conflict`, `sidecar.timeout`, `sidecar.ready`, `sidecar.shutdown`), `service`, `serviceVersion`, `contractVersion`, `requestId`, `traceId`, `spanId`, `parentSpanId`, `principal`, `operation`, `status`, `httpStatus`, `errorCode`, `latencyMs`, `requestBytes`, `responseBytes`, `payloadSha256`, `idempotencyKeyHash` (SHA-256 prefix; control-plane keys are high-entropy UUIDs), and `replayed`.
- W3C `traceparent` is parsed/validated; the sidecar creates a child span id and propagates `traceparent` on any future outbound call (none in 1B). Invalid trace context is replaced with a new trace and counted, not trusted.
- The control-plane client logs the matching `sidecar.client.*` event with the same `requestId`/`traceId`, latency, status, and bounded error category. It does not write a fake provider row into `ai_calls` for a no-op and does not add a telemetry table in Phase 1B. Durable sidecar event storage, if needed, is a separate CR.
- Docker log rotation bounds disk use; `docker compose logs deepagent-sidecar` is the Phase 1B inspection surface.

---

## 5. Sequence Diagrams

### 5.1 Authenticated No-op Call (happy path)

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Server-side caller / QA script
  participant CP as Next.js sidecar client (server-only)
  participant S as Python sidecar (FastAPI)
  participant Log as stdout JSON telemetry

  Caller->>CP: runSidecarNoop({ agentId, payload, requestId, traceparent })
  CP->>CP: Require DEEPAGENT_SIDECAR_ENABLED === "true"
  CP->>CP: Validate origin, build bounded envelope, hash raw body
  CP->>CP: Sign canonical request (keyId, timestamp, nonce, agentId, idempotency key)
  CP->>S: POST /v1/execute (private internal network, no cookies, manual redirects)
  S->>S: Verify contract version, headers, body hash, HMAC, timestamp, nonce
  S->>S: Reject Cookie/Forwarded headers; enforce 16 KiB and schema
  S->>S: Bind subordinate principal; check (agentId, idempotencyKey) LRU
  S->>S: Execute noop only (validate + hash payload; no I/O, no mutation)
  S->>Log: sidecar.request.completed (requestId, traceId, latency, status, hashes)
  S-->>CP: 200 signed result + body SHA-256 + contract headers
  CP->>CP: Verify body hash, HMAC, schema, requestId/requestHash/traceId/principal
  CP->>Log: sidecar.client.completed (same correlation ids)
  CP-->>Caller: Typed success result (no raw payload)
```

### 5.2 Failure / Timeout / Restart Behavior

```mermaid
sequenceDiagram
  autonumber
  participant CP as Next.js sidecar client
  participant S as Python sidecar
  participant Op as Human operator

  CP->>S: Signed request
  alt invalid auth / stale timestamp / replayed nonce
    S-->>CP: 401 bounded error (signed when configured)
    CP-->>CP: sidecar_unauthentic / auth error; no retry
  else schema or bound violation
    S-->>CP: 413 / 422 bounded error
    CP-->>CP: validation error; no retry
  else sidecar deadline exceeded
    S-->>CP: 504 timeout (or connection aborted)
    CP-->>CP: Abort at 2 s; sidecar_timeout; no automatic retry
  else sidecar down / restarting
    CP->>S: connect (500 ms cap)
    S--xCP: connection refused / no route
    CP-->>CP: sidecar_unavailable; no fallback path
  end
  Op->>S: docker compose restart deepagent-sidecar
  S->>S: Fresh process, empty nonce/idempotency caches, reload keyring
  CP->>S: Same logical noop retry, same Idempotency-Key
  S-->>CP: 200 noop (replayed=false after restart; safe because no side effects)
```

---

## 6. Ordered Work Packages (smallest reversible vertical slices)

Every WP lands with `DEEPAGENT_SIDECAR_ENABLED=false`, `SIDECAR_ENABLED=false`, and the compose `sidecar` profile inactive by default. Each commit must leave the existing Node gate green.

| WP | Scope & Deliverables | Acceptance Criteria & Tests | Commit Boundary |
| :--- | :--- | :--- | :--- |
| **WP1 — Pinned runtime & packaging** | `sidecar/pyproject.toml`, hash-pinned `requirements.lock` + `requirements-dev.lock`, `sidecar/Dockerfile`, `.dockerignore`, package import probe, `.gitignore` Python entries. | CPython 3.12 image builds; `pip install --require-hashes` succeeds from a clean cache; import probe prints `deepagents 0.7.44`, `langgraph 1.2.25`, `langchain-core 1.8.5`, `fastapi 0.165.0`, `uvicorn 0.55.0`, `pydantic 2.14.4`; no provider key or network call needed for import; image runs as non-root. | `chore(cr-7): add pinned Python sidecar toolchain` |
| **WP2 — Contract, auth, idempotency, telemetry** | `config.py`, `auth.py`, `schemas.py`, `contract.py`, `idempotency.py`, `telemetry.py` with unit tests. | Canonical-signature test vectors pass in Python and Node; bad/unknown key, stale timestamp, replayed nonce, body tampering, cookie/forwarded headers, extra fields, oversize payload, and idempotency conflicts are rejected; logs contain no secrets/bodies; bounded LRU eviction works. | `feat(cr-7): add sidecar contract auth schemas and idempotency` |
| **WP3 — Versioned endpoints & bounded server** | `main.py`, `healthcheck.py`; `/v1/health`, `/v1/ready`, `/v1/execute`; body-size middleware, timeout, error envelope, disabled docs, graceful shutdown. | Live uvicorn tests: health/ready require auth; ready is 503 when disabled/unconfigured; execute accepts only `noop`; response signature verifies; 404/405/413/422/426/503/504 are bounded; healthcheck script exits 0/1 correctly; no stack traces. | `feat(cr-7): add authenticated versioned health readiness and noop` |
| **WP4 — Isolated compose topology** | `compose.yaml` service/profile/internal network/resource limits; `.env.example`; `Dockerfile` QA-script copy; `sidecar/README.md` draft runbook. | `docker compose config -q`; default `docker compose up` starts no sidecar and publishes no new port; `--profile sidecar up` starts healthy; `docker compose port` is empty; env allowlist contains no DB/control-plane secrets; read-only root and non-root verified; public egress fails. | `feat(cr-7): add isolated sidecar compose topology` |
| **WP5 — Control-plane client & QA probe** | `src/lib/tooling/sidecar/{flags,contracts,client}.ts`, `scripts/qa-sidecar-noop.mjs`, `package.json` script, Node tests. | Flag-off performs zero network calls; signed request/response vectors match Python; response tampering/wrong request id/principal/trace/contract fails closed; timeout aborts at the configured bound; no automatic retry; 17-tool manifest unchanged; `env-example.test.mjs` passes. | `feat(cr-7): add server-only sidecar client and contract tests` |
| **WP6 — CI, restart & bounded-failure evidence** | Python 3.12 CI job, Docker/Compose contract job, restart/downtime/egress/secret/read-only tests, evidence-pack script/instructions. | CI proves clean-checkout install/test/build; sidecar restart recovers without app restart; control plane reports `sidecar_unavailable` during downtime and recovers; idempotency cache reset is documented; public egress fails; no-key and Node 20/22 gates remain green. | `test(cr-7): add sidecar restart contract and failure verification` |
| **WP7 — Docs & operator runbook** | Finalize `sidecar/README.md`, `README.md`, `/guide` diagram, rotation/revocation/canary/rollback runbook. | Docs match tested commands and env names; no stale claim of production readiness; plan/ADR/issue links are exact. | `docs(cr-7): document sidecar operations and rollback` |

**Per-WP rollback:** revert the WP commit. No WP creates a database object or changes an existing runtime path while the flags are off. WP4/WP6 also stop and remove the `sidecar` profile service and its network.

---

## 7. Threat Model & Risk Register

| # | Threat / Failure Mode | Impact | Control / Mitigation | Detector |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Spoofed caller on the compose network | Unauthorized execution envelope | Dedicated HMAC keyring, per-request signature, private internal network, no published port. | `sidecar.auth.rejected` logs; unexpected source/principal. |
| 2 | Replayed captured request | Duplicate/forged execution | Timestamp ±60 s, nonce LRU, body hash, request id, idempotency key. | Nonce replay counter; `idempotency.replayed` anomaly. |
| 3 | Stolen/leaked sidecar keyring | Caller impersonation until revocation | 32+ random bytes per key, runtime-only env, separate from all existing secrets, key-id rotation/revocation runbook, secret scan. | Key id outside rotation window; auth success from unexpected environment. |
| 4 | Subordinate-principal escalation | Sidecar treats caller as a higher-authority bot/user | Signed `agentId` only; no rank/role/session claims; no DB/tools/approvals; `0` service identity is explicit. | Principal not in expected server-resolved set; any attempt to pass rank/role fields (schema rejects). |
| 5 | Browser-cookie confused deputy | Staff session becomes sidecar credential | No CORS, no cookie parsing, reject `Cookie`/forwarded headers, no public port, no browser route in Phase 1B. | 400 `invalid_request` on cookie/forwarded headers. |
| 6 | Response tampering / fake sidecar | Control plane accepts forged result | Response body hash + HMAC, request/trace/principal binding, strict schema, fail closed. | `sidecar_unauthentic` client error; signature mismatch tests. |
| 7 | SSRF / unintended egress | Sidecar reaches metadata, DB, or internet | `internal: true`, no proxy env, no outbound client, operator-only URL, no redirect following, no host mounts. | Public-connect test fails; unexpected socket/DNS telemetry. |
| 8 | Secret/data exfiltration via logs or errors | Credentials or payload persisted in logs | No bodies/headers/env in logs or errors; bounded error envelope; 4 KiB log lines; Docker log rotation. | Secret scan of logs; redaction unit tests. |
| 9 | Resource exhaustion (large body, slowloris, concurrency, log flood) | Sidecar OOM/CPU or disk exhaustion | 16 KiB body cap, 8 KiB headers, 32 concurrency, 1 s deadline, pids/memory/CPU limits, 10 MiB × 3 logs. | 413/503/timeout rates; container restart count; log disk usage. |
| 10 | Malicious/compromised Python dependency | Code execution in sidecar | Exact pins + hashes, minimal runtime image, no build tools/shell entrypoint, non-root/read-only/caps dropped, import-only DeepAgents. | Lockfile diff review; unexpected process/network behavior; image scan in a separate security process. |
| 11 | Idempotency collision or cache growth | Wrong result or memory growth | `(agentId,key)` + body hash; 409 on mismatch; bounded LRU/TTL; high-entropy UUID keys. | 409 count; cache size/eviction metrics. |
| 12 | Clock skew causes false rejects | Availability loss | ±60 s window, NTP expectation documented, bounded nonce TTL. | `auth.rejected` reason `timestamp`; host time check in runbook. |
| 13 | Compose misconfiguration publishes port or injects secrets | Public exposure / privilege expansion | No `ports`, explicit env allowlist, `docker compose config` review, CI assertions on rendered config. | CI `config` assertions; `docker compose port` empty; env deny-list test. |
| 14 | Sidecar down while flag is on | Failed no-op calls | Typed `sidecar_unavailable`, no fallback, readiness/health, restart policy, human canary. | Client error category; compose health status; restart count. |
| 15 | Scope creep into real execution | Unapproved tool/DB authority | `operation` literal `noop`; no DB/env/registry/approval code; separate CR required for any real operation. | Contract tests reject non-noop; diff review against touch-map. |

---

## 8. Verification Matrix

### 8.1 Standard Gates (clean checkout, provider keys unset)

| Check | Command / Evidence |
| :--- | :--- |
| Node 20 & 22 standard gate | `npm ci --ignore-scripts && npm run typecheck && npm run lint && npm test && npm run build` |
| Existing invariants | `npm test` includes 17-tool manifest, `DEEPAGENT_CORE_ENABLED` default-off, and `env-example.test.mjs`; no changes to those expectations except documenting new env vars. |
| Python runtime/deps | `python --version` = 3.12.x; `python -m pip install --require-hashes -r sidecar/requirements.lock`; import probe from WP1. |
| Python tests/lint | `python -m pytest sidecar/tests -q`; `python -m ruff check sidecar`; `python -m compileall -q sidecar/app`. |
| Lockfile integrity | Rebuild lock with pinned `pip-tools==7.7.0`; diff is empty; `pip install --require-hashes` fails on a deliberately altered hash in a negative test. |

### 8.2 Contract / Security Matrix (sidecar live on loopback or compose network)

| Case | Expected |
| :--- | :--- |
| Missing/invalid/unknown-key signature; stale timestamp; replayed nonce; body tamper | 401 bounded error; no execution; auth-rejected telemetry. |
| Cookie or forwarded header present | 400; no cookie value logged; no CORS headers. |
| Wrong contract version / missing version | 426 with supported versions; response carries contract headers. |
| `GET /v1/health`, `GET /v1/ready` without auth | 401; with auth 200/503 as appropriate; no docs/OpenAPI routes (404). |
| Extra request field, wrong type, non-noop operation, >8 attributes, duplicate attribute keys | 422 bounded error with ≤8 details; no stack trace. |
| Body >16 KiB (Content-Length and chunked) | 413 before JSON parse; response ≤2 KiB. |
| Same idempotency key + same body | Same `executionId`; `replayed=true`; valid fresh signature. |
| Same idempotency key + different body | 409 `idempotency_conflict`; no execution. |
| Response body/header tampering by a fake sidecar | Control plane rejects as `sidecar_unauthentic`; no result accepted. |
| Additive unknown response field | Control plane accepts (forward compatibility); missing/mistyped required field rejects. |
| No-op purity | Payload is not echoed; no file/DB/network write; repeated calls leave filesystem and env unchanged. |

### 8.3 Timeout / Bounded-Failure Matrix

| Case | Expected |
| :--- | :--- |
| ASGI handler exceeds `SIDECAR_REQUEST_TIMEOUT_MS` (test monkeypatch, no production fault switch) | 504 `timeout`; cancellation completes; process stays healthy. |
| Fake sidecar delays response beyond `DEEPAGENT_SIDECAR_TIMEOUT_MS` | Client aborts at the configured bound; `sidecar_timeout`; exactly one outbound request (no retry). |
| Unroutable/black-holed origin | Connect fails within 500 ms; `sidecar_unavailable`. |
| Sidecar stopped while flag is on | QA probe fails non-zero with bounded error; no fallback execution; app remains healthy. |
| Sidecar restarted while flag is on | No app restart required; next call succeeds; nonce/idempotency caches reset; post-restart replay is documented as a fresh no-op. |
| `DEEPAGENT_SIDECAR_ENABLED=false` or unset | Zero DNS/socket activity (verified with a test double); existing chat/tool behavior unchanged. |

### 8.4 Compose / Topology / Restart Matrix (Docker host or CI)

| Case | Command / Expected |
| :--- | :--- |
| Rendered config | `docker compose config -q`; CI asserts sidecar has no `ports`, no volumes, no `env_file`, no Docker socket, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, and only `SIDECAR_*` env. |
| Default-off topology | `docker compose up -d` starts `app` only; `docker compose ps` shows no sidecar; only port 3000 is published. |
| Profile start | `docker compose --profile sidecar up -d --build`; `docker compose ps` healthy; `docker compose exec -T deepagent-sidecar python -m app.healthcheck` exits 0. |
| No published port | `docker compose port deepagent-sidecar 8080` is empty; host `curl http://127.0.0.1:8080/v1/health` fails. |
| Secret allowlist | `docker compose exec -T deepagent-sidecar python -c "import os; bad=[k for k in os.environ if k.startswith(('DATABASE','TURSO_','MCP_','APPROVAL_','OPENAI_','ANTHROPIC_','GEMINI_','EMAIL_','TELEGRAM_')) or k in {'DEEPAGENT_CORE_ENABLED','DEEPAGENT_SIDECAR_AUTH_KEYRING'} ]; assert not bad, bad"` — only `SIDECAR_*` is present. |
| Non-root / read-only | `id -u` ≠ 0; writing outside `/tmp` fails; `/tmp` is writable and size-bounded. |
| Egress denial | `docker compose exec -T deepagent-sidecar python -c "import socket; socket.create_connection(('1.1.1.1',443),3)"` fails; DNS/HTTP public access is unavailable. |
| Control-plane→sidecar smoke | `docker compose exec -T app npm run qa:sidecar-noop` returns a verified no-op result with matching trace/request ids. |
| Restart | `docker compose restart deepagent-sidecar`; healthcheck returns 200; app remains healthy; subsequent no-op succeeds. |
| Log bounds/redaction | `docker compose logs deepagent-sidecar` shows bounded JSON with correlation fields and no secrets, cookies, payloads, or stack traces; log rotation is configured. |

### 8.5 Evidence Pack Required in the Implementation PR

Clean-checkout Node 20/22 logs; Python 3.12 install/import/test/lint logs; lockfile reproducibility output; `docker compose config` assertions; topology/secret/egress/read-only checks; auth/contract/timeout matrices; restart/downtime recovery output; QA no-op output with correlated control-plane and sidecar log lines; confirmation that no DB migration, registry change, or production flag change occurred.

> Docker is unavailable in this planning sandbox. These commands are normative for Stage 3/4 and must be executed in CI or by the human release operator; this plan does not claim them as completed evidence.

---

## 9. Rollout, Canary, Monitoring, Rollback & Evidence-Pack Procedures

### 9.1 Merge / Default State

1. Merge only after human plan approval, security review, and green Node 20/22 + Python/Compose CI. All flags remain `false`; the compose `sidecar` profile is not active; no production deployment is part of this CR.
2. `main` must remain green and the sidecar must remain unreachable by default.

### 9.2 Human-Controlled Local / Staging Canary

1. **Owner:** a named human release operator (recorded in the CR before enablement).
2. Generate a fresh keyring (two 32+ byte random values are not required; one key is sufficient for first canary): `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`.
3. Set `DEEPAGENT_SIDECAR_AUTH_KEYRING=k1:<value>` and `DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID=k1` in the untracked `.env`; set `DEEPAGENT_SIDECAR_ENABLED=true` and `SIDECAR_ENABLED=true` only in the canary environment.
4. Start `docker compose --profile sidecar up -d --build`; verify health/readiness, run the auth/contract/timeout matrix, and run `docker compose exec -T app npm run qa:sidecar-noop`.
5. Observe for one business day in staging: `docker compose ps`, restart count, `sidecar.auth.rejected`, `sidecar.timeout`, `sidecar.request.failed`, idempotency conflicts, and control-plane `sidecar.client.*` logs. No production canary is authorized.

### 9.3 Rollback Triggers

Any of: health/readiness flapping, unexpected public port or egress, secret/env allowlist violation, `sidecar_unauthentic` result, auth-reject spike, timeout/unavailable spike, log redaction failure, unexpected process/file/DB activity, or any attempt to invoke a non-noop operation.

### 9.4 Rollback Procedure (target: under one day; no data rollback)

1. Set `DEEPAGENT_SIDECAR_ENABLED=false` (and `SIDECAR_ENABLED=false`) and recreate/restart `app`; the client immediately performs no network calls.
2. `docker compose --profile sidecar stop deepagent-sidecar && docker compose --profile sidecar rm -f deepagent-sidecar`.
3. Remove the sidecar keyring from `.env` to revoke all outstanding request credentials; rotate if compromise is suspected.
4. Revert the implementation PR/WP commits if the service must be removed from the tree; no database migration or data rollback exists.
5. Reopen the CR with an incident note and attach logs/evidence. The existing Next.js chat, 17-tool registry, approvals, and `DEEPAGENT_CORE_ENABLED` path are unaffected throughout.

---

## 10. Deferred Items & Follow-Up CRs

- Any real sidecar operation (including a specifically named read-only/governed call), durable idempotency, sidecar-initiated telemetry push, or control-plane telemetry table.
- mTLS/workload identity, certificate automation, and any non-compose orchestrator policy.
- `CompositeBackend`, virtual file tools, `AGENTS.md`, `SKILL.md`, coding/verification sandboxes, `SubAgent`/`AsyncSubAgent`, SDLC gates, financial controls, and CR dogfooding (Phases 2/3).
- Sidecar-first primary chat/checkpoint ownership (requires a new ADR replacing the V2 ownership boundary).
- Production deployment/enablement, release, auto-merge, and unattended execution (environment-specific operational CR).
- Dependency vulnerability scanning/SBOM publication and base-image digest automation if not completed in WP1/WP6.

---

## 11. Decisions Requiring Human Approval

1. **Approve Option A (HMAC-signed service requests + private internal network)** over mTLS and static bearer auth, with Option B as future hardening. *(Recommended: Option A.)*
2. **Approve Option P1 (pin and import-probe `deepagents==0.7.44`)** with a hash-pinned transitive lock; DeepAgents remains inert and is not imported by the request path. *(Recommended: P1.)*
3. **Approve the exact runtime and pins** in Appendix A: CPython 3.12.x (`>=3.12,<3.13`), `deepagents 0.7.44`, `langgraph 1.2.25`, `langchain-core 1.8.5`, `langchain 1.5.2`, `fastapi 0.165.0`, `uvicorn 0.55.0`, `pydantic 2.14.4`, plus the pinned test/lock tooling. *(Recommended: approve as a set; substitutions require re-validation.)*
4. **Approve the `sidecar.v1` contract and no-op-only scope**, including strict request schemas, signed results, bounded errors, 16 KiB request cap, and in-memory idempotency. No real/read-only business call is included. *(Recommended: approve.)*
5. **Approve the new literal flags/env names and defaults**: `DEEPAGENT_SIDECAR_ENABLED=false` (exact `"true"`), `SIDECAR_ENABLED=false`, `DEEPAGENT_SIDECAR_TIMEOUT_MS=2000`, and the dedicated keyring variables. Existing `TOOL_*`, `DEEPAGENT_CORE_ENABLED`, and MCP/approval secrets are not redefined or reused. *(Recommended: approve.)*
6. **Approve the compose topology**: `internal: true` network, no published sidecar port, `sidecar` profile, no volumes, no sidecar `env_file`, non-root/read-only/resource-limited container. *(Recommended: approve.)*
7. **Approve logs-only Phase 1B telemetry** (no new table and no synthetic `ai_calls` provider rows), with control-plane/sidecar correlation by `requestId`/`traceId`. *(Recommended: approve.)*
8. **Approve the QA probe and Dockerfile copy** of `scripts/qa-sidecar-noop.mjs`, and the CI Docker/Compose job. *(Recommended: approve.)*
9. **Name the human security reviewer, second approver, canary owner, and staging environment** before Stage 3. Production enablement remains unauthorized. *(Required before implementation.)*

---

## Appendix A — Python Dependency Validation (primary sources)

Retrieved **2026-12-02 UTC** from PyPI JSON metadata and official GitHub tags/commits. No version is taken from memory.

| Package | Exact candidate | Runtime requirement | Release/upload evidence | Primary source permalinks |
| :--- | :--- | :--- | :--- | :--- |
| `deepagents` | **0.7.44** | `>=3.11,<4.0`; classifiers include 3.11–3.14 | PyPI upload `2026-12-01T15:16:54Z`; GitHub release `deepagents==0.7.44` published `2026-12-01T15:17:08Z`; commit `f1137c03442eee73c72fe66687eabc786e880653` (`release(deepagents): 0.7.44 (#8080)`) | `https://pypi.org/pypi/deepagents/0.7.44/json` · `https://github.com/langchain-ai/deepagents/releases/tag/deepagents%3D%3D0.7.44` · `https://github.com/langchain-ai/deepagents/commit/f1137c03442eee73c72fe66687eabc786e880653` · `https://github.com/langchain-ai/deepagents/blob/f1137c03442eee73c72fe66687eabc786e880653/libs/deepagents/pyproject.toml` |
| `langgraph` | **1.2.25** | `>=3.10` | PyPI upload `2026-12-01T15:43:03Z`; tag commit `c8a9bdda08070810f3f138f7d8f86236adc9a3bd` (`release(langgraph): 1.2.25 (#9968)`) | `https://pypi.org/pypi/langgraph/1.2.25/json` · `https://github.com/langchain-ai/langgraph/commit/c8a9bdda08070810f3f138f7d8f86236adc9a3bd` · `https://github.com/langchain-ai/langgraph/blob/c8a9bdda08070810f3f138f7d8f86236adc9a3bd/libs/langgraph/pyproject.toml` |
| `langchain-core` | **1.8.5** | `>=3.11.0,<4.0.0` | PyPI upload `2026-11-25T21:52:24Z`; tag `langchain-core==1.8.5` commit `a2d98c255a705e577019bd7b747c5073747e25b5` | `https://pypi.org/pypi/langchain-core/1.8.5/json` · `https://github.com/langchain-ai/langchain/commit/a2d98c255a705e577019bd7b747c5073747e25b5` |
| `langchain` | **1.5.2** (required by `deepagents>=1.5.2,<2`) | `>=3.11,<4.0` | PyPI upload `2026-11-18T22:30:28Z` | `https://pypi.org/pypi/langchain/1.5.2/json` |
| `fastapi` | **0.165.0** | `>=3.11` | PyPI upload `2026-11-18T19:15:35Z`; tag `0.165.0` commit `05e6df7e906c3decba377c37548019973f40bf15` | `https://pypi.org/pypi/fastapi/0.165.0/json` · `https://github.com/fastapi/fastapi/commit/05e6df7e906c3decba377c37548019973f40bf15` |
| `uvicorn` | **0.55.0** | `>=3.11` | PyPI upload `2026-11-28T13:03:49Z`; tag `0.55.0` commit `f06b3933e0b3c9a100b950bb009d13431f007727` | `https://pypi.org/pypi/uvicorn/0.55.0/json` · `https://github.com/encode/uvicorn/commit/f06b3933e0b3c9a100b950bb009d13431f007727` |
| `pydantic` | **2.14.4** | `>=3.10` | PyPI upload `2026-11-19T12:57:37Z`; tag `v2.14.4` object `0368eb86897729bd72417db53fb83a3ce952201d`; requires `pydantic-core==2.50.5` | `https://pypi.org/pypi/pydantic/2.14.4/json` · `https://github.com/pydantic/pydantic/commit/0368eb86897729bd72417db53fb83a3ce952201d` |
| `pytest` (dev) | **9.2.0** | `>=3.10` | PyPI upload `2026-10-27T21:30:19Z` | `https://pypi.org/pypi/pytest/9.2.0/json` |
| `httpx` (dev) | **0.29.0** | `>=3.10` | PyPI upload `2026-11-26T15:58:35Z` | `https://pypi.org/pypi/httpx/0.29.0/json` |
| `pip-tools` (lock tooling) | **7.7.0** | `>=3.10` | PyPI upload `2026-11-16T04:49:48Z` | `https://pypi.org/pypi/pip-tools/7.7.0/json` |
| `ruff` (dev) | **0.17.6** | `>=3.7` | PyPI upload `2026-11-19T15:55:52Z` | `https://pypi.org/pypi/ruff/0.17.6/json` |

**Compatibility resolution:** the intersection of the runtime constraints is CPython `>=3.11,<4.0`; FastAPI, Uvicorn, DeepAgents, and LangChain Core require at least 3.11. Phase 1B deliberately supports **CPython 3.12.x only** (`>=3.12,<3.13`) so the lock and CI have one authoritative interpreter. Python 3.13/3.14 are not supported by this CR until a follow-up adds them to CI. The transitive set must also include `langchain==1.5.2` (DeepAgents requirement), `pydantic-core==2.50.5` (Pydantic requirement), and the FastAPI/Starlette/LangGraph transitive closure, all hash-pinned at implementation.

**Supply-chain note:** `deepagents==0.7.44` declares `langchain-anthropic`, `langchain-google-genai`, `langsmith`, `wcmatch`, and other transitive dependencies. They are installed only to prove the selected foundation and are never given provider credentials or invoked. The lockfile is the authoritative inventory; any unexpected transitive addition fails review.

---

## Appendix B — Baseline Command Evidence

```text
$ git fetch origin main
$ git rev-parse origin/main
52a180930601eae338209f1e03ded9ad848ea434
$ git rev-parse HEAD
52a180930601eae338209f1e03ded9ad848ea434
$ git status --porcelain
(empty)
$ git diff --check
(clean)
$ gh issue list --state all
5  CLOSED  CR: Phase 1A — Durable DeepAgent Core
(no Phase 1B issue; created https://github.com/syukri1981/deep-agent-simulator/issues/7)
```
