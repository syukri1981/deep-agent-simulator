"""Small bounded TTL/LRU caches for nonces and idempotency entries."""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Generic, TypeVar

T = TypeVar("T")


class BoundedTTLCache(Generic[T]):  # noqa: UP046 - runtime-compatible generic on 3.12
    def __init__(self, max_entries: int, ttl_seconds: float) -> None:
        self._max_entries = max_entries
        self._ttl_seconds = ttl_seconds
        self._items: OrderedDict[object, tuple[float, T]] = OrderedDict()
        self._lock = threading.Lock()

    def _purge(self, now: float) -> None:
        expired = [key for key, (expires_at, _) in self._items.items() if expires_at <= now]
        for key in expired:
            self._items.pop(key, None)
        while len(self._items) > self._max_entries:
            self._items.popitem(last=False)

    def get(self, key: object) -> T | None:
        now = time.monotonic()
        with self._lock:
            self._purge(now)
            item = self._items.get(key)
            if item is None:
                return None
            expires_at, value = item
            if expires_at <= now:
                self._items.pop(key, None)
                return None
            self._items.move_to_end(key)
            return value

    def put(self, key: object, value: T) -> None:
        now = time.monotonic()
        with self._lock:
            self._purge(now)
            self._items[key] = (now + self._ttl_seconds, value)
            self._items.move_to_end(key)
            self._purge(now)

    def __len__(self) -> int:
        with self._lock:
            self._purge(time.monotonic())
            return len(self._items)


@dataclass(slots=True)
class IdempotencyEntry:
    request_hash: str
    execution_id: str
    state: str  # in_progress | completed
    status_code: int = 200
    body: bytes = b""
    completed_at: str = ""
    event: threading.Event = field(default_factory=threading.Event)


class IdempotencyCache:
    """Bounded idempotency window. No persistence: safe only for non-mutating ops."""

    def __init__(self, max_entries: int, ttl_seconds: int) -> None:
        self._max_entries = max_entries
        self._ttl_seconds = ttl_seconds
        self._items: OrderedDict[tuple[int, str], tuple[float, IdempotencyEntry]] = OrderedDict()
        self._lock = threading.Lock()

    def _purge(self, now: float) -> None:
        expired = [key for key, (expires_at, _) in self._items.items() if expires_at <= now]
        for key in expired:
            self._items.pop(key, None)
        while len(self._items) > self._max_entries:
            self._items.popitem(last=False)

    def reserve(self, agent_id: int, key: str, request_hash: str, execution_id: str) -> tuple[str, IdempotencyEntry]:
        """Return (execute|replay|in_progress|conflict, entry)."""
        now = time.monotonic()
        cache_key = (agent_id, key)
        with self._lock:
            self._purge(now)
            existing = self._items.get(cache_key)
            if existing is not None:
                _, entry = existing
                if entry.request_hash != request_hash:
                    return "conflict", entry
                self._items.move_to_end(cache_key)
                if entry.state == "completed":
                    return "replay", entry
                return "in_progress", entry
            entry = IdempotencyEntry(request_hash=request_hash, execution_id=execution_id, state="in_progress")
            self._items[cache_key] = (now + self._ttl_seconds, entry)
            self._purge(now)
            return "execute", entry

    def complete(
        self,
        agent_id: int,
        key: str,
        request_hash: str,
        *,
        status_code: int,
        body: bytes,
        completed_at: str,
    ) -> None:
        cache_key = (agent_id, key)
        with self._lock:
            item = self._items.get(cache_key)
            if item is None:
                return
            _, entry = item
            if entry.request_hash != request_hash:
                return
            entry.status_code = status_code
            entry.body = body
            entry.completed_at = completed_at
            entry.state = "completed"
            entry.event.set()

    def abort(self, agent_id: int, key: str, request_hash: str) -> None:
        cache_key = (agent_id, key)
        with self._lock:
            item = self._items.get(cache_key)
            if item is None:
                return
            _, entry = item
            if entry.request_hash == request_hash and entry.state == "in_progress":
                self._items.pop(cache_key, None)
                entry.event.set()

    def __len__(self) -> int:
        with self._lock:
            self._purge(time.monotonic())
            return len(self._items)
