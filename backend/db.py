"""Database access for the API.

Two engines, two privilege levels:
  app_engine  financeops_app - writes only what a visitor analyzes and the
              workflow tables. Used by the API.
  ro_engine   financeops_ro  - SELECT only, on the copilot's allowlisted
              tables. Used by the AI copilot, so a generated query can never
              modify data or read other tables even if it slips past the SQL
              guardrails.
Both see payments, findings, invoices and cases of the current workspace only: PostgreSQL
filters the rows (row-level security, sql/migrations/).
Pipeline writes go through the admin role in python/ (never the API).
"""

from __future__ import annotations

import datetime as _dt
import sys
from contextvars import ContextVar
from decimal import Decimal
from pathlib import Path

from sqlalchemy import create_engine, event, text

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
import config as C  # noqa: E402

app_engine = create_engine(C.DB_APP_URL, pool_pre_ping=True, pool_size=10, future=True)
ro_engine = create_engine(C.DB_RO_URL, pool_pre_ping=True, future=True)

# Whose data this request may see. "none" matches no rows.
workspace: ContextVar[str] = ContextVar("workspace", default="none")


@event.listens_for(app_engine, "begin")
@event.listens_for(ro_engine, "begin")
def _enter_workspace(conn):
    conn.exec_driver_sql("SELECT set_config('app.workspace', %s, true)", (workspace.get(),))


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
