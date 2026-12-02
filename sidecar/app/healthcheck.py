"""Container healthcheck: authenticated GET /v1/health over loopback."""

from __future__ import annotations

import http.client
import json
import secrets
import sys
import time

from . import CONTRACT_VERSION
from .config import Config, ConfigError, load_config
from .contract import hmac_b64u, request_canonical, response_canonical, sha256_b64u


def _signed_headers(config: Config, method: str, path: str, body: bytes) -> dict[str, str]:
    timestamp = str(int(time.time()))
    nonce = secrets.token_urlsafe(24)
    request_id = f"health-{secrets.token_hex(12)}"
    body_hash = sha256_b64u(body)
    canonical = request_canonical(
        key_id=config.active_key_id,
        timestamp=timestamp,
        nonce=nonce,
        method=method,
        path=path,
        contract_version=CONTRACT_VERSION,
        request_id=request_id,
        agent_id="0",
        idempotency_key="",
        body_sha256=body_hash,
    )
    key = config.active_key
    assert key is not None
    return {
        "X-Sidecar-Contract-Version": CONTRACT_VERSION,
        "X-Sidecar-Key-Id": config.active_key_id,
        "X-Sidecar-Timestamp": timestamp,
        "X-Sidecar-Nonce": nonce,
        "X-Sidecar-Request-Id": request_id,
        "X-Sidecar-Agent-Id": "0",
        "X-Sidecar-Body-SHA256": body_hash,
        "Authorization": f"Sidecar-HMAC-SHA256 {hmac_b64u(key, canonical)}",
        "traceparent": f"00-{'0' * 31}1-{secrets.token_hex(8)}-01",
    }


def main() -> int:
    try:
        config = load_config()
    except ConfigError:
        return 1
    if not config.auth_configured or config.contract_version != CONTRACT_VERSION:
        return 1
    body = b""
    headers = _signed_headers(config, "GET", "/v1/health", body)
    try:
        connection = http.client.HTTPConnection("127.0.0.1", config.port, timeout=2)
        connection.request("GET", "/v1/health", body=body, headers=headers)
        response = connection.getresponse()
        response_body = response.read(9_000)
        if response.status != 200:
            return 1
        payload = json.loads(response_body)
        if payload.get("status") != "ok" or payload.get("contractVersion") != CONTRACT_VERSION:
            return 1
        key_id = response.getheader("X-Sidecar-Key-Id")
        body_hash = response.getheader("X-Sidecar-Body-SHA256")
        signature = response.getheader("X-Sidecar-Signature")
        request_id = response.getheader("X-Sidecar-Request-Id") or payload.get("requestId", "")
        if not key_id or not body_hash or not signature or key_id not in (config.keyring or {}):
            return 1
        if body_hash != sha256_b64u(response_body):
            return 1
        canonical = response_canonical(
            key_id=key_id,
            request_id=request_id,
            request_hash=sha256_b64u(body),
            body_sha256=body_hash,
        )
        expected = hmac_b64u((config.keyring or {})[key_id], canonical)
        if not secrets.compare_digest(signature, expected):
            return 1
        return 0
    except Exception:
        return 1
    finally:
        try:
            connection.close()
        except Exception:  # noqa: S110 - healthcheck exit status is the only signal
            pass


if __name__ == "__main__":
    sys.exit(main())
