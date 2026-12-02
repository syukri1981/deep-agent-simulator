from __future__ import annotations

import json

from app.telemetry import emit, parse_traceparent


def test_traceparent_child_span_is_consistent():
    trace = parse_traceparent("00-0123456789abcdef0123456789abcdef-0123456789abcdef-01")
    assert trace["trace_id"] == "0123456789abcdef0123456789abcdef"
    assert trace["parent_span_id"] == "0123456789abcdef"
    assert trace["traceparent"].split("-")[2] == trace["span_id"]
    assert trace["traceparent"].split("-")[1] == trace["trace_id"]


def test_invalid_traceparent_gets_fresh_trace():
    trace = parse_traceparent("not-a-trace")
    assert len(trace["trace_id"]) == 32
    assert trace["parent_span_id"] is None


def test_emit_is_bounded_json_without_payload(capsys):
    emit("test.event", max_chars=256, requestId="req-1", message="x" * 1000, traceId="abc")
    line = capsys.readouterr().out.strip()
    assert len(line) <= 256
    payload = json.loads(line)
    assert payload["event"] == "test.event"
    assert payload.get("truncated") is True
