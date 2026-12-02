"""HMAC-SHA256 request authentication and replay protection."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass

from .cache import BoundedTTLCache
from .config import Config
from .contract import (
    b64u_decode,
    constant_time_equals,
    hmac_b64u,
    request_canonical,
    sha256_b64u,
)

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
_KEY_ID_RE = re.compile(r"^[a-z0-9_-]{1,32}$")
_B64URL_32_RE = re.compile(r"^[A-Za-z0-9_-]{43}$")
_NONCE_RE = re.compile(r"^[A-Za-z0-9_-]{22,43}$")
_AUTH_RE = re.compile(r"^Sidecar-HMAC-SHA256 ([A-Za-z0-9_-]{43})$")
_IDEMPOTENCY_RE = re.compile(r"^[\x21-\x7e]{1,128}$")
_FORBIDDEN_BROWSER_HEADERS = frozenset(
    ("cookie", "forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "x-original-url")
)
_FORBIDDEN_BROWSER_PREFIXES = ("x-forwarded-", "x-user-", "x-session-")


class AuthFailure(Exception):
    def __init__(
        self,
        http_status: int,
        code: str,
        message: str,
        *,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.http_status = http_status
        self.code = code
        self.message = message
        self.retryable = retryable


@dataclass(frozen=True, slots=True)
class AuthContext:
    key_id: str
    request_id: str
    agent_id: int
    idempotency_key: str
    request_hash: str
    traceparent: str | None
    tracestate: str | None


def _single_headers(raw_headers: list[tuple[bytes, bytes]]) -> dict[str, str]:
    headers: dict[str, str] = {}
    for raw_name, raw_value in raw_headers:
        try:
            name = raw_name.decode("latin-1").lower()
            value = raw_value.decode("latin-1")
        except UnicodeDecodeError as exc:
            raise AuthFailure(400, "invalid_request", "Invalid header encoding.") from exc
        if name in headers:
            raise AuthFailure(401, "unauthenticated", "Duplicate authentication header.")
        headers[name] = value
    return headers


def _required(headers: dict[str, str], name: str, max_length: int = 256) -> str:
    value = headers.get(name)
    if value is None or value == "" or len(value) > max_length:
        raise AuthFailure(401, "unauthenticated", "Missing or invalid authentication header.")
    return value


def _decode_32(value: str, field_name: str) -> bytes:
    if not _B64URL_32_RE.fullmatch(value):
        raise AuthFailure(401, "unauthenticated", f"Invalid {field_name}.")
    try:
        decoded = b64u_decode(value)
    except Exception as exc:
        raise AuthFailure(401, "unauthenticated", f"Invalid {field_name}.") from exc
    if len(decoded) != 32:
        raise AuthFailure(401, "unauthenticated", f"Invalid {field_name}.")
    return decoded


def authenticate(
    *,
    method: str,
    path: str,
    raw_headers: list[tuple[bytes, bytes]],
    body: bytes,
    config: Config,
    nonce_cache: BoundedTTLCache[str],
) -> AuthContext:
    headers = _single_headers(raw_headers)

    if any(
        name in _FORBIDDEN_BROWSER_HEADERS
        or name.startswith(_FORBIDDEN_BROWSER_PREFIXES)
        for name in headers
    ):
        raise AuthFailure(
            400,
            "invalid_request",
            "Browser credentials and forwarded identity headers are not accepted.",
        )

    if "authorization" not in headers:
        raise AuthFailure(401, "unauthenticated", "A valid sidecar authorization header is required.")

    contract_version = headers.get("x-sidecar-contract-version")
    if contract_version != config.contract_version:
        raise AuthFailure(
            426,
            "unsupported_contract_version",
            "The requested sidecar contract version is not supported.",
        )

    if not config.auth_configured:
        raise AuthFailure(503, "unavailable", "Sidecar authentication is not configured.", retryable=True)

    key_id = _required(headers, "x-sidecar-key-id", 32)
    if not _KEY_ID_RE.fullmatch(key_id) or key_id not in (config.keyring or {}):
        raise AuthFailure(401, "unauthenticated", "Unknown sidecar key id.")

    timestamp = _required(headers, "x-sidecar-timestamp", 16)
    if not re.fullmatch(r"[0-9]{10}", timestamp):
        raise AuthFailure(401, "unauthenticated", "Invalid authentication timestamp.")
    if abs(int(time.time()) - int(timestamp)) > config.timestamp_skew_seconds:
        raise AuthFailure(401, "unauthenticated", "Stale authentication timestamp.")

    nonce = _required(headers, "x-sidecar-nonce", 64)
    if not _NONCE_RE.fullmatch(nonce):
        raise AuthFailure(401, "unauthenticated", "Invalid authentication nonce.")
    try:
        nonce_bytes = b64u_decode(nonce)
    except Exception as exc:
        raise AuthFailure(401, "unauthenticated", "Invalid authentication nonce.") from exc
    if not 16 <= len(nonce_bytes) <= 32:
        raise AuthFailure(401, "unauthenticated", "Invalid authentication nonce.")
    nonce_key = f"{key_id}:{nonce}"
    if nonce_cache.get(nonce_key) is not None:
        raise AuthFailure(401, "unauthenticated", "Replayed authentication nonce.")

    request_id = _required(headers, "x-sidecar-request-id", 64)
    if not _REQUEST_ID_RE.fullmatch(request_id):
        raise AuthFailure(401, "unauthenticated", "Invalid request id.")

    agent_raw = _required(headers, "x-sidecar-agent-id", 10)
    if not re.fullmatch(r"[0-9]{1,10}", agent_raw):
        raise AuthFailure(401, "unauthenticated", "Invalid agent id.")
    agent_id = int(agent_raw)
    if agent_id > 2_147_483_647:
        raise AuthFailure(401, "unauthenticated", "Invalid agent id.")

    supplied_body_hash = _required(headers, "x-sidecar-body-sha256", 64)
    _decode_32(supplied_body_hash, "body hash")
    body_hash = sha256_b64u(body)
    if not constant_time_equals(supplied_body_hash, body_hash):
        raise AuthFailure(401, "unauthenticated", "Request body hash mismatch.")

    authorization = _required(headers, "authorization", 128)
    match = _AUTH_RE.fullmatch(authorization)
    if not match:
        raise AuthFailure(401, "unauthenticated", "Invalid authorization scheme.")
    supplied_signature = match.group(1)

    idempotency_key = headers.get("idempotency-key", "")
    if idempotency_key:
        if not _IDEMPOTENCY_RE.fullmatch(idempotency_key):
            raise AuthFailure(401, "unauthenticated", "Invalid idempotency key.")
    elif method.upper() == "POST":
        raise AuthFailure(401, "unauthenticated", "Idempotency key is required.")

    canonical = request_canonical(
        key_id=key_id,
        timestamp=timestamp,
        nonce=nonce,
        method=method.upper(),
        path=path,
        contract_version=contract_version,
        request_id=request_id,
        agent_id=agent_raw,
        idempotency_key=idempotency_key,
        body_sha256=body_hash,
    )
    expected = hmac_b64u((config.keyring or {})[key_id], canonical)
    if not constant_time_equals(supplied_signature, expected):
        raise AuthFailure(401, "unauthenticated", "Invalid request signature.")

    nonce_cache.put(nonce_key, request_id)
    return AuthContext(
        key_id=key_id,
        request_id=request_id,
        agent_id=agent_id,
        idempotency_key=idempotency_key,
        request_hash=body_hash,
        traceparent=headers.get("traceparent"),
        tracestate=headers.get("tracestate"),
    )
