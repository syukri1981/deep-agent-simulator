# CR-2F — CI and evidence status

| Check | Evidence / status |
| --- | --- |
| Node 20/22 repository verification | Existing `verify` matrix; retains skills lint, tests, build, scratch migration and operator health. |
| Sandbox primitive verification | New `sandbox-verify` job runs the Python 3.12 standard-library tests and uploads `sandbox-verify-log`. Local Python 3.11: ten worker tests passed. |
| Existing sidecar jobs | Left unchanged; no new local topology evidence. |
| Sandbox endpoint/client/runner and cleanup | Worker HTTP adapter, one-shot client and lifecycle now exist. The client fails closed on unsigned/invalid responses and does not retry or fall back. CI integration evidence is provided by `sandbox-topology`. |
| Sandbox topology and egress | Opt-in Compose profile and Dockerfile are added. `sandbox-topology` builds the worker, asserts mounts/network/user/resource configuration, checks denied egress, and makes a signed health request. Docker was unavailable locally, so this evidence remains CI-only. |

## Evidence required before enabling the sandbox

Record the tested commit, CI run URL, runtime/image versions, flags and allowed
projects, pass/fail result and log artifact for each check. Attach redacted
Compose config assertions for mounts, network membership, user and resource
limits; actual denied public TCP, DNS, link-local and database probes; a
worker-environment allowlist check; and success, timeout and cancel cleanup
results. Record the result of unsigned-response rejection and no-fallback tests.
Do not include keys, tokens, commands or job output containing sensitive data.

Security reviewer, second approver, canary owner, and staging environment: TBD.
No production enablement. No container or sandbox execution was tested locally.
