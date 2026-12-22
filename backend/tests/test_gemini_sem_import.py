import io
import json
import os
import sys
import zipfile
from unittest.mock import MagicMock, patch

from fastapi import UploadFile
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.gemini_import import (
    _extract_docx_text,
    _normalize_ai_exams,
    parse_exams_with_gemini,
)
from app.main import app

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, f"Login failed for {identifier}: {res.text}"
    return res.json()["access_token"]


def _build_minimal_docx(paragraphs, table_rows) -> bytes:
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    p_xml = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    tr_xml = ""
    for row in table_rows:
        tc_xml = "".join(
            f"<w:tc><w:p><w:r><w:t>{cell}</w:t></w:r></w:p></w:tc>" for cell in row
        )
        tr_xml += f"<w:tr>{tc_xml}</w:tr>"
    tbl_xml = f"<w:tbl>{tr_xml}</w:tbl>" if tr_xml else ""
    doc_xml = f'<?xml version="1.0" encoding="UTF-8"?><w:document {ns}><w:body>{p_xml}{tbl_xml}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/document.xml", doc_xml.encode("utf-8"))
    return buf.getvalue()


def test_normalize_ai_exams_precision():
    raw_exams = [
        {
            "subject_code": "",
            "subject_name": "Compiler Design",
            "exam_date": "14.12.2026",
            "session": "PM",
            "exam_subdivision": "Supple",
            "semester": "6",
            "department": "COMPUTER SCIENCE & ENGINEERING",
            "roll_numbers": "23f81a0502, 23F81A0501; 23F81A0501  23F81A0503",
        },
        {
            "subject_code": "EC601",
            "subject_name": "VLSI Design",
            "exam_date": "15-12-2026",
            "start_time": "10:00 AM",
            "department": "ELECTRONICS & COMMUNICATION ENGINEERING",
            "roll_numbers": ["23F81A0402", "23F81A0401"],
        },
        {
            "subject_code": "EC601",
            "subject_name": "VLSI Design Duplicate Code",
            "exam_date": "2026-12-16",
            "department": "ECE",
            "roll_numbers": "",
        },
        {
            "subject_code": "",
            "subject_name": "Missing Date Should Skip",
            "exam_date": "",
        },
    ]

    normalized, warnings, depts, total_students = _normalize_ai_exams(raw_exams)
    assert len(normalized) == 3
    assert len(warnings) == 1
    assert "missing an exam date" in warnings[0]
    assert depts == ["CSE", "ECE"]
    assert total_students == 5

    e1, e2, e3 = normalized
    assert e1["exam_date"] == "2026-12-14"
    assert e1["session"] == "Afternoon (AN)"
    assert e1["start_time"] == "02:00 PM"
    assert e1["end_time"] == "05:00 PM"
    assert e1["exam_type"] == "SEM"
    assert e1["exam_subdivision"] == "SUPPLEMENTARY"
    assert e1["department"] == "CSE"
    assert e1["academic_year"] == "2026-2027"
    assert e1["roll_numbers"] == "23F81A0501,23F81A0502,23F81A0503"
    assert e1["rooms"] == "AUTO"
    assert e1["auto_allocate"] == "true"

    assert e2["exam_date"] == "2026-12-15"
    assert e2["session"] == "Morning (FN)"
    assert e2["department"] == "ECE"
    assert e2["roll_numbers"] == "23F81A0401,23F81A0402"

    assert e3["subject_code"] == "EC601-2"


def test_extract_docx_text():
    raw = _build_minimal_docx(
        ["B.Tech III Year II Sem Supplementary"],
        [["CSE", "Compiler Design", "14-12-2026", "23F81A0501, 23F81A0502"]],
    )
    txt = _extract_docx_text(raw)
    assert "B.Tech III Year II Sem Supplementary" in txt
    assert "CSE\tCompiler Design\t14-12-2026\t23F81A0501, 23F81A0502" in txt


def test_parse_exams_with_gemini_image_and_docx():
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "output_text": json.dumps({
            "detected_format": "Scanned Timetable Image",
            "exams": [
                {
                    "subject_code": "AI601TEST",
                    "subject_name": "Deep Learning",
                    "exam_date": "18/12/2026",
                    "session": "FN",
                    "department": "CSE",
                    "semester": 6,
                    "exam_subdivision": "REGULAR",
                    "roll_numbers": "23F81A0510, 23F81A0511",
                }
            ],
        })
    }

    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.post.return_value = mock_resp

    png_upload = UploadFile(
        filename="schedule.png",
        file=io.BytesIO(b"\x89PNG\r\n\x1a\nfakeimage"),
        headers={"content-type": "image/png"},
    )

    with patch("app.core.gemini_import.httpx.Client", return_value=mock_client):
        result = parse_exams_with_gemini(png_upload, "fake-key")

    sent_json = mock_client.post.call_args.kwargs["json"]
    assert sent_json["input"][0]["type"] == "image"
    assert sent_json["input"][0]["mime_type"] == "image/png"
    assert result["detected_format"] == "Scanned Timetable Image"
    assert result["count"] == 1
    assert result["total_students"] == 2
    assert result["departments"] == ["CSE"]
    assert result["exams"][0]["exam_date"] == "2026-12-18"
    assert result["exams"][0]["session"] == "Morning (FN)"


def test_ai_parsed_import_validate_and_auto_allocate():
    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}

    payload = {
        "exams": [
            {
                "subject_code": "AITEST-SEM-01",
                "subject_name": "AI Parsed Test Subject",
                "exam_date": "2026-12-22",
                "session": "Morning (FN)",
                "start_time": "10:00 AM",
                "end_time": "01:00 PM",
                "exam_type": "SEM",
                "exam_subdivision": "SUPPLEMENTARY",
                "semester": 6,
                "academic_year": "2026-2027",
                "department": "AITESTDEPT",
                "roll_numbers": "99AI0001-99AI0003",
                "rooms": "AUTO",
                "auto_allocate": "true",
                "status": "SCHEDULED",
            }
        ]
    }
    raw_bytes = json.dumps(payload).encode("utf-8")

    # 1. Validate with ai_parsed=true should pass without blocking unknown dept/rolls
    val_res = client.post(
        "/api/v1/exams/import/validate?ai_parsed=true",
        headers=headers,
        files={"file": ("schedule_gemini.json", raw_bytes, "application/json")},
    )
    assert val_res.status_code == 200, val_res.text
    val_data = val_res.json()
    assert val_data["valid"] is True, val_data
    assert val_data["row_errors"] == []

    # 2. Import with ai_parsed=true should auto-create dept & students and auto-allocate
    imp_res = client.post(
        "/api/v1/exams/import?ai_parsed=true",
        headers=headers,
        files={"file": ("schedule_gemini.json", raw_bytes, "application/json")},
    )
    assert imp_res.status_code == 200, imp_res.text
    imp_data = imp_res.json()
    assert imp_data["imported_count"] == 1, imp_data
    assert imp_data["skipped_count"] == 0, imp_data
    assert imp_data["auto_allocated_exams_count"] == 1, imp_data
    assert imp_data["total_students_allocated"] == 3, imp_data

    # Clean up created exam
    created_id = imp_data["exams"][0]["id"]
    del_res = client.delete(f"/api/v1/exams/{created_id}", headers=headers)
    assert del_res.status_code == 200, del_res.text


def test_ai_fetching_precision_helpers():
    from app.core.gemini_import import (
        _normalize_date_iso,
        _normalize_roll_numbers,
        _parse_json_object,
        _verify_rolls_against_source,
    )

    # Month-name dates
    assert _normalize_date_iso("09 Dec 2026") == "2026-12-09"
    assert _normalize_date_iso("December 14, 2026") == "2026-12-14"

    # Roll range expansion including "TO" and hyphens
    expanded = _normalize_roll_numbers("23F81A0501 TO 23F81A0503, 23F81A0505-23F81A0506")
    assert expanded == [
        "23F81A0501",
        "23F81A0502",
        "23F81A0503",
        "23F81A0505",
        "23F81A0506",
    ]

    # Markdown-fenced JSON extraction
    parsed = _parse_json_object('Here is the result:\n```json\n{"exams": [{"subject_code": "CS101"}]}\n```')
    assert parsed["exams"][0]["subject_code"] == "CS101"

    # Source roll verification catches missed roll numbers
    warns, ok = _verify_rolls_against_source(
        [{"roll_numbers": "23F81A0501,23F81A0502"}],
        "Students: 23F81A0501 23F81A0502 23F81A0503",
    )
    assert ok is False
    assert any("23F81A0503" in w for w in warns)

    warns_ok, ok_clean = _verify_rolls_against_source(
        [{"roll_numbers": "23F81A0501,23F81A0502"}],
        "Students: 23F81A0501 23F81A0502",
    )
    assert ok_clean is True
    assert warns_ok == []


def test_parse_exams_with_gemini_retries_on_transient_503():
    fail_resp = MagicMock()
    fail_resp.status_code = 503

    ok_resp = MagicMock()
    ok_resp.status_code = 200
    ok_resp.json.return_value = {
        "output_text": '```json\n{"detected_format":"CSV","exams":[{"subject_code":"CS701","subject_name":"AI","exam_date":"2026-12-20","department":"CSE","roll_numbers":"23F81A0501"}]}\n```'
    }

    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.post.side_effect = [fail_resp, ok_resp]

    csv_upload = UploadFile(
        filename="sem.csv",
        file=io.BytesIO(b"CSE,AI,2026-12-20,23F81A0501"),
        headers={"content-type": "text/csv"},
    )

    with patch("app.core.gemini_import.httpx.Client", return_value=mock_client), patch(
        "app.core.gemini_import.time.sleep"
    ):
        result = parse_exams_with_gemini(csv_upload, "fake-key")

    assert mock_client.post.call_count == 2
    assert result["verified"] is True
    assert result["count"] == 1
    assert result["exams"][0]["roll_numbers"] == "23F81A0501"

