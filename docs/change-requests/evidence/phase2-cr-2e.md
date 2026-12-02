# CR-2E — Worker implementation and verification

## Implemented

- `sandbox.v1` request validation now requires an explicit bounded `inputs` array: 1–32 unique workspace-relative names, strict base64, 1 MiB aggregate payload, and exact match with structured command operands. The signed request body covers all staged bytes. The project must also be in the worker's configured project allowlist. Only `wc` and `sha256sum` are accepted.
- A standard-library HTTP adapter serves authenticated health/readiness, execute and cancel routes. HMAC requests have timestamp, nonce/replay, trace/request binding and strict path/method/header rules. Responses are signed over status, request metadata and exact body. Replay, completed-job idempotency, request threads and active execution are bounded.
- The runner stages content into a new private temp workspace and performs built-in file counting/digest routines; it launches no shell, executable, or child process. It refuses links/special files, caps input/output and checks cancellation/deadline. Workspace deletion occurs before a result is signed. No artifacts are produced by these two operations.
- A server-only Node control-plane wrapper requires a real staff session, target-agent membership in a non-archived project, the project/executable allowlists, and literal master/VFS/artifact/governance gates. It stages only published artifacts whose audience includes the target agent rank. Its transport signs one request, validates the signed response schema, does not retry or fall back, and sends a bounded best-effort cancel on client timeout. It is not a model tool and has no chat/tool-loop or public route call site.
- The opt-in Compose worker has no published port or host mount, is attached only to an internal network, runs as UID/GID 65532 with read-only root, dropped capabilities, no-new-privileges and CPU/memory/PID limits. Its fixed in-process operation has no job subprocess environment.

## Verification

- Local Python 3.11 suite: eleven tests, including signed HTTP health/execute, staged bytes, nonce replay, schema limits, link rejection, cancellation, deadline and cleanup.
- Local Node transport tests: four pass, covering signed response validation, unsigned/oversized rejection without retry, and production host restriction. Local `npm run typecheck`, `npm run lint`, skill bundle check, and `git diff --check` pass.
- Docker is unavailable locally. The `sandbox-topology` CI job is configured to build the Compose profile, assert mounts/network/non-root/resource configuration, run the HTTP/runner suite inside the container, confirm no leftover workspace, probe external DNS/TCP/link-local/database egress denial, and make an authenticated signed health request. Its actual result must be reviewed from the CI run before treating topology as proven.

## Explicit remaining boundary

No production enablement or public route invokes the wrapper; there is no per-request approval-queue integration or model binding. A future staff-facing caller needs a separately reviewed change, and must keep the existing human authorization model. The server-only wrapper already checks the staff session, project membership, published-artifact audience and default-off gates. Model binding remains CR-2G's limited skill-excerpt slice. No artifact endpoint is enabled because `wc` and SHA-256 produce bounded text only.

Security reviewer, second approver, canary owner and staging environment remain TBD. No local container execution claim.
