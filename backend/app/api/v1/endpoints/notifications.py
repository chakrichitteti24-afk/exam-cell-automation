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
from datetime import datetime
from typing import Dict, List, Any, Optional, Tuple
import pywebpush
from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session
from sqlalchemy import func, select, update

from app.api.deps import get_db, get_current_user, authenticate_token_payload, reusable_oauth2
from app.db.session import SessionLocal
from app.core.cache import get_redis_client
from app.core.config import settings
from app.models.user import User
from app.models.push_subscription import PushSubscription
from app.models.notification import Notification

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


class NotificationItem(BaseModel):
    id: int
    title: str
    body: str
    notification_type: str
    url: Optional[str] = None
    data: Optional[Dict[str, Any]] = None
    is_read: bool
    created_at: Optional[datetime] = None


class NotificationListResponse(BaseModel):
    items: List[NotificationItem]
    unread_count: int


def _sanitize_internal_url(raw_url: Optional[str]) -> str:
    """Allow only safe same-origin relative paths (reject //, \\, javascript:, absolute URLs)."""
    if not raw_url or not isinstance(raw_url, str):
        return "/invigilator/dashboard"
    candidate = raw_url.strip()
    if not candidate.startswith("/") or candidate.startswith("//") or "\\" in candidate:
        return "/invigilator/dashboard"
    if any(ch in candidate for ch in ("\r", "\n", "\x00")):
        return "/invigilator/dashboard"
    return candidate[:255]


def _serialize_notification(n: Notification) -> NotificationItem:
    parsed_data: Optional[Dict[str, Any]] = None
    if n.metadata_json:
        try:
            loaded = json.loads(n.metadata_json)
            if isinstance(loaded, dict):
                parsed_data = loaded
        except Exception:
            parsed_data = None
    return NotificationItem(
        id=n.id,
        title=n.title,
        body=n.body,
        notification_type=n.notification_type or "INVIGILATOR_DUTY",
        url=_sanitize_internal_url(n.url),
        data=parsed_data,
        is_read=bool(n.is_read),
        created_at=n.created_at,
    )


@router.get("/", response_model=NotificationListResponse)
def list_my_notifications(
    limit: int = Query(30, ge=1, le=100),
    unread_only: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return persisted in-app notifications for the authenticated user (newest first),
    along with total unread count. Works even when the user was offline during assignment.
    """
    base_q = select(Notification).where(Notification.user_id == current_user.id)
    if unread_only:
        base_q = base_q.where(Notification.is_read.is_(False))
    rows = db.execute(
        base_q.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(limit)
    ).scalars().all()

    unread_count = db.execute(
        select(func.count(Notification.id)).where(
            Notification.user_id == current_user.id,
            Notification.is_read.is_(False),
        )
    ).scalar_one()

    return NotificationListResponse(
        items=[_serialize_notification(n) for n in rows],
        unread_count=int(unread_count or 0),
    )


@router.post("/{notification_id}/read", status_code=status.HTTP_200_OK)
def mark_notification_read(
    notification_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark a single notification belonging to the current user as read."""
    notif = db.execute(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if not notif:
        raise HTTPException(status_code=404, detail="Notification not found.")
    if not notif.is_read:
        notif.is_read = True
        db.commit()
    return {"status": "ok", "id": notification_id}


@router.post("/read-all", status_code=status.HTTP_200_OK)
def mark_all_notifications_read(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark all unread notifications belonging to the current user as read."""
    result = db.execute(
        update(Notification)
        .where(
            Notification.user_id == current_user.id,
            Notification.is_read.is_(False),
        )
        .values(is_read=True)
    )
    db.commit()
    return {"status": "ok", "updated": int(result.rowcount or 0)}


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
            old_loop, old_q = queues.pop(0)
            try:
                old_loop.call_soon_threadsafe(old_q.put_nowait, None)
            except Exception:
                pass
        queues.append(conn_entry)

    async def event_generator():
        try:
            while True:
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=_SSE_HEARTBEAT_SECONDS)
                    if msg is None:
                        break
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


def _persist_notifications(db: Session, user_ids: List[int], payload: Dict[str, Any]) -> Dict[int, int]:
    """Persist a Notification row for each unique user_id and return {user_id: notification_id}."""
    unique_uids = list(dict.fromkeys(int(uid) for uid in user_ids if uid))
    if not unique_uids:
        return {}
    title = str(payload.get("title") or "Exam Cell Notification")[:255]
    body = str(payload.get("body") or "")
    url = _sanitize_internal_url(payload.get("url"))
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    notif_type = str(data.get("type") or "INVIGILATOR_DUTY")[:50]
    metadata_json = json.dumps(data) if data else None

    rows = [
        Notification(
            user_id=uid,
            title=title,
            body=body,
            notification_type=notif_type,
            url=url,
            metadata_json=metadata_json,
            is_read=False,
        )
        for uid in unique_uids
    ]
    try:
        db.add_all(rows)
        db.commit()
        return {r.user_id: r.id for r in rows}
    except Exception as ex:
        db.rollback()
        logger.warning("[NOTIFICATIONS] Failed to persist notifications (%s)", type(ex).__name__)
        return {}


def broadcast_notification(db: Session, user_ids: List[int], payload: Dict[str, Any], persist: bool = True):
    """
    Utility function to persist in-app Notification records AND send SSE + Web Push
    to the given users. Cross-worker SSE uses Redis Pub/Sub when configured; Web Push
    runs asynchronously in a bounded threadpool so high-user fan-outs never block.
    """
    unique_uids = list(dict.fromkeys(int(uid) for uid in user_ids if uid))
    if not unique_uids:
        return

    # 0. Persist notification rows so offline faculty members see them on next login
    if persist:
        id_map = _persist_notifications(db, unique_uids, payload)
        if len(unique_uids) == 1 and unique_uids[0] in id_map:
            payload = {**payload, "id": id_map[unique_uids[0]]}

    # 1. Broadcast to open SSE connections (foreground across all workers)
    client = get_redis_client()
    published_via_redis = False
    if client is not None:
        try:
            client.publish(_SSE_PUBSUB_CHANNEL, json.dumps({"user_ids": unique_uids, "payload": payload}))
            published_via_redis = True
        except Exception:
            published_via_redis = False

    if not published_via_redis:
        _deliver_local_sse(unique_uids, payload)

    # 2. Send Web Push to registered devices (background/locked, non-blocking)
    key_path = _resolve_vapid_key_path()
    if not os.path.exists(key_path):
        logger.warning("[NOTIFICATIONS] VAPID private key file not found at %s; skipping Web Push.", key_path)
        return

    subs = db.execute(select(PushSubscription).where(PushSubscription.user_id.in_(unique_uids))).scalars().all()
    if not subs:
        return

    serialized_payload = json.dumps(payload)
    sub_records = [(s.id, s.endpoint, s.p256dh, s.auth) for s in subs]
    _push_executor.submit(_send_webpush_batch, sub_records, serialized_payload, key_path)


def notify_assigned_invigilators(
    db: Session,
    exam_ids: List[int],
    source: str = "DUTY_ASSIGNMENT",
    invigilator_ids: Optional[List[int]] = None,
) -> int:
    """
    Build personalized duty notifications for every invigilator assigned to the given
    exam_ids (optionally restricted to invigilator_ids so manual edits only notify
    the affected faculty member), persist them, and push over SSE + Web Push.
    Returns the number of unique faculty users notified.
    """
    from collections import defaultdict
    from app.models.academic import Invigilator
    from app.models.exam import Exam
    from app.models.infrastructure import Room
    from app.models.seating import InvigilatorAllocation

    if not exam_ids:
        return 0

    stmt = (
        select(
            Invigilator.user_id,
            Invigilator.name,
            Room.room_number,
            Room.block,
            Exam.exam_date,
            Exam.session,
            Exam.start_time,
            Exam.end_time,
            Exam.subject_code,
        )
        .join(InvigilatorAllocation, InvigilatorAllocation.invigilator_id == Invigilator.id)
        .join(Exam, Exam.id == InvigilatorAllocation.exam_id)
        .join(Room, Room.id == InvigilatorAllocation.room_id)
        .where(
            InvigilatorAllocation.exam_id.in_(exam_ids),
            Invigilator.user_id.is_not(None),
        )
    )
    if invigilator_ids is not None:
        clean_inv_ids = [int(iid) for iid in invigilator_ids if iid]
        if not clean_inv_ids:
            return 0
        stmt = stmt.where(InvigilatorAllocation.invigilator_id.in_(clean_inv_ids))

    rows = db.execute(stmt).all()

    if not rows:
        return 0

    grouped: Dict[int, Dict[str, Any]] = defaultdict(
        lambda: {
            "rooms": set(),
            "slots": set(),
            "subjects": set(),
        }
    )
    for uid, _name, room_num, block, ex_date, sess, start_t, end_t, subj_code in rows:
        if not uid:
            continue
        info = grouped[int(uid)]
        room_label = f"Room {room_num}" + (f" ({block})" if block else "")
        info["rooms"].add(room_label)
        time_part = f"{start_t} - {end_t}" if start_t and end_t else ""
        slot_label = f"{ex_date} {sess}" + (f" ({time_part})" if time_part else "")
        info["slots"].add(slot_label.strip())
        if subj_code:
            info["subjects"].add(subj_code)

    notified = 0
    for uid, info in grouped.items():
        rooms_sorted = sorted(info["rooms"])
        slots_sorted = sorted(info["slots"])
        subjects_sorted = sorted(info["subjects"])

        room_str = ", ".join(rooms_sorted[:2])
        if len(rooms_sorted) > 2:
            room_str += f" +{len(rooms_sorted) - 2} more"
        subj_str = ", ".join(subjects_sorted[:3]) if subjects_sorted else "Assigned Exam"
        if len(subjects_sorted) > 3:
            subj_str += f" +{len(subjects_sorted) - 3} more"
        slot_str = "; ".join(slots_sorted[:2])
        if len(slots_sorted) > 2:
            slot_str += f" +{len(slots_sorted) - 2} more"

        title = f"Hall Duty Assigned • {room_str}"
        body = f"You are assigned to {room_str} for {subj_str} on {slot_str}. Open your dashboard to view the seating roster."

        broadcast_notification(
            db,
            [uid],
            {
                "title": title,
                "body": body,
                "url": "/invigilator/dashboard",
                "vibrate": [400, 150, 400, 150, 400],
                "data": {
                    "type": "INVIGILATOR_DUTY",
                    "source": source,
                    "exam_ids": exam_ids,
                    "rooms": rooms_sorted,
                    "subjects": subjects_sorted,
                },
            },
            persist=True,
        )
        notified += 1

    return notified


def notify_invigilator_unassigned(
    db: Session,
    user_id: int,
    room_label: Optional[str] = None,
    source: str = "DUTY_REMOVED",
) -> bool:
    """Notify a faculty invigilator when their assigned hall duty is placed on hold or reassigned."""
    if not user_id:
        return False
    where_part = f" for {room_label}" if room_label else ""
    title = f"Duty Updated • {room_label}" if room_label else "Duty Placed on Hold"
    body = (
        f"Your invigilation duty{where_part} has been removed or reassigned by the exam cell. "
        "Open your dashboard to check your current schedule."
    )
    broadcast_notification(
        db,
        [int(user_id)],
        {
            "title": title,
            "body": body,
            "url": "/invigilator/dashboard",
            "vibrate": [250, 100, 250],
            "data": {
                "type": "INVIGILATOR_DUTY_REMOVED",
                "source": source,
                "room": room_label or "",
            },
        },
        persist=True,
    )
    return True
