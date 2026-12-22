import io
import json
import os
import sys
import zipfile
from unittest.mock import MagicMock, patch

from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.gemini_import import (
    _extract_docx_text,
    _extract_output_text,
    _extract_upload_text,
    _verify_rolls_against_source,
)
from app.db.session import SessionLocal
from app.main import app
from app.models.academic import Department, Student
from app.models.exam import Exam, ExamStudent
from app.models.infrastructure import Bench, Room, Seat
from app.models.seating import StudentAllocation

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def test_docx_extracts_header_and_footer_text():
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    header_xml = f'<?xml version="1.0" encoding="UTF-8"?><w:hdr {ns}><w:p><w:r><w:t>B.Tech III Year II Sem 2026</w:t></w:r></w:p></w:hdr>'
    doc_xml = f'<?xml version="1.0" encoding="UTF-8"?><w:document {ns}><w:body><w:p><w:r><w:t>CSE Operating Systems</w:t></w:r></w:p></w:body></w:document>'
    footer_xml = f'<?xml version="1.0" encoding="UTF-8"?><w:ftr {ns}><w:p><w:r><w:t>Exam Controller Footer</w:t></w:r></w:p></w:ftr>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/header1.xml", header_xml.encode("utf-8"))
        zf.writestr("word/document.xml", doc_xml.encode("utf-8"))
        zf.writestr("word/footer1.xml", footer_xml.encode("utf-8"))
    txt = _extract_docx_text(buf.getvalue())
    assert "B.Tech III Year II Sem 2026" in txt
    assert "CSE Operating Systems" in txt
    assert "Exam Controller Footer" in txt


def test_verify_rolls_accepts_expanded_source_ranges():
    warns, ok = _verify_rolls_against_source(
        [{"roll_numbers": "23F81A0501,23F81A0502,23F81A0503,23F81A0504"}],
        "Roll numbers: 23F81A0501 TO 23F81A0504",
    )
    assert ok is True, warns
    assert warns == []


def test_extract_output_text_supports_classic_candidates_shape():
    payload = {
        "candidates": [
            {
                "content": {
                    "parts": [{"text": '{"exams": []}'}]
                }
            }
        ]
    }
    assert _extract_output_text(payload) == '{"exams": []}'


def test_binary_xls_without_xlrd_raises_clean_400():
    ole2_header = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64
    up = UploadFile(filename="legacy.xls", file=io.BytesIO(ole2_header))
    with patch.dict("sys.modules", {"xlrd": None}):
        try:
            _extract_upload_text(up)
            assert False, "Expected HTTPException for binary .xls without xlrd"
        except HTTPException as exc:
            assert exc.status_code == 400
            assert "xlrd" in str(exc.detail) or ".xlsx" in str(exc.detail)


def test_validate_exam_import_returns_enrolled_student_counts():
    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}

    payload = {
        "exams": [
            {
                "subject_code": "PREV-CNT-01",
                "subject_name": "Preview Count Test",
                "exam_date": "2026-12-29",
                "session": "Morning (FN)",
                "exam_type": "SEM",
                "exam_subdivision": "REGULAR",
                "semester": 6,
                "department": "AITESTPREV",
                "roll_numbers": "98PV0001-98PV0004",
                "rooms": "AUTO",
            }
        ]
    }
    raw_bytes = json.dumps(payload).encode("utf-8")
    res = client.post(
        "/api/v1/exams/import/validate?ai_parsed=true",
        headers=headers,
        files={"file": ("preview_test.json", raw_bytes, "application/json")},
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["valid"] is True, data
    assert data["total_students_enrolled"] == 4
    assert len(data["exam_previews"]) == 1
    assert data["exam_previews"][0]["enrolled_students_count"] == 4
    assert data["exam_previews"][0]["subject_code"] == "PREV-CNT-01"
    rs = data.get("room_suggestion")
    assert rs is not None, data
    assert rs["required_seats"] == 4
    assert rs["is_sufficient"] is True
    assert rs["rooms_needed_count"] >= 1
    assert rs["suggested_room_numbers"]


def test_reset_room_and_reset_exam_are_strictly_isolated():
    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}

    db = SessionLocal()
    created_exam_ids = []
    try:
        rooms = db.execute(select(Room).order_by(Room.id).limit(2)).scalars().all()
        assert len(rooms) >= 2, "Need at least 2 rooms for isolation test"
        r1, r2 = rooms[0], rooms[1]
        b1 = db.execute(select(Bench).where(Bench.room_id == r1.id).limit(1)).scalar_one()
        s1 = db.execute(select(Seat).where(Seat.bench_id == b1.id).limit(1)).scalar_one()
        b2 = db.execute(select(Bench).where(Bench.room_id == r2.id).limit(1)).scalar_one()
        s2 = db.execute(select(Seat).where(Seat.bench_id == b2.id).limit(1)).scalar_one()

        st = db.execute(select(Student).limit(1)).scalar_one()

        ex1 = Exam(
            subject_code="ISO-EX-1",
            subject_name="Isolation Exam 1",
            exam_type="SEM",
            exam_subdivision="REGULAR",
            exam_date="2027-01-15",
            start_time="10:00 AM",
            end_time="01:00 PM",
            session="Morning (FN)",
            academic_year="2026-2027",
            semester=6,
            status="ACTIVE",
        )
        ex2 = Exam(
            subject_code="ISO-EX-2",
            subject_name="Isolation Exam 2",
            exam_type="SEM",
            exam_subdivision="REGULAR",
            exam_date="2027-01-16",
            start_time="10:00 AM",
            end_time="01:00 PM",
            session="Afternoon (AN)",
            academic_year="2026-2027",
            semester=6,
            status="ACTIVE",
        )
        db.add_all([ex1, ex2])
        db.flush()
        created_exam_ids = [ex1.id, ex2.id]

        db.add_all([
            ExamStudent(exam_id=ex1.id, student_id=st.id),
            ExamStudent(exam_id=ex2.id, student_id=st.id),
            StudentAllocation(exam_id=ex1.id, student_id=st.id, room_id=r1.id, bench_id=b1.id, seat_id=s1.id),
            StudentAllocation(exam_id=ex2.id, student_id=st.id, room_id=r2.id, bench_id=b2.id, seat_id=s2.id),
        ])
        db.commit()

        # 1. Resetting a room for a non-existent session MUST NOT delete any allocation
        res_empty = client.delete(
            f"/api/v1/allocation/reset/room/{r1.id}?exam_date=2099-12-31&session=Morning%20(FN)",
            headers=headers,
        )
        assert res_empty.status_code == 200, res_empty.text
        db.expire_all()
        assert db.execute(select(StudentAllocation).where(StudentAllocation.exam_id == ex1.id)).scalar_one_or_none() is not None
        assert db.execute(select(StudentAllocation).where(StudentAllocation.exam_id == ex2.id)).scalar_one_or_none() is not None

        # 2. Resetting ONLY Room 1 for ex1's date/session clears ex1 ONLY and reverts ex1 to SCHEDULED
        res_r1 = client.delete(
            f"/api/v1/allocation/reset/room/{r1.id}?exam_date=2027-01-15&session=Morning%20(FN)",
            headers=headers,
        )
        assert res_r1.status_code == 200, res_r1.text
        db.expire_all()
        assert db.execute(select(StudentAllocation).where(StudentAllocation.exam_id == ex1.id)).scalar_one_or_none() is None
        assert db.execute(select(Exam).where(Exam.id == ex1.id)).scalar_one().status == "SCHEDULED"
        # ex2 in Room 2 MUST remain completely intact and ACTIVE
        assert db.execute(select(StudentAllocation).where(StudentAllocation.exam_id == ex2.id)).scalar_one_or_none() is not None
        assert db.execute(select(Exam).where(Exam.id == ex2.id)).scalar_one().status == "ACTIVE"

        # 3. Deleting ex1 leaves ex2 intact
        del_res = client.delete(f"/api/v1/exams/{ex1.id}", headers=headers)
        assert del_res.status_code == 200, del_res.text
        created_exam_ids.remove(ex1.id)
        db.expire_all()
        assert db.execute(select(Exam).where(Exam.id == ex2.id)).scalar_one_or_none() is not None
        assert db.execute(select(StudentAllocation).where(StudentAllocation.exam_id == ex2.id)).scalar_one_or_none() is not None
    finally:
        for eid in created_exam_ids:
            client.delete(f"/api/v1/exams/{eid}", headers=headers)
        db.close()
