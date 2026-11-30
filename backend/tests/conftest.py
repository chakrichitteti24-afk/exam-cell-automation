import os
import sys
import tempfile

# Isolate the entire test suite onto a fresh temporary SQLite database BEFORE importing app modules
_TEST_DB_DIR = tempfile.mkdtemp(prefix="gkce_pytest_")
_TEST_DB_PATH = os.path.join(_TEST_DB_DIR, "pytest_suite.db").replace("\\", "/")
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH}"
os.environ["ENVIRONMENT"] = "test"
os.environ["LOGIN_RATE_LIMIT_PER_MINUTE"] = "50"

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import pytest
from sqlalchemy.orm import Session
from sqlalchemy import select, delete

from app.db.session import SessionLocal, engine
from app.db.base import Base
from app.core.security import get_password_hash
from app.models.user import User
from app.models.academic import Department, Student, Invigilator
from app.models.infrastructure import Room, Bench, Seat
from app.models.exam import Exam, ExamStudent
from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord
from app.models.push_subscription import PushSubscription
from app.algorithms.seating_engine import SeatingEngine


def _seed_isolated_test_db(db: Session) -> None:
    Base.metadata.create_all(bind=engine)

    # 1. Departments
    depts_data = [
        ("CSE", "Computer Science & Engineering"),
        ("ECE", "Electronics & Communication Engineering"),
        ("CIVIL", "Civil Engineering"),
        ("MECH", "Mechanical Engineering"),
        ("EEE", "Electrical & Electronics Engineering"),
        ("MBA", "Master of Business Administration"),
    ]
    dept_objs = {}
    for code, name in depts_data:
        d = Department(code=code, name=name)
        db.add(d)
        dept_objs[code] = d
    db.flush()

    # 2. Root & Admin accounts
    admin_user = User(
        email="admin@gkce.edu.in",
        username="admin",
        hashed_password=get_password_hash("Admin@123", rounds=10),
        role="ROOT",
        full_name="Controller of Examinations",
        is_active=True,
    )
    root_user = User(
        email="root@gkce.edu.in",
        username="root",
        hashed_password=get_password_hash("gkce@1234", rounds=10),
        role="ROOT",
        full_name="Root Administrator",
        is_active=True,
    )
    db.add_all([admin_user, root_user])
    db.flush()

    # 3. Examination Halls (32 benches x 2 seats = 64 capacity each)
    rooms_cfg = [
        ("101", "Block A", "1st Floor"),
        ("102", "Block A", "1st Floor"),
        ("201", "Block B", "2nd Floor"),
        ("202", "Block B", "2nd Floor"),
    ]
    rooms = []
    for r_num, block, floor in rooms_cfg:
        rm = Room(
            room_number=r_num,
            block=block,
            floor=floor,
            total_benches=32,
            seats_per_bench=2,
            capacity=64,
            status="AVAILABLE",
        )
        rooms.append(rm)
    db.add_all(rooms)
    db.flush()

    benches = []
    for rm in rooms:
        for b_num in range(1, 33):
            benches.append(
                Bench(
                    room_id=rm.id,
                    bench_number=b_num,
                    row_index=((b_num - 1) // 4) + 1,
                    col_index=((b_num - 1) % 4) + 1,
                )
            )
    db.add_all(benches)
    db.flush()

    seats = []
    for b in benches:
        seats.append(Seat(bench_id=b.id, seat_number=1, seat_label="Seat 01"))
        seats.append(Seat(bench_id=b.id, seat_number=2, seat_label="Seat 02"))
    db.add_all(seats)
    db.flush()

    # 4. Faculty Invigilators
    fac_pw = get_password_hash("Faculty@123", rounds=10)
    faculty_data = [
        ("prof.sharma@gkce.edu.in", "FAC-CSE-001", "Dr. Ramesh Sharma", "CSE", "Professor & Head"),
        ("prof.varma@gkce.edu.in", "FAC-ECE-002", "Prof. K. Varma", "ECE", "Associate Professor"),
        ("prof.rao@gkce.edu.in", "FAC-CE-003", "Dr. S. Rao", "CIVIL", "Assistant Professor"),
        ("prof.reddy@gkce.edu.in", "FAC-ME-004", "Prof. M. Reddy", "MECH", "Associate Professor"),
        ("prof.kumar@gkce.edu.in", "FAC-EE-005", "Dr. P. Kumar", "EEE", "Professor"),
        ("prof.shankar@gkce.edu.in", "FAC-HNS-006", "Dr. B. Shankar", "CSE", "Assistant Professor"),
    ]
    fac_users = [
        User(email=em, username=fid, hashed_password=fac_pw, role="INVIGILATOR", full_name=name, is_active=True)
        for em, fid, name, _, _ in faculty_data
    ]
    db.add_all(fac_users)
    db.flush()

    inv_objs = [
        Invigilator(
            user_id=u.id,
            faculty_id=fid,
            name=name,
            department_id=dept_objs[dept_code].id,
            designation=desig,
            email=em,
            phone="+91 98765 43210",
            subjects_handled="",
        )
        for u, (em, fid, name, dept_code, desig) in zip(fac_users, faculty_data)
    ]
    db.add_all(inv_objs)
    db.flush()

    # 5. Exams (MAT301, concurrent departmental MID-2 exams, and MAT302 SEM)
    exams_data = [
        ("MAT301", "Mathematics - III (Mid-1 Exam)", "2026-09-15", "10:00 AM", "01:00 PM", "Morning (FN)", 5, "SCHEDULED", "MID", "MID_1"),
        ("CS301", "Data Structures & Algorithms (Mid-2)", "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)", 5, "SCHEDULED", "MID", "MID_2"),
        ("EC301", "Digital Signal Processing (Mid-2)", "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)", 5, "SCHEDULED", "MID", "MID_2"),
        ("CE301", "Structural Analysis (Mid-2)", "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)", 5, "SCHEDULED", "MID", "MID_2"),
        ("ME301", "Heat Transfer & Thermodynamics (Mid-2)", "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)", 5, "SCHEDULED", "MID", "MID_2"),
        ("EE301", "Power Systems & Control (Mid-2)", "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)", 5, "SCHEDULED", "MID", "MID_2"),
        ("MAT302", "Mathematics - III (Semester Regular)", "2026-10-15", "10:00 AM", "01:00 PM", "Morning (FN)", 5, "SCHEDULED", "SEM", "REGULAR"),
    ]
    exam_objs = {}
    for code, name, dt, st_time, end_time, sess, sem, stat, ex_type, ex_subdiv in exams_data:
        ex = Exam(
            subject_code=code,
            subject_name=name,
            exam_type=ex_type,
            exam_subdivision=ex_subdiv,
            exam_date=dt,
            start_time=st_time,
            end_time=end_time,
            session=sess,
            academic_year="2026-2027",
            semester=sem,
            status=stat,
        )
        db.add(ex)
        exam_objs[code] = ex
    db.flush()

    # 6. Students: CSE (48), ECE (32), CIVIL (32), MECH (24), EEE (24) -> 160 total (CSE+ECE+CIVIL = 112)
    st_pw_hash = get_password_hash("gkce@1234", rounds=10)
    branch_specs = [
        ("CSE", "23CS", 48),
        ("ECE", "23EC", 32),
        ("CIVIL", "23CE", 32),
        ("MECH", "23ME", 24),
        ("EEE", "23EE", 24),
    ]
    st_users = []
    st_meta = []
    for dept_code, prefix, count in branch_specs:
        dept = dept_objs[dept_code]
        for num in range(1, count + 1):
            if dept_code == "CSE" and num == 1:
                roll = "24F81A0501"
                st_name = "Abhinash Tada"
            elif dept_code == "MECH" and num == 1:
                roll = "23F81A0301"
                st_name = "Mech Student One"
            else:
                roll = f"{prefix}{num:03d}"
                st_name = f"Student {roll}"
            email = f"{roll.lower()}@gkce.edu.in"
            st_users.append(
                User(email=email, username=roll, hashed_password=st_pw_hash, role="STUDENT", full_name=st_name, is_active=True)
            )
            st_meta.append((roll, st_name, dept.id, num, email, dept_code))

    db.add_all(st_users)
    db.flush()

    new_students = []
    for u, (roll, st_name, dept_id, num, email, dept_code) in zip(st_users, st_meta):
        st = Student(
            user_id=u.id,
            roll_number=roll,
            name=st_name,
            department_id=dept_id,
            semester=5,
            section="A" if num <= 24 else "B",
            academic_year="2026-2027",
            email=email,
            phone=f"+91 98765 {num:05d}",
        )
        new_students.append((st, dept_code))
    db.add_all([st for st, _ in new_students])
    db.flush()

    exam_regs = []
    dept_to_exam = {"CSE": "CS301", "ECE": "EC301", "CIVIL": "CE301", "MECH": "ME301", "EEE": "EE301"}
    for st, dept_code in new_students:
        exam_regs.append(ExamStudent(exam_id=exam_objs["MAT301"].id, student_id=st.id))
        exam_regs.append(ExamStudent(exam_id=exam_objs["MAT302"].id, student_id=st.id))
        exam_regs.append(ExamStudent(exam_id=exam_objs[dept_to_exam[dept_code]].id, student_id=st.id))
    db.add_all(exam_regs)
    db.commit()


@pytest.fixture(scope="session", autouse=True)
def isolated_test_suite_data():
    """
    Session-wide fixture that initializes an isolated temporary SQLite test database
    so tests never touch production Neon PostgreSQL or local gkce_exam_cell.db.
    """
    db: Session = SessionLocal()
    try:
        _seed_isolated_test_db(db)
    finally:
        db.close()

    yield

    cleanup_db: Session = SessionLocal()
    try:
        cleanup_db.execute(delete(PushSubscription))
        cleanup_db.execute(delete(StudentAllocation))
        cleanup_db.execute(delete(InvigilatorAllocation))
        cleanup_db.execute(delete(AttendanceRecord))
        cleanup_db.commit()
        first_exam = cleanup_db.execute(select(Exam).order_by(Exam.id)).scalars().first()
        if first_exam:
            SeatingEngine(cleanup_db).run_allocation(exam_id=first_exam.id)
    finally:
        cleanup_db.close()
        engine.dispose()
