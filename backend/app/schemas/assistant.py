from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class ChatMessageInput(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AssistantChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    history: List[ChatMessageInput] = Field(default_factory=list)
    pending_action_id: Optional[str] = None


class AssistantActionPreview(BaseModel):
    proposal_id: str
    action_type: str
    title: str
    summary: str
    details: Dict[str, Any] = Field(default_factory=dict)
    warnings: List[str] = Field(default_factory=list)
    conflicts: List[str] = Field(default_factory=list)
    can_confirm: bool = True
    status: str = "PENDING"


class AssistantDataSection(BaseModel):
    kind: Literal["table", "key_value", "alert"] = "table"
    title: str
    columns: Optional[List[str]] = None
    rows: Optional[List[Dict[str, Any]]] = None
    items: Optional[List[Dict[str, str]]] = None


class AssistantChatResponse(BaseModel):
    reply: str
    intent: str
    engine_mode: str = "DETERMINISTIC_NLU"
    sections: List[AssistantDataSection] = Field(default_factory=list)
    pending_action: Optional[AssistantActionPreview] = None
    action_executed: bool = False
    execution_result: Optional[Dict[str, Any]] = None
    suggested_commands: List[str] = Field(default_factory=list)


class AssistantConfirmRequest(BaseModel):
    proposal_id: str
    confirm: bool = True


class AssistantHealthResponse(BaseModel):
    available: bool = True
    engine_mode: str
    llm_configured: bool
    llm_provider: Optional[str] = None
    capabilities: List[str] = Field(default_factory=list)


class AuditLogResponse(BaseModel):
    id: int
    actor_identifier: str
    actor_role: str
    source: str
    action: str
    target_type: Optional[str] = None
    target_id: Optional[str] = None
    details: Dict[str, Any] = Field(default_factory=dict)
    status: str
    created_at: datetime
