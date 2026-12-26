"""API integration tests against a real PostgreSQL database.

They need the schema loaded (``python python/migrate.py``) and are skipped
when the database is unreachable, so the unit suite still runs anywhere.
Each test that mutates data works on its own throwaway case, removed at the
end with the admin role (the API role cannot delete: the audit trail is
append-only at the grant level).
"""

import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pandas as pd
import pytest
from db import get_engine as admin_engine
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from backend import db
from backend.ai import copilot
from backend.ai.copilot import ALLOWED_TABLES, run_readonly
from backend.services import questions

pytestmark = pytest.mark.integration

if not db.ping():
    pytest.skip("PostgreSQL is not reachable", allow_module_level=True)

from fastapi.testclient import TestClient  # noqa: E402

from backend.deps import WORKSPACE_COOKIE  # noqa: E402
from backend.main import app  # noqa: E402

ANALYST, OTHER_ANALYST, APPROVER = 1, 2, 4
client = TestClient(app)
WORKSPACE = uuid.uuid4().hex
client.cookies.set(WORKSPACE_COOKIE, WORKSPACE)
EXAMPLE = (
    Path(__file__).resolve().parent.parent / "frontend/public/example-payments.csv"
).read_text()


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
                        (workspace_id, finding_key, source, source_ref, category, title,
                         description, severity, amount, currency, entity_name, due_at)
                    VALUES (:workspace, :key, 'control', 'TEST', 'Integration test', :title,
                            'Created by tests/test_api_integration.py', :severity, 123.45, 'USD',
                            'TEST VENDOR', now() + interval '14 days')
                    RETURNING id
                    """
                ),
                {
                    "workspace": WORKSPACE,
                    "key": f"TEST-{uuid.uuid4().hex}",
                    "title": title,
                    "severity": severity,
                },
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


@pytest.fixture
def visitor():
    """Opens browsers that share nothing; what they analyze is deleted after the test."""
    browsers = []

    def create() -> TestClient:
        browsers.append(TestClient(app))
        return browsers[-1]

    yield create
    with admin_engine().begin() as conn:
        for browser in browsers:
            workspace = browser.cookies.get(WORKSPACE_COOKIE) or "none"
            conn.execute(text("SELECT set_config('app.workspace', :id, true)"), {"id": workspace})
            conn.execute(
                text("SELECT clear_results('spend_audit'), clear_results('reconciliation')")
            )
            conn.execute(
                text("DELETE FROM ai_questions WHERE workspace_id = :id"), {"id": workspace}
            )


def analyze(browser: TestClient, data: str = EXAMPLE):
    return browser.post("/api/analyze", json={"data": data})


def totals(browser: TestClient) -> tuple[int, int, int]:
    overview = browser.get("/api/overview").json()
    cases = browser.get("/api/cases").json()["total"]
    return overview["spend"]["payments"], overview["spend"]["total_findings"], cases


def test_a_new_visitor_starts_with_nothing(visitor):
    browser = visitor()
    assert totals(browser) == (0, 0, 0)
    # A made-up cookie does not open the pipeline's rows or break the page.
    for made_up in ("pipeline", "none", "%27 OR 1=1", "x" * 32):
        browser.cookies.set(WORKSPACE_COOKIE, made_up)
        assert totals(browser) == (0, 0, 0)
    browser.cookies.clear()


def test_analyzing_opens_cases_that_can_be_worked(visitor):
    browser = visitor()
    r = analyze(browser)
    assert r.status_code == 200, r.text
    assert "HttpOnly" in r.headers["set-cookie"]
    payments, findings, cases = totals(browser)
    assert r.json() == {"payments": payments, "findings": findings}
    assert payments == EXAMPLE.count("\n") - 1
    assert 0 < cases <= findings

    case = browser.get("/api/cases").json()["items"][0]
    r = browser.post(
        f"/api/cases/{case['id']}/transition", json={"action": "start"}, headers=as_user(ANALYST)
    )
    assert r.json()["status"] == "in_review"
    assert r.json()["context"]["finding"]["payments"]


def test_visitors_never_see_each_other(visitor):
    mine, theirs = visitor(), visitor()
    analyze(mine)
    case = mine.get("/api/cases").json()["items"][0]
    finding = mine.get("/api/spend/findings").json()["items"][0]
    assert totals(theirs) == (0, 0, 0)

    # The same file again, so equal payment and finding keys must not clash either.
    assert analyze(theirs).status_code == 200
    assert totals(theirs) == totals(mine)
    paths = {
        "transition": {"action": "start"},
        "assign": {"assignee_id": 1},
        "comments": {"body": "x"},
    }
    assert theirs.get(f"/api/cases/{case['id']}").status_code == 404
    for path, body in paths.items():
        r = theirs.post(f"/api/cases/{case['id']}/{path}", json=body, headers=as_user(ANALYST))
        assert r.status_code == 404
    seen = mine.get(f"/api/spend/findings/{finding['finding_key']}").json()
    assert len(seen["payments"]) == finding["payment_count"]


def test_new_data_replaces_only_the_same_visitors_results(visitor):
    mine, theirs = visitor(), visitor()
    analyze(mine)
    analyze(theirs)
    before = totals(theirs)
    assert analyze(mine, "vendor_name,amount,check_date\nACME,5,2026-01-02").status_code == 200
    assert totals(mine) == (1, 0, 0)
    assert totals(theirs) == before
    with admin_engine().connect() as conn:
        events = "SELECT count(*) FROM case_events WHERE workspace_id = :id"
        workspace = {"id": mine.cookies.get(WORKSPACE_COOKIE)}
        assert conn.execute(text(events), workspace).scalar_one() == 0


LEDGER = {
    field: (
        Path(__file__).resolve().parent.parent / f"frontend/public/example-{name}.csv"
    ).read_text()
    for field, name in {
        "invoices": "invoices",
        "payments": "invoice-payments",
        "bank_transactions": "bank-transactions",
    }.items()
}


def test_reconciling_shows_every_outcome_with_its_evidence(visitor):
    browser = visitor()
    r = browser.post("/api/reconcile", json=LEDGER)
    assert r.status_code == 200, r.text
    summary = browser.get("/api/overview").json()["reconciliation"]
    assert {s["status"] for s in summary} == {
        "MATCHED",
        "MISSING_PAYMENT",
        "PARTIAL_PAYMENT",
        "AMOUNT_MISMATCH",
        "DUPLICATE",
        "MISSING_BANK_TRANSACTION",
        "CURRENCY_MISMATCH",
        "BANK_UNDERPAID",
        "WRONG_PAYEE",
        "LATE_PAYMENT",
    }
    assert sum(s["count"] for s in summary) == r.json()["invoices"]
    assert r.json()["unknown_payments"] == 0

    cases = browser.get("/api/cases", params={"page_size": 100}).json()
    assert cases["total"] == r.json()["exceptions"]
    partial = browser.get("/api/ledger/reconciliation", params={"status": "PARTIAL_PAYMENT"})
    invoice = partial.json()["items"][0]
    case = browser.get(f"/api/cases/{invoice['case_id']}").json()
    assert case["context"]["invoice"]["invoice_id"] == invoice["invoice_id"]
    [payment] = case["context"]["invoice"]["payments"]
    assert payment["amount"] < invoice["total_amount"]
    found = browser.get("/api/ledger/reconciliation", params={"q": payment["payment_id"]}).json()
    assert [i["invoice_id"] for i in found["items"]] == [invoice["invoice_id"]]
    answer = browser.post("/api/ai/ask", json={"question": "How many invoices by status?"}).json()
    assert sum(row["invoices"] for row in answer["rows"]) == r.json()["invoices"]

    question = {"question": "Which vendors have duplicate invoices?"}
    answer = browser.post("/api/ai/ask", json=question).json()
    twice = browser.get("/api/ledger/reconciliation", params={"status": "DUPLICATE"}).json()
    assert {row["invoice_id"] for row in answer["rows"]} == {
        i["invoice_id"] for i in twice["items"]
    }


def test_the_two_analyses_do_not_replace_each_other(visitor):
    browser, stranger = visitor(), visitor()
    analyze(browser)
    payments_only = totals(browser)
    counts = browser.post("/api/reconcile", json=LEDGER).json()
    both = payments_only[2] + counts["exceptions"]
    assert totals(browser) == (*payments_only[:2], both)
    # Repeating either one gives the same picture again.
    analyze(browser)
    browser.post("/api/reconcile", json=LEDGER)
    assert totals(browser) == (*payments_only[:2], both)

    bad = browser.post("/api/reconcile", json={**LEDGER, "payments": "x"})
    assert bad.status_code == 422
    assert bad.json()["detail"].startswith("Payments\nMissing columns: invoice_id")
    assert totals(browser)[2] == both

    assert stranger.get("/api/ledger/reconciliation").json()["total"] == 0
    assert stranger.get("/api/overview").json()["reconciliation"] == []


def test_the_vendor_list_joins_invoices_and_payments(visitor):
    browser, stranger = visitor(), visitor()
    analyze(
        browser, 'vendor_name,amount,check_date\n"ACME, INC.",5000,2026-01-02\nZed,7,2026-01-02'
    )
    tables = {
        "invoices": "invoice_id,vendor_name,invoice_date,total_amount,currency\n"
        "1,Acme Inc,2026-01-02,100,USD\n2,ACME,2026-02-02,80,EUR\n3,Acme,2026-03-02,30,USD\n"
        "4,Beta,2026-01-02,10,USD",
        "payments": "invoice_id,amount,bank_reference\n1,60,R1\n4,10,R2",
        "bank_transactions": "reference,amount\nR1,-60\nR2,-10",
    }
    assert browser.post("/api/reconcile", json=tables).status_code == 200
    vendors = browser.get("/api/ledger/vendors").json()["items"]
    # Which spelling of Acme is shown depends on the sort order of the database.
    assert [v["vendor_name"].upper() for v in vendors] == ["ACME", "BETA", "ZED"]
    acme, beta, zed = vendors
    assert (acme["payments"], acme["paid"], acme["invoices"], acme["problems"]) == (1, 5000, 3, 1)
    # 40 left of invoice 1 and all of invoice 3; euros stay apart.
    assert acme["unpaid"] == [{"currency": "EUR", "amount": 80}, {"currency": "USD", "amount": 70}]
    assert (beta["paid"], beta["unpaid"], beta["problems"]) == (None, [], 0)
    assert (zed["invoices"], zed["payments"]) == (0, 1)

    for sort in ("vendor", "problems", "invoices", "payments", "paid"):
        assert browser.get("/api/ledger/vendors", params={"sort": f"-{sort}"}).status_code == 200
    assert browser.get("/api/ledger/vendors", params={"q": "bet"}).json()["total"] == 1
    own = browser.get("/api/ledger/reconciliation", params={"vendor_key": acme["vendor_key"]})
    assert own.json()["total"] == 3
    assert stranger.get("/api/ledger/vendors").json()["total"] == 0


def test_a_session_without_a_workspace_sees_and_writes_nothing():
    engine = create_engine(db.C.DB_APP_URL)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT current_workspace()")).scalar_one() is None
        assert conn.execute(text("SELECT count(*) FROM public_payments")).scalar_one() == 0
        with pytest.raises(DBAPIError, match="row-level security"):
            conn.execute(
                text("INSERT INTO case_events (case_id, event_type) VALUES (1, 'comment')")
            )
    engine.dispose()
    with admin_engine().connect() as conn:
        assert conn.execute(text("SELECT current_workspace()")).scalar_one() == "pipeline"


def test_submitting_twice_at_once_keeps_one_result(visitor):
    browser = visitor()
    analyze(browser)
    with ThreadPoolExecutor(4) as pool:
        posts = [pool.submit(browser.post, "/api/reconcile", json=LEDGER) for _ in range(6)]
        assert [p.result().status_code for p in posts] == [200] * 6
    summary = browser.get("/api/overview").json()["reconciliation"]
    assert sum(s["count"] for s in summary) == posts[0].result().json()["invoices"]


def test_rejected_data_keeps_the_earlier_results(visitor):
    browser = visitor()
    analyze(browser)
    before = totals(browser)
    r = analyze(browser, "vendor_name,amount,check_date\nACME,five,2026-01-02")
    assert r.status_code == 422
    assert r.json()["detail"] == 'Row 2: amount "five" is not a number like 1234.50.'
    assert totals(browser) == before


def test_a_pipeline_run_leaves_visitors_alone(visitor):
    import case_sync
    import spend_audit

    browser = visitor()
    analyze(browser)
    before = totals(browser)
    with admin_engine().connect() as conn:
        findings = pd.read_sql("SELECT * FROM audit_findings WHERE workspace_id = 'pipeline'", conn)
    spend_audit.persist(findings[spend_audit.FINDING_COLUMNS])
    case_sync.sync()
    assert totals(browser) == before
    assert browser.get("/api/cases", params={"status": "dismissed"}).json()["total"] == 0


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
        "Which vendors have the most duplicate payments?",
        "Top vendors by spend",
        "Show spend by department",
        "How many open cases are there by status?",
    ],
)
def test_copilot_answers_from_the_visitors_own_data(question, monkeypatch, visitor):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    browser, stranger = visitor(), visitor()
    analyze(browser)
    ask = {"question": question}
    assert browser.post("/api/ai/ask", json=ask).json()["rows"]
    assert stranger.post("/api/ai/ask", json=ask).json()["rows"] == []


def test_the_ai_reads_only_the_data_of_the_visitor_who_asks(monkeypatch, visitor):
    """The model's queries run in other threads: they must stay in the visitor's workspace."""
    browser, stranger = visitor(), visitor()
    analyze(browser)
    analyze(stranger, "vendor_name,amount,check_date\nZed,7,2026-01-02")
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    # A colon and a trailing comment must survive on the way to PostgreSQL.
    sql = "SELECT vendor_name, '10:30' AS t FROM public_payments -- all of them"

    async def post(self, url, json):
        done = json["messages"][-1]["role"] == "tool"
        function = {"name": "run_sql", "arguments": f'{{"sql": "{sql}", "show_table": true}}'}
        message = (
            {"content": "Done."} if done else {"tool_calls": [{"id": "1", "function": function}]}
        )
        request = httpx.Request("POST", "https://ai.test")
        return httpx.Response(200, json={"choices": [{"message": message}]}, request=request)

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    ask = {"question": "List my payments", "history": [{"question": "Hi", "answer": "Hello"}]}
    own, other = (b.post("/api/ai/ask", json=ask).json() for b in (browser, stranger))
    assert own["mode"] == other["mode"] == "llm"
    assert own["rows"] and own["rows"][0]["t"] == "10:30"
    assert [r["vendor_name"] for r in other["rows"]] == ["Zed"]
    assert "Zed" not in {r["vendor_name"] for r in own["rows"]}
    assert (
        browser.post("/api/ai/ask", json={**ask, "history": ask["history"] * 7}).status_code == 422
    )


@pytest.fixture
def model(monkeypatch):
    """An AI model that answers at once, or fails while model["fails"] is set."""
    state = {"fails": False, "asked": 0}

    async def answer(provider, question, history):
        state["asked"] += 1
        if state["fails"]:
            raise ValueError("no answer")
        return copilot._answer(question, None, [], "Fine.", "llm")

    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    monkeypatch.setattr(copilot, "_ask_model", answer)
    return state


ASK = {"question": "Is all well?"}


def questions_left(browser) -> int | None:
    return browser.get("/api/ai/questions").json()["left"]


def test_each_visitor_can_ask_fifteen_questions(model, visitor):
    browser, stranger = visitor(), visitor()
    analyze(browser)
    analyze(stranger)
    assert questions_left(browser) == questions.LIMIT == 15
    for left in range(14, -1, -1):
        assert browser.post("/api/ai/ask", json=ASK).status_code == 200
        assert questions_left(browser) == left
    refused = browser.post("/api/ai/ask", json=ASK)
    assert (refused.status_code, model["asked"]) == (429, 15)
    assert refused.json()["detail"] == "You have used all 15 of your questions."
    # New data does not bring new questions, and nobody else is affected.
    analyze(browser)
    assert browser.post("/api/ai/ask", json=ASK).status_code == 429
    assert questions_left(stranger) == 15


def test_questions_sent_at_once_cannot_pass_the_limit(model, visitor, monkeypatch):
    monkeypatch.setattr(questions, "LIMIT", 3)
    browser = visitor()
    analyze(browser)
    with ThreadPoolExecutor(8) as pool:
        sent = pool.map(lambda _: browser.post("/api/ai/ask", json=ASK).status_code, range(8))
        assert sorted(sent) == [200] * 3 + [429] * 5
    assert model["asked"] == 3


def test_only_answers_of_the_ai_count(model, visitor, monkeypatch):
    browser, stranger = visitor(), visitor()
    analyze(browser)
    model["fails"] = True
    assert browser.post("/api/ai/ask", json=ASK).json()["mode"] == "rule_based"
    assert questions_left(browser) == 15
    # A made-up cookie holds no data, so it brings no questions either.
    stranger.cookies.set(WORKSPACE_COOKIE, uuid.uuid4().hex)
    assert stranger.post("/api/ai/ask", json=ASK).status_code == 409
    assert model["asked"] == 1
    monkeypatch.delenv("OPENROUTER_API_KEY")
    assert browser.post("/api/ai/ask", json=ASK).status_code == 200
    assert questions_left(browser) is None


def test_copilot_role_cannot_discard_data():
    with pytest.raises(DBAPIError, match="permission denied"), db.ro_engine.begin() as conn:
        conn.execute(text("SELECT clear_results('spend_audit')"))
