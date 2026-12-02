# Sandbox worker: current status

The opt-in `sandbox` Compose profile runs an authenticated HTTP worker. It accepts
sandbox.v1 requests with up to 32 control-plane-staged files (1 MiB aggregate)
and performs only fixed in-process `wc` or SHA-256 operations. It creates a fresh
private workspace, enforces caps/deadlines/cancellation, refuses symlinks and
special files, and removes the workspace before signing the result. It launches
no shell or child process and produces no artifacts. The existing sidecar is not
a worker and must not be used as a fallback.

The worker is not enabled by default. Compose gives it no host port or host
mounts; it runs non-root with a read-only root, dropped capabilities, resource
limits and only an internal network. The server-only Node control-plane wrapper requires a real staff session,
project membership and project/executable allowlists plus the master, VFS and
governance gates. It stages only published artifacts visible to the target
agent's rank. Its one-shot transport verifies signed response schema and never
retries or falls back. No route or model tool invokes the wrapper yet.

From the repository root, verify the implemented subset:

```sh
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=sandbox-worker \
  python -m unittest discover -s sandbox-worker/tests -v
```

CI runs these tests on Python 3.12 and uploads `sandbox-verify-log`. A green primitive-test result does not certify container isolation. The Docker-backed CI job builds the profile, asserts topology, probes denied egress and exercises signed health from inside the worker. Review its artifact/logs before any deployment decision.
