"""Open exception cases from pipeline findings.

Every source finding maps to at most one case through a stable finding_key,
so re-running the pipeline is idempotent: new findings open new cases and
existing cases keep their workflow state, assignee and history.

Sources (HIGH and MEDIUM only; LOW findings stay browsable, not queued):
  spend_audit     audit_findings (real City of Chicago payments, USD)
  reconciliation  reconciliation_results, every non-MATCHED status except
                  MISSING_PAYMENT (an unpaid invoice is not yet an exception)
  control         controls_violations C2, C3, C5-C8 (C1 and C4 duplicate the
                  DUPLICATE and AMOUNT_MISMATCH reconciliation statuses)
  anomaly         anomalies with HIGH severity

    python python/case_sync.py
"""

from __future__ import annotations

import config as C
from db import get_engine
from sqlalchemy import text

_SLA = (
    "CASE {severity} "
    + " ".join(f"WHEN '{sev}' THEN interval '{days} days'" for sev, days in C.CASE_SLA_DAYS.items())
    + " END"
)

RECON_SEVERITY = {
    "DUPLICATE": "HIGH",
    "AMOUNT_MISMATCH": "HIGH",
    "MISSING_BANK_TRANSACTION": "HIGH",
    "CURRENCY_MISMATCH": "MEDIUM",
    "PARTIAL_PAYMENT": "MEDIUM",
    "BANK_UNDERPAID": "HIGH",
    "WRONG_PAYEE": "MEDIUM",
    "LATE_PAYMENT": "MEDIUM",
}
RECON_LABEL = {
    "DUPLICATE": "Duplicate invoice",
    "AMOUNT_MISMATCH": "Overpayment",
    "MISSING_BANK_TRANSACTION": "Payment not in bank",
    "CURRENCY_MISMATCH": "Currency mismatch",
    "PARTIAL_PAYMENT": "Partial payment",
    "BANK_UNDERPAID": "Bank paid less than recorded",
    "WRONG_PAYEE": "Wrong payee",
    "LATE_PAYMENT": "Late payment",
}
CONTROL_LABEL = {
    "C2": "Unauthorized high-value payment",
    "C3": "Invoice exceeds PO",
    "C5": "Inventory identity break",
    "C6": "Late payment",
    "C7": "Wrong bank counterparty",
    "C8": "Duplicate bank entry",
}
ANOMALY_LABEL = {
    "unusual_amount": "Unusual bank transaction",
    "vendor_baseline_exceed": "Invoice above vendor baseline",
    "invoice_amount_outlier": "Invoice amount outlier",
}


def _case_expr(mapping: dict, column: str) -> str:
    whens = " ".join(f"WHEN '{k}' THEN '{v}'" for k, v in mapping.items())
    return f"CASE {column} {whens} END"


def _reconciliation(rows: str) -> str:
    """Cases for rows of invoice_id, status, notes, total_amount, currency, vendor_name."""
    return f"""
        SELECT 'RECON:' || r.invoice_id || ':' || r.status AS finding_key,
               'reconciliation' AS source,
               r.invoice_id AS source_ref,
               {_case_expr(RECON_LABEL, "r.status")} AS category,
               {_case_expr(RECON_LABEL, "r.status")} || ': invoice ' || r.invoice_id AS title,
               r.notes AS description,
               {_case_expr(RECON_SEVERITY, "r.status")} AS severity,
               r.total_amount AS amount, r.currency,
               r.vendor_name AS entity_name
        FROM ({rows}) r
        WHERE r.status IN ({", ".join(f"'{s}'" for s in RECON_SEVERITY)})
    """


# What a visitor reconciles in the web app. Not in SOURCES: the pipeline has no such rows.
RECONCILED_INVOICES = _reconciliation(
    "SELECT * FROM reconciled_invoices WHERE workspace_id = current_workspace()"
)

SOURCES = {
    "spend_audit": """
        SELECT 'SPEND:' || f.finding_key AS finding_key,
               'spend_audit' AS source,
               f.finding_key AS source_ref,
               f.rule_id || ' - ' || f.rule_name AS category,
               f.rule_name || ': ' || f.vendor_name AS title,
               f.reason || ' ' || COALESCE(f.recommended_action, '') AS description,
               f.severity, f.exposure AS amount, f.currency,
               f.vendor_name AS entity_name
        FROM audit_findings f
        WHERE f.severity IN ('HIGH', 'MEDIUM') AND f.workspace_id = current_workspace()
    """,
    "reconciliation": _reconciliation("""
        SELECT r.invoice_id, r.status, r.notes, vi.total_amount, vi.currency, v.vendor_name
        FROM reconciliation_results r
        JOIN vendor_invoices vi ON vi.invoice_id = r.invoice_id
        LEFT JOIN vendors v ON v.vendor_id = vi.vendor_id
    """),
    "control": f"""
        SELECT 'CTRL:' || c.rule_id || ':' || c.entity_type || ':' || c.entity_id AS finding_key,
               'control' AS source,
               c.entity_id AS source_ref,
               c.rule_id || ' - ' || {_case_expr(CONTROL_LABEL, "c.rule_id")} AS category,
               {_case_expr(CONTROL_LABEL, "c.rule_id")} || ': ' || c.entity_id AS title,
               c.description,
               c.severity,
               COALESCE(p.amount, vi.total_amount, ABS(bt.amount), i.inventory_value) AS amount,
               COALESCE(p.currency, vi.currency, bt.currency, 'INR') AS currency,
               COALESCE(v.vendor_name, bt.counterparty,
                        w.warehouse_name || ' / ' || pr.product_name) AS entity_name
        FROM controls_violations c
        LEFT JOIN payments p ON c.entity_type = 'payment' AND p.payment_id = c.entity_id
        LEFT JOIN bank_transactions bt
               ON c.entity_type = 'bank_transaction' AND bt.transaction_id = c.entity_id
        LEFT JOIN inventory i
               ON c.entity_type = 'inventory' AND i.inventory_id::text = c.entity_id
        LEFT JOIN warehouses w ON w.warehouse_id = i.warehouse_id
        LEFT JOIN products pr ON pr.product_id = i.product_id
        LEFT JOIN vendor_invoices vi
               ON vi.invoice_id = COALESCE(p.invoice_id,
                                           CASE WHEN c.entity_type = 'vendor_invoice'
                                                THEN c.entity_id END)
        LEFT JOIN vendors v ON v.vendor_id = vi.vendor_id
        WHERE c.rule_id IN ({", ".join(f"'{r}'" for r in CONTROL_LABEL)})
          AND c.severity IN ('HIGH', 'MEDIUM')
    """,
    "anomaly": f"""
        SELECT 'ANOM:' || a.source_table || ':' || a.transaction_id || ':' || a.anomaly_type
                   AS finding_key,
               'anomaly' AS source,
               a.transaction_id AS source_ref,
               {_case_expr(ANOMALY_LABEL, "a.anomaly_type")} AS category,
               {_case_expr(ANOMALY_LABEL, "a.anomaly_type")} || ': ' || a.transaction_id AS title,
               a.reason || ' ' || COALESCE(a.recommended_action, '') AS description,
               a.severity, a.observed_value AS amount, 'INR' AS currency,
               COALESCE(bt.counterparty, v.vendor_name) AS entity_name
        FROM anomalies a
        LEFT JOIN bank_transactions bt
               ON a.source_table = 'bank_transactions' AND bt.transaction_id = a.transaction_id
        LEFT JOIN vendor_invoices vi
               ON a.source_table = 'vendor_invoices' AND vi.invoice_id = a.transaction_id
        LEFT JOIN vendors v ON v.vendor_id = vi.vendor_id
        WHERE a.severity = 'HIGH'
    """,
}

INSERT_TEMPLATE = """
WITH candidates AS ({select}),
ins AS (
    INSERT INTO exception_cases
        (finding_key, source, source_ref, category, title, description, severity,
         amount, currency, entity_name, due_at)
    SELECT DISTINCT ON (finding_key)
           finding_key, source, source_ref, category, title, description, severity,
           amount, currency, entity_name, now() + {sla}
    FROM candidates
    ON CONFLICT (workspace_id, finding_key) DO NOTHING
    RETURNING id, source
)
INSERT INTO case_events (case_id, event_type, to_status, comment)
SELECT id, 'created', 'open', 'Opened automatically from ' || source || ' finding.'
FROM ins
RETURNING case_id
"""


# A case nobody has touched (still open, unassigned, only its 'created'
# event) whose finding the pipeline no longer produces - e.g. after a rule
# was tuned - is closed by the system. Cases with human activity are never
# changed automatically.
WITHDRAW_TEMPLATE = """
WITH candidates AS ({select}),
closed AS (
    UPDATE exception_cases c
    SET status = 'dismissed', resolution_code = 'false_positive',
        resolution_note = 'Finding is no longer produced by the pipeline.',
        resolved_at = now(), updated_at = now(), version = version + 1
    WHERE c.workspace_id = current_workspace()
      AND c.source = :source AND c.status = 'open' AND c.assignee_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM candidates k WHERE k.finding_key = c.finding_key)
      AND NOT EXISTS (SELECT 1 FROM case_events e
                      WHERE e.case_id = c.id AND e.event_type <> 'created')
    RETURNING c.id
)
INSERT INTO case_events (case_id, event_type, action, from_status, to_status, comment, payload)
SELECT id, 'transition', 'withdraw', 'open', 'dismissed',
       'Closed automatically: the finding is no longer produced by the pipeline.',
       '{{"resolution_code": "false_positive"}}'::jsonb
FROM closed
RETURNING case_id
"""


def open_cases(conn, select: str) -> int:
    sql = INSERT_TEMPLATE.format(select=select, sla=_SLA.format(severity="severity"))
    return len(conn.execute(text(sql)).all())


def sync(engine=None) -> dict[str, dict[str, int]]:
    engine = engine or get_engine()
    result = {}
    with engine.begin() as conn:
        for source, select in SOURCES.items():
            opened = open_cases(conn, select)
            withdrawn = len(
                conn.execute(
                    text(WITHDRAW_TEMPLATE.format(select=select)), {"source": source}
                ).all()
            )
            result[source] = {"opened": opened, "withdrawn": withdrawn}
    return result


def main() -> None:
    import migrate

    migrate.run()
    for source, counts in sync().items():
        print(f"{source:>15}: {counts['opened']:,} opened, {counts['withdrawn']:,} withdrawn")


if __name__ == "__main__":
    main()
