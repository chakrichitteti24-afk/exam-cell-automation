from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.db.session import SessionLocal
from app.db.init_db import init_db
from app.api.v1.api import api_router

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize database tables and master seed data on startup
    db = SessionLocal()
    try:
        init_db(db)
    finally:
        db.close()
    yield

app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    lifespan=lifespan
)

# Set strictly validated CORS enabled origins
cors_origins = settings.BACKEND_CORS_ORIGINS if isinstance(settings.BACKEND_CORS_ORIGINS, list) else [settings.BACKEND_CORS_ORIGINS]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# OWASP A05 Security Headers & Audit Logging Middleware
from fastapi import Request
import time
import logging

logger = logging.getLogger("audit")

@app.middleware("http")
async def add_security_headers_and_audit(request: Request, call_next):
    # 1. Audit Logging for State-Changing Operations (OWASP A09)
    if request.method in ["POST", "PUT", "PATCH", "DELETE"]:
        client_ip = request.client.host if request.client else "unknown"
        path = request.url.path
        logger.info(f"[AUDIT] {request.method} {path} initiated from {client_ip}")

    # Process request
    response = await call_next(request)

    # 2. OWASP A05 Security Response Headers
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"

    return response

app.include_router(api_router, prefix=settings.API_V1_STR)

@app.get("/")
def root():
    return {
        "institution": "Gokula Krishna College of Engineering (Autonomous)",
        "service": "Exam Cell Automation System API",
        "version": "1.0.0",
        "docs_url": "/docs",
        "status": "OPERATIONAL"
    }

@app.get("/health")
def health_check():
    return {"status": "healthy"}
