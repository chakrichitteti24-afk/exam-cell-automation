from collections import defaultdict
from datetime import datetime, timedelta, timezone
import json
import time
from typing import Dict, List, Optional, Tuple
from sqlalchemy import delete, select, tuple_
from sqlalchemy.orm import Session

from app.core.cache import invalidate_cache
from app.models.academic import Department, Invigilator, Student
from app.models.analysis import AnalysisReport
from app.models.exam import Exam
from app.models.infrastructure import Room
from app.models.seating import AttendanceRecord, InvigilatorAllocation, StudentAllocation

_LAST_AUTO_CHECK_TS = 0.0
_AUTO_CHECK_INTERVAL_SECONDS = 60.0


def snapshot_allocations_to_analysis(
    db: Session,
    exam_ids: Optional[List[int]] = None,
    reset_reason: str = "ALLOCATED",
) -> int:
    """
    Snapshot current room-wise allocations (exam type, room, student count,
    invigilator name, session FN/AN, timing, branches, and roll ranges)
    into the `analysis_reports` table.
    """
    stmt = (
        select(
            StudentAllocation.exam_id,
            StudentAllocation.room_id,
            Student.roll_number,
            Student.section,
            Department.code.label("dept_code"),
            Exam.exam_type,
            Exam.exam_subdivision,
            Exam.subject_code,
            Exam.subject_name,
            Exam.exam_date,
            Exam.session,
            Exam.start_time,
            Exam.end_time,
            Room.room_number,
            Room.block,
        )
        .select_from(StudentAllocation)
        .join(Exam, Exam.id == StudentAllocation.exam_id)
        .join(Room, Room.id == StudentAllocation.room_id)
        .join(Student, Student.id == StudentAllocation.student_id)
        .join(Department, Department.id == Student.department_id)
    )
    if exam_ids:
        stmt = stmt.where(StudentAllocation.exam_id.in_(exam_ids))

    rows = db.execute(stmt).all()
    if not rows:
        return 0

    inv_stmt = (
        select(
            InvigilatorAllocation.exam_id,
            InvigilatorAllocation.room_id,
            Invigilator.name,
            Invigilator.faculty_id,
        )
        .select_from(InvigilatorAllocation)
        .join(Invigilator, Invigilator.id == InvigilatorAllocation.invigilator_id)
    )
    if exam_ids:
        inv_stmt = inv_stmt.where(InvigilatorAllocation.exam_id.in_(exam_ids))

    inv_map: Dict[Tuple[int, int], Tuple[str, str]] = {}
    for i_row in db.execute(inv_stmt).all():
        key = (i_row.exam_id, i_row.room_id)
        if key not in inv_map:
            inv_map[key] = (i_row.name, i_row.faculty_id)
        else:
            prev_name, prev_fid = inv_map[key]
            if i_row.name not in prev_name:
                inv_map[key] = (f"{prev_name}, {i_row.name}", f"{prev_fid}, {i_row.faculty_id}".strip(", "))

    grouped_meta: Dict[Tuple[int, int], dict] = {}
    grouped_depts: Dict[Tuple[int, int], Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    grouped_rolls: Dict[Tuple[int, int], Dict[Tuple[str, str], List[str]]] = defaultdict(lambda: defaultdict(list))

    for r in rows:
        key = (r.exam_id, r.room_id)
        if key not in grouped_meta:
            ex_type = (getattr(r, "exam_type", None) or "MID").upper()
            grouped_meta[key] = {
                "exam_type": ex_type,
                "exam_subdivision": getattr(r, "exam_subdivision", None)
                or ("MID_1" if ex_type == "MID" else "REGULAR"),
                "exam_id": r.exam_id,
                "subject_code": r.subject_code,
                "subject_name": r.subject_name,
                "exam_date": r.exam_date,
                "session": r.session,
                "start_time": r.start_time or "10:00 AM",
                "end_time": r.end_time or "01:00 PM",
                "room_id": r.room_id,
                "room_number": r.room_number,
                "block": r.block or "Main Block",
            }
        grouped_depts[key][r.dept_code] += 1
        sec = (getattr(r, "section", None) or "A").strip().upper()
        grouped_rolls[key][(r.dept_code, sec)].append((r.roll_number or "").strip())

    # Replace existing snapshot rows for these exact (exam_id, room_id) pairs to avoid duplicates
    target_pairs = list(grouped_meta.keys())
    if target_pairs:
        chunk_size = 400
        for i in range(0, len(target_pairs), chunk_size):
            pair_chunk = target_pairs[i : i + chunk_size]
            db.execute(
                delete(AnalysisReport).where(
                    tuple_(AnalysisReport.exam_id, AnalysisReport.room_id).in_(pair_chunk)
                )
            )

    now_utc = datetime.now(timezone.utc)
    to_insert: List[AnalysisReport] = []
    for key, meta in grouped_meta.items():
        dept_counts = dict(grouped_depts[key])
        total_cnt = sum(dept_counts.values())
        inv_name, inv_fid = inv_map.get(key, ("Unassigned", ""))
        ranges_list: List[str] = []
        for (d_code, sec), r_list in sorted(grouped_rolls[key].items()):
            r_sorted = sorted(r_list, key=lambda x: x.upper())
            if r_sorted:
                ranges_list.append(
                    f"{d_code}-{sec}: {r_sorted[0]} → {r_sorted[-1]} ({len(r_sorted)})"
                )

        to_insert.append(
            AnalysisReport(
                exam_type=meta["exam_type"],
                exam_subdivision=meta["exam_subdivision"],
                exam_id=meta["exam_id"],
                subject_code=meta["subject_code"],
                subject_name=meta["subject_name"],
                exam_date=meta["exam_date"],
                session=meta["session"],
                start_time=meta["start_time"],
                end_time=meta["end_time"],
                room_id=meta["room_id"],
                room_number=meta["room_number"],
                block=meta["block"],
                student_count=total_cnt,
                invigilator_name=inv_name,
                invigilator_faculty_id=inv_fid,
                department_breakdown=json.dumps(dept_counts),
                roll_ranges=json.dumps(ranges_list),
                reset_reason=reset_reason,
                archived_at=now_utc,
            )
        )

    if to_insert:
        db.bulk_save_objects(to_insert)
        db.commit()
        invalidate_cache("read:analysis:")
    return len(to_insert)


def archive_and_reset_expired_sem_allocations(
    db: Session,
    max_age_hours: float = 24.0,
) -> int:
    """
    Archive and reset SEM exam room allocations that are at least `max_age_hours` (default 24h / 1 day) old
    AND whose exam_date has already passed (so future SEM exams allocated early are never wiped).
    Stores the room-wise analysis in `analysis_reports` under exam_type='SEM', then clears the
    rooms (StudentAllocation, InvigilatorAllocation, AttendanceRecord) and marks those SEM exams COMPLETED.
    """
    now_utc = datetime.now(timezone.utc)
    cutoff = now_utc - timedelta(hours=max_age_hours)
    is_sqlite = bool(db.bind is not None and db.bind.dialect.name == "sqlite")
    cutoff_val = cutoff.replace(tzinfo=None) if is_sqlite else cutoff
    today_str = now_utc.date().isoformat()

    expired_exam_ids = list(
        db.execute(
            select(StudentAllocation.exam_id)
            .join(Exam, Exam.id == StudentAllocation.exam_id)
            .where(
                Exam.exam_type == "SEM",
                StudentAllocation.allocated_at <= cutoff_val,
                Exam.exam_date < today_str,
            )
            .distinct()
        ).scalars().all()
    )
    if not expired_exam_ids:
        return 0

    archived_cnt = snapshot_allocations_to_analysis(
        db,
        exam_ids=expired_exam_ids,
        reset_reason="AUTO_1_DAY_SEM_RESET",
    )

    db.execute(delete(AttendanceRecord).where(AttendanceRecord.exam_id.in_(expired_exam_ids)))
    db.execute(delete(StudentAllocation).where(StudentAllocation.exam_id.in_(expired_exam_ids)))
    db.execute(delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(expired_exam_ids)))

    expired_exams = db.execute(select(Exam).where(Exam.id.in_(expired_exam_ids))).scalars().all()
    for ex in expired_exams:
        ex.status = "COMPLETED"

    db.commit()
    invalidate_cache("read:exams:", "read:allocation:", "read:invigilators:", "read:analysis:")
    return archived_cnt


def maybe_auto_reset_expired_sem(db: Session) -> int:
    """Throttled check (at most once per 60s) to auto-archive and reset >1-day-old SEM allocations."""
    global _LAST_AUTO_CHECK_TS
    now = time.monotonic()
    if (now - _LAST_AUTO_CHECK_TS) < _AUTO_CHECK_INTERVAL_SECONDS:
        return 0
    _LAST_AUTO_CHECK_TS = now
    try:
        return archive_and_reset_expired_sem_allocations(db, max_age_hours=24.0)
    except Exception:
        db.rollback()
        return 0
