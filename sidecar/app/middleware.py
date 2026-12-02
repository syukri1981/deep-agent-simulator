"""ASGI guards: bounded request bodies, strict deadlines, bounded failures."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import Request

from .responses import error_response
from .telemetry import emit, parse_traceparent


class BodyTooLarge(Exception):
    pass


class SidecarGuardMiddleware:
    """Read at most max_body_bytes + 1, then enforce one request-wide deadline."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        config = scope["app"].state.config
        headers = dict(scope.get("headers", []))
        content_length = headers.get(b"content-length")
        if content_length is not None:
            try:
                if int(content_length) > config.max_body_bytes:
                    await self._reject(
                        scope,
                        receive,
                        send,
                        config,
                        413,
                        "payload_too_large",
                        "Request body is too large.",
                    )
                    return
            except ValueError:
                await self._reject(
                    scope,
                    receive,
                    send,
                    config,
                    400,
                    "invalid_request",
                    "Invalid Content-Length.",
                )
                return

        started = False

        async def send_wrapper(message: dict[str, Any]) -> None:
            nonlocal started
            if message.get("type") == "http.response.start":
                started = True
            await send(message)

        try:
            async with asyncio.timeout(config.request_timeout_ms / 1000):
                body = await self._read_body(receive, config.max_body_bytes)
                scope.setdefault("state", {})["raw_body"] = body

                async def replay() -> dict[str, Any]:
                    return {"type": "http.request", "body": body, "more_body": False}

                await self.app(scope, replay, send_wrapper)
        except BodyTooLarge:
            if not started:
                await self._reject(
                    scope,
                    receive,
                    send,
                    config,
                    413,
                    "payload_too_large",
                    "Request body is too large.",
                )
        except TimeoutError:
            if not started:
                await self._reject(
                    scope,
                    receive,
                    send,
                    config,
                    504,
                    "timeout",
                    "The sidecar request exceeded its deadline.",
                    retryable=True,
                )
        except Exception as exc:
            emit("sidecar.request.failed", error_code="internal", error_class=type(exc).__name__)
            if not started:
                await self._reject(
                    scope,
                    receive,
                    send,
                    config,
                    500,
                    "internal",
                    "The sidecar could not complete the request.",
                )
            else:
                raise

    @staticmethod
    async def _read_body(receive: Any, max_bytes: int) -> bytes:
        chunks: list[bytes] = []
        size = 0
        while True:
            message = await receive()
            if message.get("type") == "http.disconnect":
                return b"".join(chunks)
            if message.get("type") != "http.request":
                continue
            chunk = message.get("body", b"")
            size += len(chunk)
            if size > max_bytes:
                raise BodyTooLarge
            if chunk:
                chunks.append(chunk)
            if not message.get("more_body", False):
                return b"".join(chunks)

    @staticmethod
    async def _reject(
        scope: dict[str, Any],
        receive: Any,
        send: Any,
        config: Any,
        status_code: int,
        code: str,
        message: str,
        *,
        retryable: bool = False,
    ) -> None:
        request = Request(scope, receive)
        trace = parse_traceparent(request.headers.get("traceparent"))
        response = error_response(
            request,
            config,
            status_code=status_code,
            code=code,
            message=message,
            retryable=retryable,
            trace_id=trace["trace_id"],
        )
        await response(scope, receive, send)
