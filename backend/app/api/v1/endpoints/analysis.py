import json
from typing import List, Literal
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require_role
from app.core.analysis_archive import (
    archive_and_delete_ended_exams,
    archive_and_reset_expired_sem_allocations,
    maybe_auto_reset_expired_sem,
    snapshot_allocations_to_analysis,
)
from app.core.cache import ttl_get, ttl_set
from app.db.session import get_db
from app.models.analysis import AnalysisReport
from app.models.user import User
from app.schemas.analysis import AnalysisReportResponse

router = APIRouter()


def _to_response(row: AnalysisReport) -> AnalysisReportResponse:
    try:
        dept_map = json.loads(row.department_breakdown or "{}")
    except Exception:
        dept_map = {}
    try:
        ranges = json.loads(row.roll_ranges or "[]")
    except Exception:
        ranges = []
    try:
        grid = json.loads(getattr(row, "seating_grid", None) or "[]")
    except Exception:
        grid = []
    return AnalysisReportResponse(
        id=row.id,
        exam_type=row.exam_type,
        exam_subdivision=row.exam_subdivision,
        exam_id=row.exam_id,
        subject_code=row.subject_code,
        subject_name=row.subject_name,
        exam_date=row.exam_date,
        session=row.session,
        start_time=row.start_time,
        end_time=row.end_time,
        room_id=row.room_id,
        room_number=row.room_number,
        block=row.block,
        student_count=row.student_count,
        invigilator_name=row.invigilator_name,
        invigilator_faculty_id=row.invigilator_faculty_id,
        department_breakdown=dept_map if isinstance(dept_map, dict) else {},
        roll_ranges=ranges if isinstance(ranges, list) else [],
        seating_grid=grid if isinstance(grid, list) else [],
        reset_reason=row.reset_reason,
        archived_at=row.archived_at,
    )


@router.get("/", response_model=List[AnalysisReportResponse])
def list_analysis_reports(
    exam_type: Literal["SEM", "MID"] = Query("SEM"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    List stored Analysis Reports strictly separated by exam_type ('SEM' or 'MID').
    Runs a throttled check to archive and reset expired past-date SEM room allocations.
    """
    maybe_auto_reset_expired_sem(db)
    norm_type = exam_type.upper()
    cache_key = f"read:analysis:list:{norm_type}"
    hit, cached = ttl_get(cache_key)
    if hit:
        return cached

    rows = (
        db.execute(
            select(AnalysisReport)
            .where(AnalysisReport.exam_type == norm_type)
            .order_by(AnalysisReport.archived_at.desc(), AnalysisReport.exam_date.desc(), AnalysisReport.room_number.asc())
        )
        .scalars()
        .all()
    )
    result = [_to_response(r) for r in rows]
    ttl_set(cache_key, result, ttl_seconds=15.0)
    return result


@router.post("/archive-expired-sem")
def trigger_archive_expired_sem(
    max_age_hours: float = Query(24.0, ge=0.0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Archive SEM room allocations older than `max_age_hours` (default 24h / 1 day)
    into the SEM Analysis Report and reset those rooms.
    """
    reset_rooms_count = archive_and_reset_expired_sem_allocations(db, max_age_hours=max_age_hours)
    return {
        "archived_rooms_count": reset_rooms_count,
        "message": f"Archived and reset {reset_rooms_count} SEM room allocation(s).",
    }


@router.post("/archive-ended")
def trigger_archive_ended_exams(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Archive all exams whose scheduled time period has ended (saving date, timing,
    invigilator, and full seating grid) and auto-delete them from active schedules.
    """
    result = archive_and_delete_ended_exams(db)
    return {
        **result,
        "message": (
            f"Archived {result['archived_rooms_count']} room grid(s) and "
            f"removed {result['deleted_exams_count']} ended exam(s)."
        ),
    }


@router.post("/snapshot-current")
def snapshot_current_allocations(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """Snapshot all currently active MID/SEM room allocations into Analysis Reports."""
    saved_count = snapshot_allocations_to_analysis(db, reset_reason="ALLOCATED")
    return {"saved_count": saved_count}
