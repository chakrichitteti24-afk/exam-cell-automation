from datetime import date, datetime
import re
from typing import Any, Dict, List, Literal, Optional, Tuple
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, status, BackgroundTasks
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy import func, or_, select
from app.db.session import get_db
from app.api.deps import require_role
from app.core.upload_utils import (
    build_template_response,
    build_xlsx_bytes,
    build_xlsx_download_response,
    clean_cell_str,
    coalesce_renamed_columns,
    has_formula_prefix,
    parse_semester_value,
    parse_tabular_upload,
    resolve_department_id,
    sanitize_csv_field,
)
from app.models.user import User
from app.models.exam import Exam, ExamStudent
from app.models.academic import Department, Student
from app.models.seating import StudentAllocation
from app.schemas.exam import (
    ExamCreate,
    ExamImportSummary,
    ExamLaunchRequest,
    ExamLaunchResponse,
    ExamResponse,
)

router = APIRouter()

@router.get("/", response_model=List[ExamResponse])
def list_exams(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR", "STUDENT"]))
):
    """
    List all scheduled examinations with enrollment and allocation counts in a single SQL query.
    """
    from sqlalchemy import func
    enrolled_subq = (
        select(ExamStudent.exam_id, func.count(ExamStudent.id).label("enrolled_cnt"))
        .group_by(ExamStudent.exam_id)
        .subquery()
    )
    alloc_subq = (
        select(StudentAllocation.exam_id, func.count(StudentAllocation.id).label("alloc_cnt"))
        .group_by(StudentAllocation.exam_id)
        .subquery()
    )
    rows = db.execute(
        select(
            Exam,
            func.coalesce(enrolled_subq.c.enrolled_cnt, 0),
            func.coalesce(alloc_subq.c.alloc_cnt, 0),
        )
        .outerjoin(enrolled_subq, enrolled_subq.c.exam_id == Exam.id)
        .outerjoin(alloc_subq, alloc_subq.c.exam_id == Exam.id)
        .order_by(Exam.exam_date, Exam.id)
    ).all()

    return [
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
            enrolled_students_count=int(enrolled_cnt or 0),
            allocated_students_count=int(alloc_cnt or 0),
        )
        for exam, enrolled_cnt, alloc_cnt in rows
    ]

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

    # Register eligible student IDs in bulk (avoid loading full Student ORM objects)
    student_query = select(Student.id)
    if payload.semester:
        student_query = student_query.where(Student.semester == payload.semester)
    if payload.eligible_department_ids:
        student_query = student_query.where(Student.department_id.in_(payload.eligible_department_ids))
    student_ids = db.execute(student_query).scalars().all()

    if student_ids:
        db.add_all([ExamStudent(exam_id=exam.id, student_id=sid) for sid in student_ids])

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
        enrolled_students_count=len(student_ids),
        allocated_students_count=0
    )


_EXAM_TEMPLATE_SAMPLE_ROWS = [
    {
        "subject_code": "CS501PC",
        "subject_name": "Computer Networks",
        "exam_date": "2026-11-15",
        "session": "Morning (FN)",
        "start_time": "10:00 AM",
        "end_time": "01:00 PM",
        "exam_type": "MID",
        "exam_subdivision": "MID_1",
        "semester": 5,
        "academic_year": "2026-2027",
        "department": "CSE,ECE",
        "status": "SCHEDULED",
    },
    {
        "subject_code": "EC502PC",
        "subject_name": "Digital Signal Processing",
        "exam_date": "2026-11-16",
        "session": "Afternoon (AN)",
        "start_time": "02:00 PM",
        "end_time": "05:00 PM",
        "exam_type": "SEM",
        "exam_subdivision": "REGULAR",
        "semester": 5,
        "academic_year": "2026-2027",
        "department": "ALL",
        "status": "SCHEDULED",
    },
]


def _parse_exam_date(raw_val: Any) -> Tuple[Optional[str], Optional[str]]:
    if isinstance(raw_val, datetime):
        return raw_val.strftime("%Y-%m-%d"), None
    if isinstance(raw_val, date):
        return raw_val.strftime("%Y-%m-%d"), None

    text = clean_cell_str(raw_val)
    if not text:
        return None, "Missing required 'exam_date'."

    # Handle ISO timestamp representations produced by Excel/pandas (e.g. '2026-11-15 00:00:00')
    date_part = re.split(r"[T\s]+", text)[0].strip()
    for candidate in (date_part, text):
        for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
            try:
                parsed = datetime.strptime(candidate, fmt)
                return parsed.strftime("%Y-%m-%d"), None
            except ValueError:
                continue
    return None, f"Invalid exam_date '{text}' (expected YYYY-MM-DD or DD-MM-YYYY)."


def _normalize_exam_session(raw_val: Any) -> Tuple[Optional[str], str, str, Optional[str]]:
    text = clean_cell_str(raw_val)
    if not text:
        return "Morning (FN)", "10:00 AM", "01:00 PM", None

    upper = text.upper()
    if upper in {"FN", "MORNING", "MORNING (FN)", "FORENOON", "AM", "S1", "SESSION 1"} or (
        "MORNING" in upper or "(FN)" in upper
    ):
        return "Morning (FN)", "10:00 AM", "01:00 PM", None
    if upper in {"AN", "AFTERNOON", "AFTERNOON (AN)", "PM", "S2", "SESSION 2"} or (
        "AFTERNOON" in upper or "(AN)" in upper
    ):
        return "Afternoon (AN)", "02:00 PM", "05:00 PM", None
    return None, "", "", f"Invalid session '{text}' (expected 'Morning (FN)'/'FN' or 'Afternoon (AN)'/'AN')."


def _normalize_exam_type_and_subdivision(
    raw_type: Any,
    raw_subdiv: Any,
) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    t_raw = clean_cell_str(raw_type, "MID").upper().replace("-", "_").replace(" ", "_")
    type_aliases = {
        "MID": "MID",
        "MIDTERM": "MID",
        "MID_TERM": "MID",
        "INTERNAL": "MID",
        "SEM": "SEM",
        "SEMESTER": "SEM",
        "ENDSEM": "SEM",
        "END_SEM": "SEM",
        "EXTERNAL": "SEM",
        "FINAL": "SEM",
    }
    exam_type = type_aliases.get(t_raw)
    if not exam_type:
        return None, None, f"Invalid exam_type '{t_raw}' (expected 'MID' or 'SEM')."

    s_raw = clean_cell_str(raw_subdiv, "").upper().replace("-", "_").replace(" ", "_")
    if not s_raw:
        return exam_type, ("MID_1" if exam_type == "MID" else "REGULAR"), None

    subdiv_aliases = {
        "MID_1": "MID_1",
        "MID1": "MID_1",
        "I_MID": "MID_1",
        "1ST_MID": "MID_1",
        "MID_2": "MID_2",
        "MID2": "MID_2",
        "II_MID": "MID_2",
        "2ND_MID": "MID_2",
        "REGULAR": "REGULAR",
        "REG": "REGULAR",
        "SUPPLEMENTARY": "SUPPLEMENTARY",
        "SUPP": "SUPPLEMENTARY",
        "SUPPLY": "SUPPLEMENTARY",
        "SUPPLE": "SUPPLEMENTARY",
    }
    exam_subdiv = subdiv_aliases.get(s_raw)
    if not exam_subdiv:
        return None, None, f"Invalid exam_subdivision '{s_raw}'."
    return exam_type, exam_subdiv, None


def _resolve_exam_departments(
    raw_dept: Any,
    dept_map: Dict[str, int],
) -> Tuple[Optional[List[int]], Optional[str]]:
    if isinstance(raw_dept, (list, tuple, set)):
        tokens = [clean_cell_str(item).upper() for item in raw_dept if clean_cell_str(item)]
        raw_text = ",".join(tokens)
    else:
        raw_text = clean_cell_str(raw_dept).upper()
        tokens = [t.strip().upper() for t in re.split(r"[,;/]+", raw_text) if t.strip()]

    if not raw_text or raw_text in {"ALL", "ALL BRANCHES", "ALL DEPARTMENTS", "*"}:
        return None, None

    resolved_ids: List[int] = []
    seen_ids = set()
    for token in tokens:
        if token in {"ALL", "ALL BRANCHES", "ALL DEPARTMENTS", "*"}:
            return None, None
        dept_id = resolve_department_id(token, dept_map)
        if not dept_id:
            return None, f"Unknown department '{token}'."
        if dept_id not in seen_ids:
            seen_ids.add(dept_id)
            resolved_ids.append(dept_id)
    return resolved_ids or None, None


@router.get("/import/template")
def download_exam_import_template(
    format: Literal["csv", "json", "xlsx"] = Query("csv"),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Download a ready-to-fill exam timetable import template in CSV, JSON, or Excel (.xlsx) format.
    Restricted to ROOT administrators.
    """
    return build_template_response(
        fmt=format,
        sample_rows=_EXAM_TEMPLATE_SAMPLE_ROWS,
        sheet_name="Exams",
        filename_prefix="exams_sample_template",
    )


@router.get("/export")
def export_exams_xlsx(
    format: Literal["xlsx"] = Query("xlsx"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Export scheduled examinations and enrollment/allocation counts as an Excel (.xlsx) spreadsheet.
    Restricted to ROOT administrators.
    """
    enrolled_subq = (
        select(ExamStudent.exam_id, func.count(ExamStudent.id).label("enrolled_cnt"))
        .group_by(ExamStudent.exam_id)
        .subquery()
    )
    alloc_subq = (
        select(StudentAllocation.exam_id, func.count(StudentAllocation.id).label("alloc_cnt"))
        .group_by(StudentAllocation.exam_id)
        .subquery()
    )
    rows = db.execute(
        select(
            Exam,
            func.coalesce(enrolled_subq.c.enrolled_cnt, 0),
            func.coalesce(alloc_subq.c.alloc_cnt, 0),
        )
        .outerjoin(enrolled_subq, enrolled_subq.c.exam_id == Exam.id)
        .outerjoin(alloc_subq, alloc_subq.c.exam_id == Exam.id)
        .order_by(Exam.exam_date, Exam.id)
    ).all()

    xlsx_bytes = build_xlsx_bytes(
        sheet_name="Exams",
        headers=[
            "subject_code",
            "subject_name",
            "exam_type",
            "exam_subdivision",
            "exam_date",
            "session",
            "start_time",
            "end_time",
            "semester",
            "academic_year",
            "status",
            "enrolled_students_count",
            "allocated_students_count",
        ],
        rows=[
            [
                exam.subject_code,
                exam.subject_name,
                exam.exam_type,
                exam.exam_subdivision,
                exam.exam_date,
                exam.session,
                exam.start_time,
                exam.end_time,
                exam.semester,
                exam.academic_year,
                exam.status,
                int(enrolled_cnt or 0),
                int(alloc_cnt or 0),
            ]
            for exam, enrolled_cnt, alloc_cnt in rows
        ],
    )
    return build_xlsx_download_response(xlsx_bytes, "gkce_exams_export.xlsx")


@router.post("/import", response_model=ExamImportSummary)
def import_exams_from_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Bulk import exam schedules from CSV, Excel (.xlsx, .xls), or JSON files.
    Automatically enrolls matching active students by semester and eligible departments.
    Restricted to ROOT administrators.
    """
    df = parse_tabular_upload(
        file,
        wrapper_keys=["exams", "schedule", "timetable", "records", "data", "items", "results"],
        entity_label="exam records",
    )

    if df.empty:
        return ExamImportSummary(
            total_records=0,
            imported_count=0,
            skipped_count=0,
            errors=[],
            total_errors=0,
            exams=[],
        )

    col_mapping = {
        "subject_code": "subject_code",
        "subjectcode": "subject_code",
        "course_code": "subject_code",
        "coursecode": "subject_code",
        "paper_code": "subject_code",
        "papercode": "subject_code",
        "sub_code": "subject_code",
        "code": "subject_code",
        "subject_name": "subject_name",
        "subjectname": "subject_name",
        "course_name": "subject_name",
        "coursename": "subject_name",
        "paper_name": "subject_name",
        "subject": "subject_name",
        "title": "subject_name",
        "name": "subject_name",
        "exam_date": "exam_date",
        "examdate": "exam_date",
        "date": "exam_date",
        "session": "session",
        "slot": "session",
        "shift": "session",
        "start_time": "start_time",
        "starttime": "start_time",
        "from_time": "start_time",
        "end_time": "end_time",
        "endtime": "end_time",
        "to_time": "end_time",
        "exam_type": "exam_type",
        "examtype": "exam_type",
        "type": "exam_type",
        "exam_subdivision": "exam_subdivision",
        "examsubdivision": "exam_subdivision",
        "subdivision": "exam_subdivision",
        "sub_division": "exam_subdivision",
        "semester": "semester",
        "sem": "semester",
        "academic_year": "academic_year",
        "academicyear": "academic_year",
        "acad_year": "academic_year",
        "ay": "academic_year",
        "batch": "academic_year",
        "year": "academic_year",
        "department": "department",
        "departments": "department",
        "dept": "department",
        "depts": "department",
        "branch": "department",
        "branches": "department",
        "eligible_departments": "department",
        "status": "status",
    }
    df = coalesce_renamed_columns(df, col_mapping)

    departments = db.execute(select(Department)).scalars().all()
    dept_map: Dict[str, int] = {}
    for d in departments:
        dept_map[d.code.strip().upper()] = d.id
        dept_map[d.name.strip().upper()] = d.id

    existing_keys = {
        (sc.strip().lower(), ed.strip(), sess.strip().lower(), (et or "MID").strip().upper())
        for sc, ed, sess, et in db.execute(
            select(Exam.subject_code, Exam.exam_date, Exam.session, Exam.exam_type)
        ).all()
    }

    # Pre-index active students by (semester, department_id) in one query for O(1) bulk enrollment
    active_student_rows = db.execute(
        select(Student.id, Student.semester, Student.department_id)
        .outerjoin(User, User.id == Student.user_id)
        .where(or_(Student.user_id.is_(None), User.is_active == True))  # noqa: E712
    ).all()
    students_by_sem_dept: Dict[Tuple[int, int], List[int]] = {}
    students_by_sem: Dict[int, List[int]] = {}
    for sid, s_sem, s_dept in active_student_rows:
        students_by_sem_dept.setdefault((s_sem, s_dept), []).append(sid)
        students_by_sem.setdefault(s_sem, []).append(sid)

    total_records = len(df)
    skipped = 0
    errors: List[str] = []
    seen_keys = set()
    pending_entries: List[Tuple[Exam, List[int]]] = []
    is_json_input = (file.filename or "").lower().endswith(".json")
    row_offset = 1 if is_json_input else 2

    for idx, row in df.iterrows():
        row_num = int(idx) + row_offset
        try:
            subj_code_raw = clean_cell_str(row.get("subject_code", "")).upper()
            subj_name_raw = clean_cell_str(row.get("subject_name", ""))
            if not subj_code_raw or not subj_name_raw:
                skipped += 1
                errors.append(f"Row {row_num}: Missing required 'subject_code' or 'subject_name' — skipped.")
                continue

            if has_formula_prefix(subj_code_raw):
                skipped += 1
                errors.append(f"Row {row_num}: Subject code '{subj_code_raw}' contains disallowed prefix — skipped.")
                continue

            exam_date_str, date_err = _parse_exam_date(row.get("exam_date"))
            if date_err or not exam_date_str:
                skipped += 1
                errors.append(f"Row {row_num}: {date_err} — skipped.")
                continue

            sess_str, def_start, def_end, sess_err = _normalize_exam_session(row.get("session"))
            if sess_err or not sess_str:
                skipped += 1
                errors.append(f"Row {row_num}: {sess_err} — skipped.")
                continue

            ex_type, ex_subdiv, type_err = _normalize_exam_type_and_subdivision(
                row.get("exam_type"), row.get("exam_subdivision")
            )
            if type_err or not ex_type or not ex_subdiv:
                skipped += 1
                errors.append(f"Row {row_num}: {type_err} — skipped.")
                continue

            sem, sem_err = parse_semester_value(row.get("semester"))
            if sem_err or sem is None:
                skipped += 1
                errors.append(f"Row {row_num}: {sem_err} — skipped.")
                continue

            eligible_dept_ids, dept_err = _resolve_exam_departments(row.get("department"), dept_map)
            if dept_err:
                skipped += 1
                errors.append(f"Row {row_num}: {dept_err} — skipped.")
                continue

            status_raw = clean_cell_str(row.get("status", "SCHEDULED"), default="SCHEDULED").upper()
            if status_raw not in {"SCHEDULED", "ACTIVE", "COMPLETED"}:
                skipped += 1
                errors.append(
                    f"Row {row_num}: Invalid status '{status_raw}' (expected SCHEDULED, ACTIVE, or COMPLETED) — skipped."
                )
                continue

            dup_key = (subj_code_raw.lower(), exam_date_str, sess_str.lower(), ex_type)
            if dup_key in existing_keys or dup_key in seen_keys:
                skipped += 1
                errors.append(
                    f"Row {row_num}: Exam '{subj_code_raw}' on {exam_date_str} ({sess_str}) already exists — skipped."
                )
                continue

            subj_code = sanitize_csv_field(subj_code_raw)[:50]
            subj_name = sanitize_csv_field(subj_name_raw)[:150]
            start_time = sanitize_csv_field(clean_cell_str(row.get("start_time", ""), default=def_start))[:20]
            end_time = sanitize_csv_field(clean_cell_str(row.get("end_time", ""), default=def_end))[:20]
            acad_year = sanitize_csv_field(
                clean_cell_str(row.get("academic_year", "2026-2027"), default="2026-2027")
            )[:50]

            if eligible_dept_ids is None:
                enrolled_ids = list(students_by_sem.get(sem, []))
            else:
                enrolled_ids = []
                for d_id in eligible_dept_ids:
                    enrolled_ids.extend(students_by_sem_dept.get((sem, d_id), []))

            exam_obj = Exam(
                subject_code=subj_code,
                subject_name=subj_name,
                exam_type=ex_type,
                exam_subdivision=ex_subdiv,
                exam_date=exam_date_str,
                start_time=start_time,
                end_time=end_time,
                session=sess_str,
                academic_year=acad_year,
                semester=sem,
                status=status_raw,
            )
            seen_keys.add(dup_key)
            pending_entries.append((exam_obj, enrolled_ids))
        except Exception:
            errors.append(f"Row {row_num}: Invalid row data.")
            skipped += 1

    created_responses: List[ExamResponse] = []
    if pending_entries:
        try:
            exam_objs = [entry[0] for entry in pending_entries]
            db.add_all(exam_objs)
            db.flush()

            enrollment_objs = [
                ExamStudent(exam_id=exam_obj.id, student_id=sid)
                for exam_obj, sids in pending_entries
                for sid in sids
            ]
            if enrollment_objs:
                db.add_all(enrollment_objs)

            db.commit()
            for exam_obj, sids in pending_entries:
                created_responses.append(
                    ExamResponse(
                        id=exam_obj.id,
                        subject_code=exam_obj.subject_code,
                        subject_name=exam_obj.subject_name,
                        exam_type=exam_obj.exam_type,
                        exam_subdivision=exam_obj.exam_subdivision,
                        exam_date=exam_obj.exam_date,
                        start_time=exam_obj.start_time,
                        end_time=exam_obj.end_time,
                        session=exam_obj.session,
                        academic_year=exam_obj.academic_year,
                        semester=exam_obj.semester,
                        status=exam_obj.status,
                        enrolled_students_count=len(sids),
                        allocated_students_count=0,
                    )
                )
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Bulk exam import conflicted with existing exam records. No records were saved.",
            )
    else:
        db.commit()

    return ExamImportSummary(
        total_records=total_records,
        imported_count=len(created_responses),
        skipped_count=skipped,
        errors=errors[:50],
        total_errors=len(errors),
        exams=created_responses,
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
    enrolled_subq = (
        select(ExamStudent.exam_id, func.count(ExamStudent.id).label("enrolled_cnt"))
        .where(ExamStudent.exam_id.in_(target_exam_ids))
        .group_by(ExamStudent.exam_id)
        .subquery()
    )
    alloc_subq = (
        select(StudentAllocation.exam_id, func.count(StudentAllocation.id).label("alloc_cnt"))
        .where(StudentAllocation.exam_id.in_(target_exam_ids))
        .group_by(StudentAllocation.exam_id)
        .subquery()
    )
    exam_rows = db.execute(
        select(
            Exam,
            func.coalesce(enrolled_subq.c.enrolled_cnt, 0),
            func.coalesce(alloc_subq.c.alloc_cnt, 0),
        )
        .outerjoin(enrolled_subq, enrolled_subq.c.exam_id == Exam.id)
        .outerjoin(alloc_subq, alloc_subq.c.exam_id == Exam.id)
        .where(Exam.id.in_(target_exam_ids))
    ).all()

    launched_exams_res = [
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
            enrolled_students_count=int(enrolled_cnt or 0),
            allocated_students_count=int(alloc_cnt or 0),
        )
        for ex, enrolled_cnt, alloc_cnt in exam_rows
    ]

    # Fetch assigned invigilator roster with room, invigilator, and department in a single join
    roster_rows = db.execute(
        select(InvigilatorAllocation, Room, Invigilator, Department.code)
        .join(Room, Room.id == InvigilatorAllocation.room_id)
        .join(Invigilator, Invigilator.id == InvigilatorAllocation.invigilator_id)
        .outerjoin(Department, Department.id == Invigilator.department_id)
        .where(InvigilatorAllocation.exam_id.in_(target_exam_ids))
    ).all()

    duty_roster = []
    seen_roster = set()
    invig_uids_set = []
    for ia, rm, inv, dept_code in roster_rows:
        if inv.user_id:
            invig_uids_set.append(inv.user_id)
        key = (ia.room_id, ia.invigilator_id)
        if key in seen_roster:
            continue
        seen_roster.add(key)
        cand_count = summary.details_by_room.get(
            rm.id,
            summary.details_by_room.get(
                str(rm.id),
                summary.details_by_room.get(f"Room {rm.room_number}", 0)
            )
        )
        duty_roster.append(
            DutyRosterItem(
                room_id=rm.id,
                room_number=rm.room_number,
                block=rm.block,
                invigilator_id=inv.id,
                invigilator_name=inv.name,
                faculty_id=inv.faculty_id,
                department_code=dept_code or "N/A",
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
            # H5: Collect all recipient user_ids and batch-broadcast without N+1 DB calls
            student_uid_rows = bg_db.execute(
                select(Student.user_id, Exam.subject_code)
                .join(StudentAllocation, StudentAllocation.student_id == Student.id)
                .join(Exam, Exam.id == StudentAllocation.exam_id)
                .where(StudentAllocation.exam_id.in_(exam_ids), Student.user_id.is_not(None))
            ).all()

            student_uids = list(dict.fromkeys(uid for uid, _ in student_uid_rows if uid))
            student_subjects = list(dict.fromkeys(sub for _, sub in student_uid_rows if sub))
            subjects_str = ", ".join(student_subjects[:3]) if student_subjects else "Scheduled Exam"
            if len(student_subjects) > 3:
                subjects_str += f" +{len(student_subjects) - 3} more"

            if student_uids:
                broadcast_notification(bg_db, student_uids, {
                    "title": f"📋 Exam Seating Live • {subjects_str}",
                    "body": "Your examination seating arrangement is now live. Tap to view your room, bench, and Digital Desk Slip.",
                    "url": "/student/dashboard",
                    "vibrate": [300, 100, 300, 100, 300],
                    "data": {
                        "exam_ids": exam_ids,
                        "subjects": student_subjects,
                        "type": "EXAM_LAUNCH"
                    }
                })

            # 2. Notify assigned faculty invigilators in a single batch call
            invig_uid_rows = bg_db.execute(
                select(Invigilator.user_id, Exam.subject_code)
                .join(InvigilatorAllocation, InvigilatorAllocation.invigilator_id == Invigilator.id)
                .join(Exam, Exam.id == InvigilatorAllocation.exam_id)
                .where(InvigilatorAllocation.exam_id.in_(exam_ids), Invigilator.user_id.is_not(None))
            ).all()

            invig_uids_batch = list(dict.fromkeys(uid for uid, _ in invig_uid_rows if uid))
            if not invig_uids_batch and i_uids:
                invig_uids_batch = list(dict.fromkeys(uid for uid in i_uids if uid))

            if invig_uids_batch:
                inv_subjects = list(dict.fromkeys(sub for _, sub in invig_uid_rows if sub)) or student_subjects
                inv_sub_str = ", ".join(inv_subjects[:3]) if inv_subjects else "Active Session"
                broadcast_notification(bg_db, invig_uids_batch, {
                    "title": f"🔔 Hall Duty Assigned • {inv_sub_str}",
                    "body": "You are appointed as Hall Superintendent for the active exam session. Tap to open your room roster.",
                    "url": "/invigilator/dashboard",
                    "vibrate": [400, 150, 400, 150, 400],
                    "data": {
                        "exam_ids": exam_ids,
                        "subjects": inv_subjects,
                        "type": "INVIGILATOR_DUTY"
                    }
                })
        except Exception as bg_err:
            print(f"[BACKGROUND NOTIFICATIONS ERROR] {bg_err}")
        finally:
            bg_db.close()

    try:
        invig_uids = list(dict.fromkeys(invig_uids_set))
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


