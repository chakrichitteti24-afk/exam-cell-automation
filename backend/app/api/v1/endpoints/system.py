import os
import time
from typing import Dict, Any, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import create_engine, select, text, inspect, func
from sqlalchemy.orm import Session
from app.db.session import get_db, engine
from app.core.config import settings
from app.api.deps import require_role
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

    try:
        t0 = time.time()
        db.execute(text('SELECT 1'))
        latency_ms = round((time.time() - t0) * 1000, 1)
        connected = True
    except Exception:
        connected = False
        latency_ms = -1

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
    records = dict(counts_row)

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
import socket
import urllib.parse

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
    if hostname.lower() in ("localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"):
        raise HTTPException(status_code=400, detail="Database URL cannot point to loopback or metadata addresses.")

    try:
        ip = ipaddress.ip_address(hostname)
        if ip.is_private or ip.is_loopback or ip.is_reserved or ip.is_link_local:
            raise HTTPException(status_code=400, detail="Database URL cannot point to private or internal network addresses.")
    except ValueError:
        # Hostname is a domain name - resolve to ensure it does not resolve to private/link-local IP
        try:
            resolved_ips = socket.getaddrinfo(hostname, None)
            for item in resolved_ips:
                resolved_ip_str = item[4][0]
                res_ip = ipaddress.ip_address(resolved_ip_str)
                if res_ip.is_private or res_ip.is_loopback or res_ip.is_reserved or res_ip.is_link_local:
                    raise HTTPException(status_code=400, detail="Database hostname resolves to a restricted internal network address.")
        except HTTPException:
            raise
        except Exception:
            pass

    return clean_url

@router.post('/test-neon')
def test_neon_connection(
    payload: NeonTestPayload,
    current_user: User = Depends(require_role(['ROOT']))
):
    url = validate_database_url_ssrf(payload.neon_url)
    engine_url = url.replace("postgresql://", "postgresql+psycopg2://", 1) if url.startswith("postgresql://") else url

    t0 = time.time()
    try:
        test_engine = create_engine(
            engine_url,
            pool_pre_ping=True,
            connect_args={'connect_timeout': 10}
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
    except Exception as e:
        return {
            'success': False,
            'message': f'Connection failed: {str(e)}',
            'latency_ms': round((time.time() - t0) * 1000, 1),
            'server_version': None,
            'tables_found': [],
            'tables_count': 0,
            'is_neon': 'neon.tech' in url.lower()
        }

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
    except Exception as e:
        raise HTTPException(status_code=500, detail=f'Migration error: {str(e)}')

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
        return {
            'success': True,
            'message': 'All mock/demo data successfully purged. Database is ready for real institutional data.'
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f'Failed to clear data: {str(e)}')

