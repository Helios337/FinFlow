from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import workflow
from ..deps import current_actor, optional_actor
from ..pagination import PageParams, page_params
from ..schemas import (
    AssignRequest,
    BulkAssignRequest,
    BulkResult,
    BulkTransitionRequest,
    CaseDetail,
    CaseRow,
    CaseSource,
    CaseStatus,
    CommentRequest,
    Page,
    Severity,
    TransitionRequest,
    User,
)
from ..services import cases
from ..workflow import Actor

router = APIRouter(tags=["cases"])


@router.get("/users", response_model=list[User])
def users():
    return cases.list_users()


@router.get("/workflow")
def workflow_meta():
    return {
        "statuses": workflow.STATUSES,
        "resolution_codes": workflow.RESOLUTION_CODES,
        "dismiss_codes": sorted(workflow.DISMISS_CODES),
        "actions": {
            a.name: {
                "label": a.label,
                "needs_note": a.needs_note,
                "needs_resolution": a.needs_resolution,
                "to_status": a.to_status,
            }
            for a in workflow.ACTIONS.values()
        },
    }


@router.get("/cases", response_model=Page[CaseRow])
def list_cases(
    page: Annotated[PageParams, Depends(page_params)],
    actor: Annotated[Actor | None, Depends(optional_actor)],
    status: Annotated[list[CaseStatus] | None, Query()] = None,
    source: CaseSource | None = None,
    severity: Severity | None = None,
    assignee: str | None = Query(None, description="'me', 'unassigned' or a user id"),
    overdue: bool | None = None,
    q: str | None = None,
    sort: str | None = None,
):
    if (
        assignee is not None
        and assignee not in ("me", "unassigned")
        and not (
            assignee.isascii()
            and assignee.isdecimal()
            and len(assignee) <= 10
            and int(assignee) <= 2_147_483_647
        )
    ):
        raise HTTPException(
            status_code=422,
            detail="Invalid assignee filter. Use 'me', 'unassigned', or a numeric user ID.",
        )
    if assignee == "me" and actor is None:
        raise HTTPException(401, "Select a user (X-User-Id header) to list your own cases.")
    return cases.list_cases(
        page,
        status=status,
        source=source,
        severity=severity,
        assignee=assignee,
        overdue=overdue,
        q=q,
        sort=sort,
        actor=actor,
    )


@router.get("/cases/stats")
def case_stats(actor: Annotated[Actor | None, Depends(optional_actor)]):
    return cases.stats(actor.id if actor else None)


@router.get("/cases/{case_id}", response_model=CaseDetail)
def get_case(case_id: int, actor: Annotated[Actor | None, Depends(optional_actor)]):
    case = cases.get_case(case_id, actor)
    if case is None:
        raise HTTPException(404, "Case not found.")
    return case


@router.post("/cases/transition", response_model=BulkResult)
def transition_many(body: BulkTransitionRequest, actor: Annotated[Actor, Depends(current_actor)]):
    return cases.transition_many(body.cases, actor, body.action, body.note, body.resolution_code)


@router.post("/cases/assign", response_model=BulkResult)
def assign_many(body: BulkAssignRequest, actor: Annotated[Actor, Depends(current_actor)]):
    return cases.assign_many(body.cases, actor, body.assignee_id)


@router.post("/cases/{case_id}/transition", response_model=CaseDetail)
def transition(
    case_id: int, body: TransitionRequest, actor: Annotated[Actor, Depends(current_actor)]
):
    cases.transition(case_id, actor, body.action, body.note, body.resolution_code, body.version)
    return cases.get_case(case_id, actor)


@router.post("/cases/{case_id}/assign", response_model=CaseDetail)
def assign(case_id: int, body: AssignRequest, actor: Annotated[Actor, Depends(current_actor)]):
    cases.assign(case_id, actor, body.assignee_id, body.version)
    return cases.get_case(case_id, actor)


@router.post("/cases/{case_id}/comments", response_model=CaseDetail)
def add_comment(
    case_id: int, body: CommentRequest, actor: Annotated[Actor, Depends(current_actor)]
):
    cases.comment(case_id, actor, body.body)
    return cases.get_case(case_id, actor)
