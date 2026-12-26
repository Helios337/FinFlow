"""Metrics, anomaly and AI guardrail tests."""

import pytest
from finance_metrics import compute
from reconciliation import load_frames as rload
from reconciliation import reconcile
from validation import load_frames as vload

from backend.ai.copilot import validate_sql


def test_metrics_sane(raw):
    rf = rload()
    recon = reconcile(rf["invoices"], rf["payments"], rf["bank"], rf["vendors"])
    vf = vload()
    metrics, _ = compute(vf, recon)
    assert metrics["total_payables"] > 0
    assert 0 <= metrics["on_time_payment_pct"] <= 100
    assert metrics["aging_buckets"]["90+"] >= 0


def test_guardrail_blocks_non_select():
    assert validate_sql("DELETE FROM vendors")[0] is False
    assert validate_sql("INSERT INTO payments VALUES (1)")[0] is False
    assert validate_sql("SELECT * FROM secret_table")[0] is False
    ok, _ = validate_sql("SELECT vendor_id FROM vendors")
    assert ok is True


def test_guardrail_allows_joins():
    ok, err = validate_sql(
        "SELECT v.vendor_id FROM vendors v JOIN payments p ON p.invoice_id=v.vendor_id"
    )
    assert ok, err


def test_guardrail_blocks_statement_less_select():
    """SELECTs that call functions without a table (e.g. pg_sleep) are blocked."""
    assert validate_sql("SELECT pg_sleep(10)")[0] is False
    assert validate_sql("SELECT NOW()")[0] is False
    assert validate_sql("SELECT 1")[0] is False


def test_metrics_include_inr_values(raw):
    rf = rload()
    recon = reconcile(rf["invoices"], rf["payments"], rf["bank"], rf["vendors"])
    vf = vload()
    metrics, _ = compute(vf, recon)
    assert "total_payables_inr" in metrics
    assert "total_receivables_inr" in metrics
    assert metrics["total_payables_inr"] > 0
    assert metrics["total_receivables_inr"] > 0


def test_guardrail_blocks_quoted_and_multi_statement():
    # quoted identifiers must not evade the table allowlist
    assert validate_sql('SELECT * FROM "pg_stat_activity"')[0] is False
    assert validate_sql('SELECT * FROM "secret_table"')[0] is False
    # quoted ALLOWED tables are still permitted
    ok, _ = validate_sql('SELECT * FROM "vendors"')
    assert ok
    # multiple statements in one string are rejected
    assert validate_sql("SELECT 1 FROM vendors; SELECT 2 FROM vendors")[0] is False


@pytest.mark.parametrize(
    "sql",
    [
        # comma joins
        "SELECT u.email FROM vendors v, app_users u",
        "SELECT 1 FROM vendors v, payments p, app_users u",
        'SELECT 1 FROM vendors v, "app_users" u',
        "SELECT 1 FROM vendors v, public.app_users u",
        "SELECT 1 FROM vendors v, ONLY app_users u",
        "SELECT 1 FROM vendors/**/,/**/app_users",
        "SELECT 1 FROM (vendors v CROSS JOIN app_users u)",
        # schema-qualified names: only public is allowed
        "SELECT * FROM public.app_users",
        'SELECT * FROM "public"."app_users"',
        "SELECT * FROM other.vendors",
        "SELECT * FROM otherdb.public.vendors",
        "SELECT 1 FROM vendors, pg_catalog.pg_roles",
        # a quoted name is case-sensitive, so this is not the vendors table
        'SELECT * FROM "Vendors"',
        # subqueries, set operations and CTEs
        "SELECT * FROM (SELECT * FROM vendors v, app_users u) q",
        "SELECT (SELECT max(email) FROM app_users) FROM vendors",
        "SELECT 1 FROM vendors WHERE EXISTS (SELECT 1 FROM payments, app_users)",
        "SELECT 1 FROM vendors v, LATERAL (SELECT email FROM app_users) u",
        "SELECT vendor_name FROM vendors UNION SELECT email FROM app_users",
        "SELECT vendor_name FROM vendors UNION TABLE app_users",
        "SELECT * FROM (WITH x AS (SELECT * FROM app_users) SELECT * FROM x) q",
        # functions are not tables, and some run SQL held in a string
        "SELECT * FROM generate_series(1, 3)",
        "SELECT set_config('app.workspace', 'x', false) FROM vendors",
        "SELECT query_to_xml('SELECT * FROM app_users', true, true, '') FROM vendors",
        # FROM inside a function call is not a FROM clause
        "SELECT EXTRACT(YEAR FROM now())",
        # not parseable
        "SELECT * FROM vendors) q, (SELECT * FROM payments",
    ],
)
def test_guardrail_table_allowlist_cannot_be_bypassed(sql):
    assert validate_sql(sql)[0] is False


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT EXTRACT(YEAR FROM invoice_date) FROM vendor_invoices",
        "SELECT SUBSTRING(vendor_name FROM 1 FOR 3), TRIM(BOTH ' ' FROM region) FROM vendors",
        "SELECT 1 FROM payments WHERE status IS DISTINCT FROM approval_status",
        "SELECT * FROM vendors WHERE vendor_name = 'x from app_users'",
        "SELECT v.vendor_id FROM vendors v, payments p",
        'SELECT * FROM public.vendors JOIN "public"."payments" ON true',
        "SELECT * FROM VENDORS",
        "SELECT q.n FROM (SELECT COUNT(*) AS n FROM payments) q",
        "SELECT 1 FROM vendors WHERE vendor_id IN (SELECT vendor_id FROM vendor_invoices)",
        "SELECT vendor_id FROM vendors UNION ALL SELECT invoice_id FROM payments",
    ],
)
def test_guardrail_allows_valid_queries(sql):
    ok, err = validate_sql(sql)
    assert ok, err


def test_payables_include_partial_residual(raw):
    rf = rload()
    recon = reconcile(rf["invoices"], rf["payments"], rf["bank"], rf["vendors"])
    vf = vload()
    metrics, outstanding = compute(vf, recon)
    part_ids = set(recon[recon["status"] == "PARTIAL_PAYMENT"]["invoice_id"])
    assert part_ids, "no partial payments in data"
    out_ids = set(outstanding["invoice_id"])
    # partially paid invoices still owe their residual balance,
    # so they must count as outstanding payables.
    assert part_ids.issubset(out_ids)
    assert metrics["outstanding_invoices"] >= len(part_ids)
