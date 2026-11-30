from datetime import datetime, timezone
from typing import List, Dict
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import func, select
from app.db.session import get_db
from app.api.deps import require_role, get_current_user
from app.models.user import User
from app.models.academic import Invigilator, Student
from app.models.seating import AttendanceRecord, InvigilatorAllocation, StudentAllocation
from app.schemas.seating import AttendanceUpdateRequest

router = APIRouter()

@router.post("/mark")
def mark_student_attendance(
    payload: AttendanceUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR"]))
):
    """
    Mark student examination attendance (PRESENT, ABSENT, MALPRACTICE).
    Enforces room sandboxing for invigilators: must be assigned to this room for this session.
    Supports concurrent multi-exam rooms seamlessly.
    """
    from app.models.exam import Exam

    # Resolve concurrent session exams
    base_exam = db.execute(select(Exam).where(Exam.id == payload.exam_id)).scalar_one_or_none()
    concurrent_exam_ids = [payload.exam_id]
    if base_exam:
        s_exams = db.execute(
            select(Exam.id).where(
                Exam.exam_date == base_exam.exam_date,
                Exam.session == base_exam.session
            )
        ).scalars().all()
        if s_exams:
            concurrent_exam_ids = list(s_exams)

    inv_id = None
    if current_user.role == "INVIGILATOR":
        inv_row = db.execute(
            select(
                Invigilator.id,
                select(InvigilatorAllocation.id)
                .where(
                    InvigilatorAllocation.invigilator_id == Invigilator.id,
                    InvigilatorAllocation.room_id == payload.room_id,
                    InvigilatorAllocation.exam_id.in_(concurrent_exam_ids),
                )
                .limit(1)
                .scalar_subquery()
                .label("alloc_id"),
            ).where(Invigilator.user_id == current_user.id)
        ).first()
        if not inv_row:
            raise HTTPException(status_code=403, detail="Invigilator profile not found.")
        inv_id, alloc_id = inv_row
        if not alloc_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access Denied: You are not authorized to mark attendance for this room."
            )

    # Verify student is allocated in this room (checking matching or concurrent session exam)
    alloc = db.execute(
        select(StudentAllocation).where(
            StudentAllocation.student_id == payload.student_id,
            StudentAllocation.room_id == payload.room_id,
            StudentAllocation.exam_id.in_(concurrent_exam_ids)
        )
    ).scalar_one_or_none()
    if not alloc:
        raise HTTPException(
            status_code=400,
            detail="Student is not allocated in this examination room."
        )

    effective_exam_id = alloc.exam_id

    # Upsert attendance record under the student's actual exam ID
    record = db.execute(
        select(AttendanceRecord).where(
            AttendanceRecord.exam_id == effective_exam_id,
            AttendanceRecord.student_id == payload.student_id
        )
    ).scalar_one_or_none()

    if not record:
        record = AttendanceRecord(
            exam_id=effective_exam_id,
            student_id=payload.student_id,
            room_id=payload.room_id,
            status=payload.status,
            marked_by_invigilator_id=inv_id,
            marked_at=datetime.now(timezone.utc)
        )
        db.add(record)
    else:
        record.status = payload.status
        record.room_id = payload.room_id
        record.marked_by_invigilator_id = inv_id
        record.marked_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(record)

    return {
        "success": True,
        "student_id": payload.student_id,
        "exam_id": effective_exam_id,
        "status": record.status,
        "marked_at": record.marked_at.isoformat()
    }

@router.get("/exam/{exam_id}/room/{room_id}")
def get_room_attendance_summary(
    exam_id: int,
    room_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR"]))
):
    """
    Get summary headcount of present, absent, and total candidates in a room.
    Enforces room sandboxing for invigilators and includes all concurrent session exams.
    """
    from app.models.exam import Exam

    # Resolve concurrent session exams so multi-branch rooms reflect full headcount
    base_exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    concurrent_exam_ids = [exam_id]
    if base_exam:
        session_exams = db.execute(
            select(Exam.id).where(
                Exam.exam_date == base_exam.exam_date,
                Exam.session == base_exam.session
            )
        ).scalars().all()
        if session_exams:
            concurrent_exam_ids = list(session_exams)

    if current_user.role == "INVIGILATOR":
        inv_row = db.execute(
            select(
                Invigilator.id,
                select(InvigilatorAllocation.id)
                .where(
                    InvigilatorAllocation.invigilator_id == Invigilator.id,
                    InvigilatorAllocation.room_id == room_id,
                    InvigilatorAllocation.exam_id.in_(concurrent_exam_ids),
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
                detail="Access Denied: You are not authorized to view attendance for unassigned rooms."
            )

    total_allocated = db.execute(
        select(func.count(StudentAllocation.id)).where(
            StudentAllocation.room_id == room_id,
            StudentAllocation.exam_id.in_(concurrent_exam_ids),
        )
    ).scalar() or 0

    att_counts = (
        dict(
            db.execute(
                select(AttendanceRecord.status, func.count(AttendanceRecord.id))
                .where(
                    AttendanceRecord.room_id == room_id,
                    AttendanceRecord.exam_id.in_(concurrent_exam_ids),
                )
                .group_by(AttendanceRecord.status)
            ).all()
        )
        if total_allocated > 0
        else {}
    )

    present_count = int(att_counts.get("PRESENT", 0))
    absent_count = int(att_counts.get("ABSENT", 0))
    malpractice_count = int(att_counts.get("MALPRACTICE", 0))
    marked_total = sum(int(v) for v in att_counts.values())
    unmarked_count = max(0, int(total_allocated) - marked_total)

    return {
        "room_id": room_id,
        "exam_id": exam_id,
        "total_allocated": total_allocated,
        "present_count": present_count,
        "absent_count": absent_count,
        "malpractice_count": malpractice_count,
        "unmarked_count": unmarked_count
    }
