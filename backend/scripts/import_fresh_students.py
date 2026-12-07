"""
Bulk Import Fresh Student Master Data into GKCE Exam Cell Database.

Imports 485 students across 3 batches:
- 2025 Batch (2nd Year, Semester 3)
- 2024 Batch (3rd Year, Semester 5)
- 2023 Batch (4th Year, Semester 7)

Generates User credentials:
- Username: Roll Number (e.g. 25F81A4701)
- Institutional Email: {roll.lower()}@gkce.edu.in
- Password: gkce@1234
- Role: STUDENT
"""
import os
import sys
import json
import time

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import select
from sqlalchemy.orm import Session
from app.db.session import SessionLocal
from app.core.security import get_password_hash
from app.models.academic import Department, Student
from app.models.user import User


def format_student_name(raw_name: str) -> str:
    cleaned = " ".join(raw_name.replace(".", " ").split())
    # Convert to Title Case for clean presentation
    return cleaned.title()


def ensure_departments(db: Session):
    standard_depts = [
        ("CSE", "Computer Science & Engineering"),
        ("ECE", "Electronics & Communication Engineering"),
        ("EEE", "Electrical & Electronics Engineering"),
        ("MECH", "Mechanical Engineering"),
        ("CIVIL", "Civil Engineering"),
        ("MBA", "Master of Business Administration"),
        ("AI-DS", "Computer Science & Engineering (AI & DS)"),
        ("AI-ML", "Computer Science & Engineering (AI & ML)"),
    ]

    existing = {d.code: d for d in db.query(Department).all()}
    for code, name in standard_depts:
        if code not in existing:
            new_dept = Department(code=code, name=name)
            db.add(new_dept)
            db.flush()
            existing[code] = new_dept
            print(f"[CREATED] Department: {code} - {name}")

    db.commit()
    return existing


def import_fresh_students():
    input_file = os.path.join(os.path.dirname(__file__), "fresh_students_master.json")
    if not os.path.exists(input_file):
        print(f"[ERROR] Input file not found: {input_file}")
        return False

    with open(input_file, "r", encoding="utf-8") as f:
        master_data = json.load(f)

    db: Session = SessionLocal()
    t0 = time.time()
    try:
        dept_map = ensure_departments(db)

        # Year to semester mapping in 2026-2027 academic year
        sem_map = {
            "2025": 3,  # 2nd Year
            "2024": 5,  # 3rd Year
            "2023": 7,  # 4th Year
        }

        # Branch to (dept_code, default_section)
        branch_mapping = {
            "CSE-A": ("CSE", "A"),
            "CSE-B": ("CSE", "B"),
            "CSE-AI-DS": ("AI-DS", "AI-DS"),
            "CSE-AI-ML": ("AI-ML", "AI-ML"),
            "ECE": ("ECE", "A"),
            "ME": ("MECH", "A"),
            "EEE": ("EEE", "A"),
            "CE": ("CIVIL", "A"),
        }

        pw_hash = get_password_hash("gkce@1234")
        years = master_data.get("years", {})

        total_imported = 0
        batch_summary = {}

        for year_str, branches in sorted(years.items()):
            sem = sem_map.get(year_str, 5)
            batch_count = 0

            for branch_key, sections in branches.items():
                target_dept_code, fallback_sec = branch_mapping.get(
                    branch_key, ("CSE", "A")
                )
                dept = dept_map.get(target_dept_code)
                if not dept:
                    dept = dept_map["CSE"]

                for sec_key, student_list in sections.items():
                    # Determine section name
                    if sec_key in ("A", "B", "C", "AI-DS", "AI-ML"):
                        sec_name = sec_key
                    elif fallback_sec:
                        sec_name = fallback_sec
                    else:
                        sec_name = "A"

                    for st_item in student_list:
                        roll = st_item["roll_no"].strip().upper()
                        raw_name = st_item["name"].strip()
                        formatted_name = format_student_name(raw_name)
                        email = f"{roll.lower()}@gkce.edu.in"

                        # Create User account
                        user = User(
                            email=email,
                            username=roll,
                            hashed_password=pw_hash,
                            role="STUDENT",
                            full_name=formatted_name,
                            is_active=True,
                        )
                        db.add(user)
                        db.flush()

                        # Create Student profile
                        student = Student(
                            user_id=user.id,
                            roll_number=roll,
                            name=formatted_name,
                            department_id=dept.id,
                            semester=sem,
                            section=sec_name,
                            academic_year="2026-2027",
                            email=email,
                            phone="",
                        )
                        db.add(student)

                        total_imported += 1
                        batch_count += 1

            batch_summary[year_str] = batch_count

        db.commit()
        elapsed = round(time.time() - t0, 2)

        print("=" * 65)
        print("GKCE Exam Cell: Fresh Student Master Data Import Complete")
        print("=" * 65)
        print(f"Total Students Successfully Imported: {total_imported} in {elapsed}s")
        for yr, cnt in sorted(batch_summary.items()):
            sem = sem_map.get(yr, 5)
            yr_label = "2nd Year" if sem == 3 else ("3rd Year" if sem == 5 else "4th Year")
            print(f"  â€¢ {yr} Batch ({yr_label}, Sem {sem}): {cnt} Students")
        print(f"Default Student Password: gkce@1234")
        print(f"Default Student Email Pattern: <roll_number>@gkce.edu.in")
        print("=" * 65)
        return True

    except Exception as e:
        db.rollback()
        print(f"[ERROR] Import failed: {e}")
        raise e
    finally:
        db.close()


if __name__ == "__main__":
    import_fresh_students()
