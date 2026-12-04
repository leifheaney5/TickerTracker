"""Bounded, cache-first reads for interactive market displays."""

from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor, wait
from datetime import datetime, timezone
from threading import RLock
import time
from typing import Any, Callable, NamedTuple

import cache


class Snapshot(NamedTuple):
    value: Any
    fetched_at: float
    stale: bool


def snapshot_time(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat()


class DisplayCache:
    """Serve age-bounded snapshots immediately and refresh them off the request thread.

    The shared backing cache and its per-key lock also coordinate with the
    synchronous readers. The pool and admission cap limit work for cold keys.
    """

    def __init__(self, *, name: str, ttl: float, max_age: float, workers: int, capacity: int):
        self._ttl = ttl
        self._max_age = max_age
        self._capacity = capacity
        self._executor = ThreadPoolExecutor(max_workers=workers, thread_name_prefix=name)
        self._lock = RLock()
        self._pending: dict[str, Future] = {}
        self._retry_after: OrderedDict[str, float] = OrderedDict()

    def _snapshot(self, key: str) -> Snapshot | None:
        entry = cache.local_snapshot(key)
        if entry is None:
            return None
        value, fetched_at = entry
        age = time.time() - fetched_at
        if age > self._max_age:
            return None
        return Snapshot(value, fetched_at, age >= self._ttl)

    def _finished(self, key: str, future: Future) -> None:
        with self._lock:
            self._pending.pop(key, None)
            failed = future.cancelled() or future.exception() is not None or future.result()[1]
            if failed:
                self._retry_after[key] = time.monotonic() + 15
                self._retry_after.move_to_end(key)
                while len(self._retry_after) > cache.MAX_ENTRIES:
                    self._retry_after.popitem(last=False)
            else:
                self._retry_after.pop(key, None)

    def _schedule(self, key: str, producer: Callable[[], Any]) -> Future | None:
        with self._lock:
            pending = self._pending.get(key)
            if pending is not None:
                return pending
            if len(self._pending) >= self._capacity or self._retry_after.get(key, 0) > time.monotonic():
                return None
            future = self._executor.submit(cache.cached, key, self._ttl, producer)
            self._pending[key] = future
            future.add_done_callback(lambda done: self._finished(key, done))
            return future

    def collect(self, producers: dict[str, Callable[[], Any]], *, wait_for: float) -> dict[str, Snapshot]:
        """Use one shared wait budget for cold values, never one wait per key."""
        result = {}
        cold = []
        pending = []
        for key, producer in producers.items():
            existing = self._snapshot(key)
            if existing:
                result[key] = existing
                if existing.stale:
                    self._schedule(key, producer)
            else:
                cold.append(key)
                future = self._schedule(key, producer)
                if future is not None:
                    pending.append(future)
        if pending and wait_for > 0:
            wait(pending, timeout=wait_for)
        for key in cold:
            existing = self._snapshot(key)
            if existing:
                result[key] = existing
        return result
