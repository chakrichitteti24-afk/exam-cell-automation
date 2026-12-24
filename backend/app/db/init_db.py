import logging
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.db.base import Base
from app.db.session import engine
from app.core.security import get_password_hash, generate_temp_password
from app.core.config import settings
import app.models
from app.models.user import User
from app.models.academic import Department

logger = logging.getLogger("security")

STANDARD_DEPARTMENTS = [
    ("CSE",   "Computer Science & Engineering"),
    ("ECE",   "Electronics & Communication Engineering"),
    ("EEE",   "Electrical & Electronics Engineering"),
    ("MECH",  "Mechanical Engineering"),
    ("CIVIL", "Civil Engineering"),
    ("MBA",   "Master of Business Administration"),
]


def create_admin_user(
    db: Session,
    email: str,
    password: str,
    username: str = "admin",
    full_name: str = "Controller of Examinations"
) -> User:
    """
    Safely create or update an administrator account without hardcoding credentials in source code.
    """
    existing_user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if existing_user:
        # Never reset hashed_password on startup
        existing_user.role = "ROOT"
        existing_user.full_name = full_name
        existing_user.is_active = True
        db.commit()
        db.refresh(existing_user)
        return existing_user

    admin_user = User(
        email=email,
        username=username,
        hashed_password=get_password_hash(password),
        role="ROOT",
        full_name=full_name,
        is_active=True
    )
    db.add(admin_user)
    db.commit()
    db.refresh(admin_user)
    return admin_user


def init_db(db: Session, force: bool = False) -> None:
    """
    Initialize the GKCE Exam Cell database schema and standard institutional departments.
    Zero fake data (no mock students, no mock exams, no mock invigilators) is seeded into production.
    """
    # 1. Create tables if they do not exist
    Base.metadata.create_all(bind=engine)

    # 1b. Schema migrations and idempotent index creation for existing databases
    from sqlalchemy import inspect, text

    index_statements = [
        ("students", "CREATE INDEX IF NOT EXISTS ix_students_email ON students (email)"),
        ("students", "CREATE INDEX IF NOT EXISTS ix_student_dept_sem ON students (department_id, semester)"),
        ("invigilators", "CREATE INDEX IF NOT EXISTS ix_invigilators_email ON invigilators (email)"),
        ("invigilator_allocations", "CREATE INDEX IF NOT EXISTS ix_invig_alloc_room_exam ON invigilator_allocations (room_id, exam_id)"),
        ("invigilator_allocations", "CREATE INDEX IF NOT EXISTS ix_invig_alloc_invig_exam ON invigilator_allocations (invigilator_id, exam_id)"),
    ]

    if engine.dialect.name == "postgresql":
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE exams ADD COLUMN IF NOT EXISTS arrangement_direction VARCHAR(50) DEFAULT 'COLUMN_WISE'"))
            conn.execute(text("ALTER TABLE analysis_reports ADD COLUMN IF NOT EXISTS seating_grid TEXT DEFAULT '[]'"))
            for _, ddl in index_statements:
                conn.execute(text(ddl))
    else:
        inspector = inspect(engine)
        existing_tables = set(inspector.get_table_names())
        if "exams" in existing_tables:
            exam_cols = [c["name"] for c in inspector.get_columns("exams")]
            if "arrangement_direction" not in exam_cols:
                with engine.begin() as conn:
                    conn.execute(text("ALTER TABLE exams ADD COLUMN arrangement_direction VARCHAR(50) DEFAULT 'COLUMN_WISE'"))
        if "analysis_reports" in existing_tables:
            ar_cols = [c["name"] for c in inspector.get_columns("analysis_reports")]
            if "seating_grid" not in ar_cols:
                with engine.begin() as conn:
                    conn.execute(text("ALTER TABLE analysis_reports ADD COLUMN seating_grid TEXT DEFAULT '[]'"))
        with engine.begin() as conn:
            for tbl_name, ddl in index_statements:
                if tbl_name in existing_tables:
                    conn.execute(text(ddl))

    # 2. Ensure standard institutional departments exist (single round-trip)
    existing_codes = set(db.execute(select(Department.code)).scalars().all())
    missing_depts = [
        Department(code=code, name=name)
        for code, name in STANDARD_DEPARTMENTS
        if code not in existing_codes
    ]
    if missing_depts:
        db.add_all(missing_depts)
        db.commit()

    # 3. Ensure root administrator exists without ever falling back to hardcoded passwords
    existing_root = db.execute(select(User).where(User.role == "ROOT")).scalars().first()
    admin_email = (settings.INITIAL_ADMIN_EMAIL or "").strip() or "root@gkce.edu.in"
    admin_pw = (settings.INITIAL_ADMIN_PASSWORD or "").strip()

    if existing_root:
        if settings.INITIAL_ADMIN_EMAIL and existing_root.email == admin_email:
            existing_root.is_active = True
            db.commit()
        logger.info("[SECURITY] Existing Root administrator verified.")
        return

    if not admin_pw:
        if (settings.ENVIRONMENT or "development").strip().lower() == "production":
            raise RuntimeError(
                "No ROOT administrator exists and INITIAL_ADMIN_PASSWORD / ROOT_ADMIN_PASSWORD is not configured."
            )
        admin_pw = generate_temp_password(16)
        logger.warning(
            "[SECURITY] No ROOT admin existed and INITIAL_ADMIN_PASSWORD was unset; "
            "generated random bootstrap password for %s (set ROOT_ADMIN_PASSWORD env var to specify).",
            admin_email,
        )

    create_admin_user(
        db=db,
        email=admin_email,
        password=admin_pw,
        username="root",
        full_name="Root Administrator"
    )
    logger.info("[SECURITY] Root administrator configured for %s.", admin_email)
