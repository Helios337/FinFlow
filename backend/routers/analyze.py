from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..deps import WORKSPACE_COOKIE, current_workspace
from ..schemas import AnalyzeRequest, AnalyzeResult, ReconcileRequest, ReconcileResult
from ..services import analysis

router = APIRouter(tags=["analyze"])

COOKIE_DAYS = 30


Workspace = Annotated[str | None, Depends(current_workspace)]


def _remember(workspace: str, request: Request, response: Response) -> None:
    response.set_cookie(
        WORKSPACE_COOKIE,
        workspace,
        max_age=COOKIE_DAYS * 86_400,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
    )


@router.post("/analyze", response_model=AnalyzeResult)
def analyze(body: AnalyzeRequest, request: Request, response: Response, workspace: Workspace):
    """Check the submitted payments. The results replace this browser's earlier ones."""
    try:
        payments = analysis.parse(body.data)
    except analysis.InputError as exc:
        raise HTTPException(422, str(exc)) from exc
    workspace, findings = analysis.run(payments, workspace)
    _remember(workspace, request, response)
    return {"payments": len(payments), "findings": findings}


@router.post("/reconcile", response_model=ReconcileResult)
def reconcile(body: ReconcileRequest, request: Request, response: Response, workspace: Workspace):
    """Match invoices to payments and bank debits. The results replace this browser's
    earlier reconciliation."""
    try:
        frames = analysis.parse_ledger(**body.model_dump())
    except analysis.InputError as exc:
        raise HTTPException(422, str(exc)) from exc
    workspace, counts = analysis.run_ledger(frames, workspace)
    _remember(workspace, request, response)
    return counts
