"""Small in-process sliding-window rate limiter for unauthenticated endpoints.

This complements the database-backed login throttling (which works across replicas). For multi-
replica production deployments, also rate-limit at the reverse proxy.
"""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from app.core.errors import RateLimited


class SlidingWindowLimiter:
    def __init__(self, limit: int, window_seconds: float):
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and q[0] <= now - self.window:
                q.popleft()
            if len(q) >= self.limit:
                raise RateLimited("Too many requests. Slow down and try again shortly.")
            q.append(now)
            if len(self._hits) > 50_000:  # bound memory under abuse
                self._hits.clear()

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


auth_limiter = SlidingWindowLimiter(limit=30, window_seconds=60)
api_write_limiter = SlidingWindowLimiter(limit=240, window_seconds=60)
# Connector test / discover / create per organisation: bounds probing through connectors.
connector_probe_limiter = SlidingWindowLimiter(limit=30, window_seconds=300)
