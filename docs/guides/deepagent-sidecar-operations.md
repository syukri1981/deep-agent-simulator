# DeepAgent Sidecar Operations (Phase 1B)

```text
Version:    20261202T045826Z
Status:     implementation guide
Applies to: sidecar.v1 / deepagent-sidecar 0.1.0
CR Issue:   https://github.com/syukri1981/deep-agent-simulator/issues/7
```

## 1. Scope

This guide covers the Phase 1B sidecar only: a default-off, private, no-op service and its
server-side TypeScript client. It does not enable agents, tools, `SubAgent`/`AsyncSubAgent`,
coding/verification workers, model calls, or production traffic. No production enablement is
authorized.

## 2. Configuration

All variables are server-only. Only `SIDECAR_*` values are passed to the sidecar container.

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `DEEPAGENT_SIDECAR_ENABLED` | `false` | Exact `true` enables the server-only client. |
| `DEEPAGENT_SIDECAR_URL` | `http://deepagent-sidecar:8080` | Private origin; no path, query, credentials, or redirects. |
| `DEEPAGENT_SIDECAR_TIMEOUT_MS` | `2000` | Overall client deadline, clamped to 100–5000 ms. |
| `DEEPAGENT_SIDECAR_AUTH_KEYRING` | empty | Dedicated `keyId:base64url(secret)` entries, comma-separated. |
| `DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID` | empty | Key id used to sign new requests. |
| `SIDECAR_ENABLED` | `false` | Exact `true` allows execution; health/ready still work for operations. |
| `SIDECAR_PORT` | `8080` | Internal listen port; never published. |
| `SIDECAR_CONTRACT_VERSION` | `sidecar.v1` | Only `sidecar.v1` is accepted. |
| `SIDECAR_AUTH_KEYRING` / `SIDECAR_AUTH_ACTIVE_KEY_ID` | empty | Sidecar verification keyring and active key. |
| `SIDECAR_MAX_BODY_BYTES` | `16384` | Request cap, clamped to 1024–65536. |
| `SIDECAR_REQUEST_TIMEOUT_MS` | `1000` | Server deadline, clamped to 50–5000 ms. |
| `SIDECAR_IDEMPOTENCY_TTL_SECONDS` | `600` | In-memory replay window, clamped to 30–3600. |
| `SIDECAR_IDEMPOTENCY_MAX_ENTRIES` | `1024` | Cache bound, clamped to 16–4096. |

Generate each key independently with 32+ random bytes:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Never reuse `APPROVAL_TOKEN_SECRET`, MCP, session, provider, Telegram, or database secrets.

## 3. Rotation and revocation

1. Add a new key to both keyrings: `k1:<old>,k2:<new>`.
2. Set `DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID=k2` and `SIDECAR_AUTH_ACTIVE_KEY_ID=k2`.
3. Restart the app and sidecar. New requests use `k2`; `k1` remains accepted during the
   overlap window.
4. After the overlap, remove `k1` from both keyrings and restart. This revokes `k1`.
5. Emergency revocation: replace both keyrings and active key ids, then restart. All
   outstanding signed requests become invalid.

Key ids match `[a-z0-9_-]{1,32}`. Secrets must decode from base64url to at least 32 bytes.
Malformed, duplicate, weak, or unknown active keys fail closed.

## 4. Health, readiness, and probes

- `/v1/health` proves the process is alive and returns a signed contract envelope.
- `/v1/ready` proves runtime/auth/idempotency/deadline checks. It returns `503` with a signed
  `not_ready` envelope when a check fails; the client treats this as a typed result.
- Both require the same HMAC authentication and version headers as execution.
- `npm run qa:sidecar-probe` performs health, readiness, and one no-op call and prints only
  bounded metadata (request id, trace id, hashes, status, latency).

The container healthcheck runs `python -m app.healthcheck` inside the container. It does not
publish a port or use an external network.

## 5. Failure behavior

| Condition | Control-plane result |
| :--- | :--- |
| Flag off | `sidecar_disabled`; no network activity. |
| Invalid config/keyring/origin | `sidecar_invalid_config`; no network activity. |
| Connect failure | `sidecar_unavailable`; retryable; no automatic retry. |
| Client deadline | `sidecar_timeout`; retryable; no fallback execution. |
| Sidecar deadline | Signed `504` envelope; typed `timeout` error. |
| Invalid signature/body hash/schema/redirect | `sidecar_unauthentic`; response rejected. |
| Sidecar error envelope | Typed code/status/retryable from the bounded envelope. |
| Body over cap | Signed `413`; no parsing or execution. |
| Unknown route/method | Signed `404`/`405`. |
| Unsupported contract | Signed `426`. |
| Execution disabled | Signed `503`. |

The application must surface these as typed failures. It must never silently execute work
locally as a fallback.

## 6. Observability

Both planes emit one bounded JSON line per request with matching `requestId` and W3C
`traceId`. Fields include principal, operation, status, HTTP status, latency, sizes, and
SHA-256-derived hashes. Payloads, idempotency keys, authorization headers, cookies, secrets,
stack traces, and raw validation input are never logged.

No `ai_calls` row and no new database table are created in Phase 1B. Logs are diagnostic, not
a durable audit ledger.

## 7. Deployment and rollback

```bash
docker compose --profile sidecar up --build -d
docker compose --profile sidecar ps
docker compose logs --tail=100 deepagent-sidecar
```

Before production-like use, pin the base image digest, configure Docker log rotation at the
daemon, and confirm the internal network has no egress. The compose file also sets local
`json-file` rotation.

Rollback is immediate and data-free:

```bash
# Set both flags to false in .env first.
docker compose --profile sidecar stop deepagent-sidecar
docker compose --profile sidecar rm -f deepagent-sidecar
docker network rm "$(docker compose ps -q deepagent-sidecar >/dev/null 2>&1; echo)" 2>/dev/null || true
```

Then remove or replace the keyring. There are no volumes or migrations to reverse.

## 8. Verification evidence

The implementation PR records the commands and results for:

- Node typecheck, lint, tests, build, and 17-tool/env-example invariants.
- Python hash-enforced install, import probe, pytest, ruff, compileall, and lock
  reproducibility.
- Contract/auth/replay/tamper/cookie/schema/timeout/telemetry/restart tests.
- Default-off zero-network behavior and no-retry behavior.
- Compose topology, secret isolation, non-root/read-only runtime, and redacted logs **when
  Docker is available**. Docker was unavailable in the authoring sandbox; a real run must be
  attached before claiming these checks.
### Separate sandbox work

The sidecar remains a separate, non-executing service. See the
[sandbox-worker status and verification guide](../../sandbox-worker/README.md)
for the sandbox.v1 primitives and the evidence still required before deployment.
