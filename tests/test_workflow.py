"""Exception-case state machine: transitions, roles, segregation of duties."""

import pytest

from backend.workflow import (
    ACTIONS,
    Actor,
    CaseState,
    WorkflowError,
    allowed_actions,
    check_assign,
    check_transition,
)

ANALYST = Actor(id=1, role="analyst")
OTHER_ANALYST = Actor(id=2, role="analyst")
APPROVER = Actor(id=4, role="approver")
ADMIN = Actor(id=5, role="admin")


def case(status="open", assignee=None, proposed_by=None):
    return CaseState(status=status, assignee_id=assignee, proposed_by=proposed_by)


def error(fn, *args, **kwargs) -> WorkflowError:
    with pytest.raises(WorkflowError) as exc:
        fn(*args, **kwargs)
    return exc.value


def test_happy_path_reaches_resolved():
    state = case()
    for actor, action, kwargs in [
        (ANALYST, "start", {}),
        (ANALYST, "propose", {"note": "Vendor refunded", "resolution_code": "recovered"}),
        (APPROVER, "approve", {}),
    ]:
        state = case(check_transition(state, actor, action, **kwargs).to_status, 1, 1)
    assert state.status == "resolved"


@pytest.mark.parametrize(
    ("status", "action"),
    [
        ("open", "approve"),
        ("open", "propose"),
        ("in_review", "start"),
        ("pending_approval", "dismiss"),
        ("resolved", "start"),
        ("dismissed", "approve"),
    ],
)
def test_invalid_transitions_conflict(status, action):
    err = error(
        check_transition, case(status), ADMIN, action, note="x", resolution_code="recovered"
    )
    assert err.status_code == 409


def test_unknown_action_is_rejected():
    assert error(check_transition, case(), ANALYST, "escalate").status_code == 422


@pytest.mark.parametrize("action", ["approve", "reject"])
def test_analyst_cannot_review(action):
    err = error(
        check_transition, case("pending_approval", proposed_by=2), ANALYST, action, note="x"
    )
    assert err.status_code == 403


def test_analyst_cannot_reopen():
    err = error(check_transition, case("resolved"), ANALYST, "reopen", note="new evidence")
    assert err.status_code == 403


def test_proposer_cannot_approve_own_resolution():
    err = error(
        check_transition, case("pending_approval", proposed_by=APPROVER.id), APPROVER, "approve"
    )
    assert err.status_code == 403
    assert "proposed" in err.message


def test_different_reviewer_can_approve():
    action = check_transition(case("pending_approval", proposed_by=ANALYST.id), APPROVER, "approve")
    assert action.to_status == "resolved"


@pytest.mark.parametrize("action", ["start", "propose", "dismiss"])
def test_analyst_cannot_act_on_someone_elses_case(action):
    state = case("open" if action == "start" else "in_review", assignee=OTHER_ANALYST.id)
    err = error(
        check_transition, state, ANALYST, action, note="x", resolution_code="false_positive"
    )
    assert err.status_code == 403


def test_analyst_may_act_on_unassigned_case():
    action = check_transition(
        case("in_review"), ANALYST, "propose", note="x", resolution_code="recovered"
    )
    assert action.to_status == "pending_approval"


@pytest.mark.parametrize("note", [None, "", "   "])
def test_note_required(note):
    err = error(
        check_transition,
        case("in_review"),
        ANALYST,
        "propose",
        note=note,
        resolution_code="recovered",
    )
    assert err.status_code == 422


def test_reject_requires_note():
    err = error(check_transition, case("pending_approval", proposed_by=1), APPROVER, "reject")
    assert err.status_code == 422


def test_resolution_code_must_be_known():
    err = error(
        check_transition, case("in_review"), ANALYST, "propose", note="x", resolution_code="magic"
    )
    assert err.status_code == 422


def test_dismiss_only_with_dismiss_codes():
    err = error(check_transition, case(), ANALYST, "dismiss", note="x", resolution_code="recovered")
    assert err.status_code == 422
    action = check_transition(
        case(), ANALYST, "dismiss", note="x", resolution_code="false_positive"
    )
    assert action.to_status == "dismissed"


def test_every_action_targets_a_known_status():
    from backend.workflow import STATUSES

    for action in ACTIONS.values():
        assert action.to_status in STATUSES
        assert action.from_statuses <= set(STATUSES)


def test_allowed_actions_by_role():
    assert allowed_actions(case(), ANALYST) == ["start", "dismiss"]
    assert allowed_actions(case("pending_approval", proposed_by=1), ANALYST) == []
    assert allowed_actions(case("pending_approval", proposed_by=1), APPROVER) == [
        "approve",
        "reject",
    ]
    # Segregation of duties hides approve from the proposer.
    assert allowed_actions(case("pending_approval", proposed_by=4), APPROVER) == ["reject"]
    assert allowed_actions(case("resolved"), ANALYST) == []
    assert allowed_actions(case("resolved"), ADMIN) == ["reopen"]


def test_analyst_can_take_and_release():
    check_assign(case(), ANALYST, ANALYST.id)
    check_assign(case(assignee=ANALYST.id), ANALYST, None)


@pytest.mark.parametrize(
    ("assignee", "target"),
    [(None, OTHER_ANALYST.id), (OTHER_ANALYST.id, ANALYST.id), (OTHER_ANALYST.id, None)],
)
def test_analyst_cannot_reassign_others(assignee, target):
    assert error(check_assign, case(assignee=assignee), ANALYST, target).status_code == 403


def test_reviewer_can_assign_anyone():
    check_assign(case(assignee=ANALYST.id), APPROVER, OTHER_ANALYST.id)


def test_closed_case_cannot_be_reassigned():
    assert error(check_assign, case("resolved"), ADMIN, ANALYST.id).status_code == 409
