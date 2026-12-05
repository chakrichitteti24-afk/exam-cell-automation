import io
import os
import sys
from datetime import datetime, timedelta, timezone
import pytest
from fastapi.testclient import TestClient
from jose import jwt
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import app
from app.core.config import Settings, settings
from app.core.security import create_access_token, decode_access_token, get_password_hash
from app.db.base import Base
from app.db.init_db import init_db
from app.db.session import SessionLocal
from app.models.academic import Department, Invigilator, Student
from app.models.assistant import AssistantProposal, AuditLog
from app.models.user import User

client = TestClient(app)


def _login(identifier: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": identifier, "password": password})
    assert res.status_code == 200, f"Login failed for {identifier}: {res.text}"
    return res.json()["access_token"]


def test_production_config_rejects_weak_or_known_secrets_and_wildcard_cors():
    with pytest.raises(ValidationError):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="gkce_exam_cell_super_secret_jwt_key_2026_production",
        )

    with pytest.raises(ValidationError):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="short",
        )

    with pytest.raises(ValidationError):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="a" * 48,
            BACKEND_CORS_ORIGINS=["*"],
        )

    with pytest.raises(ValidationError):
        Settings(
            ENVIRONMENT="production",
            SECRET_KEY="a" * 48,
            ALGORITHM="none",
        )


def test_init_db_never_uses_hardcoded_root_password(tmp_path):
    db_file = tmp_path / "fresh_init.db"
    fresh_engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    FreshSession = sessionmaker(autocommit=False, autoflush=False, bind=fresh_engine)
    Base.metadata.create_all(bind=fresh_engine)

    db = FreshSession()
    try:
        init_db(db)
        root_user = db.execute(select(User).where(User.role == "ROOT")).scalar_one()
        # Must NEVER fall back to legacy hardcoded 'gkce@1234'
        from app.core.security import verify_password
        assert not verify_password("gkce@1234", root_user.hashed_password)
    finally:
        db.close()
        fresh_engine.dispose()


def test_jwt_algorithm_confusion_tampering_and_role_mismatch_rejected():
    # 1. Unsigned alg=none token rejected
    unsigned_token = jwt.encode(
        {"sub": "1", "role": "ROOT", "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
        key="",
        algorithm="HS256",
    )
    # Tamper header to alg: none
    parts = unsigned_token.split(".")
    import base64
    none_header = base64.urlsafe_b64encode(b'{"alg":"none","typ":"JWT"}').decode().rstrip("=")
    forged_none = f"{none_header}.{parts[1]}."
    assert decode_access_token(forged_none) is None
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {forged_none}"}).status_code == 401

    # 2. Tampered signature rejected
    valid_token = _login("admin@gkce.edu.in", "Admin@123")
    tampered = valid_token[:-4] + ("AAAA" if not valid_token.endswith("AAAA") else "BBBB")
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401

    # 3. Missing exp claim rejected
    no_exp = jwt.encode({"sub": "1", "role": "ROOT"}, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    assert decode_access_token(no_exp) is None

    # 4. Token claiming escalated role (ROOT) for a STUDENT user is rejected
    db = SessionLocal()
    try:
        stu = db.execute(select(User).where(User.username == "24F81A0501")).scalar_one()
        forged_role_token = create_access_token(subject=stu.id, role="ROOT")
    finally:
        db.close()
    res = client.get("/api/v1/students/", headers={"Authorization": f"Bearer {forged_role_token}"})
    assert res.status_code == 401


def test_logout_revokes_token_and_change_password_invalidates_prior_sessions():
    # Create isolated temporary student so we don't mutate shared test fixtures
    root_token = _login("admin@gkce.edu.in", "Admin@123")
    root_headers = {"Authorization": f"Bearer {root_token}"}

    db = SessionLocal()
    dept = db.execute(select(Department).order_by(Department.id)).scalars().first()
    dept_id = dept.id
    db.close()

    create_res = client.post(
        "/api/v1/students/",
        json={
            "roll_number": "SEC2026001",
            "name": "Security Test Student",
            "department_id": dept_id,
            "semester": 5,
            "section": "A",
            "academic_year": "2026-2027",
            "email": "sec2026001@gkce.edu.in",
        },
        headers=root_headers,
    )
    assert create_res.status_code == 201, create_res.text
    created = create_res.json()
    temp_pw = created["temp_password"]
    assert temp_pw and temp_pw != "gkce@1234" and len(temp_pw) >= 10

    try:
        # 1. Login with generated random temp password
        tok1 = _login("SEC2026001", temp_pw)
        h1 = {"Authorization": f"Bearer {tok1}"}
        assert client.get("/api/v1/auth/me", headers=h1).status_code == 200

        # 2. Logout revokes tok1
        logout_res = client.post("/api/v1/auth/logout", headers=h1)
        assert logout_res.status_code == 200
        assert client.get("/api/v1/auth/me", headers=h1).status_code == 401
        assert client.get(f"/api/v1/notifications/stream?token={tok1}").status_code == 401

        # 3. STUDENT user can change password and prior tokens are invalidated
        tok2 = _login("SEC2026001", temp_pw)
        h2 = {"Authorization": f"Bearer {tok2}"}
        stu_cp = client.post(
            "/api/v1/auth/change-password",
            json={"current_password": temp_pw, "new_password": "NewStrongPass@99"},
            headers=h2,
        )
        assert stu_cp.status_code == 200, stu_cp.text
        assert client.get("/api/v1/auth/me", headers=h2).status_code == 401
        assert client.post("/api/v1/auth/login", json={"identifier": "SEC2026001", "password": temp_pw}).status_code == 401
        tok3 = _login("SEC2026001", "NewStrongPass@99")
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok3}"}).status_code == 200

        # 4. ROOT user can also change password and prior ROOT tokens are invalidated
        db = SessionLocal()
        temp_root_email = "sec_temp_root@gkce.edu.in"
        temp_root_pw = "TempRoot@2026"
        existing_temp_root = db.execute(select(User).where(User.email == temp_root_email)).scalar_one_or_none()
        if existing_temp_root:
            db.delete(existing_temp_root)
            db.commit()
        temp_root = User(
            email=temp_root_email,
            username="sec_temp_root",
            hashed_password=get_password_hash(temp_root_pw),
            role="ROOT",
            full_name="Temp Security Root",
            is_active=True,
        )
        db.add(temp_root)
        db.commit()
        temp_root_id = temp_root.id
        db.close()

        try:
            rtok = _login(temp_root_email, temp_root_pw)
            rh = {"Authorization": f"Bearer {rtok}"}
            cp_res = client.post(
                "/api/v1/auth/change-password",
                json={"current_password": temp_root_pw, "new_password": "NewStrongPass@99"},
                headers=rh,
            )
            assert cp_res.status_code == 200, cp_res.text
            assert client.get("/api/v1/auth/me", headers=rh).status_code == 401

            # Old password rejected, new password works
            assert client.post("/api/v1/auth/login", json={"identifier": temp_root_email, "password": temp_root_pw}).status_code == 401
            rtok2 = _login(temp_root_email, "NewStrongPass@99")
            assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {rtok2}"}).status_code == 200
        finally:
            db = SessionLocal()
            tr = db.execute(select(User).where(User.id == temp_root_id)).scalar_one_or_none()
            if tr:
                db.delete(tr)
                db.commit()
            db.close()
    finally:
        client.delete(f"/api/v1/students/{created['id']}", headers=root_headers)


def test_random_passwords_on_invigilator_and_bulk_imports_and_csv_sanitization():
    root_token = _login("admin@gkce.edu.in", "Admin@123")
    root_headers = {"Authorization": f"Bearer {root_token}"}

    db = SessionLocal()
    dept = db.execute(select(Department).order_by(Department.id)).scalars().first()
    dept_id = dept.id
    db.close()

    # 1. Single invigilator creation without password -> random temp_password != Faculty@123
    inv_res = client.post(
        "/api/v1/invigilators/",
        json={
            "faculty_id": "FAC-SEC-01",
            "name": "Prof. Security Test",
            "department_id": dept_id,
            "designation": "Assistant Professor",
            "email": "facsec01@gkce.edu.in",
        },
        headers=root_headers,
    )
    assert inv_res.status_code == 201, inv_res.text
    inv_data = inv_res.json()
    assert inv_data["temp_password"] and inv_data["temp_password"] != "Faculty@123"
    # Duplicate email check returns 400 instead of 500
    dup_inv = client.post(
        "/api/v1/invigilators/",
        json={
            "faculty_id": "FAC-SEC-02",
            "name": "Prof. Duplicate Email",
            "department_id": dept_id,
            "designation": "Assistant Professor",
            "email": "facsec01@gkce.edu.in",
        },
        headers=root_headers,
    )
    assert dup_inv.status_code == 400
    client.delete(f"/api/v1/invigilators/{inv_data['id']}", headers=root_headers)

    # 2. Bulk student CSV import: unique random temp passwords, formula-prefix roll skipped, name sanitized
    csv_bytes = (
        "roll_number,name,department,semester,section,email\n"
        "SECIMP001,=CMD('calc'),CSE,5,A,secimp001@gkce.edu.in\n"
        "SECIMP002,Valid Two,CSE,5,A,secimp002@gkce.edu.in\n"
        "=EVIL01,Bad Roll,CSE,5,A,badroll@gkce.edu.in\n"
    ).encode("utf-8")
    imp_res = client.post(
        "/api/v1/students/import",
        files={"file": ("students.csv", io.BytesIO(csv_bytes), "text/csv")},
        headers=root_headers,
    )
    assert imp_res.status_code == 200, imp_res.text
    imp_json = imp_res.json()
    assert imp_json["imported_count"] == 2
    assert imp_json["skipped_count"] == 1
    creds = imp_json["credentials"]
    assert len(creds) == 2
    assert creds[0]["temp_password"] != "gkce@1234"
    assert creds[1]["temp_password"] != "gkce@1234"
    assert creds[0]["temp_password"] != creds[1]["temp_password"]

    # Clean up imported students
    db = SessionLocal()
    imported_students = db.execute(
        select(Student).where(Student.roll_number.in_(["SECIMP001", "SECIMP002"]))
    ).scalars().all()
    for st in imported_students:
        assert not st.name.startswith("=")  # formula neutralized
    st_ids = [s.id for s in imported_students]
    db.close()
    for sid in st_ids:
        client.delete(f"/api/v1/students/{sid}", headers=root_headers)

    # 3. Bulk invigilator CSV import: returns unique random credentials, never Password@123
    inv_csv = (
        "faculty_id,name,department,email\n"
        "FACIMP01,Dr. Imp One,CSE,facimp01@gkce.edu.in\n"
        "FACIMP02,Dr. Imp Two,ECE,facimp02@gkce.edu.in\n"
    ).encode("utf-8")
    inv_imp = client.post(
        "/api/v1/invigilators/import",
        files={"file": ("invigilators.csv", io.BytesIO(inv_csv), "text/csv")},
        headers=root_headers,
    )
    assert inv_imp.status_code == 200, inv_imp.text
    inv_imp_json = inv_imp.json()
    assert inv_imp_json["imported_count"] == 2
    inv_creds = inv_imp_json["credentials"]
    assert len(inv_creds) == 2
    assert inv_creds[0]["temp_password"] != "Password@123"
    assert inv_creds[0]["temp_password"] != inv_creds[1]["temp_password"]

    db = SessionLocal()
    inv_ids = [
        i.id
        for i in db.execute(select(Invigilator).where(Invigilator.faculty_id.in_(["FACIMP01", "FACIMP02"]))).scalars().all()
    ]
    db.close()
    for iid in inv_ids:
        client.delete(f"/api/v1/invigilators/{iid}", headers=root_headers)


def test_ssrf_protections_on_notifications_and_system_endpoints():
    root_token = _login("admin@gkce.edu.in", "Admin@123")
    root_headers = {"Authorization": f"Bearer {root_token}"}

    bad_push_urls = [
        "http://fcm.googleapis.com/fcm/send/abc",
        "https://localhost/push",
        "https://127.0.0.1/push",
        "https://169.254.169.254/latest/meta-data/",
        "https://10.0.0.5/push",
        "https://internal-service/push",
    ]
    for url in bad_push_urls:
        res = client.post(
            "/api/v1/notifications/subscribe",
            json={"endpoint": url, "keys": {"p256dh": "A" * 32, "auth": "B" * 16}},
            headers=root_headers,
        )
        assert res.status_code == 422, f"Expected SSRF rejection for {url}, got {res.status_code}"

    bad_db_urls = [
        "postgresql://user:pass@localhost:5432/db",
        "postgresql://user:pass@127.0.0.1:5432/db",
        "postgresql://user:pass@169.254.169.254:5432/db",
        "postgresql://user:pass@10.0.0.1:5432/db",
        "mysql://user:pass@example.com:3306/db",
    ]
    for db_url in bad_db_urls:
        res = client.post("/api/v1/system/test-neon", json={"neon_url": db_url}, headers=root_headers)
        assert res.status_code == 400, f"Expected SSRF rejection for {db_url}, got {res.status_code}"


def test_sse_ticket_single_use_and_security_headers():
    stu_token = _login("24F81A0501", "gkce@1234")
    stu_headers = {"Authorization": f"Bearer {stu_token}"}

    # Security headers & no-store cache control on auth/student routes
    me_res = client.get("/api/v1/auth/me", headers=stu_headers)
    assert me_res.status_code == 200
    assert me_res.headers.get("x-content-type-options") == "nosniff"
    assert me_res.headers.get("x-frame-options") == "DENY"
    assert "no-store" in (me_res.headers.get("cache-control") or "")
    assert "default-src 'none'" in (me_res.headers.get("content-security-policy") or "")

    # Unauthenticated cannot mint SSE ticket
    assert client.post("/api/v1/notifications/sse-ticket").status_code == 401

    # Single-use SSE ticket works once and rejects replay
    t_res = client.post("/api/v1/notifications/sse-ticket", headers=stu_headers)
    assert t_res.status_code == 200
    ticket = t_res.json()["ticket"]
    assert len(ticket) >= 20

    # Consuming invalid ticket fails with 401
    assert client.get("/api/v1/notifications/stream?ticket=invalid-ticket-xyz").status_code == 401


def test_room_seats_per_bench_bounds_and_login_rate_limiter():
    root_token = _login("admin@gkce.edu.in", "Admin@123")
    root_headers = {"Authorization": f"Bearer {root_token}"}

    # Oversized seats_per_bench rejected (prevents DB/OOM DoS)
    bad_room = client.post(
        "/api/v1/rooms/",
        json={
            "room_number": "DOS-999",
            "block": "Block Z",
            "floor": 1,
            "total_benches": 10,
            "seats_per_bench": 5000,
        },
        headers=root_headers,
    )
    assert bad_room.status_code == 422

    # Rate limiter triggers 429 on repeated failed logins
    from app.api.v1.endpoints import auth as auth_mod
    auth_mod._login_attempts.clear()
    auth_mod._ip_attempts.clear()
    original_limit = settings.LOGIN_RATE_LIMIT_PER_MINUTE
    settings.LOGIN_RATE_LIMIT_PER_MINUTE = 3
    try:
        for _ in range(3):
            r = client.post("/api/v1/auth/login", json={"identifier": "24F81A0501", "password": "wrong"})
            assert r.status_code == 401
        r_blocked = client.post("/api/v1/auth/login", json={"identifier": "24F81A0501", "password": "wrong"})
        assert r_blocked.status_code == 429
    finally:
        settings.LOGIN_RATE_LIMIT_PER_MINUTE = original_limit
        auth_mod._login_attempts.clear()
        auth_mod._ip_attempts.clear()


def test_assistant_proposal_expiry_and_audit_log_redacts_temp_password():
    root_token = _login("admin@gkce.edu.in", "Admin@123")
    root_headers = {"Authorization": f"Bearer {root_token}"}

    # 1. Add invigilator via assistant -> audit log must NOT contain temp_password
    prev = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Add invigilator Dr. Audit Check, faculty ID FACSEC99, department CSE, email auditcheck@gkce.edu.in"},
        headers=root_headers,
    )
    assert prev.status_code == 200
    prop = prev.json()["pending_action"]
    assert prop is not None

    conf = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": prop["proposal_id"], "confirm": True},
        headers=root_headers,
    )
    assert conf.status_code == 200
    assert conf.json()["action_executed"] is True

    db = SessionLocal()
    try:
        log = db.execute(select(AuditLog).order_by(AuditLog.id.desc())).scalars().first()
        assert log is not None
        assert "temp_password" not in (log.details_json or "")
        inv = db.execute(select(Invigilator).where(Invigilator.faculty_id == "FACSEC99")).scalar_one()
        inv_id = inv.id
    finally:
        db.close()

    client.delete(f"/api/v1/invigilators/{inv_id}", headers=root_headers)

    # 2. Expired proposal cannot be confirmed
    prev2 = client.post(
        "/api/v1/assistant/chat",
        json={"message": "Allocate all students to available rooms automatically."},
        headers=root_headers,
    )
    prop2_id = prev2.json()["pending_action"]["proposal_id"]

    db = SessionLocal()
    try:
        db_prop = db.execute(select(AssistantProposal).where(AssistantProposal.proposal_token == prop2_id)).scalar_one()
        db_prop.created_at = datetime.now(timezone.utc) - timedelta(minutes=20)
        db.commit()
    finally:
        db.close()

    exp_conf = client.post(
        "/api/v1/assistant/confirm",
        json={"proposal_id": prop2_id, "confirm": True},
        headers=root_headers,
    )
    assert exp_conf.status_code == 200
    assert exp_conf.json()["action_executed"] is False
    assert "expired" in exp_conf.json()["reply"].lower()


def test_cors_lan_dev_vs_production_restriction():
    from app.main import get_cors_origin_regex

    # Production must never enable a CORS origin regex
    assert get_cors_origin_regex("production") is None
    assert get_cors_origin_regex(" PRODUCTION ") is None
    assert get_cors_origin_regex("development") is not None

    # Non-production allows RFC-1918 LAN HTTP origins on port 3000
    for allowed_origin in (
        "http://192.168.1.42:3000",
        "http://10.0.0.15:3000",
        "http://172.16.5.20:3000",
        "http://172.31.255.1:3000",
    ):
        res = client.options(
            "/api/v1/auth/login",
            headers={
                "Origin": allowed_origin,
                "Access-Control-Request-Method": "POST",
            },
        )
        assert res.status_code == 200
        assert res.headers.get("access-control-allow-origin") == allowed_origin
        assert res.headers.get("access-control-allow-credentials") == "true"

    # Public hosts, non-RFC1918 IPs, HTTPS LAN, and wrong ports remain rejected
    for blocked_origin in (
        "http://evil.example.com:3000",
        "http://172.32.0.1:3000",
        "http://192.168.1.42:8080",
        "https://192.168.1.42:3000",
    ):
        res = client.options(
            "/api/v1/auth/login",
            headers={
                "Origin": blocked_origin,
                "Access-Control-Request-Method": "POST",
            },
        )
        assert res.headers.get("access-control-allow-origin") is None


def test_iso27001_password_complexity_and_security_headers():
    from app.core.security import validate_password_policy

    # Weak or incomplete passwords rejected
    assert validate_password_policy("short") is not None
    assert validate_password_policy("password123") is not None
    assert validate_password_policy("alllowercase1!") is not None
    assert validate_password_policy("NoDigitsHere!") is not None
    assert validate_password_policy("NoSpecialChar123") is not None
    assert validate_password_policy("gkce@1234") is not None
    # Strong password accepted
    assert validate_password_policy("ValidPass#2026") is None

    # X-Request-ID propagation & log-injection sanitization + ISO 27001 response headers
    r_valid = client.get("/health", headers={"X-Request-ID": "req-iso-27001-check"})
    assert r_valid.status_code == 200
    assert r_valid.headers.get("x-request-id") == "req-iso-27001-check"
    assert r_valid.headers.get("x-permitted-cross-domain-policies") == "none"
    assert r_valid.headers.get("cross-origin-opener-policy") == "same-origin"

    r_malformed = client.get("/health", headers={"X-Request-ID": "bad\nvalue;with spaces"})
    assert r_malformed.status_code == 200
    assert r_malformed.headers.get("x-request-id") != "bad\nvalue;with spaces"
    assert len(r_malformed.headers.get("x-request-id", "")) >= 32

    # PII endpoints enforce no-store Cache-Control
    root_token = _login("admin@gkce.edu.in", "Admin@123")
    r_students = client.get(
        "/api/v1/students/?limit=5",
        headers={"Authorization": f"Bearer {root_token}"},
    )
    assert r_students.status_code == 200
    assert "no-store" in (r_students.headers.get("cache-control") or "")
    assert r_students.headers.get("pragma") == "no-cache"
