import io
import json
import os
import sys
import openpyxl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.core.config import settings
from app.db.session import SessionLocal
from app.models.academic import Student

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, f"Login failed for {identifier}: {res.text}"
    return res.json()["access_token"]


def _cleanup_rolls(rolls: list[str], root_headers: dict) -> None:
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


def _build_xlsx_bytes(headers: list[str], rows: list[list]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(headers)
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


def test_bulk_import_csv_with_bom_aliases_blank_rows_and_login():
    root_headers = {"Authorization": f"Bearer {_login('admin@gkce.edu.in', 'Admin@123')}"}
    rolls = ["IMPCSV001", "IMPCSV002"]
    _cleanup_rolls(rolls, root_headers)

    # UTF-8 BOM, alias headers (roll_no, full_name, branch, batch), duplicate alias (roll_number),
    # blank lines, omitted email -> auto-derived
    csv_text = (
        "\ufeffroll_no,full_name,branch,semester,section,email,batch,roll_number\n"
        "IMPCSV001,Alice Import,CSE,5,A,,2026-2027,\n"
        ",,,,,,,\n"
        "  ,  ,  ,  ,  ,  ,  ,\n"
        "impcsv002,Bob Import,ECE,6.0,B,bob.imp@gkce.edu.in,2026-2027,IMPCSV002\n"
    )
    res = client.post(
        "/api/v1/students/import",
        files={"file": ("students_bom.csv", io.BytesIO(csv_text.encode("utf-8")), "text/csv")},
        headers=root_headers,
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["total_records"] == 2  # blank rows excluded cleanly
    assert data["imported_count"] == 2
    assert data["skipped_count"] == 0
    assert data["errors"] == []
    assert len(data["credentials"]) == 2

    try:
        # Verify auto-derived email and login works with generated random temp password
        c1, c2 = data["credentials"][0], data["credentials"][1]
        assert c1["email"] == "impcsv001@gkce.edu.in"
        assert c1["temp_password"] != "gkce@1234"
        assert _login(c1["roll_number"], c1["temp_password"])
        assert _login(c2["email"], c2["temp_password"])
    finally:
        _cleanup_rolls(rolls, root_headers)


def test_bulk_import_json_array_wrapper_empty_and_malformed():
    root_headers = {"Authorization": f"Bearer {_login('admin@gkce.edu.in', 'Admin@123')}"}
    rolls = ["240501", "IMPJSON02", "IMPJSON03"]
    _cleanup_rolls(rolls, root_headers)

    try:
        # 1. Plain JSON array with camelCase keys & numeric rollNumber/semester
        arr_payload = [
            {
                "rollNumber": 240501,
                "studentName": "Numeric Roll Student",
                "departmentCode": "CSE",
                "semester": 5.0,
                "section": "A",
                "academicYear": "2026-2027",
                "phone": 9876543210,
            }
        ]
        res1 = client.post(
            "/api/v1/students/import",
            files={"file": ("students.json", io.BytesIO(json.dumps(arr_payload).encode("utf-8")), "application/json")},
            headers=root_headers,
        )
        assert res1.status_code == 200, res1.text
        j1 = res1.json()
        assert j1["imported_count"] == 1
        assert j1["credentials"][0]["roll_number"] == "240501"  # not "240501.0"

        # 2. Wrapped {"students": [...]} JSON
        wrapped_payload = {
            "students": [
                {"roll_number": "IMPJSON02", "name": "Wrapped One", "dept": "ME", "sem": "Sem 5"},
                {"roll_number": "IMPJSON03", "name": "Wrapped Two", "department": "Civil Engineering", "semester": 5},
            ]
        }
        res2 = client.post(
            "/api/v1/students/import",
            files={"file": ("wrapped.json", io.BytesIO(json.dumps(wrapped_payload).encode("utf-8")), "application/json")},
            headers=root_headers,
        )
        assert res2.status_code == 200, res2.text
        assert res2.json()["imported_count"] == 2

        # 3. Empty JSON array [] -> 0 imported cleanly
        res_empty = client.post(
            "/api/v1/students/import",
            files={"file": ("empty.json", io.BytesIO(b"[]"), "application/json")},
            headers=root_headers,
        )
        assert res_empty.status_code == 200
        assert res_empty.json()["total_records"] == 0
        assert res_empty.json()["imported_count"] == 0

        # 4. Malformed JSON & non-array JSON -> 400
        res_bad = client.post(
            "/api/v1/students/import",
            files={"file": ("bad.json", io.BytesIO(b"{not valid json"), "application/json")},
            headers=root_headers,
        )
        assert res_bad.status_code == 400

        res_obj = client.post(
            "/api/v1/students/import",
            files={"file": ("obj.json", io.BytesIO(b'{"roll_number": "X1"}'), "application/json")},
            headers=root_headers,
        )
        assert res_obj.status_code == 400
    finally:
        _cleanup_rolls(rolls, root_headers)


def test_bulk_import_excel_xlsx_and_xls_handling():
    root_headers = {"Authorization": f"Bearer {_login('admin@gkce.edu.in', 'Admin@123')}"}
    rolls = ["240502", "IMPXLS02", "IMPXLS03"]
    _cleanup_rolls(rolls, root_headers)

    try:
        # 1. Authentic .xlsx with numeric roll, float semester, blank rows, omitted email
        xlsx_bytes = _build_xlsx_bytes(
            ["Roll No", "Student Name", "Branch", "Semester", "Section", "Email", "Batch"],
            [
                [240502, "Excel Numeric Roll", "CSE", 5.0, "A", None, "2026-2027"],
                [None, None, None, None, None, None, None],
                ["IMPXLS02", "Excel String Sem", "Computer Science & Engineering", "Sem 7", "B", "impxls02@gkce.edu.in", "2026-2027"],
            ],
        )
        res_xlsx = client.post(
            "/api/v1/students/import",
            files={
                "file": (
                    "students.xlsx",
                    io.BytesIO(xlsx_bytes),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            headers=root_headers,
        )
        assert res_xlsx.status_code == 200, res_xlsx.text
        d_xlsx = res_xlsx.json()
        assert d_xlsx["total_records"] == 2
        assert d_xlsx["imported_count"] == 2
        assert d_xlsx["credentials"][0]["roll_number"] == "240502"

        # 2. CSV-formatted .xls fallback works
        xls_csv = "roll_number,name,department,semester\nIMPXLS03,XLS Text Fallback,EEE,5\n".encode("utf-8")
        res_xls_txt = client.post(
            "/api/v1/students/import",
            files={"file": ("export.xls", io.BytesIO(xls_csv), "application/vnd.ms-excel")},
            headers=root_headers,
        )
        assert res_xls_txt.status_code == 200, res_xls_txt.text
        assert res_xls_txt.json()["imported_count"] == 1

        # 3. Corrupted binary .xls returns clean 400 (never 500)
        res_bad_xls = client.post(
            "/api/v1/students/import",
            files={"file": ("legacy.xls", io.BytesIO(b"\xd0\xcf\x11\xe0\x00\x00binary"), "application/vnd.ms-excel")},
            headers=root_headers,
        )
        assert res_bad_xls.status_code == 400
    finally:
        _cleanup_rolls(rolls, root_headers)


def test_bulk_import_per_row_errors_duplicates_and_partial_commit():
    root_headers = {"Authorization": f"Bearer {_login('admin@gkce.edu.in', 'Admin@123')}"}
    rolls = ["IMPEDGE01"]
    _cleanup_rolls(rolls, root_headers)

    try:
        csv_text = (
            "roll_number,name,department,semester,email\n"
            "IMPEDGE01,Valid Student,CSE,5,impedge01@gkce.edu.in\n"
            "IMPEDGE01,Duplicate In File,CSE,5,dup1@gkce.edu.in\n"
            "IMPEDGE02,Duplicate Email In File,CSE,5,impedge01@gkce.edu.in\n"
            "24f81a0501,Duplicate Existing DB Lowercase,CSE,5,existing_dup@gkce.edu.in\n"
            "IMPEDGE03,Unknown Dept Student,UNKNOWN_DEPT,5,impedge03@gkce.edu.in\n"
            "IMPEDGE04,Bad Semester Student,CSE,99,impedge04@gkce.edu.in\n"
            "IMPEDGE05,,CSE,5,impedge05@gkce.edu.in\n"
            "IMPEDGE06,Bad Email Student,CSE,5,not-an-email\n"
        )
        res = client.post(
            "/api/v1/students/import",
            files={"file": ("edge_cases.csv", io.BytesIO(csv_text.encode("utf-8")), "text/csv")},
            headers=root_headers,
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["total_records"] == 8
        assert data["imported_count"] == 1
        assert data["skipped_count"] == 7
        assert data["total_errors"] == 7
        assert len(data["errors"]) == 7
        joined = " | ".join(data["errors"]).lower()
        assert "already exists" in joined
        assert "already registered" in joined
        assert "unknown department" in joined
        assert "semester" in joined
        assert "missing required" in joined
        assert "invalid email" in joined
    finally:
        _cleanup_rolls(rolls, root_headers)


def test_template_downloads_rbac_and_upload_limits():
    root_headers = {"Authorization": f"Bearer {_login('admin@gkce.edu.in', 'Admin@123')}"}
    stu_headers = {"Authorization": f"Bearer {_login('24F81A0501', 'gkce@1234')}"}

    # RBAC on template & import
    assert client.get("/api/v1/students/import/template?format=csv").status_code == 401
    assert client.get("/api/v1/students/import/template?format=csv", headers=stu_headers).status_code == 403
    assert client.post(
        "/api/v1/students/import",
        files={"file": ("a.csv", io.BytesIO(b"roll_number,name\n"), "text/csv")},
        headers=stu_headers,
    ).status_code == 403

    # Template formats csv, json, xlsx all return valid downloadable files
    for fmt in ("csv", "json", "xlsx"):
        t_res = client.get(f"/api/v1/students/import/template?format={fmt}", headers=root_headers)
        assert t_res.status_code == 200
        assert len(t_res.content) > 0

    # Unsupported extension & empty file return 400
    assert client.post(
        "/api/v1/students/import",
        files={"file": ("notes.txt", io.BytesIO(b"hello"), "text/plain")},
        headers=root_headers,
    ).status_code == 400

    assert client.post(
        "/api/v1/students/import",
        files={"file": ("empty.csv", io.BytesIO(b"   "), "text/csv")},
        headers=root_headers,
    ).status_code == 400

    # MAX_IMPORT_ROWS enforcement
    orig_max = settings.MAX_IMPORT_ROWS
    settings.MAX_IMPORT_ROWS = 2
    try:
        too_many = "roll_number,name\nR1,One\nR2,Two\nR3,Three\n".encode("utf-8")
        res_limit = client.post(
            "/api/v1/students/import",
            files={"file": ("too_many.csv", io.BytesIO(too_many), "text/csv")},
            headers=root_headers,
        )
        assert res_limit.status_code == 400
    finally:
        settings.MAX_IMPORT_ROWS = orig_max
