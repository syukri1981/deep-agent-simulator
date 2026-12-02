# CR-2F — CI and evidence status

| Check | Evidence / status |
| --- | --- |
| Node 20/22 repository verification | Existing `verify` matrix; retains skills lint, tests, build, scratch migration and operator health. |
| Sandbox primitive verification | New `sandbox-verify` job runs the Python 3.12 standard-library tests and uploads `sandbox-verify-log`. Local Python 3.11: five tests passed. |
| Existing sidecar jobs | Left unchanged; no new local topology evidence. |
| Sandbox endpoint/client/runner and cleanup | **Blocked on CR-2E.** No runnable service, transport client, or job lifecycle exists. |
| Sandbox topology and egress | **Blocked on CR-2E.** No Compose profile or worker image exists. Do not add a passing placeholder job or interpret primitive tests as topology evidence. Docker was unavailable locally. |

## Evidence required before enabling the sandbox

Record the tested commit, CI run URL, runtime/image versions, flags and allowed
projects, pass/fail result and log artifact for each check. Attach redacted
Compose config assertions for mounts, network membership, user and resource
limits; actual denied public TCP, DNS, link-local and database probes; a
worker-environment allowlist check; and success, timeout and cancel cleanup
results. Record the result of unsigned-response rejection and no-fallback tests.
Do not include keys, tokens, commands or job output containing sensitive data.

Security reviewer, second approver, canary owner, and staging environment: TBD.
No production enablement. No sandbox execution was tested locally.
