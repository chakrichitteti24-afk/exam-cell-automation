from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import String, Integer, DateTime, Text, Index
from sqlalchemy.orm import Mapped, mapped_column
from app.db.base import Base


class AnalysisReport(Base):
    __tablename__ = "analysis_reports"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    exam_type: Mapped[str] = mapped_column(String(20), nullable=False, index=True)  # MID or SEM
    exam_subdivision: Mapped[str] = mapped_column(String(30), default="REGULAR")
    exam_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    subject_code: Mapped[str] = mapped_column(String(50), nullable=False)
    subject_name: Mapped[str] = mapped_column(String(255), nullable=False)
    exam_date: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    session: Mapped[str] = mapped_column(String(50), nullable=False)  # Morning (FN) / Afternoon (AN)
    start_time: Mapped[str] = mapped_column(String(50), default="10:00 AM")
    end_time: Mapped[str] = mapped_column(String(50), default="01:00 PM")
    room_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    room_number: Mapped[str] = mapped_column(String(50), nullable=False)
    block: Mapped[str] = mapped_column(String(100), default="Main Block")
    student_count: Mapped[int] = mapped_column(Integer, default=0)
    invigilator_name: Mapped[str] = mapped_column(String(255), default="Unassigned")
    invigilator_faculty_id: Mapped[str] = mapped_column(String(50), default="")
    department_breakdown: Mapped[str] = mapped_column(Text, default="{}")
    roll_ranges: Mapped[str] = mapped_column(Text, default="[]")
    seating_grid: Mapped[str] = mapped_column(Text, default="[]")
    reset_reason: Mapped[str] = mapped_column(String(50), default="ALLOCATED")
    archived_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc), index=True
    )

    __table_args__ = (
        Index("ix_analysis_type_date", "exam_type", "exam_date"),
        Index("ix_analysis_exam_room", "exam_id", "room_id"),
    )
