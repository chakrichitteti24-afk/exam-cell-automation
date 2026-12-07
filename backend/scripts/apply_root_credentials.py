import os
import sys
import sqlite3

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.security import get_password_hash, verify_password

def update_root_credentials():
    pw_hash = get_password_hash("gkce@1234")
    db_files = ["gkce_exam_cell.db", "gkce_test.db"]

    for db_file in db_files:
        db_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), db_file)
        if not os.path.exists(db_path):
            print(f"[SKIP] Database file not found: {db_file}")
            continue

        conn = sqlite3.connect(db_path)
        c = conn.cursor()

        # Check if root@gkce.edu.in exists
        c.execute("SELECT id FROM users WHERE email = ? OR username = ?", ("root@gkce.edu.in", "root"))
        root_row = c.fetchone()

        if root_row:
            c.execute(
                "UPDATE users SET email = ?, username = ?, hashed_password = ?, is_active = 1, role = 'ROOT', full_name = 'Root Administrator' WHERE id = ?",
                ("root@gkce.edu.in", "root", pw_hash, root_row[0])
            )
            print(f"[{db_file}] Updated existing root user (ID: {root_row[0]}) with password gkce@1234.")
        else:
            c.execute(
                "INSERT INTO users (email, username, hashed_password, role, full_name, is_active, created_at) VALUES (?, ?, ?, 'ROOT', 'Root Administrator', 1, datetime('now'))",
                ("root@gkce.edu.in", "root", pw_hash)
            )
            print(f"[{db_file}] Created new root user root@gkce.edu.in with password gkce@1234.")

        # Also update admin@gkce.edu.in password to gkce@1234 for consistency
        c.execute("UPDATE users SET hashed_password = ?, is_active = 1 WHERE email = ? OR username = ?", (pw_hash, "admin@gkce.edu.in", "admin"))

        conn.commit()

        # Verify
        c.execute("SELECT id, email, username, role, is_active, hashed_password FROM users WHERE role = 'ROOT'")
        rows = c.fetchall()
        print(f"=== Active ROOT accounts in {db_file} ===")
        for r in rows:
            uid, email, uname, role, active, hpass = r
            valid = verify_password("gkce@1234", hpass)
            print(f"  ID: {uid} | Email: {email} | Username: {uname} | Active: {active} | Password Valid: {valid}")

        conn.close()

if __name__ == "__main__":
    update_root_credentials()
