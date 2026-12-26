"""Central configuration for FinFlow."""

import os
from pathlib import Path
from urllib.parse import quote_plus

from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
SAMPLE_DIR = DATA_DIR / "sample"

for _d in (RAW_DIR, PROCESSED_DIR, SAMPLE_DIR):
    _d.mkdir(parents=True, exist_ok=True)

# Determinism
SEED = int(os.getenv("FINFLOW_SEED", os.getenv("FO360_SEED", "42")))  # FO360_SEED: legacy name

# Reporting / base currency
BASE_CURRENCY = "INR"

# Currencies used in the simulation (non-base -> base rate is generated)
CURRENCIES = ["INR", "USD", "EUR", "AED", "SGD"]

# Dataset volumes
VOLUMES = {
    "vendors": 300,
    "customers": 500,
    "products": 100,
    "warehouses": 8,
    "employees": 50,
    "purchase_orders": 5000,
    "vendor_invoices": 7000,
    "payments": 6000,
    "bank_transactions": 12000,
    "customer_invoices": 5000,
    "inventory_movements": 15000,
    "inventory_snapshots": 20000,
    "expenses": 3000,
}

# Error injection rates (fraction of relevant population)
ERROR_RATES = {
    "duplicate_invoice": 0.008,
    "missing_payment": 0.015,
    "amount_mismatch": 0.020,
    "duplicate_bank": 0.005,
    "currency_mismatch": 0.007,
    "timing_diff": 0.010,
    "wrong_vendor_mapping": 0.005,
    "inventory_mismatch": 0.010,
    "unusual_txn": 0.006,
    # payment has no matching bank transaction (reconciliation
    # -> MISSING_BANK_TRANSACTION)
    "missing_bank": 0.008,
    # high-value payment (> 5,000,000 INR) without approval
    # (control C2); the base distribution (median ~24k) never
    # reaches the authorization threshold on its own
    "unauthorized_payment": 0.002,
}

# Business date window
START_DATE = "2023-01-01"
END_DATE = "2024-12-31"
INVENTORY_MONTHS = ["2024-01-01", "2024-04-01", "2024-07-01", "2024-10-01", "2024-12-01"]

# Tolerance for amount matching
AMOUNT_TOLERANCE = 0.005  # 0.5%
DATE_WINDOW_DAYS = 5
LATE_PAYMENT_DAYS = 30  # paid this long after the due date is a finding, not a delay

DB_HOST = os.getenv("POSTGRES_HOST", "localhost")
DB_PORT = os.getenv("POSTGRES_PORT", "5433")
DB_NAME = os.getenv("POSTGRES_DB", "financeops")

# Three roles, three privilege levels. The non-admin roles are created by
# sql/readonly_role.sql and sql/app_role.sql; python/migrate.py sets their
# passwords from these variables.
DB_ADMIN_ROLE = (
    os.getenv("POSTGRES_USER", "financeops"),
    os.getenv("POSTGRES_PASSWORD", "financeops"),
)
# API: SELECT everywhere, writes only on the workflow tables.
DB_APP_ROLE = (
    os.getenv("POSTGRES_APP_USER", "financeops_app"),
    os.getenv("POSTGRES_APP_PASSWORD", "financeops"),
)
# AI copilot: SELECT only.
DB_RO_ROLE = (
    os.getenv("POSTGRES_RO_USER", "financeops_ro"),
    os.getenv("POSTGRES_RO_PASSWORD", "financeops"),
)


def _db_url(role: tuple[str, str]) -> str:
    user, password = (quote_plus(part) for part in role)
    return f"postgresql+psycopg://{user}:{password}@{DB_HOST}:{DB_PORT}/{DB_NAME}"


DB_URL = _db_url(DB_ADMIN_ROLE)
DB_APP_URL = _db_url(DB_APP_ROLE)
DB_RO_URL = _db_url(DB_RO_ROLE)

# ---------------------------------------------------------------------------
# Real public data: City of Chicago "Payments" (Socrata dataset s4vu-giwb).
# ---------------------------------------------------------------------------
PUBLIC_DIR = RAW_DIR / "public"
PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
PUBLIC_SAMPLE_CSV = SAMPLE_DIR / "chicago_payments_sample.csv"
CHICAGO_PAYMENTS_URL = "https://data.cityofchicago.org/resource/s4vu-giwb.json"
PUBLIC_YEARS = [int(y) for y in os.getenv("FINFLOW_PUBLIC_YEARS", "2025,2026").split(",")]

# Spend-audit heuristics (USD). These are review triggers chosen for this
# dataset, not legal or policy limits.
SPEND_AUDIT = {
    "duplicate_min_amount": 1_000.0,  # SA1 / SA2 minimum payment amount
    "near_duplicate_window_days": 10,  # SA2 (excludes bi-weekly cycles)
    "split_threshold": 10_000.0,  # SA3 review threshold
    "split_min_payments": 3,  # SA3
    "split_max_payments": 10,  # SA3 (larger same-day sets are batch runs)
    "outlier_min_payments": 10,  # SA4 vendor history size
    "outlier_sigma": 4.0,  # SA4 robust sigmas above median, log scale
    "outlier_min_ratio": 10.0,  # SA4 payment / vendor median
    "outlier_min_amount": 50_000.0,  # SA4
    "reversal_lookback_days": 180,  # SA5
    "placeholder_amount": 99_999_999.0,  # SA6
    # Statutory employer contributions to the City's pension and annuity
    # funds are paid as several identical same-day vouchers (e.g. multiple
    # $99,000,000 installments). They are scheduled transfers, not purchases,
    # so they are excluded from the duplicate, split and outlier rules
    # (SA1-SA4). Matched against the normalized vendor key.
    "statutory_payee_pattern": r"\b(?:PENSION|ANNUITY|RETIREMENT|A AND B FUND)\b",
}

# Exception workflow: SLA in days by severity, used for due dates.
CASE_SLA_DAYS = {"HIGH": 3, "MEDIUM": 7, "LOW": 14}
