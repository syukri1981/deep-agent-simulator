"""Bounded, redacted JSON telemetry to stdout.

No request/response bodies, payload text, credentials, cookies, nonces,
raw idempotency keys, environment values, or stack traces are emitted.
"""

from __future__ import annotations

import json
import re
import secrets
import sys
import threading
from datetime import UTC, datetime
from typing import Any

_TRACEPARENT_RE = re.compile(r"^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$")
_LOCK = threading.Lock()


def utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_hex(bytes_count: int) -> str:
    return secrets.token_hex(bytes_count)


def parse_traceparent(value: str | None) -> dict[str, str | None]:
    """Return a child span context; invalid input gets a fresh trace."""
    if value:
        match = _TRACEPARENT_RE.fullmatch(value.strip())
        if match and match.group(1) == "00":
            version, trace_id, parent_span, flags = match.groups()
            if trace_id != "0" * 32 and parent_span != "0" * 16:
                span_id = new_hex(8)
                return {
                    "trace_id": trace_id,
                    "span_id": span_id,
                    "parent_span_id": parent_span,
                    "traceparent": f"{version}-{trace_id}-{span_id}-{flags}",
                    "tracestate": None,
                }
    trace_id = new_hex(16)
    span_id = new_hex(8)
    return {
        "trace_id": trace_id,
        "span_id": span_id,
        "parent_span_id": None,
        "traceparent": f"00-{trace_id}-{span_id}-01",
        "tracestate": None,
    }


def emit(event: str, *, max_chars: int = 4096, **fields: Any) -> None:
    record: dict[str, Any] = {"ts": utc_now(), "level": "info", "event": event}
    for key, value in fields.items():
        if value is not None:
            record[key] = value
    line = json.dumps(record, ensure_ascii=False, separators=(",", ":"), default=str)
    if len(line) > max_chars:
        minimal: dict[str, Any] = {"ts": record["ts"], "level": "info", "event": event, "truncated": True}
        for key in ("requestId", "traceId", "errorCode"):
            if key in record:
                minimal[key] = record[key]
        line = json.dumps(minimal, ensure_ascii=False, separators=(",", ":"), default=str)
        if len(line) > max_chars:
            line = line[: max_chars - 1] + "}"
    with _LOCK:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def idempotency_key_hash(key: str) -> str:
    import hashlib

    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]
