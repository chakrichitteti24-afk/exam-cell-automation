import os
import sys
import asyncio

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
from app.main import app
from app.db.session import SessionLocal
from app.models.academic import Student, Department, Invigilator
from app.models.infrastructure import Room
from app.models.seating import StudentAllocation, InvigilatorAllocation
from app.models.exam import Exam
from app.api.v1.endpoints.notifications import user_sse_queues

def run_launch_verification():
    client = TestClient(app)
    db = SessionLocal()

    try:
        # 1. Login as ROOT with credentials
        root_login = client.post("/api/v1/auth/login", json={
            "identifier": "root@gkce.eduin",
            "password": "gkce@1234"
        })
        assert root_login.status_code == 200, f"Root login failed: {root_login.text}"
        root_token = root_login.json()["access_token"]
        print(f"[OK] Root logged in successfully. Role: {root_login.json()['role']}")

        # 2. Pick target CSE student and target invigilator
        cse_student = db.query(Student).join(Department).filter(
            Department.code == "CSE",
            Student.user_id.isnot(None)
        ).first()
        assert cse_student is not None, "No CSE student found with user_id"
        print(f"[OK] Target Student: {cse_student.name} ({cse_student.roll_number}), User ID: {cse_student.user_id}")

        invigilator = db.query(Invigilator).filter(Invigilator.user_id.isnot(None)).first()
        assert invigilator is not None, "No Invigilator found with user_id"
        print(f"[OK] Target Invigilator: {invigilator.name} ({invigilator.faculty_id}), User ID: {invigilator.user_id}")

        # Set up mock SSE queues for student and invigilator to verify mobile push delivery
        student_uid = cse_student.user_id
        if student_uid not in user_sse_queues:
            user_sse_queues[student_uid] = []
        student_queue = asyncio.Queue()
        user_sse_queues[student_uid].append(student_queue)

        invig_uid = invigilator.user_id
        if invig_uid not in user_sse_queues:
            user_sse_queues[invig_uid] = []
        invig_queue = asyncio.Queue()
        user_sse_queues[invig_uid].append(invig_queue)

        # 3. Clean up previous allocations for clean launch on exam 3
        db.query(StudentAllocation).filter(StudentAllocation.exam_id == 3).delete()
        db.query(InvigilatorAllocation).filter(InvigilatorAllocation.exam_id == 3).delete()
        ex = db.query(Exam).get(3)
        ex.status = "SCHEDULED"
        db.commit()

        # 4. Target room
        target_room_id = 1
        room_obj = db.query(Room).get(target_room_id)
        assert room_obj is not None, f"Room {target_room_id} not found"
        print(f"[OK] Target Room chosen: Room {room_obj.room_number} ({room_obj.block})")

        # 5. Launch exam with particular branch (CSE), particular room (1), and particular invigilator
        launch_payload = {
            "exam_id": 3,
            "department_codes": ["CSE"],
            "room_ids": [target_room_id],
            "invigilator_id": invigilator.id,
            "exam_type": "MID",
            "exam_subdivision": "MID_1",
            "auto_assign_invigilators": True
        }

        launch_res = client.post(
            "/api/v1/exams/launch",
            headers={"Authorization": f"Bearer {root_token}"},
            json=launch_payload
        )
        assert launch_res.status_code == 200, f"Launch failed with status {launch_res.status_code}: {launch_res.text}"
        data = launch_res.json()
        print(f"[OK] Exam Launched Successfully!")
        print(f"     Total Students Allocated: {data['total_students_allocated']}")
        print(f"     Rooms Utilized: {data['rooms_utilized']}")
        print(f"     Invigilator Assigned: {data['duty_roster'][0]['invigilator_name']} to Room {data['duty_roster'][0]['room_number']}")

        # 6. Check student notification
        assert not student_queue.empty(), "Student mobile notification was not received!"
        student_notif = student_queue.get_nowait()
        print(f"[OK] Student Mobile Notification Arrived:")
        print(f"     Title: {student_notif.get('title')}")
        print(f"     Body:  {student_notif.get('body')}")
        assert f"Room {room_obj.room_number}" in student_notif["body"]

        # 7. Check invigilator notification
        assert not invig_queue.empty(), "Invigilator mobile notification was not received!"
        invig_notif = invig_queue.get_nowait()
        print(f"[OK] Invigilator Mobile Notification Arrived:")
        print(f"     Title: {invig_notif.get('title')}")
        print(f"     Body:  {invig_notif.get('body')}")
        assert f"Room {room_obj.room_number}" in invig_notif["body"]

        print("\n[ALL TESTS PASSED: Particular branch, room, invigilator launch + mobile alerts for students & invigilators verified!]")

    finally:
        db.close()

if __name__ == "__main__":
    run_launch_verification()
