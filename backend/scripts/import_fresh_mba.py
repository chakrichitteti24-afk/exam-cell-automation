"""
Import Fresh MBA Students into GKCE Exam Cell Database.

Imports 108 MBA students:
- MBA Section A: 58 students (25F81E0001 - 25F81E0060)
- MBA Section B: 50 students (25F81E0061 - 25F81E00B0)
Department: MBA (Master of Business Administration)
Semester: 3 (Academic Year: 2026-2027)
Credentials: {roll.lower()}@gkce.edu.in / gkce@1234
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
    return cleaned.title()


def import_mba_students():
    input_file = os.path.join(os.path.dirname(__file__), "fresh_mba_students.json")
    if not os.path.exists(input_file):
        print(f"[ERROR] File not found: {input_file}")
        return False

    with open(input_file, "r", encoding="utf-8") as f:
        data = json.load(f)

    db: Session = SessionLocal()
    t0 = time.time()
    try:
        mba_dept = db.execute(select(Department).where(Department.code == "MBA")).scalars().first()
        if not mba_dept:
            mba_dept = Department(code="MBA", name="Master of Business Administration")
            db.add(mba_dept)
            db.flush()

        pw_hash = get_password_hash("gkce@1234")
        years = data.get("years", {})

        total_imported = 0
        section_counts = {"A": 0, "B": 0}

        for yr_key, branches in years.items():
            for branch_key, sections in branches.items():
                for sec_key, student_list in sections.items():
                    sec = sec_key.upper().strip()
                    for item in student_list:
                        roll = item["roll_no"].strip().upper()
                        raw_name = item["name"].strip()
                        formatted_name = format_student_name(raw_name)
                        email = f"{roll.lower()}@gkce.edu.in"

                        # Check if roll number already exists
                        existing = db.execute(select(Student).where(Student.roll_number == roll)).scalar_one_or_none()
                        if existing:
                            continue

                        # Check if user email / username exists
                        existing_user = db.execute(select(User).where((User.username == roll) | (User.email == email))).scalar_one_or_none()
                        if existing_user:
                            user_id = existing_user.id
                        else:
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
                            user_id = user.id

                        student = Student(
                            user_id=user_id,
                            roll_number=roll,
                            name=formatted_name,
                            department_id=mba_dept.id,
                            semester=3,
                            section=sec,
                            academic_year="2026-2027",
                            email=email,
                            phone="",
                        )
                        db.add(student)
                        total_imported += 1
                        section_counts[sec] = section_counts.get(sec, 0) + 1

        db.commit()
        elapsed = round(time.time() - t0, 2)

        print("=" * 65)
        print("GKCE Exam Cell: MBA Students Master Data Import Complete")
        print("=" * 65)
        print(f"Total MBA Students Successfully Imported: {total_imported} in {elapsed}s")
        print(f"  â€¢ MBA Section A: {section_counts.get('A', 0)} Students")
        print(f"  â€¢ MBA Section B: {section_counts.get('B', 0)} Students")
        print(f"Default Student Password: gkce@1234")
        print("=" * 65)
        return True

    except Exception as e:
        db.rollback()
        print(f"[ERROR] Import failed: {e}")
        raise e
    finally:
        db.close()


if __name__ == "__main__":
    import_mba_students()
