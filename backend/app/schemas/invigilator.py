from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field


class InvigilatorBase(BaseModel):
    faculty_id: str = Field(..., min_length=1, max_length=50)
    name: str = Field(..., min_length=1, max_length=255)
    department_id: int = Field(..., gt=0)
    designation: str = Field("Assistant Professor", min_length=1, max_length=100)
    email: str = Field(..., min_length=3, max_length=255)
    phone: str = Field("+91 98765 43211", max_length=50)
    subjects_handled: Optional[str] = Field("", max_length=255)


class InvigilatorCreate(InvigilatorBase):
    email: Optional[str] = Field("", max_length=255)
    password: Optional[str] = Field(None, max_length=72)


class InvigilatorDutyRecord(BaseModel):
    exam_id: int
    subject_code: str
    subject_name: str
    exam_date: str
    session: str
    room_number: str
    block: str


class InvigilatorResponse(InvigilatorBase):
    id: int
    user_id: Optional[int] = None
    department_code: Optional[str] = None
    assigned_room: Optional[str] = None
    temp_password: Optional[str] = None
    total_duties: int = 0
    total_exams: int = 0
    duty_history: List[InvigilatorDutyRecord] = []

    model_config = ConfigDict(from_attributes=True)


class DutyAssignmentResponse(BaseModel):
    id: int
    exam_id: int
    subject_code: str
    subject_name: str
    exam_date: str
    time_slot: str
    room_id: int
    room_number: str
    block: str
    total_students: int
    present_count: int
    absent_count: int
    session: str = ""
    exam_type: str = "MID"
    exam_status: str = "ACTIVE"
    is_previous: bool = False


class DutyAssignRequest(BaseModel):
    invigilator_id: Optional[int] = None
    room_id: Optional[int] = None
    exam_id: Optional[int] = None
    auto_distribute: Optional[bool] = False
    selected_invigilator_ids: Optional[list[int]] = None
    selected_room_ids: Optional[list[int]] = None


class DutyAssignResult(BaseModel):
    message: str
    invigilator_id: Optional[int] = None
    invigilator_name: Optional[str] = None
    room_id: Optional[int] = None
    room_number: Optional[str] = None
    status: Optional[str] = "SUCCESS"
    assignments: Optional[list] = []
    shortage_count: Optional[int] = 0
    unassigned_rooms: Optional[list[str]] = []
    notified_count: int = 0


class InvigilatorImportedCredential(BaseModel):
    faculty_id: str
    email: str
    temp_password: str


class InvigilatorCredentialsExportRequest(BaseModel):
    credentials: List[InvigilatorImportedCredential] = Field(..., min_length=1, max_length=5000)


class InvigilatorImportSummary(BaseModel):
    total_records: int
    imported_count: int
    skipped_count: int
    errors: list[str] = []
    total_errors: int = 0
    credentials: List[InvigilatorImportedCredential] = []


