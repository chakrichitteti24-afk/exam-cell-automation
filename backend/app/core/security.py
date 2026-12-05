from datetime import datetime, timedelta, timezone
import secrets
import string
import uuid
from typing import Any, Dict, Optional, Union
import bcrypt
from jose import jwt
from app.core.config import settings

ALLOWED_JWT_ALGORITHMS = {"HS256", "HS384", "HS512"}
_TEMP_PW_ALPHABET = string.ascii_letters + string.digits + "!@#$%"
_COMMON_WEAK_PASSWORDS = frozenset({
    "password",
    "password123",
    "password@123",
    "12345678",
    "123456789",
    "qwerty123",
    "qwerty@123",
    "gkce@1234",
    "changeme",
    "welcome123",
})


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if not plain_password or not hashed_password:
        return False
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def get_password_hash(password: str, rounds: int = 12) -> str:
    salt = bcrypt.gensalt(rounds=rounds)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def generate_temp_password(length: int = 12) -> str:
    """Generate a cryptographically random temporary password containing mixed character classes."""
    effective_len = max(length, 10)
    chars = [
        secrets.choice(string.ascii_uppercase),
        secrets.choice(string.ascii_lowercase),
        secrets.choice(string.digits),
        secrets.choice("!@#$%"),
    ]
    chars.extend(secrets.choice(_TEMP_PW_ALPHABET) for _ in range(effective_len - 4))
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def validate_password_policy(password: str) -> Optional[str]:
    """Validate ISO 27001 password complexity and bcrypt byte-length limits. Returns error message or None."""
    if not password or len(password) < 8:
        return "Password must be at least 8 characters long."
    if len(password.encode("utf-8")) > 72:
        return "Password must not exceed 72 bytes."
    if password.strip().lower() in _COMMON_WEAK_PASSWORDS:
        return "Password is too common or weak. Choose a stronger password."
    has_upper = any(c.isupper() for c in password)
    has_lower = any(c.islower() for c in password)
    has_digit = any(c.isdigit() for c in password)
    has_special = any(not c.isalnum() and not c.isspace() for c in password)
    if not (has_upper and has_lower and has_digit and has_special):
        return (
            "Password must include at least one uppercase letter, one lowercase letter, "
            "one digit, and one special character."
        )
    return None


def create_access_token(
    subject: Union[str, Any],
    role: str,
    extra_claims: Optional[Dict[str, Any]] = None,
    expires_delta: Optional[timedelta] = None,
) -> str:
    if settings.ALGORITHM not in ALLOWED_JWT_ALGORITHMS:
        raise ValueError("Unsupported JWT signing algorithm.")

    now = datetime.now(timezone.utc)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    to_encode: Dict[str, Any] = {
        "exp": expire,
        "iat": int(now.timestamp()),
        "nbf": int(now.timestamp()),
        "jti": str(uuid.uuid4()),
        "type": "access",
        "sub": str(subject),
        "role": role,
    }
    if extra_claims:
        for k, v in extra_claims.items():
            if k not in {"exp", "iat", "nbf", "jti", "type", "sub", "role"}:
                to_encode[k] = v

    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    if not token or settings.ALGORITHM not in ALLOWED_JWT_ALGORITHMS:
        return None
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={"require_exp": True, "require_sub": True},
        )
        if payload.get("type") not in (None, "access"):
            return None
        return payload
    except Exception:
        return None
