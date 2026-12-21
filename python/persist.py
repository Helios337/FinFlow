"""Persist raw CSVs + analysis results into PostgreSQL.

Run order:
    python python/db_loader.py      # raw tables + schema
    python python/persist.py        # analysis result tables
"""

from __future__ import annotations

import migrate
import pandas as pd
from anomaly_detection import detect
from db import get_engine
from reconciliation import load_frames as rload
from reconciliation import reconcile
from sqlalchemy import text
from validation import load_frames as vload
from validation import run_controls


def _write(df, table, engine):
    df = df.where(pd.notnull(df), None)
    df.to_sql(table, engine, if_exists="append", index=False, method="multi", chunksize=2000)


def main():
    # schema, views, migrations and role grants
    migrate.run()
    engine = get_engine()

    # truncate result tables for idempotent reload
    with engine.begin() as conn:
        for t in ["reconciliation_results", "anomalies", "controls_violations"]:
            conn.execute(text(f"TRUNCATE TABLE {t}"))

    print("Reconciliation -> reconciliation_results")
    rf = rload()
    recon = reconcile(rf["invoices"], rf["payments"], rf["bank"], rf["vendors"])
    _write(recon, "reconciliation_results", engine)

    print("Controls -> controls_violations")
    vf = vload()
    controls = run_controls(vf)
    _write(controls, "controls_violations", engine)

    print("Anomalies -> anomalies")
    anomalies = detect(vf)
    _write(anomalies, "anomalies", engine)

    print("Persist complete.")


if __name__ == "__main__":
    main()
