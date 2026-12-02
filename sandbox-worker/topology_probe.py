"""CI-only checks run inside the isolated worker container."""
import os
import hashlib
import hmac
import socket
import tempfile
import urllib.request
from auth import SandboxAuthenticator, load_keyring, _sign
import time

assert os.geteuid() == 65532, "worker must run non-root"
try:
    with open("/app/.topology-write-probe", "w", encoding="ascii") as probe:
        probe.write("must fail")
    raise AssertionError("worker root filesystem unexpectedly writable")
except OSError:
    pass
with tempfile.TemporaryDirectory(prefix="topology-", dir="/tmp"):
    pass
for key in ("DATABASE_URL", "DATABASE_AUTH_TOKEN", "MCP_AUTH_SECRET", "TELEGRAM_BOT_TOKEN", "OPENAI_API_KEY"):
    assert not os.environ.get(key), f"unexpected credential variable: {key}"
try:
    socket.getaddrinfo("example.com", 80)
    raise AssertionError("external DNS unexpectedly worked")
except OSError:
    pass
for host, port in (("1.1.1.1", 53), ("169.254.169.254", 80), ("10.0.0.1", 5432)):
    sock = socket.socket()
    sock.settimeout(1)
    try:
        sock.connect((host, port))
        raise AssertionError(f"egress unexpectedly allowed: {host}:{port}")
    except OSError:
        pass
    finally:
        sock.close()

workspace_root = "/tmp/sandbox-jobs"
if os.path.isdir(workspace_root):
    assert not os.listdir(workspace_root), "job workspace leaked after test suite"

keys = load_keyring(os.environ["SANDBOX_AUTH_KEYRING"])
key_id = os.environ["SANDBOX_AUTH_ACTIVE_KEY_ID"]
request = "topology_probe_0001"
trace, nonce, stamp = "topology_probe_trace", "topology_probe_nonce", str(int(time.time()))
body = b""
fields = ("sandbox.v1", "request", "GET", "/v1/health", key_id, request, trace, nonce, stamp)
mac = _sign(keys[key_id], fields, body)
req = urllib.request.Request("http://127.0.0.1:8080/v1/health", headers={
    "X-Sandbox-Key-Id": key_id, "X-Sandbox-Request-Id": request, "X-Sandbox-Trace-Id": trace,
    "X-Sandbox-Nonce": nonce, "X-Sandbox-Timestamp": stamp,
    "Authorization": "Sandbox-HMAC-SHA256 " + mac,
})
with urllib.request.urlopen(req, timeout=3) as response:
    raw = response.read()
    response_key = response.headers.get("x-sandbox-key-id", "")
    fields = ("sandbox.v1", "response", "GET", "/v1/health", key_id, response_key, request, trace, nonce, str(response.status))
    expected = _sign(keys[response_key], fields, raw) if response_key in keys else ""
    assert response.status == 200 and response_key in keys
    assert response.headers.get("x-sandbox-request-id") == request
    assert response.headers.get("x-sandbox-trace-id") == trace
    assert response.headers.get("x-sandbox-body-sha256") == hashlib.sha256(raw).hexdigest()
    assert hmac.compare_digest(response.headers.get("x-sandbox-signature", ""), expected)
    assert raw == b'{"contractVersion":"sandbox.v1","status":"ok"}'
print("sandbox topology probe passed")
