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
        cutoff = now - self._window
        # Prune expired keys to avoid unbounded memory growth under rotating IPs
        stale_keys: list[str] = []
        for ip_key, dq in self._hits.items():
            while dq and dq[0] < cutoff:
                dq.popleft()
            if not dq and ip_key != client_ip:
                stale_keys.append(ip_key)
        for k in stale_keys:
            self._hits.pop(k, None)

        bucket = self._hits[client_ip]
        if len(bucket) >= self._limit:
            retry_after = max(1, int(bucket[0] + self._window - now))
            return False, retry_after
        bucket.append(now)
        return True, 0
