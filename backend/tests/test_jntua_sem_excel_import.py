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
    assert any("Already uploaded" in w for w in val_res2.json()["warnings"]), val_res2.json()["warnings"]
    assert all(p.get("already_exists") is True for p in val_res2.json()["exam_previews"]), val_res2.json()["exam_previews"]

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


def test_jntua_sem_end_to_end_flow():
    """End-to-end test: JNTUA ExamCenterReference SEM upload -> seating -> door notice -> launch -> attendance -> re-upload."""
    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}
    xlsx_bytes = _build_jntua_sem_xlsx()

    # 1. Import & Auto-Allocate
    imp_res = client.post(
        "/api/v1/exams/import",
        headers=headers,
        files={"file": ("ExamCenterReference.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert imp_res.status_code == 200, imp_res.text
    imp_data = imp_res.json()
    assert imp_data["imported_count"] == 4, imp_data
    assert imp_data["total_students_allocated"] == 25, imp_data
    assert imp_data["errors"] == [], imp_data

    created_exams = imp_data["exams"]
    created_exam_ids = [ex["id"] for ex in created_exams]

    try:
        sample_exam_id = created_exam_ids[0]

        # 2. Verify Allocation Summary scoped to the SEM session
        sum_res = client.get(f"/api/v1/allocation/summary?exam_id={sample_exam_id}", headers=headers)
        assert sum_res.status_code == 200, sum_res.text
        sum_data = sum_res.json()
        assert sum_data["total_students_allocated"] == 25, sum_data
        assert sum_data["total_students_enrolled"] == 25, sum_data
        assert sum_data["branch_mixing_compliance_percent"] == 100.0, sum_data
        room_occupancy = sum_data.get("room_occupancy", {})
        assert len(room_occupancy) >= 1, f"Expected at least 1 utilized room, got {room_occupancy}"

        utilized_room_ids = [int(rid_str) for rid_str in room_occupancy.keys()]

        # 3. Verify Room Seating Matrix (SEM policy: 1 student per bench, Seat 02 vacant)
        seen_rolls = set()
        sample_room_id = utilized_room_ids[0]
        sample_student_id = None

        for rm_id in utilized_room_ids:
            grid_res = client.get(f"/api/v1/allocation/room/{rm_id}/exam/{sample_exam_id}", headers=headers)
            assert grid_res.status_code == 200, grid_res.text
            grid = grid_res.json()
            assert grid["seats_per_bench"] == 1, f"Expected SEM seats_per_bench=1, got {grid}"

            for bench in grid.get("benches", []):
                assert bench.get("is_sem_single_seater") is True, bench
                assert bench.get("seat2") is None, f"SEM bench Seat 02 must be vacant, got {bench.get('seat2')}"
                s1 = bench.get("seat1")
                if s1:
                    roll = s1.get("roll_number")
                    if roll:
                        assert roll not in seen_rolls, f"Duplicate roll {roll} in seating!"
                        seen_rolls.add(roll)
                    if sample_student_id is None and s1.get("exam_id") == sample_exam_id and s1.get("student_id"):
                        sample_student_id = s1["student_id"]

        assert len(seen_rolls) == 25, f"Expected 25 unique seated students, got {len(seen_rolls)}: {seen_rolls}"

        # 4. Verify Door Notice Report
        dn_res = client.get(
            f"/api/v1/allocation/reports/door-notice/{sample_room_id}/exam/{sample_exam_id}",
            headers=headers,
        )
        assert dn_res.status_code == 200, dn_res.text
        dn_data = dn_res.json()
        assert dn_data["room_number"], dn_data

        # 5. Launch SEM Examination Session
        launch_res = client.post(
            "/api/v1/exams/launch",
            headers=headers,
            json={"exam_ids": created_exam_ids, "exam_type": "SEM"},
        )
        assert launch_res.status_code == 200, launch_res.text
        launch_data = launch_res.json()
        assert len(launch_data["launched_exams"]) == 4, launch_data
        for lex in launch_data["launched_exams"]:
            assert lex["status"] == "ACTIVE", lex

        # 6. Mark Attendance in a room
        if sample_student_id is not None:
            att_mark = client.post(
                "/api/v1/attendance/mark",
                headers=headers,
                json={
                    "exam_id": sample_exam_id,
                    "room_id": sample_room_id,
                    "student_id": sample_student_id,
                    "status": "PRESENT",
                },
            )
            assert att_mark.status_code == 200, att_mark.text

            att_get = client.get(
                f"/api/v1/attendance/exam/{sample_exam_id}/room/{sample_room_id}",
                headers=headers,
            )
            assert att_get.status_code == 200, att_get.text

        # 7. Re-upload the same JNTUA Excel (must reuse rooms cleanly without self-conflict)
        reimp_res = client.post(
            "/api/v1/exams/import",
            headers=headers,
            files={"file": ("ExamCenterReference.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert reimp_res.status_code == 200, reimp_res.text
        reimp_data = reimp_res.json()
        assert reimp_data["imported_count"] == 4, reimp_data
        assert reimp_data["total_students_allocated"] == 25, reimp_data
        assert reimp_data["rooms_utilized"] == imp_data["rooms_utilized"], (
            f"Expected re-upload to reuse same number of rooms ({imp_data['rooms_utilized']}), got {reimp_data['rooms_utilized']}"
        )
        assert reimp_data["allocation_warnings"] == [], reimp_data
    finally:
        for eid in created_exam_ids:
            client.delete(f"/api/v1/exams/{eid}", headers=headers)


def test_jntua_exact_workbook_parser_regressions():
    """Regression test for exact JNTUA ExamCenterReference format, same-row metadata, AIDS mapping, and error handling."""
    import pytest
    from app.core.jntua_excel import (
        _map_branch_to_code,
        is_jntua_exam_center_xlsx,
        parse_jntua_exam_center_xlsx,
    )

    xlsx_bytes = _build_jntua_sem_xlsx()
    assert is_jntua_exam_center_xlsx(xlsx_bytes) is True

    df, dept_full_names = parse_jntua_exam_center_xlsx(xlsx_bytes)
    assert len(df) == 4
    assert set(dept_full_names.keys()) == {"EEE", "ECE", "MECH", "CSE"}

    expected_blocks = [
        (
            "EEE",
            "Switchgear and Protection",
            ["24F85A0202", "24F85A0203", "24F85A0208", "24F85A0217", "24F85A0220"],
        ),
        (
            "ECE",
            "Embedded systems & IOT",
            ["23F81A0414", "24F85A0405", "24F85A0410", "24F85A0412", "24F85A0420"],
        ),
        (
            "MECH",
            "Smart Materials",
            [
                "23F81A0302",
                "24F85A0302",
                "24F85A0304",
                "24F85A0307",
                "24F85A0317",
                "24F85A0323",
                "24F85A0326",
                "24F85A0336",
            ],
        ),
        (
            "CSE",
            "Software Testing Methodologies",
            [
                "23F81A0533",
                "23F81A0539",
                "23F81A0544",
                "23F81A0550",
                "24F85A0504",
                "24F85A0513",
                "24F85A0519",
            ],
        ),
    ]

    total_rolls = 0
    for idx, (dept, subj, rolls) in enumerate(expected_blocks):
        row = df.iloc[idx]
        assert row["department"] == dept
        assert row["subject_name"] == subj
        assert row["exam_type"] == "SEM"
        assert row["exam_subdivision"] == "SUPPLEMENTARY"
        assert int(row["semester"]) == 6
        assert row["exam_date"] == "2026-12-09"
        assert row["session"] == "Morning (FN)"
        assert row["start_time"] == "10:00 AM"
        assert row["end_time"] == "01:00 PM"
        parsed_rolls = row["roll_numbers"].split(",")
        assert parsed_rolls == sorted(rolls)
        total_rolls += len(parsed_rolls)
    assert total_rolls == 25

    # AIDS must not be shadowed by "DATA SCIENCE" -> "CSD"
    assert _map_branch_to_code("ARTIFICIAL INTELLIGENCE & DATA SCIENCE") == "AIDS"
    assert _map_branch_to_code("Artificial Intelligence and Data Science") == "AIDS"
    assert _map_branch_to_code("CSE (DS)") == "CSD"

    # Detection must accept optional whitespace before colon (no space before ':')
    wb_nospace = openpyxl.Workbook()
    ws_ns = wb_nospace.active
    ws_ns.title = "Sheet1"
    ws_ns.append(["Branch: CSE", "Subject: Software Testing Methodologies"])
    ws_ns.append(["Exam Date & Time: 09.12.2026 10:00 AM", "Total Students: 1"])
    ws_ns.append(["23F81A0533"])
    buf_ns = io.BytesIO()
    wb_nospace.save(buf_ns)
    ns_bytes = buf_ns.getvalue()
    assert is_jntua_exam_center_xlsx(ns_bytes) is True
    df_ns, _ = parse_jntua_exam_center_xlsx(ns_bytes)
    assert len(df_ns) == 1
    assert df_ns.iloc[0]["department"] == "CSE"
    assert df_ns.iloc[0]["subject_name"] == "Software Testing Methodologies"

    # Same-row Total Students mismatch must raise ValueError
    wb_mismatch = openpyxl.Workbook()
    ws_mm = wb_mismatch.active
    ws_mm.title = "ExamCenterReference"
    ws_mm.append(["Branch : ELECTRICAL & ELECTRONICS ENGINEERING"])
    ws_mm.append(["Subject : Switchgear and Protection"])
    ws_mm.append(["Exam Date & Time : 09.12.2026 10:00 AM", "Total Students: 9"])
    ws_mm.append(["24F85A0202", "24F85A0203"])
    buf_mm = io.BytesIO()
    wb_mismatch.save(buf_mm)
    with pytest.raises(ValueError, match="Roll count mismatch"):
        parse_jntua_exam_center_xlsx(buf_mm.getvalue())

    # Missing Exam Date & Time must raise ValueError instead of silently dropping block
    wb_nodate = openpyxl.Workbook()
    ws_nd = wb_nodate.active
    ws_nd.title = "ExamCenterReference"
    ws_nd.append(["Branch : CSE"])
    ws_nd.append(["Subject : Software Testing Methodologies"])
    ws_nd.append(["23F81A0533"])
    buf_nd = io.BytesIO()
    wb_nodate.save(buf_nd)
    with pytest.raises(ValueError, match="Missing 'Exam Date & Time'"):
        parse_jntua_exam_center_xlsx(buf_nd.getvalue())


def test_jntua_mtech_semester_only_and_multi_subject_branch():
    """Verify M.Tech III Semester Regular workbook (no 'Year' in title, 2 subjects under DECS) parses all 31 students."""
    from app.core.jntua_excel import is_jntua_exam_center_xlsx, parse_jntua_exam_center_xlsx

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "ExamCenterReference"
    ws["L3"] = "JAWAHARLAL NEHRU TECHNOLOGICAL UNIVERSITY ANANTAPUR\nANANTHAPURAMU - 515 002(A.P) - INDIA"
    ws["N5"] = "ExamCenter Enrollment"
    ws["I7"] = "M.Tech III  Semester (R25)  Regular Examinations, December  2026"
    ws["I11"] = "Course: M Tech R25"

    # CSE: 18 students
    ws["H14"] = "Branch : COMPUTER SCIENCE AND ENGINEERING"
    ws["H17"] = "Subject : IoT and its Applications"
    ws["J19"] = "Exam Date & Time : 23.12.2026 10:00 AM"
    ws["S19"] = "Total Students: 18"
    ws["H22"] = "College : GKCE-SULLURPET"
    cse_rolls = [f"25F81D58{i:02d}" for i in range(1, 19)]
    for row_idx in range(0, len(cse_rolls), 4):
        chunk = cse_rolls[row_idx : row_idx + 4]
        for c_off, roll in enumerate(chunk):
            ws.cell(row=25 + row_idx, column=11 + c_off * 2, value=roll)

    # DECS: 2 subjects under ONE Branch header (4 + 1)
    ws["H42"] = "Branch : DIGITAL ELECTRONICS & COMMUNICATION SYSTEMS"
    ws["H45"] = "Subject : Cloud Computing"
    ws["J47"] = "Exam Date & Time : 23.12.2026 10:00 AM"
    ws["S47"] = "Total Students: 4"
    ws["H50"] = "College : GKCE-SULLURPET"
    ws["K53"], ws["M53"], ws["O53"], ws["T53"] = "25F81D3801", "25F81D3802", "25F81D3803", "25F81D3804"

    ws["H60"] = "Subject : IoT and its Applications"
    ws["J62"] = "Exam Date & Time : 23.12.2026 10:00 AM"
    ws["S62"] = "Total Students: 1"
    ws["H65"] = "College : GKCE-SULLURPET"
    ws["K68"] = "24F81D3803"

    # PE: 5 students
    ws["H74"] = "Branch : POWER ELECTRONICS"
    ws["H77"] = "Subject : IoT and its Applications"
    ws["J79"] = "Exam Date & Time : 23.12.2026 10:00 AM"
    ws["S79"] = "Total Students: 5"
    ws["H82"] = "College : GKCE-SULLURPET"
    ws["K85"], ws["M85"], ws["O85"], ws["T85"] = "25F81D4301", "25F81D4302", "25F81D4303", "25F81D4304"
    ws["K88"] = "25F81D4305"

    # MD: 3 students
    ws["H93"] = "Branch : MACHINE DESIGN"
    ws["H96"] = "Subject : Green Buildings"
    ws["J98"] = "Exam Date & Time : 23.12.2026 10:00 AM"
    ws["S98"] = "Total Students: 3"
    ws["H101"] = "College : GKCE-SULLURPET"
    ws["K104"], ws["M104"], ws["O104"] = "25F81D1501", "25F81D1502", "25F81D1503"

    buf = io.BytesIO()
    wb.save(buf)
    raw = buf.getvalue()

    assert is_jntua_exam_center_xlsx(raw) is True
    df, dept_names = parse_jntua_exam_center_xlsx(raw)
    assert len(df) == 5
    assert set(dept_names.keys()) == {"CSE", "DECS", "PE", "MD"}

    total_rolls = 0
    for _, row in df.iterrows():
        assert row["exam_type"] == "SEM"
        assert row["exam_subdivision"] == "REGULAR"
        assert int(row["semester"]) == 3
        assert row["exam_date"] == "2026-12-23"
        assert row["session"] == "Morning (FN)"
        total_rolls += len(row["roll_numbers"].split(","))
    assert total_rolls == 31

    # Also verify /api/v1/exams/import/validate returns total_students_enrolled=31
    token = _login("root@gkce.edu.in", "gkce@1234")
    headers = {"Authorization": f"Bearer {token}"}
    val_res = client.post(
        "/api/v1/exams/import/validate",
        headers=headers,
        files={"file": ("MTech_ExamCenterReference.xlsx", raw, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert val_res.status_code == 200, val_res.text
    val_data = val_res.json()
    assert val_data["valid"] is True, val_data
    assert val_data["total_records"] == 5
    assert val_data["total_students_enrolled"] == 31
    assert len(val_data["exam_previews"]) == 5

