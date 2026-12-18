from typing import List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field
from app.schemas.seating import RoomRosterAssignment


class ExamBase(BaseModel):
    subject_code: str = Field(..., min_length=1, max_length=50)
    subject_name: str = Field(..., min_length=1, max_length=255)
    exam_date: str = Field(..., min_length=4, max_length=50)
    start_time: str = Field("10:00 AM", min_length=1, max_length=50)
    end_time: str = Field("01:00 PM", min_length=1, max_length=50)
    session: str = Field("Morning (FN)", min_length=1, max_length=50)
    academic_year: str = Field("2026-2027", min_length=4, max_length=50)
    semester: int = Field(5, ge=1, le=8)
    exam_type: str = "MID"  # MID (2 students/bench) or SEM (1 student/bench)
    exam_subdivision: str = "MID_1"
    status: str = "SCHEDULED"

class ExamCreate(ExamBase):
    exam_type: Literal["MID", "SEM"] = "MID"
    exam_subdivision: Literal["MID_1", "MID_2", "REGULAR", "SUPPLEMENTARY"] = "MID_1"
    status: Literal["SCHEDULED", "ACTIVE", "COMPLETED"] = "SCHEDULED"
    eligible_department_ids: Optional[List[int]] = []
    department_codes: Optional[List[str]] = None
    auto_enroll: Optional[bool] = None
    student_roll_numbers: Optional[List[str]] = None


class ExamEnrolledStudentResponse(BaseModel):
    student_id: int
    roll_number: str
    name: str
    department_id: int
    department_code: str
    semester: int
    section: str
    academic_year: str
    email: str


class ExamEnrollmentUpdateRequest(BaseModel):
    roll_numbers: List[str] = Field(default_factory=list)
    replace: bool = False


class ExamEnrollmentUpdateSummary(BaseModel):
    exam_id: int
    enrolled_count: int
    added_count: int
    removed_count: int = 0
    already_enrolled_count: int = 0
    not_found_roll_numbers: List[str] = []

class ExamResponse(ExamBase):
    id: int
    enrolled_students_count: int = 0
    allocated_students_count: int = 0

    model_config = ConfigDict(from_attributes=True)

class ExamLaunchRequest(BaseModel):
    exam_id: Optional[int] = None
    exam_ids: Optional[List[int]] = None
    room_ids: Optional[List[int]] = None
    department_codes: Optional[List[str]] = None
    sections: Optional[List[str]] = None
    exam_type: Optional[str] = None # MID or SEM (overrides exam setting if provided)
    exam_subdivision: Optional[str] = None # MID_1, MID_2, REGULAR, SUPPLEMENTARY
    strategy: Optional[str] = "MULTI_BRANCH_MIXING"
    arrangement_direction: Optional[str] = "COLUMN_WISE"
    auto_assign_invigilators: Optional[bool] = True
    invigilator_id: Optional[int] = None
    shuffle_students: Optional[bool] = False
    room_assignments: Optional[List[RoomRosterAssignment]] = None
    copy_seating_from_exam_ids: Optional[List[int]] = None

class DutyRosterItem(BaseModel):
    room_id: int
    room_number: str
    block: str
    invigilator_id: int
    invigilator_name: str
    faculty_id: str
    department_code: str
    total_candidates: int = 0
    is_alternative_fallback: bool = False

class ExamLaunchResponse(BaseModel):
    message: str
    status: str
    launched_exams: List[ExamResponse]
    total_students_allocated: int
    rooms_utilized: int
    branch_mixing_compliance_percent: float
    duty_roster: List[DutyRosterItem]


class ExamImportSummary(BaseModel):
    total_records: int
    imported_count: int
    skipped_count: int
    errors: List[str] = []
    total_errors: int = 0
    exams: List[ExamResponse] = []
    auto_allocated_exams_count: int = 0
    total_students_allocated: int = 0
    rooms_utilized: int = 0
    invigilators_assigned: int = 0
    allocation_warnings: List[str] = []

