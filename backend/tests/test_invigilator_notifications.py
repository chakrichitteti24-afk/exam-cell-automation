import io
import os
import sys
from fastapi.testclient import TestClient
from sqlalchemy import select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.db.session import SessionLocal
from app.models.notification import Notification
from app.models.user import User
from app.models.academic import Invigilator, Student, Department
from app.models.exam import Exam, ExamStudent
from app.models.infrastructure import Room

client = TestClient(app)


def _get_token(identifier: str, password: str) -> str:
    resp = client.post(
        "/api/v1/auth/login",
        json={"identifier": identifier, "password": password},
    )
    assert resp.status_code == 200, f"Login failed for {identifier}: {resp.text}"
    return resp.json()["access_token"]


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_invigilator_notification_lifecycle_on_excel_import_and_read():
    root_token = _get_token("admin@gkce.edu.in", "Admin@123")
    inv_token = _get_token("prof.sharma@gkce.edu.in", "Faculty@123")

    db = SessionLocal()
    try:
        inv_user = db.execute(select(User).where(User.email == "prof.sharma@gkce.edu.in")).scalar_one()
        inv = db.execute(select(Invigilator).where(Invigilator.user_id == inv_user.id)).scalar_one()
        other_dept = db.execute(select(Department).where(Department.id != inv.department_id)).scalars().first()
        dept = db.execute(select(Department).where(Department.id == inv.department_id)).scalar_one()
        target_dept_code = other_dept.code if other_dept else dept.code

        student = db.execute(select(Student)).scalars().first()
        room = db.execute(select(Room)).scalars().first()
        assert student is not None and room is not None

        for row in db.execute(select(Notification)).scalars().all():
            db.delete(row)
        db.commit()

        csv_content = (
            "subject_code,subject_name,exam_date,start_time,end_time,session,semester,branch,roll_numbers,rooms,invigilators,auto_allocate\n"
            f"NT101,Notification Test Subject,2026-12-25,09:30,12:30,FN,{student.semester},{target_dept_code},{student.roll_number},{room.room_number},{inv.faculty_id},true\n"
        )

        resp = client.post(
            "/api/v1/exams/import",
            files={"file": ("schedule.csv", io.BytesIO(csv_content.encode("utf-8")), "text/csv")},
            headers=_auth(root_token),
        )
        assert resp.status_code == 200, resp.text
        summary = resp.json()
        assert summary["imported_count"] == 1
        assert summary["auto_allocated_exams_count"] == 1
        assert summary["invigilators_assigned"] >= 1

        # Invigilator fetches persisted notifications (works even if offline during upload)
        notif_resp = client.get("/api/v1/notifications/", headers=_auth(inv_token))
        assert notif_resp.status_code == 200, notif_resp.text
        payload = notif_resp.json()
        assert payload["unread_count"] >= 1
        assert len(payload["items"]) >= 1

        duty_notif = payload["items"][0]
        assert "Hall Duty Assigned" in duty_notif["title"]
        assert f"Room {room.room_number}" in duty_notif["body"]
        assert "NT101" in duty_notif["body"]
        assert duty_notif["is_read"] is False

        # Mark single notification read
        read_resp = client.post(
            f"/api/v1/notifications/{duty_notif['id']}/read",
            headers=_auth(inv_token),
        )
        assert read_resp.status_code == 200
        after_resp = client.get("/api/v1/notifications/", headers=_auth(inv_token))
        assert after_resp.json()["unread_count"] == payload["unread_count"] - 1

        # Mark all read
        read_all_resp = client.post("/api/v1/notifications/read-all", headers=_auth(inv_token))
        assert read_all_resp.status_code == 200
        final_resp = client.get("/api/v1/notifications/", headers=_auth(inv_token))
        assert final_resp.json()["unread_count"] == 0
    finally:
        db.close()


def test_exam_launch_notifies_only_invigilators_not_students():
    root_token = _get_token("admin@gkce.edu.in", "Admin@123")
    student_token = _get_token("24F81A0501", "gkce@1234")

    db = SessionLocal()
    try:
        student = db.execute(select(Student)).scalars().first()
        room = db.execute(select(Room)).scalars().first()
        assert student is not None and room is not None

        ex = Exam(
            subject_code="NT202",
            subject_name="Launch Only Invig Test",
            exam_type="MID",
            exam_date="2026-12-26",
            start_time="14:00",
            end_time="16:00",
            session="AN",
            academic_year="2026-27",
            semester=student.semester,
            status="SCHEDULED",
        )
        db.add(ex)
        db.flush()
        db.add(ExamStudent(exam_id=ex.id, student_id=student.id))
        for row in db.execute(select(Notification)).scalars().all():
            db.delete(row)
        db.commit()

        launch_resp = client.post(
            "/api/v1/exams/launch",
            json={
                "exam_ids": [ex.id],
                "room_ids": [room.id],
                "auto_assign_invigilators": True,
            },
            headers=_auth(root_token),
        )
        assert launch_resp.status_code == 200, launch_resp.text

        # Student must NOT receive any notification
        student_notifs = client.get("/api/v1/notifications/", headers=_auth(student_token)).json()
        assert student_notifs["unread_count"] == 0
        assert student_notifs["items"] == []

        # Assigned invigilator(s) MUST have persisted notifications
        invig_user_ids = [
            u.id
            for u in db.execute(select(User).where(User.role == "INVIGILATOR")).scalars().all()
        ]
        all_notifs = db.execute(select(Notification)).scalars().all()
        assert len(all_notifs) >= 1
        assert all(n.user_id in invig_user_ids for n in all_notifs)
    finally:
        db.close()


def test_notifications_security_idor_auth_and_url_sanitization():
    from app.api.v1.endpoints.notifications import _sanitize_internal_url

    # 1. URL sanitization blocks open redirects, javascript:, protocol-relative, backslash, CRLF
    assert _sanitize_internal_url("//evil.com/phish") == "/invigilator/dashboard"
    assert _sanitize_internal_url("https://evil.com") == "/invigilator/dashboard"
    assert _sanitize_internal_url("javascript:alert(1)") == "/invigilator/dashboard"
    assert _sanitize_internal_url("/\\evil.com") == "/invigilator/dashboard"
    assert _sanitize_internal_url("/invigilator/exams\r\nSet-Cookie:x=1") == "/invigilator/dashboard"
    assert _sanitize_internal_url("/invigilator/exams") == "/invigilator/exams"

    # 2. Unauthenticated requests rejected
    assert client.get("/api/v1/notifications/").status_code == 401
    assert client.post("/api/v1/notifications/1/read").status_code == 401
    assert client.post("/api/v1/notifications/read-all").status_code == 401

    root_token = _get_token("admin@gkce.edu.in", "Admin@123")
    inv_token = _get_token("prof.sharma@gkce.edu.in", "Faculty@123")

    # 3. Non-positive ID rejected by FastAPI Path validator
    assert client.post("/api/v1/notifications/0/read", headers=_auth(inv_token)).status_code == 422
    assert client.post("/api/v1/notifications/-5/read", headers=_auth(inv_token)).status_code == 422

    # 4. IDOR: Root cannot mark invigilator's notification as read
    db = SessionLocal()
    try:
        inv_user = db.execute(select(User).where(User.email == "prof.sharma@gkce.edu.in")).scalar_one()
        n = Notification(
            user_id=inv_user.id,
            title="IDOR Test",
            body="Private duty alert",
            notification_type="INVIGILATOR_DUTY",
            url="//evil.com/bypass",
            is_read=False,
        )
        db.add(n)
        db.commit()
        db.refresh(n)

        # Stored malicious URL is sanitized on read
        inv_list = client.get("/api/v1/notifications/", headers=_auth(inv_token)).json()
        matched = next(item for item in inv_list["items"] if item["id"] == n.id)
        assert matched["url"] == "/invigilator/dashboard"

        # Another user (root) cannot mark invigilator's notification read
        idor_resp = client.post(f"/api/v1/notifications/{n.id}/read", headers=_auth(root_token))
        assert idor_resp.status_code == 404

        # Verify it is still unread for the owner
        db.refresh(n)
        assert n.is_read is False
    finally:
        db.close()


def test_manual_assign_notifies_only_target_invigilator_and_hold_notifies_removal():
    root_token = _get_token("admin@gkce.edu.in", "Admin@123")
    db = SessionLocal()
    try:
        invs = db.execute(select(Invigilator).where(Invigilator.user_id.is_not(None))).scalars().all()
        rooms = db.execute(select(Room).order_by(Room.room_number)).scalars().all()
        assert len(invs) >= 2 and len(rooms) >= 2
        inv1, inv2 = invs[0], invs[1]
        room1, room2 = rooms[0], rooms[1]

        ex = Exam(
            subject_code="NT303",
            subject_name="Manual Assign Notif Test",
            exam_type="MID",
            exam_date="2026-12-27",
            start_time="10:00 AM",
            end_time="12:00 PM",
            session="Morning (FN)",
            academic_year="2026-27",
            semester=5,
            status="SCHEDULED",
        )
        db.add(ex)
        db.commit()
        db.refresh(ex)

        for row in db.execute(select(Notification)).scalars().all():
            db.delete(row)
        db.commit()

        # Assign inv1 to room1
        r1 = client.post(
            "/api/v1/invigilators/assign",
            json={"invigilator_id": inv1.id, "room_id": room1.id, "exam_id": ex.id},
            headers=_auth(root_token),
        )
        assert r1.status_code == 200, r1.text
        assert r1.json()["notified_count"] == 1

        # Clear notifications, then assign inv2 to room2 -> inv1 must NOT be re-notified!
        for row in db.execute(select(Notification)).scalars().all():
            db.delete(row)
        db.commit()

        r2 = client.post(
            "/api/v1/invigilators/assign",
            json={"invigilator_id": inv2.id, "room_id": room2.id, "exam_id": ex.id},
            headers=_auth(root_token),
        )
        assert r2.status_code == 200, r2.text
        assert r2.json()["notified_count"] == 1

        notifs_after_inv2 = db.execute(select(Notification)).scalars().all()
        assert len(notifs_after_inv2) == 1
        assert notifs_after_inv2[0].user_id == inv2.user_id
        assert f"Room {room2.room_number}" in notifs_after_inv2[0].title

        # Put inv2 on Hold -> inv2 must receive a Duty Updated/Removed notification
        for row in db.execute(select(Notification)).scalars().all():
            db.delete(row)
        db.commit()

        r_hold = client.post(
            "/api/v1/invigilators/assign",
            json={"invigilator_id": inv2.id, "room_id": 0, "exam_id": ex.id},
            headers=_auth(root_token),
        )
        assert r_hold.status_code == 200, r_hold.text
        assert r_hold.json()["notified_count"] == 1

        hold_notifs = db.execute(select(Notification)).scalars().all()
        assert len(hold_notifs) == 1
        assert hold_notifs[0].user_id == inv2.user_id
        assert "Duty Updated" in hold_notifs[0].title
        assert hold_notifs[0].notification_type == "INVIGILATOR_DUTY_REMOVED"
    finally:
        db.close()


def test_allocation_generate_notifies_assigned_invigilators():
    root_token = _get_token("admin@gkce.edu.in", "Admin@123")
    db = SessionLocal()
    try:
        student = db.execute(select(Student)).scalars().first()
        room = db.execute(select(Room)).scalars().first()
        assert student is not None and room is not None

        ex = Exam(
            subject_code="NT404",
            subject_name="Allocation Generate Notif Test",
            exam_type="MID",
            exam_date="2026-12-28",
            start_time="10:00 AM",
            end_time="12:00 PM",
            session="Morning (FN)",
            academic_year="2026-27",
            semester=student.semester,
            status="SCHEDULED",
        )
        db.add(ex)
        db.flush()
        db.add(ExamStudent(exam_id=ex.id, student_id=student.id))
        for row in db.execute(select(Notification)).scalars().all():
            db.delete(row)
        db.commit()

        gen_resp = client.post(
            "/api/v1/allocation/generate",
            json={"exam_id": ex.id, "room_ids": [room.id], "exam_type": "MID"},
            headers=_auth(root_token),
        )
        assert gen_resp.status_code == 200, gen_resp.text

        invig_user_ids = {
            u.id for u in db.execute(select(User).where(User.role == "INVIGILATOR")).scalars().all()
        }
        notifs = db.execute(select(Notification)).scalars().all()
        assert len(notifs) >= 1
        assert all(n.user_id in invig_user_ids for n in notifs)
        assert any("NT404" in n.body for n in notifs)
    finally:
        db.close()
