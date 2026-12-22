import logging
import os
import secrets
from typing import List, Optional, Union
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger("security")

_KNOWN_WEAK_SECRETS = {
    "gkce_exam_cell_super_secret_jwt_key_2026_production",
    "changeme",
    "secret",
    "supersecret",
    "default",
    "test",
    "jwt_secret",
}
_MIN_SECRET_KEY_LENGTH = 32


class Settings(BaseSettings):
    PROJECT_NAME: str = "Gokula Krishna College of Engineering - Exam Cell"
    API_V1_STR: str = "/api/v1"
    ENVIRONMENT: str = "development"

    # JWT Configuration: Enforce strong secret; fallback to cryptographically random token in dev
    SECRET_KEY: str = ""
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 8  # 8 hours

    # Optional Bootstrap Administrator Configuration (via environment: INITIAL_ADMIN_* or ROOT_ADMIN_*)
    INITIAL_ADMIN_EMAIL: Optional[str] = None
    INITIAL_ADMIN_PASSWORD: Optional[str] = None
    ROOT_ADMIN_EMAIL: Optional[str] = None
    ROOT_ADMIN_PASSWORD: Optional[str] = None

    # Optional server-side Gemini API key fallback for AI exam import
    GEMINI_API_KEY: Optional[str] = None

    # Security Limits
    MAX_UPLOAD_SIZE_MB: int = 5
    MAX_IMPORT_ROWS: int = 5000
    LOGIN_RATE_LIMIT_PER_MINUTE: int = 10
    API_RATE_LIMIT_PER_MINUTE: int = 300

    # High-Traffic Concurrency, Load Balancing & Redis Shared State
    REDIS_URL: Optional[str] = None
    TRUST_PROXY_HEADERS: bool = True
    MAX_CONCURRENT_REQUESTS: int = 250
    ANYIO_THREADPOOL_TOKENS: int = 100
    DB_POOL_SIZE: int = 12
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_TIMEOUT: int = 30
    PUSH_MAX_WORKERS: int = 8

    # VAPID Push Configuration
    VAPID_PUBLIC_KEY: str = (
        "BGRLRqJSrhA3m25HfGogDzaApqqM_oS_TJ5O6YpIMKO2VzesVMI_td9ouf_J2rJupWXb4X3u87R8zyjsqt6HXKE"
    )
    VAPID_PRIVATE_KEY_PATH: str = "private_key.pem"
    VAPID_CLAIMS_SUB: str = "mailto:admin@gkce.edu.in"

    # Database: Default SQLite for standalone, seamlessly handles Neon PostgreSQL
    _DEFAULT_DB_PATH: str = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "gkce_exam_cell.db")
    ).replace("\\", "/")
    DATABASE_URL: str = f"sqlite:///{_DEFAULT_DB_PATH}"

    BACKEND_CORS_ORIGINS: Union[List[str], str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        # Production deployments
        "https://exam-cell-automation-wqhg.vercel.app",
        "https://exam-cell-automation.vercel.app",
    ]

    @field_validator("ALGORITHM", mode="before")
    @classmethod
    def validate_algorithm(cls, v: str) -> str:
        alg = (v or "HS256").strip().upper()
        if alg not in {"HS256", "HS384", "HS512"}:
            raise ValueError(f"Unsupported or insecure JWT algorithm: {alg}")
        return alg

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def assemble_db_url(cls, v: str) -> str:
        if isinstance(v, str):
            # SQLAlchemy 2.1+ defaults bare postgresql:// to psycopg (v3); prefer psycopg2-binary,
            # but fall back to pure-Python pg8000 if psycopg2 DLLs are blocked (e.g. Windows App Control).
            if v.startswith("postgres://"):
                v = v.replace("postgres://", "postgresql://", 1)
            if v.startswith("postgresql://") or v.startswith("postgresql+psycopg2://"):
                use_pg8000 = False
                try:
                    import psycopg2  # noqa: F401
                except ImportError:
                    try:
                        import pg8000  # noqa: F401
                        use_pg8000 = True
                    except ImportError:
                        use_pg8000 = False
                if use_pg8000:
                    from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse
                    base = v.replace("postgresql+psycopg2://", "postgresql+pg8000://", 1).replace(
                        "postgresql://", "postgresql+pg8000://", 1
                    )
                    parsed = urlparse(base)
                    filtered_qs = [
                        (k, val)
                        for k, val in parse_qsl(parsed.query, keep_blank_values=True)
                        if k.lower() not in {"sslmode", "channel_binding"}
                    ]
                    return urlunparse(parsed._replace(query=urlencode(filtered_qs)))
                if v.startswith("postgresql://"):
                    return v.replace("postgresql://", "postgresql+psycopg2://", 1)
        return v

    @field_validator("BACKEND_CORS_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        origins: List[str]
        if isinstance(v, str):
            if v.startswith("[") and v.endswith("]"):
                import json
                try:
                    parsed = json.loads(v)
                    origins = [str(i).strip() for i in parsed if str(i).strip()]
                except Exception:
                    origins = [i.strip() for i in v.split(",") if i.strip()]
            else:
                origins = [i.strip() for i in v.split(",") if i.strip()]
        else:
            origins = [str(i).strip() for i in v if str(i).strip()]

        # Never permit wildcard '*' alongside allow_credentials=True
        if "*" in origins:
            raise ValueError("Wildcard '*' CORS origin is not allowed when credentials are enabled.")
        return origins

    @model_validator(mode="after")
    def finalize_security_settings(self) -> "Settings":
        # Merge ROOT_ADMIN_* aliases into INITIAL_ADMIN_*
        if not self.INITIAL_ADMIN_EMAIL and self.ROOT_ADMIN_EMAIL:
            self.INITIAL_ADMIN_EMAIL = self.ROOT_ADMIN_EMAIL
        if not self.INITIAL_ADMIN_PASSWORD and self.ROOT_ADMIN_PASSWORD:
            self.INITIAL_ADMIN_PASSWORD = self.ROOT_ADMIN_PASSWORD

        env_mode = (self.ENVIRONMENT or "development").strip().lower()
        key = (self.SECRET_KEY or os.environ.get("GKCE_JWT_SECRET") or os.environ.get("SECRET_KEY") or "").strip()

        is_weak = (not key) or (len(key) < _MIN_SECRET_KEY_LENGTH) or (key.lower() in _KNOWN_WEAK_SECRETS)

        if env_mode == "production":
            if is_weak:
                raise ValueError(
                    "Production startup blocked: GKCE_JWT_SECRET / SECRET_KEY must be set to a strong "
                    "cryptographically random value (>= 32 characters) and must not use a known default."
                )
            self.SECRET_KEY = key
            return self

        # Non-production: if missing or using a known leaked placeholder, load/generate .jwt_secret
        if is_weak:
            if key.lower() in _KNOWN_WEAK_SECRETS:
                logger.warning(
                    "Weak/default SECRET_KEY detected in %s environment; overriding with local .jwt_secret.",
                    env_mode,
                )
            secret_file = os.path.abspath(
                os.path.join(os.path.dirname(__file__), "..", "..", ".jwt_secret")
            )
            loaded = ""
            if os.path.exists(secret_file):
                try:
                    with open(secret_file, "r", encoding="utf-8") as f:
                        candidate = f.read().strip()
                        if len(candidate) >= _MIN_SECRET_KEY_LENGTH and candidate.lower() not in _KNOWN_WEAK_SECRETS:
                            loaded = candidate
                except Exception:
                    loaded = ""
            if not loaded:
                loaded = secrets.token_urlsafe(48)
                try:
                    with open(secret_file, "w", encoding="utf-8") as f:
                        f.write(loaded)
                    if os.name == "posix":
                        os.chmod(secret_file, 0o600)
                except Exception:
                    pass
            self.SECRET_KEY = loaded
        else:
            self.SECRET_KEY = key

        return self

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="allow"
    )


settings = Settings()


