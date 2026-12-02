from __future__ import annotations

import time

import pytest
from helpers import TEST_KEY, TEST_KEYRING, make_config, signed_headers

from app.auth import AuthFailure, authenticate
from app.cache import BoundedTTLCache
from app.config import ConfigError, parse_keyring
from app.contract import b64u, hmac_b64u, request_canonical, response_canonical, sha256_b64u


def _authenticate(config, headers, body=b"", method="POST", path="/v1/execute", nonce_cache=None):
    raw = [(key.lower().encode("latin-1"), value.encode("latin-1")) for key, value in headers.items()]
    return authenticate(
        method=method,
        path=path,
        raw_headers=raw,
        body=body,
        config=config,
        nonce_cache=nonce_cache if nonce_cache is not None else BoundedTTLCache(64, 60),
    )


def test_parse_keyring_strict_and_rotation_overlap():
    first = b64u(b"a" * 32)
    second = b64u(b"b" * 32)
    keyring = parse_keyring(f"k1:{first},k0:{second}")
    assert keyring == {"k1": b"a" * 32, "k0": b"b" * 32}
    with pytest.raises(ConfigError):
        parse_keyring(f"k1:{first},k1:{second}")
    with pytest.raises(ConfigError):
        parse_keyring("BAD KEY:value")
    with pytest.raises(ConfigError):
        parse_keyring(f"k1:{b64u(b'short')}")


def test_signature_accepted_and_nonce_replay_rejected():
    config = make_config()
    nonce_cache = BoundedTTLCache(64, 60)
    body = b'{"hello":"world"}'
    headers = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        idempotency_key="idem-1",
        nonce=b64u(b"n" * 16),
    )
    context = _authenticate(config, headers, body=body, nonce_cache=nonce_cache)
    assert context.agent_id == 0
    assert context.request_hash == sha256_b64u(body)
    with pytest.raises(AuthFailure) as exc:
        _authenticate(config, headers, body=body, nonce_cache=nonce_cache)
    assert exc.value.http_status == 401
    assert "nonce" in exc.value.message.lower()


def test_bad_signature_stale_timestamp_and_body_tamper_rejected():
    config = make_config()
    body = b'{"a":1}'
    headers = signed_headers(config, method="POST", path="/v1/execute", body=body, idempotency_key="idem-1")
    tampered = dict(headers)
    tampered["Authorization"] = "Sidecar-HMAC-SHA256 " + "A" * 43
    with pytest.raises(AuthFailure):
        _authenticate(config, tampered, body=body)

    stale = signed_headers(
        config,
        method="POST",
        path="/v1/execute",
        body=body,
        idempotency_key="idem-1",
        timestamp=str(int(time.time()) - 3600),
    )
    with pytest.raises(AuthFailure) as exc:
        _authenticate(config, stale, body=body)
    assert "stale" in exc.value.message.lower()

    with pytest.raises(AuthFailure) as exc:
        _authenticate(config, headers, body=b'{"a":2}')
    assert "body hash" in exc.value.message.lower()


def test_cookie_forwarded_and_contract_mismatch_rejected():
    config = make_config()
    body = b""
    headers = signed_headers(config, method="GET", path="/v1/health", body=body)
    with_cookie = {**headers, "Cookie": "session=secret"}
    with pytest.raises(AuthFailure) as exc:
        _authenticate(config, with_cookie, body=body, method="GET", path="/v1/health")
    assert exc.value.http_status == 400

    forwarded = {**headers, "X-Forwarded-For": "203.0.113.1"}
    with pytest.raises(AuthFailure) as exc:
        _authenticate(config, forwarded, body=body, method="GET", path="/v1/health")
    assert exc.value.http_status == 400

    mismatched = signed_headers(
        config,
        method="GET",
        path="/v1/health",
        body=body,
        contract_version="sidecar.v2",
    )
    with pytest.raises(AuthFailure) as exc:
        _authenticate(config, mismatched, body=body, method="GET", path="/v1/health")
    assert exc.value.http_status == 426


def test_known_canonical_vector():
    key = bytes(range(32))
    body = b'{"contractVersion":"sidecar.v1"}'
    body_hash = sha256_b64u(body)
    canonical = request_canonical(
        key_id="k1",
        timestamp="1764655200",
        nonce=b64u(b"n" * 16),
        method="POST",
        path="/v1/execute",
        contract_version="sidecar.v1",
        request_id="req-0000000000000001",
        agent_id="0",
        idempotency_key="idem-vector-1",
        body_sha256=body_hash,
    )
    signature = hmac_b64u(key, canonical)
    assert body_hash == "0QrMwmUQWZ8uHci4s1WEVFIC2uv70SkjEuv-3Is6xbY"
    assert signature == "oncj20e55hUOZ9CJ1zmQaaqdQ54nZeyqYwvVQmgl_Xg"
    assert canonical.splitlines()[0] == "sidecar-request-v1"

    response_canonical_text = response_canonical(
        key_id="k1",
        request_id="req-0000000000000001",
        request_hash="k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg",
        body_sha256="kJDyWOrPhXf5Aif_9-4qThv7hucqWBS_z1KLeWqtrBU",
    )
    assert response_canonical_text.splitlines()[0] == "sidecar-response-v1"
    assert hmac_b64u(key, response_canonical_text) == "QyxfmUsoD2x1p1n1o2v-U3m4QVV0bKPGYExRudKHO_0"
    assert TEST_KEY == key
    assert "k1" in TEST_KEYRING
