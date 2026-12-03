"""FastAPI application for the Phase 1B no-op sidecar."""

from __future__ import annotations

import asyncio
import json
import secrets
import time
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import API_PREFIX, CONTRACT_VERSION, SERVICE_NAME, SERVICE_VERSION
from .auth import AuthFailure, authenticate
from .cache import BoundedTTLCache, IdempotencyCache
from .config import Config, ConfigError, load_config
from .contract import sha256_b64u
from .middleware import SidecarGuardMiddleware
from .responses import error_response, json_bytes, raw_headers, signed_response
from .schemas import (
    ErrorDetail,
    ExecuteRequest,
    ExecuteResult,
    HealthResponse,
    IdempotencyInfo,
    NoopPayload,
    ReadyResponse,
    ResultPayload,
    Timing,
)
from .telemetry import emit, idempotency_key_hash, parse_traceparent, utc_now

_STARTED_AT = time.monotonic()


async def perform_noop(payload: NoopPayload) -> None:
    # The only Phase 1B operation: validate and hash; never echo, mutate, or call out.
    await asyncio.sleep(0)


def _config_or_fail_closed() -> tuple[Config, str | None]:
    try:
        return load_config(), None
    except ConfigError as exc:
        return Config(keyring={}, active_key_id="", enabled=False), str(exc)


def create_app(config: Config | None = None, *, config_error: str | None = None) -> FastAPI:
    if config is None:
        config, config_error = _config_or_fail_closed()

    app = FastAPI(
        title="KIRIN DeepAgent Sidecar",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        debug=False,
    )
    app.router.redirect_slashes = False
    app.state.config = config
    app.state.config_error = config_error
    app.state.nonce_cache = BoundedTTLCache(config.nonce_max_entries, config.nonce_ttl_seconds)
    app.state.idempotency_cache = IdempotencyCache(config.idempotency_max_entries, config.idempotency_ttl_seconds)
    app.add_middleware(SidecarGuardMiddleware)

    def current_config(request: Request) -> Config:
        return request.app.state.config

    def trace_for(request: Request) -> dict[str, str | None]:
        return parse_traceparent(request.headers.get("traceparent"))

    def authenticate_request(request: Request) -> Any:
        cfg = current_config(request)
        body = request.scope.get("state", {}).get("raw_body", b"")
        return authenticate(
            method=request.method,
            path=request.url.path,
            raw_headers=raw_headers(request),
            body=body,
            config=cfg,
            nonce_cache=request.app.state.nonce_cache,
        )

    def auth_error(request: Request, failure: AuthFailure) -> Any:
        trace = trace_for(request)
        emit(
            "sidecar.auth.rejected",
            service=SERVICE_NAME,
            serviceVersion=SERVICE_VERSION,
            contractVersion=CONTRACT_VERSION,
            requestId=request.headers.get("x-sidecar-request-id"),
            traceId=trace["trace_id"],
            status="error",
            httpStatus=failure.http_status,
            errorCode=failure.code,
        )
        extra = {"X-Sidecar-Supported-Contract": CONTRACT_VERSION} if failure.http_status == 426 else None
        return error_response(
            request,
            current_config(request),
            status_code=failure.http_status,
            code=failure.code,
            message=failure.message,
            retryable=failure.retryable,
            trace_id=trace["trace_id"],
            extra_headers=extra,
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_exception(request: Request, exc: StarletteHTTPException) -> Any:
        mapping = {
            400: ("invalid_request", "The request is invalid."),
            401: ("unauthenticated", "Authentication is required."),
            403: ("forbidden", "The request is forbidden."),
            404: ("not_found", "The requested resource was not found."),
            405: ("method_not_allowed", "The HTTP method is not allowed."),
            413: ("payload_too_large", "Request body is too large."),
            415: ("unsupported_media_type", "Content-Type must be application/json."),
        }
        code, message = mapping.get(exc.status_code, ("invalid_request", "The request could not be processed."))
        headers = dict(exc.headers) if exc.headers else None
        return error_response(
            request,
            current_config(request),
            status_code=exc.status_code,
            code=code,
            message=message,
            trace_id=trace_for(request)["trace_id"],
            extra_headers=headers,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception(request: Request, exc: RequestValidationError) -> Any:
        return error_response(
            request,
            current_config(request),
            status_code=422,
            code="validation_failed",
            message="Request validation failed.",
            details=[
                ErrorDetail(
                    field=".".join(str(part) for part in error.get("loc", ()))[:128],
                    issue=str(error.get("type", "invalid"))[:128],
                )
                for error in exc.errors()[:8]
            ],
            trace_id=trace_for(request)["trace_id"],
        )

    @app.exception_handler(Exception)
    async def unhandled_exception(request: Request, exc: Exception) -> Any:
        emit("sidecar.request.failed", error_code="internal", error_class=type(exc).__name__)
        return error_response(
            request,
            current_config(request),
            status_code=500,
            code="internal",
            message="The sidecar could not complete the request.",
            trace_id=trace_for(request)["trace_id"],
        )

    @app.get(f"{API_PREFIX}/health")
    async def health(request: Request) -> Any:
        cfg = current_config(request)
        try:
            auth = authenticate_request(request)
        except AuthFailure as failure:
            return auth_error(request, failure)
        trace = trace_for(request)
        body = HealthResponse(
            contractVersion=CONTRACT_VERSION,
            service=SERVICE_NAME,
            serviceVersion=SERVICE_VERSION,
            requestId=auth.request_id,
            traceId=trace["trace_id"] or "",
            status="ok",
            time=utc_now(),
            uptimeSeconds=max(0, int(time.monotonic() - _STARTED_AT)),
        )
        emit(
            "sidecar.request.completed",
            service=SERVICE_NAME,
            serviceVersion=SERVICE_VERSION,
            contractVersion=CONTRACT_VERSION,
            requestId=auth.request_id,
            traceId=trace["trace_id"],
            spanId=trace["span_id"],
            parentSpanId=trace["parent_span_id"],
            principal=f"agent:{auth.agent_id}",
            operation="health",
            status="succeeded",
            httpStatus=200,
            latencyMs=0,
            requestBytes=len(request.scope.get("state", {}).get("raw_body", b"")),
        )
        return signed_response(
            request,
            cfg,
            body=json_bytes(body),
            status_code=200,
            request_id=auth.request_id,
            request_hash=auth.request_hash,
        )

    @app.get(f"{API_PREFIX}/ready")
    async def ready(request: Request) -> Any:
        cfg = current_config(request)
        try:
            auth = authenticate_request(request)
        except AuthFailure as failure:
            return auth_error(request, failure)
        trace = trace_for(request)
        issues = cfg.readiness_issues()
        config_error = request.app.state.config_error
        checks = {
            "config": config_error is None,
            "auth": cfg.auth_configured,
            "contract": cfg.contract_version == CONTRACT_VERSION,
            "idempotency": True,
            "execution": cfg.enabled,
        }
        is_ready = not issues and all(checks.values())
        body = ReadyResponse(
            contractVersion=CONTRACT_VERSION,
            service=SERVICE_NAME,
            serviceVersion=SERVICE_VERSION,
            requestId=auth.request_id,
            traceId=trace["trace_id"] or "",
            status="ready" if is_ready else "not_ready",
            checks=checks,
            time=utc_now(),
        )
        emit(
            "sidecar.ready",
            service=SERVICE_NAME,
            requestId=auth.request_id,
            traceId=trace["trace_id"],
            status="ready" if is_ready else "not_ready",
            httpStatus=200 if is_ready else 503,
            errorCode=None if is_ready else (issues[0] if issues else "not_ready"),
        )
        return signed_response(
            request,
            cfg,
            body=json_bytes(body),
            status_code=200 if is_ready else 503,
            request_id=auth.request_id,
            request_hash=auth.request_hash,
        )

    @app.post(f"{API_PREFIX}/execute")
    async def execute(request: Request) -> Any:
        cfg = current_config(request)
        try:
            auth = authenticate_request(request)
        except AuthFailure as failure:
            return auth_error(request, failure)
        trace = trace_for(request)
        started = time.monotonic()
        received_at = utc_now()
        raw_body = request.scope.get("state", {}).get("raw_body", b"")

        if not cfg.enabled or cfg.contract_version != CONTRACT_VERSION:
            return error_response(
                request,
                cfg,
                status_code=503,
                code="unavailable",
                message="Sidecar execution is disabled or not ready.",
                retryable=True,
                trace_id=trace["trace_id"],
                request_id=auth.request_id,
                request_hash=auth.request_hash,
            )

        content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        if content_type != "application/json":
            return error_response(
                request,
                cfg,
                status_code=415,
                code="unsupported_media_type",
                message="Content-Type must be application/json.",
                trace_id=trace["trace_id"],
                request_id=auth.request_id,
                request_hash=auth.request_hash,
            )

        try:
            parsed = ExecuteRequest.model_validate_json(raw_body)
        except ValidationError as exc:
            details = []
            for error in exc.errors()[:8]:
                loc = ".".join(str(part) for part in error.get("loc", ()))
                details.append(ErrorDetail(field=loc[:128] or "body", issue=str(error.get("type", "invalid"))[:128]))
            return error_response(
                request,
                cfg,
                status_code=422,
                code="validation_failed",
                message="Request validation failed.",
                details=details,
                trace_id=trace["trace_id"],
                request_id=auth.request_id,
                request_hash=auth.request_hash,
            )

        if parsed.requestId != auth.request_id or parsed.principal.agentId != auth.agent_id:
            return error_response(
                request,
                cfg,
                status_code=401,
                code="unauthenticated",
                message="Request identity does not match the authenticated envelope.",
                trace_id=trace["trace_id"],
                request_id=auth.request_id,
                request_hash=auth.request_hash,
            )

        cache: IdempotencyCache = request.app.state.idempotency_cache
        execution_id = f"exec_{secrets.token_hex(16)}"
        reservation, entry = cache.reserve(auth.agent_id, auth.idempotency_key, auth.request_hash, execution_id)

        if reservation == "conflict":
            emit(
                "sidecar.idempotency.conflict",
                requestId=auth.request_id,
                traceId=trace["trace_id"],
                principal=f"agent:{auth.agent_id}",
                idempotencyKeyHash=idempotency_key_hash(auth.idempotency_key),
                status="error",
                httpStatus=409,
                errorCode="idempotency_conflict",
            )
            return error_response(
                request,
                cfg,
                status_code=409,
                code="idempotency_conflict",
                message="The idempotency key was already used with a different request body.",
                trace_id=trace["trace_id"],
                request_id=auth.request_id,
                request_hash=auth.request_hash,
            )

        if reservation == "in_progress":
            deadline = time.monotonic() + (cfg.request_timeout_ms / 1000)
            while not entry.event.is_set() and time.monotonic() < deadline:
                await asyncio.sleep(0.005)
            if not entry.event.is_set():
                return error_response(
                    request,
                    cfg,
                    status_code=504,
                    code="timeout",
                    message="The original idempotent request is still in progress.",
                    retryable=True,
                    trace_id=trace["trace_id"],
                    request_id=auth.request_id,
                    request_hash=auth.request_hash,
                )
            reservation = "replay"

        if reservation == "replay":
            replay_body = bytearray(entry.body)
            try:
                decoded = json.loads(replay_body)
                decoded["idempotency"]["replayed"] = True
                replay_body = bytearray(json.dumps(decoded, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
            except Exception:
                replay_body = bytearray(entry.body)
            emit(
                "sidecar.idempotency.replayed",
                requestId=auth.request_id,
                traceId=trace["trace_id"],
                principal=f"agent:{auth.agent_id}",
                idempotencyKeyHash=idempotency_key_hash(auth.idempotency_key),
                status="succeeded",
                httpStatus=entry.status_code,
                replayed=True,
            )
            return signed_response(
                request,
                cfg,
                body=bytes(replay_body),
                status_code=entry.status_code,
                request_id=auth.request_id,
                request_hash=auth.request_hash,
                extra_headers={"Idempotent-Replayed": "true"},
            )

        try:
            await perform_noop(parsed.payload)
            payload_bytes = parsed.payload.model_dump_json().encode("utf-8")
            completed_at = utc_now()
            duration_ms = max(0, int((time.monotonic() - started) * 1000))
            result = ExecuteResult(
                contractVersion=CONTRACT_VERSION,
                service=SERVICE_NAME,
                serviceVersion=SERVICE_VERSION,
                requestId=auth.request_id,
                executionId=entry.execution_id,
                traceId=trace["trace_id"] or "",
                operation="noop",
                status="succeeded",
                principal=parsed.principal,
                requestHash=auth.request_hash,
                result=ResultPayload(
                    noop=True,
                    payloadSha256=sha256_b64u(payload_bytes),
                    payloadBytes=len(payload_bytes),
                    acceptedAt=completed_at,
                ),
                idempotency=IdempotencyInfo(
                    keyHash=idempotency_key_hash(auth.idempotency_key),
                    replayed=False,
                ),
                timing=Timing(receivedAt=received_at, completedAt=completed_at, durationMs=duration_ms),
            )
            body = json_bytes(result)
            cache.complete(
                auth.agent_id,
                auth.idempotency_key,
                auth.request_hash,
                status_code=200,
                body=body,
                completed_at=completed_at,
            )
            emit(
                "sidecar.request.completed",
                service=SERVICE_NAME,
                serviceVersion=SERVICE_VERSION,
                contractVersion=CONTRACT_VERSION,
                requestId=auth.request_id,
                traceId=trace["trace_id"],
                spanId=trace["span_id"],
                parentSpanId=trace["parent_span_id"],
                principal=f"agent:{auth.agent_id}",
                operation="noop",
                status="succeeded",
                httpStatus=200,
                latencyMs=duration_ms,
                requestBytes=len(raw_body),
                responseBytes=len(body),
                payloadSha256=result.result.payloadSha256,
                idempotencyKeyHash=result.idempotency.keyHash,
                replayed=False,
            )
            return signed_response(
                request,
                cfg,
                body=body,
                status_code=200,
                request_id=auth.request_id,
                request_hash=auth.request_hash,
            )
        except BaseException:
            # Cancellation (including the middleware deadline) must release an
            # in-progress reservation so a retry is not stuck until TTL expiry.
            cache.abort(auth.agent_id, auth.idempotency_key, auth.request_hash)
            raise

    return app


app = create_app()
