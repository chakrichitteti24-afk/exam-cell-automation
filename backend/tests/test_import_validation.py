import io
import json
import os
import sys

import openpyxl
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.db.session import SessionLocal
from app.main import app
from app.models.academic import Invigilator, Student
from app.models.exam import Exam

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


def _cleanup_students(rolls: list[str], root_headers: dict) -> None:
    db = SessionLocal()
    try:
        ids = [
            s.id
            for s in db.execute(select(Student).where(Student.roll_number.in_(rolls))).scalars().all()
        ]
    finally:
        db.close()
    for sid in ids:
        client.delete(f"/api/v1/students/{sid}", headers=root_headers)


def _cleanup_invigilators(faculty_ids: list[str], root_headers: dict) -> None:
    db = SessionLocal()
    try:
        ids = [
            i.id
            for i in db.execute(select(Invigilator).where(Invigilator.faculty_id.in_(faculty_ids))).scalars().all()
        ]
    finally:
        db.close()
    for iid in ids:
        client.delete(f"/api/v1/invigilators/{iid}", headers=root_headers)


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


def test_student_import_header_validation_and_preflight():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    stu_headers = {"Authorization": f"Bearer {_login('24F81A0501', 'gkce@1234')}"}
    rolls = ["VALSTU001", "VALSTU002"]
    _cleanup_students(rolls, root_headers)

    try:
        # 1. RBAC on preflight
        csv_valid = b"roll_number,name,department,semester,email\nVALSTU001,Test One,CSE,5,valstu001@gkce.edu.in\n"
        assert client.post(
            "/api/v1/students/import/validate",
            files={"file": ("students.csv", io.BytesIO(csv_valid), "text/csv")},
        ).status_code == 401
        assert client.post(
            "/api/v1/students/import/validate",
            files={"file": ("students.csv", io.BytesIO(csv_valid), "text/csv")},
            headers=stu_headers,
        ).status_code == 403

        # 2. Missing required columns returns HTTP 400 on /import (CSV, XLSX, JSON)
        bad_csv = b"full_name,department\nNo Roll,CSE\n"
        res_bad_csv = client.post(
            "/api/v1/students/import",
            files={"file": ("missing_roll.csv", io.BytesIO(bad_csv), "text/csv")},
            headers=root_headers,
        )
        assert res_bad_csv.status_code == 400
        assert "roll_number" in res_bad_csv.json()["detail"].lower()

        bad_header_only = b"foo,bar\n"
        assert client.post(
            "/api/v1/students/import",
            files={"file": ("wrong_headers.csv", io.BytesIO(bad_header_only), "text/csv")},
            headers=root_headers,
        ).status_code == 400

        bad_xlsx = _build_xlsx(["Roll No", "Branch"], [["VALSTU001", "CSE"]])
        res_bad_xlsx = client.post(
            "/api/v1/students/import",
            files={
                "file": (
                    "missing_name.xlsx",
                    io.BytesIO(bad_xlsx),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            headers=root_headers,
        )
        assert res_bad_xlsx.status_code == 400
        assert "name" in res_bad_xlsx.json()["detail"].lower()

        bad_json = json.dumps([{"department": "CSE"}]).encode("utf-8")
        res_bad_json = client.post(
            "/api/v1/students/import",
            files={"file": ("missing_both.json", io.BytesIO(bad_json), "application/json")},
            headers=root_headers,
        )
        assert res_bad_json.status_code == 400
        detail_low = res_bad_json.json()["detail"].lower()
        assert "roll_number" in detail_low
        assert "name" in detail_low

        # 3. Preflight catches missing columns and row errors without writing to DB
        val_missing = client.post(
            "/api/v1/students/import/validate",
            files={"file": ("missing_roll.csv", io.BytesIO(bad_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_missing.status_code == 200
        vm = val_missing.json()
        assert vm["valid"] is False
        assert vm["missing_required_columns"] == ["roll_number"]
        assert "name" in vm["detected_columns"]

        # 4. Preflight catches per-row errors (invalid semester, duplicate roll) and does NOT insert
        row_err_xlsx = _build_xlsx(
            ["Hall Ticket No", "Student Name", "Department", "Semester"],
            [
                ["VALSTU001", "Good Row", "CSE", 5],
                ["VALSTU001", "Dup Row", "CSE", 5],
                ["VALSTU002", "Bad Sem", "CSE", 99],
            ],
        )
        val_rows = client.post(
            "/api/v1/students/import/validate",
            files={
                "file": (
                    "students_err.xlsx",
                    io.BytesIO(row_err_xlsx),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            headers=root_headers,
        )
        assert val_rows.status_code == 200
        vr = val_rows.json()
        assert vr["valid"] is False
        assert vr["total_records"] == 3
        assert vr["missing_required_columns"] == []
        assert "email" in vr["missing_recommended_columns"]
        assert vr["total_row_errors"] == 2

        db = SessionLocal()
        try:
            assert db.execute(select(Student).where(Student.roll_number.in_(rolls))).scalars().all() == []
        finally:
            db.close()

        # 5. Valid preflight returns valid=True and empty array returns valid=False warning
        val_ok = client.post(
            "/api/v1/students/import/validate",
            files={"file": ("ok.csv", io.BytesIO(csv_valid), "text/csv")},
            headers=root_headers,
        )
        assert val_ok.status_code == 200
        assert val_ok.json()["valid"] is True
        assert val_ok.json()["total_records"] == 1

        val_empty = client.post(
            "/api/v1/students/import/validate",
            files={"file": ("empty.json", io.BytesIO(b"[]"), "application/json")},
            headers=root_headers,
        )
        assert val_empty.status_code == 200
        assert val_empty.json()["valid"] is False
        assert val_empty.json()["total_records"] == 0
    finally:
        _cleanup_students(rolls, root_headers)


def test_invigilator_aliases_validation_and_preflight():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    inv_headers = {"Authorization": f"Bearer {_login('FAC-CSE-001', 'Faculty@123')}"}
    fids = ["VALFAC01", "VALFAC02", "VALFAC03", "VALFAC04"]
    _cleanup_invigilators(fids, root_headers)

    try:
        # 1. RBAC on preflight
        sample_csv = b"faculty_id,name,subject_handling\nVALFAC01,Dr. Alias,CS501\n"
        assert client.post(
            "/api/v1/invigilators/import/validate",
            files={"file": ("inv.csv", io.BytesIO(sample_csv), "text/csv")},
        ).status_code == 401
        assert client.post(
            "/api/v1/invigilators/import/validate",
            files={"file": ("inv.csv", io.BytesIO(sample_csv), "text/csv")},
            headers=inv_headers,
        ).status_code == 403

        # 2. Missing required columns returns HTTP 400 on /import
        bad_inv_csv = b"name,subject_handling\nDr. No Id,CS501\n"
        res_bad = client.post(
            "/api/v1/invigilators/import",
            files={"file": ("missing_fid.csv", io.BytesIO(bad_inv_csv), "text/csv")},
            headers=root_headers,
        )
        assert res_bad.status_code == 400
        assert "faculty_id" in res_bad.json()["detail"].lower()

        # 3. Preflight with require_subjects=False vs require_subjects=True
        no_subj_csv = b"faculty_id,name,department\nVALFAC01,Dr. No Subject,CSE\n"
        val_default = client.post(
            "/api/v1/invigilators/import/validate",
            files={"file": ("no_subj.csv", io.BytesIO(no_subj_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_default.status_code == 200
        vd = val_default.json()
        assert vd["valid"] is True
        assert "subjects_handled" in vd["missing_recommended_columns"]

        val_strict = client.post(
            "/api/v1/invigilators/import/validate?require_subjects=true",
            files={"file": ("no_subj.csv", io.BytesIO(no_subj_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_strict.status_code == 200
        vs = val_strict.json()
        assert vs["valid"] is False
        assert "subjects_handled" in vs["missing_required_columns"]

        # Blank subject cell caught when require_subjects=true
        blank_subj_csv = b"faculty_id,name,subject_handling_name\nVALFAC01,Dr. Blank,\n"
        val_blank_cell = client.post(
            "/api/v1/invigilators/import/validate?require_subjects=true",
            files={"file": ("blank_subj.csv", io.BytesIO(blank_subj_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_blank_cell.status_code == 200
        vbc = val_blank_cell.json()
        assert vbc["valid"] is False
        assert vbc["total_row_errors"] == 1
        assert "subjects_handled" in vbc["row_errors"][0]

        # 4. New aliases: subject_handling, subject_handling_name, subject_name, subject_code map to subjects_handled
        alias_xlsx = _build_xlsx(
            ["Employee ID", "Faculty Name", "Branch", "Subject Handling Name"],
            [
                ["VALFAC01", "Dr. Handling Name", "CSE", "CS501, CS502"],
            ],
        )
        res_xlsx = client.post(
            "/api/v1/invigilators/import",
            files={
                "file": (
                    "alias.xlsx",
                    io.BytesIO(alias_xlsx),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            headers=root_headers,
        )
        assert res_xlsx.status_code == 200, res_xlsx.text
        assert res_xlsx.json()["imported_count"] == 1

        alias_json = json.dumps({
            "invigilators": [
                {"faculty_id": "VALFAC02", "name": "Prof. Handling", "subject_handling": "EC501"},
                {"faculty_id": "VALFAC03", "name": "Prof. Subj Name", "subject_name": "EE501"},
                {"faculty_id": "VALFAC04", "name": "Prof. Subj Code", "subject_code": "ME501"},
            ]
        }).encode("utf-8")
        res_json = client.post(
            "/api/v1/invigilators/import",
            files={"file": ("alias.json", io.BytesIO(alias_json), "application/json")},
            headers=root_headers,
        )
        assert res_json.status_code == 200, res_json.text
        assert res_json.json()["imported_count"] == 3

        db = SessionLocal()
        try:
            saved = {
                inv.faculty_id: inv.subjects_handled
                for inv in db.execute(select(Invigilator).where(Invigilator.faculty_id.in_(fids))).scalars().all()
            }
            assert saved["VALFAC01"] == "CS501, CS502"
            assert saved["VALFAC02"] == "EC501"
            assert saved["VALFAC03"] == "EE501"
            assert saved["VALFAC04"] == "ME501"
        finally:
            db.close()
    finally:
        _cleanup_invigilators(fids, root_headers)


def test_exam_aliases_validation_and_preflight():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    stu_headers = {"Authorization": f"Bearer {_login('24F81A0501', 'gkce@1234')}"}
    codes = ["VALEX001", "VALEX002"]
    _cleanup_exams(codes, root_headers)

    try:
        # 1. RBAC on preflight
        ok_csv = b"exam_number,subject_name,exam_date\nVALEX001,Cloud Computing,2026-12-20\n"
        assert client.post(
            "/api/v1/exams/import/validate",
            files={"file": ("exams.csv", io.BytesIO(ok_csv), "text/csv")},
        ).status_code == 401
        assert client.post(
            "/api/v1/exams/import/validate",
            files={"file": ("exams.csv", io.BytesIO(ok_csv), "text/csv")},
            headers=stu_headers,
        ).status_code == 403

        # 2. Missing required column (exam_date) returns 400 on /import
        missing_date_csv = b"exam_number,subject_name,session\nVALEX001,Cloud Computing,FN\n"
        res_no_date = client.post(
            "/api/v1/exams/import",
            files={"file": ("no_date.csv", io.BytesIO(missing_date_csv), "text/csv")},
            headers=root_headers,
        )
        assert res_no_date.status_code == 400
        assert "exam_date" in res_no_date.json()["detail"].lower()

        # 3. Missing subject_code returns 400 and mentions accepted aliases (exam_number / exam_no)
        missing_code_csv = b"subject_name,exam_date\nCloud Computing,2026-12-20\n"
        res_no_code = client.post(
            "/api/v1/exams/import",
            files={"file": ("no_code.csv", io.BytesIO(missing_code_csv), "text/csv")},
            headers=root_headers,
        )
        assert res_no_code.status_code == 400
        assert "subject_code" in res_no_code.json()["detail"].lower()

        # 4. Preflight catches missing header and bad date without creating exams
        val_missing = client.post(
            "/api/v1/exams/import/validate",
            files={"file": ("no_date.csv", io.BytesIO(missing_date_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_missing.status_code == 200
        assert val_missing.json()["valid"] is False
        assert val_missing.json()["missing_required_columns"] == ["exam_date"]

        bad_date_xlsx = _build_xlsx(
            ["Exam No", "Exam Name", "Exam Date", "Slot"],
            [["VALEX001", "Cloud Computing", "not-a-date", "FN"]],
        )
        val_bad_row = client.post(
            "/api/v1/exams/import/validate",
            files={
                "file": (
                    "bad_date.xlsx",
                    io.BytesIO(bad_date_xlsx),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            headers=root_headers,
        )
        assert val_bad_row.status_code == 200
        vbr = val_bad_row.json()
        assert vbr["valid"] is False
        assert vbr["missing_required_columns"] == []
        assert vbr["total_row_errors"] == 1
        assert "exam_date" in vbr["row_errors"][0].lower()

        # 5. Valid preflight + import using exam_number & exam_no aliases
        val_ok = client.post(
            "/api/v1/exams/import/validate",
            files={"file": ("ok_alias.csv", io.BytesIO(ok_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_ok.status_code == 200
        assert val_ok.json()["valid"] is True
        assert "subject_code" in val_ok.json()["detected_columns"]

        # Verify validate did not create DB records yet
        db = SessionLocal()
        try:
            assert db.execute(select(Exam).where(Exam.subject_code.in_(codes))).scalars().all() == []
        finally:
            db.close()

        alias_xlsx = _build_xlsx(
            ["Exam Number", "Exam Name", "Date", "Slot", "Semester", "Department"],
            [
                ["VALEX001", "Cloud Computing", "2026-12-20", "FN", 5, "CSE"],
            ],
        )
        imp_xlsx = client.post(
            "/api/v1/exams/import",
            files={
                "file": (
                    "alias_exams.xlsx",
                    io.BytesIO(alias_xlsx),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            headers=root_headers,
        )
        assert imp_xlsx.status_code == 200, imp_xlsx.text
        assert imp_xlsx.json()["imported_count"] == 1
        assert imp_xlsx.json()["exams"][0]["subject_code"] == "VALEX001"
        assert imp_xlsx.json()["exams"][0]["subject_name"] == "Cloud Computing"

        alias_json = json.dumps([
            {"exam_no": "VALEX002", "paper_name": "Edge AI", "exam_date": "2026-12-21", "department": "ECE"}
        ]).encode("utf-8")
        imp_json = client.post(
            "/api/v1/exams/import",
            files={"file": ("alias_exams.json", io.BytesIO(alias_json), "application/json")},
            headers=root_headers,
        )
        assert imp_json.status_code == 200, imp_json.text
        assert imp_json.json()["imported_count"] == 1
        assert imp_json.json()["exams"][0]["subject_code"] == "VALEX002"
        assert imp_json.json()["exams"][0]["subject_name"] == "Edge AI"
    finally:
        _cleanup_exams(codes, root_headers)


def test_exam_import_auto_allocates_rooms_and_invigilators():
    from app.models.academic import Invigilator
    from app.models.seating import InvigilatorAllocation, StudentAllocation

    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    codes = ["AUTO_CS1", "AUTO_EC1", "AUTO_ME1"]
    _cleanup_exams(codes, root_headers)

    try:
        # 1. Preflight rejects unknown room / unknown invigilator
        bad_room_csv = (
            b"exam_number,subject_name,exam_date,session,department,rooms\n"
            b"AUTO_CS1,Networks,2026-12-26,FN,CSE,999\n"
        )
        val_bad_room = client.post(
            "/api/v1/exams/import/validate",
            files={"file": ("bad_room.csv", io.BytesIO(bad_room_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_bad_room.status_code == 200
        assert val_bad_room.json()["valid"] is False
        assert "unknown room" in val_bad_room.json()["row_errors"][0].lower()

        bad_inv_csv = (
            b"exam_number,subject_name,exam_date,session,department,rooms,invigilators\n"
            b"AUTO_CS1,Networks,2026-12-26,FN,CSE,101,FAC-NOPE-999\n"
        )
        val_bad_inv = client.post(
            "/api/v1/exams/import/validate",
            files={"file": ("bad_inv.csv", io.BytesIO(bad_inv_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_bad_inv.status_code == 200
        assert val_bad_inv.json()["valid"] is False
        assert "unknown invigilator" in val_bad_inv.json()["row_errors"][0].lower()

        # 2. Import exams with branch + rooms (+ optional invigilator) -> auto-allocates seating & duties
        auto_csv = (
            b"subject_code,subject_name,exam_date,session,exam_type,semester,department,rooms,invigilators\n"
            b"AUTO_CS1,Computer Networks,2026-12-26,FN,MID,5,CSE,\"101,102\",\n"
            b"AUTO_EC1,Digital Signal Processing,2026-12-26,FN,MID,5,ECE,\"101,102\",\n"
            b"AUTO_ME1,Machine Design,2026-12-26,AN,MID,5,MECH,201,FAC-CSE-001\n"
        )
        imp_res = client.post(
            "/api/v1/exams/import",
            files={"file": ("auto_exams.csv", io.BytesIO(auto_csv), "text/csv")},
            headers=root_headers,
        )
        assert imp_res.status_code == 200, imp_res.text
        data = imp_res.json()
        assert data["imported_count"] == 3
        assert data["auto_allocated_exams_count"] == 3
        # 48 CSE + 32 ECE + 24 MECH = 104 students seated
        assert data["total_students_allocated"] == 104
        assert data["rooms_utilized"] >= 3
        assert data["invigilators_assigned"] >= 3

        exams_by_code = {ex["subject_code"]: ex for ex in data["exams"]}
        assert exams_by_code["AUTO_CS1"]["allocated_students_count"] == 48
        assert exams_by_code["AUTO_EC1"]["allocated_students_count"] == 32
        assert exams_by_code["AUTO_ME1"]["allocated_students_count"] == 24
        assert exams_by_code["AUTO_CS1"]["status"] == "ACTIVE"

        # 3. Verify explicit invigilator FAC-CSE-001 was assigned to Room 201 for AUTO_ME1
        db = SessionLocal()
        try:
            me_ex_id = exams_by_code["AUTO_ME1"]["id"]
            fac_cse = db.execute(select(Invigilator).where(Invigilator.faculty_id == "FAC-CSE-001")).scalar_one()
            inv_alloc = db.execute(
                select(InvigilatorAllocation).where(
                    InvigilatorAllocation.exam_id == me_ex_id,
                    InvigilatorAllocation.invigilator_id == fac_cse.id,
                )
            ).scalar_one_or_none()
            assert inv_alloc is not None

            cs_allocs = db.execute(
                select(StudentAllocation).where(StudentAllocation.exam_id == exams_by_code["AUTO_CS1"]["id"])
            ).scalars().all()
            assert len(cs_allocs) == 48
        finally:
            db.close()
    finally:
        _cleanup_exams(codes, root_headers)


def test_room_import_validation_and_template_precision():
    from app.models.infrastructure import Room

    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    stu_headers = {"Authorization": f"Bearer {_login('24F81A0501', 'gkce@1234')}"}
    room_nums = ["VALRM01", "VALRM02"]

    def _cleanup_rooms():
        db = SessionLocal()
        try:
            ids = [
                r.id
                for r in db.execute(select(Room).where(Room.room_number.in_(room_nums))).scalars().all()
            ]
        finally:
            db.close()
        for rid in ids:
            client.delete(f"/api/v1/rooms/{rid}", headers=root_headers)

    _cleanup_rooms()
    try:
        # 1. RBAC on preflight
        good_csv = b"room_number,block,floor,total_benches,seats_per_bench,status\nVALRM01,Block A,2,20,2,AVAILABLE\n"
        assert client.post(
            "/api/v1/rooms/import/validate",
            files={"file": ("rooms.csv", io.BytesIO(good_csv), "text/csv")},
        ).status_code == 401
        assert client.post(
            "/api/v1/rooms/import/validate",
            files={"file": ("rooms.csv", io.BytesIO(good_csv), "text/csv")},
            headers=stu_headers,
        ).status_code == 403

        # 2. Missing required column returns HTTP 400 on /import
        bad_csv = b"block,floor\nBlock A,1\n"
        res_bad = client.post(
            "/api/v1/rooms/import",
            files={"file": ("missing_room.csv", io.BytesIO(bad_csv), "text/csv")},
            headers=root_headers,
        )
        assert res_bad.status_code == 400
        assert "room_number" in res_bad.json()["detail"].lower()

        # 3. Preflight rejects decimal benches and invalid status
        bad_rows_csv = (
            b"room_number,block,floor,total_benches,seats_per_bench,status\n"
            b"VALRM01,Block A,1,24.5,2,AVAILABLE\n"
            b"VALRM02,Block A,1,24,2,BROKEN\n"
        )
        val_bad = client.post(
            "/api/v1/rooms/import/validate",
            files={"file": ("bad_rooms.csv", io.BytesIO(bad_rows_csv), "text/csv")},
            headers=root_headers,
        )
        assert val_bad.status_code == 200
        vb = val_bad.json()
        assert vb["valid"] is False
        assert vb["total_row_errors"] == 2
        assert any("whole number" in e.lower() for e in vb["row_errors"])
        assert any("invalid status" in e.lower() for e in vb["row_errors"])

        # 4. Template includes all canonical columns (including status)
        tpl = client.get("/api/v1/rooms/import/template?format=json", headers=root_headers)
        assert tpl.status_code == 200
        tpl_rows = tpl.json()
        assert set(tpl_rows[0].keys()) == {
            "room_number",
            "block",
            "floor",
            "total_benches",
            "seats_per_bench",
            "status",
        }

        # 5. Case-insensitive JSON wrapper key works on preflight and import
        json_payload = json.dumps({"Rooms": [{"room_number": "VALRM01", "block": "Block Z", "floor": 3, "total_benches": 10, "seats_per_bench": 2, "status": "MAINTENANCE"}]}).encode("utf-8")
        val_json = client.post(
            "/api/v1/rooms/import/validate",
            files={"file": ("rooms.json", io.BytesIO(json_payload), "application/json")},
            headers=root_headers,
        )
        assert val_json.status_code == 200
        assert val_json.json()["valid"] is True

        imp_res = client.post(
            "/api/v1/rooms/import",
            files={"file": ("rooms.json", io.BytesIO(json_payload), "application/json")},
            headers=root_headers,
        )
        assert imp_res.status_code == 200
        assert imp_res.json()["imported_count"] == 1
        assert imp_res.json()["total_errors"] == 0
    finally:
        _cleanup_rooms()


def test_exam_template_and_roster_header_precision():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}

    # Exam template includes roll_numbers and auto_allocate
    tpl = client.get("/api/v1/exams/import/template?format=json", headers=root_headers)
    assert tpl.status_code == 200
    tpl_keys = set(tpl.json()[0].keys())
    assert {"roll_numbers", "auto_allocate", "subject_code", "subject_name", "exam_date", "status"}.issubset(tpl_keys)

    # Exam roster import rejects unrelated headers instead of silently reading col 0
    exams_res = client.get("/api/v1/exams/", headers=root_headers)
    assert exams_res.status_code == 200
    exams = exams_res.json()
    if exams:
        exam_id = exams[0]["id"]
        bad_roster = b"student_name,department\nAlice,CSE\n"
        res_bad = client.post(
            f"/api/v1/exams/{exam_id}/students/import",
            files={"file": ("bad_roster.csv", io.BytesIO(bad_roster), "text/csv")},
            headers=root_headers,
        )
        assert res_bad.status_code == 400
        assert "roll_number" in res_bad.json()["detail"].lower()
