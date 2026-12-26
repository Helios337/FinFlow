"""Database access for the API.

Two engines, two privilege levels:
  app_engine  financeops_app - SELECT everywhere, writes only to the workflow
              tables (exception_cases, case_events). Used by the API.
  ro_engine   financeops_ro  - SELECT only, on the copilot's allowlisted
              tables. Used by the AI copilot, so a generated query can never
              modify data or read other tables even if it slips past the SQL
              guardrails.
Pipeline writes go through the admin role in python/ (never the API).
"""

from __future__ import annotations

import datetime as _dt
import sys
from decimal import Decimal
from pathlib import Path

from sqlalchemy import create_engine, text

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
import config as C  # noqa: E402

app_engine = create_engine(C.DB_APP_URL, pool_pre_ping=True, pool_size=10, future=True)
ro_engine = create_engine(C.DB_RO_URL, pool_pre_ping=True, future=True)


def _value(v):
    if isinstance(v, (_dt.date, _dt.datetime)):
        return v.isoformat()
    if isinstance(v, Decimal):
        return float(v)
    return v


def serialize(row) -> dict:
    return {k: _value(v) for k, v in dict(row).items()}


def fetch_all(sql: str, params: dict | None = None, engine=None) -> list[dict]:
    with (engine or app_engine).connect() as conn:
        return [serialize(r) for r in conn.execute(text(sql), params or {}).mappings()]


def fetch_one(sql: str, params: dict | None = None, engine=None) -> dict | None:
    with (engine or app_engine).connect() as conn:
        r = conn.execute(text(sql), params or {}).mappings().first()
        return serialize(r) if r else None


def fetch_value(sql: str, params: dict | None = None, engine=None):
    with (engine or app_engine).connect() as conn:
        return _value(conn.execute(text(sql), params or {}).scalar())


def ping() -> bool:
    try:
        fetch_value("SELECT 1")
        return True
    except Exception:
        return False
