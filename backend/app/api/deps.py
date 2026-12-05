import time
from typing import List, Callable, Optional, Tuple, Dict, Any
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.db.session import get_db
from app.core.cache import invalidate_cache, ttl_get, ttl_set
from app.core.config import settings
from app.core.security import decode_access_token
from app.models.user import User, RevokedToken, UserTokenInvalidation

_AUTH_CACHE_TTL_SECONDS = 15.0

reusable_oauth2 = OAuth2PasswordBearer(
    tokenUrl=f"{settings.API_V1_STR}/auth/login",
    auto_error=False
)


def invalidate_auth_cache(user_id: Optional[int] = None) -> None:
    """Clear cached JWT user validations globally or for a specific user ID."""
    if user_id is None:
        invalidate_cache("auth:")
    else:
        invalidate_cache(f"auth:{int(user_id)}:")


def authenticate_token_payload(
    db: Session,
    token: Optional[str],
    use_cache: bool = True,
) -> Tuple[User, Dict[str, Any]]:
    """
    Validate a JWT bearer token, verify revocation/invalidation state, and return (User, payload).
    Shared by standard API routes and SSE notification streams.
    """
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Missing Bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token payload is missing subject claim.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        user_id_int = int(user_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid user ID format in token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    jti = payload.get("jti")
    iat = payload.get("iat")
    exp = payload.get("exp")
    cache_key = f"auth:{user_id_int}:{jti or '-'}:{iat if iat is not None else '-'}"

    if use_cache:
        hit, cached_snapshot = ttl_get(cache_key)
        if hit and isinstance(cached_snapshot, dict):
            token_role = payload.get("role")
            if token_role and token_role != cached_snapshot["role"]:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Token role mismatch. Please sign in again.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            transient_user = User(
                id=cached_snapshot["id"],
                email=cached_snapshot["email"],
                username=cached_snapshot["username"],
                role=cached_snapshot["role"],
                full_name=cached_snapshot["full_name"],
                is_active=cached_snapshot["is_active"],
            )
            return transient_user, payload

    # Fetch User + revocation state + invalidation cutoff in a single SQL round-trip
    revoked_id = None
    cutoff = None
    try:
        revoked_subq = (
            select(RevokedToken.id)
            .where(RevokedToken.jti == str(jti))
            .limit(1)
            .scalar_subquery()
            if jti
            else None
        )
        cutoff_subq = (
            select(UserTokenInvalidation.revoked_before_ts)
            .where(UserTokenInvalidation.user_id == user_id_int)
            .limit(1)
            .scalar_subquery()
            if iat is not None
            else None
        )
        cols = [User]
        if revoked_subq is not None:
            cols.append(revoked_subq.label("revoked_id"))
        if cutoff_subq is not None:
            cols.append(cutoff_subq.label("revoked_before_ts"))
        row = db.execute(select(*cols).where(User.id == user_id_int)).first()
        if not row:
            user = None
        else:
            mapping = row._mapping
            user = mapping[User]
            revoked_id = mapping.get("revoked_id")
            cutoff = mapping.get("revoked_before_ts")
    except Exception:
        user = db.execute(select(User).where(User.id == user_id_int)).scalar_one_or_none()

    if revoked_id is not None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token has been revoked.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if iat is not None and cutoff is not None and int(iat) < int(cutoff):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session invalidated due to credential update. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or session expired.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user account.",
        )

    token_role = payload.get("role")
    if token_role and token_role != user.role:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token role mismatch. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if use_cache:
        ttl_budget = _AUTH_CACHE_TTL_SECONDS
        if exp is not None:
            remaining = float(int(exp)) - time.time()
            ttl_budget = min(ttl_budget, max(0.0, remaining))
        if ttl_budget > 0.5:
            ttl_set(
                cache_key,
                {
                    "id": user.id,
                    "email": user.email,
                    "username": user.username,
                    "role": user.role,
                    "full_name": user.full_name,
                    "is_active": bool(user.is_active),
                },
                ttl_seconds=ttl_budget,
            )

    return user, payload


def get_current_user(
    db: Session = Depends(get_db),
    token: Optional[str] = Depends(reusable_oauth2)
) -> User:
    user, _ = authenticate_token_payload(db, token)
    return user


def require_role(allowed_roles: List[str]) -> Callable[[User], User]:
    def role_checker(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access Denied: Insufficient permissions to access this resource.",
            )
        return current_user
    return role_checker
