"""Real public payments (City of Chicago, USD) and spend-audit findings."""

from __future__ import annotations

from .. import db
from ..pagination import PageParams, Where, order_clause, paginate

# Payments flagged as placeholder amounts (SA6) are excluded from spend
# totals: one $99,999,999 sentinel would otherwise inflate a year by $100M.
CLEAN = "p.payment_id NOT IN (SELECT unnest(payment_ids) FROM audit_findings WHERE rule_id = 'SA6')"

RULE_LABELS = {
    "SA1": "Exact duplicate payment",
    "SA2": "Near-duplicate payment",
    "SA3": "Split payment",
    "SA4": "Vendor amount outlier",
    "SA5": "Unmatched reversal",
    "SA6": "Placeholder amount",
}


def summary() -> dict:
    totals = db.fetch_one(
        "SELECT COUNT(*) AS payments, COALESCE(SUM(amount) FILTER (WHERE " + CLEAN + "), 0) "
        "AS total_spend, COUNT(DISTINCT vendor_key) AS vendors, "
        "COUNT(DISTINCT department_name) AS departments, "
        "COALESCE(SUM(amount) FILTER (WHERE is_direct_voucher AND " + CLEAN + "), 0) "
        "AS direct_voucher_spend, MIN(check_date) AS first_date, MAX(check_date) AS last_date, "
        "MAX(loaded_at) AS loaded_at, "
        "COALESCE(SUM(amount) FILTER (WHERE NOT (" + CLEAN + ")), 0) AS excluded_placeholder "
        "FROM public_payments p"
    )
    findings = db.fetch_all(
        "SELECT rule_id, rule_name, COUNT(*) AS count, "
        "COUNT(*) FILTER (WHERE severity = 'HIGH') AS high, "
        "COUNT(*) FILTER (WHERE severity = 'MEDIUM') AS medium, "
        "COUNT(*) FILTER (WHERE severity = 'LOW') AS low, "
        "COALESCE(SUM(exposure), 0) AS exposure "
        "FROM audit_findings GROUP BY rule_id, rule_name ORDER BY rule_id"
    )
    totals["findings"] = findings
    totals["total_findings"] = sum(f["count"] for f in findings)
    # Value behind every finding (includes outliers and data-quality items,
    # which are amounts to verify, not losses).
    totals["total_exposure"] = sum(f["exposure"] for f in findings)
    # Recoverable-overpayment estimate: duplicates only (SA1 + SA2).
    totals["duplicate_exposure"] = sum(
        f["exposure"] for f in findings if f["rule_id"] in ("SA1", "SA2")
    )
    totals["monthly"] = db.fetch_all(
        "SELECT to_char(date_trunc('month', check_date), 'YYYY-MM') AS month, "
        "SUM(amount) AS amount, COUNT(*) AS payments, "
        "SUM(amount) FILTER (WHERE is_direct_voucher) AS direct_voucher "
        f"FROM public_payments p WHERE {CLEAN} GROUP BY 1 ORDER BY 1"
    )
    totals["top_departments"] = db.fetch_all(
        "SELECT department_name AS name, SUM(amount) AS amount, COUNT(*) AS payments "
        f"FROM public_payments p WHERE department_name IS NOT NULL AND {CLEAN} "
        "GROUP BY 1 ORDER BY amount DESC LIMIT 10"
    )
    totals["top_vendors"] = db.fetch_all(
        "SELECT vendor_key, MIN(vendor_name) AS name, SUM(amount) AS amount, COUNT(*) AS payments "
        f"FROM public_payments p WHERE {CLEAN} GROUP BY vendor_key ORDER BY amount DESC LIMIT 10"
    )
    return totals


PAYMENT_SORT = {
    "amount": "p.amount",
    "check_date": "p.check_date",
    "vendor": "p.vendor_name",
}


def list_payments(
    page: PageParams,
    q=None,
    department=None,
    vendor_key=None,
    date_from=None,
    date_to=None,
    min_amount=None,
    direct_voucher: bool | None = None,
    sort=None,
) -> dict:
    where = (
        Where()
        .eq("p.department_name", department, "department")
        .eq("p.vendor_key", vendor_key)
        .search(["p.vendor_name", "p.voucher_number", "p.contract_number"], q)
    )
    if date_from:
        where.add("p.check_date >= :date_from", date_from=date_from)
    if date_to:
        where.add("p.check_date <= :date_to", date_to=date_to)
    if min_amount is not None:
        where.add("p.amount >= :min_amount", min_amount=min_amount)
    if direct_voucher is not None:
        where.add("p.is_direct_voucher = :dv", dv=direct_voucher)
    return paginate(
        "p.payment_id, p.voucher_number, p.amount, p.check_date, p.department_name, "
        "p.contract_number, p.is_direct_voucher, p.vendor_name, p.vendor_key, p.currency",
        "public_payments p",
        where,
        order_clause(sort, PAYMENT_SORT, "p.check_date DESC, p.amount DESC"),
        page,
    )


FINDING_SORT = {
    "exposure": "f.exposure",
    "first_date": "f.first_date",
    "payment_count": "f.payment_count",
    "vendor": "f.vendor_name",
}
FINDING_FROM = (
    "audit_findings f LEFT JOIN exception_cases c ON c.finding_key = 'SPEND:' || f.finding_key"
)
FINDING_COLUMNS = (
    "f.id, f.finding_key, f.rule_id, f.rule_name, f.severity, f.vendor_name, f.vendor_key, "
    "f.department_name, f.contract_number, f.exposure, f.currency, f.payment_count, "
    "f.first_date, f.last_date, f.reason, f.recommended_action, c.id AS case_id, "
    "c.status AS case_status"
)


def list_findings(page: PageParams, rule_id=None, severity=None, q=None, sort=None) -> dict:
    where = (
        Where()
        .eq("f.rule_id", rule_id)
        .eq("f.severity", severity)
        .search(["f.vendor_name", "f.department_name", "f.contract_number"], q)
    )
    return paginate(
        FINDING_COLUMNS,
        FINDING_FROM,
        where,
        order_clause(sort, FINDING_SORT, "f.exposure DESC"),
        page,
    )


def finding_payments(finding_key: str) -> list[dict]:
    return db.fetch_all(
        "SELECT p.payment_id, p.voucher_number, p.amount, p.check_date, p.department_name, "
        "p.contract_number, p.is_direct_voucher, p.vendor_name FROM audit_findings f "
        "JOIN public_payments p ON p.payment_id = ANY(f.payment_ids) "
        "WHERE f.finding_key = :k ORDER BY p.check_date, p.voucher_number",
        {"k": finding_key},
    )


def finding_detail(finding_key: str) -> dict | None:
    finding = db.fetch_one(
        f"SELECT {FINDING_COLUMNS} FROM {FINDING_FROM} WHERE f.finding_key = :k",
        {"k": finding_key},
    )
    if finding:
        finding["payments"] = finding_payments(finding_key)
    return finding


def vendor_profile(vendor_key: str) -> dict | None:
    profile = db.fetch_one(
        "SELECT vendor_key, MIN(vendor_name) AS name, "
        "ARRAY_AGG(DISTINCT vendor_name) AS name_variants, COUNT(*) AS payments, "
        "SUM(amount) AS total, AVG(amount) AS average, "
        "PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY amount) AS median, "
        "MIN(check_date) AS first_date, MAX(check_date) AS last_date, "
        "COUNT(DISTINCT contract_number) FILTER (WHERE NOT is_direct_voucher) AS contracts, "
        "SUM(amount) FILTER (WHERE is_direct_voucher) AS direct_voucher_spend "
        "FROM public_payments WHERE vendor_key = :k GROUP BY vendor_key",
        {"k": vendor_key},
    )
    if not profile:
        return None
    profile["monthly"] = db.fetch_all(
        "SELECT to_char(date_trunc('month', check_date), 'YYYY-MM') AS month, "
        "SUM(amount) AS amount, COUNT(*) AS payments FROM public_payments "
        "WHERE vendor_key = :k GROUP BY 1 ORDER BY 1",
        {"k": vendor_key},
    )
    profile["departments"] = db.fetch_all(
        "SELECT COALESCE(department_name, 'Direct voucher (no department)') AS name, "
        "SUM(amount) AS amount, COUNT(*) AS payments FROM public_payments "
        "WHERE vendor_key = :k GROUP BY 1 ORDER BY amount DESC LIMIT 8",
        {"k": vendor_key},
    )
    profile["findings"] = db.fetch_all(
        f"SELECT {FINDING_COLUMNS} FROM {FINDING_FROM} WHERE f.vendor_key = :k "
        "ORDER BY f.exposure DESC LIMIT 50",
        {"k": vendor_key},
    )
    return profile


def departments() -> list[str]:
    rows = db.fetch_all(
        "SELECT DISTINCT department_name FROM public_payments "
        "WHERE department_name IS NOT NULL ORDER BY 1"
    )
    return [r["department_name"] for r in rows]
