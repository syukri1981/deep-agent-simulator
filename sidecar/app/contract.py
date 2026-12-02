"""Deterministic signing and hashing primitives for sidecar.v1.

Canonical strings are line-oriented rather than JSON-canonicalized so Python and
Node produce identical bytes without a shared JSON canonicalization library.
"""

from __future__ import annotations

import base64
import hashlib
import hmac


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64u_decode(value: str) -> bytes:
    padded = value + "=" * ((4 - len(value) % 4) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def sha256_bytes(data: bytes) -> bytes:
    return hashlib.sha256(data).digest()


def sha256_b64u(data: bytes) -> str:
    return b64u(sha256_bytes(data))


def hmac_b64u(key: bytes, canonical: str) -> str:
    return b64u(hmac.new(key, canonical.encode("utf-8"), hashlib.sha256).digest())


def constant_time_equals(left: str, right: str) -> bool:
    return hmac.compare_digest(left.encode("utf-8"), right.encode("utf-8"))


def request_canonical(
    *,
    key_id: str,
    timestamp: str,
    nonce: str,
    method: str,
    path: str,
    contract_version: str,
    request_id: str,
    agent_id: str,
    idempotency_key: str,
    body_sha256: str,
) -> str:
    return "\n".join(
        [
            "sidecar-request-v1",
            key_id,
            timestamp,
            nonce,
            method,
            path,
            contract_version,
            request_id,
            agent_id,
            idempotency_key,
            body_sha256,
        ]
    )


def response_canonical(
    *,
    key_id: str,
    request_id: str,
    request_hash: str,
    body_sha256: str,
) -> str:
    return "\n".join(
        [
            "sidecar-response-v1",
            key_id,
            request_id,
            request_hash,
            body_sha256,
        ]
    )
