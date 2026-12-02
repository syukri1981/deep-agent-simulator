"""Fresh-process health, restart, and idempotency-window tests."""

from __future__ import annotations

import http.client
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest
from helpers import TEST_KEY, request_body, signed_headers

from app.contract import b64u

SIDECAR_DIR = Path(__file__).resolve().parent.parent


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _http(port: int, method: str, path: str, *, body: bytes = b"", headers: dict[str, str] | None = None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    connection.request(method, path, body=body, headers=headers or {})
    response = connection.getresponse()
    payload = response.read()
    response_headers = {key.lower(): value for key, value in response.getheaders()}
    status = response.status
    connection.close()
    return status, response_headers, payload


def _wait_ready(port: int, config, timeout: float = 15.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            headers = signed_headers(config, method="GET", path="/v1/health", body=b"")
            status, _, _ = _http(port, "GET", "/v1/health", headers=headers)
            if status == 200:
                return
        except OSError:
            pass
        time.sleep(0.1)
    raise AssertionError("sidecar did not become healthy")


def _start(port: int, log_file) -> subprocess.Popen:
    env = {
        "PATH": os.environ.get("PATH", ""),
        "PYTHONPATH": os.pathsep.join(
            [str(SIDECAR_DIR), os.environ.get("PYTHONPATH", "")]
        ),
        "LD_LIBRARY_PATH": os.environ.get("LD_LIBRARY_PATH", ""),
        "SIDECAR_ENABLED": "true",
        "SIDECAR_PORT": str(port),
        "SIDECAR_AUTH_KEYRING": f"k1:{b64u(TEST_KEY)}",
        "SIDECAR_AUTH_ACTIVE_KEY_ID": "k1",
        "SIDECAR_REQUEST_TIMEOUT_MS": "1000",
    }
    return subprocess.Popen(
        [sys.executable, "-m", "app"],
        cwd=str(SIDECAR_DIR),
        env=env,
        stdout=log_file,
        stderr=subprocess.STDOUT,
    )


@pytest.mark.skipif(os.environ.get("SIDECAR_SKIP_LIVE") == "1", reason="live server test disabled")
def test_fresh_process_restart_and_idempotency_window_reset():
    from helpers import make_config

    config = make_config()
    port = _free_port()
    with tempfile.TemporaryFile(mode="w+", suffix=".log") as log_file:
        process = _start(port, log_file)
        try:
            _wait_ready(port, config)

            status, _, _ = _http(port, "GET", "/v1/health")
            assert status == 401

            request_id = "req-live-000000001"
            body = request_body(request_id=request_id)
            headers = signed_headers(
                config,
                method="POST",
                path="/v1/execute",
                body=body,
                request_id=request_id,
                idempotency_key="idem-live-restart",
            )
            status, _, first_body = _http(port, "POST", "/v1/execute", body=body, headers=headers)
            assert status == 200
            first = json.loads(first_body)

            fresh_headers = signed_headers(
                config,
                method="POST",
                path="/v1/execute",
                body=body,
                request_id=request_id,
                idempotency_key="idem-live-restart",
            )
            status, replay_headers, second_body = _http(port, "POST", "/v1/execute", body=body, headers=fresh_headers)
            assert status == 200
            assert replay_headers.get("idempotent-replayed") == "true"
            assert json.loads(second_body)["executionId"] == first["executionId"]

            healthcheck = subprocess.run(
                [sys.executable, "-m", "app.healthcheck"],
                cwd=str(SIDECAR_DIR),
                env={
                    **os.environ,
                    "SIDECAR_PORT": str(port),
                    "SIDECAR_AUTH_KEYRING": f"k1:{b64u(TEST_KEY)}",
                    "SIDECAR_AUTH_ACTIVE_KEY_ID": "k1",
                    "SIDECAR_ENABLED": "true",
                },
                capture_output=True,
                timeout=10,
            )
            assert healthcheck.returncode == 0, healthcheck.stderr.decode("utf-8", "replace")
        finally:
            process.send_signal(signal.SIGTERM)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)

        process = _start(port, log_file)
        try:
            _wait_ready(port, config)
            post_restart_headers = signed_headers(
                config,
                method="POST",
                path="/v1/execute",
                body=body,
                request_id=request_id,
                idempotency_key="idem-live-restart",
            )
            status, replay_headers, third_body = _http(
                port, "POST", "/v1/execute", body=body, headers=post_restart_headers
            )
            assert status == 200
            assert replay_headers.get("idempotent-replayed") is None
            third = json.loads(third_body)
            assert third["idempotency"]["replayed"] is False
        finally:
            process.send_signal(signal.SIGTERM)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
