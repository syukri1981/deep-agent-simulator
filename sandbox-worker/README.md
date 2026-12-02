# Sandbox worker: current status

There is **no runnable sandbox service** in this tree. The Python modules define
sandbox.v1 request validation and HMAC primitives only. They do not spawn jobs,
open sockets, handle HTTP, or provision containers. The existing sidecar is not
a worker and must not be used as a fallback.

From the repository root, verify the implemented subset:

```sh
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=sandbox-worker \
  python -m unittest discover -s sandbox-worker/tests -v
```

CI runs these tests on Python 3.12 and uploads `sandbox-verify-log`. A green
result does not certify sandbox execution or isolation. Keep deployment disabled
pending the worker, transport, cleanup, and topology work tracked in the
[CR-2F evidence pack](../docs/change-requests/evidence/phase2-cr-2f.md).
