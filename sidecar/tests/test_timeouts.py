from __future__ import annotations

import asyncio

from helpers import call, make_config, request_body, signed_headers

import app.main as main_module
from app.main import create_app


def test_body_limit_returns_413():
    app = create_app(make_config(max_body_bytes=1024))
    body = b"x" * 2048
    headers = signed_headers(
        make_config(max_body_bytes=1024),
        method="POST",
        path="/v1/execute",
        body=body,
        request_id="req-large-00000001",
        idempotency_key="idem-large",
    )
    response = call(app, "POST", "/v1/execute", body=body, headers=headers)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "payload_too_large"
    assert len(response.content) <= 2048


def test_server_deadline_returns_bounded_504(monkeypatch):
    config = make_config(request_timeout_ms=50)
    app = create_app(config)

    async def slow(_payload):
        await asyncio.sleep(1)

    monkeypatch.setattr(main_module, "perform_noop", slow)
    body = request_body(request_id="req-timeout-000001")
    headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        request_id="req-timeout-000001",
        idempotency_key="idem-timeout",
    )
    response = call(app, "POST", "/v1/execute", body=body, headers=headers)
    assert response.status_code == 504
    assert response.json()["error"]["code"] == "timeout"
    assert len(response.content) <= 2048
    assert "Traceback" not in response.text
