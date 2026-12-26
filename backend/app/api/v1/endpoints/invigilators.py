import logging
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy import or_, select, func
from app.db.session import get_db
from app.api.deps import invalidate_auth_cache, require_role, get_current_user
from app.core.cache import invalidate_cache, ttl_get, ttl_set
from app.core.security import get_password_hash, validate_password_policy

DEFAULT_INVIGILATOR_PASSWORD = "gkce@1234"
_NAME_TITLE_PREFIXES = {"dr", "prof", "mr", "mrs", "ms", "smt", "sri", "shri", "miss"}


def _name_to_email_slug(name: str, fallback_id: str) -> str:
    """Convert a faculty name into a clean lowercase email local-part (e.g. 'Dr. Ramesh Sharma' -> 'ramesh.sharma')."""
    cleaned = re.sub(r"[^a-zA-Z0-9\s.]", " ", (name or "").strip().lower())
    parts = [p.strip(".") for p in re.split(r"[\s.]+", cleaned) if p.strip(".")]
    while parts and parts[0] in _NAME_TITLE_PREFIXES and len(parts) > 1:
        parts.pop(0)
    slug = ".".join(parts)
    if not slug:
        slug = re.sub(r"[^a-zA-Z0-9]", "", (fallback_id or "faculty").lower()) or "faculty"
    return slug


def _build_unique_invigilator_email(name: str, fallback_id: str, taken_emails: set) -> str:
    """Build a unique '<name>@gkce.edu.in' email address avoiding collisions."""
    base_slug = _name_to_email_slug(name, fallback_id)
    candidate = f"{base_slug}@gkce.edu.in"
    suffix = 2
    while candidate in taken_emails:
        candidate = f"{base_slug}{suffix}@gkce.edu.in"
        suffix += 1
    return candidate
from app.core.upload_utils import (
    ImportPreflightResponse,
    build_export_response,
    build_preflight_response,
    build_template_response,
    build_xlsx_bytes,
    build_xlsx_download_response,
    chunked,
    clean_cell_str,
    clean_password_cell,
    coalesce_renamed_columns,
    find_missing_columns,
    has_formula_prefix,
    parse_tabular_upload,
    resolve_department_id,
    sanitize_csv_field,
    validate_required_columns,
)
from app.models.user import User
from app.models.academic import Invigilator, Department, Student
from app.models.seating import InvigilatorAllocation, AttendanceRecord, StudentAllocation
from app.models.exam import Exam
from app.models.infrastructure import Room
from app.schemas.invigilator import (
    DutyAssignmentResponse,
    DutyAssignRequest,
    DutyAssignResult,
    InvigilatorCreate,
    InvigilatorCredentialsExportRequest,
    InvigilatorDutyRecord,
    InvigilatorImportSummary,
    InvigilatorResponse,
)

router = APIRouter()
logger = logging.getLogger("security")

@router.get("/", response_model=List[InvigilatorResponse])
def list_invigilators(
    exam_id: Optional[int] = None,
    exam_date: Optional[str] = None,
    session: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    List faculty invigilators with their assigned duties (optionally scoped to an exam session).
    Restricted to ROOT administrators.
    """
    cache_key = f"read:invigilators:list:{exam_id}:{exam_date}:{session}"
    hit, cached = ttl_get(cache_key)
    if hit:
        return cached

    inv_rows = db.execute(
        select(Invigilator, Department.code.label("department_code"))
        .outerjoin(Department, Department.id == Invigilator.department_id)
        .order_by(Invigilator.name)
    ).all()

    scoped_exam_ids: Optional[List[int]] = None
    if exam_id is not None or exam_date is not None or session is not None:
        if exam_id is not None and exam_date is None and session is None:
            base_ex = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
            if base_ex:
                scoped_exam_ids = list(
                    db.execute(
                        select(Exam.id).where(
                            Exam.exam_date == base_ex.exam_date,
                            Exam.session == base_ex.session,
                        )
                    ).scalars().all()
                )
            else:
                scoped_exam_ids = [exam_id]
        else:
            ex_q = select(Exam.id)
            if exam_date:
                ex_q = ex_q.where(Exam.exam_date == exam_date)
            if session:
                ex_q = ex_q.where(Exam.session == session)
            scoped_exam_ids = list(db.execute(ex_q).scalars().all())

    inv_ids = [inv.id for inv, _ in inv_rows]
    alloc_room_map = {}
    duty_history_map: Dict[int, List[InvigilatorDutyRecord]] = {}
    duty_session_keys: Dict[int, set] = {}
    duty_exam_ids: Dict[int, set] = {}

    if inv_ids:
        all_duty_rows = db.execute(
            select(
                InvigilatorAllocation.invigilator_id,
                Exam.id,
                Exam.subject_code,
                Exam.subject_name,
                Exam.exam_date,
                Exam.session,
                Room.id,
                Room.room_number,
                Room.block,
            )
            .join(Exam, Exam.id == InvigilatorAllocation.exam_id)
            .join(Room, Room.id == InvigilatorAllocation.room_id)
            .where(InvigilatorAllocation.invigilator_id.in_(inv_ids))
            .order_by(Exam.exam_date.desc(), Exam.session, Room.room_number)
        ).all()

        scoped_set = set(scoped_exam_ids) if scoped_exam_ids is not None else None
        for inv_id, ex_id, s_code, s_name, ex_date, ex_sess, rm_id, r_num, block in all_duty_rows:
            if scoped_set is None or ex_id in scoped_set:
                if inv_id not in alloc_room_map:
                    alloc_room_map[inv_id] = f"Room {r_num} ({block})"
            duty_session_keys.setdefault(inv_id, set()).add((ex_date, ex_sess, rm_id))
            duty_exam_ids.setdefault(inv_id, set()).add(ex_id)
            duty_history_map.setdefault(inv_id, []).append(
                InvigilatorDutyRecord(
                    exam_id=ex_id,
                    subject_code=s_code,
                    subject_name=s_name,
                    exam_date=ex_date,
                    session=ex_sess,
                    room_number=r_num,
                    block=block,
                )
            )

    result = [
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
            assigned_room=alloc_room_map.get(inv.id),
            subjects_handled=getattr(inv, "subjects_handled", "") or "",
            total_duties=len(duty_session_keys[inv.id]) if inv.id in duty_session_keys else 0,
            total_exams=len(duty_exam_ids[inv.id]) if inv.id in duty_exam_ids else 0,
            duty_history=duty_history_map.get(inv.id) or [],
        )
        for inv, dept_code in inv_rows
    ]
    ttl_set(cache_key, result, ttl_seconds=15.0)
    return result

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
    clean_fid = payload.faculty_id.strip().upper()
    clean_name = payload.name.strip()
    raw_email = (payload.email or "").strip().lower()

    if not clean_fid or not clean_name:
        raise HTTPException(status_code=400, detail="Faculty ID and name are required.")
    if has_formula_prefix(clean_fid) or (raw_email and has_formula_prefix(raw_email)):
        raise HTTPException(status_code=400, detail="Invalid characters in faculty ID or email.")

    if raw_email:
        clean_email = raw_email
    else:
        existing_slug_emails = {
            (e or "").lower()
            for e in db.execute(
                select(User.email).where(func.lower(User.email).like("%@gkce.edu.in"))
            ).scalars().all()
        }
        clean_email = _build_unique_invigilator_email(clean_name, clean_fid, existing_slug_emails)

    dept = db.execute(select(Department).where(Department.id == payload.department_id)).scalar_one_or_none()
    if not dept:
        raise HTTPException(status_code=400, detail=f"Department with ID {payload.department_id} does not exist.")

    existing = db.execute(
        select(Invigilator).where(func.lower(Invigilator.faculty_id) == clean_fid.lower())
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail=f"Faculty with ID '{clean_fid}' already exists.")

    existing_user = db.execute(
        select(User.email, User.username).where(
            or_(
                func.lower(User.email) == clean_email,
                func.lower(User.username) == clean_fid.lower(),
            )
        )
    ).first()
    if existing_user:
        if (existing_user[0] or "").lower() == clean_email:
            raise HTTPException(status_code=400, detail=f"Email '{clean_email}' is already in use by another account.")
        raise HTTPException(status_code=400, detail=f"Username '{clean_fid}' is already in use by another account.")

    generated_temp_pw: Optional[str] = None
    if payload.password:
        pw_err = validate_password_policy(payload.password)
        if pw_err:
            raise HTTPException(status_code=400, detail=pw_err)
        pwd = payload.password
    else:
        pwd = DEFAULT_INVIGILATOR_PASSWORD
        generated_temp_pw = pwd

    # Create User account
    user = User(
        email=clean_email,
        username=clean_fid,
        hashed_password=get_password_hash(pwd),
        role="INVIGILATOR",
        full_name=clean_name
    )
    db.add(user)
    db.flush()

    inv = Invigilator(
        user_id=user.id,
        faculty_id=clean_fid,
        name=clean_name,
        department_id=payload.department_id,
        designation=payload.designation.strip(),
        email=clean_email,
        phone=payload.phone.strip(),
        subjects_handled=(payload.subjects_handled or "").strip()
    )
    db.add(inv)
    db.commit()
    db.refresh(inv)
    invalidate_cache("read:invigilators:")

    return InvigilatorResponse(
        id=inv.id,
        user_id=inv.user_id,
        faculty_id=inv.faculty_id,
        name=inv.name,
        department_id=inv.department_id,
        department_code=dept.code,
        designation=inv.designation,
        email=inv.email,
        phone=inv.phone,
        subjects_handled=getattr(inv, "subjects_handled", "") or "",
        temp_password=generated_temp_pw,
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
        assigned_invig_ids = set(
            db.execute(
                select(InvigilatorAllocation.invigilator_id).where(
                    InvigilatorAllocation.exam_id.in_(target_exam_ids)
                )
            ).scalars().all()
        )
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

        inv_subjects_map = {
            f.id: {s.strip().upper() for s in (getattr(f, "subjects_handled", "") or "").split(",") if s.strip()}
            for f in shuffled_candidates
        }

        def faculty_teaches_subjects(f: Invigilator, codes: set) -> bool:
            handled = inv_subjects_map.get(f.id)
            return bool(handled and codes and handled.intersection(codes))

        allocs_to_add = []
        for room in target_rooms:
            seated_dept_ids = room_seated_depts_map.get(room.id, set())
            room_eids = room_exam_ids_map.get(room.id) or set(target_exam_ids)
            room_exams = [exams_by_id[eid] for eid in room_eids if eid in exams_by_id]
            is_sem_exam = any(getattr(e, "exam_type", "") == "SEM" for e in room_exams)
            room_sub_codes = {e.subject_code.strip().upper() for e in room_exams if e.subject_code}

            chosen = None
            fallback = None
            for inv in shuffled_candidates:
                if inv.id in assigned_invig_ids:
                    continue
                teaches = faculty_teaches_subjects(inv, room_sub_codes)
                if inv.department_id not in seated_dept_ids and not teaches:
                    chosen = inv
                    break
                if fallback is None and (not is_sem_exam or not teaches):
                    fallback = inv

            if chosen is None:
                chosen = fallback

            if chosen:
                assigned_invig_ids.add(chosen.id)
                assignments.append({
                    "invigilator_id": chosen.id,
                    "invigilator_name": chosen.name,
                    "room_id": room.id,
                    "room_number": room.room_number
                })
                for eid in (room_eids or target_exam_ids):
                    allocs_to_add.append(
                        InvigilatorAllocation(
                            exam_id=eid,
                            invigilator_id=chosen.id,
                            room_id=room.id
                        )
                    )
            else:
                # Shortage: Room placed on Hold (unassigned)
                unassigned_rooms.append(room)

        if allocs_to_add:
            db.add_all(allocs_to_add)
        db.commit()

        # Notify every faculty invigilator newly assigned via auto-distribute
        notified_count = 0
        if assignments:
            from app.api.v1.endpoints.notifications import notify_assigned_invigilators
            assigned_ids = [int(a["invigilator_id"]) for a in assignments if a.get("invigilator_id")]
            try:
                notified_count = notify_assigned_invigilators(
                    db,
                    target_exam_ids,
                    source="AUTO_DISTRIBUTE",
                    invigilator_ids=assigned_ids,
                )
            except Exception as notif_err:
                logger.warning("[NOTIFICATIONS] Auto-distribute notification failed: %s", notif_err)

        invalidate_cache("read:invigilators:")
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
            unassigned_rooms=unassigned_room_numbers,
            notified_count=notified_count,
        )

    # 3. Case: Manual Assignment or Unassignment
    if not payload.invigilator_id:
        raise HTTPException(status_code=400, detail="invigilator_id is required for manual duty assignment.")

    inv = db.execute(select(Invigilator).where(Invigilator.id == payload.invigilator_id)).scalar_one_or_none()
    if not inv:
        raise HTTPException(status_code=404, detail="Invigilator not found.")

    # Capture previous room(s) held by this invigilator for unassign/hold notifications
    prev_self_rooms = db.execute(
        select(Room.room_number, Room.block)
        .join(InvigilatorAllocation, InvigilatorAllocation.room_id == Room.id)
        .where(
            InvigilatorAllocation.invigilator_id == inv.id,
            InvigilatorAllocation.exam_id.in_(target_exam_ids),
        )
        .distinct()
    ).all()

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
        invalidate_cache("read:invigilators:")
        notified_count = 0
        if inv.user_id and prev_self_rooms:
            from app.api.v1.endpoints.notifications import notify_invigilator_unassigned
            room_lbl = ", ".join(f"Room {rn}" + (f" ({bl})" if bl else "") for rn, bl in prev_self_rooms)
            try:
                if notify_invigilator_unassigned(db, inv.user_id, room_label=room_lbl, source="DUTY_HOLD"):
                    notified_count = 1
            except Exception as notif_err:
                logger.warning("[NOTIFICATIONS] Hold/unassign notification failed: %s", notif_err)
        return DutyAssignResult(
            message=f"Duty cleared for {inv.name}. Faculty is now on Standby.",
            status="SUCCESS",
            invigilator_id=inv.id,
            invigilator_name=inv.name,
            room_id=None,
            room_number=None,
            assignments=[],
            notified_count=notified_count,
        )

    # Assign to specified room
    room = db.execute(select(Room).where(Room.id == payload.room_id)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="Examination hall not found.")

    # Capture any other invigilator displaced from this room
    displaced_user_ids = [
        int(uid)
        for uid in db.execute(
            select(Invigilator.user_id)
            .join(InvigilatorAllocation, InvigilatorAllocation.invigilator_id == Invigilator.id)
            .where(
                InvigilatorAllocation.room_id == room.id,
                InvigilatorAllocation.exam_id.in_(target_exam_ids),
                InvigilatorAllocation.invigilator_id != inv.id,
                Invigilator.user_id.is_not(None),
            )
            .distinct()
        ).scalars().all()
        if uid
    ]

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
    invalidate_cache("read:invigilators:")

    # Notify ONLY the newly assigned faculty invigilator (and any displaced supervisor)
    notified_count = 0
    from app.api.v1.endpoints.notifications import (
        broadcast_notification,
        notify_assigned_invigilators,
        notify_invigilator_unassigned,
    )
    if inv.user_id:
        try:
            notified_count = notify_assigned_invigilators(
                db,
                list(applicable_eids or target_exam_ids),
                source="MANUAL_ASSIGN",
                invigilator_ids=[inv.id],
            )
            if notified_count == 0:
                broadcast_notification(db, [inv.user_id], {
                    "title": f"Hall Duty Assigned • Room {room.room_number}",
                    "body": f"You are assigned to Room {room.room_number} ({room.block}). Open your dashboard to view the seating roster.",
                    "url": "/invigilator/dashboard",
                    "vibrate": [400, 150, 400, 150, 400],
                    "data": {
                        "type": "INVIGILATOR_DUTY",
                        "source": "MANUAL_ASSIGN",
                        "room_id": room.id,
                    },
                })
                notified_count = 1
        except Exception as notif_err:
            logger.warning("[NOTIFICATIONS] Manual assign notification failed: %s", notif_err)

    room_label = f"Room {room.room_number}" + (f" ({room.block})" if room.block else "")
    for displaced_uid in displaced_user_ids:
        try:
            notify_invigilator_unassigned(db, displaced_uid, room_label=room_label, source="DUTY_REASSIGNED")
        except Exception as notif_err:
            logger.warning("[NOTIFICATIONS] Displaced supervisor notification failed: %s", notif_err)

    return DutyAssignResult(
        message=f"{inv.name} manually assigned to Room {room.room_number} ({room.block}).",
        status="SUCCESS",
        invigilator_id=inv.id,
        invigilator_name=inv.name,
        room_id=room.id,
        room_number=room.room_number,
        assignments=[{"invigilator_id": inv.id, "room_id": room.id}],
        notified_count=notified_count,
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

    alloc_rows = db.execute(
        select(InvigilatorAllocation, Exam, Room)
        .join(Exam, Exam.id == InvigilatorAllocation.exam_id)
        .join(Room, Room.id == InvigilatorAllocation.room_id)
        .where(InvigilatorAllocation.invigilator_id == inv.id)
    ).all()
    if not alloc_rows:
        return []

    room_ids = list({room.id for _, _, room in alloc_rows})
    sessions = list({(exam.exam_date, exam.session) for _, exam, _ in alloc_rows})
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
    from datetime import date as _date
    today_iso = _date.today().isoformat()

    for alloc, exam, room in alloc_rows:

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

        ex_status = (exam.status or "ACTIVE").upper()
        ex_date_str = str(exam.exam_date or "")
        is_previous = (ex_status == "COMPLETED") or (bool(ex_date_str) and ex_date_str < today_iso)

        duties.append(
            DutyAssignmentResponse(
                id=alloc.id,
                exam_id=exam.id,
                subject_code=subj_code_disp,
                subject_name=subj_name_disp,
                exam_date=ex_date_str,
                time_slot=f"{exam.start_time} - {exam.end_time}",
                room_id=room.id,
                room_number=room.room_number,
                block=room.block,
                total_students=total_count,
                present_count=present_count,
                absent_count=absent_count,
                session=exam.session or "",
                exam_type=(getattr(exam, "exam_type", None) or "MID").upper(),
                exam_status=ex_status,
                is_previous=is_previous,
            )
        )

    # Sort present/upcoming duties first (earliest upcoming first), then previous duties (most recent first)
    present_duties = sorted(
        [d for d in duties if not d.is_previous],
        key=lambda d: (d.exam_date, d.session, d.room_number),
    )
    previous_duties = sorted(
        [d for d in duties if d.is_previous],
        key=lambda d: (d.exam_date, d.session, d.room_number),
        reverse=True,
    )
    return present_duties + previous_duties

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

    deleted_user_id = inv.user_id
    db.delete(inv)
    db.commit()
    if deleted_user_id:
        invalidate_auth_cache(deleted_user_id)
    invalidate_cache("read:invigilators:")
    return {"message": f"Invigilator '{inv.name}' ({inv.faculty_id}) and all duty assignments have been permanently removed."}

_INVIGILATOR_TEMPLATE_SAMPLE_ROWS = [
    {
        "faculty_id": "FAC001",
        "name": "Dr. Srinivas Rao",
        "department": "CSE",
        "designation": "Professor",
        "email": "fac001@gkce.edu.in",
        "phone": "+91 98765 43210",
        "subjects_handled": "CS501, CS502",
        "password": "",
    },
    {
        "faculty_id": "FAC002",
        "name": "Prof. Lakshmi Devi",
        "department": "ECE",
        "designation": "Associate Professor",
        "email": "fac002@gkce.edu.in",
        "phone": "+91 98765 43211",
        "subjects_handled": "EC501",
        "password": "",
    },
]


@router.get("/import/template")
def download_invigilator_import_template(
    format: Literal["csv", "json", "xlsx"] = Query("csv"),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Download a ready-to-fill invigilator import template in CSV, JSON, or Excel (.xlsx) format.
    Restricted to ROOT administrators.
    """
    return build_template_response(
        fmt=format,
        sample_rows=_INVIGILATOR_TEMPLATE_SAMPLE_ROWS,
        sheet_name="Invigilators",
        filename_prefix="invigilators_sample_template",
    )


@router.post("/import/credentials-xlsx")
def export_invigilator_credentials_xlsx(
    payload: InvigilatorCredentialsExportRequest,
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Download a one-time Excel (.xlsx) credentials sheet for newly imported invigilators.
    Restricted to ROOT administrators. Responses disable caching.
    """
    xlsx_bytes = build_xlsx_bytes(
        sheet_name="Invigilator Credentials",
        headers=["faculty_id", "email", "temp_password"],
        rows=[[c.faculty_id, c.email, c.temp_password] for c in payload.credentials],
        raw_text_col_indices={2},
    )
    return build_xlsx_download_response(xlsx_bytes, "gkce_invigilator_credentials.xlsx")


@router.get("/export")
def export_invigilators(
    format: Literal["xlsx", "csv", "json"] = Query("xlsx"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Export the faculty invigilator roster in Excel (.xlsx), CSV, or JSON format (never includes passwords).
    Restricted to ROOT administrators.
    """
    rows = db.execute(
        select(Invigilator, Department.code.label("department_code"))
        .outerjoin(Department, Department.id == Invigilator.department_id)
        .order_by(Invigilator.faculty_id, Invigilator.id)
    ).all()
    return build_export_response(
        fmt=format,
        sheet_name="Invigilators",
        filename_prefix="gkce_invigilators_export",
        headers=["faculty_id", "name", "department", "designation", "email", "phone", "subjects_handled"],
        rows=[
            [
                inv.faculty_id,
                inv.name,
                dept_code or "",
                inv.designation,
                inv.email or "",
                inv.phone or "",
                inv.subjects_handled or "",
            ]
            for inv, dept_code in rows
        ],
    )


_INVIGILATOR_WRAPPER_KEYS = ["faculty", "invigilators", "teachers", "records", "data", "items", "results"]
_INVIGILATOR_REQUIRED_COLUMNS = ["faculty_id", "name"]
_INVIGILATOR_RECOMMENDED_COLUMNS = ["subjects_handled", "department", "email"]

INVIGILATOR_COL_MAPPING: Dict[str, str] = {
    "faculty_id": "faculty_id",
    "facultyid": "faculty_id",
    "fac_id": "faculty_id",
    "faculty_no": "faculty_id",
    "emp_id": "faculty_id",
    "empid": "faculty_id",
    "employee_id": "faculty_id",
    "employeeid": "faculty_id",
    "staff_id": "faculty_id",
    "staff_no": "faculty_id",
    "id": "faculty_id",
    "name": "name",
    "faculty_name": "name",
    "facultyname": "name",
    "invigilator_name": "name",
    "staff_name": "name",
    "teacher_name": "name",
    "fullname": "name",
    "full_name": "name",
    "department": "department",
    "dept": "department",
    "dept_code": "department",
    "deptcode": "department",
    "dept_name": "department",
    "department_code": "department",
    "departmentcode": "department",
    "department_name": "department",
    "branch": "department",
    "branch_code": "department",
    "branchcode": "department",
    "branch_name": "department",
    "designation": "designation",
    "desig": "designation",
    "role": "designation",
    "title": "designation",
    "position": "designation",
    "email": "email",
    "email_id": "email",
    "emailid": "email",
    "email_address": "email",
    "faculty_email": "email",
    "staff_email": "email",
    "mail": "email",
    "phone": "phone",
    "phone_no": "phone",
    "phone_number": "phone",
    "phonenumber": "phone",
    "mobile": "phone",
    "mobile_no": "phone",
    "mobile_number": "phone",
    "contact": "phone",
    "contact_no": "phone",
    "subjects_handled": "subjects_handled",
    "subjectshandled": "subjects_handled",
    "subjects": "subjects_handled",
    "subject": "subjects_handled",
    "courses": "subjects_handled",
    "papers": "subjects_handled",
    "subject_handling": "subjects_handled",
    "subjecthandling": "subjects_handled",
    "subject_handling_name": "subjects_handled",
    "subjecthandlingname": "subjects_handled",
    "subjects_handling": "subjects_handled",
    "subject_name": "subjects_handled",
    "subjectname": "subjects_handled",
    "subject_code": "subjects_handled",
    "subjectcode": "subjects_handled",
    "handling_subjects": "subjects_handled",
    "teaching_subjects": "subjects_handled",
    "subjects_taught": "subjects_handled",
    "password": "password",
    "temp_password": "password",
    "temppassword": "password",
    "initial_password": "password",
    "initialpassword": "password",
    "default_password": "password",
    "pass": "password",
}


def _prepare_invigilator_import(
    df,
    filename: str,
    db: Session,
    require_subjects: bool = False,
):
    """Validate and normalize invigilator import rows without mutating the database."""
    depts = db.execute(select(Department)).scalars().all()
    dept_map: Dict[str, int] = {}
    for d in depts:
        dept_map[d.code.strip().upper()] = d.id
        dept_map[d.name.strip().upper()] = d.id

    imported = 0
    skipped = 0
    errors: List[str] = []
    credentials = []
    blank_subjects_count = 0

    candidate_fids_lower: List[str] = []
    candidate_emails_lower: List[str] = []
    seen_cand_fids = set()
    seen_cand_emails = set()

    for _, row in df.iterrows():
        fid_raw = clean_cell_str(row.get("faculty_id", "")).upper()
        name_raw = clean_cell_str(row.get("name", ""))
        if fid_raw and not has_formula_prefix(fid_raw):
            fid_low = fid_raw.lower()
            if fid_low not in seen_cand_fids:
                seen_cand_fids.add(fid_low)
                candidate_fids_lower.append(fid_low)
            em = clean_cell_str(row.get("email", "")).lower()
            if not em:
                em = f"{_name_to_email_slug(name_raw, fid_raw)}@gkce.edu.in"
            if not has_formula_prefix(em) and em not in seen_cand_emails:
                seen_cand_emails.add(em)
                candidate_emails_lower.append(em)

    existing_fac_ids = set()
    existing_usernames = set()
    for batch in chunked(candidate_fids_lower):
        existing_fac_ids.update(
            f.lower()
            for f in db.execute(
                select(Invigilator.faculty_id).where(func.lower(Invigilator.faculty_id).in_(batch))
            ).scalars().all()
        )
        existing_usernames.update(
            u.lower()
            for u in db.execute(
                select(User.username).where(func.lower(User.username).in_(batch))
            ).scalars().all()
        )

    existing_emails = set()
    for batch in chunked(candidate_emails_lower):
        existing_emails.update(
            e.lower()
            for e in db.execute(
                select(User.email).where(func.lower(User.email).in_(batch))
            ).scalars().all()
        )

    seen_fids = set()
    seen_emails = set()
    pending_inv_data = []
    pending_raw_passwords = []
    is_json_input = filename.lower().endswith(".json")
    row_offset = 1 if is_json_input else 2

    for idx, row in df.iterrows():
        row_num = int(idx) + row_offset
        try:
            f_id_raw = clean_cell_str(row.get("faculty_id", "")).upper()
            f_name_raw = clean_cell_str(row.get("name", ""))
            if not f_id_raw or not f_name_raw:
                skipped += 1
                errors.append(f"Row {row_num}: Missing required 'faculty_id' or 'name' — skipped.")
                continue

            if has_formula_prefix(f_id_raw):
                skipped += 1
                errors.append(f"Row {row_num}: Faculty ID '{f_id_raw}' contains disallowed prefix — skipped.")
                continue

            subjects_raw = clean_cell_str(row.get("subjects_handled", ""), default="")
            if not subjects_raw:
                blank_subjects_count += 1
                if require_subjects:
                    skipped += 1
                    errors.append(f"Row {row_num}: Missing required 'subjects_handled' — skipped.")
                    continue

            f_id = f_id_raw
            f_id_lower = f_id.lower()
            f_name = sanitize_csv_field(f_name_raw)

            dept_raw = clean_cell_str(row.get("department", "")).upper()
            if not dept_raw:
                dept_id = dept_map.get("CSE")
                if not dept_id and depts:
                    dept_id = depts[0].id
            else:
                dept_id = resolve_department_id(dept_raw, dept_map)
                if not dept_id:
                    skipped += 1
                    errors.append(f"Row {row_num}: Unknown department '{dept_raw}' — skipped.")
                    continue

            if not dept_id:
                skipped += 1
                errors.append(f"Row {row_num}: No target department configured — skipped.")
                continue

            desig = sanitize_csv_field(
                clean_cell_str(row.get("designation", "Assistant Professor"), default="Assistant Professor")
            )[:100]

            em = clean_cell_str(row.get("email", "")).lower()
            if not em:
                em = _build_unique_invigilator_email(f_name_raw, f_id, existing_emails | seen_emails)
            if has_formula_prefix(em) or "@" not in em or " " in em:
                skipped += 1
                errors.append(f"Row {row_num}: Invalid email '{em}' — skipped.")
                continue

            ph = sanitize_csv_field(
                clean_cell_str(row.get("phone", "+91 98765 43210"), default="+91 98765 43210")
            )[:50]
            subjects_handled = sanitize_csv_field(subjects_raw)[:255]

            if f_id_lower in existing_fac_ids or f_id_lower in seen_fids:
                skipped += 1
                errors.append(f"Row {row_num}: Faculty ID '{f_id}' already exists — skipped.")
                continue

            if f_id_lower in existing_usernames:
                skipped += 1
                errors.append(f"Row {row_num}: User '{f_id}' already registered — skipped.")
                continue

            if em in existing_emails or em in seen_emails:
                skipped += 1
                errors.append(f"Row {row_num}: Email '{em}' already registered — skipped.")
                continue

            explicit_pw = clean_password_cell(row.get("password"))
            if explicit_pw:
                pw_err = validate_password_policy(explicit_pw)
                if pw_err:
                    skipped += 1
                    errors.append(f"Row {row_num}: Invalid password — {pw_err} — skipped.")
                    continue
                temp_pw = explicit_pw
            else:
                temp_pw = DEFAULT_INVIGILATOR_PASSWORD

            seen_fids.add(f_id_lower)
            seen_emails.add(em)
            pending_raw_passwords.append(temp_pw)
            pending_inv_data.append({
                "faculty_id": f_id,
                "name": f_name,
                "department_id": dept_id,
                "designation": desig,
                "email": em,
                "phone": ph,
                "subjects_handled": subjects_handled or None,
            })
            credentials.append({"faculty_id": f_id, "email": em, "temp_password": temp_pw})
            imported += 1
        except Exception:
            errors.append(f"Row {row_num}: Invalid row data.")
            skipped += 1

    return imported, skipped, errors, credentials, pending_inv_data, pending_raw_passwords, blank_subjects_count


@router.post("/import/validate", response_model=ImportPreflightResponse)
def validate_invigilator_import_file(
    require_subjects: bool = Query(False),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Pre-validate a faculty invigilator bulk import file without modifying the database.
    Set require_subjects=true to enforce non-empty subjects_handled/subject_handling column and cells.
    Restricted to ROOT administrators.
    """
    df = parse_tabular_upload(
        file,
        wrapper_keys=_INVIGILATOR_WRAPPER_KEYS,
        entity_label="faculty records",
    )
    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, INVIGILATOR_COL_MAPPING)

    req_cols = (
        ["faculty_id", "name", "subjects_handled"]
        if require_subjects
        else _INVIGILATOR_REQUIRED_COLUMNS
    )
    rec_cols = (
        ["department", "email"]
        if require_subjects
        else _INVIGILATOR_RECOMMENDED_COLUMNS
    )
    missing_required = find_missing_columns(df, req_cols) if (not df.empty or len(df.columns) > 0) else []
    row_errors: List[str] = []
    warnings: List[str] = []
    if not df.empty and not missing_required:
        _, _, row_errors, _, _, _, blank_subjects_count = _prepare_invigilator_import(
            df,
            file.filename or "",
            db,
            require_subjects=require_subjects,
        )
        if not require_subjects and "subjects_handled" in df.columns and blank_subjects_count > 0:
            warnings.append(
                f"{blank_subjects_count} row(s) have blank 'subjects_handled'; conflict-of-interest checks will treat them as teaching no subjects."
            )

    return build_preflight_response(
        df=df,
        required_cols=req_cols,
        recommended_cols=rec_cols,
        col_mapping=INVIGILATOR_COL_MAPPING,
        row_errors=row_errors,
        warnings=warnings,
    )


@router.post("/import", response_model=InvigilatorImportSummary)
def import_invigilators_from_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Bulk import faculty invigilators from JSON, Excel (.xlsx, .xls), or CSV (.csv).
    Supports optional 'password' values (validated against password policy) or generates
    unique random temporary passwords per invigilator.
    Restricted to ROOT administrators.
    """
    df = parse_tabular_upload(
        file,
        wrapper_keys=_INVIGILATOR_WRAPPER_KEYS,
        entity_label="faculty records",
    )

    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, INVIGILATOR_COL_MAPPING)

    validate_required_columns(
        df,
        required_cols=_INVIGILATOR_REQUIRED_COLUMNS,
        col_mapping=INVIGILATOR_COL_MAPPING,
        entity_label="invigilators",
    )

    if df.empty:
        return InvigilatorImportSummary(
            total_records=0,
            imported_count=0,
            skipped_count=0,
            errors=[],
            total_errors=0,
            credentials=[],
        )

    total_records = len(df)
    imported, skipped, errors, credentials, pending_inv_data, pending_raw_passwords, _ = _prepare_invigilator_import(
        df, file.filename or "", db, require_subjects=False
    )

    if pending_inv_data:
        try:
            if len(pending_raw_passwords) > 1:
                with ThreadPoolExecutor(max_workers=4) as pool:
                    hashed_pws = list(pool.map(lambda pw: get_password_hash(pw, rounds=10), pending_raw_passwords))
            else:
                hashed_pws = [get_password_hash(pending_raw_passwords[0], rounds=12)]

            pending_users = [
                User(
                    email=data["email"],
                    username=data["faculty_id"],
                    hashed_password=pw_hash,
                    role="INVIGILATOR",
                    full_name=data["name"],
                )
                for data, pw_hash in zip(pending_inv_data, hashed_pws)
            ]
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
                    phone=data["phone"],
                    subjects_handled=data["subjects_handled"],
                )
                for user_obj, data in zip(pending_users, pending_inv_data)
            ]
            db.add_all(inv_objs)
            db.commit()
            invalidate_cache("read:invigilators:")
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Bulk import conflicted with existing invigilator or user records. No records were saved.",
            )
    else:
        db.commit()

    return InvigilatorImportSummary(
        total_records=total_records,
        imported_count=imported,
        skipped_count=skipped,
        errors=errors[:50],
        total_errors=len(errors),
        credentials=credentials,
    )


