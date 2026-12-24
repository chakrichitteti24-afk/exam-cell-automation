from collections import defaultdict
from datetime import datetime, timedelta, timezone
import json
import re
import time
from typing import Dict, List, Optional, Tuple
from sqlalchemy import delete, select, tuple_
from sqlalchemy.orm import Session

from app.core.cache import invalidate_cache
from app.models.academic import Department, Invigilator, Student
from app.models.analysis import AnalysisReport
from app.models.exam import Exam, ExamStudent
from app.models.infrastructure import Bench, Room, Seat
from app.models.seating import AttendanceRecord, InvigilatorAllocation, StudentAllocation

_LAST_AUTO_CHECK_TS = 0.0
_AUTO_CHECK_INTERVAL_SECONDS = 60.0
_IST_TZ = timezone(timedelta(hours=5, minutes=30))
_TIME_12H_RE = re.compile(r"(\d{1,2}):(\d{2})\s*(AM|PM)", re.IGNORECASE)
_TIME_24H_RE = re.compile(r"(\d{1,2}):(\d{2})")


def parse_exam_end_datetime(
    exam_date: Optional[str],
    end_time: Optional[str],
    session: Optional[str] = None,
) -> Optional[datetime]:
    """
    Parse an exam's (exam_date, end_time) into a timezone-aware IST datetime.
    Supports YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY and 12h/24h times.
    Falls back to 13:00 (FN) or 17:00 (AN) if end_time is missing/unparseable.
    """
    raw_date = (exam_date or "").strip()
    if not raw_date:
        return None

    parsed_date = None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            parsed_date = datetime.strptime(raw_date, fmt).date()
            break
        except ValueError:
            continue
    if parsed_date is None:
        return None

    raw_time = (end_time or "").strip()
    hour: Optional[int] = None
    minute: int = 0

    m12 = _TIME_12H_RE.search(raw_time)
    if m12:
        h = int(m12.group(1))
        minute = int(m12.group(2))
        mer = m12.group(3).upper()
        if mer == "PM" and h != 12:
            h += 12
        elif mer == "AM" and h == 12:
            h = 0
        hour = h
    else:
        m24 = _TIME_24H_RE.search(raw_time)
        if m24:
            h = int(m24.group(1))
            minute = int(m24.group(2))
            if 0 <= h <= 23 and 0 <= minute <= 59:
                hour = h

    if hour is None:
        sess_up = (session or "").upper()
        if "AFTERNOON" in sess_up or "(AN)" in sess_up or sess_up == "AN":
            hour, minute = 17, 0
        else:
            hour, minute = 13, 0

    return datetime(
        parsed_date.year,
        parsed_date.month,
        parsed_date.day,
        hour,
        minute,
        tzinfo=_IST_TZ,
    )


def snapshot_allocations_to_analysis(
    db: Session,
    exam_ids: Optional[List[int]] = None,
    reset_reason: str = "ALLOCATED",
) -> int:
    """
    Snapshot current room-wise allocations (exam type, room, student count,
    invigilator name, session FN/AN, timing, branches, roll ranges, and full seating_grid)
    into the `analysis_reports` table.
    """
    stmt = (
        select(
            StudentAllocation.exam_id,
            StudentAllocation.room_id,
            Student.roll_number,
            Student.name.label("student_name"),
            Student.section,
            Department.code.label("dept_code"),
            Bench.bench_number,
            Bench.row_index,
            Bench.col_index,
            Seat.seat_number,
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
        .join(Bench, Bench.id == StudentAllocation.bench_id)
        .join(Seat, Seat.id == StudentAllocation.seat_id)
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
    grouped_benches: Dict[Tuple[int, int], Dict[int, dict]] = defaultdict(dict)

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
        roll_clean = (r.roll_number or "").strip()
        grouped_rolls[key][(r.dept_code, sec)].append(roll_clean)

        b_map = grouped_benches[key]
        if r.bench_number not in b_map:
            b_map[r.bench_number] = {
                "bench_number": r.bench_number,
                "row_index": r.row_index,
                "col_index": r.col_index,
                "seats": [],
            }
        b_map[r.bench_number]["seats"].append({
            "seat_number": r.seat_number,
            "roll_number": roll_clean,
            "name": (getattr(r, "student_name", None) or "").strip(),
            "department_code": r.dept_code,
            "subject_code": r.subject_code,
        })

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

        grid_list = sorted(
            grouped_benches[key].values(),
            key=lambda b: (b["row_index"], b["col_index"], b["bench_number"]),
        )
        for bench_entry in grid_list:
            bench_entry["seats"].sort(key=lambda s: s["seat_number"])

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
                seating_grid=json.dumps(grid_list),
                reset_reason=reset_reason,
                archived_at=now_utc,
            )
        )

    if to_insert:
        db.bulk_save_objects(to_insert)
        db.commit()
        invalidate_cache("read:analysis:")
    return len(to_insert)


def archive_and_delete_ended_exams(
    db: Session,
    now_ist: Optional[datetime] = None,
    min_allocation_age_seconds: float = 0.0,
) -> Dict[str, int]:
    """
    Archive and auto-delete allocated exams whose scheduled time period (exam_date + end_time) has ended.
    Saves each allocated room's full snapshot (date, timing, invigilator, branches, roll ranges,
    and full seating_grid) into `analysis_reports`, then removes the live exam & its room allocations
    so rooms are freed and active lists stay clean.

    When `min_allocation_age_seconds > 0` (used by automatic background checks), only exams whose
    allocations are at least that old are auto-deleted so freshly created test/backdated allocations
    are never wiped immediately after creation.
    """
    ref_now = now_ist or datetime.now(_IST_TZ)
    all_exams = list(db.execute(select(Exam)).scalars().all())
    if not all_exams:
        return {"archived_rooms_count": 0, "deleted_exams_count": 0}

    alloc_time_rows = db.execute(
        select(StudentAllocation.exam_id, StudentAllocation.allocated_at)
    ).all()
    latest_alloc_by_exam: Dict[int, datetime] = {}
    for eid, alloc_dt in alloc_time_rows:
        if alloc_dt is None:
            continue
        if alloc_dt.tzinfo is None:
            alloc_dt = alloc_dt.replace(tzinfo=timezone.utc)
        prev = latest_alloc_by_exam.get(eid)
        if prev is None or alloc_dt > prev:
            latest_alloc_by_exam[eid] = alloc_dt

    now_utc = datetime.now(timezone.utc)
    ended_exam_ids: List[int] = []
    for ex in all_exams:
        end_dt = parse_exam_end_datetime(ex.exam_date, ex.end_time, ex.session)
        if end_dt is None or ref_now <= end_dt:
            continue
        if min_allocation_age_seconds > 0:
            latest_alloc = latest_alloc_by_exam.get(ex.id)
            if latest_alloc is None:
                continue
            if (now_utc - latest_alloc).total_seconds() < min_allocation_age_seconds:
                continue
        ended_exam_ids.append(ex.id)

    if not ended_exam_ids:
        return {"archived_rooms_count": 0, "deleted_exams_count": 0}

    archived_cnt = snapshot_allocations_to_analysis(
        db,
        exam_ids=ended_exam_ids,
        reset_reason="AUTO_TIME_ENDED",
    )

    db.execute(delete(AttendanceRecord).where(AttendanceRecord.exam_id.in_(ended_exam_ids)))
    db.execute(delete(StudentAllocation).where(StudentAllocation.exam_id.in_(ended_exam_ids)))
    db.execute(delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(ended_exam_ids)))
    db.execute(delete(ExamStudent).where(ExamStudent.exam_id.in_(ended_exam_ids)))
    db.execute(delete(Exam).where(Exam.id.in_(ended_exam_ids)))
    db.commit()

    invalidate_cache("read:exams:", "read:allocation:", "read:invigilators:", "read:analysis:")
    return {
        "archived_rooms_count": archived_cnt,
        "deleted_exams_count": len(ended_exam_ids),
    }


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
    """Throttled check (at most once per 60s) to auto-archive ended exams and >1-day-old SEM allocations."""
    global _LAST_AUTO_CHECK_TS
    now = time.monotonic()
    if (now - _LAST_AUTO_CHECK_TS) < _AUTO_CHECK_INTERVAL_SECONDS:
        return 0
    _LAST_AUTO_CHECK_TS = now
    try:
        ended_res = archive_and_delete_ended_exams(db, min_allocation_age_seconds=3600.0)
        sem_cnt = archive_and_reset_expired_sem_allocations(db, max_age_hours=24.0)
        return ended_res["archived_rooms_count"] + sem_cnt
    except Exception:
        db.rollback()
        return 0
