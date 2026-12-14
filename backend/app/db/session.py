import time
from typing import Generator
from sqlalchemy import create_engine, event, exc
from sqlalchemy.orm import sessionmaker, Session
from app.core.config import settings

_PRE_PING_IDLE_SECONDS = 150.0

# Common engine kwargs
engine_kwargs = {
    "echo": False,
}

_IS_PG8000 = settings.DATABASE_URL.startswith("postgresql+pg8000://")

if settings.DATABASE_URL.startswith("sqlite"):
    engine_kwargs["pool_pre_ping"] = True
    engine_kwargs["connect_args"] = {"check_same_thread": False, "timeout": 15}
elif "neon.tech" in settings.DATABASE_URL or "pooler" in settings.DATABASE_URL:
    # Neon Serverless PgBouncer: larger warm pool avoids TLS+SCRAM cold connects on parallel requests,
    # and idle-age pre-ping skips redundant WAN SELECT 1 round-trips on active connections.
    engine_kwargs["pool_size"] = max(2, int(settings.DB_POOL_SIZE))
    engine_kwargs["max_overflow"] = max(0, int(settings.DB_MAX_OVERFLOW))
    engine_kwargs["pool_timeout"] = max(5, int(settings.DB_POOL_TIMEOUT))
    engine_kwargs["pool_recycle"] = 180
    if _IS_PG8000:
        import ssl
        engine_kwargs["connect_args"] = {
            "timeout": 15,
            "ssl_context": ssl.create_default_context(),
        }
    else:
        engine_kwargs["connect_args"] = {
            "connect_timeout": 15,
            "keepalives": 1,
            "keepalives_idle": 30,
            "keepalives_interval": 10,
            "keepalives_count": 5
        }
else:
    # High concurrency pooling for standard PostgreSQL
    engine_kwargs["pool_pre_ping"] = True
    engine_kwargs["pool_size"] = max(2, int(settings.DB_POOL_SIZE))
    engine_kwargs["max_overflow"] = max(0, int(settings.DB_MAX_OVERFLOW))
    engine_kwargs["pool_timeout"] = max(5, int(settings.DB_POOL_TIMEOUT))
    engine_kwargs["pool_recycle"] = 300
    if _IS_PG8000:
        engine_kwargs["connect_args"] = {"timeout": 10}
    else:
        engine_kwargs["connect_args"] = {
            "connect_timeout": 10,
            "keepalives": 1,
            "keepalives_idle": 30,
            "keepalives_interval": 10,
            "keepalives_count": 5
        }

# SQLAlchemy 2.0 Engine
engine = create_engine(
    settings.DATABASE_URL,
    **engine_kwargs
)

if not settings.DATABASE_URL.startswith("sqlite") and (
    "neon.tech" in settings.DATABASE_URL or "pooler" in settings.DATABASE_URL
):
    @event.listens_for(engine, "checkin")
    def _mark_pool_checkin(dbapi_connection, connection_record):
        connection_record.info["last_used"] = time.monotonic()

    @event.listens_for(engine, "checkout")
    def _smart_idle_pre_ping(dbapi_connection, connection_record, connection_proxy):
        last_used = connection_record.info.get("last_used")
        if last_used is not None and (time.monotonic() - last_used) < _PRE_PING_IDLE_SECONDS:
            return
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("SELECT 1")
        except Exception as err:
            raise exc.DisconnectionError("Stale remote PostgreSQL connection detected") from err
        finally:
            cursor.close()
        connection_record.info["last_used"] = time.monotonic()

# Enable SQLite Write-Ahead Logging (WAL) for 500+ concurrent users
if settings.DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA temp_store=MEMORY")
        cursor.execute("PRAGMA cache_size=-64000")
        cursor.execute("PRAGMA mmap_size=268435456")
        cursor.execute("PRAGMA foreign_keys=ON")   # H8: enforce FK integrity
        cursor.execute("PRAGMA busy_timeout=15000") # H8: 15s busy wait instead of immediate error
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
