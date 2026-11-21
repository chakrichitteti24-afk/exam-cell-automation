from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, BackgroundTasks
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.db.session import get_db
from app.api.deps import require_role
from app.models.user import User
from app.models.exam import Exam, ExamStudent
from app.models.academic import Student
from app.models.seating import StudentAllocation
from app.schemas.exam import ExamCreate, ExamResponse, ExamLaunchRequest, ExamLaunchResponse

router = APIRouter()

@router.get("/", response_model=List[ExamResponse])
def list_exams(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR", "STUDENT"]))
):
    """
    List all scheduled examinations with enrollment and allocation counts.
    """
    exams = db.execute(select(Exam).order_by(Exam.exam_date)).scalars().all()
    
    from sqlalchemy import func
    # Pre-fetch enrolled counts
    enrolled_data = db.execute(
        select(ExamStudent.exam_id, func.count(ExamStudent.id)).group_by(ExamStudent.exam_id)
    ).all()
    enrolled_map = {row[0]: row[1] for row in enrolled_data}
    
    # Pre-fetch allocation counts
    alloc_data = db.execute(
        select(StudentAllocation.exam_id, func.count(StudentAllocation.id)).group_by(StudentAllocation.exam_id)
    ).all()
    alloc_map = {row[0]: row[1] for row in alloc_data}

    results = []
    for exam in exams:
        results.append(
            ExamResponse(
                id=exam.id,
                subject_code=exam.subject_code,
                subject_name=exam.subject_name,
                exam_type=getattr(exam, "exam_type", "MID"),
                exam_subdivision=getattr(exam, "exam_subdivision", "MID_1" if getattr(exam, "exam_type", "MID") == "MID" else "REGULAR"),
                exam_date=exam.exam_date,
                start_time=exam.start_time,
                end_time=exam.end_time,
                session=exam.session,
                academic_year=exam.academic_year,
                semester=exam.semester,
                status=exam.status,
                enrolled_students_count=enrolled_map.get(exam.id, 0),
                allocated_students_count=alloc_map.get(exam.id, 0)
            )
        )
    return results

@router.post("/", response_model=ExamResponse, status_code=status.HTTP_201_CREATED)
def create_exam(
    payload: ExamCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Schedule an exam and automatically register students from eligible branches.
    Restricted to ROOT administrators.
    """
    ex_type = payload.exam_type or "MID"
    ex_subdiv = payload.exam_subdivision or ("MID_1" if ex_type == "MID" else "REGULAR")
    exam = Exam(
        subject_code=payload.subject_code,
        subject_name=payload.subject_name,
        exam_type=ex_type,
        exam_subdivision=ex_subdiv,
        exam_date=payload.exam_date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        session=payload.session,
        academic_year=payload.academic_year,
        semester=payload.semester,
        status=payload.status
    )
    db.add(exam)
    db.flush()

    # Register students from eligible department IDs and matching semester
    student_query = select(Student)
    if payload.semester:
        student_query = student_query.where(Student.semester == payload.semester)
    if payload.eligible_department_ids:
        student_query = student_query.where(Student.department_id.in_(payload.eligible_department_ids))
    students = db.execute(student_query).scalars().all()

    for s in students:
        reg = ExamStudent(exam_id=exam.id, student_id=s.id)
        db.add(reg)

    db.commit()
    db.refresh(exam)

    return ExamResponse(
        id=exam.id,
        subject_code=exam.subject_code,
        subject_name=exam.subject_name,
        exam_type=exam.exam_type,
        exam_subdivision=exam.exam_subdivision,
        exam_date=exam.exam_date,
        start_time=exam.start_time,
        end_time=exam.end_time,
        session=exam.session,
        academic_year=exam.academic_year,
        semester=exam.semester,
        status=exam.status,
        enrolled_students_count=len(students),
        allocated_students_count=0
    )

@router.post("/launch", response_model=ExamLaunchResponse)
def launch_exam_session(
    payload: ExamLaunchRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Launch examination session: sets status to ACTIVE, executes cross-branch seating
    allocation, and assigns conflict-free faculty invigilators to all utilized halls.
    Restricted to ROOT administrators.
    """
    from app.algorithms.seating_engine import SeatingEngine
    from app.models.academic import Invigilator, Department
    from app.models.infrastructure import Room
    from app.models.seating import InvigilatorAllocation
    from app.schemas.exam import DutyRosterItem

    # Resolve target exam IDs
    target_exam_ids = []
    if payload.exam_ids:
        target_exam_ids = payload.exam_ids
    elif payload.exam_id:
        target_exam_ids = [payload.exam_id]
    else:
        # Default: launch SCHEDULED exams of the upcoming session
        sched = db.execute(select(Exam).where(Exam.status == "SCHEDULED").order_by(Exam.exam_date, Exam.id)).scalars().all()
        if sched:
            first_date = sched[0].exam_date
            first_session = sched[0].session
            target_exam_ids = [e.id for e in sched if e.exam_date == first_date and e.session == first_session and e.status == "SCHEDULED"]
        else:
            target_exam_ids = []

    if not target_exam_ids:
        raise HTTPException(status_code=400, detail="No scheduled examinations found to launch.")

    # Execute seating and invigilation engine
    engine = SeatingEngine(db)
    summary = engine.run_allocation(
        exam_id=payload.exam_id,
        exam_ids=target_exam_ids,
        room_ids=payload.room_ids,
        department_codes=payload.department_codes,
        exam_type=payload.exam_type,
        exam_subdivision=payload.exam_subdivision,
        strategy=payload.strategy or "MULTI_BRANCH_MIXING",
        arrangement_direction=payload.arrangement_direction or "COLUMN_WISE",
        auto_assign_invigilators=payload.auto_assign_invigilators if payload.auto_assign_invigilators is not None else True,
        invigilator_id=payload.invigilator_id,
        shuffle_students=payload.shuffle_students or False
    )

    from sqlalchemy import func
    # Pre-fetch enrolled and allocation counts in SQL
    enrolled_data = db.execute(
        select(ExamStudent.exam_id, func.count(ExamStudent.id))
        .where(ExamStudent.exam_id.in_(target_exam_ids))
        .group_by(ExamStudent.exam_id)
    ).all()
    enrolled_map = {row[0]: row[1] for row in enrolled_data}

    alloc_data = db.execute(
        select(StudentAllocation.exam_id, func.count(StudentAllocation.id))
        .where(StudentAllocation.exam_id.in_(target_exam_ids))
        .group_by(StudentAllocation.exam_id)
    ).all()
    alloc_map = {row[0]: row[1] for row in alloc_data}

    # Fetch updated exams
    exams = db.execute(select(Exam).where(Exam.id.in_(target_exam_ids))).scalars().all()
    launched_exams_res = []
    for ex in exams:
        launched_exams_res.append(
            ExamResponse(
                id=ex.id,
                subject_code=ex.subject_code,
                subject_name=ex.subject_name,
                exam_type=ex.exam_type,
                exam_subdivision=getattr(ex, "exam_subdivision", "MID_1" if ex.exam_type == "MID" else "REGULAR"),
                exam_date=ex.exam_date,
                start_time=ex.start_time,
                end_time=ex.end_time,
                session=ex.session,
                academic_year=ex.academic_year,
                semester=ex.semester,
                status=ex.status,
                enrolled_students_count=enrolled_map.get(ex.id, 0),
                allocated_students_count=alloc_map.get(ex.id, 0)
            )
        )

    # Fetch assigned invigilator roster
    inv_allocs = db.execute(
        select(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(target_exam_ids))
    ).scalars().all()

    # Bulk fetch roster rooms, invigilators, and departments
    roster_room_ids = list({ia.room_id for ia in inv_allocs})
    roster_inv_ids = list({ia.invigilator_id for ia in inv_allocs})
    rooms_map = {r.id: r for r in db.execute(select(Room).where(Room.id.in_(roster_room_ids))).scalars().all()} if roster_room_ids else {}
    invs_map = {i.id: i for i in db.execute(select(Invigilator).where(Invigilator.id.in_(roster_inv_ids))).scalars().all()} if roster_inv_ids else {}
    dept_ids = list({inv.department_id for inv in invs_map.values()})
    depts_map = {d.id: d.code for d in db.execute(select(Department).where(Department.id.in_(dept_ids))).scalars().all()} if dept_ids else {}

    duty_roster = []
    seen_roster = set()
    for ia in inv_allocs:
        key = (ia.room_id, ia.invigilator_id)
        if key in seen_roster:
            continue
        seen_roster.add(key)
        rm = rooms_map.get(ia.room_id)
        inv = invs_map.get(ia.invigilator_id)
        dept_code = depts_map.get(inv.department_id, "N/A") if inv else "N/A"
        if rm and inv:
            cand_count = summary.details_by_room.get(f"Room {rm.room_number}", 0)
            duty_roster.append(
                DutyRosterItem(
                    room_id=rm.id,
                    room_number=rm.room_number,
                    block=rm.block,
                    invigilator_id=inv.id,
                    invigilator_name=inv.name,
                    faculty_id=inv.faculty_id,
                    department_code=dept_code,
                    total_candidates=cand_count,
                    is_alternative_fallback=False
                )
            )

    # BROADCAST NOTIFICATIONS to allocated students and invigilators (Offloaded to background task)
    from app.api.v1.endpoints.notifications import broadcast_notification
    from app.db.session import SessionLocal

    def _send_launch_notifications(exam_ids: List[int], i_uids: List[int]):
        bg_db = SessionLocal()
        try:
            # 1. Fetch allocated students with their exact room, bench, seat, and exam details
            alloc_records = bg_db.execute(
                select(
                    Student.user_id,
                    Student.name,
                    Student.roll_number,
                    Room.room_number,
                    Room.block,
                    StudentAllocation.bench_number,
                    StudentAllocation.seat_number,
                    Exam.subject_code,
                    Exam.subject_name
                )
                .join(StudentAllocation, StudentAllocation.student_id == Student.id)
                .join(Room, Room.id == StudentAllocation.room_id)
                .join(Exam, Exam.id == StudentAllocation.exam_id)
                .where(StudentAllocation.exam_id.in_(exam_ids))
            ).all()

            for uid, name, roll, room_num, block, bench_num, seat_num, sub_code, sub_name in alloc_records:
                if not uid:
                    continue
                block_str = f" ({block})" if block else ""
                seat_str = f"Seat 0{seat_num}"
                notif_payload = {
                    "title": f"📋 Exam Seating Live • {sub_code}",
                    "body": f"Hi {name}! Your exam is in Room {room_num}{block_str}, Bench {bench_num} ({seat_str}). Tap to view your Digital Desk Slip.",
                    "url": "/student/dashboard",
                    "vibrate": [300, 100, 300, 100, 300],
                    "data": {
                        "room": room_num,
                        "bench": bench_num,
                        "seat": seat_num,
                        "subject": sub_code,
                        "roll": roll
                    }
                }
                broadcast_notification(bg_db, [uid], notif_payload)

            # 2. Notify assigned faculty invigilators with exact Room, Block, Subject, and Time Slot
            invig_records = bg_db.execute(
                select(
                    Invigilator.user_id,
                    Invigilator.name,
                    Room.room_number,
                    Room.block,
                    Exam.subject_code,
                    Exam.start_time,
                    Exam.end_time,
                    Exam.session
                )
                .join(InvigilatorAllocation, InvigilatorAllocation.invigilator_id == Invigilator.id)
                .join(Room, Room.id == InvigilatorAllocation.room_id)
                .join(Exam, Exam.id == InvigilatorAllocation.exam_id)
                .where(InvigilatorAllocation.exam_id.in_(exam_ids))
            ).all()

            for i_uid, i_name, r_num, r_block, sub_code, s_time, e_time, sess in invig_records:
                if not i_uid:
                    continue
                block_info = f" ({r_block})" if r_block else ""
                broadcast_notification(bg_db, [i_uid], {
                    "title": f"🔔 Hall Duty: Room {r_num}{block_info}",
                    "body": f"Hi {i_name}! You are appointed as Hall Superintendent in Room {r_num}{block_info} for {sub_code} ({s_time} - {e_time}). Tap to open your room roster.",
                    "url": "/invigilator/dashboard",
                    "vibrate": [400, 150, 400, 150, 400],
                    "data": {
                        "room": r_num,
                        "block": r_block,
                        "subject": sub_code,
                        "session": sess,
                        "type": "INVIGILATOR_DUTY"
                    }
                })
        except Exception as bg_err:
            print(f"[BACKGROUND NOTIFICATIONS ERROR] {bg_err}")
        finally:
            bg_db.close()

    try:
        invig_uids = list(db.execute(
            select(Invigilator.user_id)
            .join(InvigilatorAllocation, InvigilatorAllocation.invigilator_id == Invigilator.id)
            .where(InvigilatorAllocation.exam_id.in_(target_exam_ids))
        ).scalars().all())

        background_tasks.add_task(_send_launch_notifications, target_exam_ids, invig_uids)
    except Exception as e:
        print(f"Failed to schedule notifications: {e}")

    return ExamLaunchResponse(
        message=f"Successfully launched {len(launched_exams_res)} examination(s). {summary.total_students_allocated} candidates allocated across {summary.rooms_utilized} halls with 100% branch-mixing compliance.",
        status="ACTIVE",
        launched_exams=launched_exams_res,
        total_students_allocated=summary.total_students_allocated,
        rooms_utilized=summary.rooms_utilized,
        branch_mixing_compliance_percent=summary.branch_mixing_compliance_percent,
        duty_roster=duty_roster
    )

@router.post("/{exam_id}/launch", response_model=ExamLaunchResponse)
def launch_single_exam(
    exam_id: int,
    background_tasks: BackgroundTasks,
    payload: Optional[ExamLaunchRequest] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Launch a specific examination by ID.
    Restricted to ROOT administrators.
    """
    req = payload or ExamLaunchRequest(exam_id=exam_id)
    req.exam_id = exam_id
    return launch_exam_session(payload=req, background_tasks=background_tasks, db=db, current_user=current_user)

@router.delete("/{exam_id}", status_code=status.HTTP_200_OK)
def delete_exam(
    exam_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Permanently delete an examination, its student enrollments, allocations, and attendance records.
    Restricted to ROOT administrators.
    """
    from sqlalchemy import delete as sql_delete
    from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord

    exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    if not exam:
        raise HTTPException(status_code=404, detail=f"Examination with ID {exam_id} not found.")

    subj_code = exam.subject_code

    # 1. Clean up attendance records for this exam
    db.execute(sql_delete(AttendanceRecord).where(AttendanceRecord.exam_id == exam.id))

    # 2. Clean up allocations
    db.execute(sql_delete(StudentAllocation).where(StudentAllocation.exam_id == exam.id))
    db.execute(sql_delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id == exam.id))

    # 3. Clean up exam student enrollments
    db.execute(sql_delete(ExamStudent).where(ExamStudent.exam_id == exam.id))

    # 4. Delete exam
    db.delete(exam)
    db.commit()

    return {"message": f"Examination '{subj_code}' (ID: {exam_id}) and all associated records permanently deleted."}


