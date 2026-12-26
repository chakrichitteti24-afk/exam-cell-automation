from datetime import date, datetime
import re
from typing import Any, Dict, List, Literal, Optional, Tuple
from fastapi import APIRouter, Depends, Header, HTTPException, Query, UploadFile, File, status, BackgroundTasks
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy import delete, func, or_, select
from app.db.session import get_db
from app.api.deps import require_role
from app.core.cache import invalidate_cache, ttl_get, ttl_set
from app.core.jntua_excel import is_jntua_exam_center_xlsx, parse_jntua_exam_center_xlsx
from app.core.upload_utils import (
    ImportPreflightResponse,
    build_export_response,
    build_preflight_response,
    build_template_response,
    clean_cell_str,
    coalesce_renamed_columns,
    find_missing_columns,
    has_formula_prefix,
    parse_semester_value,
    parse_tabular_upload,
    resolve_department_id,
    sanitize_csv_field,
    validate_required_columns,
)
from app.models.user import User
from app.models.exam import Exam, ExamStudent
from app.models.academic import Department, Invigilator, Student
from app.models.infrastructure import Room
from app.models.seating import AttendanceRecord, InvigilatorAllocation, StudentAllocation
from app.schemas.exam import (
    DutyRosterItem,
    ExamCreate,
    ExamEnrolledStudentResponse,
    ExamEnrollmentUpdateRequest,
    ExamEnrollmentUpdateSummary,
    ExamImportSummary,
    ExamLaunchRequest,
    ExamLaunchResponse,
    ExamResponse,
)

router = APIRouter()


def _fetch_exams_with_counts(
    db: Session,
    exam_ids: Optional[List[int]] = None,
) -> List[Tuple[Exam, int, int]]:
    enrolled_q = select(ExamStudent.exam_id, func.count(ExamStudent.id).label("enrolled_cnt"))
    alloc_q = select(StudentAllocation.exam_id, func.count(StudentAllocation.id).label("alloc_cnt"))
    if exam_ids is not None:
        enrolled_q = enrolled_q.where(ExamStudent.exam_id.in_(exam_ids))
        alloc_q = alloc_q.where(StudentAllocation.exam_id.in_(exam_ids))
    enrolled_subq = enrolled_q.group_by(ExamStudent.exam_id).subquery()
    alloc_subq = alloc_q.group_by(StudentAllocation.exam_id).subquery()

    stmt = (
        select(
            Exam,
            func.coalesce(enrolled_subq.c.enrolled_cnt, 0),
            func.coalesce(alloc_subq.c.alloc_cnt, 0),
        )
        .outerjoin(enrolled_subq, enrolled_subq.c.exam_id == Exam.id)
        .outerjoin(alloc_subq, alloc_subq.c.exam_id == Exam.id)
    )
    if exam_ids is not None:
        stmt = stmt.where(Exam.id.in_(exam_ids))
    else:
        stmt = stmt.order_by(Exam.exam_date, Exam.id)
    return list(db.execute(stmt).all())


def _to_exam_response(exam: Exam, enrolled_cnt: int, alloc_cnt: int) -> ExamResponse:
    ex_type = getattr(exam, "exam_type", "MID")
    return ExamResponse(
        id=exam.id,
        subject_code=exam.subject_code,
        subject_name=exam.subject_name,
        exam_type=ex_type,
        exam_subdivision=getattr(exam, "exam_subdivision", "MID_1" if ex_type == "MID" else "REGULAR"),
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


@router.get("/", response_model=List[ExamResponse])
def list_exams(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR", "STUDENT"]))
):
    """
    List all scheduled examinations with enrollment and allocation counts in a single SQL query.
    Runs a throttled check to archive and auto-delete exams whose time period has ended.
    """
    from app.core.analysis_archive import maybe_auto_reset_expired_sem

    maybe_auto_reset_expired_sem(db)
    cache_key = "read:exams:list"
    hit, cached = ttl_get(cache_key)
    if hit:
        return cached

    rows = _fetch_exams_with_counts(db)
    result = [_to_exam_response(exam, enrolled_cnt, alloc_cnt) for exam, enrolled_cnt, alloc_cnt in rows]
    ttl_set(cache_key, result, ttl_seconds=15.0)
    return result

_MAX_ROLL_RANGE_EXPANSION = 500
_ROLL_SIDE_RE = re.compile(r"^(.*?)(\d+)$")


def _expand_roll_number_tokens(tokens: List[str]) -> List[str]:
    """
    Expand hyphenated roll-number ranges with matching alphanumeric prefixes
    (e.g. '23JK1A0501-23JK1A0510' -> '23JK1A0501'..'23JK1A0510', preserving zero-padding width).
    Ranges exceeding 500 items or malformed tokens pass through as literals.
    """
    expanded: List[str] = []
    seen: set = set()

    def _add_unique(val: str) -> None:
        key = val.upper()
        if key and key not in seen:
            seen.add(key)
            expanded.append(val)

    for raw_tok in tokens:
        tok = clean_cell_str(raw_tok)
        if not tok:
            continue

        parts = tok.split("-")
        if len(parts) >= 2 and len(parts) % 2 == 0:
            mid = len(parts) // 2
            left = "-".join(parts[:mid]).strip()
            right = "-".join(parts[mid:]).strip()
            m_left = _ROLL_SIDE_RE.fullmatch(left)
            m_right = _ROLL_SIDE_RE.fullmatch(right)
            if m_left and m_right:
                prefix_left, num_left_str = m_left.group(1), m_left.group(2)
                prefix_right, num_right_str = m_right.group(1), m_right.group(2)
                if (
                    prefix_left
                    and prefix_left.upper() == prefix_right.upper()
                    and any(ch.isalnum() for ch in prefix_left)
                ):
                    start_num = int(num_left_str)
                    end_num = int(num_right_str)
                    count = end_num - start_num + 1
                    if 1 <= count <= _MAX_ROLL_RANGE_EXPANSION:
                        width = len(num_left_str)
                        for num in range(start_num, end_num + 1):
                            _add_unique(f"{prefix_left}{str(num).zfill(width)}")
                        continue

        _add_unique(tok)

    return expanded


def _parse_roll_number_tokens(raw_rolls: Any) -> List[str]:
    if raw_rolls is None:
        return []
    if isinstance(raw_rolls, (list, tuple, set)):
        tokens = [clean_cell_str(item).upper() for item in raw_rolls]
    else:
        text = clean_cell_str(raw_rolls).upper()
        text = re.sub(r"([A-Z0-9])\s*-\s*([A-Z0-9])", r"\1-\2", text)
        tokens = [t.strip().upper() for t in re.split(r"[,;\s]+", text)]
    expanded = _expand_roll_number_tokens(tokens)
    deduped: List[str] = []
    seen = set()
    for tok in expanded:
        if tok and tok not in seen:
            seen.add(tok)
            deduped.append(tok)
    return deduped


def _resolve_roll_numbers_to_student_ids(
    db: Session,
    roll_tokens: List[str],
) -> Tuple[List[int], List[str]]:
    if not roll_tokens:
        return [], []
    rows = db.execute(
        select(Student.id, Student.roll_number)
        .outerjoin(User, User.id == Student.user_id)
        .where(
            func.upper(Student.roll_number).in_(roll_tokens),
            or_(Student.user_id.is_(None), User.is_active == True),  # noqa: E712
        )
    ).all()
    roll_to_id = {rn.strip().upper(): sid for sid, rn in rows if rn}
    matched_ids: List[int] = []
    not_found: List[str] = []
    for tok in roll_tokens:
        sid = roll_to_id.get(tok)
        if sid is not None:
            matched_ids.append(sid)
        else:
            not_found.append(tok)
    return matched_ids, not_found


def _enroll_roll_numbers_on_exam(
    db: Session,
    exam_id: int,
    roll_tokens: List[str],
    replace: bool = False,
) -> ExamEnrollmentUpdateSummary:
    matched_ids, not_found = _resolve_roll_numbers_to_student_ids(db, roll_tokens)
    existing_ids = set(
        db.execute(
            select(ExamStudent.student_id).where(ExamStudent.exam_id == exam_id)
        ).scalars().all()
    )

    matched_set = set(matched_ids)
    removed_count = 0
    if replace:
        to_remove = list(existing_ids - matched_set)
        if to_remove:
            db.execute(
                delete(AttendanceRecord).where(
                    AttendanceRecord.exam_id == exam_id,
                    AttendanceRecord.student_id.in_(to_remove),
                )
            )
            db.execute(
                delete(StudentAllocation).where(
                    StudentAllocation.exam_id == exam_id,
                    StudentAllocation.student_id.in_(to_remove),
                )
            )
            db.execute(
                delete(ExamStudent).where(
                    ExamStudent.exam_id == exam_id,
                    ExamStudent.student_id.in_(to_remove),
                )
            )
            removed_count = len(to_remove)
            existing_ids -= set(to_remove)

    to_add = [sid for sid in matched_ids if sid not in existing_ids]
    already_enrolled_count = len(matched_ids) - len(to_add)
    if to_add:
        db.add_all([ExamStudent(exam_id=exam_id, student_id=sid) for sid in to_add])

    db.commit()
    invalidate_cache("read:exams:", "read:allocation:")
    total_enrolled = len(existing_ids) + len(to_add)
    return ExamEnrollmentUpdateSummary(
        exam_id=exam_id,
        enrolled_count=total_enrolled,
        added_count=len(to_add),
        removed_count=removed_count,
        already_enrolled_count=already_enrolled_count,
        not_found_roll_numbers=not_found,
    )


@router.post("/", response_model=ExamResponse, status_code=status.HTTP_201_CREATED)
def create_exam(
    payload: ExamCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Schedule an exam and register eligible students.
    - Regular/Mid exams auto-enroll active students of the target semester & branch(es).
    - Supplementary (supply) exams do NOT blindly enroll the regular semester unless
      `student_roll_numbers` are provided or `auto_enroll=True`.
    Restricted to ROOT administrators.
    """
    ex_type = payload.exam_type or "MID"
    ex_subdiv = payload.exam_subdivision or ("MID_1" if ex_type == "MID" else "REGULAR")

    norm_session, _, _, sess_err = _normalize_exam_session(payload.session)
    effective_session = norm_session if (norm_session and not sess_err) else payload.session.strip()

    # Resolve optional department_codes alongside eligible_department_ids
    resolved_dept_ids = list(payload.eligible_department_ids or [])
    if payload.department_codes:
        dept_rows = db.execute(select(Department)).scalars().all()
        dept_map: Dict[str, int] = {}
        for d in dept_rows:
            dept_map[d.code.strip().upper()] = d.id
            dept_map[d.name.strip().upper()] = d.id
        code_dept_ids, dept_err = _resolve_exam_departments(payload.department_codes, dept_map)
        if dept_err:
            raise HTTPException(status_code=400, detail=dept_err)
        if code_dept_ids:
            for did in code_dept_ids:
                if did not in resolved_dept_ids:
                    resolved_dept_ids.append(did)

    roll_tokens = _parse_roll_number_tokens(payload.student_roll_numbers)
    student_ids: List[int] = []
    if roll_tokens:
        student_ids, not_found = _resolve_roll_numbers_to_student_ids(db, roll_tokens)
        if not_found:
            preview = ", ".join(not_found[:10])
            suffix = f" (+{len(not_found) - 10} more)" if len(not_found) > 10 else ""
            raise HTTPException(
                status_code=400,
                detail=f"Unknown or inactive student roll number(s): {preview}{suffix}",
            )
    else:
        should_auto_enroll = (
            payload.auto_enroll
            if payload.auto_enroll is not None
            else (ex_subdiv != "SUPPLEMENTARY")
        )
        if should_auto_enroll:
            student_query = (
                select(Student.id)
                .outerjoin(User, User.id == Student.user_id)
                .where(or_(Student.user_id.is_(None), User.is_active == True))  # noqa: E712
            )
            if payload.semester:
                student_query = student_query.where(Student.semester == payload.semester)
            if resolved_dept_ids:
                student_query = student_query.where(Student.department_id.in_(resolved_dept_ids))
            student_ids = list(db.execute(student_query).scalars().all())

    exam = Exam(
        subject_code=payload.subject_code,
        subject_name=payload.subject_name,
        exam_type=ex_type,
        exam_subdivision=ex_subdiv,
        exam_date=payload.exam_date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        session=effective_session,
        academic_year=payload.academic_year,
        semester=payload.semester,
        status=payload.status
    )
    db.add(exam)
    db.flush()

    if student_ids:
        db.add_all([ExamStudent(exam_id=exam.id, student_id=sid) for sid in student_ids])

    db.commit()
    db.refresh(exam)
    invalidate_cache("read:exams:", "read:allocation:")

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
        "roll_numbers": "",
        "rooms": "001,002",
        "invigilators": "",
        "auto_allocate": "true",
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
        "roll_numbers": "",
        "rooms": "101,102,103",
        "invigilators": "",
        "auto_allocate": "true",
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


_AUTO_ROOM_TOKENS = {"AUTO", "AUTO-SELECT", "AUTO_SELECT", "AUTO-ASSIGN", "AUTO_ASSIGN"}


def _resolve_exam_rooms(
    raw_rooms: Any,
    room_map: Dict[str, int],
    all_room_ids: List[int],
) -> Tuple[Optional[List[int]], bool, bool, Optional[str]]:
    if isinstance(raw_rooms, (list, tuple, set)):
        tokens = [clean_cell_str(item).upper() for item in raw_rooms if clean_cell_str(item)]
        raw_text = ",".join(tokens)
    else:
        raw_text = clean_cell_str(raw_rooms).upper()
        tokens = [t.strip().upper() for t in re.split(r"[,;/]+", raw_text) if t.strip()]

    if not raw_text:
        return None, False, False, None
    if raw_text in _AUTO_ROOM_TOKENS or (len(tokens) == 1 and tokens[0] in _AUTO_ROOM_TOKENS):
        return None, False, True, None
    if raw_text in {"ALL", "ALL ROOMS", "ALL HALLS", "*"}:
        if not all_room_ids:
            return None, False, False, "No examination rooms are registered in the system."
        return list(all_room_ids), True, False, None

    resolved_ids: List[int] = []
    seen = set()
    for token in tokens:
        if token in {"ALL", "ALL ROOMS", "ALL HALLS", "*"}:
            if not all_room_ids:
                return None, False, False, "No examination rooms are registered in the system."
            return list(all_room_ids), True, False, None
        clean_tok = re.sub(r"^(ROOM|RM|HALL)\s*[-:#]?\s*", "", token).strip()
        rid = room_map.get(clean_tok)
        if rid is None and clean_tok.isdigit():
            rid = room_map.get(clean_tok.zfill(3))
        if rid is None:
            return None, False, False, f"Unknown room '{token}'."
        if rid not in seen:
            seen.add(rid)
            resolved_ids.append(rid)
    return (resolved_ids or None), bool(resolved_ids), False, None


def _resolve_exam_invigilators(
    raw_invig: Any,
    invig_map: Dict[str, int],
) -> Tuple[Optional[List[int]], Optional[str]]:
    if isinstance(raw_invig, (list, tuple, set)):
        tokens = [clean_cell_str(item).upper() for item in raw_invig if clean_cell_str(item)]
        raw_text = ",".join(tokens)
    else:
        raw_text = clean_cell_str(raw_invig).upper()
        tokens = [t.strip().upper() for t in re.split(r"[,;/]+", raw_text) if t.strip()]

    if not raw_text or raw_text in {"AUTO", "AUTO-ASSIGN", "AUTO_ASSIGN"}:
        return None, None

    resolved_ids: List[int] = []
    seen = set()
    for token in tokens:
        if token in {"AUTO", "AUTO-ASSIGN", "AUTO_ASSIGN"}:
            continue
        iid = invig_map.get(token)
        if iid is None:
            return None, f"Unknown invigilator '{token}' (expected faculty ID or exact name)."
        if iid not in seen:
            seen.add(iid)
            resolved_ids.append(iid)
    return (resolved_ids or None), None


def _parse_auto_allocate_flag(raw_val: Any) -> Tuple[Optional[bool], Optional[str]]:
    text = clean_cell_str(raw_val).upper()
    if not text:
        return None, None
    if text in {"TRUE", "YES", "1", "Y", "AUTO"}:
        return True, None
    if text in {"FALSE", "NO", "0", "N"}:
        return False, None
    return None, f"Invalid auto_allocate '{text}' (expected true/false)."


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
def export_exams(
    format: Literal["xlsx", "csv", "json"] = Query("xlsx"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Export scheduled examinations, enrollment/allocation counts, and department scoping
    in Excel (.xlsx), CSV, or JSON format. Restricted to ROOT administrators.
    """
    rows = _fetch_exams_with_counts(db)

    all_dept_codes = {
        d.code.strip().upper()
        for d in db.execute(select(Department)).scalars().all()
        if d.code and d.code.strip()
    }
    exam_dept_rows = db.execute(
        select(ExamStudent.exam_id, Department.code)
        .join(Student, Student.id == ExamStudent.student_id)
        .join(Department, Department.id == Student.department_id)
        .distinct()
    ).all()
    exam_depts_map: Dict[int, set] = {}
    for ex_id, d_code in exam_dept_rows:
        if d_code and d_code.strip():
            exam_depts_map.setdefault(ex_id, set()).add(d_code.strip().upper())

    def _format_exam_depts(exam_id: int) -> str:
        depts = exam_depts_map.get(exam_id, set())
        if not depts or (all_dept_codes and depts >= all_dept_codes):
            return "ALL"
        return ",".join(sorted(depts))

    return build_export_response(
        fmt=format,
        sheet_name="Exams",
        filename_prefix="gkce_exams_export",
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
            "department",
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
                _format_exam_depts(exam.id),
            ]
            for exam, enrolled_cnt, alloc_cnt in rows
        ],
    )


_EXAM_WRAPPER_KEYS = ["exams", "schedule", "timetable", "records", "data", "items", "results"]
_EXAM_REQUIRED_COLUMNS = ["subject_code", "subject_name", "exam_date"]
_EXAM_RECOMMENDED_COLUMNS = ["session", "exam_type", "semester", "department"]

EXAM_COL_MAPPING: Dict[str, str] = {
    "subject_code": "subject_code",
    "subjectcode": "subject_code",
    "course_code": "subject_code",
    "coursecode": "subject_code",
    "paper_code": "subject_code",
    "papercode": "subject_code",
    "sub_code": "subject_code",
    "subcode": "subject_code",
    "code": "subject_code",
    "exam_number": "subject_code",
    "examnumber": "subject_code",
    "exam_no": "subject_code",
    "examno": "subject_code",
    "exam_code": "subject_code",
    "examcode": "subject_code",
    "subject_name": "subject_name",
    "subjectname": "subject_name",
    "course_name": "subject_name",
    "coursename": "subject_name",
    "paper_name": "subject_name",
    "papername": "subject_name",
    "sub_name": "subject_name",
    "subject_title": "subject_name",
    "exam_name": "subject_name",
    "examname": "subject_name",
    "subject": "subject_name",
    "title": "subject_name",
    "name": "subject_name",
    "exam_date": "exam_date",
    "examdate": "exam_date",
    "scheduled_date": "exam_date",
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
    "dept_code": "department",
    "department_code": "department",
    "branch": "department",
    "branches": "department",
    "eligible_departments": "department",
    "roll_numbers": "roll_numbers",
    "rollnumbers": "roll_numbers",
    "student_roll_numbers": "roll_numbers",
    "candidates": "roll_numbers",
    "supply_students": "roll_numbers",
    "roll_no": "roll_numbers",
    "roll_nos": "roll_numbers",
    "room": "rooms",
    "rooms": "rooms",
    "room_number": "rooms",
    "room_numbers": "rooms",
    "roomnumber": "rooms",
    "roomnumbers": "rooms",
    "allocated_rooms": "rooms",
    "allocated_room": "rooms",
    "hall": "rooms",
    "halls": "rooms",
    "hall_number": "rooms",
    "hall_numbers": "rooms",
    "classrooms": "rooms",
    "invigilator": "invigilators",
    "invigilators": "invigilators",
    "invigilator_id": "invigilators",
    "invigilator_ids": "invigilators",
    "faculty": "invigilators",
    "faculty_id": "invigilators",
    "faculty_ids": "invigilators",
    "supervisor": "invigilators",
    "supervisors": "invigilators",
    "auto_allocate": "auto_allocate",
    "autoallocate": "auto_allocate",
    "allocate": "auto_allocate",
    "auto_launch": "auto_allocate",
    "status": "status",
}


def _prepare_exam_import(
    df,
    filename: str,
    db: Session,
    allow_existing_upsert: bool = False,
):
    """Validate and prepare exam schedule rows without mutating the database."""
    departments = db.execute(select(Department)).scalars().all()
    dept_map: Dict[str, int] = {}
    for d in departments:
        dept_map[d.code.strip().upper()] = d.id
        dept_map[d.name.strip().upper()] = d.id

    all_rooms = db.execute(select(Room).order_by(Room.block, Room.room_number)).scalars().all()
    room_map: Dict[str, int] = {}
    all_room_ids: List[int] = []
    for rm in all_rooms:
        all_room_ids.append(rm.id)
        if rm.room_number:
            room_map[rm.room_number.strip().upper()] = rm.id

    all_invigilators = db.execute(select(Invigilator)).scalars().all()
    invig_map: Dict[str, int] = {}
    for inv in all_invigilators:
        if inv.faculty_id:
            invig_map[inv.faculty_id.strip().upper()] = inv.id
        if inv.name:
            invig_map[inv.name.strip().upper()] = inv.id

    existing_exam_by_key: Dict[Tuple[str, str, str, str, str], Exam] = {
        (
            ex.subject_code.strip().lower(),
            ex.exam_date.strip(),
            ex.session.strip().lower(),
            (ex.exam_type or "MID").strip().upper(),
            (ex.exam_subdivision or ("MID_1" if (ex.exam_type or "MID").strip().upper() == "MID" else "REGULAR")).strip().upper(),
        ): ex
        for ex in db.execute(select(Exam)).scalars().all()
    }
    existing_keys = set(existing_exam_by_key.keys())

    # Pre-index active students by (semester, department_id) and roll_number in one query
    active_student_rows = db.execute(
        select(Student.id, Student.semester, Student.department_id, Student.roll_number)
        .outerjoin(User, User.id == Student.user_id)
        .where(or_(Student.user_id.is_(None), User.is_active == True))  # noqa: E712
    ).all()
    students_by_sem_dept: Dict[Tuple[int, int], List[int]] = {}
    students_by_sem: Dict[int, List[int]] = {}
    students_by_roll: Dict[str, int] = {}
    for sid, s_sem, s_dept, s_roll in active_student_rows:
        students_by_sem_dept.setdefault((s_sem, s_dept), []).append(sid)
        students_by_sem.setdefault(s_sem, []).append(sid)
        if s_roll:
            students_by_roll[s_roll.strip().upper()] = sid

    skipped = 0
    errors: List[str] = []
    blocking_errors: List[str] = []
    non_blocking_warnings: List[str] = []
    seen_keys = set()
    pending_entries: List[Dict[str, Any]] = []
    is_json_input = filename.lower().endswith(".json")
    row_offset = 1 if is_json_input else 2

    for idx, row in df.iterrows():
        row_num = int(idx) + row_offset
        try:
            subj_code_raw = clean_cell_str(row.get("subject_code", "")).upper()
            subj_name_raw = clean_cell_str(row.get("subject_name", ""))
            if not subj_code_raw or not subj_name_raw:
                skipped += 1
                msg = f"Row {row_num}: Missing required 'subject_code' or 'subject_name' — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            if has_formula_prefix(subj_code_raw):
                skipped += 1
                msg = f"Row {row_num}: Subject code '{subj_code_raw}' contains disallowed prefix — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            exam_date_str, date_err = _parse_exam_date(row.get("exam_date"))
            if date_err or not exam_date_str:
                skipped += 1
                msg = f"Row {row_num}: {date_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            sess_str, def_start, def_end, sess_err = _normalize_exam_session(row.get("session"))
            if sess_err or not sess_str:
                skipped += 1
                msg = f"Row {row_num}: {sess_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            ex_type, ex_subdiv, type_err = _normalize_exam_type_and_subdivision(
                row.get("exam_type"), row.get("exam_subdivision")
            )
            if type_err or not ex_type or not ex_subdiv:
                skipped += 1
                msg = f"Row {row_num}: {type_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            sem, sem_err = parse_semester_value(row.get("semester"))
            if sem_err or sem is None:
                skipped += 1
                msg = f"Row {row_num}: {sem_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            eligible_dept_ids, dept_err = _resolve_exam_departments(row.get("department"), dept_map)
            if dept_err:
                skipped += 1
                msg = f"Row {row_num}: {dept_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            room_ids, has_explicit_rooms, auto_rooms_requested, room_err = _resolve_exam_rooms(
                row.get("rooms"), room_map, all_room_ids
            )
            if room_err:
                skipped += 1
                msg = f"Row {row_num}: {room_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            invig_ids, invig_err = _resolve_exam_invigilators(row.get("invigilators"), invig_map)
            if invig_err:
                skipped += 1
                msg = f"Row {row_num}: {invig_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            auto_alloc_flag, auto_alloc_err = _parse_auto_allocate_flag(row.get("auto_allocate"))
            if auto_alloc_err:
                skipped += 1
                msg = f"Row {row_num}: {auto_alloc_err} — skipped."
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            status_raw = clean_cell_str(row.get("status", "SCHEDULED"), default="SCHEDULED").upper()
            if status_raw not in {"SCHEDULED", "ACTIVE", "COMPLETED"}:
                skipped += 1
                msg = (
                    f"Row {row_num}: Invalid status '{status_raw}' (expected SCHEDULED, ACTIVE, or COMPLETED) — skipped."
                )
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            dup_key = (subj_code_raw.lower(), exam_date_str, sess_str.lower(), ex_type, ex_subdiv)
            existing_exam_obj = existing_exam_by_key.get(dup_key)
            if dup_key in seen_keys or (existing_exam_obj is not None and not allow_existing_upsert):
                skipped += 1
                msg = (
                    f"Row {row_num}: Exam '{subj_code_raw}' on {exam_date_str} ({sess_str}) already exists — skipped."
                )
                errors.append(msg)
                blocking_errors.append(msg)
                continue

            subj_code = sanitize_csv_field(subj_code_raw)[:50]
            subj_name = sanitize_csv_field(subj_name_raw)[:150]
            start_time = sanitize_csv_field(clean_cell_str(row.get("start_time", ""), default=def_start))[:20]
            end_time = sanitize_csv_field(clean_cell_str(row.get("end_time", ""), default=def_end))[:20]
            acad_year = sanitize_csv_field(
                clean_cell_str(row.get("academic_year", "2026-2027"), default="2026-2027")
            )[:50]

            row_rolls = _parse_roll_number_tokens(row.get("roll_numbers"))
            if row_rolls:
                enrolled_ids = []
                unknown_rolls = []
                for tok in row_rolls:
                    sid = students_by_roll.get(tok)
                    if sid is not None:
                        enrolled_ids.append(sid)
                    else:
                        unknown_rolls.append(tok)
                if unknown_rolls:
                    warn_msg = (
                        f"Row {row_num}: Unknown roll number(s) ignored: {', '.join(unknown_rolls[:5])}"
                    )
                    errors.append(warn_msg)
                    non_blocking_warnings.append(warn_msg)
            elif ex_subdiv == "SUPPLEMENTARY":
                # Supply exams must enroll specific backlog candidates, never the whole regular semester by default
                enrolled_ids = []
            elif eligible_dept_ids is None:
                enrolled_ids = list(students_by_sem.get(sem, []))
            else:
                enrolled_ids = []
                for d_id in eligible_dept_ids:
                    enrolled_ids.extend(students_by_sem_dept.get((sem, d_id), []))

            if existing_exam_obj is not None and allow_existing_upsert:
                exam_obj = existing_exam_obj
                is_existing = True
            else:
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
                is_existing = False
            seen_keys.add(dup_key)
            should_allocate = (
                auto_alloc_flag
                if auto_alloc_flag is not None
                else (has_explicit_rooms or auto_rooms_requested or bool(invig_ids))
            )
            pending_entries.append({
                "row_index": int(idx),
                "exam": exam_obj,
                "is_existing": is_existing,
                "enrolled_ids": enrolled_ids,
                "room_ids": room_ids,
                "auto_rooms": auto_rooms_requested,
                "auto_alloc_flag": auto_alloc_flag,
                "invig_ids": invig_ids,
                "should_allocate": should_allocate,
            })
        except Exception:
            msg = f"Row {row_num}: Invalid row data."
            errors.append(msg)
            blocking_errors.append(msg)
            skipped += 1

    return skipped, errors, blocking_errors, non_blocking_warnings, pending_entries


def _ensure_jntua_entities(df, dept_full_names: Dict[str, str], db: Session, commit: bool = True) -> None:
    """Ensure departments and student roll numbers from a JNTUA SEM Excel sheet exist in DB."""
    if df.empty:
        return

    needed_depts = {
        str(row.get("department", "")).strip().upper()
        for _, row in df.iterrows()
        if str(row.get("department", "")).strip()
    }
    needed_rolls = set()
    for _, row in df.iterrows():
        for tok in _parse_roll_number_tokens(row.get("roll_numbers")):
            if tok:
                needed_rolls.add(tok)

    existing_depts = {
        d.code.strip().upper(): d.id
        for d in db.execute(
            select(Department).where(Department.code.in_(needed_depts)) if needed_depts else select(Department)
        ).scalars().all()
        if d.code
    }
    new_depts: List[Department] = []
    for code in needed_depts:
        if code not in existing_depts:
            dept = Department(code=code, name=dept_full_names.get(code, code))
            db.add(dept)
            new_depts.append(dept)
            existing_depts[code] = -1
    if new_depts:
        db.flush()
        for dept in new_depts:
            existing_depts[dept.code.strip().upper()] = dept.id

    existing_rolls = set()
    if needed_rolls:
        existing_rolls = {
            r.strip().upper()
            for r in db.execute(
                select(Student.roll_number).where(Student.roll_number.in_(needed_rolls))
            ).scalars().all()
            if r
        }
    new_students: List[Student] = []
    for _, row in df.iterrows():
        code = str(row.get("department", "")).strip().upper()
        dept_id = existing_depts.get(code)
        if not dept_id or dept_id < 0:
            continue
        sem = int(row.get("semester") or 6)
        acad_year = str(row.get("academic_year") or "2026-2027")[:50]
        rolls_tokens = _parse_roll_number_tokens(row.get("roll_numbers"))
        for tok in rolls_tokens:
            if tok not in existing_rolls:
                existing_rolls.add(tok)
                new_students.append(
                    Student(
                        roll_number=tok,
                        name=tok,
                        department_id=dept_id,
                        semester=sem,
                        section="A",
                        academic_year=acad_year,
                        email=f"{tok.lower()}@gkce.edu.in",
                        phone="",
                    )
                )
    if new_students:
        db.add_all(new_students)
    if new_depts or new_students:
        if commit:
            db.commit()
        else:
            db.flush()


def _read_exam_upload_dataframe(
    file: UploadFile,
    db: Session,
    create_missing_entities: bool = False,
):
    """
    Read an exam upload file into a normalized DataFrame.
    Automatically detects JNTUA ExamCenterReference .xlsx workbooks (SEM only).
    Returns (df, is_jntua).
    """
    filename = (file.filename or "").lower()
    if filename.endswith(".pdf"):
        from app.core.jntua_pdf import is_jntua_exam_center_pdf, parse_jntua_exam_center_pdf

        file.file.seek(0)
        raw_pdf = file.file.read()
        file.file.seek(0)
        if not raw_pdf:
            raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
        if is_jntua_exam_center_pdf(raw_pdf):
            try:
                df, dept_full_names = parse_jntua_exam_center_pdf(raw_pdf)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=str(exc),
                )
            if create_missing_entities and not df.empty:
                _ensure_jntua_entities(df, dept_full_names, db, commit=False)
            return df, True
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="PDF does not contain readable JNTUA exam blocks. Use Gemini AI parsing for scanned or custom PDF layouts.",
        )

    if filename.endswith(".xlsx"):
        file.file.seek(0)
        raw_bytes = file.file.read()
        file.file.seek(0)
        if is_jntua_exam_center_xlsx(raw_bytes):
            try:
                df, dept_full_names = parse_jntua_exam_center_xlsx(raw_bytes)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=str(exc),
                )
            if create_missing_entities and not df.empty:
                _ensure_jntua_entities(df, dept_full_names, db, commit=False)
            return df, True

    df = parse_tabular_upload(
        file,
        wrapper_keys=_EXAM_WRAPPER_KEYS,
        entity_label="exam records",
    )
    return df, False


@router.post("/import/ai-parse")
def parse_exam_import_with_gemini(
    file: UploadFile = File(...),
    x_gemini_api_key: Optional[str] = Header(None, alias="X-Gemini-API-Key"),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Parse an uploaded exam timetable/sheet using a user-supplied Gemini API key.
    The key is used only for this request and is never stored or logged.
    """
    from app.core.gemini_import import parse_exams_with_gemini

    return parse_exams_with_gemini(file, x_gemini_api_key or "")


def _compute_room_suggestion(
    db: Session,
    exam_previews: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """Suggest the minimum free examination halls sufficient for the previewed exams."""
    if not exam_previews:
        return None

    # Peak single-slot demand across all previewed (exam_date, session) slots
    slot_demand: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for ex in exam_previews:
        dt = str(ex.get("exam_date") or "").strip()
        sess = str(ex.get("session") or "Morning (FN)").strip()
        key = (dt, sess)
        entry = slot_demand.setdefault(
            key, {"students": 0, "is_sem": False, "subject_codes": set()}
        )
        entry["students"] += int(ex.get("enrolled_students_count") or 0)
        if str(ex.get("exam_type") or "MID").upper() == "SEM":
            entry["is_sem"] = True
        code = str(ex.get("subject_code") or "").strip().upper()
        if code:
            entry["subject_codes"].add(code)

    if not slot_demand:
        return None

    # Evaluate the highest-demand slot (the bottleneck for seating capacity)
    peak_key, peak_info = max(slot_demand.items(), key=lambda kv: kv[1]["students"])
    peak_dt, peak_sess = peak_key
    required_seats = int(peak_info["students"])
    is_sem = bool(peak_info["is_sem"])
    per_bench = 1 if is_sem else 2

    all_rooms = list(db.execute(select(Room).order_by(Room.room_number, Room.id)).scalars().all())
    active_rooms = [r for r in all_rooms if (r.status or "AVAILABLE").upper() == "AVAILABLE"]

    # Exclude rooms already occupied by OTHER exams in the peak slot
    occupied_room_ids: set = set()
    if peak_dt:
        occ_q = (
            select(StudentAllocation.room_id)
            .join(Exam, Exam.id == StudentAllocation.exam_id)
            .where(Exam.exam_date == peak_dt, Exam.session == peak_sess)
        )
        if peak_info["subject_codes"]:
            occ_q = occ_q.where(func.upper(Exam.subject_code).notin_(peak_info["subject_codes"]))
        occupied_room_ids = set(db.execute(occ_q.distinct()).scalars().all())

    free_rooms = [r for r in active_rooms if r.id not in occupied_room_ids]
    suggested: List[Dict[str, Any]] = []
    selected_capacity = 0
    total_available_capacity = 0
    for rm in free_rooms:
        benches = int(getattr(rm, "total_benches", None) or 24)
        if benches <= 0:
            benches = 24
        rm_cap = benches * per_bench
        total_available_capacity += rm_cap
        if selected_capacity < required_seats or (required_seats == 0 and not suggested):
            suggested.append({
                "id": rm.id,
                "room_number": rm.room_number,
                "block": rm.block or "Main",
                "capacity": rm_cap,
            })
            selected_capacity += rm_cap

    is_sufficient = selected_capacity >= required_seats
    deficit = max(0, required_seats - selected_capacity)
    room_nums = ",".join(str(r["room_number"]) for r in suggested)
    if required_seats == 0:
        msg = "No enrolled student counts detected yet; rooms will be assigned automatically once enrolled."
    elif is_sufficient:
        label = ", ".join(str(r["room_number"]) for r in suggested)
        msg = f"Room(s) {label} ({selected_capacity} seats) are sufficient for {required_seats} enrolled student(s)."
    else:
        msg = (
            f"Only {selected_capacity} seat(s) available across {len(suggested)} free room(s) for "
            f"{required_seats} student(s) (short by {deficit} seat(s))."
        )

    return {
        "required_seats": required_seats,
        "available_capacity": total_available_capacity,
        "selected_capacity": selected_capacity,
        "is_sufficient": is_sufficient,
        "deficit_seats": deficit,
        "seats_per_bench": per_bench,
        "rooms_needed_count": len(suggested),
        "suggested_rooms": suggested,
        "suggested_room_numbers": room_nums,
        "peak_date": peak_dt,
        "peak_session": peak_sess,
        "message": msg,
    }


@router.post("/import/validate", response_model=ImportPreflightResponse)
def validate_exam_import_file(
    file: UploadFile = File(...),
    ai_parsed: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Pre-validate an exam timetable bulk import file without modifying the database.
    Restricted to ROOT administrators.
    """
    df, is_jntua = _read_exam_upload_dataframe(file, db, create_missing_entities=False)
    is_auto_entity_mode = is_jntua or ai_parsed
    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, EXAM_COL_MAPPING)

    missing_required = find_missing_columns(df, _EXAM_REQUIRED_COLUMNS) if (not df.empty or len(df.columns) > 0) else []
    row_errors: List[str] = []
    warnings: List[str] = []
    exam_previews: List[Dict[str, Any]] = []
    total_students_enrolled: Optional[int] = None
    room_suggestion: Optional[Dict[str, Any]] = None
    if not df.empty and not missing_required:
        _, _, row_errors, warnings, pending_entries = _prepare_exam_import(
            df,
            file.filename or "",
            db,
            allow_existing_upsert=is_auto_entity_mode,
        )
        if is_auto_entity_mode:
            warnings = [w for w in warnings if "Unknown roll number(s) ignored" not in w]
            auto_dept_warnings = [e for e in row_errors if "Unknown department" in e]
            if auto_dept_warnings:
                row_errors = [e for e in row_errors if "Unknown department" not in e]
                for msg in auto_dept_warnings:
                    warnings.append(msg.replace(" — skipped.", " (will be auto-created on import)."))

        total_enrolled_sum = 0
        pending_by_key = {
            (
                (e["exam"].subject_code or "").strip().upper(),
                (e["exam"].exam_date or "").strip(),
                (e["exam"].session or "").strip().upper(),
            ): e
            for e in pending_entries
        }
        pending_by_code: Dict[str, List[Dict[str, Any]]] = {}
        for e in pending_entries:
            code_k = (e["exam"].subject_code or "").strip().upper()
            pending_by_code.setdefault(code_k, []).append(e)
        existing_preview_exam_ids = [
            e["exam"].id
            for e in pending_entries
            if e.get("is_existing") and getattr(e["exam"], "id", None)
        ]
        alloc_count_by_exam_id: Dict[int, int] = {}
        if existing_preview_exam_ids:
            alloc_rows = db.execute(
                select(StudentAllocation.exam_id, func.count(StudentAllocation.id))
                .where(StudentAllocation.exam_id.in_(existing_preview_exam_ids))
                .group_by(StudentAllocation.exam_id)
            ).all()
            alloc_count_by_exam_id = {int(eid): int(cnt) for eid, cnt in alloc_rows}

        if pending_entries and (not is_auto_entity_mode or len(pending_entries) == len(df)):
            for idx, entry in enumerate(pending_entries):
                ex_obj = entry["exam"]
                orig_idx = entry.get("row_index", idx)
                raw_row = df.loc[orig_idx] if orig_idx in df.index else (df.iloc[idx] if idx < len(df) else None)
                row_rolls: List[str] = []
                if raw_row is not None:
                    row_rolls = _parse_roll_number_tokens(raw_row.get("roll_numbers"))
                db_enrolled_cnt = len(entry.get("enrolled_ids") or [])
                if is_auto_entity_mode and row_rolls:
                    enrolled_cnt = len(row_rolls)
                    roll_source = "roll_numbers"
                elif row_rolls:
                    enrolled_cnt = db_enrolled_cnt
                    roll_source = "roll_numbers"
                elif ex_obj.exam_subdivision == "SUPPLEMENTARY":
                    enrolled_cnt = db_enrolled_cnt
                    roll_source = "supply_empty" if db_enrolled_cnt == 0 else "branch_sem"
                else:
                    enrolled_cnt = db_enrolled_cnt
                    roll_source = "branch_sem"

                total_enrolled_sum += enrolled_cnt
                raw_dept = clean_cell_str(raw_row.get("department", "")) if raw_row is not None else ""
                raw_rooms = clean_cell_str(raw_row.get("rooms", "")) if raw_row is not None else ""
                sorted_rolls = sorted(row_rolls)
                exam_previews.append({
                    "subject_code": ex_obj.subject_code,
                    "subject_name": ex_obj.subject_name,
                    "exam_date": ex_obj.exam_date,
                    "session": ex_obj.session,
                    "start_time": ex_obj.start_time,
                    "end_time": ex_obj.end_time,
                    "exam_type": ex_obj.exam_type,
                    "exam_subdivision": ex_obj.exam_subdivision,
                    "semester": ex_obj.semester,
                    "department": raw_dept or "ALL",
                    "rooms": raw_rooms or "AUTO",
                    "enrolled_students_count": enrolled_cnt,
                    "roll_source": roll_source,
                    "roll_from": sorted_rolls[0] if sorted_rolls else None,
                    "roll_to": sorted_rolls[-1] if sorted_rolls else None,
                    "roll_numbers_preview": sorted_rolls[:3],
                    "already_exists": bool(entry.get("is_existing")),
                    "already_allocated": bool(
                        entry.get("is_existing")
                        and alloc_count_by_exam_id.get(ex_obj.id, 0) > 0
                    ),
                    "allocated_students_count": (
                        alloc_count_by_exam_id.get(ex_obj.id, 0)
                        if entry.get("is_existing")
                        else 0
                    ),
                })
        elif is_auto_entity_mode and not row_errors:
            # Build previews for ALL rows (mix of existing and auto-created departments).
            for _, raw_row in df.iterrows():
                subj_code = clean_cell_str(raw_row.get("subject_code", "")).upper()
                subj_name = clean_cell_str(raw_row.get("subject_name", ""))
                row_rolls = _parse_roll_number_tokens(raw_row.get("roll_numbers"))
                exam_date_str, _ = _parse_exam_date(raw_row.get("exam_date"))
                sess_str, def_start, def_end, _ = _normalize_exam_session(raw_row.get("session"))
                matched_entry = pending_by_key.get(
                    (subj_code, (exam_date_str or "").strip(), (sess_str or "").strip().upper())
                )
                if matched_entry is None and len(pending_by_code.get(subj_code, [])) == 1:
                    matched_entry = pending_by_code[subj_code][0]
                if row_rolls:
                    enrolled_cnt = len(row_rolls)
                    roll_source = "roll_numbers"
                elif matched_entry is not None:
                    enrolled_cnt = len(matched_entry.get("enrolled_ids") or [])
                    roll_source = "branch_sem"
                else:
                    enrolled_cnt = 0
                    roll_source = "branch_sem"
                total_enrolled_sum += enrolled_cnt
                ex_type, ex_subdiv, _ = _normalize_exam_type_and_subdivision(
                    raw_row.get("exam_type"), raw_row.get("exam_subdivision")
                )
                sem, _ = parse_semester_value(raw_row.get("semester"))
                raw_dept = clean_cell_str(raw_row.get("department", ""))
                raw_rooms = clean_cell_str(raw_row.get("rooms", ""))
                sorted_rolls = sorted(row_rolls)
                exam_previews.append({
                    "subject_code": subj_code,
                    "subject_name": subj_name,
                    "exam_date": exam_date_str or clean_cell_str(raw_row.get("exam_date", "")),
                    "session": sess_str or "Morning (FN)",
                    "start_time": clean_cell_str(raw_row.get("start_time", ""), default=def_start),
                    "end_time": clean_cell_str(raw_row.get("end_time", ""), default=def_end),
                    "exam_type": ex_type or "SEM",
                    "exam_subdivision": ex_subdiv or "REGULAR",
                    "semester": sem or 6,
                    "department": raw_dept or "GEN",
                    "rooms": raw_rooms or "AUTO",
                    "enrolled_students_count": enrolled_cnt,
                    "roll_source": roll_source,
                    "roll_from": sorted_rolls[0] if sorted_rolls else None,
                    "roll_to": sorted_rolls[-1] if sorted_rolls else None,
                    "roll_numbers_preview": sorted_rolls[:3],
                    "already_exists": bool(matched_entry and matched_entry.get("is_existing")),
                    "already_allocated": bool(
                        matched_entry
                        and matched_entry.get("is_existing")
                        and alloc_count_by_exam_id.get(matched_entry["exam"].id, 0) > 0
                    ),
                    "allocated_students_count": (
                        alloc_count_by_exam_id.get(matched_entry["exam"].id, 0)
                        if matched_entry and matched_entry.get("is_existing")
                        else 0
                    ),
                })
        if exam_previews:
            total_students_enrolled = total_enrolled_sum
            already_alloc_cnt = sum(1 for item in exam_previews if item.get("already_allocated"))
            already_cnt = sum(1 for item in exam_previews if item.get("already_exists"))
            if already_alloc_cnt == len(exam_previews):
                warnings.insert(
                    0,
                    f"Already uploaded — Already Allocated: All {already_alloc_cnt} examination(s) in this file already have seating allocated. You can view them directly in Seating Grid.",
                )
            elif already_alloc_cnt > 0:
                warnings.insert(
                    0,
                    f"Already uploaded — Already Allocated: {already_alloc_cnt} of {len(exam_previews)} examination(s) in this file already have seating allocated.",
                )
            elif already_cnt == len(exam_previews):
                warnings.insert(
                    0,
                    f"Already uploaded: All {already_cnt} examination(s) in this file already exist in the system. Proceeding will update & re-allocate them.",
                )
            elif already_cnt > 0:
                warnings.insert(
                    0,
                    f"Already uploaded: {already_cnt} of {len(exam_previews)} examination(s) in this file already exist in the system. Proceeding will update & re-allocate them.",
                )

        room_suggestion = _compute_room_suggestion(db, exam_previews)

    return build_preflight_response(
        df=df,
        required_cols=_EXAM_REQUIRED_COLUMNS,
        recommended_cols=_EXAM_RECOMMENDED_COLUMNS,
        col_mapping=EXAM_COL_MAPPING,
        row_errors=row_errors,
        warnings=warnings,
        total_students_enrolled=total_students_enrolled,
        exam_previews=exam_previews,
        room_suggestion=room_suggestion,
    )


@router.post("/import", response_model=ExamImportSummary)
def import_exams_from_file(
    file: UploadFile = File(...),
    auto_allocate: Optional[bool] = Query(None),
    rooms: Optional[str] = Query(None),
    ai_parsed: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Bulk import exam schedules from CSV, Excel (.xlsx, .xls), or JSON files.
    Automatically enrolls matching active students by semester/branch (or roll_numbers),
    and when `rooms` / `invigilators` / `auto_allocate=true` are specified in the import data,
    automatically allocates seating across those rooms and assigns invigilators.
    When `ai_parsed=true` (or for JNTUA ExamCenterReference .xlsx workbooks), missing
    departments and student roll numbers are auto-created and existing matching exams are upserted.
    Restricted to ROOT administrators.
    """
    from collections import defaultdict
    from app.algorithms.seating_engine import SeatingEngine

    df, is_jntua = _read_exam_upload_dataframe(file, db, create_missing_entities=True)
    is_auto_entity_mode = is_jntua or ai_parsed
    if is_auto_entity_mode and auto_allocate is None:
        auto_allocate = True

    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, EXAM_COL_MAPPING)

    if ai_parsed and not is_jntua and not df.empty:
        validate_required_columns(
            df,
            required_cols=_EXAM_REQUIRED_COLUMNS,
            col_mapping=EXAM_COL_MAPPING,
            entity_label="exams",
        )
        _ensure_jntua_entities(df, {}, db, commit=False)

    if rooms is not None and rooms.strip() and not df.empty:
        df["rooms"] = rooms.strip()
        df["auto_allocate"] = "true"
        if auto_allocate is None:
            auto_allocate = True

    validate_required_columns(
        df,
        required_cols=_EXAM_REQUIRED_COLUMNS,
        col_mapping=EXAM_COL_MAPPING,
        entity_label="exams",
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

    total_records = len(df)
    skipped, errors, _, _, pending_entries = _prepare_exam_import(
        df,
        file.filename or "",
        db,
        allow_existing_upsert=is_auto_entity_mode,
    )

    created_responses: List[ExamResponse] = []
    auto_allocated_exams_count = 0
    total_students_allocated = 0
    utilized_room_ids_total = set()
    invigilators_assigned_count = 0
    allocation_warnings: List[str] = []

    if pending_entries:
        try:
            new_exam_objs = [entry["exam"] for entry in pending_entries if not entry.get("is_existing")]
            if new_exam_objs:
                db.add_all(new_exam_objs)
                db.flush()

            existing_exam_ids = [entry["exam"].id for entry in pending_entries if entry.get("is_existing")]
            already_enrolled_pairs = set()
            if existing_exam_ids:
                already_enrolled_pairs = {
                    (eid, sid)
                    for eid, sid in db.execute(
                        select(ExamStudent.exam_id, ExamStudent.student_id).where(
                            ExamStudent.exam_id.in_(existing_exam_ids)
                        )
                    ).all()
                }
                if is_auto_entity_mode:
                    desired_by_exam = {
                        entry["exam"].id: set(entry["enrolled_ids"])
                        for entry in pending_entries
                        if entry.get("is_existing")
                    }
                    stale_by_exam = [
                        (eid, sid)
                        for (eid, sid) in already_enrolled_pairs
                        if sid not in desired_by_exam.get(eid, set())
                    ]
                    if stale_by_exam:
                        for eid, desired_sids in desired_by_exam.items():
                            if any(e == eid for e, _ in stale_by_exam):
                                if desired_sids:
                                    db.execute(
                                        delete(ExamStudent).where(
                                            ExamStudent.exam_id == eid,
                                            ExamStudent.student_id.notin_(desired_sids),
                                        )
                                    )
                                else:
                                    db.execute(delete(ExamStudent).where(ExamStudent.exam_id == eid))
                        already_enrolled_pairs -= set(stale_by_exam)
                    if auto_allocate is False:
                        db.execute(
                            delete(StudentAllocation).where(StudentAllocation.exam_id.in_(existing_exam_ids))
                        )
                        db.execute(
                            delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id.in_(existing_exam_ids))
                        )

            enrollment_objs = [
                ExamStudent(exam_id=entry["exam"].id, student_id=sid)
                for entry in pending_entries
                for sid in entry["enrolled_ids"]
                if (entry["exam"].id, sid) not in already_enrolled_pairs
            ]
            if enrollment_objs:
                db.add_all(enrollment_objs)

            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Bulk exam import conflicted with existing exam records. No records were saved.",
            )

        # Group entries that should automatically allocate rooms & invigilators
        alloc_groups: Dict[Tuple[str, str, Tuple[int, ...]], List[Dict[str, Any]]] = defaultdict(list)
        for entry in pending_entries:
            should_run = (
                auto_allocate
                if auto_allocate is not None
                else entry["should_allocate"]
            )
            if should_run:
                ex = entry["exam"]
                r_key = tuple(sorted(entry["room_ids"] or []))
                alloc_groups[(ex.exam_date, ex.session, r_key)].append(entry)

        if alloc_groups:
            engine = SeatingEngine(db)
            all_invigilators = list(db.execute(select(Invigilator)).scalars().all())
            inv_by_id = {inv.id: inv for inv in all_invigilators}
            all_rooms_ordered = [
                r
                for r in db.execute(select(Room).order_by(Room.room_number, Room.id)).scalars().all()
                if (r.status or "AVAILABLE").upper() == "AVAILABLE"
            ]
            claimed_rooms_by_slot: Dict[Tuple[str, str], set] = defaultdict(set)

            # Process explicit-room groups before AUTO-room groups so AUTO groups exclude claimed rooms
            ordered_groups = sorted(
                alloc_groups.items(),
                key=lambda kv: (kv[0][0], kv[0][1], 0 if kv[0][2] else 1, kv[0][2]),
            )

            for (dt, sess, r_key), group_entries in ordered_groups:
                group_exam_ids = [e["exam"].id for e in group_entries]
                group_room_ids: Optional[List[int]] = list(r_key) if r_key else None
                merged_invig_ids: List[int] = []
                for e in group_entries:
                    for iid in (e["invig_ids"] or []):
                        if iid not in merged_invig_ids:
                            merged_invig_ids.append(iid)

                is_auto_rooms_group = (not r_key) and any(
                    e["auto_rooms"]
                    or (e["auto_alloc_flag"] is True)
                    or (auto_allocate is True)
                    for e in group_entries
                )

                if is_auto_rooms_group:
                    unique_candidate_ids = {
                        sid
                        for e in group_entries
                        for sid in (e["enrolled_ids"] or [])
                    }
                    required_seats = len(unique_candidate_ids)

                    if required_seats > 0:
                        is_sem_group = any(
                            (e["exam"].exam_type or "MID").upper() == "SEM"
                            for e in group_entries
                        )
                        per_bench = 1 if is_sem_group else 2

                        occupied_room_ids = set(
                            db.execute(
                                select(StudentAllocation.room_id)
                                .join(Exam, Exam.id == StudentAllocation.exam_id)
                                .where(
                                    Exam.exam_date == dt,
                                    Exam.session == sess,
                                    StudentAllocation.exam_id.notin_(group_exam_ids),
                                )
                                .distinct()
                            ).scalars().all()
                        )
                        excluded_room_ids = occupied_room_ids | claimed_rooms_by_slot[(dt, sess)]

                        free_rooms = [
                            rm for rm in all_rooms_ordered if rm.id not in excluded_room_ids
                        ]
                        if not free_rooms:
                            allocation_warnings.append(
                                f"Auto-room selection: No free rooms available for {dt} ({sess}) "
                                f"({required_seats} candidate(s) unallocated)."
                            )
                            continue

                        selected_rooms: List[Room] = []
                        accumulated_cap = 0
                        for rm in free_rooms:
                            benches = int(getattr(rm, "total_benches", None) or 24)
                            if benches <= 0:
                                benches = 24
                            rm_cap = benches * per_bench
                            selected_rooms.append(rm)
                            accumulated_cap += rm_cap
                            if accumulated_cap >= required_seats:
                                break

                        if accumulated_cap < required_seats:
                            allocation_warnings.append(
                                f"Insufficient free room capacity for {dt} ({sess}): "
                                f"needed {required_seats} seat(s), available {accumulated_cap} "
                                f"across {len(selected_rooms)} free room(s)."
                            )

                        group_room_ids = [rm.id for rm in selected_rooms]

                try:
                    use_manual_multi_invig = len(merged_invig_ids) > 1
                    summary = engine.run_allocation(
                        exam_ids=group_exam_ids,
                        room_ids=group_room_ids,
                        auto_assign_invigilators=(not use_manual_multi_invig),
                        invigilator_id=(merged_invig_ids[0] if len(merged_invig_ids) == 1 else None),
                    )
                    auto_allocated_exams_count += len(group_exam_ids)
                    if summary.warnings:
                        allocation_warnings.extend(summary.warnings)

                    group_utilized_rids = [
                        int(rid_str)
                        for rid_str, cnt in summary.details_by_room.items()
                        if cnt and int(cnt) > 0
                    ]
                    utilized_room_ids_total.update(group_utilized_rids)
                    claimed_rooms_by_slot[(dt, sess)].update(group_utilized_rids)

                    if use_manual_multi_invig and group_utilized_rids:
                        # Assign explicit invigilators to utilized rooms, auto-assign any extras
                        slot_exam_ids = list(
                            db.execute(
                                select(Exam.id).where(Exam.exam_date == dt, Exam.session == sess)
                            ).scalars().all()
                        )
                        already_busy = set(
                            db.execute(
                                select(InvigilatorAllocation.invigilator_id).where(
                                    InvigilatorAllocation.exam_id.in_(slot_exam_ids)
                                )
                            ).scalars().all()
                        )
                        room_exam_rows = db.execute(
                            select(StudentAllocation.room_id, StudentAllocation.exam_id)
                            .where(StudentAllocation.exam_id.in_(group_exam_ids))
                            .distinct()
                        ).all()
                        eids_by_room: Dict[int, List[int]] = defaultdict(list)
                        for rm_id, ex_id in room_exam_rows:
                            eids_by_room[rm_id].append(ex_id)

                        inv_allocs_to_add = []
                        explicit_queue = [iid for iid in merged_invig_ids if iid not in already_busy]
                        for rm_id in group_utilized_rids:
                            chosen_iid: Optional[int] = None
                            if explicit_queue:
                                chosen_iid = explicit_queue.pop(0)
                            else:
                                fallback_inv = next(
                                    (inv for inv in all_invigilators if inv.id not in already_busy),
                                    None,
                                )
                                if fallback_inv:
                                    chosen_iid = fallback_inv.id
                            if chosen_iid is not None and chosen_iid in inv_by_id:
                                already_busy.add(chosen_iid)
                                for eid in (eids_by_room.get(rm_id) or group_exam_ids):
                                    inv_allocs_to_add.append(
                                        InvigilatorAllocation(
                                            exam_id=eid,
                                            invigilator_id=chosen_iid,
                                            room_id=rm_id,
                                        )
                                    )
                            else:
                                allocation_warnings.append(
                                    f"Invigilator Shortage: No free supervisor available for Room ID {rm_id} on {dt} ({sess})."
                                )
                        if inv_allocs_to_add:
                            db.add_all(inv_allocs_to_add)
                            db.commit()
                except ValueError as alloc_err:
                    db.rollback()
                    allocation_warnings.append(
                        f"Auto-allocation skipped for {dt} ({sess}): {alloc_err}"
                    )

        # Fetch actual allocated counts & invigilator count after auto-allocation
        imported_exam_ids = [entry["exam"].id for entry in pending_entries]
        alloc_cnt_map = dict(
            db.execute(
                select(StudentAllocation.exam_id, func.count(StudentAllocation.id))
                .where(StudentAllocation.exam_id.in_(imported_exam_ids))
                .group_by(StudentAllocation.exam_id)
            ).all()
        )
        total_students_allocated = sum(int(c or 0) for c in alloc_cnt_map.values())
        if imported_exam_ids and auto_allocated_exams_count > 0:
            invigilators_assigned_count = len(
                db.execute(
                    select(InvigilatorAllocation.room_id, InvigilatorAllocation.invigilator_id)
                    .where(InvigilatorAllocation.exam_id.in_(imported_exam_ids))
                    .distinct()
                ).all()
            )
            # Persist and push notifications to every faculty invigilator assigned via this Excel upload
            from app.api.v1.endpoints.notifications import notify_assigned_invigilators
            try:
                notify_assigned_invigilators(db, imported_exam_ids, source="EXCEL_IMPORT")
            except Exception as notif_err:
                import logging
                logging.getLogger("security").warning(
                    "[NOTIFICATIONS] Failed to notify invigilators after Excel import (%s)",
                    type(notif_err).__name__,
                )

        for entry in pending_entries:
            exam_obj = entry["exam"]
            alloc_cnt = int(alloc_cnt_map.get(exam_obj.id, 0))
            effective_status = "ACTIVE" if alloc_cnt > 0 else exam_obj.status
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
                    status=effective_status,
                    enrolled_students_count=len(entry["enrolled_ids"]),
                    allocated_students_count=alloc_cnt,
                )
            )
    else:
        db.commit()

    invalidate_cache("read:exams:", "read:allocation:")
    return ExamImportSummary(
        total_records=total_records,
        imported_count=len(created_responses),
        skipped_count=skipped,
        errors=errors[:50],
        total_errors=len(errors),
        exams=created_responses,
        auto_allocated_exams_count=auto_allocated_exams_count,
        total_students_allocated=total_students_allocated,
        rooms_utilized=len(utilized_room_ids_total),
        invigilators_assigned=invigilators_assigned_count,
        allocation_warnings=allocation_warnings[:20],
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

    # Resolve target exam IDs
    target_exam_ids = []
    if payload.exam_ids:
        target_exam_ids = payload.exam_ids
    elif payload.exam_id:
        target_exam_ids = [payload.exam_id]
    else:
        # Default: launch SCHEDULED exams of the upcoming session
        sched_rows = db.execute(
            select(Exam.id, Exam.exam_date, Exam.session)
            .where(Exam.status == "SCHEDULED")
            .order_by(Exam.exam_date, Exam.id)
        ).all()
        if sched_rows:
            first_date, first_session = sched_rows[0][1], sched_rows[0][2]
            target_exam_ids = [eid for eid, dt, sess in sched_rows if dt == first_date and sess == first_session]
        else:
            target_exam_ids = []

    if not target_exam_ids:
        raise HTTPException(status_code=400, detail="No scheduled examinations found to launch.")

    # Execute seating and invigilation engine
    engine = SeatingEngine(db)
    try:
        summary = engine.run_allocation(
            exam_id=payload.exam_id,
            exam_ids=target_exam_ids,
            room_ids=payload.room_ids,
            department_codes=payload.department_codes,
            sections=payload.sections,
            exam_type=payload.exam_type,
            exam_subdivision=payload.exam_subdivision,
            strategy=payload.strategy or "MULTI_BRANCH_MIXING",
            arrangement_direction=payload.arrangement_direction or "COLUMN_WISE",
            auto_assign_invigilators=payload.auto_assign_invigilators if payload.auto_assign_invigilators is not None else True,
            invigilator_id=payload.invigilator_id,
            shuffle_students=payload.shuffle_students or False,
            room_assignments=payload.room_assignments,
            copy_seating_from_exam_ids=payload.copy_seating_from_exam_ids,
        )
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))

    exam_rows = _fetch_exams_with_counts(db, exam_ids=target_exam_ids)
    launched_exams_res = [
        _to_exam_response(ex, enrolled_cnt, alloc_cnt)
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

    # Notify assigned faculty invigilators ONLY (portal is for Administrators & Invigilators)
    from app.api.v1.endpoints.notifications import broadcast_notification, notify_assigned_invigilators
    from app.db.session import SessionLocal

    def _send_launch_notifications(exam_ids: List[int], i_uids: List[int]):
        bg_db = SessionLocal()
        try:
            notified_count = notify_assigned_invigilators(bg_db, exam_ids, source="EXAM_LAUNCH")
            if notified_count == 0 and i_uids:
                fallback_uids = list(dict.fromkeys(uid for uid in i_uids if uid))
                if fallback_uids:
                    broadcast_notification(bg_db, fallback_uids, {
                        "title": "Hall Duty Assigned",
                        "body": "You are appointed as Hall Superintendent for the active exam session. Tap to open your room roster.",
                        "url": "/invigilator/dashboard",
                        "vibrate": [400, 150, 400, 150, 400],
                        "data": {
                            "exam_ids": exam_ids,
                            "type": "INVIGILATOR_DUTY",
                            "source": "EXAM_LAUNCH",
                        },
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

    invalidate_cache("read:exams:", "read:allocation:")
    return ExamLaunchResponse(
        message=f"Successfully launched {len(launched_exams_res)} examination(s). {summary.total_students_allocated} candidates allocated across {summary.rooms_utilized} halls with {summary.branch_mixing_compliance_percent}% branch-mixing compliance.",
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
    exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    if not exam:
        raise HTTPException(status_code=404, detail=f"Examination with ID {exam_id} not found.")

    subj_code = exam.subject_code

    # 1. Clean up attendance records for this exam
    db.execute(delete(AttendanceRecord).where(AttendanceRecord.exam_id == exam.id))

    # 2. Clean up allocations
    db.execute(delete(StudentAllocation).where(StudentAllocation.exam_id == exam.id))
    db.execute(delete(InvigilatorAllocation).where(InvigilatorAllocation.exam_id == exam.id))

    # 3. Clean up exam student enrollments
    db.execute(delete(ExamStudent).where(ExamStudent.exam_id == exam.id))

    # 4. Delete exam
    db.delete(exam)
    db.commit()
    invalidate_cache("read:exams:", "read:allocation:")

    return {"message": f"Examination '{subj_code}' (ID: {exam_id}) and all associated records permanently deleted."}


_SUPPLY_ROLLS_TEMPLATE_SAMPLE_ROWS = [
    {"roll_number": "23CS001"},
    {"roll_number": "23EC004"},
    {"roll_number": "24F81A0501"},
]


@router.get("/{exam_id}/students/template")
def download_exam_students_template(
    exam_id: int,
    format: Literal["csv", "json", "xlsx"] = Query("csv"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Download a ready-to-fill roll-number enrollment template (useful for Supplementary exams).
    Restricted to ROOT administrators.
    """
    exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    if not exam:
        raise HTTPException(status_code=404, detail=f"Examination with ID {exam_id} not found.")

    return build_template_response(
        fmt=format,
        sample_rows=_SUPPLY_ROLLS_TEMPLATE_SAMPLE_ROWS,
        sheet_name="Candidates",
        filename_prefix=f"{exam.subject_code.lower()}_candidates_template",
    )


@router.get("/{exam_id}/students", response_model=List[ExamEnrolledStudentResponse])
def list_exam_enrolled_students(
    exam_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    List all students enrolled for a specific examination (regular or supplementary).
    Restricted to ROOT administrators.
    """
    exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    if not exam:
        raise HTTPException(status_code=404, detail=f"Examination with ID {exam_id} not found.")

    rows = db.execute(
        select(Student, Department.code)
        .join(ExamStudent, ExamStudent.student_id == Student.id)
        .outerjoin(Department, Department.id == Student.department_id)
        .where(ExamStudent.exam_id == exam_id)
        .order_by(Department.code, Student.roll_number)
    ).all()

    return [
        ExamEnrolledStudentResponse(
            student_id=st.id,
            roll_number=st.roll_number,
            name=st.name,
            department_id=st.department_id,
            department_code=dept_code or "GEN",
            semester=st.semester,
            section=st.section,
            academic_year=st.academic_year,
            email=st.email,
        )
        for st, dept_code in rows
    ]


@router.post("/{exam_id}/students", response_model=ExamEnrollmentUpdateSummary)
def enroll_students_by_roll_numbers(
    exam_id: int,
    payload: ExamEnrollmentUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Enroll specific students (across any semester/branch) into an exam by roll number.
    Ideal for Supplementary / Backlog candidate registration.
    Restricted to ROOT administrators.
    """
    exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    if not exam:
        raise HTTPException(status_code=404, detail=f"Examination with ID {exam_id} not found.")

    roll_tokens = _parse_roll_number_tokens(payload.roll_numbers)
    if not roll_tokens and not payload.replace:
        raise HTTPException(status_code=400, detail="Please provide at least one student roll number.")

    return _enroll_roll_numbers_on_exam(db, exam_id, roll_tokens, replace=payload.replace)


@router.post("/{exam_id}/students/import", response_model=ExamEnrollmentUpdateSummary)
def import_exam_enrolled_students(
    exam_id: int,
    replace: bool = Query(False),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Bulk enroll supply/backlog candidates for an exam from a CSV, Excel (.xlsx/.xls), or JSON file.
    Restricted to ROOT administrators.
    """
    exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    if not exam:
        raise HTTPException(status_code=404, detail=f"Examination with ID {exam_id} not found.")

    df = parse_tabular_upload(
        file,
        wrapper_keys=["students", "candidates", "roll_numbers", "records", "data", "items"],
        entity_label="student roll numbers",
    )
    if df.empty:
        return _enroll_roll_numbers_on_exam(db, exam_id, [], replace=replace)

    col_mapping = {
        "roll_number": "roll_number",
        "rollnumber": "roll_number",
        "roll_no": "roll_number",
        "rollno": "roll_number",
        "roll": "roll_number",
        "htno": "roll_number",
        "ht_no": "roll_number",
        "hall_ticket": "roll_number",
        "hallticket": "roll_number",
        "hall_ticket_no": "roll_number",
        "hall_ticket_number": "roll_number",
        "reg_no": "roll_number",
        "regno": "roll_number",
        "regd_no": "roll_number",
        "registration_no": "roll_number",
        "registration_number": "roll_number",
        "usn": "roll_number",
        "student_id": "roll_number",
        "candidate_id": "roll_number",
    }
    df = coalesce_renamed_columns(df, col_mapping)
    validate_required_columns(
        df,
        required_cols=["roll_number"],
        col_mapping=col_mapping,
        entity_label="exam candidates",
    )

    roll_tokens = _parse_roll_number_tokens(df["roll_number"].tolist())
    return _enroll_roll_numbers_on_exam(db, exam_id, roll_tokens, replace=replace)


@router.delete("/{exam_id}/students/{student_id}", status_code=status.HTTP_200_OK)
def remove_enrolled_student_from_exam(
    exam_id: int,
    student_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Remove a specific student from an exam's candidate roster (and clear any existing seat allocation for this exam).
    Restricted to ROOT administrators.
    """
    exam = db.execute(select(Exam).where(Exam.id == exam_id)).scalar_one_or_none()
    if not exam:
        raise HTTPException(status_code=404, detail=f"Examination with ID {exam_id} not found.")

    existing = db.execute(
        select(ExamStudent).where(
            ExamStudent.exam_id == exam_id,
            ExamStudent.student_id == student_id,
        )
    ).scalar_one_or_none()
    if not existing:
        raise HTTPException(status_code=404, detail="Student is not enrolled in this examination.")

    db.execute(
        delete(AttendanceRecord).where(
            AttendanceRecord.exam_id == exam_id,
            AttendanceRecord.student_id == student_id,
        )
    )
    db.execute(
        delete(StudentAllocation).where(
            StudentAllocation.exam_id == exam_id,
            StudentAllocation.student_id == student_id,
        )
    )
    db.delete(existing)
    db.commit()
    invalidate_cache("read:exams:", "read:allocation:")
    return {"message": "Student removed from examination roster."}


