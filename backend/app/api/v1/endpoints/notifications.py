import asyncio
from concurrent.futures import ThreadPoolExecutor
import ipaddress
import json
import logging
import os
import secrets
import socket
import threading
import time
import urllib.parse
from typing import Dict, List, Any, Optional, Tuple
import pywebpush
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session
from sqlalchemy import select

from app.api.deps import get_db, get_current_user, authenticate_token_payload, reusable_oauth2
from app.db.session import SessionLocal
from app.core.cache import get_redis_client
from app.core.config import settings
from app.models.user import User
from app.models.push_subscription import PushSubscription

logger = logging.getLogger("security")
router = APIRouter()

# In-memory queues for SSE broadcasting per user (bounded per user to prevent FD/memory DoS)
_sse_lock = threading.Lock()
user_sse_queues: Dict[int, List[Tuple[asyncio.AbstractEventLoop, asyncio.Queue]]] = {}
_MAX_SSE_QUEUES_PER_USER = 5
_SSE_HEARTBEAT_SECONDS = 20.0
_SSE_PUBSUB_CHANNEL = "gkce:sse:broadcast"
_SSE_TICKET_KEY_PREFIX = "gkce:sse:ticket:"
_pubsub_started = False
_pubsub_lock = threading.Lock()

# Bounded threadpool for non-blocking Web Push fan-out
_push_executor = ThreadPoolExecutor(
    max_workers=max(2, int(settings.PUSH_MAX_WORKERS or 8)),
    thread_name_prefix="webpush",
)

# Short-lived single-use SSE tickets so JWT bearer tokens need not appear in query URLs
_sse_tickets: Dict[str, Tuple[int, float]] = {}
_SSE_TICKET_TTL_SECONDS = 60
_SSE_TICKET_MAX_ENTRIES = 10_000


def _resolve_vapid_key_path() -> str:
    path = settings.VAPID_PRIVATE_KEY_PATH
    if os.path.isabs(path):
        return path
    backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
    resolved = os.path.join(backend_dir, path)
    if os.path.exists(resolved):
        return resolved
    app_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    return os.path.join(app_dir, path)


VAPID_CLAIMS = {"sub": settings.VAPID_CLAIMS_SUB}


def _is_disallowed_ip(ip: ipaddress._BaseAddress) -> bool:
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_reserved
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_unspecified
        or not ip.is_global
    )


class PushKeys(BaseModel):
    p256dh: str = Field(..., min_length=10, max_length=512)
    auth: str = Field(..., min_length=8, max_length=256)


class PushSubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=10, max_length=2048)
    keys: PushKeys

    @field_validator("endpoint")
    @classmethod
    def validate_push_endpoint(cls, v: str) -> str:
        parsed = urllib.parse.urlparse(v.strip())
        if parsed.scheme.lower() != "https":
            raise ValueError("Push endpoint must use secure HTTPS protocol.")

        hostname = parsed.hostname
        if not hostname:
            raise ValueError("Push endpoint must contain a valid hostname.")

        if hostname.lower() in ("localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"):
            raise ValueError("Push endpoint cannot point to loopback or internal metadata addresses.")

        ip = None
        try:
            ip = ipaddress.ip_address(hostname)
        except ValueError:
            ip = None

        if ip is not None:
            if _is_disallowed_ip(ip):
                raise ValueError("Push endpoint cannot point to private or internal network addresses.")
        else:
            if "." not in hostname:
                raise ValueError("Push endpoint hostname must be a fully qualified domain name.")
            try:
                resolved = socket.getaddrinfo(hostname, None)
                for item in resolved:
                    res_ip = ipaddress.ip_address(item[4][0])
                    if _is_disallowed_ip(res_ip):
                        raise ValueError("Push endpoint hostname resolves to a restricted internal network address.")
            except ValueError:
                raise
            except Exception:
                # Allow offline/test environments where DNS is unavailable, while still blocking known local suffixes
                if hostname.lower().endswith((".local", ".internal", ".localhost")):
                    raise ValueError("Push endpoint hostname cannot target internal network domains.")

        return v.strip()


@router.post("/subscribe", status_code=status.HTTP_200_OK)
def subscribe(
    payload: PushSubscribeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Saves a device's PushSubscription credentials for the authenticated user.
    Validates push endpoint to prevent Server-Side Request Forgery (SSRF).
    """
    existing = db.execute(select(PushSubscription).where(PushSubscription.endpoint == payload.endpoint)).scalar_one_or_none()

    if existing:
        existing.user_id = current_user.id
        existing.p256dh = payload.keys.p256dh
        existing.auth = payload.keys.auth
    else:
        new_sub = PushSubscription(
            user_id=current_user.id,
            endpoint=payload.endpoint,
            p256dh=payload.keys.p256dh,
            auth=payload.keys.auth
        )
        db.add(new_sub)

    db.commit()
    return {"status": "subscribed"}


@router.get("/vapid-public-key")
def get_vapid_public_key():
    """
    Returns the VAPID public key needed for the frontend to subscribe to Push.
    """
    return {"key": settings.VAPID_PUBLIC_KEY}


def _enqueue_nonblocking(q: asyncio.Queue, payload: Dict[str, Any]) -> None:
    try:
        q.put_nowait(payload)
    except asyncio.QueueFull:
        try:
            q.get_nowait()
            q.put_nowait(payload)
        except Exception:
            pass
    except Exception:
        pass


def _deliver_local_sse(user_ids: List[int], payload: Dict[str, Any]) -> None:
    with _sse_lock:
        targets = [
            entry
            for uid in user_ids
            for entry in user_sse_queues.get(uid, ())
        ]
    for loop, q in targets:
        try:
            if not loop.is_closed():
                loop.call_soon_threadsafe(_enqueue_nonblocking, q, payload)
        except Exception:
            pass


def _ensure_redis_pubsub_listener() -> None:
    global _pubsub_started
    if _pubsub_started:
        return
    client = get_redis_client()
    if client is None:
        return
    with _pubsub_lock:
        if _pubsub_started:
            return
        _pubsub_started = True

        def _worker() -> None:
            while True:
                rc = get_redis_client()
                if rc is None:
                    time.sleep(5.0)
                    continue
                pubsub = None
                try:
                    pubsub = rc.pubsub(ignore_subscribe_messages=True)
                    pubsub.subscribe(_SSE_PUBSUB_CHANNEL)
                    for message in pubsub.listen():
                        if message.get("type") != "message":
                            continue
                        raw = message.get("data")
                        if not raw:
                            continue
                        data = json.loads(raw)
                        uids = [int(u) for u in data.get("user_ids", [])]
                        msg_payload = data.get("payload", {})
                        if uids:
                            _deliver_local_sse(uids, msg_payload)
                except Exception:
                    time.sleep(2.0)
                finally:
                    if pubsub is not None:
                        try:
                            pubsub.close()
                        except Exception:
                            pass

        threading.Thread(target=_worker, daemon=True, name="sse-redis-pubsub").start()


@router.post("/sse-ticket")
def issue_sse_ticket(
    current_user: User = Depends(get_current_user)
):
    """
    Issue a short-lived single-use opaque ticket for authenticating EventSource SSE streams
    without passing a long-lived Bearer JWT in query URLs.
    """
    now = time.time()
    ticket = secrets.token_urlsafe(32)
    client = get_redis_client()
    if client is not None:
        try:
            client.setex(f"{_SSE_TICKET_KEY_PREFIX}{ticket}", _SSE_TICKET_TTL_SECONDS, str(current_user.id))
            return {"ticket": ticket, "expires_in": _SSE_TICKET_TTL_SECONDS}
        except Exception:
            pass

    with _sse_lock:
        expired_keys = [k for k, (_, exp) in _sse_tickets.items() if exp <= now]
        for k in expired_keys:
            _sse_tickets.pop(k, None)

        if len(_sse_tickets) >= _SSE_TICKET_MAX_ENTRIES:
            _sse_tickets.pop(next(iter(_sse_tickets)), None)

        _sse_tickets[ticket] = (current_user.id, now + _SSE_TICKET_TTL_SECONDS)
    return {"ticket": ticket, "expires_in": _SSE_TICKET_TTL_SECONDS}


def _consume_sse_ticket(ticket: str) -> Optional[int]:
    client = get_redis_client()
    if client is not None:
        try:
            rkey = f"{_SSE_TICKET_KEY_PREFIX}{ticket}"
            pipe = client.pipeline(transaction=True)
            pipe.get(rkey)
            pipe.delete(rkey)
            raw_uid, _ = pipe.execute()
            if raw_uid is not None:
                return int(raw_uid)
        except Exception:
            pass

    with _sse_lock:
        entry = _sse_tickets.pop(ticket, None)
    if not entry or entry[1] <= time.time():
        return None
    return entry[0]


@router.get("/stream")
async def sse_stream(
    ticket: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    bearer_token: Optional[str] = Depends(reusable_oauth2)
):
    """
    Server-Sent Events (SSE) endpoint for real-time foreground notifications.
    Prefers single-use ?ticket= (from POST /sse-ticket) or Authorization Bearer header;
    retains ?token= compatibility for legacy clients.
    """
    db = SessionLocal()
    try:
        if ticket:
            ticket_uid = _consume_sse_ticket(ticket)
            if ticket_uid is None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid or expired SSE ticket.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            current_user = db.execute(select(User).where(User.id == ticket_uid)).scalar_one_or_none()
            if not current_user or not current_user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User not found or inactive.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            uid = current_user.id
        else:
            actual_token = bearer_token or token
            current_user, _ = authenticate_token_payload(db, actual_token)
            uid = current_user.id
    finally:
        db.close()

    _ensure_redis_pubsub_listener()
    loop = asyncio.get_running_loop()
    q: asyncio.Queue = asyncio.Queue(maxsize=100)
    conn_entry = (loop, q)
    with _sse_lock:
        queues = user_sse_queues.setdefault(uid, [])
        if len(queues) >= _MAX_SSE_QUEUES_PER_USER:
            queues.pop(0)
        queues.append(conn_entry)

    async def event_generator():
        try:
            while True:
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=_SSE_HEARTBEAT_SECONDS)
                    yield f"data: {json.dumps(msg)}\n\n"
                except asyncio.TimeoutError:
                    # Keepalive comment prevents load-balancer/proxy idle timeouts
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            with _sse_lock:
                if uid in user_sse_queues and conn_entry in user_sse_queues[uid]:
                    user_sse_queues[uid].remove(conn_entry)
                if uid in user_sse_queues and not user_sse_queues[uid]:
                    del user_sse_queues[uid]

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


def _send_webpush_batch(sub_records: List[Tuple[int, str, str, str]], serialized_payload: str, key_path: str) -> None:
    stale_ids: List[int] = []
    for sub_id, endpoint, p256dh, auth in sub_records:
        subscription_info = {
            "endpoint": endpoint,
            "keys": {"p256dh": p256dh, "auth": auth},
        }
        try:
            pywebpush.webpush(
                subscription_info=subscription_info,
                data=serialized_payload,
                vapid_private_key=key_path,
                vapid_claims=VAPID_CLAIMS,
                timeout=5,
            )
        except pywebpush.WebPushException as ex:
            logger.warning("[NOTIFICATIONS] Web Push failed (%s)", type(ex).__name__)
            if ex.response and ex.response.status_code in [404, 410]:
                stale_ids.append(sub_id)
        except Exception as ex:
            logger.error("[NOTIFICATIONS] Unexpected Web Push error (%s)", type(ex).__name__)

    if stale_ids:
        cleanup_db = SessionLocal()
        try:
            for sub_id in stale_ids:
                obj = cleanup_db.get(PushSubscription, sub_id)
                if obj is not None:
                    cleanup_db.delete(obj)
            cleanup_db.commit()
        except Exception:
            cleanup_db.rollback()
        finally:
            cleanup_db.close()


def broadcast_notification(db: Session, user_ids: List[int], payload: Dict[str, Any]):
    """
    Utility function to send a Web Push AND SSE message to the given users.
    Cross-worker SSE uses Redis Pub/Sub when configured; Web Push runs asynchronously
    in a bounded threadpool so high-user fan-outs never block the caller.
    """
    if not user_ids:
        return

    # 1. Broadcast to open SSE connections (foreground across all workers)
    client = get_redis_client()
    published_via_redis = False
    if client is not None:
        try:
            client.publish(_SSE_PUBSUB_CHANNEL, json.dumps({"user_ids": user_ids, "payload": payload}))
            published_via_redis = True
        except Exception:
            published_via_redis = False

    if not published_via_redis:
        _deliver_local_sse(user_ids, payload)

    # 2. Send Web Push to registered devices (background/locked, non-blocking)
    key_path = _resolve_vapid_key_path()
    if not os.path.exists(key_path):
        logger.warning("[NOTIFICATIONS] VAPID private key file not found at %s; skipping Web Push.", key_path)
        return

    subs = db.execute(select(PushSubscription).where(PushSubscription.user_id.in_(user_ids))).scalars().all()
    if not subs:
        return

    serialized_payload = json.dumps(payload)
    sub_records = [(s.id, s.endpoint, s.p256dh, s.auth) for s in subs]
    _push_executor.submit(_send_webpush_batch, sub_records, serialized_payload, key_path)
