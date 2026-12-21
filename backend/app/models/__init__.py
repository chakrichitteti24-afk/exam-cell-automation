from app.db.base import Base
from app.models.user import User, RevokedToken, UserTokenInvalidation
from app.models.academic import Department, Student, Invigilator
from app.models.infrastructure import Room, Bench, Seat
from app.models.exam import Exam, ExamStudent
from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord
from app.models.push_subscription import PushSubscription
from app.models.notification import Notification
from app.models.analysis import AnalysisReport

__all__ = [
    "Base",
    "User",
    "RevokedToken",
    "UserTokenInvalidation",
    "Department",
    "Student",
    "Invigilator",
    "Room",
    "Bench",
    "Seat",
    "Exam",
    "ExamStudent",
    "StudentAllocation",
    "InvigilatorAllocation",
    "AttendanceRecord",
    "PushSubscription",
    "Notification",
    "AnalysisReport",
]
