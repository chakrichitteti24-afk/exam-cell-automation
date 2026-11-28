import json
from typing import List
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require_role
from app.db.session import get_db
from app.models.assistant import AuditLog
from app.models.user import User
from app.schemas.assistant import (
    AssistantChatRequest,
    AssistantChatResponse,
    AssistantConfirmRequest,
    AssistantHealthResponse,
    AuditLogResponse,
)
from app.services.chatbot_service import ExamCellChatbotService

router = APIRouter()


@router.get("/health", response_model=AssistantHealthResponse)
def get_assistant_health(
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Report AI Assistant availability and active NLU/LLM mode.
    Strictly restricted to ROOT Exam Administration.
    """
    return ExamCellChatbotService.get_health()


@router.post("/chat", response_model=AssistantChatResponse)
def chat_with_assistant(
    payload: AssistantChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Process natural-language Exam Administration queries and action previews.
    Strictly restricted to ROOT Exam Administration.
    """
    service = ExamCellChatbotService(db)
    return service.handle_chat(payload, current_user)


@router.post("/confirm", response_model=AssistantChatResponse)
def confirm_assistant_action(
    payload: AssistantConfirmRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Confirm or cancel a pending allocation or invigilator management proposal.
    Strictly restricted to ROOT Exam Administration.
    """
    service = ExamCellChatbotService(db)
    return service.confirm_action(payload, current_user)


@router.get("/audit-logs", response_model=List[AuditLogResponse])
def list_assistant_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Inspect persistent audit logs recorded for Exam Administration assistant actions.
    Strictly restricted to ROOT Exam Administration.
    """
    logs = (
        db.execute(select(AuditLog).order_by(AuditLog.id.desc()).limit(limit))
        .scalars()
        .all()
    )
    results: List[AuditLogResponse] = []
    for entry in logs:
        try:
            details = json.loads(entry.details_json or "{}")
        except Exception:
            details = {}
        results.append(
            AuditLogResponse(
                id=entry.id,
                actor_identifier=entry.actor_identifier,
                actor_role=entry.actor_role,
                source=entry.source,
                action=entry.action,
                target_type=entry.target_type,
                target_id=entry.target_id,
                details=details,
                status=entry.status,
                created_at=entry.created_at,
            )
        )
    return results
