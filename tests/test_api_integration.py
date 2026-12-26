"""API integration tests against a real PostgreSQL database.

They need the schema loaded (``python python/migrate.py``) and are skipped
when the database is unreachable, so the unit suite still runs anywhere.
Each test that mutates data works on its own throwaway case, removed at the
end with the admin role (the API role cannot delete: the audit trail is
append-only at the grant level).
"""

import uuid

import pytest
from db import get_engine as admin_engine
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from backend import db
from backend.ai.copilot import ALLOWED_TABLES, run_readonly

pytestmark = pytest.mark.integration

if not db.ping():
    pytest.skip("PostgreSQL is not reachable", allow_module_level=True)

from fastapi.testclient import TestClient  # noqa: E402

from backend.main import app  # noqa: E402

ANALYST, OTHER_ANALYST, APPROVER = 1, 2, 4
client = TestClient(app)


def as_user(user_id: int) -> dict:
    return {"X-User-Id": str(user_id)}


@pytest.fixture
def new_case():
    """Opens fresh cases, deleted after the test."""
    ids = []

    def create(title="Integration test case", severity="LOW") -> int:
        with admin_engine().begin() as conn:
            cid = conn.execute(
                text(
                    """
                    INSERT INTO exception_cases
                        (finding_key, source, source_ref, category, title, description,
                         severity, amount, currency, entity_name, due_at)
                    VALUES (:key, 'control', 'TEST', 'Integration test', :title,
                            'Created by tests/test_api_integration.py', :severity, 123.45, 'USD',
                            'TEST VENDOR', now() + interval '14 days')
                    RETURNING id
                    """
                ),
                {"key": f"TEST-{uuid.uuid4().hex}", "title": title, "severity": severity},
            ).scalar_one()
        ids.append(cid)
        return cid

    yield create
    with admin_engine().begin() as conn:
        conn.execute(text("DELETE FROM case_events WHERE case_id = ANY(:ids)"), {"ids": ids})
        conn.execute(text("DELETE FROM exception_cases WHERE id = ANY(:ids)"), {"ids": ids})


@pytest.fixture
def case_id(new_case):
    return new_case()


def act(cid, user, action, version=None, **body):
    return client.post(
        f"/api/cases/{cid}/transition",
        json={"action": action, "version": version, **body},
        headers=as_user(user),
    )


def get(cid, user=ANALYST):
    return client.get(f"/api/cases/{cid}", headers=as_user(user)).json()


def act_on_many(path, cids, user, **body):
    """What the queue sends: the cases with the version each row showed."""
    refs = [{"id": c, "version": get(c)["version"]} for c in cids]
    return client.post(f"/api/cases/{path}", json={"cases": refs, **body}, headers=as_user(user))


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "db": True}


def test_full_review_cycle_is_audited(case_id):
    r = client.get(f"/api/cases/{case_id}", headers=as_user(ANALYST))
    assert r.status_code == 200
    assert r.json()["allowed_actions"] == ["start", "dismiss"]

    # Starting review on an unassigned case takes it.
    case = act(case_id, ANALYST, "start", version=r.json()["version"]).json()
    assert case["status"] == "in_review"
    assert case["assignee_id"] == ANALYST

    r = act(
        case_id,
        ANALYST,
        "propose",
        case["version"],
        note="Refund received",
        resolution_code="recovered",
    )
    assert r.status_code == 200, r.text
    case = r.json()
    assert case["status"] == "pending_approval"
    assert "approve" not in case["allowed_actions"]

    # Segregation of duties: the approver sees approve, the proposer does not.
    as_approver = client.get(f"/api/cases/{case_id}", headers=as_user(APPROVER)).json()
    assert as_approver["allowed_actions"] == ["approve", "reject"]
    case = act(case_id, APPROVER, "approve", case["version"]).json()
    assert case["status"] == "resolved"
    assert case["resolution_code"] == "recovered"
    assert case["resolved_at"] is not None

    actions = [(e["event_type"], e["action"]) for e in case["events"]]
    assert actions == [
        ("transition", "start"),
        ("assigned", None),
        ("transition", "propose"),
        ("transition", "approve"),
    ]
    assert [e["actor_id"] for e in case["events"]] == [ANALYST, ANALYST, ANALYST, APPROVER]


def test_identity_is_required(case_id):
    assert act(case_id, None, "start").status_code in (401, 422)
    r = client.post(f"/api/cases/{case_id}/transition", json={"action": "start"})
    assert r.status_code == 401


def test_stale_version_conflicts(case_id):
    version = client.get(f"/api/cases/{case_id}").json()["version"]
    assert act(case_id, ANALYST, "start", version).status_code == 200
    r = act(
        case_id, OTHER_ANALYST, "dismiss", version, note="dup", resolution_code="duplicate_case"
    )
    assert r.status_code == 409


def test_role_and_ownership_rules(case_id):
    assert act(case_id, ANALYST, "approve").status_code == 409  # wrong state first
    assert act(case_id, ANALYST, "start").status_code == 200  # assigns it to ANALYST
    r = client.post(
        f"/api/cases/{case_id}/assign",
        json={"assignee_id": OTHER_ANALYST},
        headers=as_user(OTHER_ANALYST),
    )
    assert r.status_code == 403  # analysts cannot take someone else's case
    r = act(case_id, OTHER_ANALYST, "propose", note="x", resolution_code="recovered")
    assert r.status_code == 403
    r = act(case_id, ANALYST, "propose", note="x", resolution_code="recovered")
    assert r.status_code == 200
    assert act(case_id, ANALYST, "approve").status_code == 403
    assert act(case_id, APPROVER, "reject").status_code == 422  # note required


def test_comment_is_recorded(case_id):
    r = client.post(
        f"/api/cases/{case_id}/comments",
        json={"body": "Called the vendor"},
        headers=as_user(ANALYST),
    )
    assert r.status_code == 200
    assert r.json()["events"][-1]["comment"] == "Called the vendor"


def test_many_cases_change_together_and_each_is_audited(new_case):
    cids = [new_case() for _ in range(3)]
    r = act_on_many("assign", cids, ANALYST, assignee_id=ANALYST)
    assert r.status_code == 200, r.text
    assert r.json() == {"done": cids, "failed": []}

    note = "Same bank holiday"
    r = act_on_many(
        "transition",
        cids,
        ANALYST,
        action="dismiss",
        note=note,
        resolution_code="false_positive",
    )
    assert r.json() == {"done": cids, "failed": []}
    for cid in cids:
        case = get(cid)
        assert (case["status"], case["assignee_id"]) == ("dismissed", ANALYST)
        assert case["resolution_code"] == "false_positive"
        assert [(e["event_type"], e["actor_id"], e["comment"]) for e in case["events"]] == [
            ("assigned", ANALYST, None),
            ("transition", ANALYST, note),
        ]


def test_a_case_that_cannot_change_does_not_block_the_others(new_case):
    mine, theirs, stale = new_case(), new_case(), new_case()
    act(theirs, OTHER_ANALYST, "start")
    refs = [{"id": c, "version": get(c)["version"]} for c in (mine, theirs, stale)]
    client.post(
        f"/api/cases/{stale}/assign", json={"assignee_id": ANALYST}, headers=as_user(ANALYST)
    )
    refs.append({"id": 2_000_000_000, "version": 1})

    r = client.post(
        "/api/cases/transition",
        json={
            "cases": refs,
            "action": "dismiss",
            "note": "Rule misfired",
            "resolution_code": "false_positive",
        },
        headers=as_user(ANALYST),
    )
    assert r.status_code == 200, r.text
    assert r.json()["done"] == [mine]
    assert {f["id"]: f["reason"] for f in r.json()["failed"]} == {
        theirs: "This case is assigned to someone else.",
        stale: "This case was changed by someone else. Reload it and try again.",
        2_000_000_000: "Case not found.",
    }
    assert [get(c)["status"] for c in (mine, theirs, stale)] == ["dismissed", "in_review", "open"]


@pytest.mark.parametrize(
    "body",
    [
        {"action": "dismiss", "resolution_code": "false_positive"},  # no note
        {"action": "dismiss", "note": "x", "resolution_code": "recovered"},  # not a dismissal
        {"action": "approve"},  # needs a look at each case
    ],
)
def test_an_incomplete_bulk_request_changes_nothing(new_case, body):
    cids = [new_case(), new_case()]
    assert act_on_many("transition", cids, APPROVER, **body).status_code == 422
    assert [get(c)["status"] for c in cids] == ["open", "open"]


def test_assigning_many_checks_the_assignee_and_the_role(new_case):
    cids = [new_case(), new_case()]
    assert act_on_many("assign", cids, APPROVER, assignee_id=999_999).status_code == 422
    # Analysts take cases for themselves, not for colleagues; approvers may hand them out.
    r = act_on_many("assign", cids, ANALYST, assignee_id=OTHER_ANALYST).json()
    assert (r["done"], len(r["failed"])) == ([], 2)
    r = act_on_many("assign", cids, APPROVER, assignee_id=OTHER_ANALYST).json()
    assert r["done"] == cids
    assert [get(c)["assignee_id"] for c in cids] == [OTHER_ANALYST, OTHER_ANALYST]


def test_queue_rows_say_what_the_user_may_do(new_case):
    title = f"Permissions {uuid.uuid4().hex}"
    cid = new_case(title)
    act(cid, OTHER_ANALYST, "start")

    def row(user):
        r = client.get("/api/cases", params={"q": title}, headers=as_user(user))
        [case] = r.json()["items"]
        return case["allowed_actions"], case["can_assign"]

    assert row(OTHER_ANALYST) == (["propose", "dismiss"], True)
    assert row(ANALYST) == ([], False)
    assert row(APPROVER) == (["propose", "dismiss"], True)


def test_severity_sorts_from_high_to_low(new_case):
    tag = f"Sorted {uuid.uuid4().hex}"
    for severity in ("MEDIUM", "LOW", "HIGH"):
        new_case(tag, severity)

    def order(sort):
        r = client.get("/api/cases", params={"q": tag, "sort": sort})
        return [c["severity"] for c in r.json()["items"]]

    assert order("-severity") == ["HIGH", "MEDIUM", "LOW"]
    assert order("severity") == ["LOW", "MEDIUM", "HIGH"]
    assert order(None) == ["HIGH", "MEDIUM", "LOW"]


def test_search_takes_wildcards_literally(new_case):
    tag = uuid.uuid4().hex
    discount = new_case(f"100% off {tag}")
    new_case(f"1000 off {tag}")
    r = client.get("/api/cases", params={"q": f"100% off {tag}"})
    assert [c["id"] for c in r.json()["items"]] == [discount]
    assert client.get("/api/cases", params={"q": f"%{tag}"}).json()["total"] == 0


def test_search_by_case_number(case_id):
    r = client.get("/api/cases", params={"q": f"ff-{case_id:06d}"})
    assert [c["id"] for c in r.json()["items"]] == [case_id]


@pytest.mark.parametrize("number", ["²", "9" * 30, "9" * 5000])
def test_search_for_an_impossible_case_number_finds_nothing(number):
    r = client.get("/api/cases", params={"q": f"FF-{number}"})
    assert r.status_code == 200
    assert r.json()["total"] == 0


def test_case_list_filters_and_pagination():
    r = client.get("/api/cases", params={"status": "open", "page_size": 5})
    body = r.json()
    assert r.status_code == 200
    assert len(body["items"]) <= 5
    assert all(c["status"] == "open" for c in body["items"])
    assert body["page_size"] == 5
    assert client.get("/api/cases", params={"page_size": 1000}).status_code == 422
    assert client.get("/api/cases", params={"page": 10**20}).status_code == 422


def test_case_list_assignee_filters(new_case):
    tag = uuid.uuid4().hex
    assigned = new_case(f"Assignee filter {tag}")
    unassigned = new_case(f"Assignee filter {tag}")
    r = client.post(
        f"/api/cases/{assigned}/assign",
        json={"assignee_id": ANALYST},
        headers=as_user(ANALYST),
    )
    assert r.status_code == 200, r.text

    def case_ids(**params):
        r = client.get("/api/cases", params={"q": tag, **params}, headers=as_user(ANALYST))
        assert r.status_code == 200, r.text
        return {case["id"] for case in r.json()["items"]}

    assert case_ids() == {assigned, unassigned}
    assert case_ids(assignee="me") == {assigned}
    assert case_ids(assignee="unassigned") == {unassigned}
    assert case_ids(assignee=str(ANALYST)) == {assigned}


@pytest.mark.parametrize("headers", [{}, as_user(999_999)])
def test_my_cases_need_a_known_user(headers):
    r = client.get("/api/cases", params={"assignee": "me"}, headers=headers)
    assert r.status_code == 401


@pytest.mark.parametrize("assignee", ["bogus", "1abc", "", "²", "2147483648", "9" * 5000])
def test_case_list_rejects_invalid_assignee(assignee):
    r = client.get("/api/cases", params={"assignee": assignee})
    assert r.status_code == 422
    assert r.json()["detail"] == (
        "Invalid assignee filter. Use 'me', 'unassigned', or a numeric user ID."
    )


@pytest.mark.parametrize(
    "path",
    [
        "/api/overview",
        "/api/cases/stats",
        "/api/spend/summary",
        "/api/spend/findings?rule_id=SA1&page_size=5",
        "/api/spend/payments?page_size=5",
        "/api/ledger/metrics",
        "/api/ledger/reconciliation?page_size=5",
        "/api/ledger/controls/summary",
        "/api/ledger/anomalies/summary",
        "/api/ledger/vendors?page_size=5",
    ],
)
def test_read_endpoints(path):
    assert client.get(path).status_code == 200


def test_api_role_cannot_rewrite_the_audit_trail(case_id):
    act(case_id, ANALYST, "start")
    with pytest.raises(DBAPIError, match="permission denied"), db.app_engine.begin() as conn:
        conn.execute(
            text("UPDATE case_events SET comment = 'tampered' WHERE case_id = :id"), {"id": case_id}
        )
    with pytest.raises(DBAPIError, match="permission denied"), db.app_engine.begin() as conn:
        conn.execute(text("DELETE FROM exception_cases WHERE id = :id"), {"id": case_id})


def test_copilot_role_is_read_only():
    with pytest.raises(DBAPIError, match="permission denied"), db.ro_engine.begin() as conn:
        conn.execute(text("UPDATE exception_cases SET title = 'x' WHERE false"))


def test_copilot_role_reads_only_the_allowlisted_tables():
    """The grants in sql/readonly_role.sql and ALLOWED_TABLES must not drift apart."""
    with db.ro_engine.connect() as conn:
        readable = conn.execute(
            text(
                "SELECT relname FROM pg_class "
                "WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v', 'm', 'p', 'f') "
                "AND has_any_column_privilege(oid, 'SELECT')"
            )
        ).scalars()
        assert set(readable) == ALLOWED_TABLES


def test_copilot_role_gets_no_access_to_new_tables():
    with admin_engine().connect() as conn, conn.begin() as tx:
        conn.execute(text("CREATE TABLE copilot_grant_probe (id INT)"))
        assert not conn.execute(
            text("SELECT has_table_privilege('financeops_ro', 'copilot_grant_probe', 'SELECT')")
        ).scalar_one()
        tx.rollback()


def test_copilot_query_on_a_hidden_table_is_denied_by_the_database():
    """Even SQL that never went through validate_sql cannot read app_users."""
    with pytest.raises(DBAPIError, match="permission denied"):
        run_readonly("SELECT u.email FROM vendors v, app_users u")


def test_copilot_runs_extract_queries():
    assert run_readonly("SELECT EXTRACT(YEAR FROM invoice_date) AS y FROM vendor_invoices")


@pytest.mark.parametrize(
    "question",
    [
        "Duplicate payments in Chicago spend",
        "Spend by department",
        "How many open cases are there by status?",
        "Top vendors by outstanding payables",
        "Overdue invoices",
        "Reconciliation match rate",
        "Anomalies by type",
        "Inventory value by warehouse",
    ],
)
def test_copilot_answers_builtin_questions(question, monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    r = client.post("/api/ai/ask", json={"question": question})
    assert r.status_code == 200
    assert r.json()["rows"]
