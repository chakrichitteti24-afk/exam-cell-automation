import io
import json
import os
import sys

import openpyxl
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.api.v1.endpoints.exams import _expand_roll_number_tokens
from app.db.session import SessionLocal
from app.main import app
from app.models.exam import Exam
from app.models.infrastructure import Room
from app.models.seating import StudentAllocation

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, f"Login failed for {identifier}: {res.text}"
    return res.json()["access_token"]


def _build_xlsx(headers: list[str], rows: list[list]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(headers)
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


def _cleanup_exams(subject_codes: list[str], root_headers: dict) -> None:
    db = SessionLocal()
    try:
        ids = [
            e.id
            for e in db.execute(select(Exam).where(Exam.subject_code.in_(subject_codes))).scalars().all()
        ]
    finally:
        db.close()
    for eid in ids:
        client.delete(f"/api/v1/exams/{eid}", headers=root_headers)


def test_preflight_sample_rows_across_all_entities():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}

    # 1. Students preflight: 12 rows -> sample_rows capped at 10, canonical keys, stringified values
    stu_rows = [
        [f"UXSTU{i:03d}", f"UX Student {i}", "CSE", 5 if i % 2 else None]
        for i in range(1, 13)
    ]
    stu_xlsx = _build_xlsx(["Roll No", "Student Name", "Branch", "Sem"], stu_rows)
    stu_res = client.post(
        "/api/v1/students/import/validate",
        files={
            "file": (
                "stu_preview.xlsx",
                io.BytesIO(stu_xlsx),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers=root_headers,
    )
    assert stu_res.status_code == 200, stu_res.text
    stu_data = stu_res.json()
    assert stu_data["total_records"] == 12
    assert len(stu_data["sample_rows"]) == 10
    assert stu_data["sample_rows"][0] == {
        "roll_number": "UXSTU001",
        "name": "UX Student 1",
        "department": "CSE",
        "semester": "5",
    }
    assert stu_data["sample_rows"][1]["semester"] == ""
    assert stu_data["sample_rows"][9]["roll_number"] == "UXSTU010"

    # 2. Invigilators preflight: aliases normalized in sample_rows
    inv_csv = (
        "Employee ID,Faculty Name,Branch,Subject Handling Name\n"
        "UXFAC01,Dr. Preview,CSE,\"CS501, CS502\"\n"
    ).encode("utf-8")
    inv_res = client.post(
        "/api/v1/invigilators/import/validate",
        files={"file": ("inv_preview.csv", io.BytesIO(inv_csv), "text/csv")},
        headers=root_headers,
    )
    assert inv_res.status_code == 200, inv_res.text
    inv_data = inv_res.json()
    assert inv_data["valid"] is True
    assert len(inv_data["sample_rows"]) == 1
    assert inv_data["sample_rows"][0] == {
        "faculty_id": "UXFAC01",
        "name": "Dr. Preview",
        "department": "CSE",
        "subjects_handled": "CS501, CS502",
    }

    # 3. Exams preflight: sample_rows populated AND rooms="AUTO" accepted without room errors
    ex_csv = (
        "exam_number,subject_name,exam_date,slot,exam_type,sem,department,rooms\n"
        "UXEX01,Preview Exam,2026-12-27,FN,MID,5,CSE,auto\n"
    ).encode("utf-8")
    ex_res = client.post(
        "/api/v1/exams/import/validate",
        files={"file": ("ex_preview.csv", io.BytesIO(ex_csv), "text/csv")},
        headers=root_headers,
    )
    assert ex_res.status_code == 200, ex_res.text
    ex_data = ex_res.json()
    assert ex_data["valid"] is True
    assert ex_data["row_errors"] == []
    assert len(ex_data["sample_rows"]) == 1
    assert ex_data["sample_rows"][0]["subject_code"] == "UXEX01"
    assert ex_data["sample_rows"][0]["rooms"] == "auto"

    # 4. Empty JSON returns empty sample_rows
    empty_res = client.post(
        "/api/v1/exams/import/validate",
        files={"file": ("empty.json", io.BytesIO(b"[]"), "application/json")},
        headers=root_headers,
    )
    assert empty_res.status_code == 200
    assert empty_res.json()["sample_rows"] == []


def test_exam_import_auto_room_selection_mid_sem_and_exclusion():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    codes = [
        "UXPLAIN1",
        "UXMID1",
        "UXSEM1",
        "UXAUTO_EX1",
        "UXBATCH_EXP",
        "UXBATCH_AUTO",
        "UXAN_FREE",
        "UXEMPTY_AUTO",
        "UXCAP_WARN",
    ]
    _cleanup_exams(codes, root_headers)

    db = SessionLocal()
    try:
        rooms = {
            r.room_number: r
            for r in db.execute(select(Room).order_by(Room.room_number)).scalars().all()
        }
        assert {"101", "102", "201", "202"}.issubset(rooms.keys())
    finally:
        db.close()

    try:
        # 1. Legacy plain schedule-only upload (blank rooms & omitted auto_allocate) does NOT allocate
        plain_csv = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department\n"
            "UXPLAIN1,Plain Schedule,2026-12-27,FN,MID,5,CSE\n"
        ).encode("utf-8")
        plain_res = client.post(
            "/api/v1/exams/import",
            files={"file": ("plain.csv", io.BytesIO(plain_csv), "text/csv")},
            headers=root_headers,
        )
        assert plain_res.status_code == 200, plain_res.text
        plain_data = plain_res.json()
        assert plain_data["imported_count"] == 1
        assert plain_data["auto_allocated_exams_count"] == 0
        assert plain_data["total_students_allocated"] == 0
        assert plain_data["exams"][0]["allocated_students_count"] == 0

        # 2. MID exam with rooms="auto" (24 MECH + 24 EEE = 48 students -> Room 101 has 32*2=64 seats -> 1 room)
        mid_csv = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department,rooms\n"
            "UXMID1,Auto MID,2026-12-28,FN,MID,5,\"MECH,EEE\",auto\n"
        ).encode("utf-8")
        mid_res = client.post(
            "/api/v1/exams/import",
            files={"file": ("mid_auto.csv", io.BytesIO(mid_csv), "text/csv")},
            headers=root_headers,
        )
        assert mid_res.status_code == 200, mid_res.text
        mid_data = mid_res.json()
        assert mid_data["auto_allocated_exams_count"] == 1
        assert mid_data["total_students_allocated"] == 48
        assert mid_data["rooms_utilized"] == 1

        db = SessionLocal()
        try:
            mid_ex_id = mid_data["exams"][0]["id"]
            mid_room_ids = set(
                db.execute(
                    select(StudentAllocation.room_id)
                    .where(StudentAllocation.exam_id == mid_ex_id)
                    .distinct()
                ).scalars().all()
            )
            assert mid_room_ids == {rooms["101"].id}
        finally:
            db.close()

        # 3. Another exam on the SAME (2026-12-28, FN) slot with rooms="AUTO" must exclude occupied Room 101
        #    Here it is SEM with 48 CSE students -> each room holds 32*1=32 -> needs 2 free rooms (102 & 201)
        sem_csv = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department,rooms\n"
            "UXSEM1,Auto SEM,2026-12-28,FN,SEM,5,CSE,AUTO\n"
        ).encode("utf-8")
        sem_res = client.post(
            "/api/v1/exams/import",
            files={"file": ("sem_auto.csv", io.BytesIO(sem_csv), "text/csv")},
            headers=root_headers,
        )
        assert sem_res.status_code == 200, sem_res.text
        sem_data = sem_res.json()
        assert sem_data["auto_allocated_exams_count"] == 1
        assert sem_data["total_students_allocated"] == 48
        assert sem_data["rooms_utilized"] == 2

        db = SessionLocal()
        try:
            sem_ex_id = sem_data["exams"][0]["id"]
            sem_room_ids = set(
                db.execute(
                    select(StudentAllocation.room_id)
                    .where(StudentAllocation.exam_id == sem_ex_id)
                    .distinct()
                ).scalars().all()
            )
            assert sem_room_ids == {rooms["102"].id, rooms["201"].id}
        finally:
            db.close()

        # 4. Blank rooms with query param auto_allocate=true on Afternoon (AN) of 2026-12-28
        #    Room 101 is occupied in FN, but FREE in AN! So it should pick 101.
        an_csv = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department,rooms\n"
            "UXAN_FREE,AN Free Room,2026-12-28,AN,MID,5,MECH,\n"
        ).encode("utf-8")
        an_res = client.post(
            "/api/v1/exams/import?auto_allocate=true",
            files={"file": ("an_auto.csv", io.BytesIO(an_csv), "text/csv")},
            headers=root_headers,
        )
        assert an_res.status_code == 200, an_res.text
        an_data = an_res.json()
        assert an_data["auto_allocated_exams_count"] == 1
        assert an_data["total_students_allocated"] == 24
        assert an_data["rooms_utilized"] == 1

        db = SessionLocal()
        try:
            an_ex_id = an_data["exams"][0]["id"]
            an_room_ids = set(
                db.execute(
                    select(StudentAllocation.room_id)
                    .where(StudentAllocation.exam_id == an_ex_id)
                    .distinct()
                ).scalars().all()
            )
            assert an_room_ids == {rooms["101"].id}
        finally:
            db.close()

        # 5. Same-batch exclusion + row-level auto_allocate=true with blank rooms on 2026-12-29 FN
        batch_csv = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department,rooms,auto_allocate\n"
            "UXBATCH_AUTO,Batch Auto,2026-12-29,FN,MID,5,ECE,,true\n"
            "UXBATCH_EXP,Batch Explicit,2026-12-29,FN,MID,5,MECH,101,\n"
        ).encode("utf-8")
        batch_res = client.post(
            "/api/v1/exams/import",
            files={"file": ("batch_auto.csv", io.BytesIO(batch_csv), "text/csv")},
            headers=root_headers,
        )
        assert batch_res.status_code == 200, batch_res.text
        batch_data = batch_res.json()
        assert batch_data["auto_allocated_exams_count"] == 2
        assert batch_data["total_students_allocated"] == 56  # 32 ECE + 24 MECH

        by_code = {ex["subject_code"]: ex["id"] for ex in batch_data["exams"]}
        db = SessionLocal()
        try:
            exp_rids = set(
                db.execute(
                    select(StudentAllocation.room_id)
                    .where(StudentAllocation.exam_id == by_code["UXBATCH_EXP"])
                    .distinct()
                ).scalars().all()
            )
            auto_rids = set(
                db.execute(
                    select(StudentAllocation.room_id)
                    .where(StudentAllocation.exam_id == by_code["UXBATCH_AUTO"])
                    .distinct()
                ).scalars().all()
            )
            assert exp_rids == {rooms["101"].id}
            assert auto_rids == {rooms["102"].id}
        finally:
            db.close()

        # 6. Insufficient free capacity warning: SEM exam for ALL (160 students) on clean slot 2026-12-30 FN
        #    4 rooms x 32 SEM seats = 128 < 160 -> allocates 128 across 4 rooms and adds allocation_warnings
        cap_csv = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department,rooms\n"
            "UXCAP_WARN,Full Capacity SEM,2026-12-30,FN,SEM,5,ALL,AUTO\n"
        ).encode("utf-8")
        cap_res = client.post(
            "/api/v1/exams/import",
            files={"file": ("cap_warn.csv", io.BytesIO(cap_csv), "text/csv")},
            headers=root_headers,
        )
        assert cap_res.status_code == 200, cap_res.text
        cap_data = cap_res.json()
        assert cap_data["auto_allocated_exams_count"] == 1
        assert cap_data["total_students_allocated"] == 128
        assert cap_data["rooms_utilized"] == 4
        assert any("insufficient free room capacity" in w.lower() for w in cap_data["allocation_warnings"])
    finally:
        _cleanup_exams(codes, root_headers)


def test_roll_number_range_expansion_unit_and_endpoints():
    # 1. Unit tests for _expand_roll_number_tokens
    expanded = _expand_roll_number_tokens(["23JK1A0501-23JK1A0510", "23EC001"])
    assert expanded == [f"23JK1A{n:04d}" for n in range(501, 511)] + ["23EC001"]

    # Boundary: exactly 500 items expands; 501 items passes through as literal
    exact_500 = _expand_roll_number_tokens(["23JK1A0001-23JK1A0500"])
    assert len(exact_500) == 500
    assert exact_500[0] == "23JK1A0001"
    assert exact_500[-1] == "23JK1A0500"

    over_500 = _expand_roll_number_tokens(["23JK1A0001-23JK1A0501"])
    assert over_500 == ["23JK1A0001-23JK1A0501"]

    # Malformed / mismatched / reversed / non-prefixed tokens pass through as literals
    malformed = _expand_roll_number_tokens([
        "23JK1A0510-23JK1A0501",
        "23CS001-23EC005",
        "FOO-BAR",
        "2026-2027",
    ])
    assert malformed == [
        "23JK1A0510-23JK1A0501",
        "23CS001-23EC005",
        "FOO-BAR",
        "2026-2027",
    ]

    # 2. Endpoint integration tests: create_exam, add_exam_students, import_exams
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    codes = ["UXSUP_CREATE", "UXSUP_IMP"]
    _cleanup_exams(codes, root_headers)

    try:
        # create_exam with hyphenated range
        create_res = client.post(
            "/api/v1/exams/",
            json={
                "subject_code": "UXSUP_CREATE",
                "subject_name": "Supply Range Create",
                "exam_date": "2026-12-31",
                "start_time": "10:00 AM",
                "end_time": "01:00 PM",
                "session": "Morning (FN)",
                "semester": 5,
                "exam_type": "SEM",
                "exam_subdivision": "SUPPLEMENTARY",
                "student_roll_numbers": ["23CS002-23CS006"],
            },
            headers=root_headers,
        )
        assert create_res.status_code == 201, create_res.text
        created_ex = create_res.json()
        assert created_ex["enrolled_students_count"] == 5

        # add_exam_students (POST /{exam_id}/students) with ranges
        add_res = client.post(
            f"/api/v1/exams/{created_ex['id']}/students",
            json={
                "roll_numbers": ["23EC001-23EC004", "23CE001-23CE003"],
                "replace": False,
            },
            headers=root_headers,
        )
        assert add_res.status_code == 200, add_res.text
        add_data = add_res.json()
        assert add_data["added_count"] == 7
        assert add_data["enrolled_count"] == 12
        assert add_data["not_found_roll_numbers"] == []

        # import_exams with roll_numbers range + rooms="AUTO"
        imp_json = json.dumps([
            {
                "subject_code": "UXSUP_IMP",
                "subject_name": "Supply Range Import",
                "exam_date": "2026-12-31",
                "session": "AN",
                "exam_type": "SEM",
                "exam_subdivision": "SUPPLEMENTARY",
                "semester": 5,
                "roll_numbers": "23ME002-23ME005, 23EE001",
                "rooms": "AUTO",
            }
        ]).encode("utf-8")
        imp_res = client.post(
            "/api/v1/exams/import",
            files={"file": ("sup_range.json", io.BytesIO(imp_json), "application/json")},
            headers=root_headers,
        )
        assert imp_res.status_code == 200, imp_res.text
        imp_data = imp_res.json()
        assert imp_data["imported_count"] == 1
        assert imp_data["exams"][0]["enrolled_students_count"] == 5
        assert imp_data["exams"][0]["allocated_students_count"] == 5
        assert imp_data["auto_allocated_exams_count"] == 1
        assert imp_data["rooms_utilized"] == 1
    finally:
        _cleanup_exams(codes, root_headers)
