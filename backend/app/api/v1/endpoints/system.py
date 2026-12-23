import os
import time
from typing import Dict, Any, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import create_engine, select, text, inspect, func
from sqlalchemy.orm import Session
from app.db.session import get_db, engine
from app.core.config import settings
from app.api.deps import invalidate_auth_cache, require_role
from app.core.cache import invalidate_cache
from app.models.user import User
from app.models.academic import Department, Student, Invigilator
from app.models.infrastructure import Room, Bench, Seat
from app.models.exam import Exam, ExamStudent
from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord
from app.db.base import Base

router = APIRouter()

class NeonTestPayload(BaseModel):
    neon_url: str

class NeonMigratePayload(BaseModel):
    neon_url: str

@router.get('/status')
def get_system_database_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(['ROOT']))
):
    raw_url = str(settings.DATABASE_URL)
    is_neon = 'neon.tech' in raw_url.lower()
    dialect = engine.dialect.name

    if is_neon or dialect == 'postgresql':
        try:
            parts = raw_url.split('@')
            if len(parts) > 1:
                masked_url = 'postgresql://***:***@' + parts[1]
            else:
                masked_url = 'postgresql://***'
        except Exception:
            masked_url = 'postgresql://[configured]'
        db_type = 'Neon Serverless PostgreSQL' if is_neon else 'PostgreSQL'
    else:
        masked_url = 'sqlite:///gkce_exam_cell.db'
        db_type = 'SQLite (Write-Ahead Logging)'

    t0 = time.perf_counter()
    try:
        counts_row = db.execute(
            select(
                select(func.count(Department.id)).scalar_subquery().label('departments'),
                select(func.count(Room.id)).scalar_subquery().label('rooms'),
                select(func.count(Bench.id)).scalar_subquery().label('benches'),
                select(func.count(Student.id)).scalar_subquery().label('students'),
                select(func.count(Invigilator.id)).scalar_subquery().label('invigilators'),
                select(func.count(Exam.id)).scalar_subquery().label('exams'),
                select(func.count(StudentAllocation.id)).scalar_subquery().label('student_allocations'),
                select(func.count(InvigilatorAllocation.id)).scalar_subquery().label('invigilator_allocations'),
            )
        ).mappings().one()
        latency_ms = round((time.perf_counter() - t0) * 1000, 1)
        connected = True
        records = dict(counts_row)
    except Exception:
        connected = False
        latency_ms = -1
        records = {}

    return {
        'database_type': db_type,
        'dialect': dialect,
        'is_neon': is_neon,
        'is_connected': connected,
        'latency_ms': latency_ms,
        'connection_url': masked_url,
        'records_summary': records,
        'active_pool_size': (engine.pool.size() if callable(getattr(engine.pool, 'size', None)) else getattr(engine.pool, 'size', 1)) if hasattr(engine, 'pool') else 1,
    }

import ipaddress
import logging
import socket
import urllib.parse

logger = logging.getLogger("security")


def _is_disallowed_db_ip(ip: ipaddress._BaseAddress) -> bool:
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_reserved
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_unspecified
        or not ip.is_global
    )


def validate_database_url_ssrf(url_str: str) -> str:
    """
    OWASP A10: Prevent Server-Side Request Forgery (SSRF) against internal network/metadata services.
    """
    clean_url = url_str.strip().strip("'").strip('"')
    if not clean_url:
        raise HTTPException(status_code=400, detail="Database connection URL is required.")

    if clean_url.startswith("postgres://"):
        clean_url = clean_url.replace("postgres://", "postgresql://", 1)

    parsed = urllib.parse.urlparse(clean_url)
    if parsed.scheme.lower() not in ("postgresql", "postgres"):
        raise HTTPException(status_code=400, detail="Only secure PostgreSQL / Neon connection URLs are permitted.")

    hostname = parsed.hostname
    if not hostname:
        raise HTTPException(status_code=400, detail="Database URL must contain a valid hostname.")

    # Reject loopback and internal hostname patterns
    if hostname.lower() in ("localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal") or hostname.lower().endswith((".local", ".internal", ".localhost")):
        raise HTTPException(status_code=400, detail="Database URL cannot point to loopback or internal addresses.")

    try:
        ip = ipaddress.ip_address(hostname)
        if _is_disallowed_db_ip(ip):
            raise HTTPException(status_code=400, detail="Database URL cannot point to private or internal network addresses.")
    except ValueError:
        # Hostname is a domain name - resolve to ensure it does not resolve to private/link-local IP
        try:
            resolved_ips = socket.getaddrinfo(hostname, None)
            for item in resolved_ips:
                resolved_ip_str = item[4][0]
                res_ip = ipaddress.ip_address(resolved_ip_str)
                if _is_disallowed_db_ip(res_ip):
                    raise HTTPException(status_code=400, detail="Database hostname resolves to a restricted internal network address.")
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(status_code=400, detail="Unable to resolve database hostname to a valid public address.")

    return clean_url


@router.post('/test-neon')
def test_neon_connection(
    payload: NeonTestPayload,
    current_user: User = Depends(require_role(['ROOT']))
):
    url = validate_database_url_ssrf(payload.neon_url)
    use_pg8000 = False
    if url.startswith("postgresql://"):
        try:
            import psycopg2  # noqa: F401
            engine_url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
        except ImportError:
            engine_url = url.replace("postgresql://", "postgresql+pg8000://", 1)
            use_pg8000 = True
    else:
        engine_url = url
        use_pg8000 = "pg8000" in engine_url

    t0 = time.time()
    test_engine = None
    try:
        connect_args = {'timeout': 10} if use_pg8000 else {'connect_timeout': 10}
        test_engine = create_engine(
            engine_url,
            pool_pre_ping=True,
            connect_args=connect_args
        )
        with test_engine.connect() as conn:
            version_str = conn.execute(text('SELECT version();')).scalar()
            inspector = inspect(test_engine)
            existing_tables = inspector.get_table_names()

        latency_ms = round((time.time() - t0) * 1000, 1)

        return {
            'success': True,
            'message': 'Successfully connected to Neon Serverless PostgreSQL!',
            'latency_ms': latency_ms,
            'server_version': (version_str or '')[:60],
            'tables_found': existing_tables,
            'tables_count': len(existing_tables),
            'is_neon': 'neon.tech' in url.lower()
        }
    except Exception:
        logger.exception("Neon connection test failed")
        return {
            'success': False,
            'message': 'Connection failed. Verify host, credentials, and SSL configuration.',
            'latency_ms': round((time.time() - t0) * 1000, 1),
            'server_version': None,
            'tables_found': [],
            'tables_count': 0,
            'is_neon': 'neon.tech' in url.lower()
        }
    finally:
        if test_engine is not None:
            test_engine.dispose()


@router.post('/migrate-to-neon')
def migrate_data_to_neon(
    payload: NeonMigratePayload,
    current_user: User = Depends(require_role(['ROOT']))
):
    url = validate_database_url_ssrf(payload.neon_url)

    from migrate_to_neon import migrate_to_neon
    try:
        migrate_to_neon(url)
        return {
            'success': True,
            'message': 'All tables, records, and sequences migrated to Neon PostgreSQL successfully! Server environment updated.'
        }
    except (SystemExit, Exception):
        logger.exception("Neon migration failed")
        raise HTTPException(status_code=500, detail='Migration failed. Check server logs for details.')


@router.post('/clear-data')
def clear_system_data(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(['ROOT']))
):
    """
    Purge all fake / demo data (students, invigilators, rooms, exams, allocations).
    Preserves ROOT administrator account and standard institutional departments.
    """
    from clear_fake_data import clear_all_fake_data
    try:
        clear_all_fake_data(db)
        invalidate_cache()
        invalidate_auth_cache()
        return {
            'success': True,
            'message': 'All mock/demo data successfully purged. Database is ready for real institutional data.'
        }
    except Exception:
        logger.exception("Clear data failed")
        raise HTTPException(status_code=500, detail='Failed to clear data. Check server logs for details.')

