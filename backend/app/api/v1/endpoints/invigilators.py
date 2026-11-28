from typing import List
import io
import json
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, status
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.db.session import get_db
from app.api.deps import require_role, get_current_user
from app.core.security import get_password_hash
from app.models.user import User
from app.models.academic import Invigilator, Department, Student
from app.models.seating import InvigilatorAllocation, AttendanceRecord, StudentAllocation
from app.models.exam import Exam
from app.models.infrastructure import Room
from app.schemas.invigilator import InvigilatorCreate, InvigilatorResponse, DutyAssignmentResponse, DutyAssignRequest, DutyAssignResult

router = APIRouter()

@router.get("/", response_model=List[InvigilatorResponse])
def list_invigilators(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    List faculty invigilators with their assigned duties.
    Restricted to ROOT administrators.
    """
    invigilators = db.execute(select(Invigilator)).scalars().all()
    
    from sqlalchemy import func
    # Bulk fetch departments
    all_depts = db.execute(select(Department)).scalars().all()
    dept_map = {d.id: d.code for d in all_depts}
    
    # Bulk fetch latest allocations per invigilator (first one)
    inv_ids = [inv.id for inv in invigilators]
    all_allocs = db.execute(
        select(InvigilatorAllocation).where(InvigilatorAllocation.invigilator_id.in_(inv_ids))
    ).scalars().all() if inv_ids else []
    # Map invigilator_id -> first allocation
    alloc_map = {}
    for a in all_allocs:
        if a.invigilator_id not in alloc_map:
            alloc_map[a.invigilator_id] = a

    # Bulk fetch rooms for the allocations
    room_ids = list({a.room_id for a in alloc_map.values()})
    rooms = db.execute(select(Room).where(Room.id.in_(room_ids))).scalars().all() if room_ids else []
    room_map = {r.id: r for r in rooms}

    results = []
    for inv in invigilators:
        dept_code = dept_map.get(inv.department_id)
        alloc = alloc_map.get(inv.id)
        room_str = None
        if alloc:
            room = room_map.get(alloc.room_id)
            if room:
                room_str = f"Room {room.room_number} ({room.block})"

        results.append(
            InvigilatorResponse(
                id=inv.id,
                user_id=inv.user_id,
                faculty_id=inv.faculty_id,
                name=inv.name,
                department_id=inv.department_id,
                department_code=dept_code,
                designation=inv.designation,
                email=inv.email,
                phone=inv.phone,
                assigned_room=room_str,
                subjects_handled=getattr(inv, "subjects_handled", "") or ""
            )
        )
    return results

@router.post("/", response_model=InvigilatorResponse, status_code=status.HTTP_201_CREATED)
def create_invigilator(
    payload: InvigilatorCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Register a faculty invigilator and generate login credentials.
    Restricted to ROOT administrators.
    """
    existing = db.execute(select(Invigilator).where(Invigilator.faculty_id == payload.faculty_id)).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail=f"Faculty with ID '{payload.faculty_id}' already exists.")

    pwd = payload.password or "Faculty@123"

    # Create User account
    user = User(
        email=payload.email,
        username=payload.faculty_id,
        hashed_password=get_password_hash(pwd),
        role="INVIGILATOR",
        full_name=payload.name
    )
    db.add(user)
    db.flush()

    inv = Invigilator(
        user_id=user.id,
        faculty_id=payload.faculty_id,
        name=payload.name,
        department_id=payload.department_id,
        designation=payload.designation,
        email=payload.email,
        phone=payload.phone
    )
    db.add(inv)
    db.commit()
    db.refresh(inv)

    dept = db.execute(select(Department).where(Department.id == inv.department_id)).scalar_one_or_none()
    return InvigilatorResponse(
        id=inv.id,
        user_id=inv.user_id,
        faculty_id=inv.faculty_id,
        name=inv.name,
        department_id=inv.department_id,
        department_code=dept.code if dept else None,
        designation=inv.designation,
        email=inv.email,
        phone=inv.phone,
        subjects_handled=getattr(inv, "subjects_handled", "") or ""
    )

@router.post("/assign", response_model=DutyAssignResult)
def assign_invigilator_duty(
    payload: DutyAssignRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Manually assign, reassign, or unassign a faculty invigilator to an examination hall,
    or auto-distribute duties across all utilized halls.
    Restricted to ROOT administrators.
    """
    from sqlalchemy import delete

    # 1. Determine target exams
    if payload.exam_id:
        target_exam = db.execute(select(Exam).where(Exam.id == payload.exam_id)).scalar_one_or_none()
        if target_exam:
            concurrent = db.execute(
                select(Exam.id).where(
                    Exam.exam_date == target_exam.exam_date,
                    Exam.session == target_exam.session
                )
            ).scalars().all()
            target_exam_ids = list(set([target_exam.id] + list(concurrent)))
        else:
            target_exam_ids = [payload.exam_id]
    else:
        session_exams = db.execute(
            select(Exam.id).where(Exam.status.in_(["ACTIVE", "SCHEDULED"]))
        ).scalars().all()
        target_exam_ids = list(session_exams)

    if not target_exam_ids:
        all_ex = db.execute(select(Exam.id)).scalars().all()
        target_exam_ids = list(all_ex)

    # 2. Case: Auto-distribute
    if payload.auto_distribute:
        import random

        all_rooms = list(db.execute(select(Room).order_by(Room.room_number)).scalars().all())
        all_invigilators = list(db.execute(select(Invigilator)).scalars().all())

        # Determine target rooms (either Root-selected or utilized rooms with student allocations)
        if payload.selected_room_ids and len(payload.selected_room_ids) > 0:
            target_rooms = [r for r in all_rooms if r.id in payload.selected_room_ids]
        else:
            allocated_room_ids = set(
                db.execute(
                    select(StudentAllocation.room_id).where(StudentAllocation.exam_id.in_(target_exam_ids))
                ).scalars().all()
            )
            if allocated_room_ids:
                target_rooms = [r for r in all_rooms if r.id in allocated_room_ids]
            else:
                target_rooms = all_rooms

        # Determine available faculty pool (strictly Root-selected if provided)
        if payload.selected_invigilator_ids and len(payload.selected_invigilator_ids) > 0:
            available_invigilators = [inv for inv in all_invigilators if inv.id in payload.selected_invigilator_ids]
        else:
            available_invigilators = list(all_invigilators)

        # Randomize the faculty pool order for genuine unbiased random allocation
        shuffled_candidates = list(available_invigilators)
        random.shuffle(shuffled_candidates)

        target_room_ids = [r.id for r in target_rooms]

        # Clear prior duty allocations for target rooms
        db.execute(
            delete(InvigilatorAllocation).where(
                InvigilatorAllocation.exam_id.in_(target_exam_ids),
                InvigilatorAllocation.room_id.in_(target_room_ids)
            )
        )
        db.flush()

        from collections import defaultdict
        assigned_invig_ids = set()
        assignments = []
        unassigned_rooms = []

        # Bulk-fetch student allocations, departments, and exams to avoid N+1 queries per room
        room_seated_depts_map = defaultdict(set)
        room_exam_ids_map = defaultdict(set)
        if target_room_ids and target_exam_ids:
            alloc_dept_rows = db.execute(
                select(StudentAllocation.room_id, StudentAllocation.exam_id, Student.department_id)
                .join(Student, Student.id == StudentAllocation.student_id)
                .where(
                    StudentAllocation.room_id.in_(target_room_ids),
                    StudentAllocation.exam_id.in_(target_exam_ids)
                )
            ).all()
            for rm_id, ex_id, dept_id in alloc_dept_rows:
                room_seated_depts_map[rm_id].add(dept_id)
                room_exam_ids_map[rm_id].add(ex_id)

        all_relevant_eids = set(target_exam_ids)
        for eids in room_exam_ids_map.values():
            all_relevant_eids.update(eids)
        exams_by_id = {
            e.id: e
            for e in db.execute(select(Exam).where(Exam.id.in_(all_relevant_eids))).scalars().all()
        } if all_relevant_eids else {}

        def faculty_teaches_subjects(f: Invigilator, codes: set) -> bool:
            sub_str = getattr(f, "subjects_handled", "") or ""
            if not sub_str or not codes:
                return False
            handled = {s.strip().upper() for s in sub_str.split(",") if s.strip()}
            return bool(handled.intersection({c.strip().upper() for c in codes if c}))

        for room in target_rooms:
            seated_dept_ids = room_seated_depts_map.get(room.id, set())
            room_eids = room_exam_ids_map.get(room.id) or set(target_exam_ids)
            room_exams = [exams_by_id[eid] for eid in room_eids if eid in exams_by_id]
            is_sem_exam = any(getattr(e, "exam_type", "") == "SEM" for e in room_exams)
            room_sub_codes = {e.subject_code for e in room_exams if e.subject_code}

            # Preference 1: Unassigned candidate from shuffled pool whose department is NOT in seated_dept_ids and does not teach subject
            eligible_non_subject = [
                inv for inv in shuffled_candidates
                if inv.id not in assigned_invig_ids
                and inv.department_id not in seated_dept_ids
                and not faculty_teaches_subjects(inv, room_sub_codes)
            ]
            # Preference 2: Fallback unassigned candidate (in Sem mode, strictly exclude if they teach subject)
            fallback_pool = [
                inv for inv in shuffled_candidates
                if inv.id not in assigned_invig_ids
                and (not is_sem_exam or not faculty_teaches_subjects(inv, room_sub_codes))
            ]

            chosen = None
            if eligible_non_subject:
                chosen = eligible_non_subject[0]
            elif fallback_pool:
                chosen = fallback_pool[0]

            if chosen:
                assigned_invig_ids.add(chosen.id)
                assignments.append({
                    "invigilator_id": chosen.id,
                    "invigilator_name": chosen.name,
                    "room_id": room.id,
                    "room_number": room.room_number
                })
                for eid in (room_eids or target_exam_ids):
                    alloc = InvigilatorAllocation(
                        exam_id=eid,
                        invigilator_id=chosen.id,
                        room_id=room.id
                    )
                    db.add(alloc)
            else:
                # Shortage: Room placed on Hold (unassigned)
                unassigned_rooms.append(room)

        db.commit()

        unassigned_room_numbers = [r.room_number for r in unassigned_rooms]
        shortage_count = len(unassigned_room_numbers)

        if shortage_count > 0:
            status_str = "SHORTAGE_HOLD"
            message = (
                f"Randomly allocated {len(assignments)} room(s) from {len(available_invigilators)} selected faculty. "
                f"Shortage detected: {shortage_count} room(s) (Room {', '.join(unassigned_room_numbers)}) placed on HOLD without supervisor. "
                f"Root can assign new faculty or standby staff."
            )
        else:
            status_str = "SUCCESS"
            message = (
                f"Randomly allocated {len(assignments)} room(s) from {len(available_invigilators)} selected faculty "
                f"with conflict-of-interest prevention."
            )

        return DutyAssignResult(
            message=message,
            status=status_str,
            assignments=assignments,
            shortage_count=shortage_count,
            unassigned_rooms=unassigned_room_numbers
        )

    # 3. Case: Manual Assignment or Unassignment
    if not payload.invigilator_id:
        raise HTTPException(status_code=400, detail="invigilator_id is required for manual duty assignment.")

    inv = db.execute(select(Invigilator).where(Invigilator.id == payload.invigilator_id)).scalar_one_or_none()
    if not inv:
        raise HTTPException(status_code=404, detail="Invigilator not found.")

    # Remove prior allocations for this invigilator
    db.execute(
        delete(InvigilatorAllocation).where(
            InvigilatorAllocation.invigilator_id == inv.id,
            InvigilatorAllocation.exam_id.in_(target_exam_ids)
        )
    )
    db.flush()

    # If room_id is None, 0, or negative, treat as Unassign (Standby)
    if not payload.room_id or payload.room_id <= 0:
        db.commit()
        return DutyAssignResult(
            message=f"Duty cleared for {inv.name}. Faculty is now on Standby.",
            status="SUCCESS",
            invigilator_id=inv.id,
            invigilator_name=inv.name,
            room_id=None,
            room_number=None,
            assignments=[]
        )

    # Assign to specified room
    room = db.execute(select(Room).where(Room.id == payload.room_id)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="Examination hall not found.")

    # Clear any previous duty assigned to this room for these exams
    db.execute(
        delete(InvigilatorAllocation).where(
            InvigilatorAllocation.room_id == room.id,
            InvigilatorAllocation.exam_id.in_(target_exam_ids)
        )
    )
    db.flush()

    st_allocs = db.execute(
        select(StudentAllocation.exam_id).where(
            StudentAllocation.room_id == room.id,
            StudentAllocation.exam_id.in_(target_exam_ids)
        )
    ).scalars().all()
    applicable_eids = set(st_allocs) if st_allocs else set(target_exam_ids)

    # Enforce Strict Subject-Conflict Invigilation Rule (Strict Sem Policy)
    relevant_exams = db.execute(select(Exam).where(Exam.id.in_(applicable_eids))).scalars().all()
    is_sem_mode = any(getattr(e, "exam_type", "") == "SEM" for e in relevant_exams)
    room_sub_codes = {e.subject_code for e in relevant_exams if e.subject_code}

    def faculty_teaches_subjects_manual(f: Invigilator, codes: set) -> bool:
        sub_str = getattr(f, "subjects_handled", "") or ""
        if not sub_str:
            return False
        handled = {s.strip().upper() for s in sub_str.split(",") if s.strip()}
        return bool(handled.intersection({c.strip().upper() for c in codes if c}))

    if is_sem_mode and faculty_teaches_subjects_manual(inv, room_sub_codes):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Conflict Policy: This faculty member teaches the scheduled exam subject and cannot invigilate in Sem mode."
        )

    for eid in (applicable_eids or target_exam_ids):
        alloc = InvigilatorAllocation(
            exam_id=eid,
            invigilator_id=inv.id,
            room_id=room.id
        )
        db.add(alloc)

    db.commit()
    return DutyAssignResult(
        message=f"{inv.name} manually assigned to Room {room.room_number} ({room.block}).",
        status="SUCCESS",
        invigilator_id=inv.id,
        invigilator_name=inv.name,
        room_id=room.id,
        room_number=room.room_number,
        assignments=[{"invigilator_id": inv.id, "room_id": room.id}]
    )

@router.get("/my-duties", response_model=List[DutyAssignmentResponse])
def get_my_duties(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["INVIGILATOR"]))
):
    """
    Fetch examination duties assigned to the authenticated faculty invigilator.
    Bulk-fetches related models and pre-aggregates student/attendance counts in SQL.
    Restricted to INVIGILATOR role.
    """
    from collections import defaultdict
    from sqlalchemy import func, or_, and_

    inv = db.execute(select(Invigilator).where(Invigilator.user_id == current_user.id)).scalar_one_or_none()
    if not inv:
        raise HTTPException(status_code=404, detail="Invigilator profile not linked to user account.")

    allocations = db.execute(
        select(InvigilatorAllocation).where(InvigilatorAllocation.invigilator_id == inv.id)
    ).scalars().all()
    if not allocations:
        return []

    # Bulk fetch referenced exams and rooms
    exam_ids = list({a.exam_id for a in allocations})
    room_ids = list({a.room_id for a in allocations})
    exams_map = {e.id: e for e in db.execute(select(Exam).where(Exam.id.in_(exam_ids))).scalars().all()}
    rooms_map = {r.id: r for r in db.execute(select(Room).where(Room.id.in_(room_ids))).scalars().all()}

    # Group concurrent sessions
    sessions = list({(e.exam_date, e.session) for e in exams_map.values()})
    session_conditions = [and_(Exam.exam_date == d, Exam.session == s) for d, s in sessions]
    session_exams_list = db.execute(select(Exam).where(or_(*session_conditions))).scalars().all() if session_conditions else []
    session_exams_by_key = defaultdict(list)
    for se in session_exams_list:
        session_exams_by_key[(se.exam_date, se.session)].append(se)

    all_concurrent_exam_ids = [e.id for e in session_exams_list]

    # Pre-aggregate allocation counts per (room_id, exam_id)
    alloc_counts = db.execute(
        select(StudentAllocation.room_id, StudentAllocation.exam_id, func.count(StudentAllocation.id))
        .where(
            StudentAllocation.room_id.in_(room_ids),
            StudentAllocation.exam_id.in_(all_concurrent_exam_ids)
        )
        .group_by(StudentAllocation.room_id, StudentAllocation.exam_id)
    ).all() if all_concurrent_exam_ids else []
    alloc_count_map = {(row[0], row[1]): row[2] for row in alloc_counts}

    # Pre-aggregate attendance counts per (room_id, exam_id, status)
    att_counts = db.execute(
        select(AttendanceRecord.room_id, AttendanceRecord.exam_id, AttendanceRecord.status, func.count(AttendanceRecord.id))
        .where(
            AttendanceRecord.room_id.in_(room_ids),
            AttendanceRecord.exam_id.in_(all_concurrent_exam_ids)
        )
        .group_by(AttendanceRecord.room_id, AttendanceRecord.exam_id, AttendanceRecord.status)
    ).all() if all_concurrent_exam_ids else []
    att_count_map = {(row[0], row[1], row[2]): row[3] for row in att_counts}

    seen_room_exams = set()
    duties = []
    for alloc in allocations:
        exam = exams_map.get(alloc.exam_id)
        room = rooms_map.get(alloc.room_id)
        if not exam or not room:
            continue

        room_key = (room.id, exam.exam_date, exam.session)
        if room_key in seen_room_exams:
            continue
        seen_room_exams.add(room_key)

        session_exams = session_exams_by_key.get((exam.exam_date, exam.session), [exam])
        concurrent_eids = [e.id for e in session_exams]

        # Calculate totals from pre-aggregated dictionary maps
        total_count = sum(alloc_count_map.get((room.id, eid), 0) for eid in concurrent_eids)
        present_count = sum(att_count_map.get((room.id, eid, "PRESENT"), 0) for eid in concurrent_eids)
        absent_count = sum(att_count_map.get((room.id, eid, "ABSENT"), 0) for eid in concurrent_eids)

        subj_code_disp = exam.subject_code if len(session_exams) <= 1 else f"Multi-Exam ({', '.join(e.subject_code for e in session_exams)})"
        subj_name_disp = exam.subject_name if len(session_exams) <= 1 else "Multi-Branch Examination Session"

        duties.append(
            DutyAssignmentResponse(
                id=alloc.id,
                exam_id=exam.id,
                subject_code=subj_code_disp,
                subject_name=subj_name_disp,
                exam_date=exam.exam_date,
                time_slot=f"{exam.start_time} - {exam.end_time}",
                room_id=room.id,
                room_number=room.room_number,
                block=room.block,
                total_students=total_count,
                present_count=present_count,
                absent_count=absent_count
            )
        )
    return duties

@router.delete("/{invigilator_id}", status_code=status.HTTP_200_OK)
def delete_invigilator(
    invigilator_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Permanently remove a faculty invigilator, their duty allocations, and linked user account.
    Restricted to ROOT administrators.
    """
    from sqlalchemy import delete as sql_delete
    inv = db.execute(select(Invigilator).where(Invigilator.id == invigilator_id)).scalar_one_or_none()
    if not inv:
        raise HTTPException(status_code=404, detail=f"Invigilator with ID {invigilator_id} not found.")

    # Remove duty allocations first
    db.execute(sql_delete(InvigilatorAllocation).where(InvigilatorAllocation.invigilator_id == inv.id))

    # Remove linked user account
    if inv.user_id:
        user = db.execute(select(User).where(User.id == inv.user_id)).scalar_one_or_none()
        if user:
            db.delete(user)

    db.delete(inv)
    db.commit()
    return {"message": f"Invigilator '{inv.name}' ({inv.faculty_id}) and all duty assignments have been permanently removed."}

def _sanitize_csv_field(val: str) -> str:
    """OWASP A03: Neutralize formula injection characters (=, +, -, @, tab, CR)."""
    if not val:
        return val
    s = str(val)
    if s.startswith(('=', '+', '-', '@', '\t', '\r')):
        return f"'{s}"
    return s

@router.post("/import")
def import_invigilators_from_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Bulk import faculty invigilators from JSON, Excel (.xlsx, .xls), or CSV (.csv).
    Automatically creates user accounts and faculty profiles.
    """
    filename = file.filename.lower() if file.filename else ""
    is_csv = filename.endswith(".csv")
    is_excel = filename.endswith(".xlsx") or filename.endswith(".xls")
    is_json = filename.endswith(".json")

    if not (is_csv or is_excel or is_json):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Supported file types: JSON (.json), Excel (.xlsx, .xls), and CSV (.csv)."
        )

    max_bytes = 5 * 1024 * 1024
    contents = file.file.read(max_bytes + 1)
    if len(contents) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="File exceeds maximum allowed size of 5MB."
        )
    try:
        if is_json:
            parsed = json.loads(contents.decode("utf-8-sig"))
            if isinstance(parsed, dict):
                for key in ["faculty", "invigilators", "teachers", "records", "data", "items"]:
                    if key in parsed and isinstance(parsed[key], list):
                        parsed = parsed[key]
                        break
                else:
                    for val in parsed.values():
                        if isinstance(val, list):
                            parsed = val
                            break
            if not isinstance(parsed, list):
                raise ValueError("JSON file must contain an array of faculty records.")
            df = pd.DataFrame(parsed)
        elif is_excel:
            df = pd.read_excel(io.BytesIO(contents))
        else:
            df = pd.read_csv(io.BytesIO(contents))
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to parse file: {str(e)}"
        )

    col_mapping = {
        "faculty_id": "faculty_id",
        "facultyid": "faculty_id",
        "emp_id": "faculty_id",
        "employee_id": "faculty_id",
        "id": "faculty_id",
        "name": "name",
        "faculty_name": "name",
        "fullname": "name",
        "full_name": "name",
        "department": "department",
        "dept": "department",
        "branch": "department",
        "designation": "designation",
        "role": "designation",
        "title": "designation",
        "email": "email",
        "email_id": "email",
        "mail": "email",
        "phone": "phone",
        "mobile": "phone",
        "contact": "phone",
    }
    cleaned_cols = {}
    for col in df.columns:
        norm = str(col).strip().lower().replace(" ", "_").replace("-", "_")
        cleaned_cols[col] = col_mapping.get(norm, norm)
    df = df.rename(columns=cleaned_cols)

    depts = db.execute(select(Department)).scalars().all()
    dept_map = {d.code.upper(): d.id for d in depts}

    total_records = len(df)
    imported = 0
    skipped = 0
    errors = []

    # H4: Hash default password once outside the loop
    hashed_default_pw = get_password_hash("Password@123")

    # Pre-fetch existing faculty_ids, usernames, and emails in bulk
    candidate_fids = set()
    candidate_emails = set()
    for _, row in df.iterrows():
        fid_raw = str(row.get("faculty_id", "")).strip().upper()
        if fid_raw and fid_raw != "NAN":
            fid = _sanitize_csv_field(fid_raw)
            candidate_fids.add(fid)
            em_raw = str(row.get("email", "")).strip().lower()
            em = _sanitize_csv_field(em_raw) if (em_raw and em_raw != "nan") else f"{fid.lower()}@gkce.edu.in"
            candidate_emails.add(em)

    existing_fac_ids = set(
        db.execute(select(Invigilator.faculty_id).where(Invigilator.faculty_id.in_(candidate_fids))).scalars().all()
    ) if candidate_fids else set()
    existing_usernames = set(
        db.execute(select(User.username).where(User.username.in_(candidate_fids))).scalars().all()
    ) if candidate_fids else set()
    existing_emails = set(
        db.execute(select(User.email).where(User.email.in_(candidate_emails))).scalars().all()
    ) if candidate_emails else set()

    seen_fids = set()
    seen_emails = set()
    pending_users = []
    pending_inv_data = []

    for idx, row in df.iterrows():
        try:
            f_id_raw = str(row.get("faculty_id", "")).strip().upper()
            f_name_raw = str(row.get("name", "")).strip()
            if not f_id_raw or not f_name_raw or f_id_raw == "NAN" or f_name_raw == "NAN":
                skipped += 1
                continue

            f_id = _sanitize_csv_field(f_id_raw)
            f_name = _sanitize_csv_field(f_name_raw)

            dept_code = str(row.get("department", "CSE")).strip().upper()
            dept_id = dept_map.get(dept_code, dept_map.get("CSE", 1))

            desig_raw = str(row.get("designation", "Assistant Professor")).strip()
            if not desig_raw or desig_raw.lower() == "nan":
                desig_raw = "Assistant Professor"
            desig = _sanitize_csv_field(desig_raw)

            em_raw = str(row.get("email", "")).strip().lower()
            if not em_raw or em_raw == "nan":
                em = f"{f_id.lower()}@gkce.edu.in"
            else:
                em = _sanitize_csv_field(em_raw)

            ph_raw = str(row.get("phone", "+91 98765 43210")).strip()
            if not ph_raw or ph_raw.lower() == "nan":
                ph_raw = "+91 98765 43210"
            ph = _sanitize_csv_field(ph_raw)

            if f_id in existing_fac_ids or f_id in seen_fids:
                skipped += 1
                errors.append(f"Row {idx+2}: Faculty ID '{f_id}' already exists — skipped.")
                continue

            if f_id in existing_usernames:
                skipped += 1
                errors.append(f"Row {idx+2}: User '{f_id}' already registered — skipped.")
                continue

            if em in existing_emails or em in seen_emails:
                skipped += 1
                errors.append(f"Row {idx+2}: Email '{em}' already registered — skipped.")
                continue

            seen_fids.add(f_id)
            seen_emails.add(em)
            pending_users.append(
                User(
                    email=em,
                    username=f_id,
                    hashed_password=hashed_default_pw,
                    role="INVIGILATOR",
                    full_name=f_name
                )
            )
            pending_inv_data.append({
                "faculty_id": f_id,
                "name": f_name,
                "department_id": dept_id,
                "designation": desig,
                "email": em,
                "phone": ph,
            })
            imported += 1
        except Exception as e:
            errors.append(f"Row {idx+2}: {str(e)}")
            skipped += 1

    # H4: Bulk insert Users, flush once to get IDs, then bulk insert Invigilators
    if pending_users:
        db.add_all(pending_users)
        db.flush()
        inv_objs = [
            Invigilator(
                user_id=user_obj.id,
                faculty_id=data["faculty_id"],
                name=data["name"],
                department_id=data["department_id"],
                designation=data["designation"],
                email=data["email"],
                phone=data["phone"]
            )
            for user_obj, data in zip(pending_users, pending_inv_data)
        ]
        db.add_all(inv_objs)

    db.commit()
    return {
        "total_records": total_records,
        "imported_count": imported,
        "skipped_count": skipped,
        "errors": errors[:20]
    }


