"""Seed demo workflow activity (optional).

Drives a deterministic set of cases through the real workflow service, so
every role check, note requirement and segregation-of-duties rule applies and
the audit trail is genuine. Comments are clearly demo text. Run after the
pipeline has opened cases:

    python -m backend.seed_demo            # add activity
    python -m backend.seed_demo --reset    # clear all workflow state first
"""

from __future__ import annotations

import argparse
import random

from sqlalchemy import text

from . import db
from .services import cases
from .workflow import Actor

ANALYSTS = [Actor(1, "analyst"), Actor(2, "analyst"), Actor(3, "analyst")]
APPROVER = Actor(4, "approver")
ADMIN = Actor(5, "admin")

NOTES = {
    "propose_recovered": "Demo: vendor confirmed the second voucher re-paid the same invoice; "
    "refund requested and acknowledged.",
    "propose_valid": "Demo: payments map to separate monthly installments in the contract "
    "schedule; supporting documents attached in the ERP.",
    "propose_corrected": "Demo: AP corrected the invoice amount in the source system.",
    "dismiss": "Demo: rule misfired - distinct service periods on each voucher.",
    "reject": "Demo: please attach the vendor's refund confirmation before closing.",
    "comment": "Demo: requested voucher copies from the Comptroller's office.",
}


def _reset() -> None:
    """Undo all human activity: delete user events and return those cases to
    'open'. System events (creation, automatic withdrawal) are kept.

    The API role cannot delete audit events by design, so this runs as the
    pipeline admin role.
    """
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "python"))
    from db import get_engine  # pipeline admin engine

    with get_engine().begin() as conn:
        conn.execute(text("DELETE FROM case_events WHERE actor_id IS NOT NULL"))
        conn.execute(
            text(
                "UPDATE exception_cases SET status = 'open', assignee_id = NULL, "
                "resolution_code = NULL, resolution_note = NULL, proposed_by = NULL, "
                "resolved_at = NULL, version = 1, updated_at = created_at "
                "WHERE id NOT IN (SELECT case_id FROM case_events WHERE action = 'withdraw')"
            )
        )


def _ids(where: str, limit: int) -> list[int]:
    rows = db.fetch_all(
        f"SELECT id FROM exception_cases WHERE status = 'open' AND {where} "
        "ORDER BY CASE severity WHEN 'HIGH' THEN 0 ELSE 1 END, amount DESC NULLS LAST "
        "LIMIT :n",
        {"n": limit},
    )
    return [r["id"] for r in rows]


def seed() -> dict[str, int]:
    rng = random.Random(42)
    counts = {"in_review": 0, "pending_approval": 0, "resolved": 0, "dismissed": 0, "rejected": 0}

    spend = _ids("source = 'spend_audit' AND category LIKE 'SA1%'", 24)
    recon = _ids("source = 'reconciliation'", 14)
    other = _ids("source IN ('control', 'anomaly')", 10)

    for i, case_id in enumerate(spend + recon + other):
        analyst = ANALYSTS[i % len(ANALYSTS)]
        cases.transition(case_id, analyst, "start")
        counts["in_review"] += 1
        roll = rng.random()
        if roll < 0.25:
            cases.comment(case_id, analyst, NOTES["comment"])
            continue  # stays in review
        if roll < 0.35:
            cases.transition(case_id, analyst, "dismiss", NOTES["dismiss"], "false_positive")
            counts["dismissed"] += 1
            continue
        code, note = rng.choice(
            [
                ("recovered", NOTES["propose_recovered"]),
                ("valid_explained", NOTES["propose_valid"]),
                ("corrected_in_source", NOTES["propose_corrected"]),
            ]
        )
        cases.transition(case_id, analyst, "propose", note, code)
        counts["pending_approval"] += 1
        if roll < 0.75:
            cases.transition(case_id, APPROVER, "approve")
            counts["resolved"] += 1
        elif roll < 0.85:
            cases.transition(case_id, APPROVER, "reject", NOTES["reject"])
            counts["rejected"] += 1

    # A few unassigned high-severity cases routed by the admin.
    for i, case_id in enumerate(_ids("severity = 'HIGH' AND assignee_id IS NULL", 6)):
        cases.assign(case_id, ADMIN, ANALYSTS[i % len(ANALYSTS)].id)
    return counts


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--reset", action="store_true", help="clear workflow activity first")
    args = ap.parse_args()
    if args.reset:
        _reset()
    elif db.fetch_value("SELECT count(*) FROM case_events WHERE actor_id IS NOT NULL"):
        # Idempotent: re-running the pipeline must not pile up demo activity.
        print("Demo activity already present; pass --reset to re-seed.")
        return
    print("Demo activity:", seed())


if __name__ == "__main__":
    main()
