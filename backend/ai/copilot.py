"""AI Finance Operations Copilot.

Pipeline: question -> LLM -> SQL -> validate -> execute (read-only) -> explain.
Guardrails: only SELECT; table allowlist; no INSERT/UPDATE/DELETE/DDL.
Falls back to a rule-based stub when no API key is configured.
"""

from __future__ import annotations

import os
import re

import httpx
import sqlglot
from sqlalchemy import text
from sqlglot import exp
from sqlglot.errors import SqlglotError

from .. import db
from ..services import ledger

SCHEMA_TEXT = """
Tables (PostgreSQL):
- vendors(vendor_id, vendor_name, country, region, vendor_category, payment_terms_days, currency, status)
- vendor_invoices(invoice_id, vendor_id, po_id, invoice_date, due_date, currency, subtotal, tax, total_amount, status)
- payments(payment_id, invoice_id, payment_date, amount, currency, bank_reference, payment_method, status, approval_status, approved_by)
- bank_transactions(transaction_id, transaction_date, transaction_type, description, reference, amount, currency, bank_account, counterparty)
- purchase_orders(po_id, vendor_id, po_date, warehouse_id, currency, total_amount, status)
- purchase_order_items(po_item_id, po_id, product_id, quantity, unit_price)
- customer_invoices(customer_invoice_id, customer_id, invoice_date, due_date, currency, subtotal, tax, total_amount, status)
- customers(customer_id, customer_name, country, region, customer_type, currency, status)
- inventory(inventory_id, warehouse_id, product_id, quantity, unit_cost, inventory_value, snapshot_date)
- inventory_movements(movement_id, product_id, source_warehouse, destination_warehouse, quantity, unit_cost, movement_date, movement_type, reference)
- reconciliation_results(invoice_id, payment_id, bank_reference, status, confidence, amount_diff, currency_match, notes)
- anomalies(transaction_id, source_table, anomaly_type, score, severity, reason, expected_value, observed_value, recommended_action)
- controls_violations(rule_id, entity_type, entity_id, severity, description, detected_at)
- warehouses, products, employees, expenses, fx_rates
- public_payments(payment_id, voucher_number, amount, check_date, department_name, contract_number, is_direct_voucher, vendor_name, vendor_key, currency)
  REAL City of Chicago vendor payments in USD (2025-2026).
- audit_findings(finding_key, rule_id, rule_name, severity, vendor_name, department_name, contract_number, exposure, payment_count, first_date, last_date, reason)
  Spend-audit findings on public_payments (SA1 exact duplicate .. SA6 placeholder amount), USD.
- exception_cases(id, source, category, title, severity, amount, currency, entity_name, status, assignee_id, created_at, due_at, resolved_at)
  Workflow cases; status in open, in_review, pending_approval, resolved, dismissed.
The ERP ledger tables are synthetic and in INR; view v_vendor_invoices_inr adds total_inr (FX-converted).
Return a single PostgreSQL SELECT statement only, with no commentary.
"""

# The last three run SQL passed as a string, which the table allowlist cannot see.
FORBIDDEN = re.compile(
    r"\b(insert|update|delete|drop|alter|truncate|create|grant|merge|exec|execute|pg_sleep|sleep"
    r"|\w+_to_xml\w*|ts_stat|ts_rewrite)\b",
    re.I,
)
# Keep in step with the grants in sql/readonly_role.sql (an integration test compares them).
ALLOWED_TABLES = {
    "vendors",
    "vendor_invoices",
    "payments",
    "bank_transactions",
    "purchase_orders",
    "purchase_order_items",
    "customer_invoices",
    "customers",
    "inventory",
    "inventory_movements",
    "reconciliation_results",
    "anomalies",
    "controls_violations",
    "warehouses",
    "products",
    "employees",
    "expenses",
    "fx_rates",
    "v_vendor_invoices_inr",
    "v_ap_aging",
    "v_reconciliation_summary",
    "public_payments",
    "audit_findings",
    "exception_cases",
}

MAX_ROWS = 200


def run_readonly(sql: str) -> list[dict]:
    """Execute validated SQL as the SELECT-only role, with a timeout and a
    row cap, inside a read-only transaction."""
    with db.ro_engine.connect() as conn, conn.begin():
        conn.execute(text("SET TRANSACTION READ ONLY"))
        conn.execute(text("SET LOCAL statement_timeout = '5s'"))
        result = conn.execute(text(f"SELECT * FROM ({sql}) AS q LIMIT {MAX_ROWS}"))
        return [db.serialize(r) for r in result.mappings()]


def validate_sql(sql: str) -> tuple[bool, str]:
    s = sql.strip().rstrip(";").strip()
    if not s.lower().startswith("select"):
        return False, "Only SELECT queries are permitted."
    if FORBIDDEN.search(s):
        return False, "Statement contains a forbidden keyword."
    # Single statement only: an embedded semicolon could smuggle a
    # second statement past the allowlist.
    if ";" in s:
        return False, "Only a single statement is permitted."
    try:
        tree = sqlglot.parse_one(s, read="postgres")
    except SqlglotError:
        return False, "Query could not be parsed."
    # Every table reference anywhere in the query: joins, subqueries, set operations.
    tables = list(tree.find_all(exp.Table))
    # Require a table so statement-less function calls such as
    # `SELECT pg_sleep(10)` cannot be executed against the database.
    if not tables:
        return False, "Query must reference a table (FROM clause required)."
    bad = set()
    for table in tables:
        # PostgreSQL folds unquoted names to lower case and keeps quoted ones as written.
        parts = [p.name if p.args.get("quoted") else p.name.lower() for p in table.parts]
        if parts[:1] == ["public"]:
            parts = parts[1:]
        # CTE names are refused too: exempting them would let a CTE called
        # app_users hide a reference to the real table elsewhere in the query.
        if len(parts) != 1 or parts[0] not in ALLOWED_TABLES:
            bad.add(".".join(parts) or "table function")
    if bad:
        return False, f"Table(s) not allowed: {', '.join(sorted(bad))}"
    return True, ""


def _ro(sql: str) -> list[dict]:
    return db.fetch_all(sql, engine=db.ro_engine)


def _stub_answer(question: str) -> dict:
    q = question.lower()
    if "duplicate" in q and ("chicago" in q or "public" in q or "real" in q or "spend" in q):
        rows = _ro(
            "SELECT vendor_name, COUNT(*) AS findings, SUM(exposure) AS exposure_usd "
            "FROM audit_findings WHERE rule_id IN ('SA1','SA2') "
            "GROUP BY vendor_name ORDER BY exposure_usd DESC LIMIT 10"
        )
        return {
            "sql": "<rule-based>",
            "rows": rows,
            "explanation": "Top 10 vendors by potential duplicate-payment exposure (USD) in "
            "the City of Chicago payments.",
        }
    if "department" in q and ("spend" in q or "chicago" in q or "paid" in q):
        rows = _ro(
            "SELECT department_name, SUM(amount) AS spend_usd, COUNT(*) AS payments "
            "FROM public_payments WHERE department_name IS NOT NULL "
            "GROUP BY department_name ORDER BY spend_usd DESC LIMIT 10"
        )
        return {
            "sql": "<rule-based>",
            "rows": rows,
            "explanation": "Top 10 City of Chicago departments by payment volume (USD).",
        }
    if "case" in q and ("open" in q or "overdue" in q or "status" in q or "queue" in q):
        rows = _ro(
            "SELECT status, severity, COUNT(*) AS cases, "
            "COUNT(*) FILTER (WHERE due_at < now() AND status IN "
            "('open','in_review','pending_approval')) AS overdue "
            "FROM exception_cases GROUP BY status, severity ORDER BY status, severity"
        )
        return {
            "sql": "<rule-based>",
            "rows": rows,
            "explanation": "Exception cases by status and severity, with overdue counts.",
        }
    if ("vendor" in q) and ("payable" in q or "payment" in q or "outstanding" in q):
        rows = _ro(
            "SELECT vi.vendor_id, SUM(" + ledger.AP_OUTSTANDING_SQL + ") AS payable_inr "
            "FROM " + ledger.AP_JOIN_SQL + " "
            "GROUP BY vi.vendor_id ORDER BY payable_inr DESC LIMIT 5"
        )
        return {
            "sql": "<rule-based>",
            "rows": rows,
            "explanation": "Top 5 vendors by outstanding payable (INR), including residual balances on partially paid invoices.",
        }
    if "overdue" in q or "past due" in q:
        rows = _ro(
            "SELECT COUNT(*) AS overdue_cnt, SUM(total_inr) AS overdue_inr FROM v_ap_aging WHERE aging_bucket='90+'"
        )
        return {
            "sql": "<rule-based>",
            "rows": rows,
            "explanation": "Overdue invoices count and value (90+ days past due).",
        }
    if "reconcil" in q:
        rows = _ro(
            "SELECT ROUND(100.0*SUM(CASE WHEN status='MATCHED' THEN 1 ELSE 0 END)/COUNT(*),2) AS match_rate FROM reconciliation_results"
        )
        return {
            "sql": "<rule-based>",
            "rows": rows,
            "explanation": "Reconciliation match rate across all invoices.",
        }
    if "anomal" in q:
        rows = _ro(
            "SELECT anomaly_type, COUNT(*) AS cnt FROM anomalies GROUP BY anomaly_type ORDER BY cnt DESC"
        )
        return {"sql": "<rule-based>", "rows": rows, "explanation": "Anomaly counts by type."}
    if "inventory" in q and ("value" in q or "warehouse" in q):
        rows = _ro(
            "SELECT warehouse_id, SUM(inventory_value) AS value_inr FROM inventory GROUP BY warehouse_id ORDER BY value_inr DESC"
        )
        return {
            "sql": "<rule-based>",
            "rows": rows,
            "explanation": "Inventory value by warehouse (INR).",
        }
    return {
        "sql": None,
        "rows": [],
        "explanation": "No AI model is configured, so only built-in questions are answered. "
        "Try: 'top vendors by outstanding payables', 'duplicate payments in Chicago spend', "
        "'spend by department', 'open cases by status', 'reconciliation match rate' or "
        "'anomalies by type'. Set OPENAI_API_KEY to ask anything.",
    }


async def ask(question: str) -> dict:
    api_key = os.getenv("OPENAI_API_KEY")
    base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")

    if not api_key:
        res = _stub_answer(question)
        return {
            "question": question,
            "sql": res["sql"],
            "columns": list(res["rows"][0].keys()) if res["rows"] else [],
            "rows": res["rows"],
            "explanation": res["explanation"],
            "error": None,
        }

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": model,
                    "messages": [
                        {"role": "system", "content": SCHEMA_TEXT},
                        {"role": "user", "content": f"Write SQL for: {question}"},
                    ],
                    "temperature": 0,
                },
            )
            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"]
            sql = re.sub(r"```sql|```", "", content).strip().rstrip(";").strip()
            ok, err = validate_sql(sql)
            if not ok:
                return {
                    "question": question,
                    "sql": sql,
                    "columns": [],
                    "rows": [],
                    "explanation": None,
                    "error": f"Guardrail violated: {err}",
                }
            rows = run_readonly(sql)
            cols = list(rows[0].keys()) if rows else []
            # explanation
            exp = await client.post(
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": model,
                    "messages": [
                        {
                            "role": "system",
                            "content": "Explain the SQL result in 1-2 sentences for a finance manager. Do not invent numbers; use the returned rows.",
                        },
                        {
                            "role": "user",
                            "content": f"Question: {question}\nSQL: {sql}\nRows: {rows[:10]}",
                        },
                    ],
                    "temperature": 0,
                },
            )
            exp.raise_for_status()
            explanation = exp.json()["choices"][0]["message"]["content"]
            return {
                "question": question,
                "sql": sql,
                "columns": cols,
                "rows": rows,
                "explanation": explanation,
                "error": None,
                "mode": "llm",
            }
    except Exception as e:  # pragma: no cover
        res = _stub_answer(question)
        return {
            "question": question,
            "sql": res["sql"],
            "columns": list(res["rows"][0].keys()) if res["rows"] else [],
            "rows": res["rows"],
            "explanation": f"(LLM unavailable, used fallback) {res['explanation']}",
            "error": str(e),
        }
