"""Sandbox-only HMAC protocol; independent of the sidecar and MCP keyrings."""

import base64
from dataclasses import dataclass
import hashlib
import hmac
import re
from threading import Lock
import time

_ID = re.compile(r"[A-Za-z0-9_-]{16,64}\Z")
_KEY = re.compile(r"[a-z0-9_-]{1,32}\Z")
_MAC = re.compile(r"[A-Za-z0-9_-]{43}\Z")
_TIME = re.compile(r"[0-9]{1,12}\Z")
_PATH = re.compile(r"/v1/(?:health|ready|execute|cancel|artifacts/[a-f0-9]{64})\Z")


class AuthenticationError(ValueError):
    def __init__(self) -> None:
        super().__init__("Sandbox authentication failed.")


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def load_keyring(raw: str) -> dict[str, bytes]:
    if not raw or len(raw) > 2048:
        raise AuthenticationError()
    keys = {}
    for entry in raw.split(","):
        name, separator, secret = entry.partition(":")
        if not separator or not _KEY.fullmatch(name) or name in keys or not _MAC.fullmatch(secret):
            raise AuthenticationError()
        decoded = base64.urlsafe_b64decode(secret + "=")
        if _b64(decoded) != secret or decoded in keys.values():
            raise AuthenticationError()
        keys[name] = decoded
    return keys


def _sign(secret: bytes, fields: tuple[str, ...], body: bytes) -> str:
    canonical = "\n".join((*fields, hashlib.sha256(body).hexdigest())).encode("ascii")
    return _b64(hmac.digest(secret, canonical, "sha256"))


@dataclass(frozen=True, slots=True)
class AuthenticatedRequest:
    key_id: str
    request_id: str
    trace_id: str
    nonce: str
    method: str
    path: str


class SandboxAuthenticator:
    def __init__(self, keys: dict[str, bytes], active_key_id: str, *, capacity: int = 4096) -> None:
        if active_key_id not in keys or not 1 <= capacity <= 65536:
            raise AuthenticationError()
        self._keys = keys.copy()
        self._active = active_key_id
        self._capacity = capacity
        self._seen: dict[tuple[str, str], int] = {}
        self._lock = Lock()

    def authenticate(self, method: str, path: str, headers: list[tuple[bytes, bytes]], body: bytes) -> AuthenticatedRequest:
        if len(headers) > 64 or len(body) > 1_572_864 or not _PATH.fullmatch(path):
            raise AuthenticationError()
        if method != ("POST" if path in {"/v1/execute", "/v1/cancel"} else "GET"):
            raise AuthenticationError()
        values = {}
        for name, value in headers:
            name = name.lower()
            if (name in values or len(name) > 128 or len(value) > 2048
                or name in {b"cookie", b"forwarded", b"x-real-ip", b"x-original-url", b"origin", b"referer"}
                or name.startswith(b"sec-fetch-")
                or name.startswith((b"x-forwarded-", b"x-user-", b"x-session-"))):
                raise AuthenticationError()
            values[name] = value.decode("latin-1")
        key, request, trace, nonce, stamp = (values.get(b"x-sandbox-" + field, "") for field in
                                              (b"key-id", b"request-id", b"trace-id", b"nonce", b"timestamp"))
        if key not in self._keys or not all(_ID.fullmatch(item) for item in (request, trace, nonce)) or not _TIME.fullmatch(stamp):
            raise AuthenticationError()
        scheme = "Sandbox-HMAC-SHA256 "
        authorization = values.get(b"authorization", "")
        mac = authorization.removeprefix(scheme)
        now = int(time.time())
        if (not authorization.startswith(scheme) or not _MAC.fullmatch(mac) or abs(now - int(stamp)) > 30
            or not hmac.compare_digest(mac, _sign(self._keys[key], ("sandbox.v1", "request", method, path, key, request, trace, nonce, stamp), body))):
            raise AuthenticationError()
        with self._lock:
            for seen, expiry in tuple(self._seen.items()):
                if expiry < now:
                    del self._seen[seen]
            identity = (key, nonce)
            if identity in self._seen or len(self._seen) >= self._capacity:
                raise AuthenticationError()
            self._seen[identity] = int(stamp) + 30
        return AuthenticatedRequest(key, request, trace, nonce, method, path)

    def sign_response(self, request: AuthenticatedRequest, status: int, body: bytes) -> dict[str, str]:
        key = self._active
        fields = ("sandbox.v1", "response", request.method, request.path, request.key_id, key,
                  request.request_id, request.trace_id, request.nonce, str(status))
        return {"x-sandbox-key-id": key, "x-sandbox-request-id": request.request_id, "x-sandbox-trace-id": request.trace_id,
                "x-sandbox-body-sha256": hashlib.sha256(body).hexdigest(), "x-sandbox-signature": _sign(self._keys[key], fields, body)}
