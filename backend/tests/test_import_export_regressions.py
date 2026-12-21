import csv
import io
import json
import os
import sys
import warnings

import openpyxl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.config import settings
from app.core.upload_utils import build_xlsx_bytes, has_formula_prefix, sanitize_csv_field
from app.db.session import SessionLocal
from app.main import app
from app.models.exam import Exam
from app.models.infrastructure import Bench, Room, Seat

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, f"Login failed for {identifier}: {res.text}"
    return res.json()["access_token"]


def _read_xlsx(raw_bytes: bytes) -> tuple[list[str], list[list]]:
    wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=False)
    ws = wb.active
    all_rows = list(ws.iter_rows(values_only=True))
    headers = [str(c) if c is not None else "" for c in all_rows[0]] if all_rows else []
    data = [list(r) for r in all_rows[1:]]
    wb.close()
    return headers, data


def _cleanup_rooms(room_numbers: list[str], root_headers: dict) -> None:
    db = SessionLocal()
    try:
        lowered = {r.lower() for r in room_numbers}
        ids = [
            r.id
            for r in db.execute(select(Room)).scalars().all()
            if r.room_number.lower() in lowered
        ]
    finally:
        db.close()
    for rid in ids:
        client.delete(f"/api/v1/rooms/{rid}", headers=root_headers)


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


def test_rooms_import_coalesce_null_blank_benches_formula_case_dup_and_json_row_nums():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    test_rooms = ["REG_COAL01", "REG_BLNK01", "REG_CASE01", "=REG_BAD01", "'=REG_BAD01"]
    _cleanup_rooms(test_rooms, root_headers)

    try:
        # 1. Duplicate aliased headers (hall_no + room_number) coalesce cleanly
        dup_col_csv = b"hall_no,room_number,block\nREG_COAL01,,Block E\n"
        res_coal = client.post(
            "/api/v1/rooms/import",
            headers=root_headers,
            files={"file": ("dup_col.csv", io.BytesIO(dup_col_csv), "text/csv")},
        )
        assert res_coal.status_code == 200, res_coal.text
        assert res_coal.json()["imported_count"] == 1

        db = SessionLocal()
        try:
            saved = db.execute(select(Room).where(Room.room_number == "REG_COAL01")).scalar_one_or_none()
            assert saved is not None
            assert saved.block == "Block E"
        finally:
            db.close()

        # 2. JSON null room_number skipped (never literal "None"), empty string benches default to 24/2,
        #    and JSON row numbering starts at Row 1
        json_payload = json.dumps([
            {"room_number": None, "block": "Block F"},
            {"room_number": "REG_BLNK01", "block": "Block F", "floor": "2", "total_benches": "", "seats_per_bench": ""},
            {"room_number": "=REG_BAD01", "block": "Block F"},
        ]).encode("utf-8")
        res_json = client.post(
            "/api/v1/rooms/import",
            headers=root_headers,
            files={"file": ("rooms.json", io.BytesIO(json_payload), "application/json")},
        )
        assert res_json.status_code == 200, res_json.text
        jdata = res_json.json()
        assert jdata["imported_count"] == 1
        assert jdata["skipped_count"] == 2
        assert jdata["errors"][0].startswith("Row 1:")
        assert jdata["errors"][1].startswith("Row 3:")

        db = SessionLocal()
        try:
            none_room = db.execute(select(Room).where(Room.room_number == "None")).scalar_one_or_none()
            assert none_room is None
            blnk_room = db.execute(select(Room).where(Room.room_number == "REG_BLNK01")).scalar_one()
            assert blnk_room.total_benches == 24
            assert blnk_room.seats_per_bench == 2
            assert blnk_room.capacity == 48
            assert blnk_room.floor == "2nd Floor"
            assert len(db.execute(select(Bench).where(Bench.room_id == blnk_room.id)).scalars().all()) == 24
            assert len(
                db.execute(select(Seat).join(Bench, Bench.id == Seat.bench_id).where(Bench.room_id == blnk_room.id)).scalars().all()
            ) == 48
        finally:
            db.close()

        # 3. Case-insensitive (room_number, block) duplicate checks (DB + intra-batch)
        case_csv = (
            "room_number,block,floor,total_benches,seats_per_bench\n"
            "101,block a,1,10,2\n"
            "reg_case01,Block X,1,10,2\n"
            "REG_CASE01,block x,1,10,2\n"
        ).encode("utf-8")
        res_case = client.post(
            "/api/v1/rooms/import",
            headers=root_headers,
            files={"file": ("case_dup.csv", io.BytesIO(case_csv), "text/csv")},
        )
        assert res_case.status_code == 200, res_case.text
        cdata = res_case.json()
        assert cdata["imported_count"] == 1
        assert cdata["skipped_count"] == 2
    finally:
        _cleanup_rooms(test_rooms, root_headers)


def test_rooms_template_and_multi_format_export_with_rbac():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    stu_headers = {"Authorization": f"Bearer {_login('24F81A0501', 'gkce@1234')}"}
    inv_headers = {"Authorization": f"Bearer {_login('FAC-CSE-001', 'Faculty@123')}"}

    expected_tpl_headers = ["room_number", "block", "floor", "total_benches", "seats_per_bench", "status"]
    for fmt in ("csv", "json", "xlsx"):
        res = client.get(f"/api/v1/rooms/import/template?format={fmt}", headers=root_headers)
        assert res.status_code == 200
        if fmt == "csv":
            rows = list(csv.DictReader(io.StringIO(res.content.decode("utf-8"))))
            assert list(rows[0].keys()) == expected_tpl_headers
        elif fmt == "json":
            data = json.loads(res.content.decode("utf-8"))
            assert list(data[0].keys()) == expected_tpl_headers
        else:
            headers, rows = _read_xlsx(res.content)
            assert headers == expected_tpl_headers
            assert len(rows) >= 1

    expected_exp_headers = ["room_number", "block", "floor", "total_benches", "seats_per_bench", "capacity", "status"]
    for query, exp_fmt in (("", "xlsx"), ("?format=xlsx", "xlsx"), ("?format=csv", "csv"), ("?format=json", "json")):
        res = client.get(f"/api/v1/rooms/export{query}", headers=root_headers)
        assert res.status_code == 200
        assert res.headers.get("cache-control") == "no-store"
        assert res.headers.get("pragma") == "no-cache"
        assert res.headers.get("content-disposition") == f'attachment; filename="gkce_rooms_export.{exp_fmt}"'
        if exp_fmt == "xlsx":
            headers, rows = _read_xlsx(res.content)
            assert headers == expected_exp_headers
            assert any(r[0] == "101" for r in rows)
        elif exp_fmt == "csv":
            rows = list(csv.DictReader(io.StringIO(res.content.decode("utf-8"))))
            assert list(rows[0].keys()) == expected_exp_headers
            assert any(r["room_number"] == "101" for r in rows)
        else:
            data = json.loads(res.content.decode("utf-8"))
            assert list(data[0].keys()) == expected_exp_headers
            assert any(r["room_number"] == "101" for r in data)

    assert client.get("/api/v1/rooms/export?format=pdf", headers=root_headers).status_code == 422

    for url in ("/api/v1/rooms/import/template?format=csv", "/api/v1/rooms/export?format=xlsx"):
        assert client.get(url).status_code == 401
        assert client.get(url, headers=stu_headers).status_code == 403
        assert client.get(url, headers=inv_headers).status_code == 403


def test_multi_format_exports_and_exam_department_round_trip():
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    test_codes = ["REGDEPT01"]
    _cleanup_exams(test_codes, root_headers)

    try:
        # 1. Students & Invigilators support xlsx (default), csv, json without password leakage
        for endpoint, prefix, expected_cols in [
            (
                "/api/v1/students/export",
                "gkce_students_export",
                ["roll_number", "name", "department", "semester", "section", "academic_year", "email", "phone"],
            ),
            (
                "/api/v1/invigilators/export",
                "gkce_invigilators_export",
                ["faculty_id", "name", "department", "designation", "email", "phone", "subjects_handled"],
            ),
        ]:
            for fmt in ("xlsx", "csv", "json"):
                res = client.get(f"{endpoint}?format={fmt}", headers=root_headers)
                assert res.status_code == 200
                assert res.headers.get("cache-control") == "no-store"
                assert res.headers.get("content-disposition") == f'attachment; filename="{prefix}.{fmt}"'
                if fmt == "xlsx":
                    headers, rows = _read_xlsx(res.content)
                    assert headers == expected_cols
                    assert len(rows) > 0
                elif fmt == "csv":
                    rows = list(csv.DictReader(io.StringIO(res.content.decode("utf-8"))))
                    assert list(rows[0].keys()) == expected_cols
                    assert len(rows) > 0
                else:
                    data = json.loads(res.content.decode("utf-8"))
                    assert list(data[0].keys()) == expected_cols
                    assert len(data) > 0

        # 2. Import CSE,ECE-scoped exam -> export CSV/JSON/XLSX -> delete -> re-import CSV -> verify scoping preserved
        imp_csv = (
            "subject_code,subject_name,exam_date,session,exam_type,semester,department\n"
            "REGDEPT01,Department Scoped Exam,2026-12-28,FN,MID,5,\"CSE,ECE\"\n"
        ).encode("utf-8")
        res1 = client.post(
            "/api/v1/exams/import",
            headers=root_headers,
            files={"file": ("scoped.csv", io.BytesIO(imp_csv), "text/csv")},
        )
        assert res1.status_code == 200, res1.text
        orig_enrolled = res1.json()["exams"][0]["enrolled_students_count"]
        assert orig_enrolled == 80  # 48 CSE + 32 ECE in conftest (not all 160)

        exp_csv = client.get("/api/v1/exams/export?format=csv", headers=root_headers)
        assert exp_csv.status_code == 200
        csv_rows = list(csv.DictReader(io.StringIO(exp_csv.content.decode("utf-8"))))
        matching = [r for r in csv_rows if r["subject_code"] == "REGDEPT01"]
        assert len(matching) == 1
        assert matching[0]["department"] == "CSE,ECE"

        exp_json = client.get("/api/v1/exams/export?format=json", headers=root_headers)
        assert exp_json.status_code == 200
        json_rows = json.loads(exp_json.content.decode("utf-8"))
        assert any(r["subject_code"] == "REGDEPT01" and r["department"] == "CSE,ECE" for r in json_rows)

        _cleanup_exams(test_codes, root_headers)

        res2 = client.post(
            "/api/v1/exams/import",
            headers=root_headers,
            files={"file": ("reimport.csv", io.BytesIO(exp_csv.content), "text/csv")},
        )
        assert res2.status_code == 200, res2.text
        reimported = [e for e in res2.json()["exams"] if e["subject_code"] == "REGDEPT01"]
        assert len(reimported) == 1
        assert reimported[0]["enrolled_students_count"] == orig_enrolled
    finally:
        _cleanup_exams(test_codes, root_headers)


def test_formula_sanitization_hardening_ole2_xls_error_and_413_no_deprecation():
    # Leading whitespace and newlines before formula triggers are caught; + remains escaped
    for payload in ("=1+1", "  =CMD()", "\n=CMD()", "\nHello", "\tTAB", "\rCR", " +SUM(1,2)", "+91 98765 43210", " -1", " @CMD"):
        assert has_formula_prefix(payload) is True, f"Expected formula risk for {payload!r}"
        assert sanitize_csv_field(payload).startswith("'")

    for safe_val in ("", "Normal Name", "  Leading space text", "Hello\nWorld"):
        assert has_formula_prefix(safe_val) is False
        assert sanitize_csv_field(safe_val) == safe_val

    # raw_text_col_indices still preserves exact password strings including leading whitespace/newlines
    xlsx_bytes = build_xlsx_bytes(
        sheet_name="Creds",
        headers=["id", "temp_password"],
        rows=[["  =EVIL", "  =RawPass#1"]],
        raw_text_col_indices={1},
    )
    _, rows = _read_xlsx(xlsx_bytes)
    assert rows[0][0] == "'  =EVIL"
    assert rows[0][1] == "  =RawPass#1"

    # Binary OLE2 .xls without xlrd returns clear 400 error mentioning xlrd and .xlsx/.csv/.json
    root_headers = {"Authorization": f"Bearer {_login('root', 'gkce@1234')}"}
    ole2_bytes = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64
    res_ole = client.post(
        "/api/v1/rooms/import",
        headers=root_headers,
        files={"file": ("legacy.xls", io.BytesIO(ole2_bytes), "application/vnd.ms-excel")},
    )
    assert res_ole.status_code == 400
    detail = res_ole.json()["detail"].lower()
    assert "xlrd" in detail
    assert ".xlsx" in detail

    # Oversized upload returns 413 without DeprecationWarning
    oversized = b"a,b\n" + (b"X" * (settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024 + 64))
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", DeprecationWarning)
        res_413 = client.post(
            "/api/v1/rooms/import",
            headers=root_headers,
            files={"file": ("huge.csv", io.BytesIO(oversized), "text/csv")},
        )
    assert res_413.status_code == 413
    dep_msgs = [str(w.message) for w in caught if issubclass(w.category, DeprecationWarning)]
    assert not any("HTTP_413_REQUEST_ENTITY_TOO_LARGE" in m for m in dep_msgs)
