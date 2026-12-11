import io
import os
import sys

import openpyxl
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, f"Login failed for {identifier}: {res.text}"
    return res.json()["access_token"]


def _build_jntua_sem_xlsx() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "ExamCenterReference"

    ws["L3"] = "JAWAHARLAL NEHRU TECHNOLOGICAL UNIVERSITY ANANTAPUR\nANANTHAPURAMU - 515 002(A.P) - INDIA"
    ws["N5"] = "ExamCenter Enrollment"
    ws["I7"] = "B.Tech III Year II Semester (R23) Supplementary Examinations, December  2026"
    ws["I11"] = "Course: B Tech R23"

    # Block 1: EEE (5 students)
    ws["H14"] = "Branch : ELECTRICAL & ELECTRONICS ENGINEERING"
    ws["H17"] = "Subject : Switchgear and Protection"
    ws["J19"] = "Exam Date & Time : 09.12.2026 10:00 AM"
    ws["S19"] = "Total Students: 5"
    ws["H22"] = "College : GKCE-SULLURPET"
    ws["K25"], ws["M25"], ws["O25"], ws["T25"] = "24F85A0202", "24F85A0203", "24F85A0208", "24F85A0217"
    ws["K28"] = "24F85A0220"

    # Block 2: ECE (5 students)
    ws["H33"] = "Branch : ELECTRONICS & COMMUNICATION ENGINEERING"
    ws["H36"] = "Subject : Embedded systems & IOT"
    ws["J38"] = "Exam Date & Time : 09.12.2026 10:00 AM"
    ws["S38"] = "Total Students: 5"
    ws["H41"] = "College : GKCE-SULLURPET"
    ws["K44"], ws["M44"], ws["O44"], ws["T44"] = "23F81A0414", "24F85A0405", "24F85A0410", "24F85A0412"
    ws["K47"] = "24F85A0420"

    # Block 3: MECH (8 students)
    ws["H52"] = "Branch : MECHANICAL ENGINEERING"
    ws["H55"] = "Subject : Smart Materials"
    ws["J57"] = "Exam Date & Time : 09.12.2026 10:00 AM"
    ws["S57"] = "Total Students: 8"
    ws["H60"] = "College : GKCE-SULLURPET"
    ws["K63"], ws["M63"], ws["O63"], ws["T63"] = "23F81A0302", "24F85A0302", "24F85A0304", "24F85A0307"
    ws["K66"], ws["M66"], ws["O66"], ws["T66"] = "24F85A0317", "24F85A0323", "24F85A0326", "24F85A0336"

    # Block 4: CSE (7 students)
    ws["H71"] = "Branch : COMPUTER SCIENCE & ENGINEERING"
    ws["H74"] = "Subject : Software Testing Methodologies"
    ws["J76"] = "Exam Date & Time : 09.12.2026 10:00 AM"
    ws["S76"] = "Total Students: 7"
    ws["H79"] = "College : GKCE-SULLURPET"
    ws["K82"], ws["M82"], ws["O82"], ws["T82"] = "23F81A0533", "23F81A0539", "23F81A0544", "23F81A0550"
    ws["K85"], ws["M85"], ws["O85"] = "24F85A0504", "24F85A0513", "24F85A0519"

    # Merge some cells just like the real JNTUA report
    ws.merge_cells("L3:V3")
    ws.merge_cells("N5:T5")
    ws.merge_cells("H14:W14")
    ws.merge_cells("K25:L25")
    ws.merge_cells("O25:S25")

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


def test_jntua_sem_excel_validate_and_auto_allocate():
    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}
    xlsx_bytes = _build_jntua_sem_xlsx()

    # 1. Preflight validate
    val_res = client.post(
        "/api/v1/exams/import/validate",
        headers=headers,
        files={"file": ("ExamCenterReference.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert val_res.status_code == 200, val_res.text
    val_data = val_res.json()
    assert val_data["valid"] is True, val_data
    assert val_data["total_records"] == 4
    assert val_data["row_errors"] == []

    # 2. Import & auto-allocate
    imp_res = client.post(
        "/api/v1/exams/import",
        headers=headers,
        files={"file": ("ExamCenterReference.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert imp_res.status_code == 200, imp_res.text
    imp_data = imp_res.json()

    assert imp_data["imported_count"] == 4, imp_data
    assert imp_data["skipped_count"] == 0, imp_data
    assert imp_data["errors"] == [], imp_data
    assert imp_data["auto_allocated_exams_count"] == 4, imp_data
    assert imp_data["total_students_allocated"] == 25, imp_data

    for ex in imp_data["exams"]:
        assert ex["exam_type"] == "SEM"
        assert ex["exam_subdivision"] == "SUPPLEMENTARY"
        assert ex["semester"] == 6
        assert ex["exam_date"] == "2026-12-09"
        assert ex["session"] == "Morning (FN)"
        assert ex["allocated_students_count"] == ex["enrolled_students_count"]

    # 3. Re-uploading the same JNTUA Excel should also validate & auto-allocate cleanly (upsert)
    val_res2 = client.post(
        "/api/v1/exams/import/validate",
        headers=headers,
        files={"file": ("ExamCenterReference.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert val_res2.status_code == 200, val_res2.text
    assert val_res2.json()["valid"] is True, val_res2.json()
    assert val_res2.json()["row_errors"] == []

    imp_res2 = client.post(
        "/api/v1/exams/import",
        headers=headers,
        files={"file": ("ExamCenterReference.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert imp_res2.status_code == 200, imp_res2.text
    imp_data2 = imp_res2.json()
    assert imp_data2["imported_count"] == 4, imp_data2
    assert imp_data2["errors"] == [], imp_data2
    assert imp_data2["auto_allocated_exams_count"] == 4, imp_data2
    assert imp_data2["total_students_allocated"] == 25, imp_data2

    # Cleanup created exams so test DB stays clean
    for ex in imp_data["exams"]:
        client.delete(f"/api/v1/exams/{ex['id']}", headers=headers)
