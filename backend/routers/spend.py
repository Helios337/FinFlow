from __future__ import annotations

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from ..pagination import PageParams, page_params
from ..schemas import Severity
from ..services import spend

router = APIRouter(prefix="/spend", tags=["spend audit (real data)"])


@router.get("/summary")
def summary():
    return spend.summary()


@router.get("/departments")
def departments():
    return spend.departments()


@router.get("/payments")
def payments(
    page: Annotated[PageParams, Depends(page_params)],
    q: str | None = None,
    department: str | None = None,
    vendor_key: str | None = None,
    date_from: dt.date | None = None,
    date_to: dt.date | None = None,
    min_amount: float | None = None,
    direct_voucher: bool | None = None,
    sort: str | None = None,
):
    return spend.list_payments(
        page, q, department, vendor_key, date_from, date_to, min_amount, direct_voucher, sort
    )


@router.get("/findings")
def findings(
    page: Annotated[PageParams, Depends(page_params)],
    rule_id: Annotated[str | None, Query(pattern=r"^SA[1-6]$")] = None,
    severity: Severity | None = None,
    q: str | None = None,
    sort: str | None = None,
):
    return spend.list_findings(page, rule_id, severity, q, sort)


@router.get("/findings/{finding_key}")
def finding(finding_key: str):
    result = spend.finding_detail(finding_key)
    if result is None:
        raise HTTPException(404, "Finding not found.")
    return result


@router.get("/vendors/{vendor_key}")
def vendor(vendor_key: str):
    result = spend.vendor_profile(vendor_key)
    if result is None:
        raise HTTPException(404, "Vendor not found.")
    return result
