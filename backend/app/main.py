from contextlib import asynccontextmanager
import logging
import re
import threading
import time
import uuid
from typing import Optional
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from app.core.cache import invalidate_cache, is_remote_cache_enabled
from app.core.config import settings
from app.db.session import SessionLocal
from app.db.init_db import init_db
from app.api.v1.api import api_router

logger = logging.getLogger("audit")
is_production = (settings.ENVIRONMENT or "development").strip().lower() == "production"


def _warm_remote_db_pool() -> None:
    """Pre-open a secondary pooled connection so first concurrent requests skip TLS cold-start."""
    try:
        db = SessionLocal()
        try:
            db.execute(text("SELECT 1"))
        finally:
            db.close()
    except Exception:
        pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize database tables and master seed data on startup
    db = SessionLocal()
    try:
        init_db(db)
    finally:
        db.close()
    if is_remote_cache_enabled():
        threading.Thread(target=_warm_remote_db_pool, daemon=True).start()
    yield


app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=None if is_production else f"{settings.API_V1_STR}/openapi.json",
    docs_url=None if is_production else "/docs",
    redoc_url=None if is_production else "/redoc",
    lifespan=lifespan,
)

_DEV_LAN_CORS_ORIGIN_REGEX = (
    r"^http://("
    r"localhost|"
    r"127\.0\.0\.1|"
    r"192\.168\.\d{1,3}\.\d{1,3}|"
    r"10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
    r"172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}"
    r"):3000$"
)


def get_cors_origin_regex(environment: Optional[str]) -> Optional[str]:
    """Allow private RFC-1918 LAN port-3000 origins only outside production."""
    if (environment or "development").strip().lower() == "production":
        return None
    return _DEV_LAN_CORS_ORIGIN_REGEX


# Set strictly validated CORS enabled origins and explicit allowed headers
cors_origins = (
    settings.BACKEND_CORS_ORIGINS
    if isinstance(settings.BACKEND_CORS_ORIGINS, list)
    else [settings.BACKEND_CORS_ORIGINS]
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_origin_regex=get_cors_origin_regex(settings.ENVIRONMENT),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With", "X-Request-ID"],
    expose_headers=["X-Request-ID"],
)
# Compress JSON responses >= 1KB (Starlette automatically excludes text/event-stream SSE)
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error processing %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error."},
    )


_READONLY_POST_SUFFIXES = (
    "/auth/login",
    "/import/validate",
    "/import/credentials-xlsx",
    "/notifications/sse-ticket",
    "/system/test-neon",
)


_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9\-_]{1,64}$")

_SENSITIVE_NO_STORE_PREFIXES = (
    f"{settings.API_V1_STR}/auth",
    f"{settings.API_V1_STR}/allocation/student",
    f"{settings.API_V1_STR}/students",
    f"{settings.API_V1_STR}/invigilators",
    f"{settings.API_V1_STR}/assistant",
    f"{settings.API_V1_STR}/system",
)


@app.middleware("http")
async def add_security_headers_and_audit(request: Request, call_next):
    raw_req_id = request.headers.get("X-Request-ID", "").strip()
    request_id = raw_req_id if _REQUEST_ID_RE.match(raw_req_id) else str(uuid.uuid4())
    client_ip = request.client.host if request.client else "unknown"
    t0 = time.perf_counter()

    response = await call_next(request)
    duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    # 1. Audit & Security Logging (ISO 27001 A.8.15 / OWASP A09) — path only, never query params
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        logger.info(
            "[AUDIT] %s %s status=%d duration_ms=%.2f ip=%s request_id=%s",
            request.method,
            request.url.path,
            response.status_code,
            duration_ms,
            client_ip,
            request_id,
        )
    elif response.status_code in (401, 403):
        logger.warning(
            "[SECURITY] %s %s status=%d ip=%s request_id=%s",
            request.method,
            request.url.path,
            response.status_code,
            client_ip,
            request_id,
        )

    if (
        request.method in ("POST", "PUT", "PATCH", "DELETE")
        and response.status_code < 400
        and not request.url.path.endswith(_READONLY_POST_SUFFIXES)
    ):
        invalidate_cache("read:")

    # 2. ISO 27001 / OWASP A05 Security Response Headers
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["X-Permitted-Cross-Domain-Policies"] = "none"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"

    if not request.url.path.startswith(("/docs", "/redoc")):
        response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"

    if request.url.path.startswith(_SENSITIVE_NO_STORE_PREFIXES):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"

    return response


app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/")
def root():
    payload = {
        "institution": "Gokula Krishna College of Engineering",
        "service": "Exam Cell Automation System API",
        "version": "1.0.0",
        "status": "OPERATIONAL",
    }
    if not is_production:
        payload["docs_url"] = "/docs"
    return payload


@app.get("/health")
def health_check():
    return {"status": "healthy"}
