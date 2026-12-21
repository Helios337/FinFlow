from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import workflow
from ..deps import current_actor, optional_actor
from ..pagination import PageParams, page_params
from ..schemas import (
    AssignRequest,
    Case,
    CaseDetail,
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


@router.get("/cases", response_model=Page[Case])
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
    return cases.list_cases(
        page,
        status=status,
        source=source,
        severity=severity,
        assignee=assignee,
        overdue=overdue,
        q=q,
        sort=sort,
        actor_id=actor.id if actor else None,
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
