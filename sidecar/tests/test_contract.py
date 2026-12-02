from __future__ import annotations

import json

from helpers import call, make_config, request_body, signed_headers, verify_response

from app.contract import sha256_b64u
from app.main import create_app


def _app(**overrides):
    config = make_config(**overrides)
    return create_app(config), config


def test_health_requires_auth_and_returns_signed_contract():
    app, config = _app()
    response = call(app, "GET", "/v1/health")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthenticated"

    headers = signed_headers(config, method="GET", path="/v1/health", body=b"", request_id="req-health-00000001")
    response = call(app, "GET", "/v1/health", headers=headers)
    assert response.status_code == 200
    payload = verify_response(config, response, request_id="req-health-00000001", request_hash=sha256_b64u(b""))
    assert payload["status"] == "ok"
    assert payload["contractVersion"] == "sidecar.v1"
    assert response.headers["x-sidecar-contract-version"] == "sidecar.v1"
    assert "access-control-allow-origin" not in response.headers


def test_ready_reflects_flag_and_auth_configuration():
    app, config = _app(enabled=False)
    headers = signed_headers(config, method="GET", path="/v1/ready", body=b"")
    response = call(app, "GET", "/v1/ready", headers=headers)
    assert response.status_code == 503
    assert response.json()["status"] == "not_ready"

    app, config = _app(enabled=True)
    headers = signed_headers(config, method="GET", path="/v1/ready", body=b"")
    response = call(app, "GET", "/v1/ready", headers=headers)
    assert response.status_code == 200
    assert response.json()["status"] == "ready"


def test_noop_execute_is_signed_bounded_and_does_not_echo_payload():
    app, config = _app()
    request_id = "req-execute-0000001"
    body = request_body(
        request_id=request_id,
        message="SENSITIVE_PAYLOAD_TEXT",
        attributes=[{"key": "a", "value": "b"}],
    )
    headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        request_id=request_id,
        idempotency_key="idem-execute-1",
        traceparent="00-0123456789abcdef0123456789abcdef-0123456789abcdef-01",
    )
    response = call(app, "POST", "/v1/execute", body=body, headers=headers)
    assert response.status_code == 200
    payload = verify_response(config, response, request_id=request_id, request_hash=sha256_b64u(body))
    assert payload["status"] == "succeeded"
    assert payload["operation"] == "noop"
    assert payload["result"]["noop"] is True
    assert payload["traceId"] == "0123456789abcdef0123456789abcdef"
    assert payload["principal"] == {"agentId": 0, "source": "control-plane"}
    assert "SENSITIVE_PAYLOAD_TEXT" not in response.text
    assert payload["result"]["payloadBytes"] > 0


def test_idempotency_replay_and_conflict():
    app, config = _app()
    request_id = "req-idem-0000000001"
    body = request_body(request_id=request_id)
    headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        request_id=request_id,
        idempotency_key="idem-same",
    )
    replay_headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        request_id=request_id,
        idempotency_key="idem-same",
    )
    first = call(app, "POST", "/v1/execute", body=body, headers=headers)
    second = call(app, "POST", "/v1/execute", body=body, headers=replay_headers)
    assert first.status_code == 200
    assert second.status_code == 200
    first_payload = first.json()
    second_payload = second.json()
    assert second.headers["idempotent-replayed"] == "true"
    assert second_payload["idempotency"]["replayed"] is True
    assert second_payload["executionId"] == first_payload["executionId"]

    different_body = request_body(request_id=request_id, message="different")
    conflict_headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=different_body,
        request_id=request_id,
        idempotency_key="idem-same",
    )
    conflict = call(app, "POST", "/v1/execute", body=different_body, headers=conflict_headers)
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "idempotency_conflict"


def test_schema_and_surface_rejections_are_bounded():
    app, config = _app()
    request_id = "req-schema-0000001"
    base = json.loads(request_body(request_id=request_id))

    cases = []
    extra = {**base, "unexpected": True}
    cases.append((json.dumps(extra, separators=(",", ":")).encode(), 422, "validation_failed"))
    non_noop = {**base, "operation": "shell"}
    cases.append((json.dumps(non_noop, separators=(",", ":")).encode(), 422, "validation_failed"))
    wrong_principal = {**base, "principal": {"agentId": 7, "source": "ai"}}
    cases.append((json.dumps(wrong_principal, separators=(",", ":")).encode(), 401, "unauthenticated"))
    too_many = {**base, "payload": {"attributes": [{"key": f"k{i}", "value": "v"} for i in range(9)]}}
    cases.append((json.dumps(too_many, separators=(",", ":")).encode(), 422, "validation_failed"))

    for body, expected_status, expected_code in cases:
        headers = signed_headers(
            config,
            method="POST",
            path="/v1/execute",
            body=body,
            request_id=request_id,
            idempotency_key=f"idem-{expected_status}-{len(body)}",
        )
        response = call(app, "POST", "/v1/execute", body=body, headers=headers)
        assert response.status_code == expected_status
        payload = response.json()
        assert payload["error"]["code"] == expected_code
        assert len(response.content) <= 2048
        assert "Traceback" not in response.text

    body = request_body(request_id=request_id)
    headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        request_id=request_id,
        idempotency_key="idem-media",
    )
    response = call(app, "POST", "/v1/execute", body=body, headers={**headers, "Content-Type": "text/plain"})
    assert response.status_code == 415


def test_unknown_routes_methods_and_disabled_execution():
    app, config = _app(enabled=False)
    headers = signed_headers(config, method="GET", path="/v1/nope", body=b"")
    assert call(app, "GET", "/v1/nope", headers=headers).status_code == 404
    assert call(app, "GET", "/docs", headers=headers).status_code == 404
    assert call(app, "POST", "/v1/health", body=b"", headers=headers).status_code == 405

    body = request_body(request_id="req-disabled-00001")
    headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        request_id="req-disabled-00001",
        idempotency_key="idem-disabled",
    )
    response = call(app, "POST", "/v1/execute", body=body, headers=headers)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "unavailable"
