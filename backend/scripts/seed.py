"""
Database Initialization and Administration CLI for GKCE Exam Cell Automation System
"""
import sys
import os
import argparse

# Add backend directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import select, or_
from sqlalchemy.orm import Session
from app.db.session import SessionLocal, engine
from app.db.base import Base
from app.db.init_db import init_db, create_admin_user
from app.core.security import get_password_hash
from app.models.user import User
from app.models.academic import Department, Student, Invigilator
from app.models.infrastructure import Room, Bench, Seat
from app.models.exam import Exam, ExamStudent
from app.models.seating import StudentAllocation
from app.algorithms.seating_engine import SeatingEngine

_FIRST_NAMES = [
    "Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ayaan",
    "Krishna", "Ishaan", "Shaurya", "Atharv", "Pranav", "Karthik", "Rohan", "Siddharth",
    "Ananya", "Diya", "Saanvi", "Aadhya", "Kiara", "Pari", "Myra", "Navya",
    "Kavya", "Divya", "Sneha", "Pooja", "Harika", "Meghana", "Keerthi", "Nandini",
]
_LAST_NAMES = [
    "Sharma", "Patel", "Reddy", "Naidu", "Rao", "Varma", "Kumar", "Nair",
    "Iyer", "Menon", "Chowdary", "Goud", "Prasad", "Murthy", "Sastry", "Babu",
]


def _realistic_student_name(roll: str, idx: int) -> str:
    if roll == "23CS001":
        return "Aarav Sharma"
    if roll == "23CS042":
        return "Aarav Patel"
    first = _FIRST_NAMES[idx % len(_FIRST_NAMES)]
    last = _LAST_NAMES[(idx // len(_FIRST_NAMES) + idx) % len(_LAST_NAMES)]
    return f"{first} {last}"


def seed_demo_data(db: Session):
    """
    Populate standard GKCE demonstration and institutional data:
    - Root Administrator: root@gkce.edu.in (Password: gkce@1234)
    - Faculty Invigilators: prof.sharma@gkce.edu.in (Password: Faculty@123)
    - Students: 23cs001@student.gkce.edu.in (Password: Student@123) across Sem 3 & Sem 5 (including MBA)
    - Examination Halls: 22 GKCE halls (001-007, 101-110, 211-213, AV-1, AV-2) with 24 benches each
    - Exams: MID-1, MID-2, SEM Regular & Supplementary
    - Pre-seeded roll-number-wise MID & SEM seating grids and invigilator allocations
    """
    print("Seeding standard GKCE demonstration data...")
    Base.metadata.create_all(bind=engine)

    depts_data = [
        ("CSE",   "Computer Science & Engineering"),
        ("ECE",   "Electronics & Communication Engineering"),
        ("EEE",   "Electrical & Electronics Engineering"),
        ("MECH",  "Mechanical Engineering"),
        ("CIVIL", "Civil Engineering"),
        ("MBA",   "Master of Business Administration"),
    ]
    dept_objs = {}
    for code, name in depts_data:
        existing = db.execute(select(Department).where(Department.code == code)).scalar_one_or_none()
        if not existing:
            dept = Department(code=code, name=name)
            db.add(dept)
            db.flush()
            dept_objs[code] = dept
        else:
            dept_objs[code] = existing

    # Root Admin
    admin_pw = get_password_hash("gkce@1234")
    existing_root = db.execute(select(User).where(or_(User.email == "root@gkce.edu.in", User.username == "root"))).scalar_one_or_none()
    if not existing_root:
        root_user = User(
            email="root@gkce.edu.in",
            username="root",
            hashed_password=admin_pw,
            role="ROOT",
            full_name="Root Administrator"
        )
        db.add(root_user)
    else:
        existing_root.hashed_password = admin_pw
        existing_root.is_active = True

    # Rooms & Benches (22 GKCE physical examination halls, 24 benches x 2 seats = 48 capacity each)
    rooms_config = [
        ("001", "1st B.Tech", "Ground Floor"),
        ("002", "1st B.Tech", "Ground Floor"),
        ("003", "1st B.Tech", "Ground Floor"),
        ("004", "1st B.Tech", "Ground Floor"),
        ("005", "1st B.Tech", "Ground Floor"),
        ("006", "1st B.Tech", "Ground Floor"),
        ("007", "1st B.Tech", "Ground Floor"),
        ("101", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("102", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("103", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("104", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("105", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("106", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("107", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("108", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("109", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("110", "Main Block (2nd B.Tech - MBA)", "1st Floor"),
        ("211", "Main Block (2nd B.Tech - MBA)", "2nd Floor"),
        ("212", "Main Block (2nd B.Tech - MBA)", "2nd Floor"),
        ("213", "Main Block (2nd B.Tech - MBA)", "2nd Floor"),
        ("AV-1", "Main Block (2nd B.Tech - MBA)", "Ground Floor"),
        ("AV-2", "Main Block (2nd B.Tech - MBA)", "Ground Floor"),
    ]
    existing_rooms = {r.room_number: r for r in db.execute(select(Room)).scalars().all()}
    new_rooms = []
    for r_num, block, floor in rooms_config:
        if r_num not in existing_rooms:
            room = Room(
                room_number=r_num,
                block=block,
                floor=floor,
                total_benches=24,
                seats_per_bench=2,
                capacity=48,
                status="AVAILABLE"
            )
            db.add(room)
            new_rooms.append((r_num, room))
    if new_rooms:
        db.flush()
        all_benches = []
        for r_num, room in new_rooms:
            existing_rooms[r_num] = room
            for b_num in range(1, 25):
                col_idx = ((b_num - 1) % 4) + 1
                row_idx = ((b_num - 1) // 4) + 1
                bench = Bench(
                    room_id=room.id,
                    bench_number=b_num,
                    row_index=row_idx,
                    col_index=col_idx
                )
                all_benches.append(bench)
        db.add_all(all_benches)
        db.flush()

        all_seats = []
        for bench in all_benches:
            all_seats.append(Seat(bench_id=bench.id, seat_number=1, seat_label="Seat 01"))
            all_seats.append(Seat(bench_id=bench.id, seat_number=2, seat_label="Seat 02"))
        db.add_all(all_seats)
        db.flush()

    # Faculty (with subjects_handled for conflict-of-interest-free invigilator assignment)
    faculty_data = [
        ("prof.sharma@gkce.edu.in",   "FAC-CSE-001", "Dr. Ramesh Sharma",     "CSE",   "Professor & Head",    "CS301,CS201"),
        ("prof.anitha@gkce.edu.in",   "FAC-CSE-002", "Prof. Anitha Devi",     "CSE",   "Associate Professor", "CS302,MAT301"),
        ("prof.varma@gkce.edu.in",    "FAC-ECE-003", "Prof. K. Varma",        "ECE",   "Associate Professor", "EC301,EC201"),
        ("prof.lakshmi@gkce.edu.in",  "FAC-ECE-004", "Dr. Lakshmi Narayana",  "ECE",   "Assistant Professor", "EC302"),
        ("prof.kumar@gkce.edu.in",    "FAC-EE-005",  "Dr. P. Kumar",          "EEE",   "Professor",           "EE301,EE302"),
        ("prof.reddy@gkce.edu.in",    "FAC-ME-006",  "Prof. M. Reddy",        "MECH",  "Associate Professor", "ME301,ME302"),
        ("prof.rao@gkce.edu.in",      "FAC-CE-007",  "Dr. S. Rao",            "CIVIL", "Assistant Professor", "CE301,CE302"),
        ("prof.srinivas@gkce.edu.in", "FAC-MBA-008", "Dr. V. Srinivas",       "MBA",   "Professor",           "MB301"),
        ("prof.shankar@gkce.edu.in",  "FAC-HNS-009", "Dr. B. Shankar",        "CSE",   "Assistant Professor", "MAT302"),
        ("prof.padma@gkce.edu.in",    "FAC-HNS-010", "Prof. Padmavathi K.",   "ECE",   "Assistant Professor", ""),
    ]
    fac_pw = get_password_hash("Faculty@123")
    existing_users = {u.email: u for u in db.execute(select(User).where(User.email.in_([f[0] for f in faculty_data]))).scalars().all()}
    new_fac_users = []
    fac_meta = []
    for email, fac_id, name, dept_code, desig, subjects in faculty_data:
        if email in existing_users:
            existing_users[email].hashed_password = fac_pw
        else:
            u = User(email=email, username=fac_id, hashed_password=fac_pw, role="INVIGILATOR", full_name=name)
            new_fac_users.append(u)
            fac_meta.append((fac_id, name, dept_objs[dept_code].id, desig, email, subjects))
    if new_fac_users:
        db.add_all(new_fac_users)
        db.flush()
        inv_objs = []
        for u, (fac_id, name, dept_id, desig, email, subjects) in zip(new_fac_users, fac_meta):
            inv = Invigilator(
                user_id=u.id,
                faculty_id=fac_id,
                name=name,
                department_id=dept_id,
                designation=desig,
                email=email,
                phone="+91 98765 43210",
                subjects_handled=subjects,
            )
            inv_objs.append(inv)
        db.add_all(inv_objs)
        db.flush()

    # Exams (MID-1, MID-2, SEM Regular, SEM Supplementary)
    exams_data = [
        ("MAT301", "Mathematics - III (Mid-1 Exam)",            "2026-09-15", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "ALL",   "MID", "MID_1"),
        ("CS301",  "Data Structures & Algorithms (Mid-2)",      "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "CSE",   "MID", "MID_2"),
        ("EC301",  "Digital Signal Processing (Mid-2)",         "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "ECE",   "MID", "MID_2"),
        ("CE301",  "Structural Analysis (Mid-2)",               "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "CIVIL", "MID", "MID_2"),
        ("ME301",  "Heat Transfer & Thermodynamics (Mid-2)",    "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "MECH",  "MID", "MID_2"),
        ("EE301",  "Power Systems & Control (Mid-2)",           "2026-09-28", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "EEE",   "MID", "MID_2"),
        ("CS201",  "Object Oriented Programming (Mid-1)",       "2026-09-16", "10:00 AM", "01:00 PM", "Morning (FN)",   3, "SCHEDULED", "CSE",   "MID", "MID_1"),
        ("EC201",  "Electronic Devices & Circuits (Mid-1)",     "2026-09-16", "10:00 AM", "01:00 PM", "Morning (FN)",   3, "SCHEDULED", "ECE",   "MID", "MID_1"),
        ("MB301",  "Financial Management (Mid-1)",              "2026-09-16", "10:00 AM", "01:00 PM", "Morning (FN)",   3, "SCHEDULED", "MBA",   "MID", "MID_1"),
        ("MAT302", "Mathematics - III (Semester Regular)",      "2026-10-15", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "ALL",   "SEM", "REGULAR"),
        ("CS302",  "Operating Systems (Semester Regular)",      "2026-10-18", "02:00 PM", "05:00 PM", "Afternoon (AN)", 5, "SCHEDULED", "CSE",   "SEM", "REGULAR"),
        ("EC302",  "VLSI Design (Semester Regular)",            "2026-10-18", "02:00 PM", "05:00 PM", "Afternoon (AN)", 5, "SCHEDULED", "ECE",   "SEM", "REGULAR"),
        ("EE302",  "Electrical Machines (Semester Regular)",    "2026-10-18", "02:00 PM", "05:00 PM", "Afternoon (AN)", 5, "SCHEDULED", "EEE",   "SEM", "REGULAR"),
        ("ME302",  "Machine Design (Semester Regular)",         "2026-10-18", "02:00 PM", "05:00 PM", "Afternoon (AN)", 5, "SCHEDULED", "MECH",  "SEM", "REGULAR"),
        ("CE302",  "Geotechnical Engineering (Sem Regular)",    "2026-10-18", "02:00 PM", "05:00 PM", "Afternoon (AN)", 5, "SCHEDULED", "CIVIL", "SEM", "REGULAR"),
        ("CS301S", "Data Structures (Sem Supplementary)",       "2026-10-22", "10:00 AM", "01:00 PM", "Morning (FN)",   5, "SCHEDULED", "SUPP",  "SEM", "SUPPLEMENTARY"),
    ]
    exam_objs = {}
    new_exams = []
    for code, name, dt, st_time, end_time, sess, sem, stat, dept_target, ex_type, ex_subdiv in exams_data:
        ex = db.execute(select(Exam).where(Exam.subject_code == code, Exam.exam_type == ex_type)).scalar_one_or_none()
        if not ex:
            ex = Exam(
                subject_code=code,
                subject_name=name,
                exam_type=ex_type,
                exam_subdivision=ex_subdiv,
                exam_date=dt,
                start_time=st_time,
                end_time=end_time,
                session=sess,
                academic_year="2026-2027",
                semester=sem,
                status=stat
            )
            new_exams.append((code, ex))
        else:
            exam_objs[code] = ex
    if new_exams:
        db.add_all([ex for _, ex in new_exams])
        db.flush()
        for code, ex in new_exams:
            exam_objs[code] = ex

    # Students across Sem 5 and Sem 3 (240 total)
    student_pw = get_password_hash("Student@123")
    branch_specs = [
        ("CSE",   "23CS", 48, 5),
        ("ECE",   "23EC", 36, 5),
        ("CIVIL", "23CE", 24, 5),
        ("MECH",  "23ME", 24, 5),
        ("EEE",   "23EE", 24, 5),
        ("CSE",   "24CS", 36, 3),
        ("ECE",   "24EC", 24, 3),
        ("MBA",   "24MB", 24, 3),
    ]
    all_rolls = []
    for dept_code, prefix, count, sem_num in branch_specs:
        for num in range(1, count + 1):
            all_rolls.append(f"{prefix}{num:03d}")

    existing_rolls = set(db.execute(select(Student.roll_number).where(Student.roll_number.in_(all_rolls))).scalars().all())

    new_st_users = []
    st_meta = []
    global_idx = 0
    for dept_code, prefix, count, sem_num in branch_specs:
        dept = dept_objs[dept_code]
        for num in range(1, count + 1):
            roll = f"{prefix}{num:03d}"
            global_idx += 1
            if roll in existing_rolls:
                continue
            st_name = _realistic_student_name(roll, global_idx)
            email = f"{roll.lower()}@student.gkce.edu.in"
            u = User(email=email, username=roll, hashed_password=student_pw, role="STUDENT", full_name=st_name)
            new_st_users.append(u)
            st_meta.append((roll, st_name, dept.id, num, email, dept_code, sem_num))

    if new_st_users:
        db.add_all(new_st_users)
        db.flush()

        new_students = []
        for u, (roll, st_name, dept_id, num, email, dept_code, sem_num) in zip(new_st_users, st_meta):
            st = Student(
                user_id=u.id,
                roll_number=roll,
                name=st_name,
                department_id=dept_id,
                semester=sem_num,
                section="A" if num <= 24 else "B",
                academic_year="2026-2027",
                email=email,
                phone=f"+91 98765 {num:05d}"
            )
            new_students.append((st, dept_code, sem_num))

        db.add_all([st for st, _, _ in new_students])
        db.flush()

        sem5_dept_mid2 = {"CSE": "CS301", "ECE": "EC301", "CIVIL": "CE301", "MECH": "ME301", "EEE": "EE301"}
        sem5_dept_sem2 = {"CSE": "CS302", "ECE": "EC302", "CIVIL": "CE302", "MECH": "ME302", "EEE": "EE302"}
        sem3_dept_mid1 = {"CSE": "CS201", "ECE": "EC201", "MBA": "MB301"}
        supp_rolls = {"23CS005", "23CS019", "23CS031", "23EC007", "23EC028", "23EE004", "23ME011", "23CE003"}

        exam_regs = []
        for st, dept_code, sem_num in new_students:
            if sem_num == 5:
                if "MAT301" in exam_objs:
                    exam_regs.append(ExamStudent(exam_id=exam_objs["MAT301"].id, student_id=st.id))
                if "MAT302" in exam_objs:
                    exam_regs.append(ExamStudent(exam_id=exam_objs["MAT302"].id, student_id=st.id))
                mid2_code = sem5_dept_mid2.get(dept_code)
                if mid2_code and mid2_code in exam_objs:
                    exam_regs.append(ExamStudent(exam_id=exam_objs[mid2_code].id, student_id=st.id))
                sem2_code = sem5_dept_sem2.get(dept_code)
                if sem2_code and sem2_code in exam_objs:
                    exam_regs.append(ExamStudent(exam_id=exam_objs[sem2_code].id, student_id=st.id))
                if st.roll_number in supp_rolls and "CS301S" in exam_objs:
                    exam_regs.append(ExamStudent(exam_id=exam_objs["CS301S"].id, student_id=st.id))
            elif sem_num == 3:
                mid1_code = sem3_dept_mid1.get(dept_code)
                if mid1_code and mid1_code in exam_objs:
                    exam_regs.append(ExamStudent(exam_id=exam_objs[mid1_code].id, student_id=st.id))

        if exam_regs:
            db.add_all(exam_regs)
            db.flush()

    db.commit()

    # Pre-seed roll-number-wise MID-2 and SEM Regular seating grids if not already allocated
    seating_engine = SeatingEngine(db)

    mid2_codes = ["CS301", "EC301", "CE301", "ME301", "EE301"]
    mid2_exam_ids = [exam_objs[c].id for c in mid2_codes if c in exam_objs]
    mid2_rooms = [existing_rooms[r].id for r in ["101", "102", "103", "104"] if r in existing_rooms]
    if mid2_exam_ids and mid2_rooms:
        has_mid_alloc = db.execute(
            select(StudentAllocation.id).where(StudentAllocation.exam_id.in_(mid2_exam_ids)).limit(1)
        ).first()
        if not has_mid_alloc:
            seating_engine.run_allocation(
                exam_ids=mid2_exam_ids,
                room_ids=mid2_rooms,
                exam_type="MID",
                exam_subdivision="MID_2",
                arrangement_direction="COLUMN_WISE",
                shuffle_students=False,
                auto_assign_invigilators=True,
            )

    if "MAT302" in exam_objs:
        sem_exam_id = exam_objs["MAT302"].id
        sem_rooms = [
            existing_rooms[r].id
            for r in ["105", "106", "107", "108", "109", "110", "211"]
            if r in existing_rooms
        ]
        if sem_rooms:
            has_sem_alloc = db.execute(
                select(StudentAllocation.id).where(StudentAllocation.exam_id == sem_exam_id).limit(1)
            ).first()
            if not has_sem_alloc:
                seating_engine.run_allocation(
                    exam_id=sem_exam_id,
                    room_ids=sem_rooms,
                    exam_type="SEM",
                    exam_subdivision="REGULAR",
                    arrangement_direction="COLUMN_WISE",
                    shuffle_students=False,
                    auto_assign_invigilators=True,
                )

    print("Demo data successfully seeded into database.")

from clear_fake_data import clear_all_fake_data

def main():
    parser = argparse.ArgumentParser(description="GKCE Exam Cell Database Management CLI")
    parser.add_argument(
        "--create-admin",
        action="store_true",
        help="Create or update an administrative account"
    )
    parser.add_argument(
        "--demo",
        action="store_true",
        help="Seed full demonstration database with admin, faculty, students, rooms, and exams"
    )
    parser.add_argument(
        "--clear-data",
        action="store_true",
        help="Purge all fake / demonstration data (students, invigilators, rooms, exams, allocations)"
    )
    parser.add_argument(
        "--email",
        type=str,
        help="Administrator email address"
    )
    parser.add_argument(
        "--password",
        type=str,
        help="Administrator password"
    )
    parser.add_argument(
        "--name",
        type=str,
        default="Controller of Examinations",
        help="Administrator full name"
    )
    args = parser.parse_args()

    db = SessionLocal()
    try:
        init_db(db)

        if args.clear_data:
            clear_all_fake_data(db)
        elif args.demo:
            seed_demo_data(db)
        elif args.create_admin:
            if not args.email or not args.password:
                print("Error: --email and --password are required when using --create-admin.")
                sys.exit(1)
            admin = create_admin_user(
                db=db,
                email=args.email.strip(),
                password=args.password,
                username="admin",
                full_name=args.name
            )
            print(f"Administrator successfully created/updated: {admin.email}")
        else:
            print("Database initialized with standard schema and departments.")
            print("To seed complete demo data, run: python seed.py --demo")
    except Exception as e:
        print(f"Database error: {e}")
        raise e
    finally:
        db.close()

if __name__ == "__main__":
    main()
