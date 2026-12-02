import base64
import hashlib
import hmac
import json
import os
from threading import Thread
import time
import unittest
from urllib.request import Request, urlopen
from threading import Event, Thread
from unittest.mock import patch

from server import create_server


class WorkerHTTPTests(unittest.TestCase):
    def setUp(self):
        self.secret = bytes(range(32))
        os.environ.update({"SANDBOX_AUTH_KEYRING": "test:" + base64.urlsafe_b64encode(self.secret).decode().rstrip("="),
                          "SANDBOX_AUTH_ACTIVE_KEY_ID": "test", "SANDBOX_ALLOWED_PROJECTS": "7", "SANDBOX_ALLOWED_COMMANDS": "wc,sha256sum", "SANDBOX_PORT": "0"})
        self.server = create_server()
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(2)

    def call(self, method, path, request_id, body=b"", nonce=None):
        trace = "trace_id_for_test_0001"
        nonce = nonce or "nonce_id_for_test_0001"
        stamp = str(int(time.time()))
        canonical = "\n".join(("sandbox.v1", "request", method, path, "test", request_id, trace, nonce, stamp,
                               hashlib.sha256(body).hexdigest())).encode()
        mac = base64.urlsafe_b64encode(hmac.digest(self.secret, canonical, "sha256")).decode().rstrip("=")
        headers = {"X-Sandbox-Key-Id": "test", "X-Sandbox-Request-Id": request_id,
                   "X-Sandbox-Trace-Id": trace, "X-Sandbox-Nonce": nonce, "X-Sandbox-Timestamp": stamp,
                   "Authorization": "Sandbox-HMAC-SHA256 " + mac}
        if body:
            headers["Content-Type"] = "application/json"
        req = Request(self.url + path, data=body if method == "POST" else None, headers=headers, method=method)
        return urlopen(req, timeout=3)

    def test_signed_health_and_staged_execute(self):
        with self.call("GET", "/v1/health", "test-health-request-001") as response:
            self.assertEqual(response.status, 200)
            self.assertTrue(response.headers.get("x-sandbox-signature"))
        request_id = "test-execute-request-001"
        body = json.dumps({"contractVersion": "sandbox.v1", "requestId": request_id,
          "principal": {"agentId": 2, "projectId": 7},
          "command": {"executable": "wc", "args": ["input.txt"], "cwd": "."},
          "inputs": [{"name": "input.txt", "contentBase64": "aGVsbG8gd29ybGQK"}], "timeoutMs": 1000,
          "limits": {"maxOutputBytes": 128, "maxArtifactBytes": 0, "maxArtifacts": 0}}, separators=(",", ":")).encode()
        with self.call("POST", "/v1/execute", request_id, body, nonce="nonce_id_for_execute_0001") as response:
            result = json.loads(response.read())
            self.assertEqual(result["status"], "succeeded")
            self.assertEqual(result["stdout"], "1 2 12  input.txt\n")
            self.assertTrue(result["workspace"]["cleanedUp"])
            self.assertTrue(response.headers.get("x-sandbox-signature"))

    def test_authenticated_cancel_reaches_active_job(self):
        request_id = "test-cancel-request-001"
        started = Event()
        outcome = {}
        def blocked_job(request, root, cancelled):
            started.set()
            cancelled.wait(2)
            return {"status": "cancelled", "exitCode": None, "signal": None, "stdout": "", "stderr": "",
                    "truncated": {"stdout": False, "stderr": False}, "durationMs": 1, "artifacts": [],
                    "workspace": {"id": "job-test", "cleanedUp": True}}
        payload = {"contractVersion": "sandbox.v1", "requestId": request_id,
          "principal": {"agentId": 2, "projectId": 7},
          "command": {"executable": "wc", "args": ["input.txt"], "cwd": "."},
          "inputs": [{"name": "input.txt", "contentBase64": "eA=="}], "timeoutMs": 1000,
          "limits": {"maxOutputBytes": 128, "maxArtifactBytes": 0, "maxArtifacts": 0}}
        body = json.dumps(payload, separators=(",", ":")).encode()
        def execute():
            try:
                with self.call("POST", "/v1/execute", request_id, body, nonce="nonce_id_for_cancel_exec_01") as response:
                    outcome.update(json.loads(response.read()))
            except Exception as exc:
                outcome["error"] = exc
        with patch("server.run_job", side_effect=blocked_job):
            thread = Thread(target=execute)
            thread.start()
            self.assertTrue(started.wait(1))
            cancel_body = json.dumps({"requestId": request_id}, separators=(",", ":")).encode()
            with self.call("POST", "/v1/cancel", request_id, cancel_body, nonce="nonce_id_for_cancel_post_01") as response:
                self.assertEqual(response.status, 202)
                self.assertEqual(json.loads(response.read())["status"], "cancelling")
            thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(outcome.get("status"), "cancelled")

    def test_signed_request_replay_is_rejected(self):
        request_id = "test-replay-request-001"
        nonce = "nonce_replay_test_0001"
        self.call("GET", "/v1/health", request_id, nonce=nonce).close()
        with self.assertRaises(Exception):
            self.call("GET", "/v1/health", request_id, nonce=nonce)
