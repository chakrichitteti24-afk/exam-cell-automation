import os
import sys
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.analysis_archive import (
    archive_and_reset_expired_sem_allocations,
    snapshot_allocations_to_analysis,
)
from app.db.session import SessionLocal
from app.main import app
from app.models.academic import Invigilator, Student
from app.models.analysis import AnalysisReport
from app.models.exam import Exam
from app.models.infrastructure import Bench, Room, Seat
from app.models.seating import AttendanceRecord, InvigilatorAllocation, StudentAllocation

client = TestClient(app)


def _get_token(identifier: str, password: str) -> str:
    res = client.post(
        "/api/v1/auth/login",
        json={"identifier": identifier, "password": password},
    )
    assert res.status_code == 200, f"Login failed for {identifier}: {res.text}"
    return res.json()["access_token"]


def _clear_allocations_and_analysis():
    db = SessionLocal()
    try:
        db.execute(delete(AttendanceRecord))
        db.execute(delete(StudentAllocation))
        db.execute(delete(InvigilatorAllocation))
        db.execute(delete(AnalysisReport))
        # Reset exam statuses used by these tests
        for code in ("MAT301", "MAT302", "CS301"):
            ex = db.execute(select(Exam).where(Exam.subject_code == code)).scalars().first()
            if ex:
                ex.status = "SCHEDULED"
        db.commit()
    finally:
        db.close()


def _get_room_seat(db, room_number: str, bench_index: int = 0, seat_number: int = 1):
    room = db.execute(select(Room).where(Room.room_number == room_number)).scalars().first()
    benches = db.execute(select(Bench).where(Bench.room_id == room.id).order_by(Bench.bench_number)).scalars().all()
    bench = benches[bench_index]
    seat = db.execute(
        select(Seat).where(Seat.bench_id == bench.id, Seat.seat_number == seat_number)
    ).scalars().first()
    return room, bench, seat


def test_analysis_rbac_unauthenticated_and_forbidden():
    """Verify 401 for unauthenticated and 403 for STUDENT/INVIGILATOR on analysis endpoints."""
    endpoints = [
        ("GET", "/api/v1/analysis/"),
        ("POST", "/api/v1/analysis/snapshot-current"),
        ("POST", "/api/v1/analysis/archive-expired-sem"),
    ]

    for method, url in endpoints:
        res = client.request(method, url)
        assert res.status_code == 401, f"Expected 401 for unauth {method} {url}, got {res.status_code}"

    student_headers = {"Authorization": f"Bearer {_get_token('24F81A0501', 'gkce@1234')}"}
    inv_headers = {"Authorization": f"Bearer {_get_token('prof.sharma@gkce.edu.in', 'Faculty@123')}"}

    for role_name, headers in (("STUDENT", student_headers), ("INVIGILATOR", inv_headers)):
        for method, url in endpoints:
            res = client.request(method, url, headers=headers)
            assert res.status_code == 403, f"Expected 403 for {role_name} {method} {url}, got {res.status_code}"


def test_analysis_invalid_exam_type_returns_422():
    """Invalid exam_type query parameter must fail validation with 422."""
    root_headers = {"Authorization": f"Bearer {_get_token('admin@gkce.edu.in', 'Admin@123')}"}
    res = client.get("/api/v1/analysis/?exam_type=INVALID", headers=root_headers)
    assert res.status_code == 422


def test_snapshot_current_and_strict_sem_vs_mid_separation():
    """POST /snapshot-current saves active allocations and GET / separates SEM vs MID strictly."""
    _clear_allocations_and_analysis()
    root_headers = {"Authorization": f"Bearer {_get_token('admin@gkce.edu.in', 'Admin@123')}"}

    db = SessionLocal()
    try:
        mid_exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalars().first()
        sem_exam = db.execute(select(Exam).where(Exam.subject_code == "MAT302")).scalars().first()
        students = db.execute(select(Student).order_by(Student.id).limit(2)).scalars().all()
        inv = db.execute(select(Invigilator).order_by(Invigilator.id)).scalars().first()
        r101, b101, s101 = _get_room_seat(db, "101")
        r102, b102, s102 = _get_room_seat(db, "102")

        now_utc = datetime.now(timezone.utc)
        db.add_all([
            StudentAllocation(
                exam_id=mid_exam.id,
                student_id=students[0].id,
                room_id=r101.id,
                bench_id=b101.id,
                seat_id=s101.id,
                allocated_at=now_utc,
            ),
            InvigilatorAllocation(
                exam_id=mid_exam.id,
                invigilator_id=inv.id,
                room_id=r101.id,
            ),
            StudentAllocation(
                exam_id=sem_exam.id,
                student_id=students[1].id,
                room_id=r102.id,
                bench_id=b102.id,
                seat_id=s102.id,
                allocated_at=now_utc,
            ),
        ])
        db.commit()
    finally:
        db.close()

    snap_res = client.post("/api/v1/analysis/snapshot-current", headers=root_headers)
    assert snap_res.status_code == 200
    assert snap_res.json()["saved_count"] == 2

    mid_res = client.get("/api/v1/analysis/?exam_type=MID", headers=root_headers)
    sem_res = client.get("/api/v1/analysis/?exam_type=SEM", headers=root_headers)
    assert mid_res.status_code == 200
    assert sem_res.status_code == 200

    mid_rows = mid_res.json()
    sem_rows = sem_res.json()
    assert len(mid_rows) == 1
    assert len(sem_rows) == 1
    assert mid_rows[0]["exam_type"] == "MID"
    assert mid_rows[0]["subject_code"] == "MAT301"
    assert mid_rows[0]["room_number"] == "101"
    assert sem_rows[0]["exam_type"] == "SEM"
    assert sem_rows[0]["subject_code"] == "MAT302"
    assert sem_rows[0]["room_number"] == "102"


def test_archive_and_reset_expired_sem_leaves_mid_untouched():
    """SEM allocations older than 24h are archived, cleared, and marked COMPLETED; MID is untouched."""
    _clear_allocations_and_analysis()
    db = SessionLocal()
    try:
        mid_exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalars().first()
        sem_exam = db.execute(select(Exam).where(Exam.subject_code == "MAT302")).scalars().first()
        students = db.execute(select(Student).order_by(Student.id).limit(2)).scalars().all()
        inv = db.execute(select(Invigilator).order_by(Invigilator.id)).scalars().first()
        r101, b101, s101 = _get_room_seat(db, "101")
        r102, b102, s102 = _get_room_seat(db, "102")

        old_ts = datetime.now(timezone.utc) - timedelta(hours=30)
        db.add_all([
            StudentAllocation(
                exam_id=sem_exam.id,
                student_id=students[0].id,
                room_id=r101.id,
                bench_id=b101.id,
                seat_id=s101.id,
                allocated_at=old_ts,
            ),
            InvigilatorAllocation(
                exam_id=sem_exam.id,
                invigilator_id=inv.id,
                room_id=r101.id,
            ),
            AttendanceRecord(
                exam_id=sem_exam.id,
                student_id=students[0].id,
                room_id=r101.id,
                status="PRESENT",
            ),
            StudentAllocation(
                exam_id=mid_exam.id,
                student_id=students[1].id,
                room_id=r102.id,
                bench_id=b102.id,
                seat_id=s102.id,
                allocated_at=old_ts,
            ),
            InvigilatorAllocation(
                exam_id=mid_exam.id,
                invigilator_id=inv.id,
                room_id=r102.id,
            ),
        ])
        db.commit()

        archived_cnt = archive_and_reset_expired_sem_allocations(db, max_age_hours=24.0)
        assert archived_cnt == 1

        # SEM allocations/invigilators/attendance cleared, exam marked COMPLETED
        assert db.execute(
            select(StudentAllocation).where(StudentAllocation.exam_id == sem_exam.id)
        ).scalars().all() == []
        assert db.execute(
            select(InvigilatorAllocation).where(InvigilatorAllocation.exam_id == sem_exam.id)
        ).scalars().all() == []
        assert db.execute(
            select(AttendanceRecord).where(AttendanceRecord.exam_id == sem_exam.id)
        ).scalars().all() == []
        db.refresh(sem_exam)
        assert sem_exam.status == "COMPLETED"

        # SEM report archived with AUTO_1_DAY_SEM_RESET
        sem_reports = db.execute(
            select(AnalysisReport).where(AnalysisReport.exam_id == sem_exam.id)
        ).scalars().all()
        assert len(sem_reports) == 1
        assert sem_reports[0].exam_type == "SEM"
        assert sem_reports[0].reset_reason == "AUTO_1_DAY_SEM_RESET"

        # MID allocation and exam status untouched
        mid_allocs = db.execute(
            select(StudentAllocation).where(StudentAllocation.exam_id == mid_exam.id)
        ).scalars().all()
        assert len(mid_allocs) == 1
        db.refresh(mid_exam)
        assert mid_exam.status == "SCHEDULED"
    finally:
        db.close()


def test_snapshot_does_not_delete_unrelated_cross_pair():
    """
    Regression test: snapshotting (e1, r1) and (e2, r2) must NOT delete
    an existing snapshot row for (e2, r1).
    """
    _clear_allocations_and_analysis()
    db = SessionLocal()
    try:
        e1 = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalars().first()
        e2 = db.execute(select(Exam).where(Exam.subject_code == "MAT302")).scalars().first()
        students = db.execute(select(Student).order_by(Student.id).limit(2)).scalars().all()
        r1, b1, s1 = _get_room_seat(db, "101")
        r2, b2, s2 = _get_room_seat(db, "102")

        # Seed existing snapshot row for (e2, r1)
        existing_cross = AnalysisReport(
            exam_type=e2.exam_type,
            exam_subdivision=e2.exam_subdivision,
            exam_id=e2.id,
            subject_code=e2.subject_code,
            subject_name=e2.subject_name,
            exam_date=e2.exam_date,
            session=e2.session,
            start_time=e2.start_time,
            end_time=e2.end_time,
            room_id=r1.id,
            room_number=r1.room_number,
            block=r1.block,
            student_count=12,
            invigilator_name="Existing Invigilator",
            invigilator_faculty_id="FAC-OLD",
            department_breakdown='{"CSE": 12}',
            roll_ranges='["CSE-A: 23CS001 -> 23CS012 (12)"]',
            reset_reason="PRIOR_SNAPSHOT",
        )
        db.add(existing_cross)

        # Active allocations only for (e1, r1) and (e2, r2)
        db.add_all([
            StudentAllocation(
                exam_id=e1.id,
                student_id=students[0].id,
                room_id=r1.id,
                bench_id=b1.id,
                seat_id=s1.id,
            ),
            StudentAllocation(
                exam_id=e2.id,
                student_id=students[1].id,
                room_id=r2.id,
                bench_id=b2.id,
                seat_id=s2.id,
            ),
        ])
        db.commit()

        saved_count = snapshot_allocations_to_analysis(db, reset_reason="ALLOCATED")
        assert saved_count == 2

        remaining_pairs = {
            (row.exam_id, row.room_id): row.reset_reason
            for row in db.execute(select(AnalysisReport)).scalars().all()
        }
        assert (e2.id, r1.id) in remaining_pairs, "Unrelated (e2, r1) snapshot was wrongly deleted!"
        assert remaining_pairs[(e2.id, r1.id)] == "PRIOR_SNAPSHOT"
        assert remaining_pairs[(e1.id, r1.id)] == "ALLOCATED"
        assert remaining_pairs[(e2.id, r2.id)] == "ALLOCATED"
    finally:
        db.close()
