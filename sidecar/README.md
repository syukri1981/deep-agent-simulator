# KIRIN DeepAgent Sidecar (Phase 1B)

`deepagent-sidecar` is a deliberately small, **default-off** Python service. It proves the
hybrid deployment boundary and a versioned no-op contract. It is **not** an agent runtime
yet: no model, tool, graph, sub-agent, shell, database, or browser authority exists in this
service.

The Next.js/TypeScript application remains the sole control plane and owns sessions,
principals, the frozen 17-tool registry, approvals, official work tables, and primary
checkpoints.

## Contract

| Item | Value |
| :--- | :--- |
| Service / version | `deepagent-sidecar` / `0.1.0` |
| Contract | `sidecar.v1` |
| Runtime | CPython `>=3.12,<3.13` |
| Surface | `GET /v1/health`, `GET /v1/ready`, `POST /v1/execute` |
| Operation | `noop` only |
| Request limit | 16 KiB |
| Error/response limit | 8 KiB |
| Authentication | Dedicated HMAC-SHA256 keyring, `sidecar-request-v1` / `sidecar-response-v1` |
| Enablement | Exact `SIDECAR_ENABLED=true` and `DEEPAGENT_SIDECAR_ENABLED=true` |

FastAPI docs, OpenAPI, and ReDoc are disabled. Every response is signed over its exact body
bytes. The control plane must verify the signature, body hash, schema, request id, request
hash, trace id, contract/service version, and principal before using a response.

## Local development (no Docker)

The sandbox used for Phase 1B had no Docker daemon. A CPython 3.12.16 toolchain was built
locally and packages were installed from PyPI with hash enforcement. To run the tests with
a supported 3.12 interpreter:

```bash
cd sidecar
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install --require-hashes -r requirements-dev.lock
PYTHONPATH=. python -m pytest tests -q
python -m ruff check .
python -m compileall -q app tests
```

To run the service locally:

```bash
cd sidecar
export PYTHONPATH=.
export SIDECAR_ENABLED=true
export SIDECAR_AUTH_KEYRING="k1:$(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
export SIDECAR_AUTH_ACTIVE_KEY_ID=k1
python -m app
```

Then, in the repository root, configure the control-plane client with the same keyring and
`DEEPAGENT_SIDECAR_URL=http://127.0.0.1:8080`, enable `DEEPAGENT_SIDECAR_ENABLED=true`,
and run `npm run qa:sidecar-probe`.

## Container

```bash
docker compose --profile sidecar up --build
```

The sidecar has no published port. Only the app attaches to both the default network and
the `internal: true` sidecar network. The sidecar receives only `SIDECAR_*` variables, has
a read-only root filesystem, drops all capabilities, runs as UID/GID 10001, and has no
volumes, Docker socket, host mounts, or provider/database/session/approval secrets.

The image uses `python:3.12-slim-bookworm` by tag. **Resolve and pin the image digest before
any production-like deployment**; the authoring sandbox could not reach Docker Hub, so a
digest is intentionally not fabricated.

## Security properties

- Requests bind method, path, contract, request id, agent id, idempotency key, timestamp,
  nonce, and raw-body SHA-256. Clock skew is limited to 60 seconds and nonces are single-use.
- Browser/forwarded identity headers (`Cookie`, `X-Forwarded-*`, `Forwarded`, `X-Real-IP`,
  `X-User-*`, `X-Session-*`) are rejected. The service never sees browser credentials.
- `agentId=0` means the control plane; a positive id is a server-resolved bot assertion. It
  grants no rank, approval, tool, or data authority.
- Payloads are validated, bounded, and hashed. They are never echoed, logged, persisted, or
  executed. There is no database, network client, shell, or agent object in the request path.
- Responses are signed, bounded, schema-validated, and correlated to the request, trace, and
  principal. Error messages are fixed strings; stack traces and validation inputs are hidden.
- Idempotency is an in-memory `(agentId, idempotencyKey)` cache. Restart clears it. This is
  safe only because `noop` is non-mutating. It is not durable replay protection.
- Telemetry is bounded stdout JSON with hashes and sizes only. Logs are not a system of
  record.

## Rollback

Set `DEEPAGENT_SIDECAR_ENABLED=false` and `SIDECAR_ENABLED=false`, stop/remove the `sidecar`
profile service and network, and remove/replace the keyring to revoke outstanding requests.
There are no volumes, database migrations, or persistent objects to clean up. Removing the
keyring revokes every outstanding request; removing one key id revokes only that key.

## Verification status

- Python tests: contract, auth, timeout, telemetry, schema/surface rejection, restart.
- Node tests: flags, keyring, authenticated round trip, signed-result verification, typed
  errors, redirects, response cap, deadline, production origin, cross-language vectors.
- `npm run typecheck` / `npm test` and Python `ruff` / `compileall` are required in CI.
- Docker/Compose checks were **not** run in the Phase 1B authoring sandbox because Docker
  was unavailable. The workflow contains a blocking compose-topology job for environments
  with Docker; do not report it as passed without a real run.