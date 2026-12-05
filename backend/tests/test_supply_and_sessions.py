import io
import os
import sys
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.db.session import SessionLocal
from app.models.infrastructure import Room

client = TestClient(app)


def _get_root_headers():
    res = client.post(
        "/api/v1/auth/login",
        json={"identifier": "admin@gkce.edu.in", "password": "Admin@123"},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_supplementary_exam_enrollment_and_single_seater_allocation():
    headers = _get_root_headers()
    db = SessionLocal()
    created_exam_ids = []
    try:
        rooms = db.execute(select(Room).order_by(Room.id)).scalars().all()[:2]
        room_ids = [r.id for r in rooms]
        assert len(room_ids) == 2

        # 1. Creating a SUPPLEMENTARY exam without roll numbers must NOT enroll all regular semester students
        sup_create = client.post(
            "/api/v1/exams/",
            json={
                "subject_code": "SUP301",
                "subject_name": "Data Structures (Supplementary)",
                "exam_date": "2026-12-20",
                "start_time": "10:00 AM",
                "end_time": "01:00 PM",
                "session": "Morning (FN)",
                "semester": 5,
                "exam_type": "SEM",
                "exam_subdivision": "SUPPLEMENTARY",
            },
            headers=headers,
        )
        assert sup_create.status_code == 201, sup_create.text
        sup_exam = sup_create.json()
        created_exam_ids.append(sup_exam["id"])
        assert sup_exam["enrolled_students_count"] == 0

        # 2. Allocating an empty SUPPLEMENTARY exam must fail cleanly (not fall back to regular students)
        empty_gen = client.post(
            "/api/v1/allocation/generate",
            json={
                "exam_id": sup_exam["id"],
                "room_ids": room_ids,
                "exam_type": "SEM",
                "exam_subdivision": "SUPPLEMENTARY",
            },
            headers=headers,
        )
        assert empty_gen.status_code == 400
        assert "supplementary candidates" in empty_gen.json()["detail"].lower()

        # 3. Enroll specific supply students across branches via roll numbers
        enroll_res = client.post(
            f"/api/v1/exams/{sup_exam['id']}/students",
            json={
                "roll_numbers": ["24F81A0501", "23CS002", "23EC001", "23CE001", "UNKNOWN999"],
                "replace": False,
            },
            headers=headers,
        )
        assert enroll_res.status_code == 200, enroll_res.text
        enroll_data = enroll_res.json()
        assert enroll_data["added_count"] == 4
        assert enroll_data["enrolled_count"] == 4
        assert enroll_data["not_found_roll_numbers"] == ["UNKNOWN999"]

        # 4. Also test CSV import of additional supply roll numbers
        csv_payload = "roll_number\n23ME002\n23EE001\n"
        imp_res = client.post(
            f"/api/v1/exams/{sup_exam['id']}/students/import",
            files={"file": ("supply.csv", io.BytesIO(csv_payload.encode("utf-8")), "text/csv")},
            headers=headers,
        )
        assert imp_res.status_code == 200, imp_res.text
        assert imp_res.json()["added_count"] == 2
        assert imp_res.json()["enrolled_count"] == 6

        # 5. List enrolled students & remove one
        list_res = client.get(f"/api/v1/exams/{sup_exam['id']}/students", headers=headers)
        assert list_res.status_code == 200
        enrolled_list = list_res.json()
        assert len(enrolled_list) == 6
        target_to_remove = next(s for s in enrolled_list if s["roll_number"] == "23EE001")
        del_res = client.delete(
            f"/api/v1/exams/{sup_exam['id']}/students/{target_to_remove['student_id']}",
            headers=headers,
        )
        assert del_res.status_code == 200

        # 6. Generate seating: must seat ONLY the remaining 5 supply candidates (1 per bench)
        gen_res = client.post(
            "/api/v1/allocation/generate",
            json={
                "exam_id": sup_exam["id"],
                "room_ids": room_ids,
                "exam_type": "SEM",
                "exam_subdivision": "SUPPLEMENTARY",
            },
            headers=headers,
        )
        assert gen_res.status_code == 200, gen_res.text
        gen_data = gen_res.json()
        assert gen_data["total_students_allocated"] == 5
        assert gen_data["seats_per_bench"] == 1
        assert gen_data["exam_subdivision"] == "SUPPLEMENTARY"
    finally:
        for eid in created_exam_ids:
            client.delete(f"/api/v1/exams/{eid}", headers=headers)
        db.close()


def test_per_day_two_sessions_morning_and_afternoon_multi_branch_isolation():
    headers = _get_root_headers()
    db = SessionLocal()
    created_exam_ids = []
    try:
        rooms = db.execute(select(Room).order_by(Room.id)).scalars().all()[:2]
        room_ids = [r.id for r in rooms]
        assert len(room_ids) == 2
        target_date = "2026-12-22"

        # 1. Morning (FN): 2 branches (CSE & ECE)
        fn_cse = client.post(
            "/api/v1/exams/",
            json={
                "subject_code": "FNCS501",
                "subject_name": "Operating Systems",
                "exam_date": target_date,
                "start_time": "10:00 AM",
                "end_time": "01:00 PM",
                "session": "Morning (FN)",
                "semester": 5,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "department_codes": ["CSE"],
            },
            headers=headers,
        )
        fn_ece = client.post(
            "/api/v1/exams/",
            json={
                "subject_code": "FNEC501",
                "subject_name": "Microprocessors",
                "exam_date": target_date,
                "start_time": "10:00 AM",
                "end_time": "01:00 PM",
                "session": "Morning (FN)",
                "semester": 5,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "department_codes": ["ECE"],
            },
            headers=headers,
        )
        # 2. Afternoon (AN) on the SAME day: 2 other branches (MECH & CIVIL)
        an_mech = client.post(
            "/api/v1/exams/",
            json={
                "subject_code": "ANME501",
                "subject_name": "Machine Design",
                "exam_date": target_date,
                "start_time": "02:00 PM",
                "end_time": "05:00 PM",
                "session": "Afternoon (AN)",
                "semester": 5,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "department_codes": ["MECH"],
            },
            headers=headers,
        )
        an_civil = client.post(
            "/api/v1/exams/",
            json={
                "subject_code": "ANCE501",
                "subject_name": "Geotechnical Engineering",
                "exam_date": target_date,
                "start_time": "02:00 PM",
                "end_time": "05:00 PM",
                "session": "Afternoon (AN)",
                "semester": 5,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "department_codes": ["CIVIL"],
            },
            headers=headers,
        )
        for resp in (fn_cse, fn_ece, an_mech, an_civil):
            assert resp.status_code == 201, resp.text
            created_exam_ids.append(resp.json()["id"])

        fn_ids = [fn_cse.json()["id"], fn_ece.json()["id"]]
        an_ids = [an_mech.json()["id"], an_civil.json()["id"]]

        # 3. Attempting to mix Morning (FN) and Afternoon (AN) in one allocation call must fail
        mixed_res = client.post(
            "/api/v1/allocation/generate",
            json={"exam_ids": [fn_ids[0], an_ids[0]], "room_ids": room_ids},
            headers=headers,
        )
        assert mixed_res.status_code == 400
        assert "morning/afternoon" in mixed_res.json()["detail"].lower()

        # 4. Launch Morning (FN) session (CSE 48 + ECE 32 = 80 candidates across 2 halls)
        fn_launch = client.post(
            "/api/v1/exams/launch",
            json={
                "exam_ids": fn_ids,
                "room_ids": room_ids,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "auto_assign_invigilators": True,
            },
            headers=headers,
        )
        assert fn_launch.status_code == 200, fn_launch.text
        assert fn_launch.json()["total_students_allocated"] == 80

        # 5. Launch Afternoon (AN) session in the SAME rooms (MECH 24 + CIVIL 32 = 56 candidates)
        an_launch = client.post(
            "/api/v1/exams/launch",
            json={
                "exam_ids": an_ids,
                "room_ids": room_ids,
                "exam_type": "MID",
                "exam_subdivision": "MID_1",
                "auto_assign_invigilators": True,
            },
            headers=headers,
        )
        assert an_launch.status_code == 200, an_launch.text
        assert an_launch.json()["total_students_allocated"] == 56

        # 6. Verify Morning (FN) summary and Afternoon (AN) summary remain completely independent
        fn_sum = client.get(
            f"/api/v1/allocation/summary?exam_date={target_date}&session=Morning%20(FN)",
            headers=headers,
        )
        an_sum = client.get(
            f"/api/v1/allocation/summary?exam_date={target_date}&session=Afternoon%20(AN)",
            headers=headers,
        )
        assert fn_sum.status_code == 200
        assert an_sum.status_code == 200
        assert fn_sum.json()["total_students_allocated"] == 80
        assert an_sum.json()["total_students_allocated"] == 56

        # 7. Verify resetting Afternoon (AN) does NOT erase Morning (FN) allocations
        reset_an = client.delete(
            f"/api/v1/allocation/reset?exam_date={target_date}&session=Afternoon%20(AN)",
            headers=headers,
        )
        assert reset_an.status_code == 200

        fn_sum_after = client.get(
            f"/api/v1/allocation/summary?exam_date={target_date}&session=Morning%20(FN)",
            headers=headers,
        )
        an_sum_after = client.get(
            f"/api/v1/allocation/summary?exam_date={target_date}&session=Afternoon%20(AN)",
            headers=headers,
        )
        assert fn_sum_after.json()["total_students_allocated"] == 80
        assert an_sum_after.json()["total_students_allocated"] == 0
    finally:
        for eid in created_exam_ids:
            client.delete(f"/api/v1/exams/{eid}", headers=headers)
        db.close()
