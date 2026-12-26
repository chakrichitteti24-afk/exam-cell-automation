import pytest
import sys
import os

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from sqlalchemy import select
from app.db.session import SessionLocal
from app.models.exam import Exam
from app.models.infrastructure import Room, Bench, Seat
from app.models.academic import Student, Department
from app.models.seating import StudentAllocation
from app.algorithms.seating_engine import SeatingEngine

def test_mid_examination_two_students_per_bench():
    db = SessionLocal()
    try:
        room_101 = db.execute(select(Room).where(Room.room_number == '101')).scalars().first()
        room_102 = db.execute(select(Room).where(Room.room_number == '102')).scalars().first()
        exam_mid = db.execute(select(Exam).where(Exam.subject_code == 'MAT301')).scalar_one()
        assert exam_mid.exam_type == 'MID'

        engine = SeatingEngine(db)
        summary = engine.run_allocation(
            exam_id=exam_mid.id,
            room_ids=[room_101.id, room_102.id],
            exam_type='MID'
        )

        assert summary.exam_type == 'MID'
        assert summary.seats_per_bench == 2
        assert summary.details_by_room.get(str(room_101.id), summary.details_by_room.get('Room 101')) == 64

        benches = db.execute(
            select(Bench).where(Bench.room_id == room_101.id).order_by(Bench.bench_number)
        ).scalars().all()
        assert len(benches) == 32

        for b in benches:
            seats = db.execute(
                select(Seat).where(Seat.bench_id == b.id).order_by(Seat.seat_number)
            ).scalars().all()
            assert len(seats) == 2

            alloc1 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam_mid.id,
                    StudentAllocation.seat_id == seats[0].id
                )
            ).scalar_one_or_none()
            alloc2 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam_mid.id,
                    StudentAllocation.seat_id == seats[1].id
                )
            ).scalar_one_or_none()

            assert alloc1 is not None, f'MID Exam: Seat 1 on Bench {b.bench_number} must be allocated'
            assert alloc2 is not None, f'MID Exam: Seat 2 on Bench {b.bench_number} must be allocated'

            st1 = db.execute(select(Student).where(Student.id == alloc1.student_id)).scalar_one()
            st2 = db.execute(select(Student).where(Student.id == alloc2.student_id)).scalar_one()
            assert st1.department_id != st2.department_id, f'MID Exam: Bench {b.bench_number} must have students from distinct branches'

    finally:
        db.close()


def test_sem_examination_one_student_per_bench():
    db = SessionLocal()
    try:
        rooms = db.execute(select(Room).order_by(Room.id)).scalars().all()[:4]
        room_ids = [r.id for r in rooms]
        assert len(room_ids) == 4

        exam_sem = db.execute(select(Exam).where(Exam.subject_code == 'MAT302')).scalar_one()
        assert exam_sem.exam_type == 'SEM'

        engine = SeatingEngine(db)
        summary = engine.run_allocation(
            exam_id=exam_sem.id,
            room_ids=room_ids,
            exam_type='SEM'
        )

        assert summary.exam_type == 'SEM'
        assert summary.seats_per_bench == 1
        assert summary.total_students_allocated == 128
        assert summary.rooms_utilized == 4

        for r in rooms:
            count = summary.details_by_room.get(str(r.id), summary.details_by_room.get(f'Room {r.room_number}', 0))
            assert count == 32, f'SEM Exam: Room {r.room_number} must have exactly 32 candidates (1 per bench)'

        room_first = rooms[0]
        benches = db.execute(
            select(Bench).where(Bench.room_id == room_first.id).order_by(Bench.col_index, Bench.row_index)
        ).scalars().all()
        assert len(benches) == 32

        dept_grid = {}
        room_depts = set()
        for b in benches:
            seats = db.execute(
                select(Seat).where(Seat.bench_id == b.id).order_by(Seat.seat_number)
            ).scalars().all()
            assert len(seats) == 2

            alloc1 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam_sem.id,
                    StudentAllocation.seat_id == seats[0].id
                )
            ).scalar_one_or_none()
            assert alloc1 is not None, f'SEM Exam: Bench {b.bench_number} Seat 1 must be allocated'

            alloc2 = db.execute(
                select(StudentAllocation).where(
                    StudentAllocation.exam_id == exam_sem.id,
                    StudentAllocation.seat_id == seats[1].id
                )
            ).scalar_one_or_none()
            assert alloc2 is None, f'SEM Exam: Bench {b.bench_number} Seat 2 must remain EMPTY (1 student per bench policy)'

            st1 = db.execute(select(Student).where(Student.id == alloc1.student_id)).scalar_one()
            dept_grid[(b.row_index, b.col_index)] = st1.department_id
            room_depts.add(st1.department_id)

        assert summary.arrangement_direction == 'SNAKE_COLUMN'
        assert len(room_depts) <= 2, f'SEM Exam: Expected at most 2 branches per room, got {room_depts}'
        for (r_idx, c_idx), dept_id in dept_grid.items():
            for nr, nc in ((r_idx - 1, c_idx), (r_idx + 1, c_idx), (r_idx, c_idx - 1), (r_idx, c_idx + 1)):
                if (nr, nc) in dept_grid:
                    assert dept_grid[(nr, nc)] != dept_id, (
                        f'SEM Exam: Anti-cheating violation at ({r_idx},{c_idx}) and ({nr},{nc}) sharing dept {dept_id}'
                    )

    finally:
        db.close()


def test_exam_subdivisions_mid_and_sem():
    db = SessionLocal()
    try:
        room_101 = db.execute(select(Room).where(Room.room_number == '101')).scalars().first()
        room_102 = db.execute(select(Room).where(Room.room_number == '102')).scalars().first()
        exam_mid = db.execute(select(Exam).where(Exam.subject_code == 'MAT301')).scalar_one()
        exam_sem = db.execute(select(Exam).where(Exam.subject_code == 'MAT302')).scalar_one()

        engine = SeatingEngine(db)

        # 1. Test Mid-1 subdivision (MID_1)
        summary_mid1 = engine.run_allocation(
            exam_id=exam_mid.id,
            room_ids=[room_101.id, room_102.id],
            exam_type='MID',
            exam_subdivision='MID_1'
        )
        assert summary_mid1.exam_type == 'MID'
        assert summary_mid1.exam_subdivision == 'MID_1'
        assert summary_mid1.seats_per_bench == 2

        # 2. Test Mid-2 subdivision (MID_2)
        summary_mid2 = engine.run_allocation(
            exam_id=exam_mid.id,
            room_ids=[room_101.id, room_102.id],
            exam_type='MID',
            exam_subdivision='MID_2'
        )
        assert summary_mid2.exam_type == 'MID'
        assert summary_mid2.exam_subdivision == 'MID_2'
        assert summary_mid2.seats_per_bench == 2

        # 3. Test Semester Regular subdivision (REGULAR)
        rooms = db.execute(select(Room).order_by(Room.id)).scalars().all()[:4]
        summary_sem_reg = engine.run_allocation(
            exam_id=exam_sem.id,
            room_ids=[r.id for r in rooms],
            exam_type='SEM',
            exam_subdivision='REGULAR'
        )
        assert summary_sem_reg.exam_type == 'SEM'
        assert summary_sem_reg.exam_subdivision == 'REGULAR'
        assert summary_sem_reg.seats_per_bench == 1

        # 4. Test Semester Supplementary subdivision (SUPPLEMENTARY)
        summary_sem_sup = engine.run_allocation(
            exam_id=exam_sem.id,
            room_ids=[r.id for r in rooms],
            exam_type='SEM',
            exam_subdivision='SUPPLEMENTARY'
        )
        assert summary_sem_sup.exam_type == 'SEM'
        assert summary_sem_sup.exam_subdivision == 'SUPPLEMENTARY'
        assert summary_sem_sup.seats_per_bench == 1

    finally:
        db.close()


def test_mid_combined_cse_years_and_sections_separate_from_ece():
    """
    E2E MID exam test:
    - CSE has sections A & B across years 1..4; ECE has section A across years 1..4.
    - Admin filters students branch-wise & section-wise via GET /api/v1/students/.
    - Admin schedules & allocates CSE 2nd, 3rd, and 4th year combined in CSE's own rooms
      (separate from ECE), 2 students per bench:
        * Pairs different years/exams first (e.g. CSE Y2 + CSE Y3/Y4)
        * Falls back to cross-section pairing (CSE-A + CSE-B) if only one year remains
        * Never mixes ECE into CSE's rooms.
    """
    from fastapi.testclient import TestClient
    from sqlalchemy import delete
    from app.main import app
    from app.models.exam import ExamStudent
    from app.models.seating import InvigilatorAllocation, AttendanceRecord

    client = TestClient(app)
    login_res = client.post("/api/v1/auth/login", json={"identifier": "root@gkce.edu.in", "password": "gkce@1234"})
    assert login_res.status_code == 200, login_res.text
    headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    db = SessionLocal()
    created_student_ids = []
    created_exam_ids = []
    try:
        cse_dept = db.execute(select(Department).where(Department.code == "CSE")).scalar_one()
        ece_dept = db.execute(select(Department).where(Department.code == "ECE")).scalar_one()
        room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalars().first()
        assert room_101 is not None

        # Seed isolated test students: CSE (years 1..4, sections A & B) + ECE (years 1..4, section A)
        students_to_create = []
        for yr, sem in [(1, 2), (2, 4), (3, 6), (4, 8)]:
            for sec in ["A", "B"]:
                for idx in range(1, 5):  # 4 students per section per year
                    roll = f"T26CSE{yr}{sec}{idx:02d}"
                    students_to_create.append(
                        Student(
                            roll_number=roll,
                            name=f"CSE Y{yr} {sec} {idx}",
                            department_id=cse_dept.id,
                            semester=sem,
                            section=sec,
                            academic_year="2026-2027",
                            email=f"{roll.lower()}@gkce.edu.in",
                            phone="",
                        )
                    )
            for idx in range(1, 5):  # 4 ECE Sec A students per year
                roll = f"T26ECE{yr}A{idx:02d}"
                students_to_create.append(
                    Student(
                        roll_number=roll,
                        name=f"ECE Y{yr} A {idx}",
                        department_id=ece_dept.id,
                        semester=sem,
                        section="A",
                        academic_year="2026-2027",
                        email=f"{roll.lower()}@gkce.edu.in",
                        phone="",
                    )
                )

        db.add_all(students_to_create)
        db.flush()
        created_student_ids = [s.id for s in students_to_create]

        # Create 3 MID exams for CSE 2nd, 3rd, 4th year on the same date & session
        cse_exams = []
        for yr, sem, code, name in [
            (2, 4, "TEST-CSE-Y2-MID1", "CSE 2nd Year MID-1"),
            (3, 6, "TEST-CSE-Y3-MID1", "CSE 3rd Year MID-1"),
            (4, 8, "TEST-CSE-Y4-MID1", "CSE 4th Year MID-1"),
        ]:
            ex = Exam(
                subject_code=code,
                subject_name=name,
                exam_type="MID",
                exam_subdivision="MID_1",
                exam_date="2026-12-20",
                start_time="10:00 AM",
                end_time="12:00 PM",
                session="Morning (FN)",
                academic_year="2026-2027",
                semester=sem,
                status="SCHEDULED",
            )
            db.add(ex)
            cse_exams.append((yr, sem, ex))

        db.flush()
        created_exam_ids = [ex.id for _, _, ex in cse_exams]

        # Enroll ONLY our test CSE Y2, Y3, Y4 students (both Sec A and Sec B)
        enrollments = []
        for yr, sem, ex in cse_exams:
            for s in students_to_create:
                if s.department_id == cse_dept.id and s.semester == sem:
                    enrollments.append(ExamStudent(exam_id=ex.id, student_id=s.id))
        db.add_all(enrollments)
        db.commit()

        # 1. Verify branch-wise + section-wise filtering via API
        sec_a_res = client.get(
            f"/api/v1/students/?department_id={cse_dept.id}&semester=4&section=A&search=T26CSE2",
            headers=headers,
        )
        assert sec_a_res.status_code == 200, sec_a_res.text
        sec_a_rolls = {r["roll_number"] for r in sec_a_res.json()}
        assert sec_a_rolls == {"T26CSE2A01", "T26CSE2A02", "T26CSE2A03", "T26CSE2A04"}, sec_a_rolls

        sec_b_res = client.get(
            f"/api/v1/students/?department_id={cse_dept.id}&semester=4&section=B&search=T26CSE2",
            headers=headers,
        )
        assert sec_b_res.status_code == 200, sec_b_res.text
        sec_b_rolls = {r["roll_number"] for r in sec_b_res.json()}
        assert sec_b_rolls == {"T26CSE2B01", "T26CSE2B02", "T26CSE2B03", "T26CSE2B04"}, sec_b_rolls

        # 2. Run MID allocation combining CSE 2nd, 3rd, 4th year in Room 101 (24 students -> 12 benches)
        alloc_res = client.post(
            "/api/v1/allocation/generate",
            headers=headers,
            json={
                "exam_ids": created_exam_ids,
                "room_ids": [room_101.id],
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "strategy": "MULTI_BRANCH_MIXING",
                "arrangement_direction": "COLUMN_WISE",
                "auto_assign_invigilators": True,
            },
        )
        assert alloc_res.status_code == 200, alloc_res.text
        alloc_data = alloc_res.json()
        assert alloc_data["total_students_allocated"] == 24, alloc_data
        assert alloc_data["seats_per_bench"] == 2, alloc_data

        # 3. Inspect seating matrix: 12 benches with 2 students each, 0 ECE students, 100% cross-year/section
        grid_res = client.get(f"/api/v1/allocation/room/{room_101.id}/exam/{created_exam_ids[0]}", headers=headers)
        assert grid_res.status_code == 200, grid_res.text
        grid = grid_res.json()
        assert grid["seats_per_bench"] == 2
        assert grid["allocated_count"] == 24
        assert "ECE" not in grid["department_breakdown"]

        paired_benches = [b for b in grid["benches"] if b["seat1"] and b["seat2"]]
        assert len(paired_benches) == 12, f"Expected 12 full 2-student benches, got {len(paired_benches)}"
        for b in paired_benches:
            assert b["seat1"]["department_code"] == "CSE"
            assert b["seat2"]["department_code"] == "CSE"
            assert b["seat1"]["exam_id"] != b["seat2"]["exam_id"], (
                f"Expected different year/exam on bench {b['bench_number']}, got {b}"
            )
            assert b["is_mixed_branch"] is True

        # 4. Verify Global Summary reports 100% compliance for this combined CSE MID session
        sum_res = client.get(f"/api/v1/allocation/summary?exam_id={created_exam_ids[0]}", headers=headers)
        assert sum_res.status_code == 200, sum_res.text
        sum_data = sum_res.json()
        assert sum_data["total_students_allocated"] == 24
        assert sum_data["branch_mixing_compliance_percent"] == 100.0

        # 5. Verify room_assignments (branch, year, section, roll_from..roll_to per room)
        room_102 = db.execute(select(Room).where(Room.room_number == "102")).scalars().first()
        assert room_102 is not None
        ra_res = client.post(
            "/api/v1/allocation/generate",
            headers=headers,
            json={
                "exam_ids": created_exam_ids,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "strategy": "MULTI_BRANCH_MIXING",
                "room_assignments": [
                    {
                        "room_id": room_101.id,
                        "groups": [
                            {"branch": "CSE", "year": 2, "section": "A", "roll_from": "T26CSE2A01", "roll_to": "T26CSE2A04"},
                            {"branch": "CSE", "year": 3, "section": "B", "roll_from": "T26CSE3B01", "roll_to": "T26CSE3B04"},
                        ],
                    },
                    {
                        "room_id": room_102.id,
                        "groups": [
                            {"branch": "CSE", "year": 4, "section": "A", "roll_from": "T26CSE4A01", "roll_to": "T26CSE4A04"},
                        ],
                    },
                ],
            },
        )
        assert ra_res.status_code == 200, ra_res.text
        ra_data = ra_res.json()
        assert ra_data["total_students_allocated"] == 12, ra_data
        assert ra_data["details_by_room"].get(str(room_101.id)) == 8, ra_data
        assert ra_data["details_by_room"].get(str(room_102.id)) == 4, ra_data
    finally:
        if created_exam_ids:
            db.execute(delete(AttendanceRecord).where(AttendanceRecord.exam_id.in_(created_exam_ids)))
            db.execute(delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(StudentAllocation).where(StudentAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(ExamStudent).where(ExamStudent.exam_id.in_(created_exam_ids)))
            db.execute(delete(Exam).where(Exam.id.in_(created_exam_ids)))
        if created_student_ids:
            db.execute(delete(Student).where(Student.id.in_(created_student_ids)))
        db.commit()
        db.close()


def test_mid_copy_seating_from_previous_exam():
    """
    Verify that launching a subsequent MID exam with copy_seating_from_exam_ids
    places every student into the exact same (room_id, bench_id, seat_id) as Day 1.
    """
    from fastapi.testclient import TestClient
    from sqlalchemy import delete
    from app.main import app
    from app.models.exam import ExamStudent
    from app.models.seating import InvigilatorAllocation, AttendanceRecord

    client = TestClient(app)
    login_res = client.post("/api/v1/auth/login", json={"identifier": "root@gkce.edu.in", "password": "gkce@1234"})
    assert login_res.status_code == 200, login_res.text
    headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    db = SessionLocal()
    created_exam_ids = []
    try:
        room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalars().first()
        room_102 = db.execute(select(Room).where(Room.room_number == "102")).scalars().first()
        assert room_101 is not None and room_102 is not None

        ex1_res = client.post(
            "/api/v1/exams/",
            headers=headers,
            json={
                "subject_code": "TEST-COPY-MID1-D1",
                "subject_name": "Mid Day 1",
                "exam_date": "2026-12-21",
                "start_time": "09:30 AM",
                "end_time": "11:00 AM",
                "session": "Morning (FN)",
                "semester": 5,
                "academic_year": "2026-2027",
                "status": "SCHEDULED",
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "department_codes": ["CSE", "ECE"],
            },
        )
        assert ex1_res.status_code == 201, ex1_res.text
        ex1_id = ex1_res.json()["id"]
        created_exam_ids.append(ex1_id)

        ex2_res = client.post(
            "/api/v1/exams/",
            headers=headers,
            json={
                "subject_code": "TEST-COPY-MID1-D2",
                "subject_name": "Mid Day 2",
                "exam_date": "2026-12-22",
                "start_time": "09:30 AM",
                "end_time": "11:00 AM",
                "session": "Morning (FN)",
                "semester": 5,
                "academic_year": "2026-2027",
                "status": "SCHEDULED",
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "department_codes": ["CSE", "ECE"],
            },
        )
        assert ex2_res.status_code == 201, ex2_res.text
        ex2_id = ex2_res.json()["id"]
        created_exam_ids.append(ex2_id)

        launch1 = client.post(
            "/api/v1/exams/launch",
            headers=headers,
            json={
                "exam_id": ex1_id,
                "room_ids": [room_101.id, room_102.id],
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "auto_assign_invigilators": True,
            },
        )
        assert launch1.status_code == 200, launch1.text

        launch2 = client.post(
            "/api/v1/exams/launch",
            headers=headers,
            json={
                "exam_id": ex2_id,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "auto_assign_invigilators": True,
                "copy_seating_from_exam_ids": [ex1_id],
            },
        )
        assert launch2.status_code == 200, launch2.text
        assert launch2.json()["total_students_allocated"] == launch1.json()["total_students_allocated"]

        alloc1 = {
            a.student_id: (a.room_id, a.bench_id, a.seat_id)
            for a in db.execute(select(StudentAllocation).where(StudentAllocation.exam_id == ex1_id)).scalars().all()
        }
        alloc2 = {
            a.student_id: (a.room_id, a.bench_id, a.seat_id)
            for a in db.execute(select(StudentAllocation).where(StudentAllocation.exam_id == ex2_id)).scalars().all()
        }
        assert len(alloc1) > 0
        assert alloc1 == alloc2
    finally:
        if created_exam_ids:
            db.execute(delete(AttendanceRecord).where(AttendanceRecord.exam_id.in_(created_exam_ids)))
            db.execute(delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(StudentAllocation).where(StudentAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(ExamStudent).where(ExamStudent.exam_id.in_(created_exam_ids)))
            db.execute(delete(Exam).where(Exam.id.in_(created_exam_ids)))
        db.commit()
        db.close()


def test_mid_and_sem_strict_roll_number_order_across_sections():
    """
    Both MID and SEM (when shuffle_students=False) must allocate students
    in strict ascending roll-number order within each branch across sections (Sec A -> Sec B).
    """
    from sqlalchemy import delete
    from app.models.exam import ExamStudent
    from app.models.seating import InvigilatorAllocation, AttendanceRecord

    db = SessionLocal()
    created_student_ids = []
    created_exam_ids = []
    try:
        cse_dept = db.execute(select(Department).where(Department.code == "CSE")).scalar_one()
        ece_dept = db.execute(select(Department).where(Department.code == "ECE")).scalar_one()
        rooms = db.execute(select(Room).order_by(Room.block, Room.room_number)).scalars().all()[:2]
        assert len(rooms) == 2

        students_to_create = []
        for idx in range(1, 17):
            sec = "A" if idx <= 8 else "B"
            roll_cse = f"R26CS{idx:03d}"
            students_to_create.append(
                Student(
                    roll_number=roll_cse,
                    name=f"CSE {idx}",
                    department_id=cse_dept.id,
                    semester=1,
                    section=sec,
                    academic_year="2026-2027",
                    email=f"{roll_cse.lower()}@gkce.edu.in",
                    phone="",
                )
            )
            roll_ece = f"R26EC{idx:03d}"
            students_to_create.append(
                Student(
                    roll_number=roll_ece,
                    name=f"ECE {idx}",
                    department_id=ece_dept.id,
                    semester=1,
                    section=sec,
                    academic_year="2026-2027",
                    email=f"{roll_ece.lower()}@gkce.edu.in",
                    phone="",
                )
            )
        db.add_all(students_to_create)
        db.flush()
        created_student_ids = [s.id for s in students_to_create]

        ex_mid = Exam(
            subject_code="R26-MID",
            subject_name="Roll Order MID",
            exam_type="MID",
            exam_subdivision="MID_1",
            exam_date="2026-12-22",
            start_time="10:00 AM",
            end_time="12:00 PM",
            session="Morning (FN)",
            academic_year="2026-2027",
            semester=1,
            status="SCHEDULED",
        )
        ex_sem = Exam(
            subject_code="R26-SEM",
            subject_name="Roll Order SEM",
            exam_type="SEM",
            exam_subdivision="REGULAR",
            exam_date="2026-12-23",
            start_time="10:00 AM",
            end_time="01:00 PM",
            session="Morning (FN)",
            academic_year="2026-2027",
            semester=1,
            status="SCHEDULED",
        )
        db.add_all([ex_mid, ex_sem])
        db.flush()
        created_exam_ids = [ex_mid.id, ex_sem.id]

        db.add_all([ExamStudent(exam_id=ex_mid.id, student_id=s.id) for s in students_to_create])
        db.add_all([ExamStudent(exam_id=ex_sem.id, student_id=s.id) for s in students_to_create])
        db.commit()

        engine = SeatingEngine(db)

        for ex_obj, ex_type in [(ex_mid, "MID"), (ex_sem, "SEM")]:
            engine.run_allocation(
                exam_id=ex_obj.id,
                room_ids=[r.id for r in rooms],
                exam_type=ex_type,
                arrangement_direction="COLUMN_WISE",
                shuffle_students=False,
                auto_assign_invigilators=False,
            )

            rows = db.execute(
                select(Student.roll_number, Student.department_id, Room.block, Room.room_number, Bench.col_index, Bench.row_index, Seat.seat_number)
                .join(StudentAllocation, StudentAllocation.student_id == Student.id)
                .join(Bench, Bench.id == StudentAllocation.bench_id)
                .join(Room, Room.id == StudentAllocation.room_id)
                .join(Seat, Seat.id == StudentAllocation.seat_id)
                .where(StudentAllocation.exam_id == ex_obj.id)
            ).all()

            if ex_type == "SEM":
                rows.sort(key=lambda t: (t[2], t[3], t[4], -t[5] if t[4] % 2 == 0 else t[5], t[6]))
            else:
                rows.sort(key=lambda t: (t[2], t[3], t[4], t[5], t[6]))

            cse_rolls = [r for r, d, *_ in rows if d == cse_dept.id]
            ece_rolls = [r for r, d, *_ in rows if d == ece_dept.id]
            assert len(cse_rolls) == 16
            assert len(ece_rolls) == 16
            assert cse_rolls == sorted(cse_rolls), f"{ex_type} CSE not roll-number-wise: {cse_rolls}"
            assert ece_rolls == sorted(ece_rolls), f"{ex_type} ECE not roll-number-wise: {ece_rolls}"
    finally:
        if created_exam_ids:
            db.execute(delete(AttendanceRecord).where(AttendanceRecord.exam_id.in_(created_exam_ids)))
            db.execute(delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(StudentAllocation).where(StudentAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(ExamStudent).where(ExamStudent.exam_id.in_(created_exam_ids)))
            db.execute(delete(Exam).where(Exam.id.in_(created_exam_ids)))
        if created_student_ids:
            db.execute(delete(Student).where(Student.id.in_(created_student_ids)))
        db.commit()
        db.close()


def test_sem_small_branch_interleaving_zero_conflicts():
    """
    When 3 branches have imbalanced counts (e.g. CSE=20, ECE=20, M.TECH=2),
    SEM mode must promote the small branch early so its students are separated
    by other branches with zero front/back/left/right adjacent same-branch conflicts.
    """
    from sqlalchemy import delete
    from app.models.exam import ExamStudent
    from app.models.seating import InvigilatorAllocation, AttendanceRecord

    db = SessionLocal()
    created_student_ids = []
    created_exam_ids = []
    created_dept_id = None
    try:
        cse_dept = db.execute(select(Department).where(Department.code == "CSE")).scalar_one()
        ece_dept = db.execute(select(Department).where(Department.code == "ECE")).scalar_one()
        mtech_dept = db.execute(select(Department).where(Department.code == "MTECH")).scalar_one_or_none()
        if not mtech_dept:
            mtech_dept = Department(code="MTECH", name="M.Tech Test")
            db.add(mtech_dept)
            db.flush()
            created_dept_id = mtech_dept.id

        rooms = db.execute(select(Room).order_by(Room.block, Room.room_number)).scalars().all()[:2]
        assert len(rooms) == 2

        students = []
        for i in range(1, 21):
            students.append(
                Student(
                    roll_number=f"T3CS{i:02d}",
                    name=f"CSE {i}",
                    department_id=cse_dept.id,
                    semester=5,
                    section="A",
                    academic_year="2026-2027",
                    email=f"t3cs{i:02d}@gkce.edu.in",
                )
            )
            students.append(
                Student(
                    roll_number=f"T3EC{i:02d}",
                    name=f"ECE {i}",
                    department_id=ece_dept.id,
                    semester=5,
                    section="A",
                    academic_year="2026-2027",
                    email=f"t3ec{i:02d}@gkce.edu.in",
                )
            )
        for i in range(1, 3):
            students.append(
                Student(
                    roll_number=f"T3MT{i:02d}",
                    name=f"MTech {i}",
                    department_id=mtech_dept.id,
                    semester=5,
                    section="A",
                    academic_year="2026-2027",
                    email=f"t3mt{i:02d}@gkce.edu.in",
                )
            )
        db.add_all(students)
        db.flush()
        created_student_ids = [s.id for s in students]

        ex_sem = Exam(
            subject_code="T3-SEM",
            subject_name="Three Branch SEM Test",
            exam_type="SEM",
            exam_subdivision="REGULAR",
            exam_date="2026-12-29",
            start_time="10:00 AM",
            end_time="01:00 PM",
            session="Morning (FN)",
            academic_year="2026-2027",
            semester=5,
            status="SCHEDULED",
        )
        db.add(ex_sem)
        db.flush()
        created_exam_ids = [ex_sem.id]

        db.add_all([ExamStudent(exam_id=ex_sem.id, student_id=s.id) for s in students])
        db.commit()

        engine = SeatingEngine(db)
        summary = engine.run_allocation(
            exam_id=ex_sem.id,
            room_ids=[r.id for r in rooms],
            exam_type="SEM",
            arrangement_direction="SNAKE_COLUMN",
            auto_assign_invigilators=False,
        )
        assert summary.total_students_allocated == 42
        assert summary.rooms_utilized == 2
        assert summary.warnings == []

        for room in rooms:
            rows = db.execute(
                select(Bench.row_index, Bench.col_index, Student.department_id)
                .join(StudentAllocation, StudentAllocation.bench_id == Bench.id)
                .join(Student, Student.id == StudentAllocation.student_id)
                .where(StudentAllocation.exam_id == ex_sem.id, StudentAllocation.room_id == room.id)
            ).all()
            grid = {(r, c): d for r, c, d in rows}
            for (r, c), dept_id in grid.items():
                for dr, dc in [(1, 0), (-1, 0), (0, 1), (0, -1)]:
                    nb_dept = grid.get((r + dr, c + dc))
                    assert nb_dept != dept_id, f"Adjacent conflict in Room {room.room_number} at ({r},{c})"
    finally:
        if created_exam_ids:
            db.execute(delete(AttendanceRecord).where(AttendanceRecord.exam_id.in_(created_exam_ids)))
            db.execute(delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(StudentAllocation).where(StudentAllocation.exam_id.in_(created_exam_ids)))
            db.execute(delete(ExamStudent).where(ExamStudent.exam_id.in_(created_exam_ids)))
            db.execute(delete(Exam).where(Exam.id.in_(created_exam_ids)))
        if created_student_ids:
            db.execute(delete(Student).where(Student.id.in_(created_student_ids)))
        if created_dept_id is not None:
            db.execute(delete(Department).where(Department.id == created_dept_id))
        db.commit()
        db.close()
