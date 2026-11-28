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
_ip_attempts: dict[str, list[float]] = {}  # H2: per-IP failed-attempt rate limiter
_RATE_LIMIT_WINDOW = 60  # seconds
_RATE_LIMIT_MAX_KEYS = 10_000  # max unique IP:identifier keys before oldest eviction
_IP_RATE_LIMIT_MAX = 20  # H2: max 20 failed login attempts per IP per minute

def _record_failed_attempt(client_ip: str, rate_key: str, now: float) -> None:
    """Record a failed login attempt for both per-IP and per-IP:identifier windows."""
    if len(_ip_attempts) >= _RATE_LIMIT_MAX_KEYS:
        del _ip_attempts[next(iter(_ip_attempts))]
    _ip_attempts.setdefault(client_ip, []).append(now)

    if len(_login_attempts) >= _RATE_LIMIT_MAX_KEYS:
        del _login_attempts[next(iter(_login_attempts))]
    _login_attempts.setdefault(rate_key, []).append(now)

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

    # H2: Per-IP rate limit (20 failed attempts per minute regardless of identifier)
    client_ip = request.client.host if request.client else "unknown"
    now = time.time()
    ip_window = [t for t in _ip_attempts.get(client_ip, []) if now - t < _RATE_LIMIT_WINDOW]
    if ip_window:
        _ip_attempts[client_ip] = ip_window
    else:
        _ip_attempts.pop(client_ip, None)
        ip_window = []
    if len(ip_window) >= _IP_RATE_LIMIT_MAX:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many login attempts from this IP address. Please wait 60 seconds before retrying."
        )

    # Rate limit: sliding window per IP:identifier
    rate_key = f"{client_ip}:{clean_id.lower()}"

    # Prune expired timestamps for this key
    current_window = [t for t in _login_attempts.get(rate_key, []) if now - t < _RATE_LIMIT_WINDOW]
    if current_window:
        _login_attempts[rate_key] = current_window
    else:
        # BUG-12 FIX: evict empty keys immediately so dict never grows unboundedly
        _login_attempts.pop(rate_key, None)
        current_window = []

    if len(current_window) >= settings.LOGIN_RATE_LIMIT_PER_MINUTE:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts. Please wait 60 seconds before retrying."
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
                    User.role == "ROOT"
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
        ).scalar_one_or_none()

    # 2. If not found, check if it's a student roll number or rollnumber@gkce.edu.in
    # M8 / H3: Only allow unique email, username, or unique roll number — no bare name-only login or full table scan
    if not user:
        roll_candidate = clean_id.lower()
        if roll_candidate.endswith("@gkce.eduin"):
            roll_candidate = roll_candidate[:-len("@gkce.eduin")].strip()
        elif roll_candidate.endswith("@gkce.edu.in"):
            roll_candidate = roll_candidate[:-len("@gkce.edu.in")].strip()
        student = db.execute(
            select(Student).where(func.lower(Student.roll_number) == roll_candidate).limit(1)
        ).scalar_one_or_none()
        if student and student.user_id:
            user = db.execute(select(User).where(User.id == student.user_id)).scalar_one_or_none()

    if not user:
        _record_failed_attempt(client_ip, rate_key, now)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username/email/roll number or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # C3: Verify password exclusively via hash check — no hardcoded bypass for any role
    pw_ok = verify_password(payload.password, user.hashed_password)

    if not pw_ok:
        _record_failed_attempt(client_ip, rate_key, now)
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

    # Clear per-account rate limit counter on successful login (keep IP failure history intact)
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
