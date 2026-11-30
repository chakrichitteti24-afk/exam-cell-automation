import os
import sys
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, inspect, select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.db.base import Base
from app.db.init_db import init_db
from app.db.session import SessionLocal, engine
from app.models.exam import Exam
from app.models.infrastructure import Room

client = TestClient(app)


def _login(identifier: str, password: str) -> dict:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _count_queries(fn):
    count = 0

    def _listener(conn, cursor, statement, parameters, context, executemany):
        nonlocal count
        count += 1

    event.listen(engine, "before_cursor_execute", _listener)
    try:
        result = fn()
    finally:
        event.remove(engine, "before_cursor_execute", _listener)
    return result, count


def test_gzip_compression_for_large_json_responses():
    root_headers = _login("admin@gkce.edu.in", "Admin@123")
    res = client.get(
        "/api/v1/students/?limit=200",
        headers={**root_headers, "Accept-Encoding": "gzip"},
    )
    assert res.status_code == 200
    assert res.headers.get("content-encoding") == "gzip"
    data = res.json()
    assert len(data) >= 100

    # Small health endpoint stays uncompressed (< 1024 bytes)
    health = client.get("/health", headers={"Accept-Encoding": "gzip"})
    assert health.status_code == 200
    assert health.headers.get("content-encoding") is None


def test_bounded_sql_queries_across_hot_endpoints():
    root_headers = _login("admin@gkce.edu.in", "Admin@123")
    stu_headers = _login("24F81A0501", "gkce@1234")

    # Ensure active allocation exists for MAT301
    db = SessionLocal()
    try:
        mat_exam = db.execute(select(Exam).where(Exam.subject_code == "MAT301")).scalar_one()
        room_101 = db.execute(select(Room).where(Room.room_number == "101")).scalar_one()
        exam_id = mat_exam.id
        room_id = room_101.id
    finally:
        db.close()

    gen_res = client.post(
        "/api/v1/allocation/generate",
        json={"exam_id": exam_id, "strategy": "MULTI_BRANCH_MIXING"},
        headers=root_headers,
    )
    assert gen_res.status_code == 200

    _, me_q = _count_queries(lambda: client.get("/api/v1/auth/me", headers=root_headers))
    assert me_q <= 2, f"/auth/me used {me_q} queries (expected <= 2)"

    st_res, st_q = _count_queries(lambda: client.get("/api/v1/students/?limit=100", headers=root_headers))
    assert st_res.status_code == 200
    assert st_q <= 2, f"/students/ used {st_q} queries (expected <= 2)"

    rm_res, rm_q = _count_queries(lambda: client.get("/api/v1/rooms/", headers=root_headers))
    assert rm_res.status_code == 200
    assert rm_q <= 2, f"/rooms/ used {rm_q} queries (expected <= 2)"

    ex_res, ex_q = _count_queries(lambda: client.get("/api/v1/exams/", headers=root_headers))
    assert ex_res.status_code == 200
    assert ex_q <= 2, f"/exams/ used {ex_q} queries (expected <= 2)"

    inv_res, inv_q = _count_queries(lambda: client.get("/api/v1/invigilators/", headers=root_headers))
    assert inv_res.status_code == 200
    assert inv_q <= 3, f"/invigilators/ used {inv_q} queries (expected <= 3)"

    sum_res, sum_q = _count_queries(lambda: client.get("/api/v1/allocation/summary", headers=root_headers))
    assert sum_res.status_code == 200
    assert sum_q <= 4, f"/allocation/summary used {sum_q} queries (expected <= 4)"

    slip_res, slip_q = _count_queries(lambda: client.get("/api/v1/allocation/student/me", headers=stu_headers))
    assert slip_res.status_code == 200
    assert len(slip_res.json()) > 0
    assert slip_q <= 4, f"/allocation/student/me used {slip_q} queries (expected <= 4)"

    mat_res, mat_q = _count_queries(
        lambda: client.get(f"/api/v1/allocation/room/{room_id}/exam/{exam_id}", headers=root_headers)
    )
    assert mat_res.status_code == 200
    assert mat_q <= 6, f"/allocation/room/... used {mat_q} queries (expected <= 6)"

    att_res, att_q = _count_queries(
        lambda: client.get(f"/api/v1/attendance/exam/{exam_id}/room/{room_id}", headers=root_headers)
    )
    assert att_res.status_code == 200
    assert att_q <= 5, f"/attendance/exam/... used {att_q} queries (expected <= 5)"


def test_indexes_created_and_init_db_idempotent():
    inspector = inspect(engine)
    st_indexes = {idx["name"] for idx in inspector.get_indexes("students")}
    inv_alloc_indexes = {idx["name"] for idx in inspector.get_indexes("invigilator_allocations")}
    assert "ix_student_dept_sem" in st_indexes
    assert "ix_invig_alloc_room_exam" in inv_alloc_indexes
    assert "ix_invig_alloc_invig_exam" in inv_alloc_indexes

    # Running init_db twice on an isolated DB succeeds idempotently
    from sqlalchemy.orm import sessionmaker
    db_path = os.path.join(os.path.dirname(str(engine.url.database or "")), "idx_check.db") if engine.url.database else None
    if db_path:
        test_eng = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
        Base.metadata.create_all(bind=test_eng)
        Sess = sessionmaker(bind=test_eng)
        s = Sess()
        try:
            init_db(s)
            init_db(s)
        finally:
            s.close()
            test_eng.dispose()
