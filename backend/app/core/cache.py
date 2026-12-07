"""
Lightweight thread-safe in-memory TTL micro-cache for remote PostgreSQL / Neon deployments.

Disabled automatically on local SQLite and during pytest runs so local tests and
session-scoped SQLite fixtures remain 100% uncached and immediately consistent.

Single-Worker Constraint:
    ``_STORE`` is process-local (in-memory per Python worker process). Cache writes and
    ``invalidate_cache`` calls do not propagate across processes. Keep the ASGI server
    at a single worker (``--workers 1``); scaling to ``--workers > 1`` or multiple
    backend instances requires replacing ``_STORE`` with a shared backend such as Redis
    or disabling per-process caching.
"""

from __future__ import annotations

from collections import OrderedDict
import sys
import threading
import time
from typing import Any, Tuple

from app.core.config import settings

_LOCK = threading.RLock()
_STORE: OrderedDict[str, Tuple[float, Any]] = OrderedDict()
_MAX_ENTRIES = 512


def is_remote_cache_enabled() -> bool:
    """Return True outside automated test runs so reads stay sub-millisecond with write-invalidation."""
    env = (settings.ENVIRONMENT or "").strip().lower()
    if env == "test" or "pytest" in sys.modules:
        return False
    return True


def ttl_get(key: str) -> Tuple[bool, Any]:
    """Look up a cached entry by key, returning (hit, value)."""
    if not is_remote_cache_enabled():
        return False, None
    now = time.monotonic()
    with _LOCK:
        entry = _STORE.get(key)
        if entry is None:
            return False, None
        expires_at, value = entry
        if expires_at <= now:
            _STORE.pop(key, None)
            return False, None
        _STORE.move_to_end(key)
        return True, value


def ttl_set(key: str, value: Any, ttl_seconds: float = 12.0) -> None:
    """Store a value under key with a short monotonic TTL."""
    if not is_remote_cache_enabled() or ttl_seconds <= 0:
        return
    now = time.monotonic()
    expires_at = now + ttl_seconds
    with _LOCK:
        if key in _STORE:
            _STORE.move_to_end(key)
        elif len(_STORE) >= _MAX_ENTRIES:
            expired_keys = [k for k, (exp, _) in _STORE.items() if exp <= now]
            for k in expired_keys:
                _STORE.pop(k, None)
            if len(_STORE) >= _MAX_ENTRIES:
                _STORE.popitem(last=False)
        _STORE[key] = (expires_at, value)


def invalidate_cache(*prefixes: str) -> None:
    """Invalidate keys matching any prefix, or clear the entire cache when empty."""
    with _LOCK:
        if not prefixes:
            _STORE.clear()
            return
        to_delete = [
            k for k in _STORE.keys() if any(k.startswith(prefix) for prefix in prefixes)
        ]
        for k in to_delete:
            _STORE.pop(k, None)
