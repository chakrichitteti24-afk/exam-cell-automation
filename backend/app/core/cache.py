"""
Thread-safe, multi-worker-ready TTL micro-cache with shared Redis backend and automatic
in-memory fallback.

- When ``REDIS_URL`` is configured (and not running under pytest), reads/writes go to
  Redis using O(1) namespace-epoch invalidation so multiple Gunicorn/Uvicorn workers and
  load-balanced containers share one coherent cache.
- When ``REDIS_URL`` is unset or Redis is temporarily unreachable, operations degrade
  gracefully to the bounded in-memory ``OrderedDict`` store without crashing requests.
- Disabled automatically during pytest runs so test fixtures remain 100% uncached.
"""

from __future__ import annotations

from collections import OrderedDict
import json
import logging
import os
import sys
import threading
import time
from typing import Any, List, Optional, Tuple

from fastapi.encoders import jsonable_encoder

from app.core.config import settings

try:
    import redis  # type: ignore
except ImportError:  # pragma: no cover - optional in minimal local dev
    redis = None  # type: ignore

logger = logging.getLogger("performance")

_LOCK = threading.RLock()
_STORE: OrderedDict[str, Tuple[float, Any]] = OrderedDict()
_MAX_ENTRIES = 1024

_REDIS_LOCK = threading.Lock()
_REDIS_CLIENT: Optional[Any] = None
_REDIS_DISABLED_UNTIL = 0.0
_REDIS_RETRY_COOLDOWN_SECONDS = 15.0
_KEY_PREFIX = "gkce:cache:"
_EPOCH_PREFIX = "gkce:epoch:"


def is_remote_cache_enabled() -> bool:
    """Return True outside automated test runs so reads stay sub-millisecond with write-invalidation."""
    env = (settings.ENVIRONMENT or "").strip().lower()
    return env != "test" and "pytest" not in sys.modules


def _is_multi_worker_without_redis() -> bool:
    """
    When multiple Gunicorn workers run without an active shared Redis connection, per-process memory
    caches cannot invalidate each other — causing deleted exams/records to reappear.
    """
    if (settings.REDIS_URL or "").strip() and time.monotonic() >= _REDIS_DISABLED_UNTIL:
        return False
    try:
        workers = int(os.environ.get("WEB_CONCURRENCY", "1"))
    except ValueError:
        workers = 1
    env = (settings.ENVIRONMENT or "").strip().lower()
    return workers > 1 or env == "production"


def _is_test_mode() -> bool:
    return not is_remote_cache_enabled()


def get_redis_client() -> Optional[Any]:
    """
    Return a shared, pooled Redis client if REDIS_URL is configured and reachable.
    Uses a short circuit-breaker cooldown on connection failures so requests never stall.
    """
    global _REDIS_CLIENT, _REDIS_DISABLED_UNTIL
    if _is_test_mode():
        return None
    redis_url = (settings.REDIS_URL or "").strip()
    if not redis_url or redis is None:
        return None

    now = time.monotonic()
    if now < _REDIS_DISABLED_UNTIL:
        return None

    if _REDIS_CLIENT is not None:
        return _REDIS_CLIENT

    with _REDIS_LOCK:
        if _REDIS_CLIENT is not None:
            return _REDIS_CLIENT
        if time.monotonic() < _REDIS_DISABLED_UNTIL:
            return None
        try:
            client = redis.Redis.from_url(
                redis_url,
                decode_responses=True,
                socket_connect_timeout=1.5,
                socket_timeout=1.5,
                retry_on_timeout=True,
                health_check_interval=30,
                max_connections=64,
            )
            _REDIS_CLIENT = client
            return _REDIS_CLIENT
        except Exception as exc:
            _REDIS_DISABLED_UNTIL = time.monotonic() + _REDIS_RETRY_COOLDOWN_SECONDS
            logger.warning("[CACHE] Redis initialization failed; falling back to local store (%s)", type(exc).__name__)
            return None


def _mark_redis_unhealthy(exc: Exception) -> None:
    global _REDIS_DISABLED_UNTIL
    _REDIS_DISABLED_UNTIL = time.monotonic() + _REDIS_RETRY_COOLDOWN_SECONDS
    logger.warning("[CACHE] Redis transient error (%s); degrading to local store for %.0fs", type(exc).__name__, _REDIS_RETRY_COOLDOWN_SECONDS)


def is_redis_healthy() -> Optional[bool]:
    """
    Return True if Redis is configured and responds to PING, False if configured but down,
    or None if REDIS_URL is not configured.
    """
    redis_url = (settings.REDIS_URL or "").strip()
    if not redis_url:
        return None
    client = get_redis_client()
    if client is None:
        return False
    try:
        return bool(client.ping())
    except Exception:
        return False


def _epoch_names_for_key(key: str) -> List[str]:
    """Map a cache key to its O(1) invalidation epoch namespaces."""
    epochs = ["global"]
    if key.startswith("read:"):
        epochs.append("read:")
        parts = key.split(":", 2)
        if len(parts) >= 2 and parts[1]:
            epochs.append(f"read:{parts[1]}:")
    elif key.startswith("auth:"):
        epochs.append("auth:")
        parts = key.split(":", 2)
        if len(parts) >= 2 and parts[1]:
            epochs.append(f"auth:{parts[1]}:")
    return epochs


def _build_redis_key(client: Any, key: str) -> str:
    epoch_keys = [f"{_EPOCH_PREFIX}{name}" for name in _epoch_names_for_key(key)]
    versions = client.mget(epoch_keys)
    ver_tag = ".".join(str(v or "0") for v in versions)
    return f"{_KEY_PREFIX}{ver_tag}:{key}"


def ttl_get(key: str) -> Tuple[bool, Any]:
    """Look up a cached entry by key, returning (hit, value)."""
    if not is_remote_cache_enabled():
        return False, None

    client = get_redis_client()
    if client is not None:
        try:
            rkey = _build_redis_key(client, key)
            raw = client.get(rkey)
            if raw is not None:
                return True, json.loads(raw)
            return False, None
        except Exception as exc:
            _mark_redis_unhealthy(exc)

    if _is_multi_worker_without_redis():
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

    client = get_redis_client()
    if client is not None:
        try:
            rkey = _build_redis_key(client, key)
            encoded = json.dumps(jsonable_encoder(value), separators=(",", ":"))
            client.setex(rkey, max(1, int(round(ttl_seconds))), encoded)
            return
        except Exception as exc:
            _mark_redis_unhealthy(exc)

    if _is_multi_worker_without_redis():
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
    client = get_redis_client()
    if client is not None:
        try:
            pipe = client.pipeline(transaction=False)
            if not prefixes:
                pipe.incr(f"{_EPOCH_PREFIX}global")
            else:
                for p in prefixes:
                    pipe.incr(f"{_EPOCH_PREFIX}{p}")
            pipe.execute()
        except Exception as exc:
            _mark_redis_unhealthy(exc)

    prefix_tuple = tuple(prefixes)
    with _LOCK:
        if not prefix_tuple:
            _STORE.clear()
            return
        to_delete = [k for k in _STORE if k.startswith(prefix_tuple)]
        for k in to_delete:
            _STORE.pop(k, None)
