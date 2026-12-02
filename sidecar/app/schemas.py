"""Strict request/response schemas for the sidecar.v1 contract."""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Principal(StrictModel):
    agentId: int = Field(ge=0, le=2_147_483_647)
    source: Literal["control-plane", "ai"]

    @model_validator(mode="after")
    def source_matches_agent(self) -> Principal:
        expected = "control-plane" if self.agentId == 0 else "ai"
        if self.source != expected:
            raise ValueError("principal source does not match agentId")
        return self


class PayloadAttribute(StrictModel):
    key: str = Field(min_length=1, max_length=32)
    value: str = Field(max_length=128)

    @field_validator("key", "value")
    @classmethod
    def no_control_characters(cls, value: str) -> str:
        if _CONTROL_RE.search(value):
            raise ValueError("control characters are not allowed")
        return value


class NoopPayload(StrictModel):
    message: str | None = Field(default=None, max_length=1024)
    attributes: list[PayloadAttribute] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def unique_attribute_keys(self) -> NoopPayload:
        keys = [attribute.key for attribute in self.attributes]
        if len(keys) != len(set(keys)):
            raise ValueError("duplicate attribute key")
        return self


class ExecuteRequest(StrictModel):
    contractVersion: Literal["sidecar.v1"]
    requestId: str = Field(min_length=16, max_length=64)
    operation: Literal["noop"]
    principal: Principal
    payload: NoopPayload = Field(default_factory=NoopPayload)

    @field_validator("requestId")
    @classmethod
    def valid_request_id(cls, value: str) -> str:
        if not _REQUEST_ID_RE.fullmatch(value):
            raise ValueError("invalid requestId")
        return value


class ResultPayload(StrictModel):
    noop: Literal[True]
    payloadSha256: str
    payloadBytes: int = Field(ge=0, le=65_536)
    acceptedAt: str


class IdempotencyInfo(StrictModel):
    keyHash: str = Field(min_length=16, max_length=16)
    replayed: bool


class Timing(StrictModel):
    receivedAt: str
    completedAt: str
    durationMs: int = Field(ge=0, le=60_000)


class ExecuteResult(StrictModel):
    contractVersion: Literal["sidecar.v1"]
    service: Literal["deepagent-sidecar"]
    serviceVersion: Literal["0.1.0"]
    requestId: str
    executionId: str
    traceId: str
    operation: Literal["noop"]
    status: Literal["succeeded"]
    principal: Principal
    requestHash: str
    result: ResultPayload
    idempotency: IdempotencyInfo
    timing: Timing


class ErrorDetail(StrictModel):
    field: str = Field(max_length=128)
    issue: str = Field(max_length=128)


class ErrorBody(StrictModel):
    code: Literal[
        "invalid_request",
        "unauthenticated",
        "forbidden",
        "not_found",
        "method_not_allowed",
        "unsupported_contract_version",
        "payload_too_large",
        "unsupported_media_type",
        "validation_failed",
        "idempotency_conflict",
        "timeout",
        "unavailable",
        "internal",
    ]
    message: str = Field(max_length=256)
    retryable: bool
    details: list[ErrorDetail] = Field(default_factory=list, max_length=8)


class ErrorResponse(StrictModel):
    contractVersion: Literal["sidecar.v1"]
    service: Literal["deepagent-sidecar"]
    requestId: str | None
    traceId: str | None
    status: Literal["error"]
    error: ErrorBody


class HealthResponse(StrictModel):
    contractVersion: Literal["sidecar.v1"]
    service: Literal["deepagent-sidecar"]
    serviceVersion: Literal["0.1.0"]
    requestId: str
    traceId: str
    status: Literal["ok"]
    time: str
    uptimeSeconds: int = Field(ge=0)


class ReadyResponse(StrictModel):
    contractVersion: Literal["sidecar.v1"]
    service: Literal["deepagent-sidecar"]
    serviceVersion: Literal["0.1.0"]
    requestId: str
    traceId: str
    status: Literal["ready", "not_ready"]
    checks: dict[str, bool]
    time: str
