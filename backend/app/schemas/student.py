from typing import Optional, List
from pydantic import BaseModel, ConfigDict, Field


class StudentBase(BaseModel):
    roll_number: str = Field(..., min_length=1, max_length=50)
    name: str = Field(..., min_length=1, max_length=255)
    department_id: int = Field(..., gt=0)
    semester: int = Field(5, ge=1, le=8)
    section: str = Field("A", min_length=1, max_length=10)
    academic_year: str = Field("2026-2027", min_length=4, max_length=50)
    email: str = Field(..., min_length=3, max_length=255)
    phone: Optional[str] = Field(None, max_length=50)


class StudentCreate(StudentBase):
    password: Optional[str] = Field(None, max_length=72)


class StudentUpdate(BaseModel):
    roll_number: Optional[str] = Field(None, min_length=1, max_length=50)
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    department_id: Optional[int] = Field(None, gt=0)
    department_code: Optional[str] = Field(None, min_length=1, max_length=50)
    semester: Optional[int] = Field(None, ge=1, le=8)
    section: Optional[str] = Field(None, min_length=1, max_length=10)
    academic_year: Optional[str] = Field(None, min_length=4, max_length=50)
    email: Optional[str] = Field(None, min_length=3, max_length=255)
    phone: Optional[str] = Field(None, max_length=50)


class StudentResponse(StudentBase):
    id: int
    user_id: Optional[int] = None
    department_code: Optional[str] = None
    temp_password: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class ImportedCredential(BaseModel):
    roll_number: str
    email: str
    temp_password: str


class StudentCredentialsExportRequest(BaseModel):
    credentials: List[ImportedCredential] = Field(..., min_length=1, max_length=5000)


class StudentImportSummary(BaseModel):
    total_records: int
    imported_count: int
    skipped_count: int
    errors: list[str] = []
    total_errors: int = 0
    credentials: List[ImportedCredential] = []


class DepartmentResponse(BaseModel):
    id: int
    code: str
    name: str

    model_config = ConfigDict(from_attributes=True)
