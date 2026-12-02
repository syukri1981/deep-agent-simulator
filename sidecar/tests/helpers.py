"""Test helpers for signed sidecar requests and response verification."""

from __future__ import annotations

import json
import secrets
import time
from dataclasses import replace
from typing import Any

import httpx

from app.config import Config
from app.contract import (
    b64u,
    hmac_b64u,
    request_canonical,
    response_canonical,
    sha256_b64u,
)

TEST_KEY = bytes(range(32))
TEST_KEYRING = {"k1": TEST_KEY, "k0": b"y" * 32}


def make_config(**overrides: Any) -> Config:
    base = Config(
        keyring=dict(TEST_KEYRING),
        active_key_id="k1",
        enabled=True,
        request_timeout_ms=500,
        max_body_bytes=16_384,
        idempotency_ttl_seconds=60,
        idempotency_max_entries=64,
    )
    return replace(base, **overrides)


def signed_headers(
    config: Config,
    *,
    method: str,
    path: str,
    body: bytes,
    key_id: str = "k1",
    agent_id: int = 0,
    request_id: str | None = None,
    idempotency_key: str = "",
    timestamp: str | None = None,
    nonce: str | None = None,
    traceparent: str | None = None,
    contract_version: str | None = None,
) -> dict[str, str]:
    timestamp = timestamp or str(int(time.time()))
    nonce = nonce or b64u(secrets.token_bytes(16))
    request_id = request_id or f"req-{secrets.token_hex(12)}"
    body_hash = sha256_b64u(body)
    canonical = request_canonical(
        key_id=key_id,
        timestamp=timestamp,
        nonce=nonce,
        method=method.upper(),
        path=path,
        contract_version=contract_version or config.contract_version,
        request_id=request_id,
        agent_id=str(agent_id),
        idempotency_key=idempotency_key,
        body_sha256=body_hash,
    )
    headers = {
        "X-Sidecar-Contract-Version": contract_version or config.contract_version,
        "X-Sidecar-Key-Id": key_id,
        "X-Sidecar-Timestamp": timestamp,
        "X-Sidecar-Nonce": nonce,
        "X-Sidecar-Request-Id": request_id,
        "X-Sidecar-Agent-Id": str(agent_id),
        "X-Sidecar-Body-SHA256": body_hash,
        "Authorization": f"Sidecar-HMAC-SHA256 {hmac_b64u(config.keyring[key_id], canonical)}",
    }
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key
    if method.upper() == "POST":
        headers["Content-Type"] = "application/json"
    if traceparent:
        headers["traceparent"] = traceparent
    return headers


def request_body(
    *,
    request_id: str,
    agent_id: int = 0,
    message: str | None = "hello",
    attributes: list[dict[str, str]] | None = None,
    operation: str = "noop",
) -> bytes:
    principal = {"agentId": agent_id, "source": "control-plane" if agent_id == 0 else "ai"}
    payload: dict[str, Any] = {}
    if message is not None:
        payload["message"] = message
    if attributes is not None:
        payload["attributes"] = attributes
    return json.dumps(
        {
            "contractVersion": "sidecar.v1",
            "requestId": request_id,
            "operation": operation,
            "principal": principal,
            "payload": payload,
        },
        separators=(",", ":"),
    ).encode("utf-8")


async def async_request(
    app: Any,
    method: str,
    path: str,
    *,
    body: bytes = b"",
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://sidecar.test") as client:
        return await client.request(method, path, content=body, headers=headers)


def call(
    app: Any,
    method: str,
    path: str,
    *,
    body: bytes = b"",
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    import asyncio

    return asyncio.run(async_request(app, method, path, body=body, headers=headers))


def verify_response(
    config: Config,
    response: httpx.Response,
    *,
    request_id: str,
    request_hash: str,
) -> dict[str, Any]:
    key_id = response.headers["x-sidecar-key-id"]
    body_hash = response.headers["x-sidecar-body-sha256"]
    signature = response.headers["x-sidecar-signature"]
    assert body_hash == sha256_b64u(response.content)
    canonical = response_canonical(
        key_id=key_id,
        request_id=request_id,
        request_hash=request_hash,
        body_sha256=body_hash,
    )
    assert signature == hmac_b64u(config.keyring[key_id], canonical)
    return json.loads(response.content)
