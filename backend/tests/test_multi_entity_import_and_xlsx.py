import io
import json
import os
import sys
import openpyxl
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.db.session import SessionLocal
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


def _read_xlsx(raw_bytes: bytes) -> tuple[list[str], list[list]]:
    wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=False)
    ws = wb.active
    all_rows = list(ws.iter_rows(values_only=True))
    headers = [str(c) if c is not None else "" for c in all_rows[0]] if all_rows else []
    data = [list(r) for r in all_rows[1:]]
    return headers, data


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


def test_student_optional_password_import_and_xlsx_exports():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    test_rolls = ["26ME001", "26ME002", "26ME003"]
    _cleanup_students(test_rolls, root_headers)

    try:
        # 1. Template includes optional password column in xlsx
        tpl_res = client.get("/api/v1/students/import/template?format=xlsx", headers=root_headers)
        assert tpl_res.status_code == 200
        tpl_headers, tpl_rows = _read_xlsx(tpl_res.content)
        assert "password" in tpl_headers
        assert len(tpl_rows) >= 1

        # 2. Import CSV with explicit valid password, blank (auto-gen), and weak password
        csv_body = (
            "roll_number,name,department,semester,section,email,password\n"
            "26ME001,Custom Pass Student,CSE,5,A,26me001@gkce.edu.in,MyCustom#2026\n"
            "26ME002,Auto Pass Student,ECE,5,A,26me002@gkce.edu.in,\n"
            "26ME003,Weak Pass Student,EEE,5,A,26me003@gkce.edu.in,abc\n"
        ).encode("utf-8")
        imp_res = client.post(
            "/api/v1/students/import",
            headers=root_headers,
            files={"file": ("students_pw.csv", io.BytesIO(csv_body), "text/csv")},
        )
        assert imp_res.status_code == 200, imp_res.text
        data = imp_res.json()
        assert data["total_records"] == 3
        assert data["imported_count"] == 2
        assert data["skipped_count"] == 1
        assert data["total_errors"] == 1
        assert "Invalid password" in data["errors"][0]

        creds = {c["roll_number"]: c for c in data["credentials"]}
        assert creds["26ME001"]["temp_password"] == "MyCustom#2026"
        assert len(creds["26ME002"]["temp_password"]) == 12

        # 3. Verify both imported accounts can authenticate
        student_token = _login("26ME001", "MyCustom#2026")
        assert _login("26ME002", creds["26ME002"]["temp_password"])

        # 4. Credentials XLSX download preserves special-char passwords & disables caching
        export_payload = {
            "credentials": [
                {"roll_number": "26ME001", "email": "26me001@gkce.edu.in", "temp_password": "=Custom!Pass#1"},
                creds["26ME002"],
            ]
        }
        cred_xlsx = client.post(
            "/api/v1/students/import/credentials-xlsx",
            headers=root_headers,
            json=export_payload,
        )
        assert cred_xlsx.status_code == 200
        assert cred_xlsx.headers.get("cache-control") == "no-store"
        assert cred_xlsx.headers.get("pragma") == "no-cache"
        c_headers, c_rows = _read_xlsx(cred_xlsx.content)
        assert c_headers == ["roll_number", "email", "temp_password"]
        assert c_rows[0][2] == "=Custom!Pass#1"
        assert c_rows[1][2] == creds["26ME002"]["temp_password"]

        # 5. Roster XLSX export succeeds and never contains passwords
        roster_xlsx = client.get("/api/v1/students/export?format=xlsx", headers=root_headers)
        assert roster_xlsx.status_code == 200
        r_headers, r_rows = _read_xlsx(roster_xlsx.content)
        assert "password" not in r_headers
        assert "temp_password" not in r_headers
        assert "hashed_password" not in r_headers
        assert any(row[0] == "26ME001" for row in r_rows)

        # 6. Non-ROOT RBAC check
        student_headers = {"Authorization": f"Bearer {student_token}"}
        assert client.post(
            "/api/v1/students/import/credentials-xlsx",
            headers=student_headers,
            json=export_payload,
        ).status_code == 403
        assert client.get("/api/v1/students/export?format=xlsx", headers=student_headers).status_code == 403
    finally:
        _cleanup_students(test_rolls, root_headers)


def test_invigilator_multi_format_import_templates_and_xlsx_exports():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    test_fids = ["FAC9001", "FAC9002", "FAC9003", "FAC9004", "FAC9005", "FAC9006"]
    _cleanup_invigilators(test_fids, root_headers)

    try:
        # 1. Templates in CSV, JSON, XLSX
        for fmt in ("csv", "json", "xlsx"):
            res = client.get(f"/api/v1/invigilators/import/template?format={fmt}", headers=root_headers)
            assert res.status_code == 200
        tpl_headers, _ = _read_xlsx(
            client.get("/api/v1/invigilators/import/template?format=xlsx", headers=root_headers).content
        )
        assert "faculty_id" in tpl_headers
        assert "password" in tpl_headers

        # 2. Excel (.xlsx) import with blank row, explicit dept alias, optional password, weak pw, unknown dept
        xlsx_bytes = _build_xlsx(
            ["Faculty ID", "Full Name", "Branch", "Designation", "Email", "Subjects", "Password"],
            [
                ["FAC9001", "Dr. Kavitha", "Computer Science", "Professor", "fac9001@gkce.edu.in", "CS501, CS502", "Invig@2026!"],
                [None, None, None, None, None, None, None],
                ["FAC9002", "Prof. Mahesh", "ECE", "Assistant Professor", "", "EC501", ""],
                ["FAC9003", "Bad Dept", "ASTRO", "Lecturer", "", "", "ValidPass1"],
                ["FAC9004", "Weak Pw", "EEE", "Lecturer", "", "", "short"],
            ],
        )
        imp_res = client.post(
            "/api/v1/invigilators/import",
            headers=root_headers,
            files={
                "file": (
                    "faculty.xlsx",
                    io.BytesIO(xlsx_bytes),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        assert imp_res.status_code == 200, imp_res.text
        summary = imp_res.json()
        assert summary["total_records"] == 4
        assert summary["imported_count"] == 2
        assert summary["skipped_count"] == 2
        assert summary["total_errors"] == 2

        creds = {c["faculty_id"]: c for c in summary["credentials"]}
        assert creds["FAC9001"]["temp_password"] == "Invig@2026!"
        assert creds["FAC9002"]["temp_password"] == "gkce@1234"

        # Both can log in
        inv_token = _login("FAC9001", "Invig@2026!")
        assert _login("FAC9002", creds["FAC9002"]["temp_password"])

        # 3. JSON wrapper import + duplicate handling
        json_payload = json.dumps({
            "faculty": [
                {"faculty_id": "FAC9005", "name": "JSON Faculty", "department": "MECH"},
                {"faculty_id": "FAC9001", "name": "Dup Faculty", "department": "CSE"},
            ]
        }).encode("utf-8")
        json_res = client.post(
            "/api/v1/invigilators/import",
            headers=root_headers,
            files={"file": ("faculty.json", io.BytesIO(json_payload), "application/json")},
        )
        assert json_res.status_code == 200, json_res.text
        j_data = json_res.json()
        assert j_data["imported_count"] == 1
        assert j_data["skipped_count"] == 1

        # 4. CSV import
        csv_payload = b"faculty_id,name,department,email\nFAC9006,CSV Faculty,CIVIL,fac9006@gkce.edu.in\n"
        csv_res = client.post(
            "/api/v1/invigilators/import",
            headers=root_headers,
            files={"file": ("faculty.csv", io.BytesIO(csv_payload), "text/csv")},
        )
        assert csv_res.status_code == 200, csv_res.text
        assert csv_res.json()["imported_count"] == 1

        # 5. Credentials XLSX download preserves leading symbol passwords & sets no-store
        cred_xlsx = client.post(
            "/api/v1/invigilators/import/credentials-xlsx",
            headers=root_headers,
            json={
                "credentials": [
                    {"faculty_id": "FAC9001", "email": "fac9001@gkce.edu.in", "temp_password": "-Pass#9999"},
                    creds["FAC9002"],
                ]
            },
        )
        assert cred_xlsx.status_code == 200
        assert cred_xlsx.headers.get("cache-control") == "no-store"
        c_headers, c_rows = _read_xlsx(cred_xlsx.content)
        assert c_headers == ["faculty_id", "email", "temp_password"]
        assert c_rows[0][2] == "-Pass#9999"

        # 6. Roster export excludes passwords and includes subjects_handled
        roster_xlsx = client.get("/api/v1/invigilators/export?format=xlsx", headers=root_headers)
        assert roster_xlsx.status_code == 200
        r_headers, r_rows = _read_xlsx(roster_xlsx.content)
        assert "password" not in r_headers
        assert "temp_password" not in r_headers
        assert "subjects_handled" in r_headers
        assert any(row[0] == "FAC9001" and row[6] == "CS501, CS502" for row in r_rows)

        # 7. Non-ROOT RBAC
        inv_headers = {"Authorization": f"Bearer {inv_token}"}
        assert client.get("/api/v1/invigilators/import/template?format=csv", headers=inv_headers).status_code == 403
        assert client.get("/api/v1/invigilators/export?format=xlsx", headers=inv_headers).status_code == 403
        assert client.post(
            "/api/v1/invigilators/import/credentials-xlsx",
            headers=inv_headers,
            json={"credentials": [creds["FAC9001"]]},
        ).status_code == 403
    finally:
        _cleanup_invigilators(test_fids, root_headers)


def test_exam_multi_format_import_templates_and_xlsx_export():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    test_codes = ["IMPCS501", "IMPALL502", "IMPCSV503"]
    _cleanup_exams(test_codes, root_headers)

    try:
        # 1. Templates in CSV, JSON, XLSX
        for fmt in ("csv", "json", "xlsx"):
            res = client.get(f"/api/v1/exams/import/template?format={fmt}", headers=root_headers)
            assert res.status_code == 200

        # 2. Excel (.xlsx) import with aliases, blank row, duplicate, invalid sem, unknown dept
        xlsx_bytes = _build_xlsx(
            ["Course Code", "Course Name", "Date", "Slot", "Exam Type", "Sem", "Branches"],
            [
                ["IMPCS501", "Compiler Design", "2026-12-01", "FN", "MID", "Sem 5", "CSE,ECE"],
                [None, None, None, None, None, None, None],
                ["IMPCS501", "Compiler Design Dup", "2026-12-01", "Morning (FN)", "MID", 5, "CSE"],
                ["IMPERR1", "Invalid Sem", "2026-12-02", "AN", "SEM", 9, "ALL"],
                ["IMPERR2", "Unknown Dept", "2026-12-02", "AN", "SEM", 5, "AERO"],
            ],
        )
        imp_res = client.post(
            "/api/v1/exams/import",
            headers=root_headers,
            files={
                "file": (
                    "exams.xlsx",
                    io.BytesIO(xlsx_bytes),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        assert imp_res.status_code == 200, imp_res.text
        summary = imp_res.json()
        assert summary["total_records"] == 4
        assert summary["imported_count"] == 1
        assert summary["skipped_count"] == 3
        assert summary["total_errors"] == 3

        created_exam = summary["exams"][0]
        assert created_exam["subject_code"] == "IMPCS501"
        assert created_exam["session"] == "Morning (FN)"
        assert created_exam["start_time"] == "10:00 AM"
        assert created_exam["end_time"] == "01:00 PM"
        assert created_exam["semester"] == 5
        # 24 CSE + 24 ECE active Sem-5 students seeded in conftest
        assert created_exam["enrolled_students_count"] >= 48

        # 3. JSON import with ALL branches and AN slot
        json_payload = json.dumps({
            "exams": [
                {
                    "subject_code": "IMPALL502",
                    "subject_name": "Universal Subject",
                    "exam_date": "2026-12-03",
                    "session": "AN",
                    "exam_type": "SEM",
                    "semester": 5,
                    "department": "ALL",
                }
            ]
        }).encode("utf-8")
        json_res = client.post(
            "/api/v1/exams/import",
            headers=root_headers,
            files={"file": ("exams.json", io.BytesIO(json_payload), "application/json")},
        )
        assert json_res.status_code == 200, json_res.text
        j_exam = json_res.json()["exams"][0]
        assert j_exam["session"] == "Afternoon (AN)"
        assert j_exam["exam_subdivision"] == "REGULAR"
        assert j_exam["enrolled_students_count"] >= 120

        # 4. CSV import with DD-MM-YYYY date
        csv_payload = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department\n"
            "IMPCSV503,CSV Exam,15-12-2026,FN,MID,5,MECH\n"
        ).encode("utf-8")
        csv_res = client.post(
            "/api/v1/exams/import",
            headers=root_headers,
            files={"file": ("exams.csv", io.BytesIO(csv_payload), "text/csv")},
        )
        assert csv_res.status_code == 200, csv_res.text
        c_exam = csv_res.json()["exams"][0]
        assert c_exam["exam_date"] == "2026-12-15"
        assert c_exam["enrolled_students_count"] >= 24

        # 5. Export XLSX check
        export_res = client.get("/api/v1/exams/export?format=xlsx", headers=root_headers)
        assert export_res.status_code == 200
        e_headers, e_rows = _read_xlsx(export_res.content)
        assert "subject_code" in e_headers
        assert any(row[0] == "IMPCS501" for row in e_rows)
        assert any(row[0] == "IMPALL502" for row in e_rows)

        # 6. Non-ROOT RBAC check (student token)
        student_headers = {"Authorization": f"Bearer {_login('24F81A0501', 'gkce@1234')}"}
        assert client.get("/api/v1/exams/import/template?format=csv", headers=student_headers).status_code == 403
        assert client.get("/api/v1/exams/export?format=xlsx", headers=student_headers).status_code == 403
        assert client.post(
            "/api/v1/exams/import",
            headers=student_headers,
            files={"file": ("exams.csv", io.BytesIO(csv_payload), "text/csv")},
        ).status_code == 403
    finally:
        _cleanup_exams(test_codes, root_headers)
