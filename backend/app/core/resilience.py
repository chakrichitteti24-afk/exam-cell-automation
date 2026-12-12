"""
High-traffic resilience primitives for 50-1,000+ concurrent users:
- Real client IP extraction behind Nginx / Render / Cloudflare load balancers
- In-flight concurrency guard (load shedding with 503 + Retry-After before OOM/crash)
- Distributed per-IP API rate limiting (Redis-backed with in-memory fallback)
- AnyIO threadpool sizing for sync SQLAlchemy/bcrypt endpoints
"""

from __future__ import annotations

import ipaddress
import logging
import sys
import threading
import time
from typing import Dict, List, Optional, Tuple

from fastapi import Request

from app.core.cache import get_redis_client
from app.core.config import settings

logger = logging.getLogger("resilience")

_RATE_LOCK = threading.Lock()
_IP_WINDOWS: Dict[str, List[float]] = {}
_RATE_WINDOW_SECONDS = 60
_MAX_TRACKED_IPS = 20_000

_INFLIGHT_LOCK = threading.Lock()
_INFLIGHT_REQUESTS = 0


def _is_test_mode() -> bool:
    env = (settings.ENVIRONMENT or "").strip().lower()
    return env == "test" or "pytest" in sys.modules


def _parse_valid_ip(raw: str) -> Optional[str]:
    candidate = raw.strip()
    if not candidate:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def get_client_ip(request: Optional[Request]) -> str:
    """
    Resolve the real client IP safely behind reverse proxies / load balancers.
    Prefers X-Real-IP (set by Nginx), then the leftmost valid IP in X-Forwarded-For,
    falling back to request.client.host.
    """
    if request is None:
        return "unknown"

    if settings.TRUST_PROXY_HEADERS:
        real_ip = request.headers.get("X-Real-IP", "")
        parsed = _parse_valid_ip(real_ip)
        if parsed:
            return parsed

        xff = request.headers.get("X-Forwarded-For", "")
        if xff:
            for part in xff.split(","):
                parsed = _parse_valid_ip(part)
                if parsed:
                    return parsed

    return request.client.host if request.client else "unknown"


def try_acquire_request_slot() -> Tuple[bool, int]:
    """
    Atomically reserve an in-flight request slot.
    Returns (acquired, current_inflight). When False, the caller should shed load (503).
    """
    global _INFLIGHT_REQUESTS
    limit = max(10, int(settings.MAX_CONCURRENT_REQUESTS or 250))
    with _INFLIGHT_LOCK:
        if _INFLIGHT_REQUESTS >= limit:
            return False, _INFLIGHT_REQUESTS
        _INFLIGHT_REQUESTS += 1
        return True, _INFLIGHT_REQUESTS


def release_request_slot() -> None:
    global _INFLIGHT_REQUESTS
    with _INFLIGHT_LOCK:
        _INFLIGHT_REQUESTS = max(0, _INFLIGHT_REQUESTS - 1)


def get_inflight_count() -> int:
    with _INFLIGHT_LOCK:
        return _INFLIGHT_REQUESTS


def check_global_api_rate_limit(client_ip: str, bypass_test: bool = True) -> Tuple[bool, int]:
    """
    Enforce a per-IP global API rate limit (requests per 60s).
    Returns (allowed, retry_after_seconds).
    Uses Redis INCR+EXPIRE when available so limits apply across all LB workers,
    degrading gracefully to an in-memory sliding window otherwise.
    """
    if bypass_test and _is_test_mode():
        return True, 0

    limit = max(30, int(settings.API_RATE_LIMIT_PER_MINUTE or 300))
    if client_ip == "unknown":
        return True, 0

    client = get_redis_client()
    if client is not None:
        try:
            bucket = int(time.time() // _RATE_WINDOW_SECONDS)
            rkey = f"gkce:rl:api:{client_ip}:{bucket}"
            pipe = client.pipeline(transaction=False)
            pipe.incr(rkey)
            pipe.expire(rkey, _RATE_WINDOW_SECONDS + 5)
            count, _ = pipe.execute()
            if int(count) > limit:
                ttl = max(1, _RATE_WINDOW_SECONDS - int(time.time() % _RATE_WINDOW_SECONDS))
                return False, ttl
            return True, 0
        except Exception as exc:
            logger.debug("[RATE_LIMIT] Redis fallback (%s)", type(exc).__name__)

    now = time.monotonic()
    with _RATE_LOCK:
        stamps = [t for t in _IP_WINDOWS.get(client_ip, []) if (now - t) < _RATE_WINDOW_SECONDS]
        if len(stamps) >= limit:
            _IP_WINDOWS[client_ip] = stamps
            retry_after = max(1, int(_RATE_WINDOW_SECONDS - (now - stamps[0])))
            return False, retry_after

        if client_ip not in _IP_WINDOWS and len(_IP_WINDOWS) >= _MAX_TRACKED_IPS:
            expired = [
                k for k, v in _IP_WINDOWS.items()
                if not v or (now - v[-1]) >= _RATE_WINDOW_SECONDS
            ]
            for k in expired:
                _IP_WINDOWS.pop(k, None)
            if len(_IP_WINDOWS) >= _MAX_TRACKED_IPS:
                _IP_WINDOWS.pop(next(iter(_IP_WINDOWS)), None)

        stamps.append(now)
        _IP_WINDOWS[client_ip] = stamps
        return True, 0


def configure_anyio_threadpool() -> None:
    """Increase AnyIO worker threadpool capacity for high-concurrency sync endpoints."""
    try:
        import anyio.to_thread

        limiter = anyio.to_thread.current_default_thread_limiter()
        target = max(40, int(settings.ANYIO_THREADPOOL_TOKENS or 100))
        if limiter.total_tokens < target:
            limiter.total_tokens = target
    except Exception:
        pass
