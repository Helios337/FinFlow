"""Synthetic ERP ledger (INR): reconciliation, controls, anomalies, vendors."""

from __future__ import annotations

from .. import db
from ..pagination import PageParams, Where, order_clause, paginate

# Outstanding payable amount (INR) for a vendor invoice, given its
# reconciliation status. MATCHED / overpaid (AMOUNT_MISMATCH) -> 0;
# PARTIAL_PAYMENT -> residual balance (total - paid, FX-converted);
# everything else (unpaid, wrong currency or no bank confirmation)
# -> full invoice total. Matches python/finance_metrics.py and
# sql/finance_metrics.sql.
AP_OUTSTANDING_SQL = (
    "COALESCE(CASE WHEN r.status IN ('MATCHED','AMOUNT_MISMATCH') THEN 0 "
    "WHEN r.status = 'PARTIAL_PAYMENT' THEN GREATEST("
    "vi.total_inr - COALESCE(p.amount, 0) * "
    "(vi.total_inr / NULLIF(vi.total_amount, 0)), 0) "
    "ELSE vi.total_inr END, 0)"
)
AP_JOIN_SQL = (
    "v_vendor_invoices_inr vi "
    "LEFT JOIN reconciliation_results r ON r.invoice_id = vi.invoice_id "
    "LEFT JOIN (SELECT invoice_id, SUM(amount) AS amount FROM payments "
    "GROUP BY invoice_id) p ON p.invoice_id = vi.invoice_id"
)


def metrics() -> dict:
    payables = db.fetch_value(f"SELECT COALESCE(SUM({AP_OUTSTANDING_SQL}),0) FROM {AP_JOIN_SQL}")
    receivables = db.fetch_value(
        "SELECT COALESCE(SUM(total_amount * COALESCE(f.rate_to_inr,1)),0) "
        "FROM customer_invoices ci "
        "LEFT JOIN v_fx_inr f ON f.from_currency = ci.currency AND f.rate_date = ci.invoice_date "
        "WHERE ci.status <> 'Paid'"
    )
    outstanding = db.fetch_value(
        f"SELECT COUNT(*) FROM {AP_JOIN_SQL} WHERE {AP_OUTSTANDING_SQL} > 0"
    )
    rec = {
        r["status"]: r["c"]
        for r in db.fetch_all(
            "SELECT status, COUNT(*) AS c FROM reconciliation_results GROUP BY status"
        )
    }
    total = sum(rec.values())
    return {
        "total_payables_inr": float(payables or 0),
        "total_receivables_inr": float(receivables or 0),
        "outstanding_invoices": int(outstanding or 0),
        "matched": rec.get("MATCHED", 0),
        "mismatched": rec.get("AMOUNT_MISMATCH", 0) + rec.get("CURRENCY_MISMATCH", 0),
        "duplicates": rec.get("DUPLICATE", 0),
        "anomalies": int(db.fetch_value("SELECT COUNT(*) FROM anomalies") or 0),
        "control_violations": int(db.fetch_value("SELECT COUNT(*) FROM controls_violations") or 0),
        "match_rate_pct": round(100.0 * rec.get("MATCHED", 0) / max(1, total), 2),
    }


def reconciliation_summary() -> list[dict]:
    return db.fetch_all(
        "SELECT r.status, COUNT(*) AS count, COALESCE(SUM(vi.total_inr), 0) AS amount_inr "
        "FROM reconciliation_results r "
        "LEFT JOIN v_vendor_invoices_inr vi ON vi.invoice_id = r.invoice_id "
        "GROUP BY r.status ORDER BY count DESC"
    )


RECON_SORT = {
    "invoice_id": "r.invoice_id",
    "amount": "vi.total_inr",
    "amount_diff": "ABS(r.amount_diff)",
    "invoice_date": "vi.invoice_date",
    "vendor": "v.vendor_name",
}


def list_reconciliation(page: PageParams, status=None, q=None, sort=None) -> dict:
    where = (
        Where().eq("r.status", status).search(["r.invoice_id", "r.payment_id", "v.vendor_name"], q)
    )
    return paginate(
        "r.invoice_id, r.payment_id, r.bank_reference, r.status, r.confidence, r.amount_diff, "
        "r.currency_match, r.notes, vi.vendor_id, v.vendor_name, vi.invoice_date, vi.due_date, "
        "vi.currency, vi.total_amount, vi.total_inr",
        "reconciliation_results r "
        "LEFT JOIN v_vendor_invoices_inr vi ON vi.invoice_id = r.invoice_id "
        "LEFT JOIN vendors v ON v.vendor_id = vi.vendor_id",
        where,
        order_clause(sort, RECON_SORT, "r.invoice_id"),
        page,
    )


CONTROL_NAMES = {
    "C1": "Duplicate invoice",
    "C2": "Payment authorization",
    "C3": "Invoice vs PO",
    "C4": "Payment vs invoice",
    "C5": "Inventory identity",
    "C6": "Late payment",
    "C7": "Wrong counterparty",
    "C8": "Duplicate bank entry",
}


def controls_summary() -> list[dict]:
    rows = db.fetch_all(
        "SELECT rule_id, severity, COUNT(*) AS count FROM controls_violations "
        "GROUP BY rule_id, severity ORDER BY rule_id"
    )
    by_rule = {
        r: {"rule_id": r, "name": n, "count": 0, "severity": None} for r, n in CONTROL_NAMES.items()
    }
    for r in rows:
        entry = by_rule.setdefault(
            r["rule_id"], {"rule_id": r["rule_id"], "name": r["rule_id"], "count": 0}
        )
        entry["count"] += r["count"]
        entry["severity"] = r["severity"]
    return list(by_rule.values())


def list_controls(page: PageParams, rule_id=None, severity=None, q=None) -> dict:
    where = (
        Where()
        .eq("rule_id", rule_id)
        .eq("severity", severity)
        .search(["entity_id", "description"], q)
    )
    return paginate(
        "id, rule_id, entity_type, entity_id, severity, description, detected_at",
        "controls_violations",
        where,
        "rule_id, entity_id",
        page,
    )


ANOMALY_SORT = {"score": "score", "observed_value": "observed_value"}


def anomalies_summary() -> list[dict]:
    return db.fetch_all(
        "SELECT anomaly_type, severity, COUNT(*) AS count FROM anomalies "
        "GROUP BY anomaly_type, severity ORDER BY anomaly_type, severity"
    )


def list_anomalies(page: PageParams, severity=None, anomaly_type=None, q=None, sort=None) -> dict:
    where = (
        Where()
        .eq("severity", severity)
        .eq("anomaly_type", anomaly_type)
        .search(["transaction_id", "reason"], q)
    )
    return paginate(
        "id, transaction_id, source_table, anomaly_type, score, severity, reason, "
        "expected_value, observed_value, recommended_action",
        "anomalies",
        where,
        order_clause(sort, ANOMALY_SORT, "score DESC"),
        page,
    )


VENDOR_FROM = (
    "vendors v LEFT JOIN ("
    "  SELECT vi.vendor_id, COUNT(*) AS invoice_count, SUM(vi.total_inr) AS spend_inr, "
    f"        SUM({AP_OUTSTANDING_SQL}) AS outstanding_inr, "
    "         COUNT(*) FILTER (WHERE r.status NOT IN ('MATCHED')) AS exception_count "
    f"  FROM {AP_JOIN_SQL} GROUP BY vi.vendor_id"
    ") s ON s.vendor_id = v.vendor_id"
)
VENDOR_SORT = {
    "vendor_name": "v.vendor_name",
    "spend": "s.spend_inr",
    "outstanding": "s.outstanding_inr",
    "exceptions": "s.exception_count",
}


def list_vendors(page: PageParams, q=None, category=None, sort=None) -> dict:
    where = (
        Where()
        .eq("v.vendor_category", category, "category")
        .search(["v.vendor_id", "v.vendor_name", "v.country"], q)
    )
    return paginate(
        "v.*, COALESCE(s.invoice_count,0) AS invoice_count, COALESCE(s.spend_inr,0) AS spend_inr, "
        "COALESCE(s.outstanding_inr,0) AS outstanding_inr, "
        "COALESCE(s.exception_count,0) AS exception_count",
        VENDOR_FROM,
        where,
        order_clause(sort, VENDOR_SORT, "s.spend_inr DESC NULLS LAST"),
        page,
    )


def vendor_detail(vendor_id: str) -> dict | None:
    vendor = db.fetch_one(
        "SELECT v.*, COALESCE(s.invoice_count,0) AS invoice_count, "
        "COALESCE(s.spend_inr,0) AS spend_inr, COALESCE(s.outstanding_inr,0) AS outstanding_inr, "
        f"COALESCE(s.exception_count,0) AS exception_count FROM {VENDOR_FROM} "
        "WHERE v.vendor_id = :id",
        {"id": vendor_id},
    )
    if not vendor:
        return None
    vendor["monthly_spend"] = db.fetch_all(
        "SELECT to_char(date_trunc('month', invoice_date), 'YYYY-MM') AS month, "
        "SUM(total_inr) AS amount FROM v_vendor_invoices_inr WHERE vendor_id = :id "
        "GROUP BY 1 ORDER BY 1",
        {"id": vendor_id},
    )
    vendor["status_breakdown"] = db.fetch_all(
        "SELECT r.status, COUNT(*) AS count FROM reconciliation_results r "
        "JOIN vendor_invoices vi ON vi.invoice_id = r.invoice_id "
        "WHERE vi.vendor_id = :id GROUP BY r.status ORDER BY count DESC",
        {"id": vendor_id},
    )
    vendor["aging"] = db.fetch_all(
        "SELECT a.aging_bucket AS bucket, COUNT(*) AS count, "
        f"SUM({AP_OUTSTANDING_SQL}) AS amount "
        f"FROM {AP_JOIN_SQL} JOIN v_ap_aging a ON a.invoice_id = vi.invoice_id "
        f"WHERE vi.vendor_id = :id AND {AP_OUTSTANDING_SQL} > 0 GROUP BY 1",
        {"id": vendor_id},
    )
    vendor["recent_invoices"] = db.fetch_all(
        "SELECT vi.invoice_id, vi.invoice_date, vi.due_date, vi.currency, vi.total_amount, "
        "vi.total_inr, r.status AS recon_status FROM v_vendor_invoices_inr vi "
        "LEFT JOIN reconciliation_results r ON r.invoice_id = vi.invoice_id "
        "WHERE vi.vendor_id = :id ORDER BY vi.invoice_date DESC LIMIT 25",
        {"id": vendor_id},
    )
    vendor["open_cases"] = db.fetch_all(
        "SELECT c.id, c.title, c.severity, c.status FROM exception_cases c "
        "WHERE c.entity_name = :name AND c.source <> 'spend_audit' "
        "AND c.status IN ('open','in_review','pending_approval') ORDER BY c.severity, c.id LIMIT 20",
        {"name": vendor["vendor_name"]},
    )
    return vendor


def invoice_context(invoice_id: str) -> dict:
    return {
        "invoice": db.fetch_one(
            "SELECT vi.*, v.vendor_name FROM v_vendor_invoices_inr vi "
            "LEFT JOIN vendors v ON v.vendor_id = vi.vendor_id WHERE vi.invoice_id = :id",
            {"id": invoice_id},
        ),
        "reconciliation": db.fetch_one(
            "SELECT status, confidence, amount_diff, currency_match, notes, payment_id, "
            "bank_reference FROM reconciliation_results WHERE invoice_id = :id",
            {"id": invoice_id},
        ),
        "payments": db.fetch_all(
            "SELECT payment_id, payment_date, amount, currency, bank_reference, payment_method, "
            "approval_status FROM payments WHERE invoice_id = :id ORDER BY payment_date",
            {"id": invoice_id},
        ),
    }
