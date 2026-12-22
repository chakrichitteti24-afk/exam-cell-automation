import io
import os
import sys
import zlib
from unittest.mock import patch

from fastapi import UploadFile
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.gemini_import import parse_exams_with_gemini
from app.core.jntua_pdf import is_jntua_exam_center_pdf, parse_jntua_exam_center_pdf
from app.main import app

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def _build_pdf_with_lines(lines: list[str]) -> bytes:
    """Build a minimal valid PDF-1.4 with a FlateDecode-compressed text stream."""
    escaped_lines = []
    for ln in lines:
        esc = ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        escaped_lines.append(f"({esc}) Tj T*")
    stream_body = ("BT /F1 10 Tf 50 750 Td 14 TL " + " ".join(escaped_lines) + " ET").encode("latin-1")
    compressed = zlib.compress(stream_body)

    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n",
        f"4 0 obj\n<< /Length {len(compressed)} /Filter /FlateDecode >>\nstream\n".encode("ascii")
        + compressed
        + b"\nendstream\nendobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


def test_jntua_pdf_parse_and_validate_without_api_key():
    lines = [
        "JAWAHARLAL NEHRU TECHNOLOGICAL UNIVERSITY ANANTAPUR",
        "ExamCenter Enrollment",
        "M.Tech III Semester (R25) Regular Examinations, December 2026",
        "Branch : COMPUTER SCIENCE AND ENGINEERING",
        "Subject : IoT and its Applications",
        "Exam Date & Time : 23.12.2026 10:00 AM",
        "Total Students: 3",
        "College : GKCE-SULLURPET",
        "25F81D5801 25F81D5802 25F81D5803",
        "Branch : POWER ELECTRONICS",
        "Subject : Advanced Drives",
        "Exam Date & Time : 24.12.2026 02:00 PM",
        "Total Students: 2",
        "25F81D4301 25F81D4302",
    ]
    pdf_bytes = _build_pdf_with_lines(lines)

    assert is_jntua_exam_center_pdf(pdf_bytes) is True
    df, dept_names = parse_jntua_exam_center_pdf(pdf_bytes)
    assert len(df) == 2
    assert set(dept_names.keys()) == {"CSE", "PE"}
    assert int(df.iloc[0]["semester"]) == 3
    assert df.iloc[0]["exam_subdivision"] == "REGULAR"
    assert df.iloc[0]["session"] == "Morning (FN)"
    assert df.iloc[1]["session"] == "Afternoon (AN)"
    assert df.iloc[0]["roll_numbers"] == "25F81D5801,25F81D5802,25F81D5803"
    assert df.iloc[1]["roll_numbers"] == "25F81D4301,25F81D4302"

    # 1. Validate endpoint accepts PDF directly without any Gemini API key
    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}
    val_res = client.post(
        "/api/v1/exams/import/validate",
        headers=headers,
        files={"file": ("ExamCenterReference.pdf", pdf_bytes, "application/pdf")},
    )
    assert val_res.status_code == 200, val_res.text
    val_data = val_res.json()
    assert val_data["valid"] is True, val_data
    assert val_data["total_records"] == 2
    assert val_data["total_students_enrolled"] == 5
    assert val_data["exam_previews"][0]["roll_from"] == "25F81D5801"
    assert val_data["exam_previews"][0]["roll_to"] == "25F81D5803"

    # 2. Gemini fast-path must NOT call external network for readable JNTUA PDFs
    up = UploadFile(
        filename="ExamCenterReference.pdf",
        file=io.BytesIO(pdf_bytes),
        headers={"content-type": "application/pdf"},
    )
    with patch("app.core.gemini_import.httpx.Client") as mock_http:
        ai_res = parse_exams_with_gemini(up, "any-key")
        mock_http.assert_not_called()
    assert ai_res["model"] == "exact-jntua-pdf-parser"
    assert ai_res["count"] == 2
    assert ai_res["total_students"] == 5
    assert ai_res["verified"] is True


def test_study_material_pdf_is_rejected():
    material_pdf = _build_pdf_with_lines([
        "UNIT 1: Introduction to Operating Systems",
        "Chapter 2: Process Scheduling Algorithms",
        "Lecture Notes for B.Tech Students",
        "Definition: A process is a program in execution.",
    ])
    assert is_jntua_exam_center_pdf(material_pdf) is False

    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}
    res = client.post(
        "/api/v1/exams/import/validate",
        headers=headers,
        files={"file": ("os_unit1_notes.pdf", material_pdf, "application/pdf")},
    )
    assert res.status_code == 422, res.text
    assert "JNTUA" in res.json()["detail"] or "exam" in res.json()["detail"].lower()

