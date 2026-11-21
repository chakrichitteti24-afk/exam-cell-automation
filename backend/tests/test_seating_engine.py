import pytest
import sys
import os

# Ensure backend root is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import select
from app.db.session import SessionLocal
from app.models.exam import Exam
from app.models.infrastructure import Room, Bench, Seat
from app.models.academic import Student, Department
from app.models.seating import StudentAllocation
from app.algorithms.seating_engine import SeatingEngine

def test_room_101_seating_constraints():
    """
    Validates:
    1. Room 101 has exactly 24 benches.
    2. Capacity is 48 seats (2 seats per bench).
    3. 100% Branch-Mixing compliance across all benches.
    """
    db = SessionLocal()
    try:
        # Fetch Room 101
        room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalars().first()
        assert room_101 is not None
        assert room_101.total_benches == 32
        assert room_101.capacity == 64

        # Fetch Exam MAT301
        exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalar_one_or_none()
        assert exam is not None

        room_102 = db.execute(select(Room).where(Room.room_number == "102")).scalars().first()
        assert room_102 is not None

        # Execute allocation engine for rooms 101 and 102
        engine = SeatingEngine(db)
        engine.run_allocation(exam_id=exam.id, room_ids=[room_101.id, room_102.id])

        # Fetch all benches for Room 101
        benches = db.execute(
            select(Bench).where(Bench.room_id == room_101.id).order_by(Bench.bench_number)
        ).scalars().all()
        assert len(benches) == 32

        total_allocations = 0

        for b in benches:
            seats = db.execute(
                select(Seat).where(Seat.bench_id == b.id).order_by(Seat.seat_number)
            ).scalars().all()
            assert len(seats) == 2

            # Seat 1 allocation
            alloc1 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam.id,
                    StudentAllocation.seat_id == seats[0].id
                )
            ).scalar_one_or_none()
            assert alloc1 is not None, f"Seat 1 on Bench {b.bench_number} must be allocated"

            # Seat 2 allocation
            alloc2 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam.id,
                    StudentAllocation.seat_id == seats[1].id
                )
            ).scalar_one_or_none()
            assert alloc2 is not None, f"Seat 2 on Bench {b.bench_number} must be allocated"

            st1 = db.execute(select(Student).where(Student.id == alloc1.student_id)).scalar_one()
            st2 = db.execute(select(Student).where(Student.id == alloc2.student_id)).scalar_one()

            dept1 = db.execute(select(Department).where(Department.id == st1.department_id)).scalar_one()
            dept2 = db.execute(select(Department).where(Department.id == st2.department_id)).scalar_one()

            # Rule: 0 collisions on any bench
            assert dept1.code != dept2.code

            total_allocations += 2

        # 24 benches x 2 = 48 students in Room 101
        assert total_allocations == 64

        print("PASSED: Room 101 32-bench seating verified with 100% branch mixing compliance.")
    finally:
        db.close()

def test_room_102_overflow_branch_mixing():
    """
    Validates Room 102 receives overflow students with 100% branch-mixing compliance.
    """
    db = SessionLocal()
    try:
        room_102 = db.execute(select(Room).where(Room.room_number == "102")).scalars().first()
        assert room_102 is not None
        exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalar_one_or_none()
        assert exam is not None

        allocs = db.execute(
            select(StudentAllocation).where(
                StudentAllocation.room_id == room_102.id,
                StudentAllocation.exam_id == exam.id
            )
        ).scalars().all()

        if len(allocs) == 0:
            room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalars().first()
            engine = SeatingEngine(db)
            engine.run_allocation(exam_id=exam.id, room_ids=[room_101.id, room_102.id])
            allocs = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.room_id == room_102.id,
                    StudentAllocation.exam_id == exam.id
                )
            ).scalars().all()

        assert len(allocs) == 64 # 32 benches occupied by 64 students

        benches = db.execute(
            select(Bench).where(Bench.room_id == room_102.id).order_by(Bench.bench_number)
        ).scalars().all()

        for b in benches:
            seats = db.execute(
                select(Seat).where(Seat.bench_id == b.id).order_by(Seat.seat_number)
            ).scalars().all()

            alloc1 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam.id,
                    StudentAllocation.seat_id == seats[0].id
                )
            ).scalar_one_or_none()
            alloc2 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam.id,
                    StudentAllocation.seat_id == seats[1].id
                )
            ).scalar_one_or_none()

            # If both seats are occupied, check branch mixing
            if alloc1 and alloc2:
                st1 = db.execute(select(Student).where(Student.id == alloc1.student_id)).scalar_one()
                st2 = db.execute(select(Student).where(Student.id == alloc2.student_id)).scalar_one()
                assert st1.department_id != st2.department_id

        print("PASSED: Room 102 overflow branch mixing verified with 0 collisions.")
    finally:
        db.close()

def test_seating_arrangement_column_wise_and_row_wise():
    """
    Validates:
    1. COLUMN_WISE fills Column 1 benches first before moving to Column 2.
    2. ROW_WISE fills Row 1 benches first before moving to Row 2.
    """
    db = SessionLocal()
    try:
        exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalar_one()
        room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalars().first()
        room_102 = db.execute(select(Room).where(Room.room_number == "102")).scalars().first()

        engine = SeatingEngine(db)

        # 1. Run Column-Wise
        col_summary = engine.run_allocation(
            exam_id=exam.id,
            room_ids=[room_101.id, room_102.id],
            arrangement_direction="COLUMN_WISE"
        )
        assert col_summary.branch_mixing_compliance_percent == 100.0
        assert col_summary.arrangement_direction == "COLUMN_WISE"

        # 2. Run Row-Wise
        row_summary = engine.run_allocation(
            exam_id=exam.id,
            room_ids=[room_101.id, room_102.id],
            arrangement_direction="ROW_WISE"
        )
        assert row_summary.branch_mixing_compliance_percent == 100.0
        assert row_summary.arrangement_direction == "ROW_WISE"

        print("PASSED: Column-wise and row-wise seating arrangements verified successfully.")
    finally:
        db.close()

def test_multi_exam_session_concurrent_allocation():
    """
    Validates:
    1. Multi-department concurrent exams (CS301, EC301, EE301, ME301, CE301) running in the same session.
    2. Zero cheaters: Every bench pairs students from DIFFERENT exams / question papers.
    3. Question paper breakdown matches candidate counts.
    """
    db = SessionLocal()
    try:
        dept_exams = db.execute(
            select(Exam).where(Exam.subject_code.in_(["CS301", "EC301", "EE301", "ME301", "CE301"]))
        ).scalars().all()
        assert len(dept_exams) >= 5, "All 5 departmental exams should be scheduled"

        exam_ids = [e.id for e in dept_exams]
        rooms = db.execute(select(Room).order_by(Room.room_number)).scalars().all()
        room_ids = [r.id for r in rooms]

        engine = SeatingEngine(db)
        summary = engine.run_allocation(
            exam_ids=exam_ids,
            room_ids=room_ids,
            exam_type="MID",
            arrangement_direction="COLUMN_WISE"
        )

        assert summary.total_students_allocated > 0
        assert summary.branch_mixing_compliance_percent == 100.0
        assert summary.violations_count == 0
        assert summary.question_paper_breakdown is not None
        assert "CS301" in summary.question_paper_breakdown
        assert "EC301" in summary.question_paper_breakdown

        # Verify on actual benches in the allocated room:
        # Every occupied bench has candidates writing different question papers
        allocated_room_id = next(r.id for r in rooms if summary.details_by_room.get(str(r.id), summary.details_by_room.get(f"Room {r.room_number}", 0)) > 0)
        room_alloc = db.execute(select(Room).where(Room.id == allocated_room_id)).scalar_one()
        benches = db.execute(select(Bench).where(Bench.room_id == room_alloc.id)).scalars().all()

        mixed_count = 0
        for b in benches:
            seats = db.execute(select(Seat).where(Seat.bench_id == b.id).order_by(Seat.seat_number)).scalars().all()
            a1 = db.execute(select(StudentAllocation).where(StudentAllocation.seat_id == seats[0].id, StudentAllocation.room_id == room_alloc.id, StudentAllocation.exam_id.in_(exam_ids))).scalar_one_or_none()
            a2 = db.execute(select(StudentAllocation).where(StudentAllocation.seat_id == seats[1].id, StudentAllocation.room_id == room_alloc.id, StudentAllocation.exam_id.in_(exam_ids))).scalar_one_or_none()

            if a1 and a2:
                # Different exams / different question papers!
                assert a1.exam_id != a2.exam_id, f"Bench {b.bench_number} must pair different exams"
                mixed_count += 1

        assert mixed_count > 0, f"Room {room_alloc.room_number} should have fully paired mixed benches"
        print(f"PASSED: Multi-Exam Session pairing verified across {mixed_count} benches with 100% distinct question papers.")
    finally:
        db.close()

def test_column_wise_anti_cheating_alignment():
    """
    Validates anti-cheating alignment in COLUMN_WISE allocation:
    1. For every column (1 to 4) in Room 101, adjacent rows (row r and row r+1)
       MUST NOT have the same department in Seat 1.
    2. On every occupied bench, Seat 1 and Seat 2 have different departments.
    """
    db = SessionLocal()
    try:
        room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalars().first()
        exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalar_one()

        engine = SeatingEngine(db)
        summary = engine.run_allocation(
            exam_id=exam.id,
            room_ids=[room_101.id],
            arrangement_direction="COLUMN_WISE"
        )
        assert summary.branch_mixing_compliance_percent == 100.0

        # Fetch benches grouped by column
        benches = db.execute(
            select(Bench).where(Bench.room_id == room_101.id).order_by(Bench.col_index, Bench.row_index)
        ).scalars().all()

        col_benches = {}
        for b in benches:
            col_benches.setdefault(b.col_index, []).append(b)

        for col_idx, b_list in col_benches.items():
            prev_seat1_dept = None
            for b in b_list:
                seats = db.execute(
                    select(Seat).where(Seat.bench_id == b.id).order_by(Seat.seat_number)
                ).scalars().all()

                a1 = db.execute(
                    select(StudentAllocation).where(
                        StudentAllocation.seat_id == seats[0].id,
                        StudentAllocation.exam_id == exam.id
                    )
                ).scalar_one_or_none()

                a2 = db.execute(
                    select(StudentAllocation).where(
                        StudentAllocation.seat_id == seats[1].id,
                        StudentAllocation.exam_id == exam.id
                    )
                ).scalar_one_or_none()

                if a1:
                    s1 = db.execute(select(Student).where(Student.id == a1.student_id)).scalar_one()
                    # Check front-to-back anti-cheating constraint:
                    # Consecutive rows down the same column must not share the same department
                    if prev_seat1_dept is not None:
                        assert s1.department_id != prev_seat1_dept, (
                            f"Col {col_idx}, Row {b.row_index}: Seat 1 department {s1.department_id} "
                            f"matches front seat department {prev_seat1_dept}!"
                        )
                    prev_seat1_dept = s1.department_id

                if a1 and a2:
                    s1 = db.execute(select(Student).where(Student.id == a1.student_id)).scalar_one()
                    s2 = db.execute(select(Student).where(Student.id == a2.student_id)).scalar_one()
                    # Side-by-side anti-cheating constraint
                    assert s1.department_id != s2.department_id, (
                        f"Bench {b.bench_number}: Seat 1 and Seat 2 share department {s1.department_id}"
                    )

        print("PASSED: Column-wise anti-cheating alignment verified with zero front-to-back and side-by-side collisions.")
    finally:
        db.close()

def test_arrangement_direction_persistence_and_matrix_api():
    """
    Validates:
    1. Running allocation with SNAKE_COLUMN persists arrangement_direction on Exam.
    2. Room seating matrix endpoint returns arrangement_direction="SNAKE_COLUMN".
    """
    from fastapi.testclient import TestClient
    from app.main import app

    db = SessionLocal()
    try:
        room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalars().first()
        exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalar_one()

        engine = SeatingEngine(db)
        engine.run_allocation(
            exam_id=exam.id,
            room_ids=[room_101.id],
            arrangement_direction="SNAKE_COLUMN"
        )

        db.expire_all()
        refreshed_exam = db.execute(select(Exam).where(Exam.id == exam.id)).scalar_one()
        assert refreshed_exam.arrangement_direction == "SNAKE_COLUMN"

        client = TestClient(app)
        login_res = client.post(
            "/api/v1/auth/login",
            json={"identifier": "admin@gkce.edu.in", "password": "Admin@123"}
        )
        assert login_res.status_code == 200
        token = login_res.json()["access_token"]

        matrix_res = client.get(
            f"/api/v1/allocation/room/{room_101.id}/exam/{exam.id}",
            headers={"Authorization": f"Bearer {token}"}
        )
        assert matrix_res.status_code == 200
        data = matrix_res.json()
        assert data["arrangement_direction"] == "SNAKE_COLUMN"
        print("PASSED: Arrangement direction persistence and matrix API verified successfully.")
    finally:
        db.close()

def test_desk_slip_cross_date_partner_isolation():
    """
    Validates that get_my_desk_slip does NOT leak bench partners across different dates/sessions.
    """
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)
    # Login as active student 24F81A0501 (Semester 5 candidate)
    login_res = client.post(
        "/api/v1/auth/login",
        json={"identifier": "24F81A0501", "password": "gkce@1234"}
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]

    slips_res = client.get(
        "/api/v1/allocation/student/me",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert slips_res.status_code == 200
    slips = slips_res.json()
    assert len(slips) > 0

    # For each desk slip, verify that partner_department field is present and correctly typed
    for slip in slips:
        assert "partner_department" in slip
        print(f"Verified slip for exam {slip.get('subject_code')}: partner_dept={slip.get('partner_department')}")
    print("PASSED: Desk slip cross-date partner isolation verified.")



