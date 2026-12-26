"""The number of questions a visitor may ask the AI copilot, since each one costs money."""

from __future__ import annotations

from sqlalchemy import text

from .. import db

LIMIT = 15


def left() -> int:
    asked = db.fetch_value(
        "SELECT asked FROM ai_questions WHERE workspace_id = current_workspace()"
    )
    return max(0, LIMIT - (asked or 0))


def take() -> bool:
    """Count one question, unless the visitor has none left or has analyzed nothing.
    Without the second rule, every made-up cookie would come with new questions."""
    with db.app_engine.begin() as conn:
        # One statement, so that questions sent at the same time cannot pass the limit.
        taken = conn.execute(
            text(
                "INSERT INTO ai_questions (asked) SELECT 1 "
                "WHERE EXISTS (SELECT 1 FROM public_payments) "
                "OR EXISTS (SELECT 1 FROM reconciled_invoices) "
                "ON CONFLICT (workspace_id) DO UPDATE SET asked = ai_questions.asked + 1 "
                "WHERE ai_questions.asked < :limit RETURNING asked"
            ),
            {"limit": LIMIT},
        )
        return taken.first() is not None


def give_back() -> None:
    """Uncount a question the AI did not answer."""
    with db.app_engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE ai_questions SET asked = asked - 1 WHERE workspace_id = current_workspace()"
            )
        )
