from __future__ import annotations

import time
from collections import defaultdict, deque


class SlidingWindowRateLimiter:
    """In-memory per-IP sliding window rate limiter for online LLM calls."""

    def __init__(self, limit_per_hour: int = 20, window_seconds: int = 3600) -> None:
        self._limit = max(1, limit_per_hour)
        self._window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check_and_record(self, client_ip: str) -> tuple[bool, int]:
        now = time.monotonic()
        bucket = self._hits[client_ip]
        cutoff = now - self._window
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= self._limit:
            retry_after = max(1, int(bucket[0] + self._window - now))
            return False, retry_after
        bucket.append(now)
        return True, 0
