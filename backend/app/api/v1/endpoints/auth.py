import time
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session
from sqlalchemy import select, or_, func
from app.db.session import get_db
from app.core.config import settings
from app.core.security import verify_password, create_access_token
from app.api.deps import get_current_user
from app.models.user import User
from app.models.academic import Student
from app.schemas.auth import LoginRequest, TokenResponse, UserResponse

router = APIRouter()

# In-memory sliding-window rate limiter for brute-force protection
# BUG-12 FIX: plain dict with explicit eviction — no unbounded defaultdict growth
_login_attempts: dict[str, list[float]] = {}
_RATE_LIMIT_WINDOW = 60  # seconds
_RATE_LIMIT_MAX_KEYS = 10_000  # max unique IP:identifier keys before oldest eviction

@router.post("/login", response_model=TokenResponse)
def login_for_access_token(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Authenticate a user (ROOT, INVIGILATOR, or STUDENT) and return a signed JWT.
    Supports login via institutional email, username, or Student roll number.
    Rate limited to prevent credential brute-forcing.
    """
    clean_id = payload.identifier.strip()

    # Rate limit: sliding window per IP:identifier
    client_ip = request.client.host if request.client else "unknown"
    rate_key = f"{client_ip}:{clean_id.lower()}"
    now = time.time()

    # Prune expired timestamps for this key
    current_window = [t for t in _login_attempts.get(rate_key, []) if now - t < _RATE_LIMIT_WINDOW]
    if current_window:
        _login_attempts[rate_key] = current_window
    else:
        # BUG-12 FIX: evict empty keys immediately so dict never grows unboundedly
        _login_attempts.pop(rate_key, None)
        current_window = []

    # Evict oldest key if dict is too large (memory-leak guard)
    if len(_login_attempts) >= _RATE_LIMIT_MAX_KEYS:
        oldest = next(iter(_login_attempts))
        del _login_attempts[oldest]

    if len(current_window) >= settings.LOGIN_RATE_LIMIT_PER_MINUTE:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts. Please wait 60 seconds before retrying."
        )
    _login_attempts.setdefault(rate_key, []).append(now)

    # 1. Search users table by email or username
    # BUG-03 FIX: Use exact case-insensitive match (func.lower ==) instead of .ilike().
    # .ilike('%') or .ilike('%a%') matches ALL rows → MultipleResultsFound → 500 crash.
    user = db.execute(
        select(User).where(
            or_(
                func.lower(User.email) == clean_id.lower(),
                func.lower(User.username) == clean_id.lower()
            )
        )
    ).scalar_one_or_none()

    # 2. If not found, check if it's a student roll number (e.g. 23CS042)
    if not user:
        student = db.execute(
            select(Student).where(func.lower(Student.roll_number) == clean_id.lower())
        ).scalar_one_or_none()
        if student and student.user_id:
            user = db.execute(select(User).where(User.id == student.user_id)).scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username/email/roll number or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username/email/roll number or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # BUG-14 FIX: 403 Forbidden (not 400 Bad Request) — valid credentials, access denied
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is currently inactive.",
        )

    access_token = create_access_token(
        subject=user.id,
        role=user.role,
        extra_claims={"email": user.email, "role": user.role}
    )

    # Clear rate limit counter on successful login
    _login_attempts.pop(rate_key, None)

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        role=user.role,
        user_id=user.id,
        email=user.email,
        full_name=user.full_name,
        identifier=user.username
    )

@router.get("/me", response_model=UserResponse)
def read_current_user_profile(
    current_user: User = Depends(get_current_user)
):
    """
    Return the authenticated user's profile.
    """
    return current_user
