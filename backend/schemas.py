"""Pydantic request/response models."""

from __future__ import annotations

from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")

Severity = Literal["HIGH", "MEDIUM", "LOW"]
CaseStatus = Literal["open", "in_review", "pending_approval", "resolved", "dismissed"]
CaseSource = Literal["spend_audit", "reconciliation", "control", "anomaly"]


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


class User(BaseModel):
    id: int
    full_name: str
    email: str
    role: Literal["analyst", "approver", "admin"]
    open_cases: int | None = None


class Case(BaseModel):
    id: int
    case_number: str
    finding_key: str
    source: CaseSource
    source_ref: str
    category: str
    title: str
    description: str | None = None
    severity: Severity
    amount: float | None = None
    currency: str | None = None
    entity_name: str | None = None
    status: CaseStatus
    assignee_id: int | None = None
    assignee_name: str | None = None
    resolution_code: str | None = None
    resolution_note: str | None = None
    proposed_by: int | None = None
    proposed_by_name: str | None = None
    created_at: str
    updated_at: str
    due_at: str
    resolved_at: str | None = None
    version: int
    overdue: bool


class CaseEvent(BaseModel):
    id: int
    event_type: Literal["created", "assigned", "transition", "comment"]
    action: str | None = None
    from_status: str | None = None
    to_status: str | None = None
    comment: str | None = None
    payload: dict[str, Any] | None = None
    created_at: str
    actor_id: int | None = None
    actor_name: str | None = None
    actor_role: str | None = None


class CaseRow(Case):
    """A case in the queue, with what the acting user may do with it."""

    allowed_actions: list[str]
    can_assign: bool


class CaseDetail(CaseRow):
    events: list[CaseEvent]
    context: dict[str, Any]


class TransitionRequest(BaseModel):
    action: Literal["start", "propose", "approve", "reject", "dismiss", "reopen"]
    note: str | None = Field(default=None, max_length=5000)
    resolution_code: str | None = None
    version: int | None = Field(default=None, description="Expected case version (optimistic lock)")


class AssignRequest(BaseModel):
    assignee_id: int | None
    version: int | None = None


class CaseRef(BaseModel):
    id: int
    version: int = Field(description="Version the user was looking at (optimistic lock)")


class BulkTransitionRequest(BaseModel):
    """Propose, approve, reject and reopen are left out on purpose: each needs
    a person to look at that one case."""

    cases: list[CaseRef] = Field(min_length=1, max_length=200)
    action: Literal["start", "dismiss"]
    note: str | None = Field(default=None, max_length=5000)
    resolution_code: str | None = None


class BulkAssignRequest(BaseModel):
    cases: list[CaseRef] = Field(min_length=1, max_length=200)
    assignee_id: int | None


class BulkFailure(BaseModel):
    id: int
    case_number: str
    reason: str


class BulkResult(BaseModel):
    done: list[int]
    failed: list[BulkFailure]


class CommentRequest(BaseModel):
    body: str = Field(min_length=1, max_length=5000)


class AnalyzeRequest(BaseModel):
    data: str = Field(description="Payments as CSV or tab-separated text, with a header row")


class AnalyzeResult(BaseModel):
    payments: int
    findings: int


class ReconcileRequest(BaseModel):
    """Three tables, each as CSV or tab-separated text with a header row."""

    invoices: str
    payments: str
    bank_transactions: str


class ReconcileResult(BaseModel):
    invoices: int
    exceptions: int = Field(description="Invoices that are neither matched nor simply unpaid")
    unknown_payments: int = Field(description="Payments that name none of the invoices")


class AITurn(BaseModel):
    question: str = Field(max_length=500)
    answer: str = Field(max_length=4000)


class AIQuestion(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    history: list[AITurn] = Field(default=[], max_length=6)


class AIQuestionsLeft(BaseModel):
    limit: int
    left: int | None


class AIAnswer(BaseModel):
    question: str
    sql: str | None = None
    columns: list[str] = []
    rows: list[dict] = []
    explanation: str | None = None
    error: str | None = None
    mode: Literal["llm", "rule_based"] = "rule_based"
