"""
Script to safely purge student records from GKCE Exam Cell Database.

Deletes:
- Student seating allocations (StudentAllocation)
- Student attendance records (AttendanceRecord)
- Student exam registrations (ExamStudent)
- Student push notification subscriptions (PushSubscription)
- Student profile records (Student)
- Student user authentication accounts (User where role == 'STUDENT')

Preserves:
- Root Administrator account (admin@gkce.edu.in)
- Faculty Invigilators & accounts (Invigilator & User where role == 'INVIGILATOR')
- Physical Examination Halls, Benches, and Seats (Room, Bench, Seat)
- Academic Departments (CSE, ECE, EEE, MECH, CIVIL, MBA)
- Exam schedules / definitions (Exam)
"""
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from app.db.session import SessionLocal
from app.models.user import User
from app.models.academic import Student
from app.models.exam import ExamStudent
from app.models.seating import StudentAllocation, AttendanceRecord
from app.models.push_subscription import PushSubscription


def purge_students(db: Session, dry_run: bool = False):
    print("=" * 60)
    print("GKCE Exam Cell: Purge Student Data Operation")
    print(f"Mode: {'DRY RUN (no changes)' if dry_run else 'LIVE EXECUTION'}")
    print("=" * 60)

    try:
        # 1. Query current counts
        student_count = db.query(Student).count()
        student_user_count = db.query(User).filter(User.role == "STUDENT").count()
        st_alloc_count = db.query(StudentAllocation).count()
        exam_reg_count = db.query(ExamStudent).count()
        attendance_count = db.query(AttendanceRecord).count()

        # Find student user IDs for push subscription cleanup
        student_user_ids = db.scalars(
            select(User.id).where(User.role == "STUDENT")
        ).all()
        push_count = (
            db.query(PushSubscription)
            .filter(PushSubscription.user_id.in_(student_user_ids))
            .count()
            if student_user_ids
            else 0
        )

        print(f"Found records to purge:")
        print(f"  - Students Profile Records: {student_count}")
        print(f"  - Student User Accounts:    {student_user_count}")
        print(f"  - Student Seating Allocations: {st_alloc_count}")
        print(f"  - Exam Registrations:       {exam_reg_count}")
        print(f"  - Attendance Records:       {attendance_count}")
        print(f"  - Push Subscriptions:       {push_count}")

        if dry_run:
            print("\n[DRY RUN] No changes were made to the database.")
            return

        # 2. Delete child records
        del_attend = db.execute(delete(AttendanceRecord)).rowcount
        del_st_alloc = db.execute(delete(StudentAllocation)).rowcount
        del_exam_reg = db.execute(delete(ExamStudent)).rowcount

        if student_user_ids:
            del_push = db.execute(
                delete(PushSubscription).where(
                    PushSubscription.user_id.in_(student_user_ids)
                )
            ).rowcount
        else:
            del_push = 0

        # 3. Delete student records
        del_students = db.execute(delete(Student)).rowcount

        # 4. Delete student users
        del_users = db.execute(
            delete(User).where(User.role == "STUDENT")
        ).rowcount

        db.commit()

        print("\n[PURGED SUCCESSFULLY]:")
        print(f"  - Cleared {del_st_alloc} student allocations")
        print(f"  - Cleared {del_attend} attendance records")
        print(f"  - Cleared {del_exam_reg} exam registrations")
        print(f"  - Cleared {del_push} push subscriptions")
        print(f"  - Cleared {del_students} student profiles")
        print(f"  - Cleared {del_users} student login accounts")
        print("=" * 60)
        print("Student data purge complete! Database is ready for fresh data.")
        print("=" * 60)

    except Exception as e:
        db.rollback()
        print(f"[ERROR] Failed to purge student data: {e}")
        raise e


if __name__ == "__main__":
    is_dry = "--dry-run" in sys.argv
    db = SessionLocal()
    try:
        purge_students(db, dry_run=is_dry)
    finally:
        db.close()
