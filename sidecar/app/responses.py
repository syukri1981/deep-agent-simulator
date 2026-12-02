"""Bounded JSON responses and response-authenticity signing."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import Request, Response

from . import CONTRACT_VERSION, SERVICE_NAME
from .config import Config
from .contract import hmac_b64u, response_canonical, sha256_b64u
from .schemas import ErrorBody, ErrorDetail, ErrorResponse

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
_B64URL_32_RE = re.compile(r"^[A-Za-z0-9_-]{43}$")


def raw_headers(request: Request) -> list[tuple[bytes, bytes]]:
    return list(request.scope.get("headers", []))


def safe_request_id(request: Request) -> str:
    value = request.headers.get("x-sidecar-request-id", "")
    return value if _REQUEST_ID_RE.fullmatch(value) else ""


def safe_request_hash(request: Request, body: bytes) -> str:
    supplied = request.headers.get("x-sidecar-body-sha256", "")
    if _B64URL_32_RE.fullmatch(supplied):
        return supplied
    return sha256_b64u(body)


def json_bytes(model: Any) -> bytes:
    if hasattr(model, "model_dump_json"):
        return model.model_dump_json().encode("utf-8")
    return json.dumps(model, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def signed_response(
    request: Request,
    config: Config,
    *,
    body: bytes,
    status_code: int,
    request_id: str,
    request_hash: str,
    extra_headers: dict[str, str] | None = None,
) -> Response:
    headers = {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Sidecar-Contract-Version": config.contract_version,
        "X-Sidecar-Service-Version": config.service_version,
    }
    if extra_headers:
        headers.update(extra_headers)

    key = config.active_key
    if key is not None:
        body_hash = sha256_b64u(body)
        canonical = response_canonical(
            key_id=config.active_key_id,
            request_id=request_id,
            request_hash=request_hash,
            body_sha256=body_hash,
        )
        headers["X-Sidecar-Key-Id"] = config.active_key_id
        headers["X-Sidecar-Body-SHA256"] = body_hash
        headers["X-Sidecar-Signature"] = hmac_b64u(key, canonical)

    return Response(content=body, status_code=status_code, media_type="application/json", headers=headers)


def error_response(
    request: Request,
    config: Config,
    *,
    status_code: int,
    code: str,
    message: str,
    retryable: bool = False,
    details: list[ErrorDetail] | None = None,
    trace_id: str | None = None,
    request_id: str | None = None,
    request_hash: str | None = None,
    extra_headers: dict[str, str] | None = None,
) -> Response:
    body_model = ErrorResponse(
        contractVersion=CONTRACT_VERSION,
        service=SERVICE_NAME,
        requestId=request_id if request_id is not None else (safe_request_id(request) or None),
        traceId=trace_id,
        status="error",
        error=ErrorBody(
            code=code,  # type: ignore[arg-type]
            message=message[:256],
            retryable=retryable,
            details=(details or [])[:8],
        ),
    )
    body = json_bytes(body_model)
    if len(body) > config.max_error_bytes:
        body_model = ErrorResponse(
            contractVersion=CONTRACT_VERSION,
            service=SERVICE_NAME,
            requestId=None,
            traceId=None,
            status="error",
            error=ErrorBody(code=code, message=message[:128], retryable=retryable),  # type: ignore[arg-type]
        )
        body = json_bytes(body_model)
    raw_body = request.scope.get("state", {}).get("raw_body", b"")
    return signed_response(
        request,
        config,
        body=body,
        status_code=status_code,
        request_id=request_id if request_id is not None else safe_request_id(request),
        request_hash=request_hash if request_hash is not None else safe_request_hash(request, raw_body),
        extra_headers=extra_headers,
    )
