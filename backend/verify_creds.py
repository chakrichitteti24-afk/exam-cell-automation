import sqlite3
from app.core.security import verify_password

conn = sqlite3.connect('gkce_exam_cell.db')
c = conn.cursor()
c.execute("SELECT id, username, email, role, full_name, is_active, hashed_password FROM users WHERE role='ROOT' OR username LIKE '%root%' OR email LIKE '%root%' OR email LIKE '%chakri%' OR username LIKE '%24f81a0522%'")
rows = c.fetchall()
for row in rows:
    uid, uname, email, role, name, active, phash = row
    pw_ok = verify_password('gkce@1234', phash)
    print(f"ID={uid} | User={uname} | Email={email} | Role={role} | Name={name} | Active={active} | pw_ok={pw_ok}")
