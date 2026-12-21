"""Run the whole FinFlow data pipeline in order.

    python python/pipeline.py                     # synthetic ledger + offline Chicago sample
    python python/pipeline.py --public full       # fetch the full Chicago dataset (network)
    python python/pipeline.py --seed-demo         # also add demo workflow activity

Every step is safe to re-run: ledger and findings tables are rebuilt, while
exception cases and their audit trail are kept (new findings open cases,
untouched cases whose finding disappeared are withdrawn).
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def steps(public: str, seed_demo: bool) -> list[tuple[str, list[str]]]:
    py = [sys.executable]
    out = [
        ("Generate synthetic ERP ledger", [*py, "python/data_generator.py"]),
        ("Migrate schema and load ledger", [*py, "python/db_loader.py"]),
        ("Reconcile, run controls and anomalies", [*py, "python/persist.py"]),
        ("Export processed reports", [*py, "python/report_exporter.py"]),
    ]
    if public != "skip":
        args = ["--sample"] if public == "sample" else []
        out.append(
            (f"Load City of Chicago payments ({public})", [*py, "python/public_data.py", *args])
        )
        out.append(("Run spend audit", [*py, "python/spend_audit.py"]))
    out.append(("Sync exception cases", [*py, "python/case_sync.py"]))
    if seed_demo:
        out.append(("Seed demo workflow activity", [*py, "-m", "backend.seed_demo"]))
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument(
        "--public",
        choices=["sample", "full", "skip"],
        default="sample",
        help="Chicago payments: committed sample (default), full download, or skip",
    )
    ap.add_argument("--seed-demo", action="store_true", help="add demo workflow activity")
    args = ap.parse_args()

    plan = steps(args.public, args.seed_demo)
    started = time.monotonic()
    for i, (name, cmd) in enumerate(plan, 1):
        print(f"\n[{i}/{len(plan)}] {name}", flush=True)
        t = time.monotonic()
        result = subprocess.run(cmd, cwd=ROOT, check=False)
        if result.returncode != 0:
            sys.exit(f"Step failed: {name} (exit {result.returncode})")
        print(f"    done in {time.monotonic() - t:.1f}s", flush=True)
    print(f"\nPipeline finished in {time.monotonic() - started:.1f}s")


if __name__ == "__main__":
    main()
