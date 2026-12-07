import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
from app.main import app

def run_tests():
    from app.db.session import SessionLocal
    from app.api.v1.endpoints.auth import login_for_access_token
    from app.schemas.auth import LoginRequest
    from fastapi import HTTPException

    class MockRequest:
        client = None

    db = SessionLocal()
    try:
        test_cases = [
            ("root@gkce.eduin", "gkce@1234", True, "ROOT"),
            ("root@gkce.edu.in", "gkce@1234", True, "ROOT"),
            ("root", "gkce@1234", True, "ROOT"),
            ("admin@gkce.edu.in", "gkce@1234", True, "ROOT"),
            ("admin", "gkce@1234", True, "ROOT"),
            ("root@gkce.eduin", "wrongpass", False, None),
            ("root@gkce.edu.in", "wrongpass", False, None),
        ]

        for identifier, password, should_succeed, expected_role in test_cases:
            req = LoginRequest(identifier=identifier, password=password)
            if should_succeed:
                res = login_for_access_token(req, MockRequest(), db)
                assert res.role == expected_role, f"Expected role {expected_role}, got {res.role}"
                assert res.access_token is not None and len(res.access_token) > 20
                print(f"[SUCCESS] Login OK for identifier: '{identifier}' -> Role: {res.role} | Token: {res.access_token[:15]}...")
            else:
                try:
                    login_for_access_token(req, MockRequest(), db)
                    assert False, f"Expected failure for {identifier} with wrong password"
                except HTTPException as e:
                    assert e.status_code == 401
                    print(f"[REJECTED] Correctly rejected invalid login for '{identifier}' with HTTP {e.status_code}")

        print("\n[ALL ROOT AUTHENTICATION TESTS PASSED SUCCESSFULLY!]")
    finally:
        db.close()

if __name__ == "__main__":
    run_tests()
