"""Exception cases: queue, detail, and audited workflow actions."""

from __future__ import annotations

import json
import re
from collections.abc import Callable

from sqlalchemy import text

from .. import db, workflow
from ..pagination import PageParams, Where, order_clause, paginate
from ..schemas import CaseRef
from ..workflow import Actor, CaseState, WorkflowError
from . import ledger, spend

CASE_COLUMNS = (
    "c.id, 'FF-' || lpad(c.id::text, 6, '0') AS case_number, c.finding_key, c.source, "
    "c.source_ref, c.category, c.title, c.description, c.severity, c.amount, c.currency, "
    "c.entity_name, c.status, c.assignee_id, u.full_name AS assignee_name, c.resolution_code, "
    "c.resolution_note, c.proposed_by, pu.full_name AS proposed_by_name, c.created_at, "
    "c.updated_at, c.due_at, c.resolved_at, c.version, "
    "(c.status IN ('open','in_review','pending_approval') AND c.due_at < now()) AS overdue"
)
CASE_FROM = (
    "exception_cases c LEFT JOIN app_users u ON u.id = c.assignee_id "
    "LEFT JOIN app_users pu ON pu.id = c.proposed_by"
)
SEVERITY_RANK = "CASE c.severity WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END"
CASE_SORT = {
    "severity": SEVERITY_RANK,
    "amount": "c.amount",
    "due_at": "c.due_at",
    "created_at": "c.created_at",
    "updated_at": "c.updated_at",
    "id": "c.id",
}


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------
def list_users() -> list[dict]:
    return db.fetch_all(
        "SELECT u.id, u.full_name, u.email, u.role, "
        "COUNT(c.id) FILTER (WHERE c.status IN ('open','in_review','pending_approval')) "
        "AS open_cases FROM app_users u LEFT JOIN exception_cases c ON c.assignee_id = u.id "
        "WHERE u.active GROUP BY u.id ORDER BY u.id"
    )


def get_user(user_id: int) -> dict | None:
    return db.fetch_one(
        "SELECT id, full_name, email, role FROM app_users WHERE id = :id AND active",
        {"id": user_id},
    )


# ---------------------------------------------------------------------------
# Queries
# ---------------------------------------------------------------------------
def list_cases(
    page: PageParams,
    *,
    status: list[str] | None = None,
    source: str | None = None,
    severity: str | None = None,
    assignee: str | None = None,
    overdue: bool | None = None,
    q: str | None = None,
    sort: str | None = None,
    actor: Actor | None = None,
) -> dict:
    where = Where().eq("c.source", source).eq("c.severity", severity)
    if status:
        where.add("c.status = ANY(:statuses)", statuses=list(status))
    if assignee == "me" and actor:
        where.add("c.assignee_id = :me", me=actor.id)
    elif assignee == "unassigned":
        where.add("c.assignee_id IS NULL")
    elif assignee and assignee.isdigit():
        where.add("c.assignee_id = :assignee_id", assignee_id=int(assignee))
    if overdue:
        where.add("c.status IN ('open','in_review','pending_approval') AND c.due_at < now()")
    if q and q.strip():
        term = q.strip()
        # 18 digits always fit a BIGINT; anything else is searched for as text.
        if case_number := re.fullmatch(r"FF-([0-9]{1,18})", term, re.I):
            where.add("c.id = :case_id", case_id=int(case_number[1]))
        else:
            where.search(["c.title", "c.entity_name", "c.source_ref", "c.category"], term)
    order = order_clause(sort, CASE_SORT, f"{SEVERITY_RANK} DESC, c.amount DESC NULLS LAST")
    result = paginate(CASE_COLUMNS, CASE_FROM, where, f"{order}, c.id", page)
    for case in result["items"]:
        case.update(_permissions(case, actor))
    return result


def stats(actor_id: int | None = None) -> dict:
    by_status = db.fetch_all(
        "SELECT status, COUNT(*) AS count FROM exception_cases GROUP BY status"
    )
    # Amounts are reported per source in one currency: spend-audit cases are
    # USD; ledger cases (INR, USD, EUR, ...) are converted to INR at the
    # latest available FX rate.
    open_by = db.fetch_all(
        "SELECT c.source, c.severity, COUNT(*) AS count, "
        "COALESCE(SUM(CASE WHEN c.source = 'spend_audit' THEN c.amount "
        "  ELSE c.amount * COALESCE(fx.rate_to_inr, 1) END), 0) AS amount, "
        "CASE WHEN c.source = 'spend_audit' THEN 'USD' ELSE 'INR' END AS currency "
        "FROM exception_cases c LEFT JOIN ("
        "  SELECT DISTINCT ON (from_currency) from_currency, rate_to_inr FROM v_fx_inr "
        "  ORDER BY from_currency, rate_date DESC"
        ") fx ON fx.from_currency = c.currency AND c.currency <> 'INR' "
        "WHERE c.status IN ('open','in_review','pending_approval') "
        "GROUP BY c.source, c.severity ORDER BY c.source, c.severity"
    )
    row = db.fetch_one(
        "SELECT "
        "COUNT(*) FILTER (WHERE status IN ('open','in_review','pending_approval') "
        "  AND due_at < now()) AS overdue, "
        "COUNT(*) FILTER (WHERE status IN ('open','in_review','pending_approval') "
        "  AND assignee_id IS NULL) AS unassigned, "
        "COUNT(*) FILTER (WHERE assignee_id = :me "
        "  AND status IN ('open','in_review','pending_approval')) AS mine, "
        "COUNT(*) FILTER (WHERE status = 'pending_approval') AS awaiting_approval, "
        "COUNT(*) FILTER (WHERE resolved_at >= now() - interval '30 days') AS closed_30d, "
        "EXTRACT(EPOCH FROM AVG(resolved_at - created_at) "
        "  FILTER (WHERE resolved_at IS NOT NULL)) / 3600.0 AS avg_hours_to_close "
        "FROM exception_cases",
        {"me": actor_id or -1},
    )
    activity = db.fetch_all(
        "SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, "
        "COUNT(*) FILTER (WHERE event_type = 'transition' AND to_status IN "
        "  ('resolved','dismissed')) AS closed, "
        "COUNT(*) FILTER (WHERE event_type <> 'created') AS actions "
        "FROM case_events WHERE created_at >= now() - interval '14 days' "
        "GROUP BY 1 ORDER BY 1"
    )
    return {
        "by_status": {r["status"]: r["count"] for r in by_status},
        "open_by_source": open_by,
        **row,
        "activity": activity,
    }


def _events(case_id: int) -> list[dict]:
    return db.fetch_all(
        "SELECT e.id, e.event_type, e.action, e.from_status, e.to_status, e.comment, e.payload, "
        "e.created_at, e.actor_id, u.full_name AS actor_name, u.role AS actor_role "
        "FROM case_events e LEFT JOIN app_users u ON u.id = e.actor_id "
        "WHERE e.case_id = :id ORDER BY e.created_at, e.id",
        {"id": case_id},
    )


def _context(case: dict) -> dict:
    """Source evidence for the case, so the analyst never has to leave it."""
    source, ref = case["source"], case["source_ref"]
    if source == "spend_audit":
        return {"finding": spend.finding_detail(ref)}
    if source == "reconciliation":
        return {"invoice": ledger.reconciled_invoice(ref)}
    if source == "control":
        violation = db.fetch_one(
            "SELECT rule_id, entity_type, entity_id, severity, description, detected_at "
            "FROM controls_violations WHERE 'CTRL:' || rule_id || ':' || entity_type || ':' "
            "|| entity_id = :k",
            {"k": case["finding_key"]},
        )
        ctx: dict = {"violation": violation}
        if violation and violation["entity_type"] == "vendor_invoice":
            ctx.update(ledger.invoice_context(violation["entity_id"]))
        elif violation and violation["entity_type"] == "payment":
            pay = db.fetch_one(
                "SELECT invoice_id FROM payments WHERE payment_id = :id",
                {"id": violation["entity_id"]},
            )
            if pay and pay["invoice_id"]:
                ctx.update(ledger.invoice_context(pay["invoice_id"]))
        elif violation and violation["entity_type"] == "bank_transaction":
            ctx["bank_transaction"] = db.fetch_one(
                "SELECT transaction_id, transaction_date, transaction_type, description, "
                "reference, amount, currency, counterparty FROM bank_transactions "
                "WHERE transaction_id = :id",
                {"id": violation["entity_id"]},
            )
        return ctx
    if source == "anomaly":
        return {
            "anomaly": db.fetch_one(
                "SELECT transaction_id, source_table, anomaly_type, score, severity, reason, "
                "expected_value, observed_value, recommended_action FROM anomalies "
                "WHERE 'ANOM:' || source_table || ':' || transaction_id || ':' || anomaly_type "
                "= :k LIMIT 1",
                {"k": case["finding_key"]},
            )
        }
    return {}


def get_case(case_id: int, actor: Actor | None = None) -> dict | None:
    case = db.fetch_one(f"SELECT {CASE_COLUMNS} FROM {CASE_FROM} WHERE c.id = :id", {"id": case_id})
    if not case:
        return None
    case["events"] = _events(case_id)
    case["context"] = _context(case)
    return {**case, **_permissions(case, actor)}


def _permissions(case: dict, actor: Actor | None) -> dict:
    """What the acting user may do with the case, so the UI offers only that."""
    if actor is None:
        return {"allowed_actions": [], "can_assign": False}
    state = CaseState(case["status"], case["assignee_id"], case["proposed_by"])
    return {
        "allowed_actions": workflow.allowed_actions(state, actor),
        "can_assign": _can_assign(state, actor),
    }


def _can_assign(state: CaseState, actor: Actor) -> bool:
    try:
        target = actor.id if state.assignee_id is None else None
        workflow.check_assign(state, actor, target)
        return True
    except WorkflowError:
        return False


# ---------------------------------------------------------------------------
# Commands (each runs in one transaction with the case row locked)
# ---------------------------------------------------------------------------
def _lock(conn, case_id: int, expected_version: int | None) -> dict:
    row = (
        conn.execute(
            text(
                "SELECT id, status, assignee_id, proposed_by, version FROM exception_cases "
                "WHERE id = :id FOR UPDATE"
            ),
            {"id": case_id},
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkflowError("Case not found.", 404)
    if expected_version is not None and row["version"] != expected_version:
        raise WorkflowError("This case was changed by someone else. Reload it and try again.", 409)
    return dict(row)


def _event(conn, case_id, actor_id, event_type, **fields) -> None:
    payload = fields.pop("payload", None)
    conn.execute(
        text(
            "INSERT INTO case_events (case_id, actor_id, event_type, action, from_status, "
            "to_status, comment, payload) VALUES (:case_id, :actor_id, :event_type, :action, "
            ":from_status, :to_status, :comment, CAST(:payload AS JSONB))"
        ),
        {
            "case_id": case_id,
            "actor_id": actor_id,
            "event_type": event_type,
            "action": fields.get("action"),
            "from_status": fields.get("from_status"),
            "to_status": fields.get("to_status"),
            "comment": fields.get("comment"),
            "payload": json.dumps(payload) if payload is not None else None,
        },
    )


def transition(
    case_id: int,
    actor: Actor,
    action_name: str,
    note: str | None = None,
    resolution_code: str | None = None,
    expected_version: int | None = None,
) -> None:
    with db.app_engine.begin() as conn:
        row = _lock(conn, case_id, expected_version)
        state = CaseState(row["status"], row["assignee_id"], row["proposed_by"])
        action = workflow.check_transition(state, actor, action_name, note, resolution_code)

        sets = ["status = :to", "updated_at = now()", "version = version + 1"]
        params: dict = {"id": case_id, "to": action.to_status}
        if action_name == "start" and row["assignee_id"] is None:
            sets.append("assignee_id = :actor")
            params["actor"] = actor.id
        if action_name in ("propose", "dismiss"):
            sets += ["resolution_code = :code", "resolution_note = :note"]
            params.update(code=resolution_code, note=note.strip())
        if action_name == "propose":
            sets.append("proposed_by = :actor")
            params["actor"] = actor.id
        if action.to_status in ("resolved", "dismissed"):
            sets.append("resolved_at = now()")
        if action_name in ("reject", "reopen"):
            sets += ["proposed_by = NULL", "resolved_at = NULL"]
        conn.execute(text(f"UPDATE exception_cases SET {', '.join(sets)} WHERE id = :id"), params)
        _event(
            conn,
            case_id,
            actor.id,
            "transition",
            action=action_name,
            from_status=row["status"],
            to_status=action.to_status,
            comment=note.strip() if note else None,
            payload={"resolution_code": resolution_code} if resolution_code else None,
        )
        if action_name == "start" and row["assignee_id"] is None:
            _event(conn, case_id, actor.id, "assigned", payload={"assignee_id": actor.id})


def _check_assignee(assignee_id: int | None) -> None:
    if assignee_id is not None and get_user(assignee_id) is None:
        raise WorkflowError("Unknown assignee.", 422)


def assign(
    case_id: int, actor: Actor, assignee_id: int | None, expected_version: int | None = None
) -> None:
    _check_assignee(assignee_id)
    with db.app_engine.begin() as conn:
        row = _lock(conn, case_id, expected_version)
        state = CaseState(row["status"], row["assignee_id"], row["proposed_by"])
        workflow.check_assign(state, actor, assignee_id)
        if row["assignee_id"] == assignee_id:
            return
        conn.execute(
            text(
                "UPDATE exception_cases SET assignee_id = :a, updated_at = now(), "
                "version = version + 1 WHERE id = :id"
            ),
            {"a": assignee_id, "id": case_id},
        )
        _event(
            conn,
            case_id,
            actor.id,
            "assigned",
            payload={"assignee_id": assignee_id, "previous_assignee_id": row["assignee_id"]},
        )


def _each(refs: list[CaseRef], command: Callable[[CaseRef], None]) -> dict:
    """Run a command on every case and report the ones that did not change.

    Each case keeps its own transaction, rules, version check and audit event,
    so one that a colleague just changed never blocks the others.
    """
    done, failed = [], []
    for ref in {r.id: r for r in refs}.values():
        try:
            command(ref)
            done.append(ref.id)
        except WorkflowError as exc:
            failed.append({"id": ref.id, "case_number": f"FF-{ref.id:06d}", "reason": exc.message})
    return {"done": done, "failed": failed}


def transition_many(
    refs: list[CaseRef],
    actor: Actor,
    action_name: str,
    note: str | None = None,
    resolution_code: str | None = None,
) -> dict:
    # A missing note is wrong for every case: say so once and change nothing.
    workflow.check_input(workflow.ACTIONS[action_name], note, resolution_code)
    return _each(
        refs, lambda c: transition(c.id, actor, action_name, note, resolution_code, c.version)
    )


def assign_many(refs: list[CaseRef], actor: Actor, assignee_id: int | None) -> dict:
    _check_assignee(assignee_id)
    return _each(refs, lambda c: assign(c.id, actor, assignee_id, c.version))


def comment(case_id: int, actor: Actor, body: str) -> None:
    if not body or not body.strip():
        raise WorkflowError("Comment cannot be empty.")
    if len(body) > 5000:
        raise WorkflowError("Comment is too long (5,000 characters max).")
    with db.app_engine.begin() as conn:
        _lock(conn, case_id, None)
        conn.execute(
            text("UPDATE exception_cases SET updated_at = now() WHERE id = :id"), {"id": case_id}
        )
        _event(conn, case_id, actor.id, "comment", comment=body.strip())
