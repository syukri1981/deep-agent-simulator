"""Strict, bounded environment configuration.

The sidecar receives only SIDECAR_* variables. It never reads primary-database,
control-plane, approval, session, MCP, provider, or browser-cookie settings.
"""

from __future__ import annotations

import base64
import binascii
import os
import re
from dataclasses import dataclass

from . import CONTRACT_VERSION, SERVICE_NAME, SERVICE_VERSION

_KEY_ID_RE = re.compile(r"^[a-z0-9_-]{1,32}$")
_B64URL_RE = re.compile(r"^[A-Za-z0-9_-]+$")


class ConfigError(ValueError):
    """A safe, bounded configuration error."""


def env_exact_true(name: str) -> bool:
    """The canonical literal gate: only the exact string "true" enables."""
    return os.environ.get(name) == "true"


def _bounded_int(name: str, default: int, minimum: int, maximum: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw == "":
        return default
    if not re.fullmatch(r"-?[0-9]{1,10}", raw):
        raise ConfigError(f"{name} must be an integer")
    value = int(raw)
    return max(minimum, min(maximum, value))


def _decode_secret(value: str) -> bytes:
    if not _B64URL_RE.fullmatch(value):
        raise ConfigError("keyring secret must be unpadded base64url")
    try:
        padded = value + "=" * ((4 - len(value) % 4) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
    except (binascii.Error, UnicodeEncodeError) as exc:
        raise ConfigError("keyring secret is not valid base64url") from exc
    if len(decoded) < 32:
        raise ConfigError("keyring secret must decode to at least 32 bytes")
    return decoded


def parse_keyring(raw: str) -> dict[str, bytes]:
    """Parse `keyId:base64url(secret),keyId2:base64url(secret)` strictly."""
    if raw == "":
        return {}
    keyring: dict[str, bytes] = {}
    for entry in raw.split(","):
        if entry.count(":") != 1:
            raise ConfigError("keyring entries must be keyId:base64url(secret)")
        key_id, encoded = entry.split(":", 1)
        if not _KEY_ID_RE.fullmatch(key_id):
            raise ConfigError("keyring key id is invalid")
        if key_id in keyring:
            raise ConfigError("duplicate keyring key id")
        keyring[key_id] = _decode_secret(encoded)
    return keyring


@dataclass(frozen=True, slots=True)
class Config:
    service_name: str = SERVICE_NAME
    service_version: str = SERVICE_VERSION
    contract_version: str = CONTRACT_VERSION
    enabled: bool = False
    keyring: dict[str, bytes] | None = None
    active_key_id: str = ""
    max_body_bytes: int = 16_384
    request_timeout_ms: int = 1_000
    idempotency_ttl_seconds: int = 600
    idempotency_max_entries: int = 1_024
    timestamp_skew_seconds: int = 60
    nonce_max_entries: int = 4_096
    nonce_ttl_seconds: int = 300
    max_response_bytes: int = 8_192
    max_error_bytes: int = 2_048
    max_log_chars: int = 4_096
    host: str = "0.0.0.0"  # noqa: S104 - container-only listener; compose publishes no port
    port: int = 8080

    @property
    def auth_configured(self) -> bool:
        return bool(self.keyring) and self.active_key_id in (self.keyring or {})

    @property
    def active_key(self) -> bytes | None:
        if not self.auth_configured:
            return None
        assert self.keyring is not None
        return self.keyring[self.active_key_id]

    def readiness_issues(self) -> list[str]:
        issues: list[str] = []
        if self.contract_version != CONTRACT_VERSION:
            issues.append("contract_version_mismatch")
        if not self.keyring:
            issues.append("auth_keyring_empty")
        elif not self.active_key_id:
            issues.append("active_key_id_missing")
        elif self.active_key_id not in self.keyring:
            issues.append("active_key_id_unknown")
        if not self.enabled:
            issues.append("execution_disabled")
        return issues


def load_config() -> Config:
    contract_version = os.environ.get("SIDECAR_CONTRACT_VERSION", CONTRACT_VERSION)
    keyring_raw = os.environ.get("SIDECAR_AUTH_KEYRING", "")
    active_key_id = os.environ.get("SIDECAR_AUTH_ACTIVE_KEY_ID", "")
    keyring = parse_keyring(keyring_raw)
    if active_key_id and not _KEY_ID_RE.fullmatch(active_key_id):
        raise ConfigError("SIDECAR_AUTH_ACTIVE_KEY_ID is invalid")
    return Config(
        contract_version=contract_version,
        enabled=env_exact_true("SIDECAR_ENABLED"),
        keyring=keyring,
        active_key_id=active_key_id,
        max_body_bytes=_bounded_int("SIDECAR_MAX_BODY_BYTES", 16_384, 1_024, 65_536),
        request_timeout_ms=_bounded_int("SIDECAR_REQUEST_TIMEOUT_MS", 1_000, 50, 5_000),
        idempotency_ttl_seconds=_bounded_int("SIDECAR_IDEMPOTENCY_TTL_SECONDS", 600, 30, 3_600),
        idempotency_max_entries=_bounded_int("SIDECAR_IDEMPOTENCY_MAX_ENTRIES", 1_024, 64, 8_192),
        port=_bounded_int("SIDECAR_PORT", 8080, 1, 65_535),
    )
