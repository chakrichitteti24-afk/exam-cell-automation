import asyncio
import ipaddress
import json
import os
import urllib.parse
from typing import Dict, List, Any
import pywebpush
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, field_validator
from sqlalchemy.orm import Session
from sqlalchemy import select

from app.api.deps import get_db, get_current_user
from app.db.session import SessionLocal
from app.core.config import settings
from app.models.user import User
from app.models.push_subscription import PushSubscription

router = APIRouter()

# In-memory queues for SSE broadcasting per user
user_sse_queues: Dict[int, List[asyncio.Queue]] = {}

def _resolve_vapid_key_path() -> str:
    path = settings.VAPID_PRIVATE_KEY_PATH
    if os.path.isabs(path):
        return path
    backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
    resolved = os.path.join(backend_dir, path)
    if os.path.exists(resolved):
        return resolved
    # Fallback to app directory if present
    app_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    return os.path.join(app_dir, path)

VAPID_CLAIMS = {"sub": settings.VAPID_CLAIMS_SUB}

class PushKeys(BaseModel):
    p256dh: str
    auth: str

class PushSubscribeRequest(BaseModel):
    endpoint: str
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

        # Reject loopback hostnames
        if hostname.lower() in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
            raise ValueError("Push endpoint cannot point to loopback addresses.")

        # Prevent SSRF to internal/private IP ranges (H1: check outside except ValueError so it isn't swallowed)
        ip = None
        try:
            ip = ipaddress.ip_address(hostname)
        except ValueError:
            ip = None

        if ip is not None:
            if ip.is_private or ip.is_loopback or ip.is_reserved or ip.is_link_local:
                raise ValueError("Push endpoint cannot point to private or internal network addresses.")
        else:
            # If not an IP literal, it's a domain name - ensure it contains at least one dot
            if "." not in hostname:
                raise ValueError("Push endpoint hostname must be a fully qualified domain name.")
        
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

from typing import Optional
from fastapi import Query
from app.api.deps import reusable_oauth2
from app.core.security import decode_access_token

@router.get("/stream")
async def sse_stream(
    token: Optional[str] = Query(None),
    bearer_token: Optional[str] = Depends(reusable_oauth2)
):
    """
    Server-Sent Events (SSE) endpoint for real-time foreground notifications.
    Supports both Authorization Bearer header and ?token= query parameter (for standard browser EventSource).
    """
    actual_token = bearer_token or token
    if not actual_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Missing Bearer token or token query parameter.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(actual_token)
    if not payload or not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        user_id_int = int(payload["sub"])
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid user ID format in token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # C4: Auth and DB lookup with explicit short-lived session closed BEFORE StreamingResponse
    # (Using Depends(get_db) on a StreamingResponse route keeps the DB session open for the SSE lifetime.)
    db = SessionLocal()
    try:
        current_user = db.execute(select(User).where(User.id == user_id_int)).scalar_one_or_none()
        if not current_user or not current_user.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User not found or inactive.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        uid = current_user.id
    finally:
        db.close()

    if uid not in user_sse_queues:
        user_sse_queues[uid] = []

    q = asyncio.Queue()
    user_sse_queues[uid].append(q)

    # C4: Generator does NOT use or reference db or current_user
    async def event_generator():
        try:
            while True:
                msg = await q.get()
                yield f"data: {json.dumps(msg)}\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            if uid in user_sse_queues and q in user_sse_queues[uid]:
                user_sse_queues[uid].remove(q)
            if uid in user_sse_queues and not user_sse_queues[uid]:
                del user_sse_queues[uid]

    return StreamingResponse(event_generator(), media_type="text/event-stream")

def broadcast_notification(db: Session, user_ids: List[int], payload: Dict[str, Any]):
    """
    Utility function to send a Web Push AND SSE message to the given users.
    Should be called from a background task or inline during critical actions.
    """
    # 1. Broadcast to open SSE connections (foreground)
    for uid in user_ids:
        if uid in user_sse_queues:
            for q in user_sse_queues[uid]:
                try:
                    q.put_nowait(payload)
                except Exception:
                    pass
                
    # 2. Send Web Push to registered devices (background/locked)
    key_path = _resolve_vapid_key_path()
    if not os.path.exists(key_path):
        print(f"[NOTIFICATIONS] VAPID private key file not found at {key_path}. Skipping Web Push.")
        return

    subs = db.execute(select(PushSubscription).where(PushSubscription.user_id.in_(user_ids))).scalars().all()
    
    for sub in subs:
        subscription_info = {
            "endpoint": sub.endpoint,
            "keys": {
                "p256dh": sub.p256dh,
                "auth": sub.auth
            }
        }
        try:
            pywebpush.webpush(
                subscription_info=subscription_info,
                data=json.dumps(payload),
                vapid_private_key=key_path,
                vapid_claims=VAPID_CLAIMS
            )
        except pywebpush.WebPushException as ex:
            print("Web Push Error:", repr(ex))
            if ex.response and ex.response.status_code in [404, 410]:
                try:
                    db.delete(sub)
                    db.commit()
                except Exception:
                    db.rollback()
        except Exception as ex:
            print("Unknown Push Error:", repr(ex))
