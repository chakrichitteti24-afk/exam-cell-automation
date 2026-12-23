from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Query, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy import select, or_, func
from app.db.session import get_db
from app.api.deps import invalidate_auth_cache, require_role
from app.core.cache import invalidate_cache, ttl_get, ttl_set
from app.core.security import get_password_hash, generate_temp_password, validate_password_policy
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
    escape_like_pattern,
    find_missing_columns,
    has_formula_prefix,
    parse_semester_value,
    parse_tabular_upload,
    resolve_department_id,
    sanitize_csv_field,
    validate_required_columns,
)
from app.models.user import User
from app.models.academic import Student, Department
from app.schemas.student import (
    StudentCreate,
    StudentCredentialsExportRequest,
    StudentImportSummary,
    StudentResponse,
    StudentUpdate,
)

router = APIRouter()


@router.get("/", response_model=List[StudentResponse])
def list_students(
    department_id: Optional[int] = None,
    semester: Optional[int] = None,
    section: Optional[str] = None,
    search: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    List all students with optional filters for branch, semester, section, and search.
    Restricted to ROOT administrators.
    """
    norm_section = section.strip().upper() if section and section.strip() else None
    cache_key = f"read:students:list:{department_id}:{semester}:{norm_section or ''}:{search or ''}:{skip}:{limit}"
    hit, cached = ttl_get(cache_key)
    if hit:
        return cached

    stmt = (
        select(Student, Department.code.label("department_code"))
        .outerjoin(Department, Department.id == Student.department_id)
    )
    if department_id:
        stmt = stmt.where(Student.department_id == department_id)
    if semester:
        stmt = stmt.where(Student.semester == semester)
    if norm_section:
        stmt = stmt.where(func.upper(Student.section) == norm_section)
    if search:
        escaped = escape_like_pattern(search.strip())
        search_term = f"%{escaped}%"
        stmt = stmt.where(
            or_(
                Student.roll_number.ilike(search_term, escape="\\"),
                Student.name.ilike(search_term, escape="\\"),
                Student.email.ilike(search_term, escape="\\"),
            )
        )
    stmt = stmt.order_by(Student.roll_number, Student.id).offset(skip).limit(limit)
    rows = db.execute(stmt).all()

    result = [
        StudentResponse(
            id=s.id,
            roll_number=s.roll_number,
            name=s.name,
            department_id=s.department_id,
            department_code=dept_code,
            semester=s.semester,
            section=s.section,
            academic_year=s.academic_year,
            email=s.email,
            phone=s.phone,
            user_id=s.user_id,
        )
        for s, dept_code in rows
    ]
    ttl_set(cache_key, result, ttl_seconds=15.0)
    return result


@router.post("/", response_model=StudentResponse, status_code=status.HTTP_201_CREATED)
def create_student(
    payload: StudentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Add an individual student and generate credentials.
    Restricted to ROOT administrators.
    """
    clean_roll = payload.roll_number.strip().upper()
    clean_email = payload.email.strip().lower()
    clean_name = payload.name.strip()

    if not clean_roll or not clean_name or not clean_email:
        raise HTTPException(status_code=400, detail="Roll number, name, and email are required.")
    if has_formula_prefix(clean_roll) or has_formula_prefix(clean_email):
        raise HTTPException(status_code=400, detail="Invalid characters in roll number or email.")

    dept = db.execute(select(Department).where(Department.id == payload.department_id)).scalar_one_or_none()
    if not dept:
        raise HTTPException(status_code=400, detail=f"Department with ID {payload.department_id} does not exist.")

    existing = db.execute(
        select(Student).where(func.lower(Student.roll_number) == clean_roll.lower())
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail=f"Student with roll number '{clean_roll}' already exists.")

    generated_temp_pw: Optional[str] = None
    if payload.password:
        pw_err = validate_password_policy(payload.password)
        if pw_err:
            raise HTTPException(status_code=400, detail=pw_err)
        raw_password = payload.password
    else:
        raw_password = generate_temp_password()
        generated_temp_pw = raw_password

    hashed = get_password_hash(raw_password)

    existing_user = db.execute(
        select(User.email, User.username).where(
            or_(
                func.lower(User.email) == clean_email,
                func.lower(User.username) == clean_roll.lower(),
            )
        )
    ).first()
    if existing_user:
        if (existing_user[0] or "").lower() == clean_email:
            raise HTTPException(status_code=400, detail=f"Email '{clean_email}' is already in use by another account.")
        raise HTTPException(status_code=400, detail=f"Username '{clean_roll}' is already in use by another account.")

    # Create User account
    user = User(
        email=clean_email,
        username=clean_roll,
        hashed_password=hashed,
        role="STUDENT",
        full_name=clean_name
    )
    db.add(user)
    db.flush()

    student = Student(
        user_id=user.id,
        roll_number=clean_roll,
        name=clean_name,
        department_id=payload.department_id,
        semester=payload.semester,
        section=payload.section.strip(),
        academic_year=payload.academic_year.strip(),
        email=clean_email,
        phone=(payload.phone or "").strip() or "+91 98765 43210"
    )
    db.add(student)
    db.commit()
    db.refresh(student)

    return StudentResponse(
        id=student.id,
        roll_number=student.roll_number,
        name=student.name,
        department_id=student.department_id,
        department_code=dept.code,
        semester=student.semester,
        section=student.section,
        academic_year=student.academic_year,
        email=student.email,
        phone=student.phone,
        user_id=student.user_id,
        temp_password=generated_temp_pw,
    )


_TEMPLATE_SAMPLE_ROWS = [
    {
        "roll_number": "23GK1A0501",
        "name": "Chaitanya Kumar",
        "department": "CSE",
        "semester": 5,
        "section": "A",
        "email": "23gk1a0501@gkce.edu.in",
        "academic_year": "2026-2027",
        "password": "",
    },
    {
        "roll_number": "23GK1A0401",
        "name": "Priya Sharma",
        "department": "ECE",
        "semester": 5,
        "section": "A",
        "email": "23gk1a0401@gkce.edu.in",
        "academic_year": "2026-2027",
        "password": "",
    },
    {
        "roll_number": "23GK1A0201",
        "name": "Rajesh Varma",
        "department": "EEE",
        "semester": 5,
        "section": "A",
        "email": "23gk1a0201@gkce.edu.in",
        "academic_year": "2026-2027",
        "password": "",
    },
]


@router.get("/import/template")
def download_student_import_template(
    format: Literal["csv", "json", "xlsx"] = Query("csv"),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Download a ready-to-fill student import template in CSV, JSON, or Excel (.xlsx) format.
    Restricted to ROOT administrators.
    """
    return build_template_response(
        fmt=format,
        sample_rows=_TEMPLATE_SAMPLE_ROWS,
        sheet_name="Students",
        filename_prefix="candidates_sample_template",
    )


@router.post("/import/credentials-xlsx")
def export_student_credentials_xlsx(
    payload: StudentCredentialsExportRequest,
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Download a one-time Excel (.xlsx) credentials sheet for newly imported students.
    Restricted to ROOT administrators. Responses disable caching.
    """
    xlsx_bytes = build_xlsx_bytes(
        sheet_name="Student Credentials",
        headers=["roll_number", "email", "temp_password"],
        rows=[[c.roll_number, c.email, c.temp_password] for c in payload.credentials],
        raw_text_col_indices={2},
    )
    return build_xlsx_download_response(xlsx_bytes, "gkce_student_credentials.xlsx")


@router.get("/export")
def export_students(
    format: Literal["xlsx", "csv", "json"] = Query("xlsx"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Export the student roster in Excel (.xlsx), CSV, or JSON format (never includes passwords).
    Restricted to ROOT administrators.
    """
    rows = db.execute(
        select(Student, Department.code.label("department_code"))
        .outerjoin(Department, Department.id == Student.department_id)
        .order_by(Student.roll_number, Student.id)
    ).all()
    return build_export_response(
        fmt=format,
        sheet_name="Students",
        filename_prefix="gkce_students_export",
        headers=["roll_number", "name", "department", "semester", "section", "academic_year", "email", "phone"],
        rows=[
            [
                s.roll_number,
                s.name,
                dept_code or "",
                s.semester,
                s.section,
                s.academic_year,
                s.email or "",
                s.phone or "",
            ]
            for s, dept_code in rows
        ],
    )


_STUDENT_WRAPPER_KEYS = ["students", "candidates", "records", "data", "items", "results"]
_STUDENT_REQUIRED_COLUMNS = ["roll_number", "name"]
_STUDENT_RECOMMENDED_COLUMNS = ["department", "semester", "email"]

STUDENT_COL_MAPPING: Dict[str, str] = {
    "roll": "roll_number",
    "roll_no": "roll_number",
    "rollno": "roll_number",
    "roll_number": "roll_number",
    "rollnumber": "roll_number",
    "reg_no": "roll_number",
    "regno": "roll_number",
    "regd_no": "roll_number",
    "registration_no": "roll_number",
    "registration_number": "roll_number",
    "registrationnumber": "roll_number",
    "htno": "roll_number",
    "ht_no": "roll_number",
    "hall_ticket": "roll_number",
    "hallticket": "roll_number",
    "hall_ticket_no": "roll_number",
    "hall_ticket_number": "roll_number",
    "usn": "roll_number",
    "student_id": "roll_number",
    "studentid": "roll_number",
    "candidate_id": "roll_number",
    "name": "name",
    "student_name": "name",
    "studentname": "name",
    "fullname": "name",
    "full_name": "name",
    "candidate_name": "name",
    "candidatename": "name",
    "dept": "department",
    "dept_code": "department",
    "deptcode": "department",
    "dept_name": "department",
    "department": "department",
    "department_code": "department",
    "departmentcode": "department",
    "department_name": "department",
    "branch": "department",
    "branch_code": "department",
    "branchcode": "department",
    "branch_name": "department",
    "sem": "semester",
    "semester": "semester",
    "sec": "section",
    "section": "section",
    "email": "email",
    "email_id": "email",
    "emailid": "email",
    "email_address": "email",
    "student_email": "email",
    "mail": "email",
    "phone": "phone",
    "phone_no": "phone",
    "phone_number": "phone",
    "phonenumber": "phone",
    "mobile": "phone",
    "mobile_no": "phone",
    "contact": "phone",
    "academic_year": "academic_year",
    "academicyear": "academic_year",
    "acad_year": "academic_year",
    "ay": "academic_year",
    "batch": "academic_year",
    "year": "academic_year",
    "password": "password",
    "temp_password": "password",
    "temppassword": "password",
    "initial_password": "password",
    "initialpassword": "password",
    "default_password": "password",
    "pass": "password",
}


def _prepare_student_import(
    df,
    filename: str,
    db: Session,
):
    """Validate and normalize student import rows without mutating the database."""
    imported = 0
    skipped = 0
    errors: List[str] = []
    credentials = []

    departments = db.execute(select(Department)).scalars().all()
    dept_map: Dict[str, int] = {}
    for d in departments:
        dept_map[d.code.strip().upper()] = d.id
        dept_map[d.name.strip().upper()] = d.id

    # Pre-extract candidate roll numbers and emails (lowercased) for chunked case-insensitive DB lookup
    candidate_rolls_lower: List[str] = []
    candidate_emails_lower: List[str] = []
    seen_cand_rolls = set()
    seen_cand_emails = set()

    for _, row in df.iterrows():
        r_raw = clean_cell_str(row.get("roll_number", "")).upper()
        if r_raw and not has_formula_prefix(r_raw):
            r_low = r_raw.lower()
            if r_low not in seen_cand_rolls:
                seen_cand_rolls.add(r_low)
                candidate_rolls_lower.append(r_low)
            em = clean_cell_str(row.get("email", "")).lower()
            if not em:
                em = f"{r_low}@gkce.edu.in"
            if not has_formula_prefix(em) and em not in seen_cand_emails:
                seen_cand_emails.add(em)
                candidate_emails_lower.append(em)

    existing_rolls = set()
    existing_user_names = set()
    for chunk in chunked(candidate_rolls_lower):
        existing_rolls.update(
            r.lower()
            for r in db.execute(
                select(Student.roll_number).where(func.lower(Student.roll_number).in_(chunk))
            ).scalars().all()
        )
        existing_user_names.update(
            u.lower()
            for u in db.execute(
                select(User.username).where(func.lower(User.username).in_(chunk))
            ).scalars().all()
        )

    existing_user_emails = set()
    for chunk in chunked(candidate_emails_lower):
        existing_user_emails.update(
            e.lower()
            for e in db.execute(
                select(User.email).where(func.lower(User.email).in_(chunk))
            ).scalars().all()
        )

    seen_rolls = set()
    seen_emails = set()
    pending_students_data = []
    pending_raw_passwords = []
    is_json_input = filename.lower().endswith(".json")
    row_offset = 1 if is_json_input else 2

    for idx, row in df.iterrows():
        row_num = int(idx) + row_offset
        try:
            roll_raw = clean_cell_str(row.get("roll_number", "")).upper()
            name_raw = clean_cell_str(row.get("name", ""))

            if not roll_raw or not name_raw:
                skipped += 1
                errors.append(f"Row {row_num}: Missing required 'roll_number' or 'name' — skipped.")
                continue

            if has_formula_prefix(roll_raw):
                skipped += 1
                errors.append(f"Row {row_num}: Roll number '{roll_raw}' contains disallowed prefix — skipped.")
                continue

            roll = roll_raw
            roll_lower = roll.lower()
            name = sanitize_csv_field(name_raw)

            dept_raw = clean_cell_str(row.get("department", "")).upper()
            if not dept_raw:
                dept_id = dept_map.get("CSE")
                if not dept_id and departments:
                    dept_id = departments[0].id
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

            sem, sem_err = parse_semester_value(row.get("semester"))
            if sem_err or sem is None:
                skipped += 1
                errors.append(f"Row {row_num}: {sem_err} — skipped.")
                continue

            sec = sanitize_csv_field(clean_cell_str(row.get("section", "A"), default="A"))[:10]
            email_val = clean_cell_str(row.get("email", "")).lower()
            if not email_val:
                email_val = f"{roll_lower}@gkce.edu.in"
            if has_formula_prefix(email_val) or "@" not in email_val or " " in email_val:
                skipped += 1
                errors.append(f"Row {row_num}: Invalid email '{email_val}' — skipped.")
                continue

            acad_year = sanitize_csv_field(
                clean_cell_str(row.get("academic_year", "2026-2027"), default="2026-2027")
            )[:50]
            phone_val = sanitize_csv_field(clean_cell_str(row.get("phone", ""), default=""))[:50]

            if roll_lower in existing_rolls or roll_lower in seen_rolls:
                skipped += 1
                errors.append(f"Row {row_num}: Roll number '{roll}' already exists — skipped.")
                continue

            if email_val in existing_user_emails or email_val in seen_emails:
                skipped += 1
                errors.append(f"Row {row_num}: Email '{email_val}' already registered — skipped.")
                continue

            if roll_lower in existing_user_names:
                skipped += 1
                errors.append(f"Row {row_num}: Username '{roll}' already registered — skipped.")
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
                temp_pw = generate_temp_password(12)

            seen_rolls.add(roll_lower)
            seen_emails.add(email_val)
            pending_raw_passwords.append(temp_pw)
            pending_students_data.append({
                "roll": roll,
                "name": name,
                "dept_id": dept_id,
                "sem": sem,
                "sec": sec,
                "acad_year": acad_year,
                "email": email_val,
                "phone": phone_val,
            })
            credentials.append({"roll_number": roll, "email": email_val, "temp_password": temp_pw})
            imported += 1
        except Exception:
            errors.append(f"Row {row_num}: Invalid row data.")
            skipped += 1

    return imported, skipped, errors, credentials, pending_students_data, pending_raw_passwords


@router.post("/import/validate", response_model=ImportPreflightResponse)
def validate_student_import_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Pre-validate a student bulk import file (CSV, Excel, or JSON) without modifying the database.
    Restricted to ROOT administrators.
    """
    df = parse_tabular_upload(
        file,
        wrapper_keys=_STUDENT_WRAPPER_KEYS,
        entity_label="candidate records",
    )
    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, STUDENT_COL_MAPPING)

    missing_required = find_missing_columns(df, _STUDENT_REQUIRED_COLUMNS) if (not df.empty or len(df.columns) > 0) else []
    row_errors: List[str] = []
    if not df.empty and not missing_required:
        _, _, row_errors, _, _, _ = _prepare_student_import(df, file.filename or "", db)

    return build_preflight_response(
        df=df,
        required_cols=_STUDENT_REQUIRED_COLUMNS,
        recommended_cols=_STUDENT_RECOMMENDED_COLUMNS,
        col_mapping=STUDENT_COL_MAPPING,
        row_errors=row_errors,
    )


@router.post("/import", response_model=StudentImportSummary)
@router.post("/import-csv", response_model=StudentImportSummary)
def import_students_from_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Bulk import students from CSV, Excel (.xlsx, .xls), or JSON file.
    Generates unique random temporary passwords per student and returns credentials.
    Restricted to ROOT administrators.
    """
    df = parse_tabular_upload(
        file,
        wrapper_keys=_STUDENT_WRAPPER_KEYS,
        entity_label="candidate records",
    )

    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, STUDENT_COL_MAPPING)

    validate_required_columns(
        df,
        required_cols=_STUDENT_REQUIRED_COLUMNS,
        col_mapping=STUDENT_COL_MAPPING,
        entity_label="students",
    )

    if df.empty:
        return StudentImportSummary(
            total_records=0,
            imported_count=0,
            skipped_count=0,
            errors=[],
            total_errors=0,
            credentials=[],
        )

    total_records = len(df)
    imported, skipped, errors, credentials, pending_students_data, pending_raw_passwords = _prepare_student_import(
        df, file.filename or "", db
    )

    if pending_students_data:
        try:
            # Hash unique per-student temporary passwords in parallel (rounds=10 keeps bulk import fast and strong)
            if len(pending_raw_passwords) > 1:
                with ThreadPoolExecutor(max_workers=4) as pool:
                    hashed_pws = list(pool.map(lambda pw: get_password_hash(pw, rounds=10), pending_raw_passwords))
            else:
                hashed_pws = [get_password_hash(pending_raw_passwords[0], rounds=12)]

            pending_users = [
                User(
                    email=s_data["email"],
                    username=s_data["roll"],
                    hashed_password=pw_hash,
                    role="STUDENT",
                    full_name=s_data["name"],
                )
                for s_data, pw_hash in zip(pending_students_data, hashed_pws)
            ]
            db.add_all(pending_users)
            db.flush()
            student_objs = [
                Student(
                    user_id=user_obj.id,
                    roll_number=s_data["roll"],
                    name=s_data["name"],
                    department_id=s_data["dept_id"],
                    semester=s_data["sem"],
                    section=s_data["sec"],
                    academic_year=s_data["acad_year"],
                    email=s_data["email"],
                    phone=s_data["phone"],
                )
                for user_obj, s_data in zip(pending_users, pending_students_data)
            ]
            db.add_all(student_objs)
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Bulk import conflicted with existing student or user records. No records were saved.",
            )
    else:
        db.commit()

    return StudentImportSummary(
        total_records=total_records,
        imported_count=imported,
        skipped_count=skipped,
        errors=errors[:50],
        total_errors=len(errors),
        credentials=credentials,
    )


@router.put("/{student_id}", response_model=StudentResponse)
def update_student(
    student_id: int,
    payload: StudentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Update a student's name, roll number, branch/department, section, semester, email, or phone.
    Syncs linked User account fields if present. Restricted to ROOT administrators.
    """
    student = db.execute(select(Student).where(Student.id == student_id)).scalar_one_or_none()
    if not student:
        raise HTTPException(status_code=404, detail=f"Student with ID {student_id} not found.")

    if payload.roll_number is not None:
        new_roll = payload.roll_number.strip().upper()
        if not new_roll:
            raise HTTPException(status_code=400, detail="Roll number cannot be empty.")
        if has_formula_prefix(new_roll):
            raise HTTPException(status_code=400, detail="Roll number cannot start with a formula character (=, +, -, @).")
        if new_roll != student.roll_number.upper():
            dup = db.execute(
                select(Student.id).where(func.lower(Student.roll_number) == new_roll.lower(), Student.id != student.id)
            ).scalar_one_or_none()
            if dup:
                raise HTTPException(status_code=409, detail=f"Roll number '{new_roll}' already exists.")
            dup_user = db.execute(
                select(User.id).where(func.lower(User.username) == new_roll.lower(), User.id != (student.user_id or -1))
            ).scalar_one_or_none()
            if dup_user:
                raise HTTPException(status_code=409, detail=f"Username '{new_roll}' is already in use.")
        student.roll_number = new_roll

    if payload.name is not None:
        new_name = payload.name.strip()
        if not new_name:
            raise HTTPException(status_code=400, detail="Student name cannot be empty.")
        if has_formula_prefix(new_name):
            raise HTTPException(status_code=400, detail="Student name cannot start with a formula character (=, +, -, @).")
        student.name = new_name

    if payload.department_code is not None:
        dept_rows = db.execute(select(Department)).scalars().all()
        dept_map = {d.code.strip().upper(): d.id for d in dept_rows}
        resolved_id = resolve_department_id(payload.department_code.strip(), dept_map)
        if not resolved_id:
            raise HTTPException(status_code=404, detail=f"Department '{payload.department_code}' not found.")
        student.department_id = resolved_id
    elif payload.department_id is not None:
        dept = db.execute(select(Department).where(Department.id == payload.department_id)).scalar_one_or_none()
        if not dept:
            raise HTTPException(status_code=404, detail=f"Department ID {payload.department_id} not found.")
        student.department_id = dept.id

    if payload.semester is not None:
        student.semester = payload.semester

    if payload.section is not None:
        sec_clean = payload.section.strip().upper()
        if not sec_clean:
            raise HTTPException(status_code=400, detail="Section cannot be empty.")
        student.section = sec_clean

    if payload.academic_year is not None:
        ay_clean = payload.academic_year.strip()
        if ay_clean:
            student.academic_year = ay_clean

    if payload.email is not None:
        new_email = payload.email.strip().lower()
        if not new_email:
            raise HTTPException(status_code=400, detail="Email cannot be empty.")
        if new_email != (student.email or "").lower():
            dup_email = db.execute(
                select(Student.id).where(func.lower(Student.email) == new_email, Student.id != student.id)
            ).scalar_one_or_none()
            if dup_email:
                raise HTTPException(status_code=409, detail=f"Email '{new_email}' is already in use.")
            dup_user_email = db.execute(
                select(User.id).where(func.lower(User.email) == new_email, User.id != (student.user_id or -1))
            ).scalar_one_or_none()
            if dup_user_email:
                raise HTTPException(status_code=409, detail=f"Email '{new_email}' is already in use by another account.")
        student.email = new_email

    if payload.phone is not None:
        student.phone = payload.phone.strip()

    if student.user_id:
        user_obj = db.execute(select(User).where(User.id == student.user_id)).scalar_one_or_none()
        if user_obj:
            user_obj.full_name = student.name
            user_obj.username = student.roll_number
            user_obj.email = student.email

    try:
        db.commit()
        db.refresh(student)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Update conflicted with an existing student or user record.")

    invalidate_cache("read:students:", "read:allocation:", "read:exams:")
    dept_code = db.execute(select(Department.code).where(Department.id == student.department_id)).scalar_one_or_none()
    return StudentResponse(
        id=student.id,
        roll_number=student.roll_number,
        name=student.name,
        department_id=student.department_id,
        department_code=dept_code,
        semester=student.semester,
        section=student.section,
        academic_year=student.academic_year,
        email=student.email,
        phone=student.phone,
        user_id=student.user_id,
    )

@router.delete("/{student_id}", status_code=status.HTTP_200_OK)
def delete_student(
    student_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Permanently remove a student record and their linked user account.
    Restricted to ROOT administrators.
    """
    from sqlalchemy import delete as sql_delete
    from app.models.seating import StudentAllocation, AttendanceRecord
    from app.models.exam import ExamStudent
    from app.models.push_subscription import PushSubscription

    student = db.execute(select(Student).where(Student.id == student_id)).scalar_one_or_none()
    if not student:
        raise HTTPException(status_code=404, detail=f"Student with ID {student_id} not found.")

    # 1. Clean up attendance records
    db.execute(sql_delete(AttendanceRecord).where(AttendanceRecord.student_id == student.id))
    
    # 2. Clean up allocations
    db.execute(sql_delete(StudentAllocation).where(StudentAllocation.student_id == student.id))

    # 3. Clean up exam registrations
    db.execute(sql_delete(ExamStudent).where(ExamStudent.student_id == student.id))

    # Save user_id to delete after the student record is removed
    user_id_to_delete = student.user_id

    # 4. Delete student (child record referencing User)
    db.delete(student)
    
    # 5. Remove linked user account and related push subscriptions
    if user_id_to_delete:
        db.execute(sql_delete(PushSubscription).where(PushSubscription.user_id == user_id_to_delete))
        user = db.execute(select(User).where(User.id == user_id_to_delete)).scalar_one_or_none()
        if user:
            db.delete(user)

    db.commit()
    if user_id_to_delete:
        invalidate_auth_cache(user_id_to_delete)

    return {"message": "Student and all associated records permanently deleted."}
