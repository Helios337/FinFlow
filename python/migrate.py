"""Apply the FinFlow database schema.

Order:
  1. sql/schema.sql and sql/views.sql (idempotent base schema)
  2. sql/migrations/NNN_*.sql, each applied once and recorded in
     schema_migrations
  3. role grants (sql/readonly_role.sql, sql/app_role.sql), re-applied on
     every run so they cover relations created since the last run

Run:
    python python/migrate.py
"""

from __future__ import annotations

import config as C
from db import execute_sql_file, get_engine
from psycopg import sql
from sqlalchemy import text

SQL_DIR = C.BASE_DIR / "sql"
MIGRATIONS_DIR = SQL_DIR / "migrations"


def pending_migrations(applied: set[str]) -> list:
    return [
        p for p in sorted(MIGRATIONS_DIR.glob("[0-9][0-9][0-9]_*.sql")) if p.name not in applied
    ]


def run() -> list[str]:
    engine = get_engine()
    execute_sql_file(SQL_DIR / "schema.sql")
    execute_sql_file(SQL_DIR / "views.sql")
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS schema_migrations ("
                "version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
            )
        )
        applied = {r[0] for r in conn.execute(text("SELECT version FROM schema_migrations"))}

    done = []
    for path in pending_migrations(applied):
        execute_sql_file(path)
        with engine.begin() as conn:
            conn.execute(
                text("INSERT INTO schema_migrations (version) VALUES (:v)"), {"v": path.name}
            )
        done.append(path.name)

    execute_sql_file(SQL_DIR / "readonly_role.sql")
    execute_sql_file(SQL_DIR / "app_role.sql")
    sync_role_passwords()
    return done


def sync_role_passwords() -> None:
    """Give the API and copilot roles the passwords from the environment, so
    changing POSTGRES_APP_PASSWORD / POSTGRES_RO_PASSWORD needs no SQL edit."""
    with get_engine().begin() as conn:
        driver = conn.connection.driver_connection
        for name, password in (C.DB_APP_ROLE, C.DB_RO_ROLE):
            driver.execute(
                sql.SQL("ALTER ROLE {} WITH LOGIN PASSWORD {}").format(
                    sql.Identifier(name), sql.Literal(password)
                )
            )


if __name__ == "__main__":
    applied_now = run()
    print("Applied:", ", ".join(applied_now) if applied_now else "nothing new (schema up to date)")
