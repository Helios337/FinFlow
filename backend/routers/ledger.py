from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException

from ..pagination import PageParams, page_params
from ..schemas import Severity
from ..services import ledger

router = APIRouter(prefix="/ledger", tags=["ERP ledger (synthetic)"])


@router.get("/metrics")
def metrics():
    return ledger.metrics()


@router.get("/reconciliation/summary")
def reconciliation_summary():
    return ledger.reconciliation_summary()


@router.get("/reconciliation")
def reconciliation(
    page: Annotated[PageParams, Depends(page_params)],
    status: str | None = None,
    q: str | None = None,
    sort: str | None = None,
):
    return ledger.list_reconciliation(page, status, q, sort)


@router.get("/controls/summary")
def controls_summary():
    return ledger.controls_summary()


@router.get("/controls")
def controls(
    page: Annotated[PageParams, Depends(page_params)],
    rule_id: str | None = None,
    severity: Severity | None = None,
    q: str | None = None,
):
    return ledger.list_controls(page, rule_id, severity, q)


@router.get("/anomalies/summary")
def anomalies_summary():
    return ledger.anomalies_summary()


@router.get("/anomalies")
def anomalies(
    page: Annotated[PageParams, Depends(page_params)],
    severity: Severity | None = None,
    anomaly_type: str | None = None,
    q: str | None = None,
    sort: str | None = None,
):
    return ledger.list_anomalies(page, severity, anomaly_type, q, sort)


@router.get("/vendors")
def vendors(
    page: Annotated[PageParams, Depends(page_params)],
    q: str | None = None,
    category: str | None = None,
    sort: str | None = None,
):
    return ledger.list_vendors(page, q, category, sort)


@router.get("/vendors/{vendor_id}")
def vendor(vendor_id: str):
    result = ledger.vendor_detail(vendor_id)
    if result is None:
        raise HTTPException(404, "Vendor not found.")
    return result
