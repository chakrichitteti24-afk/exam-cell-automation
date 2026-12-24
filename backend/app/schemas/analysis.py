from datetime import datetime
from typing import Dict, List, Optional
from pydantic import BaseModel, ConfigDict


class AnalysisReportResponse(BaseModel):
    id: int
    exam_type: str
    exam_subdivision: str
    exam_id: Optional[int] = None
    subject_code: str
    subject_name: str
    exam_date: str
    session: str
    start_time: str
    end_time: str
    room_id: int
    room_number: str
    block: str
    student_count: int
    invigilator_name: str
    invigilator_faculty_id: str
    department_breakdown: Dict[str, int] = {}
    roll_ranges: List[str] = []
    seating_grid: List[dict] = []
    reset_reason: str
    archived_at: datetime

    model_config = ConfigDict(from_attributes=True)
