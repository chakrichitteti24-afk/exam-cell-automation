from datetime import datetime, timezone
import logging
import threading
import time
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session
from sqlalchemy import delete as sql_delete, select, or_, func
from app.db.session import get_db
from app.core.cache import get_redis_client
from app.core.config import settings
from app.core.resilience import get_client_ip
from app.core.security import (
    verify_password,
    get_password_hash,
    create_access_token,
    validate_password_policy,
)
from app.api.deps import get_current_user, authenticate_token_payload, invalidate_auth_cache, reusable_oauth2
from app.models.user import User, RevokedToken, UserTokenInvalidation
from app.models.academic import Student
from app.schemas.auth import LoginRequest, ChangePasswordRequest, TokenResponse, UserResponse

router = APIRouter()
logger = logging.getLogger("security")

# Precompute dummy bcrypt hash to equalize login timing when user does not exist (mitigates user enumeration)
_DUMMY_PASSWORD_HASH = get_password_hash("gkce-timing-mitigation-constant-hash-2026")

# Thread-safe in-memory sliding-window rate limiter for brute-force protection
_rate_limit_lock = threading.Lock()
_login_attempts: dict[str, list[float]] = {}
_ip_attempts: dict[str, list[float]] = {}
_RATE_LIMIT_WINDOW = 60  # seconds
_RATE_LIMIT_MAX_KEYS = 10_000
_IP_RATE_LIMIT_MAX = 30  # max failed login attempts per IP per minute


def _prune_window_map(store: dict[str, list[float]], now: float) -> None:
    """Remove stale entries from a rate-limit map; evict oldest only if still at capacity."""
    expired = [
        k for k, stamps in store.items()
        if not stamps or (now - stamps[-1]) >= _RATE_LIMIT_WINDOW
    ]
    for k in expired:
        store.pop(k, None)
    if len(store) >= _RATE_LIMIT_MAX_KEYS:
        store.pop(next(iter(store)), None)


def _check_rate_limit(client_ip: str, rate_key: str, now: float) -> Optional[str]:
    """Check both per-IP and per-IP:identifier sliding windows (Redis-backed when available)."""
    client = get_redis_client()
    if client is not None:
        try:
            bucket = int(now // _RATE_LIMIT_WINDOW)
            ip_count = client.get(f"gkce:rl:login_ip:{client_ip}:{bucket}")
            if ip_count is not None and int(ip_count) >= _IP_RATE_LIMIT_MAX:
                return "Too many login attempts from this IP address. Please wait 60 seconds before retrying."
            key_count = client.get(f"gkce:rl:login_id:{rate_key}:{bucket}")
            if key_count is not None and int(key_count) >= settings.LOGIN_RATE_LIMIT_PER_MINUTE:
                return "Too many authentication attempts. Please wait 60 seconds before retrying."
            return None
        except Exception:
            pass

    with _rate_limit_lock:
        ip_window = [t for t in _ip_attempts.get(client_ip, []) if now - t < _RATE_LIMIT_WINDOW]
        if ip_window:
            _ip_attempts[client_ip] = ip_window
        else:
            _ip_attempts.pop(client_ip, None)
        if len(ip_window) >= _IP_RATE_LIMIT_MAX:
            return "Too many login attempts from this IP address. Please wait 60 seconds before retrying."

        current_window = [t for t in _login_attempts.get(rate_key, []) if now - t < _RATE_LIMIT_WINDOW]
        if current_window:
            _login_attempts[rate_key] = current_window
        else:
            _login_attempts.pop(rate_key, None)
        if len(current_window) >= settings.LOGIN_RATE_LIMIT_PER_MINUTE:
            return "Too many authentication attempts. Please wait 60 seconds before retrying."
    return None


def _record_failed_attempt(client_ip: str, rate_key: str, now: float) -> None:
    """Record a failed login attempt for both per-IP and per-IP:identifier windows."""
    client = get_redis_client()
    if client is not None:
        try:
            bucket = int(now // _RATE_LIMIT_WINDOW)
            pipe = client.pipeline(transaction=False)
            ip_k = f"gkce:rl:login_ip:{client_ip}:{bucket}"
            id_k = f"gkce:rl:login_id:{rate_key}:{bucket}"
            pipe.incr(ip_k)
            pipe.expire(ip_k, _RATE_LIMIT_WINDOW + 5)
            pipe.incr(id_k)
            pipe.expire(id_k, _RATE_LIMIT_WINDOW + 5)
            pipe.execute()
            return
        except Exception:
            pass

    with _rate_limit_lock:
        if len(_ip_attempts) >= _RATE_LIMIT_MAX_KEYS:
            _prune_window_map(_ip_attempts, now)
        _ip_attempts.setdefault(client_ip, []).append(now)

        if len(_login_attempts) >= _RATE_LIMIT_MAX_KEYS:
            _prune_window_map(_login_attempts, now)
        _login_attempts.setdefault(rate_key, []).append(now)


def _clear_login_attempts(rate_key: str) -> None:
    client = get_redis_client()
    if client is not None:
        try:
            bucket = int(time.time() // _RATE_LIMIT_WINDOW)
            client.delete(f"gkce:rl:login_id:{rate_key}:{bucket}")
        except Exception:
            pass
    with _rate_limit_lock:
        _login_attempts.pop(rate_key, None)


@router.post("/login", response_model=TokenResponse)
def login_for_access_token(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Authenticate a user (ROOT, INVIGILATOR, or STUDENT) and return a signed JWT.
    Supports login via institutional email, username, or Student roll number.
    Rate limited and timing-normalized to prevent credential brute-forcing and user enumeration.
    """
    clean_id = payload.identifier.strip()
    canonical_id = clean_id.lower()
    if canonical_id.endswith("@gkce.eduin"):
        canonical_id = canonical_id[:-len("@gkce.eduin")] + "@gkce.edu.in"

    client_ip = get_client_ip(request)
    now = time.time()
    rate_key = f"{client_ip}:{canonical_id}"

    rate_limit_err = _check_rate_limit(client_ip, rate_key, now)
    if rate_limit_err:
        logger.warning("[SECURITY] Login rate limit exceeded ip=%s", client_ip)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=rate_limit_err,
            headers={"Retry-After": str(_RATE_LIMIT_WINDOW)},
        )

    # Normalize institutional domain typo (@gkce.eduin -> @gkce.edu.in)
    lookup_ids = [clean_id.lower()]
    if clean_id.lower().endswith("@gkce.eduin"):
        lookup_ids.append(clean_id.lower()[:-len("@gkce.eduin")] + "@gkce.edu.in")
    elif clean_id.lower().endswith("@gkce.edu.in"):
        lookup_ids.append(clean_id.lower()[:-len("@gkce.edu.in")] + "@gkce.eduin")

    # 1. Search users table by email or username (including root aliases)
    user = None
    if clean_id.lower() in ("root", "root@gkce.eduin", "root@gkce.edu.in"):
        user = db.execute(
            select(User).where(
                or_(
                    func.lower(User.email).in_(["root@gkce.edu.in", "root@gkce.eduin"]),
                    func.lower(User.username) == "root",
                )
            ).order_by(User.id.desc())
        ).scalars().first()

    if not user:
        user = db.execute(
            select(User).where(
                or_(
                    func.lower(User.email).in_(lookup_ids),
                    func.lower(User.username).in_(lookup_ids)
                )
            )
        ).scalars().first()

    # 2. If not found, check if it's a student roll number or rollnumber@gkce.edu.in
    if not user:
        roll_candidate = clean_id.lower()
        if roll_candidate.endswith("@gkce.eduin"):
            roll_candidate = roll_candidate[:-len("@gkce.eduin")].strip()
        elif roll_candidate.endswith("@gkce.edu.in"):
            roll_candidate = roll_candidate[:-len("@gkce.edu.in")].strip()
        user = db.execute(
            select(User)
            .join(Student, Student.user_id == User.id)
            .where(func.lower(Student.roll_number) == roll_candidate)
            .limit(1)
        ).scalars().first()

    # Constant-time password verification: always invoke bcrypt even when user is None
    target_hash = user.hashed_password if user else _DUMMY_PASSWORD_HASH
    pw_ok = verify_password(payload.password, target_hash)

    if not user or not pw_ok:
        _record_failed_attempt(client_ip, rate_key, now)
        logger.warning("[SECURITY] Failed login attempt ip=%s", client_ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username/email/roll number or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        logger.warning("[SECURITY] Inactive account login blocked user_id=%d ip=%s", user.id, client_ip)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is currently inactive.",
        )

    access_token = create_access_token(
        subject=user.id,
        role=user.role,
        extra_claims={"email": user.email}
    )

    _clear_login_attempts(rate_key)
    logger.info("[SECURITY] Login succeeded user_id=%d role=%s ip=%s", user.id, user.role, client_ip)

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        role=user.role,
        user_id=user.id,
        email=user.email,
        full_name=user.full_name,
        identifier=user.username
    )


def _revoke_token_jti(db: Session, user_id: int, token_payload: dict) -> None:
    jti = token_payload.get("jti")
    if not jti:
        return
    exp_ts = token_payload.get("exp")
    expires_at = (
        datetime.fromtimestamp(int(exp_ts), tz=timezone.utc)
        if exp_ts is not None
        else datetime.now(timezone.utc)
    )
    existing = db.execute(select(RevokedToken).where(RevokedToken.jti == str(jti))).scalar_one_or_none()
    if not existing:
        db.add(RevokedToken(jti=str(jti), user_id=user_id, expires_at=expires_at))


@router.post("/logout", status_code=status.HTTP_200_OK)
def logout(
    db: Session = Depends(get_db),
    token: Optional[str] = Depends(reusable_oauth2),
):
    """Revoke the current Bearer JWT so it cannot be reused after logout."""
    user, token_payload = authenticate_token_payload(db, token, use_cache=False)
    _revoke_token_jti(db, user.id, token_payload)
    # Opportunistically purge expired revocation rows to keep index compact
    db.execute(sql_delete(RevokedToken).where(RevokedToken.expires_at < datetime.now(timezone.utc)))
    db.commit()
    invalidate_auth_cache(user.id)
    logger.info("[SECURITY] Logout token revoked user_id=%d", user.id)
    return {"message": "Successfully logged out."}


@router.post("/change-password", status_code=status.HTTP_200_OK)
def change_password(
    payload: ChangePasswordRequest,
    db: Session = Depends(get_db),
    token: Optional[str] = Depends(reusable_oauth2),
):
    """Allow ROOT administrators and STUDENT users to change their password and revoke prior sessions."""
    user, token_payload = authenticate_token_payload(db, token, use_cache=False)

    if user.role not in ("ROOT", "STUDENT"):
        logger.warning("[SECURITY] Unauthorized role password change blocked user_id=%d role=%s", user.id, user.role)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only ROOT administrators and students can change account passwords.",
        )

    if not verify_password(payload.current_password, user.hashed_password):
        logger.warning("[SECURITY] Failed password change (wrong current password) user_id=%d", user.id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Current password is incorrect.",
        )

    if payload.new_password == payload.current_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from current password.",
        )

    policy_err = validate_password_policy(payload.new_password)
    if policy_err:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=policy_err)

    now = datetime.now(timezone.utc)
    user.hashed_password = get_password_hash(payload.new_password)
    _revoke_token_jti(db, user.id, token_payload)

    invalidation = db.execute(
        select(UserTokenInvalidation).where(UserTokenInvalidation.user_id == user.id)
    ).scalar_one_or_none()
    cutoff_ts = int(now.timestamp())
    if invalidation:
        invalidation.revoked_before_ts = cutoff_ts
        invalidation.updated_at = now
    else:
        db.add(UserTokenInvalidation(user_id=user.id, revoked_before_ts=cutoff_ts, updated_at=now))

    db.commit()
    invalidate_auth_cache(user.id)
    logger.info("[SECURITY] Password changed and prior sessions invalidated user_id=%d", user.id)
    return {"message": "Password updated successfully. Please sign in again."}


@router.get("/me", response_model=UserResponse)
def read_current_user_profile(
    current_user: User = Depends(get_current_user)
):
    """
    Return the authenticated user's profile.
    """
    return current_user
