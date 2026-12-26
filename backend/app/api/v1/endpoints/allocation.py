import logging
from collections import defaultdict
from typing import Dict, List, Optional
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, aliased
from sqlalchemy import select, delete, func, and_, or_, case
from app.db.session import get_db
from app.core.cache import invalidate_cache, ttl_get, ttl_set
from app.api.deps import require_role, get_current_user
from app.models.user import User
from app.models.academic import Student, Department, Invigilator
from app.models.infrastructure import Room, Bench, Seat
from app.models.exam import Exam
from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord
from app.algorithms.seating_engine import SeatingEngine
from app.schemas.seating import (
    AllocationGenerateRequest,
    AllocationRunSummary,
    RoomSeatingMatrixResponse,
    BenchSeating,
    SeatStudent,
    StudentDeskSlipResponse,
    DoorNoticeResponse,
    DoorNoticeStudent,
    RoomRollRangeGroup,
    RoomRollRangeItem,
    RoomRollRangesReportResponse,
)

router = APIRouter()
logger = logging.getLogger("security")

@router.post("/generate", response_model=AllocationRunSummary)
def generate_seating_allocation(
    payload: AllocationGenerateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Run automated seating allocation engine with multi-exam concurrent branch mixing.
    Restricted to ROOT administrators.
    """
    engine = SeatingEngine(db)
    try:
        summary = engine.run_allocation(
            exam_id=payload.exam_id,
            exam_ids=payload.exam_ids,
            room_ids=payload.room_ids,
            department_codes=payload.department_codes,
            sections=payload.sections,
            exam_type=payload.exam_type,
            exam_subdivision=payload.exam_subdivision,
            strategy=payload.strategy,
            arrangement_direction=payload.arrangement_direction or "COLUMN_WISE",
            shuffle_students=payload.shuffle_students or False,
            room_assignments=payload.room_assignments,
        )
        invalidate_cache("read:exams:", "read:allocation:", "read:invigilators:")
        target_exam_ids = list(
            dict.fromkeys(
                [eid for eid in (payload.exam_ids or []) if eid]
                + ([payload.exam_id] if payload.exam_id else [])
            )
        )
        if target_exam_ids:
            from app.api.v1.endpoints.notifications import notify_assigned_invigilators
            try:
                notify_assigned_invigilators(db, target_exam_ids, source="SEATING_ALLOCATION")
            except Exception as notif_err:
                logger.warning("[NOTIFICATIONS] Failed to notify invigilators after allocation generate: %s", notif_err)
        return summary
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="Seating allocation failed due to an unexpected internal error."
        )

@router.get("/room/{room_id}/exam/{exam_id}", response_model=RoomSeatingMatrixResponse)
def get_room_seating_matrix(
    room_id: int,
    exam_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Fetch the 24-bench seating grid for a specific room and exam session.
    Enforces resource-level authorization:
    - ROOT can access any room.
    - INVIGILATOR can only view the room assigned to them.
    - STUDENTS are blocked with 403 Forbidden.
    """
    if current_user.role not in ["ROOT", "INVIGILATOR"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")

    # Single SQL self-join to fetch the base exam + concurrent (exam_date, session) papers
    base_alias = aliased(Exam)
    session_exams = list(
        db.execute(
            select(Exam)
            .join(
                base_alias,
                (Exam.exam_date == base_alias.exam_date) & (Exam.session == base_alias.session),
            )
            .where(base_alias.id == exam_id)
        ).scalars().all()
    )
    base_exam = next((e for e in session_exams if e.id == exam_id), None)
    concurrent_exams = session_exams if session_exams else ([base_exam] if base_exam else [])
    concurrent_exam_ids = [e.id for e in concurrent_exams] or [exam_id]
    exam_map = {e.id: e for e in concurrent_exams}

    # If Invigilator, verify room assignment sandbox in a single SQL query
    if current_user.role == "INVIGILATOR":
        inv_row = db.execute(
            select(
                Invigilator.id,
                select(InvigilatorAllocation.id)
                .where(
                    InvigilatorAllocation.invigilator_id == Invigilator.id,
                    InvigilatorAllocation.exam_id.in_(concurrent_exam_ids),
                    InvigilatorAllocation.room_id == room_id,
                )
                .limit(1)
                .scalar_subquery()
                .label("alloc_id"),
            ).where(Invigilator.user_id == current_user.id)
        ).first()
        if not inv_row:
            raise HTTPException(status_code=403, detail="Invigilator profile not found.")
        if not inv_row[1]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access Denied: You are not authorized for Room ID {room_id}. Sandboxed strictly to your assigned examination hall."
            )

    matrix_cache_key = f"read:allocation:matrix:{room_id}:{exam_id}"
    hit, cached_matrix = ttl_get(matrix_cache_key)
    if hit:
        return cached_matrix

    room = db.execute(select(Room).where(Room.id == room_id)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")

    bench_seat_rows = db.execute(
        select(Bench, Seat)
        .outerjoin(Seat, Seat.bench_id == Bench.id)
        .where(Bench.room_id == room.id)
        .order_by(Bench.bench_number, Seat.seat_number)
    ).all()

    benches = []
    seen_bench_ids = set()
    seat_map = defaultdict(list)
    for b, seat in bench_seat_rows:
        if b.id not in seen_bench_ids:
            seen_bench_ids.add(b.id)
            benches.append(b)
        if seat is not None:
            seat_map[b.id].append(seat)

    # Single joined query for allocations, students, department codes, and attendance status
    alloc_rows = db.execute(
        select(StudentAllocation, Student, Department.code, AttendanceRecord.status)
        .join(Student, Student.id == StudentAllocation.student_id)
        .outerjoin(Department, Department.id == Student.department_id)
        .outerjoin(
            AttendanceRecord,
            and_(
                AttendanceRecord.exam_id == StudentAllocation.exam_id,
                AttendanceRecord.student_id == StudentAllocation.student_id,
            ),
        )
        .where(
            StudentAllocation.room_id == room.id,
            StudentAllocation.exam_id.in_(concurrent_exam_ids),
        )
    ).all()

    alloc_map = {}
    student_map = {}
    dept_map = {}
    att_status_map = {}
    for alloc, st, d_code, att_status in alloc_rows:
        alloc_map[alloc.seat_id] = alloc
        student_map[st.id] = st
        if d_code:
            dept_map[st.department_id] = d_code
        if att_status:
            att_status_map[(alloc.exam_id, st.id)] = att_status

    bench_seating_list: List[BenchSeating] = []
    dept_breakdown: Dict[str, int] = {}
    occupied_benches = 0
    mixed_benches = 0

    exam_type = getattr(base_exam, "exam_type", "MID") if base_exam else "MID"
    exam_subdivision = getattr(base_exam, "exam_subdivision", "MID_1" if exam_type == "MID" else "REGULAR") if base_exam else "MID_1"
    is_sem = (exam_type == "SEM")

    def _build_seat_student(seat: Seat, seat_num: int) -> Optional[SeatStudent]:
        alloc = alloc_map.get(seat.id)
        if not alloc:
            return None
        st = student_map.get(alloc.student_id)
        dept_code = dept_map.get(st.department_id) if st else "GEN"
        dept_breakdown[dept_code] = dept_breakdown.get(dept_code, 0) + 1
        cand_exam = exam_map.get(alloc.exam_id)
        att_status = att_status_map.get((alloc.exam_id, st.id), "UNMARKED") if st else "UNMARKED"
        return SeatStudent(
            student_id=st.id if st else 0,
            roll_number=st.roll_number if st else "",
            name=st.name if st else "",
            department_code=dept_code,
            seat_id=seat.id,
            seat_number=seat_num,
            seat_label=seat.seat_label,
            attendance_status=att_status,
            subject_code=cand_exam.subject_code if cand_exam else None,
            subject_name=cand_exam.subject_name if cand_exam else None,
            exam_id=alloc.exam_id,
        )

    for bench in benches:
        seats = seat_map.get(bench.id, [])
        s1_student = _build_seat_student(seats[0], 1) if len(seats) > 0 else None
        s2_student = _build_seat_student(seats[1], 2) if len(seats) > 1 else None

        is_mixed = True
        if s1_student and s2_student:
            occupied_benches += 1
            if s1_student.department_code != s2_student.department_code or s1_student.exam_id != s2_student.exam_id:
                mixed_benches += 1
            else:
                is_mixed = False
        elif s1_student:
            occupied_benches += 1
            mixed_benches += 1

        bench_seating_list.append(
            BenchSeating(
                bench_id=bench.id,
                bench_number=bench.bench_number,
                row_index=bench.row_index,
                col_index=bench.col_index,
                seat1=s1_student,
                seat2=s2_student,
                is_mixed_branch=is_mixed,
                is_sem_single_seater=is_sem
            )
        )

    compliance = round((mixed_benches / occupied_benches) * 100.0, 1) if occupied_benches > 0 else 100.0
    allocated_count = sum(dept_breakdown.values())
    seats_per_bench = 1 if is_sem else 2
    effective_capacity = len(benches) * 1 if is_sem else room.capacity

    result = RoomSeatingMatrixResponse(
        room_id=room.id,
        room_number=room.room_number,
        block=room.block,
        capacity=effective_capacity,
        exam_type=exam_type,
        exam_subdivision=exam_subdivision,
        seats_per_bench=seats_per_bench,
        allocated_count=allocated_count,
        benches_count=len(benches),
        benches=bench_seating_list,
        department_breakdown=dept_breakdown,
        mixing_compliance_percent=compliance,
        arrangement_direction=getattr(base_exam, "arrangement_direction", "COLUMN_WISE") or "COLUMN_WISE"
    )
    ttl_set(matrix_cache_key, result, ttl_seconds=15.0)
    return result

@router.get("/student/me", response_model=List[StudentDeskSlipResponse])
def get_my_desk_slip(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["STUDENT"]))
):
    """
    Return digital desk slip(s) for the authenticated student.
    Guarantees isolation: students cannot access anyone else's allocation.
    Executes in 3 joined SQL queries to eliminate N+1 latency under high student concurrency.
    """
    st_row = db.execute(
        select(Student, Department.code)
        .outerjoin(Department, Department.id == Student.department_id)
        .where(Student.user_id == current_user.id)
    ).first()
    if not st_row:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student, student_dept_code = st_row

    # 2. Fetch all allocations for this student joined with Exam, Room, Bench, and Seat
    alloc_rows = db.execute(
        select(StudentAllocation, Exam, Room, Bench, Seat)
        .join(Exam, Exam.id == StudentAllocation.exam_id)
        .select_from(StudentAllocation)
        .join(Room, Room.id == StudentAllocation.room_id)
        .join(Bench, Bench.id == StudentAllocation.bench_id)
        .join(Seat, Seat.id == StudentAllocation.seat_id)
        .where(StudentAllocation.student_id == student.id)
    ).all()
    if not alloc_rows:
        return []

    bench_ids = list({alloc.bench_id for alloc, _, _, _, _ in alloc_rows})

    # 3. Fetch bench partner metadata in a single joined query (only if MID allocations exist)
    has_mid = any((getattr(ex, "exam_type", "MID") or "MID") != "SEM" for _, ex, _, _, _ in alloc_rows)
    partner_by_session_bench = {}
    if has_mid and bench_ids:
        partner_rows = db.execute(
            select(
                StudentAllocation.bench_id,
                Exam.exam_date,
                Exam.session,
                Exam.subject_code,
                Exam.subject_name,
                Department.code,
            )
            .join(Exam, Exam.id == StudentAllocation.exam_id)
            .join(Student, Student.id == StudentAllocation.student_id)
            .outerjoin(Department, Department.id == Student.department_id)
            .where(
                StudentAllocation.bench_id.in_(bench_ids),
                StudentAllocation.student_id != student.id,
            )
        ).all()
        for p_bench_id, p_date, p_sess, p_sub_code, p_sub_name, p_dept_code in partner_rows:
            partner_by_session_bench[(p_date, p_sess, p_bench_id)] = (p_dept_code, p_sub_code, p_sub_name)

    slips: List[StudentDeskSlipResponse] = []
    for alloc, exam, room, bench, seat in alloc_rows:
        partner_dept_code = None
        partner_sub_code = None
        partner_sub_name = None

        exam_type = getattr(exam, "exam_type", "MID") if exam else "MID"
        if exam_type == "SEM":
            partner_sub_name = "Single-Seater Policy (Semester Examination)"
        else:
            p_info = partner_by_session_bench.get((exam.exam_date, exam.session, alloc.bench_id))
            if p_info:
                partner_dept_code, partner_sub_code, partner_sub_name = p_info

        qr_payload = f"GKCE-HALLTICKET:{student.roll_number}:{exam.subject_code}:ROOM{room.room_number}:BENCH{bench.bench_number}:SEAT{seat.seat_number}"

        slips.append(
            StudentDeskSlipResponse(
                student_id=student.id,
                roll_number=student.roll_number,
                student_name=student.name,
                department_code=student_dept_code or "N/A",
                semester=student.semester,
                academic_year=student.academic_year,
                exam_id=exam.id,
                subject_code=exam.subject_code,
                subject_name=exam.subject_name,
                exam_date=exam.exam_date,
                exam_type=exam_type,
                exam_subdivision=getattr(exam, "exam_subdivision", "MID_1" if exam_type == "MID" else "REGULAR"),
                time_slot=f"{exam.start_time} - {exam.end_time}",
                room_id=room.id,
                room_number=room.room_number,
                block=room.block,
                floor=str(room.floor) if room.floor is not None else None,
                bench_number=bench.bench_number,
                seat_number=seat.seat_number,
                seat_label=seat.seat_label,
                partner_department=partner_dept_code,
                partner_subject_code=partner_sub_code,
                partner_subject_name=partner_sub_name,
                qr_payload=qr_payload,
                total_benches=room.total_benches or 24,
                row_index=bench.row_index or (((bench.bench_number - 1) // 4) + 1),
                col_index=bench.col_index or (((bench.bench_number - 1) % 4) + 1)
            )
        )

    return slips

@router.get("/reports/door-notice/{room_id}/exam/{exam_id}", response_model=DoorNoticeResponse)
def get_door_notice_report(
    room_id: int,
    exam_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR"]))
):
    """
    Generate printable door notice data for exam hall entry doors.
    Enforces strict authorization: Invigilators can only view door notices for their assigned room.
    """
    room = db.execute(select(Room).where(Room.id == room_id)).scalar_one_or_none()
    base_alias = aliased(Exam)
    session_exams = list(
        db.execute(
            select(Exam)
            .join(
                base_alias,
                (Exam.exam_date == base_alias.exam_date) & (Exam.session == base_alias.session),
            )
            .where(base_alias.id == exam_id)
        ).scalars().all()
    )
    exam = next((e for e in session_exams if e.id == exam_id), None)
    if not room or not exam:
        raise HTTPException(status_code=404, detail="Room or Exam not found.")

    concurrent_exam_ids = [e.id for e in session_exams] or [exam.id]

    if current_user.role == "INVIGILATOR":
        inv_row = db.execute(
            select(
                Invigilator.id,
                select(InvigilatorAllocation.id)
                .where(
                    InvigilatorAllocation.invigilator_id == Invigilator.id,
                    InvigilatorAllocation.exam_id.in_(concurrent_exam_ids),
                    InvigilatorAllocation.room_id == room_id,
                )
                .limit(1)
                .scalar_subquery()
                .label("alloc_id"),
            ).where(Invigilator.user_id == current_user.id)
        ).first()
        if not inv_row:
            raise HTTPException(status_code=403, detail="Invigilator profile not found.")
        if not inv_row[1]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access Denied: You are not authorized to view the door notice for Room ID {room_id}."
            )

    door_cache_key = f"read:allocation:door-notice:{room_id}:{exam_id}"
    hit, cached_door = ttl_get(door_cache_key)
    if hit:
        return cached_door

    alloc_rows = db.execute(
        select(
            StudentAllocation.bench_id,
            Student.roll_number,
            Student.name,
            Department.code,
            Bench.bench_number,
            Seat.seat_number,
            Exam.subject_code,
        )
        .join(Student, Student.id == StudentAllocation.student_id)
        .outerjoin(Department, Department.id == Student.department_id)
        .outerjoin(Bench, Bench.id == StudentAllocation.bench_id)
        .outerjoin(Seat, Seat.id == StudentAllocation.seat_id)
        .outerjoin(Exam, Exam.id == StudentAllocation.exam_id)
        .where(
            StudentAllocation.room_id == room.id,
            StudentAllocation.exam_id.in_(concurrent_exam_ids),
        )
    ).all()

    students_list: List[DoorNoticeStudent] = []
    benches_used = set()
    question_paper_breakdown: Dict[str, int] = {}

    for bench_id, roll_no, st_name, dept_code, bench_num, seat_num, sub_code in alloc_rows:
        if bench_id:
            benches_used.add(bench_id)
        sub_label = sub_code or "EXAM"
        question_paper_breakdown[sub_label] = question_paper_breakdown.get(sub_label, 0) + 1
        students_list.append(
            DoorNoticeStudent(
                seat_number=seat_num or 1,
                bench_number=bench_num or 1,
                roll_number=roll_no or "",
                name=st_name or "",
                department=dept_code or "GEN",
                subject_code=sub_label,
            )
        )

    # Sort students by bench_number, seat_number
    students_list.sort(key=lambda s: (s.bench_number, s.seat_number))

    exam_type = (getattr(exam, "exam_type", None) or "MID").upper()
    default_subdiv = "REGULAR" if exam_type == "SEM" else "MID_1"
    exam_subdivision = (getattr(exam, "exam_subdivision", None) or default_subdiv).upper()
    exam_title = f"{exam_type} - {exam_subdivision}"

    result = DoorNoticeResponse(
        institution_name="Gokula Krishna College of Engineering",
        exam_title=exam_title,
        subject_code=exam.subject_code,
        subject_name=exam.subject_name,
        exam_date=exam.exam_date,
        exam_type=exam_type,
        exam_subdivision=exam_subdivision,
        time_slot=f"{exam.start_time} - {exam.end_time}",
        room_number=room.room_number,
        block=room.block,
        total_candidates=len(students_list),
        benches_used=len(benches_used),
        students=students_list,
        chief_superintendent_signature="Controller of Examinations, GKCE",
        question_paper_breakdown=question_paper_breakdown
    )
    ttl_set(door_cache_key, result, ttl_seconds=15.0)
    return result

@router.get("/summary")
def get_allocation_global_summary(
    exam_id: Optional[int] = None,
    exam_date: Optional[str] = None,
    session: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Return statistics on examination seating allocations, optionally scoped to a specific
    exam session (by exam_id or exam_date + session).
    Restricted strictly to ROOT administrators.
    """
    from app.models.exam import ExamStudent
    from app.core.analysis_archive import maybe_auto_reset_expired_sem

    maybe_auto_reset_expired_sem(db)

    summary_cache_key = f"read:allocation:summary:{exam_id}:{exam_date}:{session}"
    hit, cached_summary = ttl_get(summary_cache_key)
    if hit:
        return cached_summary

    scoped_exam_ids: Optional[List[int]] = None
    if exam_id is not None or exam_date is not None or session is not None:
        if exam_id is not None and exam_date is None and session is None:
            base_alias = aliased(Exam)
            scoped_exam_ids = list(
                db.execute(
                    select(Exam.id)
                    .join(
                        base_alias,
                        (Exam.exam_date == base_alias.exam_date) & (Exam.session == base_alias.session),
                    )
                    .where(base_alias.id == exam_id)
                ).scalars().all()
            ) or [exam_id]
        else:
            ex_q = select(Exam.id)
            if exam_date:
                ex_q = ex_q.where(Exam.exam_date == exam_date)
            if session:
                ex_q = ex_q.where(Exam.session == session)
            scoped_exam_ids = list(db.execute(ex_q).scalars().all())

    if scoped_exam_ids is not None and not scoped_exam_ids:
        total_rooms_available = int(db.execute(select(func.count(Room.id))).scalar() or 0)
        return {
            "total_students_allocated": 0,
            "total_students_enrolled": 0,
            "total_active_exams": 0,
            "total_rooms_utilized": 0,
            "total_rooms_available": total_rooms_available,
            "branch_mixing_compliance_percent": 0.0,
            "room_occupancy": {},
        }

    # Query 1: Room occupancy via SQL aggregation (also yields total_students_allocated & total_rooms_utilized)
    occ_stmt = select(StudentAllocation.room_id, func.count(StudentAllocation.id))
    if scoped_exam_ids is not None:
        occ_stmt = occ_stmt.where(StudentAllocation.exam_id.in_(scoped_exam_ids))
    occupancy_rows = db.execute(occ_stmt.group_by(StudentAllocation.room_id)).all()
    room_occupancy: Dict[int, int] = {row[0]: int(row[1]) for row in occupancy_rows}
    total_rooms_utilized = len(room_occupancy)
    total_students_allocated = sum(room_occupancy.values())

    # Query 2: Combine global/scoped scalar counts with bench-mixing compliance in a single query
    if scoped_exam_ids is not None:
        enrolled_sq = (
            select(func.count(func.distinct(ExamStudent.student_id)))
            .where(ExamStudent.exam_id.in_(scoped_exam_ids))
            .scalar_subquery()
        )
        active_exams_sq = (
            select(func.count(Exam.id))
            .where(Exam.id.in_(scoped_exam_ids), Exam.status == "ACTIVE")
            .scalar_subquery()
        )
    else:
        enrolled_sq = select(func.count(Student.id)).scalar_subquery()
        active_exams_sq = (
            select(func.count(Exam.id)).where(Exam.status == "ACTIVE").scalar_subquery()
        )
    total_rooms_sq = select(func.count(Room.id)).scalar_subquery()

    compliance = 0.0
    if total_students_allocated > 0:
        bench_subq_stmt = (
            select(
                func.count(StudentAllocation.id).label("occ_cnt"),
                func.count(func.distinct(Student.department_id)).label("dept_cnt"),
                func.count(func.distinct(StudentAllocation.exam_id)).label("exam_cnt"),
                func.max(
                    case(
                        (func.upper(func.coalesce(Exam.exam_type, "MID")) == "SEM", 1),
                        else_=0,
                    )
                ).label("has_sem"),
            )
            .join(Student, Student.id == StudentAllocation.student_id)
            .join(Exam, Exam.id == StudentAllocation.exam_id)
        )
        if scoped_exam_ids is not None:
            bench_subq_stmt = bench_subq_stmt.where(StudentAllocation.exam_id.in_(scoped_exam_ids))
        bench_subq = bench_subq_stmt.group_by(Exam.exam_date, Exam.session, StudentAllocation.bench_id).subquery()
        combined_row = db.execute(
            select(
                enrolled_sq.label("total_enrolled"),
                active_exams_sq.label("active_exams"),
                total_rooms_sq.label("total_rooms"),
                func.count().label("occupied_benches"),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                or_(
                                    bench_subq.c.occ_cnt == 1,
                                    and_(
                                        bench_subq.c.has_sem == 0,
                                        or_(
                                            bench_subq.c.dept_cnt == bench_subq.c.occ_cnt,
                                            bench_subq.c.exam_cnt == bench_subq.c.occ_cnt,
                                        ),
                                    ),
                                ),
                                1,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ).label("compliant_benches"),
            ).select_from(bench_subq)
        ).mappings().one()
        occupied_benches = int(combined_row["occupied_benches"] or 0)
        compliant_benches = int(combined_row["compliant_benches"] or 0)
        compliance = round((compliant_benches / occupied_benches) * 100.0, 1) if occupied_benches > 0 else 0.0
    else:
        combined_row = db.execute(
            select(
                enrolled_sq.label("total_enrolled"),
                active_exams_sq.label("active_exams"),
                total_rooms_sq.label("total_rooms"),
            )
        ).mappings().one()

    total_students_enrolled = int(combined_row["total_enrolled"] or 0)
    total_active_exams = int(combined_row["active_exams"] or 0)
    total_rooms_available = int(combined_row["total_rooms"] or 0)

    summary_payload = {
        "total_students_allocated": total_students_allocated,
        "total_students_enrolled": total_students_enrolled,
        "total_active_exams": total_active_exams,
        "total_rooms_utilized": total_rooms_utilized,
        "total_rooms_available": total_rooms_available,
        "branch_mixing_compliance_percent": compliance,
        "room_occupancy": room_occupancy
    }
    ttl_set(summary_cache_key, summary_payload, ttl_seconds=15.0)
    return summary_payload


@router.get("/reports/room-ranges", response_model=RoomRollRangesReportResponse)
def get_room_roll_ranges_report(
    exam_id: Optional[int] = None,
    exam_date: Optional[str] = None,
    session: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR"])),
):
    """
    Return a room-wise roll number range report (From Roll Number -> End Roll Number)
    grouped by room, branch, year, and section for the active/scoped allocations.
    """
    ranges_cache_key = f"read:allocation:ranges:{exam_id}:{exam_date}:{session}"
    hit, cached_ranges = ttl_get(ranges_cache_key)
    if hit:
        return cached_ranges

    scoped_exam_ids: Optional[List[int]] = None
    if exam_id is not None or exam_date is not None or session is not None:
        if exam_id is not None and exam_date is None and session is None:
            base_alias = aliased(Exam)
            scoped_exam_ids = list(
                db.execute(
                    select(Exam.id)
                    .join(
                        base_alias,
                        (Exam.exam_date == base_alias.exam_date) & (Exam.session == base_alias.session),
                    )
                    .where(base_alias.id == exam_id)
                ).scalars().all()
            ) or [exam_id]
        else:
            ex_q = select(Exam.id)
            if exam_date:
                ex_q = ex_q.where(Exam.exam_date == exam_date)
            if session:
                ex_q = ex_q.where(Exam.session == session)
            scoped_exam_ids = list(db.execute(ex_q).scalars().all())

    if scoped_exam_ids is not None and not scoped_exam_ids:
        return RoomRollRangesReportResponse(total_rooms=0, total_students=0, rooms=[])

    stmt = (
        select(
            Room.id.label("room_id"),
            Room.room_number,
            Room.block,
            Student.roll_number,
            Student.section,
            Student.semester,
            Department.code.label("dept_code"),
            Exam.exam_type,
            Exam.exam_subdivision,
        )
        .select_from(StudentAllocation)
        .join(Room, Room.id == StudentAllocation.room_id)
        .join(Student, Student.id == StudentAllocation.student_id)
        .join(Department, Department.id == Student.department_id)
        .join(Exam, Exam.id == StudentAllocation.exam_id)
    )
    if scoped_exam_ids is not None:
        stmt = stmt.where(StudentAllocation.exam_id.in_(scoped_exam_ids))

    rows = db.execute(stmt.order_by(Room.block, Room.room_number, Student.roll_number)).all()

    if not rows:
        return RoomRollRangesReportResponse(total_rooms=0, total_students=0, rooms=[])

    exam_type = rows[0].exam_type
    exam_subdivision = rows[0].exam_subdivision

    room_meta: Dict[int, tuple] = {}
    room_all_rolls: Dict[int, List[str]] = defaultdict(list)
    room_group_rolls: Dict[int, Dict[tuple, List[str]]] = defaultdict(lambda: defaultdict(list))

    for r in rows:
        rid = r.room_id
        room_meta[rid] = (r.room_number, r.block)
        roll = (r.roll_number or "").strip()
        sec = (getattr(r, "section", None) or "A").strip().upper()
        year = max(1, min(4, ((int(r.semester or 1) - 1) // 2) + 1))
        room_all_rolls[rid].append(roll)
        room_group_rolls[rid][(r.dept_code, sec, year)].append(roll)

    room_items: List[RoomRollRangeItem] = []
    for rid, (r_num, block) in sorted(room_meta.items(), key=lambda kv: (kv[1][1] or "", kv[1][0] or "")):
        all_rolls = sorted(room_all_rolls[rid], key=lambda x: x.upper())
        groups: List[RoomRollRangeGroup] = []
        for (dept_code, sec, year), g_rolls in sorted(room_group_rolls[rid].items(), key=lambda kv: (kv[0][0], kv[0][2], kv[0][1])):
            g_sorted = sorted(g_rolls, key=lambda x: x.upper())
            groups.append(
                RoomRollRangeGroup(
                    branch=dept_code,
                    section=sec,
                    year=year,
                    from_roll=g_sorted[0],
                    to_roll=g_sorted[-1],
                    count=len(g_sorted),
                )
            )
        room_items.append(
            RoomRollRangeItem(
                room_id=rid,
                room_number=r_num,
                block=block,
                total_students=len(all_rolls),
                overall_from_roll=all_rolls[0],
                overall_to_roll=all_rolls[-1],
                groups=groups,
            )
        )

    report_payload = RoomRollRangesReportResponse(
        exam_type=exam_type,
        exam_subdivision=exam_subdivision,
        total_rooms=len(room_items),
        total_students=sum(item.total_students for item in room_items),
        rooms=room_items,
    )
    ttl_set(ranges_cache_key, report_payload, ttl_seconds=15.0)
    return report_payload

@router.delete("/reset")
def reset_all_allocations(
    exam_id: Optional[int] = None,
    exam_date: Optional[str] = None,
    session: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Clear student seating and invigilator duty allocations back to unassigned/null state,
    and reset examination status to SCHEDULED.
    Optionally scoped by exam_id or (exam_date, session).
    Restricted to ROOT administrators.
    """
    stmt = delete(StudentAllocation)
    inv_stmt = delete(InvigilatorAllocation)
    att_stmt = delete(AttendanceRecord)
    if exam_id:
        stmt = stmt.where(StudentAllocation.exam_id == exam_id)
        inv_stmt = inv_stmt.where(InvigilatorAllocation.exam_id == exam_id)
        att_stmt = att_stmt.where(AttendanceRecord.exam_id == exam_id)
        ex = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
        if ex:
            ex.status = "SCHEDULED"
    elif exam_date or session:
        ex_q = select(Exam)
        if exam_date:
            ex_q = ex_q.where(Exam.exam_date == exam_date)
        if session:
            ex_q = ex_q.where(Exam.session == session)
        target_exams = db.execute(ex_q).scalars().all()
        target_ids = [e.id for e in target_exams]
        for e in target_exams:
            e.status = "SCHEDULED"
        if target_ids:
            stmt = stmt.where(StudentAllocation.exam_id.in_(target_ids))
            inv_stmt = inv_stmt.where(InvigilatorAllocation.exam_id.in_(target_ids))
            att_stmt = att_stmt.where(AttendanceRecord.exam_id.in_(target_ids))
        else:
            db.commit()
            return {"message": "No matching examinations found for the specified session."}
    else:
        exams = db.execute(select(Exam)).scalars().all()
        for e in exams:
            e.status = "SCHEDULED"

    db.execute(att_stmt)
    db.execute(stmt)
    db.execute(inv_stmt)
    db.commit()
    invalidate_cache("read:exams:", "read:allocation:")
    return {"message": "All seating allocations and invigilator duty assignments cleared successfully. Seats and duties are now unassigned (NULL)."}


@router.delete("/reset/room/{room_id}")
def reset_room_allocation(
    room_id: int,
    exam_id: Optional[int] = None,
    exam_date: Optional[str] = None,
    session: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Clear student seating and invigilator duty allocations for a single room.
    Optionally scoped by exam_id or (exam_date, session).
    Never affects other rooms or other exams' allocations.
    """
    att_stmt = delete(AttendanceRecord).where(AttendanceRecord.room_id == room_id)
    stmt = delete(StudentAllocation).where(StudentAllocation.room_id == room_id)
    inv_stmt = delete(InvigilatorAllocation).where(InvigilatorAllocation.room_id == room_id)
    affected_exam_q = (
        select(StudentAllocation.exam_id)
        .where(StudentAllocation.room_id == room_id)
        .distinct()
    )

    if exam_id:
        att_stmt = att_stmt.where(AttendanceRecord.exam_id == exam_id)
        stmt = stmt.where(StudentAllocation.exam_id == exam_id)
        inv_stmt = inv_stmt.where(InvigilatorAllocation.exam_id == exam_id)
        affected_exam_q = affected_exam_q.where(StudentAllocation.exam_id == exam_id)
    elif exam_date or session:
        ex_q = select(Exam.id)
        if exam_date:
            ex_q = ex_q.where(Exam.exam_date == exam_date)
        if session:
            ex_q = ex_q.where(Exam.session == session)
        target_ids = list(db.execute(ex_q).scalars().all())
        if not target_ids:
            return {
                "message": "No matching examinations found for the specified session.",
                "room_id": room_id,
            }
        att_stmt = att_stmt.where(AttendanceRecord.exam_id.in_(target_ids))
        stmt = stmt.where(StudentAllocation.exam_id.in_(target_ids))
        inv_stmt = inv_stmt.where(InvigilatorAllocation.exam_id.in_(target_ids))
        affected_exam_q = affected_exam_q.where(StudentAllocation.exam_id.in_(target_ids))

    affected_exam_ids = list(db.execute(affected_exam_q).scalars().all())
    db.execute(att_stmt)
    res = db.execute(stmt)
    db.execute(inv_stmt)

    # Revert ONLY exams that now have zero remaining allocations across all rooms
    if affected_exam_ids:
        still_allocated = set(
            db.execute(
                select(StudentAllocation.exam_id)
                .where(StudentAllocation.exam_id.in_(affected_exam_ids))
                .distinct()
            ).scalars().all()
        )
        emptied_ids = [eid for eid in affected_exam_ids if eid not in still_allocated]
        if emptied_ids:
            emptied_exams = db.execute(select(Exam).where(Exam.id.in_(emptied_ids))).scalars().all()
            for ex in emptied_exams:
                if ex.status == "ACTIVE":
                    ex.status = "SCHEDULED"

    db.commit()
    invalidate_cache("read:exams:", "read:allocation:")
    return {"message": f"Cleared {res.rowcount or 0} seating allocation(s) for room {room_id}.", "room_id": room_id}




class SeatSwapRequest(BaseModel):
    source_seat_id: int
    target_seat_id: int
    exam_id: int

@router.post("/override/swap")
def manual_swap_seats(
    payload: SeatSwapRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Manual Override: Swap or move candidates between two seats in the 2D grid.
    Restricted to ROOT administrators.
    """
    if payload.source_seat_id == payload.target_seat_id:
        raise HTTPException(status_code=400, detail="Source and target seats must be different.")

    seats_by_id = {
        s.id: s
        for s in db.execute(
            select(Seat).where(Seat.id.in_([payload.source_seat_id, payload.target_seat_id]))
        ).scalars().all()
    }
    seat1 = seats_by_id.get(payload.source_seat_id)
    seat2 = seats_by_id.get(payload.target_seat_id)
    if not seat1 or not seat2:
        raise HTTPException(status_code=404, detail="One or both seats not found.")

    benches_by_id = {
        b.id: b
        for b in db.execute(
            select(Bench).where(Bench.id.in_(list({seat1.bench_id, seat2.bench_id})))
        ).scalars().all()
    }
    bench1 = benches_by_id.get(seat1.bench_id)
    bench2 = benches_by_id.get(seat2.bench_id)
    if not bench1 or not bench2:
        raise HTTPException(status_code=404, detail="Bench for one or both seats not found.")

    # Resolve all concurrent exams sharing the same (exam_date, session)
    concurrent_exam_ids: List[int] = []
    base_exam = None
    if payload.exam_id:
        base_alias = aliased(Exam)
        session_exams = list(
            db.execute(
                select(Exam)
                .join(
                    base_alias,
                    (Exam.exam_date == base_alias.exam_date) & (Exam.session == base_alias.session),
                )
                .where(base_alias.id == payload.exam_id)
            ).scalars().all()
        )
        base_exam = next((e for e in session_exams if e.id == payload.exam_id), None)
        concurrent_exam_ids = [e.id for e in session_exams] or [payload.exam_id]

    alloc_stmt = select(StudentAllocation).where(StudentAllocation.seat_id.in_([seat1.id, seat2.id]))
    if concurrent_exam_ids:
        alloc_stmt = alloc_stmt.where(StudentAllocation.exam_id.in_(concurrent_exam_ids))
    seat_allocs = db.execute(alloc_stmt).scalars().all()
    alloc1 = next((a for a in seat_allocs if a.seat_id == seat1.id), None)
    alloc2 = next((a for a in seat_allocs if a.seat_id == seat2.id), None)

    if not alloc1 and not alloc2:
        raise HTTPException(status_code=400, detail="Cannot swap: both selected seats are currently vacant.")

    # Validate SEM single-seater / isolation & branch-mixing rules on both affected benches post-swap
    bench_ids_to_check = list({bench1.id, bench2.id})
    bench_allocs_stmt = select(StudentAllocation).where(StudentAllocation.bench_id.in_(bench_ids_to_check))
    if concurrent_exam_ids:
        bench_allocs_stmt = bench_allocs_stmt.where(StudentAllocation.exam_id.in_(concurrent_exam_ids))
    bench_allocs = db.execute(bench_allocs_stmt).scalars().all()

    extra_seat_ids = list({a.seat_id for a in bench_allocs} - {seat1.id, seat2.id})
    involved_student_ids = list({a.student_id for a in bench_allocs})
    involved_exam_ids = list({a.exam_id for a in bench_allocs} | ({base_exam.id} if base_exam else set()))

    seat_map = dict(seats_by_id)
    if extra_seat_ids:
        seat_map.update(
            {s.id: s for s in db.execute(select(Seat).where(Seat.id.in_(extra_seat_ids))).scalars().all()}
        )
    student_map = {s.id: s for s in db.execute(select(Student).where(Student.id.in_(involved_student_ids))).scalars().all()} if involved_student_ids else {}
    exam_map = {e.id: e for e in db.execute(select(Exam).where(Exam.id.in_(involved_exam_ids))).scalars().all()} if involved_exam_ids else {}
    dept_map = {d.id: d.code for d in db.execute(select(Department)).scalars().all()}
    bench_map = benches_by_id

    post_swap_benches: Dict[int, List[tuple]] = defaultdict(list)
    for a in bench_allocs:
        if alloc1 and a.id == alloc1.id:
            target_bench_id, target_seat = bench2.id, seat2
        elif alloc2 and a.id == alloc2.id:
            target_bench_id, target_seat = bench1.id, seat1
        else:
            target_bench_id = a.bench_id
            target_seat = seat_map.get(a.seat_id)

        st_obj = student_map.get(a.student_id)
        ex_obj = exam_map.get(a.exam_id)
        if target_seat and st_obj and ex_obj:
            post_swap_benches[target_bench_id].append((a, target_seat, st_obj, ex_obj))

    base_is_sem = bool(base_exam and (getattr(base_exam, "exam_type", "MID") or "MID").upper() == "SEM")
    for bid, occupants in post_swap_benches.items():
        bench_num = bench_map[bid].bench_number if bid in bench_map else bid
        has_sem_occupant = base_is_sem or any(
            (getattr(ex_obj, "exam_type", "MID") or "MID").upper() == "SEM"
            for _, _, _, ex_obj in occupants
        )
        if has_sem_occupant:
            if len(occupants) > 1:
                raise HTTPException(
                    status_code=400,
                    detail=f"SEM isolation violation: Semester examination candidates cannot share Bench #{bench_num} with another student."
                )
            if occupants[0][1].seat_number != 1:
                raise HTTPException(
                    status_code=400,
                    detail=f"SEM single-seater policy violation: Seat 02 on Bench #{bench_num} must remain vacant for semester examinations."
                )
        elif len(occupants) >= 2:
            for i in range(len(occupants)):
                for j in range(i + 1, len(occupants)):
                    st_a = occupants[i][2]
                    st_b = occupants[j][2]
                    ex_a = occupants[i][3]
                    ex_b = occupants[j][3]
                    if st_a.department_id == st_b.department_id and ex_a.id == ex_b.id:
                        dept_code = dept_map.get(st_a.department_id, str(st_a.department_id))
                        raise HTTPException(
                            status_code=400,
                            detail=f"Branch-mixing violation: Cannot seat two {dept_code} students together on Bench #{bench_num}."
                        )

    if alloc1 and alloc2:
        st1_id = alloc1.student_id
        st2_id = alloc2.student_id
        exam1_id = alloc1.exam_id
        exam2_id = alloc2.exam_id

        db.delete(alloc1)
        db.delete(alloc2)
        db.flush()

        new_alloc1 = StudentAllocation(
            exam_id=exam2_id,
            student_id=st2_id,
            room_id=bench1.room_id,
            bench_id=bench1.id,
            seat_id=seat1.id
        )
        new_alloc2 = StudentAllocation(
            exam_id=exam1_id,
            student_id=st1_id,
            room_id=bench2.room_id,
            bench_id=bench2.id,
            seat_id=seat2.id
        )
        db.add(new_alloc1)
        db.add(new_alloc2)
        if bench1.room_id != bench2.room_id:
            att1 = db.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.exam_id == exam1_id,
                    AttendanceRecord.student_id == st1_id,
                )
            ).scalars().all()
            for rec in att1:
                rec.room_id = bench2.room_id
            att2 = db.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.exam_id == exam2_id,
                    AttendanceRecord.student_id == st2_id,
                )
            ).scalars().all()
            for rec in att2:
                rec.room_id = bench1.room_id
    elif alloc1 and not alloc2:
        old_room_id = alloc1.room_id
        alloc1.seat_id = seat2.id
        alloc1.bench_id = bench2.id
        alloc1.room_id = bench2.room_id
        if old_room_id != bench2.room_id:
            att1 = db.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.exam_id == alloc1.exam_id,
                    AttendanceRecord.student_id == alloc1.student_id,
                )
            ).scalars().all()
            for rec in att1:
                rec.room_id = bench2.room_id
    elif alloc2 and not alloc1:
        old_room_id = alloc2.room_id
        alloc2.seat_id = seat1.id
        alloc2.bench_id = bench1.id
        alloc2.room_id = bench1.room_id
        if old_room_id != bench1.room_id:
            att2 = db.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.exam_id == alloc2.exam_id,
                    AttendanceRecord.student_id == alloc2.student_id,
                )
            ).scalars().all()
            for rec in att2:
                rec.room_id = bench1.room_id

    db.commit()
    invalidate_cache("read:exams:", "read:allocation:")
    return {
        "success": True,
        "message": f"Successfully updated seats #{seat1.seat_number} and #{seat2.seat_number}.",
        "source_seat_id": payload.source_seat_id,
        "target_seat_id": payload.target_seat_id
    }
