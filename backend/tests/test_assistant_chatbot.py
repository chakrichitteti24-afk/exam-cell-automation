import os
import sys
from datetime import date
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.db.base import Base
from app.db.session import get_db
from app.core.security import get_password_hash
from app.models.user import User
from app.models.academic import Department, Student, Invigilator
from app.models.infrastructure import Room, Bench, Seat
from app.models.exam import Exam, ExamStudent
from app.models.seating import StudentAllocation, InvigilatorAllocation
from app.models.assistant import AuditLog


@pytest.fixture()
def isolated_client(tmp_path):
    """Create a completely isolated SQLite database for chatbot & RBAC tests."""
    db_file = tmp_path / "test_assistant.db"
    test_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db

    # Seed isolated institutional dataset
    db = TestingSessionLocal()
    try:
        cse = Department(code="CSE", name="Computer Science & Engineering")
        ece = Department(code="ECE", name="Electronics & Communication Engineering")
        eee = Department(code="EEE", name="Electrical & Electronics Engineering")
        db.add_all([cse, ece, eee])
        db.flush()

        root_user = User(
            email="root@gkce.edu.in",
            username="root",
            hashed_password=get_password_hash("gkce@1234"),
            role="ROOT",
            full_name="Root Administrator",
            is_active=True,
        )
        inv1_user = User(
            email="sharma@gkce.edu.in",
            username="FAC001",
            hashed_password=get_password_hash("Faculty@123"),
            role="INVIGILATOR",
            full_name="Dr. A. Sharma",
            is_active=True,
        )
        inv2_user = User(
            email="verma@gkce.edu.in",
            username="FAC002",
            hashed_password=get_password_hash("Faculty@123"),
            role="INVIGILATOR",
            full_name="Prof. R. Verma",
            is_active=True,
        )
        stu_user = User(
            email="24cs01@gkce.edu.in",
            username="24CS001",
            hashed_password=get_password_hash("Student@123"),
            role="STUDENT",
            full_name="Student One",
            is_active=True,
        )
        db.add_all([root_user, inv1_user, inv2_user, stu_user])
        db.flush()

        inv1 = Invigilator(
            user_id=inv1_user.id,
            faculty_id="FAC001",
            name="Dr. A. Sharma",
            department_id=eee.id,
            designation="Professor",
            email="sharma@gkce.edu.in",
            subjects_handled="EE301",
        )
        inv2 = Invigilator(
            user_id=inv2_user.id,
            faculty_id="FAC002",
            name="Prof. R. Verma",
            department_id=ece.id,
            designation="Assistant Professor",
            email="verma@gkce.edu.in",
            subjects_handled="EC301",
        )
        db.add_all([inv1, inv2])

        # Create 2 rooms: Room 101 (4 benches = 8 MID seats / 4 SEM seats) and Room 102 (4 benches = 8 MID seats)
        created_rooms = []
        for r_num in ("101", "102"):
            rm = Room(
                room_number=r_num,
                block="Block A",
                floor="1st Floor",
                total_benches=4,
                seats_per_bench=2,
                capacity=8,
                status="AVAILABLE",
            )
            db.add(rm)
            db.flush()
            for b_num in range(1, 5):
                bench = Bench(
                    room_id=rm.id,
                    bench_number=b_num,
                    row_index=((b_num - 1) // 2) + 1,
                    col_index=((b_num - 1) % 2) + 1,
                )
                db.add(bench)
                db.flush()
                db.add(Seat(bench_id=bench.id, seat_number=1, seat_label="Seat 01"))
                db.add(Seat(bench_id=bench.id, seat_number=2, seat_label="Seat 02"))
            created_rooms.append(rm)

        # Create 10 students (5 CSE, 5 ECE)
        students = []
        for idx in range(1, 6):
            s_cse = Student(
                user_id=stu_user.id if idx == 1 else None,
                roll_number=f"24CS00{idx}",
                name=f"CSE Student {idx}",
                department_id=cse.id,
                semester=5,
                email=f"24cs00{idx}@gkce.edu.in",
            )
            s_ece = Student(
                roll_number=f"24EC00{idx}",
                name=f"ECE Student {idx}",
                department_id=ece.id,
                semester=5,
                email=f"24ec00{idx}@gkce.edu.in",
            )
            students.extend([s_cse, s_ece])
        db.add_all(students)
        db.flush()

        today_str = date.today().isoformat()
        exam_today = Exam(
            subject_code="CS301",
            subject_name="Compiler Design",
            exam_type="MID",
            exam_subdivision="MID_1",
            exam_date=today_str,
            start_time="10:00 AM",
            end_time="12:00 PM",
            session="Morning (FN)",
            semester=5,
            status="SCHEDULED",
        )
        exam_sem = Exam(
            subject_code="EC301",
            subject_name="Digital Signal Processing",
            exam_type="SEM",
            exam_subdivision="REGULAR",
            exam_date="2026-12-20",
            start_time="02:00 PM",
            end_time="05:00 PM",
            session="Afternoon (AN)",
            semester=5,
            status="SCHEDULED",
        )
        db.add_all([exam_today, exam_sem])
        db.flush()

        for st in students:
            db.add(ExamStudent(exam_id=exam_today.id, student_id=st.id))
            db.add(ExamStudent(exam_id=exam_sem.id, student_id=st.id))

        db.commit()
    finally:
        db.close()

    client = TestClient(app)
    yield client, TestingSessionLocal
    app.dependency_overrides.clear()
    test_engine.dispose()


def _login(client: TestClient, identifier: str, password: str) -> dict:
    resp = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def test_assistant_rbac_restrictions(isolated_client):
    client, _ = isolated_client
    stu_headers = _login(client, "24CS001", "Student@123")
    inv_headers = _login(client, "sharma@gkce.edu.in", "Faculty@123")
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")

    # Unauthenticated blocked
    assert client.get("/api/v1/assistant/health").status_code == 401
    assert client.post("/api/v1/assistant/chat", json={"message": "What is today's examination?"}).status_code == 401

    # Student & Invigilator strictly blocked
    for hdrs in (stu_headers, inv_headers):
        assert client.get("/api/v1/assistant/health", headers=hdrs).status_code == 403
        assert client.post("/api/v1/assistant/chat", json={"message": "What is today's examination?"}, headers=hdrs).status_code == 403
        assert client.post("/api/v1/assistant/confirm", json={"proposal_id": "x", "confirm": True}, headers=hdrs).status_code == 403
        assert client.get("/api/v1/assistant/audit-logs", headers=hdrs).status_code == 403

    # ROOT allowed
    health = client.get("/api/v1/assistant/health", headers=root_headers)
    assert health.status_code == 200
    assert health.json()["available"] is True


def test_todays_exam_and_never_fabricates_empty_dates(isolated_client):
    client, _ = isolated_client
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")

    # Today's exam exists (CS301)
    res_today = client.post(
        "/api/v1/assistant/chat",
        json={"message": "What is today's examination?"},
        headers=root_headers,
    )
    assert res_today.status_code == 200
    data_today = res_today.json()
    assert data_today["intent"] == "TODAYS_EXAMS"
    assert "CS301" in str(data_today["sections"])
    assert "10" in str(data_today["sections"])  # 10 registered students

    # Date with zero exams must not fabricate
    res_empty = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Show exams scheduled on 2099-01-01"},
        headers=root_headers,
    )
    assert res_empty.status_code == 200
    assert "No examinations found for 2099-01-01" in res_empty.json()["reply"]


def test_auto_allocation_preview_confirmation_and_capacity_safety(isolated_client):
    client, SessionMaker = isolated_client
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")

    # 1. Request auto allocation -> must return preview and NOT save yet
    preview_res = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Allocate all students to available rooms automatically."},
        headers=root_headers,
    )
    assert preview_res.status_code == 200
    pdata = preview_res.json()
    assert pdata["intent"] == "AUTO_ALLOCATE"
    assert pdata["pending_action"] is not None
    proposal_id = pdata["pending_action"]["proposal_id"]
    details = pdata["pending_action"]["details"]
    assert details["total_students_allocated"] == 10
    assert details["duplicate_prevention_verified"] is True
    assert details["capacity_bounds_verified"] is True

    # Confirm DB still has 0 allocations prior to confirmation
    db = SessionMaker()
    assert db.query(StudentAllocation).count() == 0
    db.close()

    # 2. Cancel first -> DB still 0
    cancel_res = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": proposal_id, "confirm": False},
        headers=root_headers,
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["action_executed"] is False
    db = SessionMaker()
    assert db.query(StudentAllocation).count() == 0
    db.close()

    # 3. Preview again and confirm via natural language ("confirm")
    preview_res2 = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Allocate all students to available rooms automatically."},
        headers=root_headers,
    )
    proposal_id2 = preview_res2.json()["pending_action"]["proposal_id"]

    confirm_res = client.post(
        "/api/v1/assistant/chat",
        json={"message": "confirm", "pending_action_id": proposal_id2},
        headers=root_headers,
    )
    assert confirm_res.status_code == 200
    cdata = confirm_res.json()
    assert cdata["action_executed"] is True

    db = SessionMaker()
    allocs = db.execute(select(StudentAllocation)).scalars().all()
    assert len(allocs) == 10
    # Verify no duplicate student allocations and room capacities not exceeded
    assert len({a.student_id for a in allocs}) == 10
    audit_actions = [a.action for a in db.execute(select(AuditLog)).scalars().all()]
    assert "AUTO_ALLOCATION_CONFIRMED" in audit_actions
    db.close()

    # 4. Test SEM capacity overflow (10 students vs 8 SEM seats across 2 rooms * 4 benches)
    sem_preview = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Allocate students for EC301"},
        headers=root_headers,
    )
    assert sem_preview.status_code == 200
    sem_details = sem_preview.json()["pending_action"]["details"]
    assert sem_details["total_students_allocated"] == 8
    assert sem_details["unallocated_count"] == 2
    assert sem_details["capacity_bounds_verified"] is True


def test_invigilator_management_conflicts_and_room_details(isolated_client):
    client, SessionMaker = isolated_client
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")

    # First allocate CS301 so rooms are occupied
    p = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Allocate students for CS301"},
        headers=root_headers,
    ).json()
    client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": p["pending_action"]["proposal_id"], "confirm": True},
        headers=root_headers,
    )

    # 1. Add invigilator missing details -> prompts cleanly
    incomplete = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Add invigilator"},
        headers=root_headers,
    )
    assert incomplete.status_code == 200
    assert incomplete.json()["pending_action"] is None

    # 2. Add invigilator complete -> preview & confirm
    add_prev = client.post(
        "/api/v1/assistant/chat",
        json={
            "message": "Add invigilator Dr. Kiran Rao, faculty ID FAC099, department CSE, email kiran@gkce.edu.in"
        },
        headers=root_headers,
    )
    assert add_prev.status_code == 200
    add_prop = add_prev.json()["pending_action"]
    assert add_prop is not None
    assert add_prop["can_confirm"] is True

    add_conf = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": add_prop["proposal_id"], "confirm": True},
        headers=root_headers,
    )
    assert add_conf.status_code == 200
    assert add_conf.json()["action_executed"] is True

    # 3. Assign invigilator with SEM subject conflict (FAC002 teaches EC301) -> blocked
    conflict_assign = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Assign FAC002 to Room 101 for EC301"},
        headers=root_headers,
    )
    assert conflict_assign.status_code == 200
    c_prop = conflict_assign.json()["pending_action"]
    assert c_prop["can_confirm"] is False
    assert len(c_prop["conflicts"]) > 0

    # 4. Batch assign invigilators to all rooms -> confirm
    batch_prev = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Assign invigilators to all examination rooms."},
        headers=root_headers,
    )
    assert batch_prev.status_code == 200
    b_prop = batch_prev.json()["pending_action"]
    assert b_prop["can_confirm"] is True
    batch_conf = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": b_prop["proposal_id"], "confirm": True},
        headers=root_headers,
    )
    assert batch_conf.json()["action_executed"] is True

    # 5. Reassign FAC001 to Room 102 -> confirm
    move_prev = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Change Dr. Sharma's room to 102 for CS301"},
        headers=root_headers,
    )
    assert move_prev.status_code == 200
    assert move_prev.json()["pending_action"]["can_confirm"] is True
    move_conf = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": move_prev.json()["pending_action"]["proposal_id"], "confirm": True},
        headers=root_headers,
    )
    assert move_conf.json()["action_executed"] is True

    # 6. Room 101 details & Allocation Report & Conflict Check
    rm101 = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Show me Room 101 details."},
        headers=root_headers,
    )
    assert rm101.status_code == 200
    assert rm101.json()["intent"] == "ROOM_DETAILS"
    assert "Room 101" in rm101.json()["reply"]

    report = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Show allocation report and unallocated students."},
        headers=root_headers,
    )
    assert report.status_code == 200
    assert report.json()["intent"] == "ALLOCATION_REPORT"

    conflicts = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Check invigilator duty conflicts."},
        headers=root_headers,
    )
    assert conflicts.status_code == 200
    assert conflicts.json()["intent"] == "CHECK_CONFLICTS"


def test_system_independence_and_llm_fallback(isolated_client, monkeypatch):
    client, _ = isolated_client
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")

    # Simulate unavailable external AI service -> chatbot falls back cleanly and dashboard APIs work
    monkeypatch.setenv("OPENAI_API_KEY", "sk-invalid-test")
    monkeypatch.setenv("OPENAI_BASE_URL", "http://127.0.0.1:9/v1")

    chat_res = client.post(
        "/api/v1/assistant/chat",
        json={"message": "What is today's examination?"},
        headers=root_headers,
    )
    assert chat_res.status_code == 200
    assert chat_res.json()["intent"] == "TODAYS_EXAMS"

    # Existing regular Exam Cell endpoints operate completely independently
    exams = client.get("/api/v1/exams/", headers=root_headers)
    assert exams.status_code == 200
    exam_id = exams.json()[0]["id"]

    manual_gen = client.post(
        "/api/v1/allocation/generate",
        json={"exam_id": exam_id, "strategy": "MULTI_BRANCH_MIXING"},
        headers=root_headers,
    )
    assert manual_gen.status_code == 200
    assert manual_gen.json()["total_students_allocated"] == 10


def test_no_n_plus_one_queries_on_allocation_and_reports(isolated_client):
    from sqlalchemy import event

    client, SessionMaker = isolated_client
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")
    bind_engine = SessionMaker.kw["bind"]

    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    event.listen(bind_engine, "before_cursor_execute", count_queries)
    try:
        # 1. Dry-run allocation preview across 2 rooms (8 benches): must be bounded O(1) queries
        query_count = 0
        res_alloc = client.post(
            "/api/v1/assistant/chat",
            json={"message": "Allocate all students to available rooms automatically."},
            headers=root_headers,
        )
        assert res_alloc.status_code == 200
        assert query_count <= 20, f"Expected <= 20 SQL queries for allocation preview, got {query_count}"

        proposal_id = res_alloc.json()["pending_action"]["proposal_id"]
        client.post(
            "/api/v1/assistant/confirm",
            json={"proposal_id": proposal_id, "confirm": True},
            headers=root_headers,
        )

        # 2. Batch invigilator preview across rooms: must be bounded O(1) queries
        query_count = 0
        res_batch = client.post(
            "/api/v1/assistant/chat",
            json={"message": "Assign invigilators to all examination rooms."},
            headers=root_headers,
        )
        assert res_batch.status_code == 200
        assert query_count <= 20, f"Expected <= 20 SQL queries for batch invigilator preview, got {query_count}"

        # 3. Allocation report: must use SQL aggregations in <= 15 queries
        query_count = 0
        res_rep = client.post(
            "/api/v1/assistant/chat",
            json={"message": "Show allocation report."},
            headers=root_headers,
        )
        assert res_rep.status_code == 200
        assert query_count <= 15, f"Expected <= 15 SQL queries for allocation report, got {query_count}"
    finally:
        event.remove(bind_engine, "before_cursor_execute", count_queries)


def test_schedule_exam_with_sections_rooms_and_mid_sem(isolated_client):
    client, SessionMaker = isolated_client
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")

    # 1. Schedule a MID-1 exam for CSE section A in Room 101 (preview first, no DB write yet)
    preview_res = client.post(
        "/api/v1/assistant/chat",
        json={
            "message": "Schedule MID-1 exam CS501 DBMS for CSE section A in Room 101 on 2026-12-20 morning"
        },
        headers=root_headers,
    )
    assert preview_res.status_code == 200
    pdata = preview_res.json()
    assert pdata["intent"] == "SCHEDULE_EXAM"
    prop = pdata["pending_action"]
    assert prop is not None
    assert prop["action_type"] == "SCHEDULE_EXAM"
    assert prop["can_confirm"] is True
    assert prop["details"]["Target Rooms"] == "101"
    assert "MID" in prop["details"]["Mode"]

    # Confirm & execute -> creates exam, enrolls CSE students, allocates Room 101, assigns invigilator
    confirm_res = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": prop["proposal_id"], "confirm": True},
        headers=root_headers,
    )
    assert confirm_res.status_code == 200
    cdata = confirm_res.json()
    assert cdata["action_executed"] is True
    assert cdata["intent"] == "SCHEDULE_EXAM_CONFIRMED"
    assert cdata["execution_result"]["subject_code"] == "CS501"
    assert cdata["execution_result"]["total_students_allocated"] == 4
    assert cdata["execution_result"]["rooms_utilized"] == 1

    # 2. Schedule a SEM exam across Room 101, 102 and confirm via natural-language 'proceed'
    sem_prev = client.post(
        "/api/v1/assistant/chat",
        json={
            "message": "Schedule sem regular exam EC502 Digital Signal Processing for ECE section A in rooms 101, 102 on 2026-12-22 afternoon"
        },
        headers=root_headers,
    )
    assert sem_prev.status_code == 200
    assert sem_prev.json()["intent"] == "SCHEDULE_EXAM"
    sem_prop = sem_prev.json()["pending_action"]
    assert sem_prop is not None
    assert "SEM" in sem_prop["details"]["Mode"]
    assert "101, 102" == sem_prop["details"]["Target Rooms"]

    proceed_res = client.post(
        "/api/v1/assistant/chat",
        json={"message": "proceed"},
        headers=root_headers,
    )
    assert proceed_res.status_code == 200
    assert proceed_res.json()["action_executed"] is True
    assert proceed_res.json()["execution_result"]["subject_code"] == "EC502"
    assert proceed_res.json()["execution_result"]["total_students_allocated"] == 5


def test_assign_year_per_dept_sections_rooms_and_invigilators_with_typos(isolated_client):
    """Natural command with year, per-department sections, and typos auto-assigns rooms & invigilators."""
    client, SessionMaker = isolated_client
    root_headers = _login(client, "root@gkce.edu.in", "gkce@1234")

    with SessionMaker() as db:
        cse = db.query(Department).filter(Department.code == "CSE").first()
        ece = db.query(Department).filter(Department.code == "ECE").first()
        assert cse is not None and ece is not None

        # Add 3rd year (semester 5) CSE Sec B, ECE Sec B, and 2nd year (semester 3) CSE Sec A
        # (isolated_client already seeds 4 CSE-A sem-5 and 5 ECE-A sem-5 students)
        db.add_all([
            Student(roll_number="23CSE201", name="CSE B1", department_id=cse.id, semester=5, section="B", email="cseb1@gkce.edu.in"),
            Student(roll_number="23CSE202", name="CSE B2", department_id=cse.id, semester=5, section="B", email="cseb2@gkce.edu.in"),
            Student(roll_number="23ECE201", name="ECE B1", department_id=ece.id, semester=5, section="B", email="eceb1@gkce.edu.in"),
            Student(roll_number="24CSE101", name="2ndYr CSE A", department_id=cse.id, semester=3, section="A", email="2csea@gkce.edu.in"),
        ])
        db.commit()

        expected_count = (
            db.query(Student)
            .filter(Student.semester.in_([5, 6]))
            .filter(
                ((Student.department_id == cse.id) & (Student.section.in_(["A", "B"])))
                | ((Student.department_id == ece.id) & (Student.section == "A"))
            )
            .count()
        )

    res = client.post(
        "/api/v1/assistant/chat",
        json={
            "message": "assign 3rd year cse section a and b and ece a section ,rooms and invisialtors"
        },
        headers=root_headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["intent"] == "SCHEDULE_EXAM"
    prop = data["pending_action"]
    assert prop is not None
    assert prop["can_confirm"] is True
    assert prop["details"]["Students Matched"] == expected_count
    assert "CSE-A" in prop["details"]["Cohort Breakdown"]
    assert "CSE-B" in prop["details"]["Cohort Breakdown"]
    assert "ECE-A" in prop["details"]["Cohort Breakdown"]
    assert "ECE-B" not in prop["details"]["Cohort Breakdown"]
    assert prop["details"]["Target Rooms"]

    confirm_res = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": prop["proposal_id"], "confirm": True},
        headers=root_headers,
    )
    assert confirm_res.status_code == 200
    cdata = confirm_res.json()
    assert cdata["action_executed"] is True
    assert cdata["execution_result"]["total_students_allocated"] == expected_count
    assert cdata["execution_result"]["rooms_utilized"] >= 1
    assert cdata["execution_result"]["invigilators_assigned"] >= 1
