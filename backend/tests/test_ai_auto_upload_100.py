"""100 targeted test cases for Auto-Upload, Room Assignment, and Gemini Flash AI Import."""

import io
import json
import os
import sys
import zipfile
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.gemini_import import (
    DEFAULT_GEMINI_MODEL,
    GEMINI_FALLBACK_MODELS,
    _extract_docx_text,
    _normalize_ai_exams,
    _normalize_date_iso,
    _normalize_roll_numbers,
    _normalize_session_and_times,
    _parse_json_object,
    _verify_rolls_against_source,
    parse_exams_with_gemini,
)
from app.main import app

client = TestClient(app)


def _login_root() -> dict:
    res = client.post(
        "/api/v1/auth/login",
        json={"identifier": "root@gkce.edu.in", "password": "gkce@1234"},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _mock_gemini_client(responses):
    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.post.side_effect = responses
    return mock_client


# ---------------------------------------------------------------------------
# Group 1 (20 tests): Date normalization across formats
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "raw_date,expected",
    [
        ("2026-12-14", "2026-12-14"),
        ("2026/12/14", "2026-12-14"),
        ("2026.12.14", "2026-12-14"),
        ("14-12-2026", "2026-12-14"),
        ("14/12/2026", "2026-12-14"),
        ("14.12.2026", "2026-12-14"),
        ("1-1-2027", "2027-01-01"),
        ("09 Jan 2027", "2027-01-09"),
        ("9 January, 2027", "2027-01-09"),
        ("15 Feb 2026", "2026-02-15"),
        ("03 Mar 2026", "2026-03-03"),
        ("21st Apr 2026", "2026-04-21"),
        ("2nd May 2026", "2026-05-02"),
        ("3rd Jun 2026", "2026-06-03"),
        ("Jul 04, 2026", "2026-07-04"),
        ("August 15 2026", "2026-08-15"),
        ("05 Sept 2026", "2026-09-05"),
        ("Oct 31, 2026", "2026-10-31"),
        ("11 Nov 2026", "2026-11-11"),
        ("December 25, 2026", "2026-12-25"),
    ],
)
def test_01_date_normalization(raw_date, expected):
    assert _normalize_date_iso(raw_date) == expected


# ---------------------------------------------------------------------------
# Group 2 (15 tests): Session & timing normalization
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "raw_sess,raw_start,raw_end,exp_sess,exp_start,exp_end",
    [
        ("FN", "", "", "Morning (FN)", "10:00 AM", "01:00 PM"),
        ("AN", "", "", "Afternoon (AN)", "02:00 PM", "05:00 PM"),
        ("Morning (FN)", "", "", "Morning (FN)", "10:00 AM", "01:00 PM"),
        ("Afternoon (AN)", "", "", "Afternoon (AN)", "02:00 PM", "05:00 PM"),
        ("Forenoon", "", "", "Morning (FN)", "10:00 AM", "01:00 PM"),
        ("AM", "", "", "Morning (FN)", "10:00 AM", "01:00 PM"),
        ("PM", "", "", "Afternoon (AN)", "02:00 PM", "05:00 PM"),
        ("S1", "", "", "Morning (FN)", "10:00 AM", "01:00 PM"),
        ("S2", "", "", "Afternoon (AN)", "02:00 PM", "05:00 PM"),
        ("Session 1", "", "", "Morning (FN)", "10:00 AM", "01:00 PM"),
        ("Session 2", "", "", "Afternoon (AN)", "02:00 PM", "05:00 PM"),
        ("FN", "09:30 AM", "12:30 PM", "Morning (FN)", "09:30 AM", "12:30 PM"),
        ("AN", "01:30 PM", "04:30 PM", "Afternoon (AN)", "01:30 PM", "04:30 PM"),
        ("", "10:00 AM", "", "Morning (FN)", "10:00 AM", "01:00 PM"),
        ("", "02:00 PM", "", "Afternoon (AN)", "02:00 PM", "05:00 PM"),
    ],
)
def test_02_session_normalization(raw_sess, raw_start, raw_end, exp_sess, exp_start, exp_end):
    sess, st, et = _normalize_session_and_times(raw_sess, raw_start, raw_end)
    assert (sess, st, et) == (exp_sess, exp_start, exp_end)


# ---------------------------------------------------------------------------
# Group 3 (20 tests): Roll number parsing, deduping, and range expansion
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "raw_rolls,expected_count,first_roll,last_roll",
    [
        ("23F81A0501", 1, "23F81A0501", "23F81A0501"),
        ("23F81A0501, 23F81A0502", 2, "23F81A0501", "23F81A0502"),
        ("23f81a0502, 23F81A0501, 23F81A0501", 2, "23F81A0501", "23F81A0502"),
        ("23F81A0501;23F81A0502;23F81A0503", 3, "23F81A0501", "23F81A0503"),
        ("23F81A0501-23F81A0505", 5, "23F81A0501", "23F81A0505"),
        ("23F81A0501 - 23F81A0510", 10, "23F81A0501", "23F81A0510"),
        ("23F81A0501 TO 23F81A0508", 8, "23F81A0501", "23F81A0508"),
        ("23F81A0501 – 23F81A0504", 4, "23F81A0501", "23F81A0504"),
        ("23F81A0501 — 23F81A0506", 6, "23F81A0501", "23F81A0506"),
        ("23F81A0501-23F81A0503, 23F81A0505-23F81A0507", 6, "23F81A0501", "23F81A0507"),
        (["23F81A0403", "23F81A0401", "23F81A0402"], 3, "23F81A0401", "23F81A0403"),
        (["23F81A0401-23F81A0405", "23F81A0405"], 5, "23F81A0401", "23F81A0405"),
        ("24F81A0501-24F81A0520", 20, "24F81A0501", "24F81A0520"),
        ("24F81A0501 TO 24F81A0515", 15, "24F81A0501", "24F81A0515"),
        ("24F81A0401 24F81A0402 24F81A0403", 3, "24F81A0401", "24F81A0403"),
        ("24F85A0501-24F85A0505", 5, "24F85A0501", "24F85A0505"),
        ("24F81E0001-24F81E0010", 10, "24F81E0001", "24F81E0010"),
        ("22F81A0301-22F81A0312", 12, "22F81A0301", "22F81A0312"),
        ("23F81A0201-23F81A0209", 9, "23F81A0201", "23F81A0209"),
        ("23F81A0101-23F81A0130", 30, "23F81A0101", "23F81A0130"),
    ],
)
def test_03_roll_number_normalization(raw_rolls, expected_count, first_roll, last_roll):
    rolls = _normalize_roll_numbers(raw_rolls)
    assert len(rolls) == expected_count
    assert rolls[0] == first_roll
    assert rolls[-1] == last_roll


# ---------------------------------------------------------------------------
# Group 4 (10 tests): AI exam record normalization edge cases
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "dept_in,subdiv_in,sem_in,expected_dept,expected_subdiv,expected_sem",
    [
        ("CSE", "REGULAR", 6, "CSE", "REGULAR", 6),
        ("COMPUTER SCIENCE & ENGINEERING", "Supple", "6", "CSE", "SUPPLEMENTARY", 6),
        ("ELECTRONICS & COMMUNICATION ENGINEERING", "Supplementary", 4, "ECE", "SUPPLEMENTARY", 4),
        ("ELECTRICAL & ELECTRONICS ENGINEERING", "Backlog", 5, "EEE", "SUPPLEMENTARY", 5),
        ("MECHANICAL ENGINEERING", "Regular", 7, "MECH", "REGULAR", 7),
        ("CIVIL ENGINEERING", "", 3, "CIVIL", "REGULAR", 3),
        ("MBA", "Supply", 2, "MBA", "SUPPLEMENTARY", 2),
        ("CSE", "REGULAR", 99, "CSE", "REGULAR", 6),  # out-of-range defaults safely
        ("CSE", "REGULAR", "bad", "CSE", "REGULAR", 6),  # invalid int defaults safely
        ("", "REGULAR", 1, "GEN", "REGULAR", 1),
    ],
)
def test_04_normalize_ai_exams_variants(
    dept_in, subdiv_in, sem_in, expected_dept, expected_subdiv, expected_sem
):
    rows = [
        {
            "subject_code": "T101",
            "subject_name": "Test Subject",
            "exam_date": "14-12-2026",
            "department": dept_in,
            "exam_subdivision": subdiv_in,
            "semester": sem_in,
            "roll_numbers": "23F81A0501",
        }
    ]
    norm, warns, depts, total = _normalize_ai_exams(rows)
    assert len(norm) == 1
    assert warns == []
    assert norm[0]["department"] == expected_dept
    assert norm[0]["exam_subdivision"] == expected_subdiv
    assert norm[0]["semester"] == expected_sem
    assert norm[0]["exam_type"] == "SEM"
    assert norm[0]["rooms"] == "AUTO"
    assert norm[0]["auto_allocate"] == "true"
    assert total == 1
    assert depts == [expected_dept]


# ---------------------------------------------------------------------------
# Group 5 (10 tests): JSON extraction & source roll verification
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "raw_output",
    [
        '{"exams": []}',
        '```json\n{"exams": [{"subject_code": "CS1"}]}\n```',
        '```\n{"exams": [{"subject_code": "CS2"}]}\n```',
        'Here is the JSON:\n{"exams": [{"subject_code": "CS3"}]}\nDone!',
        '  \n {"is_valid_exam_document": false, "exams": []} \n ',
    ],
)
def test_05_parse_json_object_variants(raw_output):
    parsed = _parse_json_object(raw_output)
    assert isinstance(parsed, dict)
    assert "exams" in parsed


@pytest.mark.parametrize(
    "extracted_rolls,source_text,expect_ok",
    [
        ("23F81A0501,23F81A0502", "Rolls: 23F81A0501 23F81A0502", True),
        ("23F81A0501,23F81A0502", "Rolls: 23F81A0501 23F81A0502 23F81A0503", False),
        ("23F81A0501,23F81A0502,23F81A0599", "Rolls: 23F81A0501 23F81A0502", False),
        ("23F81A0501,23F81A0502,23F81A0503", "Range: 23F81A0501-23F81A0503", True),
        ("23F81A0501,23F81A0502,23F81A0503", "Range: 23F81A0501 TO 23F81A0503", True),
    ],
)
def test_06_verify_rolls_against_source(extracted_rolls, source_text, expect_ok):
    warns, ok = _verify_rolls_against_source([{"roll_numbers": extracted_rolls}], source_text)
    assert ok is expect_ok
    assert (len(warns) == 0) is expect_ok


# ---------------------------------------------------------------------------
# Group 6 (10 tests): Gemini Flash model fallback chain behavior
# ---------------------------------------------------------------------------
def test_07_default_model_is_flash_with_fallbacks():
    assert DEFAULT_GEMINI_MODEL == "gemini-2.5-flash"
    assert len(GEMINI_FALLBACK_MODELS) >= 3
    assert all("flash" in m for m in GEMINI_FALLBACK_MODELS)


@pytest.mark.parametrize("fail_status", [404, 429, 500, 502, 503, 504])
def test_08_flash_fallback_on_retryable_status(fail_status):
    r_fail = MagicMock(status_code=fail_status)
    r_ok = MagicMock(status_code=200)
    r_ok.json.return_value = {
        "output_text": json.dumps({
            "detected_format": "CSV",
            "exams": [{
                "subject_code": "CS701",
                "subject_name": "AI",
                "exam_date": "2026-12-20",
                "department": "CSE",
                "roll_numbers": "23F81A0501",
            }],
        })
    }
    uf = UploadFile(filename="sem.csv", file=io.BytesIO(b"CSE,AI,2026-12-20,23F81A0501"))
    with patch("app.core.gemini_import.httpx.Client", return_value=_mock_gemini_client([r_fail, r_ok])), patch(
        "app.core.gemini_import.time.sleep"
    ):
        res = parse_exams_with_gemini(uf, "fake-key")
    assert res["model"] == GEMINI_FALLBACK_MODELS[1]
    assert res["count"] == 1
    assert res["verified"] is True


@pytest.mark.parametrize("auth_status", [400, 401, 403])
def test_09_auth_errors_fail_fast_without_fallback(auth_status):
    r_auth = MagicMock(status_code=auth_status)
    r_auth.json.return_value = {"error": {"message": "API key invalid"}}
    mc = _mock_gemini_client([r_auth])
    uf = UploadFile(filename="sem.csv", file=io.BytesIO(b"CSE,AI,2026-12-20,23F81A0501"))
    with patch("app.core.gemini_import.httpx.Client", return_value=mc):
        with pytest.raises(HTTPException) as exc:
            parse_exams_with_gemini(uf, "bad-key")
    assert exc.value.status_code == 400
    assert mc.post.call_count == 1


# ---------------------------------------------------------------------------
# Group 7 (10 tests): Non-exam rejection, empty/corrupt files, and DOCX
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "payload",
    [
        {"is_valid_exam_document": False, "rejection_reason": "Study notes", "exams": []},
        {"is_valid_exam_document": False, "exams": []},
        {"is_valid_exam_document": True, "exams": []},
        {"exams": []},
    ],
)
def test_10_non_exam_documents_rejected_422(payload):
    r_ok = MagicMock(status_code=200)
    r_ok.json.return_value = {"output_text": json.dumps(payload)}
    uf = UploadFile(filename="notes.txt", file=io.BytesIO(b"Lecture notes chapter 1"))
    with patch("app.core.gemini_import.httpx.Client", return_value=_mock_gemini_client([r_ok])):
        with pytest.raises(HTTPException) as exc:
            parse_exams_with_gemini(uf, "fake-key")
    assert exc.value.status_code == 422


def test_11_all_flash_models_503_returns_502():
    resps = [MagicMock(status_code=503) for _ in GEMINI_FALLBACK_MODELS]
    uf = UploadFile(filename="sem.csv", file=io.BytesIO(b"CSE,AI,2026-12-20,23F81A0501"))
    with patch("app.core.gemini_import.httpx.Client", return_value=_mock_gemini_client(resps)), patch(
        "app.core.gemini_import.time.sleep"
    ):
        with pytest.raises(HTTPException) as exc:
            parse_exams_with_gemini(uf, "fake-key")
    assert exc.value.status_code == 502


def test_12_empty_file_rejected_400():
    uf = UploadFile(filename="empty.csv", file=io.BytesIO(b""))
    with pytest.raises(HTTPException) as exc:
        parse_exams_with_gemini(uf, "fake-key")
    assert exc.value.status_code == 400


def test_13_empty_pdf_rejected_400():
    uf = UploadFile(filename="empty.pdf", file=io.BytesIO(b""), headers={"content-type": "application/pdf"})
    with pytest.raises(HTTPException) as exc:
        parse_exams_with_gemini(uf, "fake-key")
    assert exc.value.status_code == 400


def test_14_empty_image_rejected_400():
    uf = UploadFile(filename="empty.png", file=io.BytesIO(b""), headers={"content-type": "image/png"})
    with pytest.raises(HTTPException) as exc:
        parse_exams_with_gemini(uf, "fake-key")
    assert exc.value.status_code == 400


def test_15_invalid_docx_rejected_400():
    with pytest.raises(HTTPException) as exc:
        _extract_docx_text(b"not a valid zip file")
    assert exc.value.status_code == 400


def test_16_valid_docx_extracts_table_and_header():
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    hdr = f'<?xml version="1.0"?><w:hdr {ns}><w:p><w:r><w:t>JNTUA HEADER</w:t></w:r></w:p></w:hdr>'
    doc = (
        f'<?xml version="1.0"?><w:document {ns}><w:body>'
        f'<w:tbl><w:tr><w:tc><w:p><w:r><w:t>CSE</w:t></w:r></w:p></w:tc>'
        f'<w:tc><w:p><w:r><w:t>23F81A0501</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
        f'</w:body></w:document>'
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/header1.xml", hdr)
        zf.writestr("word/document.xml", doc)
    text = _extract_docx_text(buf.getvalue())
    assert "JNTUA HEADER" in text
    assert "CSE\t23F81A0501" in text


# ---------------------------------------------------------------------------
# Group 8 (5 tests): Auto-upload + room suggestion + assign rooms API E2E
# ---------------------------------------------------------------------------
def test_17_auto_upload_validate_returns_room_suggestion():
    headers = _login_root()
    payload = {
        "exams": [
            {
                "subject_code": "ROOMSUGG-101",
                "subject_name": "Room Suggestion Test",
                "exam_date": "2026-12-29",
                "session": "Morning (FN)",
                "exam_type": "SEM",
                "exam_subdivision": "REGULAR",
                "semester": 6,
                "academic_year": "2026-2027",
                "department": "CSE",
                "roll_numbers": "99RS0001-99RS0005",
                "rooms": "AUTO",
                "auto_allocate": "true",
                "status": "SCHEDULED",
            }
        ]
    }
    res = client.post(
        "/api/v1/exams/import/validate?ai_parsed=true",
        headers=headers,
        files={"file": ("auto_room_gemini.json", json.dumps(payload).encode("utf-8"), "application/json")},
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["valid"] is True
    assert "room_suggestion" in data
    assert data["room_suggestion"]["rooms_needed_count"] >= 1
    assert data["room_suggestion"]["required_seats"] == 5
    assert data["room_suggestion"]["seats_per_bench"] == 1
    assert data["room_suggestion"]["is_sufficient"] is True


def test_18_auto_upload_assign_auto_rooms_and_cleanup():
    headers = _login_root()
    payload = {
        "exams": [
            {
                "subject_code": "AUTOROOM-102",
                "subject_name": "Auto Room Allocation Test",
                "exam_date": "2026-12-30",
                "session": "Morning (FN)",
                "exam_type": "SEM",
                "exam_subdivision": "REGULAR",
                "semester": 6,
                "academic_year": "2026-2027",
                "department": "CSE",
                "roll_numbers": "99AR0001-99AR0004",
                "rooms": "AUTO",
                "auto_allocate": "true",
                "status": "SCHEDULED",
            }
        ]
    }
    res = client.post(
        "/api/v1/exams/import?ai_parsed=true&auto_allocate=true",
        headers=headers,
        files={"file": ("auto_assign.json", json.dumps(payload).encode("utf-8"), "application/json")},
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["imported_count"] == 1
    assert data["total_students_allocated"] == 4
    assert data["rooms_utilized"] >= 1
    created_id = data["exams"][0]["id"]
    assert client.delete(f"/api/v1/exams/{created_id}", headers=headers).status_code == 200


def test_19_auto_upload_explicit_rooms_override_and_cleanup():
    headers = _login_root()
    rooms_res = client.get("/api/v1/rooms/", headers=headers)
    assert rooms_res.status_code == 200
    available = [r["room_number"] for r in rooms_res.json() if (r.get("status") or "").upper() == "AVAILABLE"]
    assert len(available) >= 1
    chosen_room = available[0]

    payload = {
        "exams": [
            {
                "subject_code": "EXPROOM-103",
                "subject_name": "Explicit Room Assign Test",
                "exam_date": "2026-12-31",
                "session": "Afternoon (AN)",
                "exam_type": "SEM",
                "exam_subdivision": "REGULAR",
                "semester": 6,
                "academic_year": "2026-2027",
                "department": "ECE",
                "roll_numbers": "99ER0001-99ER0003",
                "rooms": chosen_room,
                "auto_allocate": "true",
                "status": "SCHEDULED",
            }
        ]
    }
    res = client.post(
        f"/api/v1/exams/import?ai_parsed=true&auto_allocate=true&rooms={chosen_room}",
        headers=headers,
        files={"file": ("explicit_room.json", json.dumps(payload).encode("utf-8"), "application/json")},
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["imported_count"] == 1
    assert data["total_students_allocated"] == 3
    created_id = data["exams"][0]["id"]
    assert client.delete(f"/api/v1/exams/{created_id}", headers=headers).status_code == 200


def test_20_reupload_same_exam_marks_already_exists():
    headers = _login_root()
    payload = {
        "exams": [
            {
                "subject_code": "DUPCHK-104",
                "subject_name": "Duplicate Check Test",
                "exam_date": "2027-01-02",
                "session": "Morning (FN)",
                "exam_type": "SEM",
                "exam_subdivision": "REGULAR",
                "semester": 6,
                "academic_year": "2026-2027",
                "department": "CSE",
                "roll_numbers": "99DC0001-99DC0002",
                "rooms": "AUTO",
                "auto_allocate": "true",
                "status": "SCHEDULED",
            }
        ]
    }
    raw = json.dumps(payload).encode("utf-8")
    imp = client.post(
        "/api/v1/exams/import?ai_parsed=true&auto_allocate=false",
        headers=headers,
        files={"file": ("dup1.json", raw, "application/json")},
    )
    assert imp.status_code == 200, imp.text
    created_id = imp.json()["exams"][0]["id"]

    try:
        val2 = client.post(
            "/api/v1/exams/import/validate?ai_parsed=true",
            headers=headers,
            files={"file": ("dup2.json", raw, "application/json")},
        )
        assert val2.status_code == 200, val2.text
        vdata = val2.json()
        assert vdata["exam_previews"][0]["already_exists"] is True
        assert any("already uploaded" in w.lower() for w in vdata["warnings"])
    finally:
        assert client.delete(f"/api/v1/exams/{created_id}", headers=headers).status_code == 200


def test_21_ai_parse_endpoint_requires_auth():
    res = client.post(
        "/api/v1/exams/import/ai-parse",
        files={"file": ("sem.csv", b"CSE,AI,2026-12-20,23F81A0501", "text/csv")},
    )
    assert res.status_code in (401, 403)
