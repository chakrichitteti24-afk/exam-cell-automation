"""
Generate comprehensive CREDENTIALS.md documentation from the live database.
Dynamically includes all departments, batches, and semesters.
"""
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.db.session import SessionLocal
from app.models.academic import Department, Student
from app.models.user import User


def generate():
    db = SessionLocal()
    try:
        departments = db.query(Department).order_by(Department.code).all()
        dept_map = {d.id: d for d in departments}

        all_students = db.query(Student).order_by(Student.semester.desc(), Student.department_id, Student.roll_number).all()
        admin_user = db.query(User).filter(User.role == "ROOT", User.username == "root").first() or db.query(User).filter(User.role == "ROOT").first()
        invigilator_users = db.query(User).filter(User.role == "INVIGILATOR").all()

        content = []
        content.append("# Gokula Krishna College of Engineering (GKCE)")
        content.append("## Examination Cell â€” Credentials Registry")
        content.append("")
        content.append("> **Confidential**: For official Examination Cell administration and candidate portal access.")
        content.append("")
        content.append("---")
        content.append("")
        content.append("## 1. Administrative & Faculty Roles")
        content.append("")
        content.append("| Role | Authorized Identifier | Default Password | Portal URL | Access Scope |")
        content.append("|---|---|---|---|---|")
        admin_email = admin_user.email if admin_user else "root@gkce.edu.in"
        content.append(f"| **Root Administrator** | `{admin_email}` (or `root@gkce.eduin`, `root`) | `gkce@1234` | [`http://localhost:3000/root/dashboard`](http://localhost:3000/root/dashboard) | Full control: Seating engine, rooms, duty rosters, batch imports |")
        for inv in invigilator_users:
            content.append(f"| **Invigilator / Faculty** | `{inv.email}` | `Faculty@123` | [`http://localhost:3000/invigilator/dashboard`](http://localhost:3000/invigilator/dashboard) | Hall attendance scanner, invigilation duty schedule |")
        content.append("")
        content.append("---")
        content.append("")
        content.append("## 2. Student Authentication Standard")
        content.append("")
        content.append("- **Accepted Login Identifiers (Any of the following)**:")
        content.append("  1. **Name Email**: `<name>@gkce.edu.in` (e.g. `akash.ennam@gkce.edu.in`)")
        content.append("  2. **Roll Number Email**: `<roll_number>@gkce.edu.in` (e.g. `25f81e0001@gkce.edu.in`)")
        content.append("  3. **Roll Number**: `<roll_number>` (e.g. `25F81E0001`)")
        content.append("  4. **Student Full Name**: `Student Name` (e.g. `Akash Ennam`)")
        content.append("- **Default Password**: `gkce@1234`")
        content.append("- **Portal Gateway URL**: [`http://localhost:3000/login`](http://localhost:3000/login) (auto-redirects to `/student/dashboard`)")
        content.append("- **Candidate Dashboard Features**: Live Digital Desk Slip, Room / Bench / Seat allocation, Verification QR code, Attendance status, and Multi-exam schedule")
        content.append("")
        content.append("---")
        content.append("")

        # Group students by semester and department
        sem_labels = {
            7: "4th Year B.Tech (2023 Batch, Semester 7)",
            5: "3rd Year B.Tech (2024 Batch, Semester 5)",
            3: "2nd Year B.Tech & MBA (2025 Batch, Semester 3)",
        }

        semesters = sorted(list(set(s.semester for s in all_students)), reverse=True)
        sec_num = 3

        for sem in semesters:
            sem_students = [s for s in all_students if s.semester == sem]
            label = sem_labels.get(sem, f"Semester {sem} Candidates")
            content.append(f"## {sec_num}. {label} ({len(sem_students)} Candidates)")
            content.append("")
            content.append(f"**Academic Year**: 2026-2027 | **Semester**: {sem}")
            content.append("")
            content.append("| S.No | Roll Number | Student Name | Dept | Sec | Name Email (`name@gkce.edu.in`) | Roll Email (`roll@gkce.edu.in`) | Default Password |")
            content.append("|---|---|---|---|---|---|---|---|")
            for idx, s in enumerate(sem_students, 1):
                dept_code = dept_map.get(s.department_id).code if s.department_id in dept_map else "CSE"
                name_email = ".".join(s.name.lower().split()) + "@gkce.edu.in"
                roll_email = f"{s.roll_number.lower()}@gkce.edu.in"
                content.append(f"| {idx} | `{s.roll_number}` | {s.name} | **{dept_code}** | {s.section} | `{name_email}` | `{roll_email}` | `gkce@1234` |")
            content.append("")
            content.append("---")
            content.append("")
            sec_num += 1

        total_active = 1 + len(invigilator_users) + len(all_students)
        content.append(f"**Total Active Accounts**: {total_active} (1 Root Administrator + {len(invigilator_users)} Invigilators + {len(all_students)} Students)")
        content.append("")

        target_file = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "CREDENTIALS.md"))
        with open(target_file, "w", encoding="utf-8") as f:
            f.write("\n".join(content))

        print(f"[SUCCESS] CREDENTIALS.md updated: {target_file}")
        print(f"Total entries: {total_active} accounts.")
        return True
    finally:
        db.close()


if __name__ == "__main__":
    generate()
