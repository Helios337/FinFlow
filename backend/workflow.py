"""Exception-case workflow: states, actions and permission rules.

Pure logic with no database access, so the rules are unit-testable and the
API layer only has to persist the outcome. See docs/spec_v2.md.

    open --start--> in_review --propose--> pending_approval --approve--> resolved
      \\                |  ^                       |
       \\--dismiss------+  +--------reject---------+
                    resolved / dismissed --reopen--> in_review
"""

from __future__ import annotations

from dataclasses import dataclass

STATUSES = ("open", "in_review", "pending_approval", "resolved", "dismissed")
OPEN_STATUSES = ("open", "in_review", "pending_approval")
ROLES = ("analyst", "approver", "admin")
REVIEWER_ROLES = frozenset({"approver", "admin"})

RESOLUTION_CODES = {
    "recovered": "Funds recovered from counterparty",
    "credit_note": "Credit note requested or received",
    "corrected_in_source": "Corrected in the source system",
    "valid_explained": "Valid - supporting documents explain it",
    "false_positive": "False positive - rule misfired",
    "duplicate_case": "Duplicate of another case",
    "write_off": "Written off (below recovery threshold)",
}
DISMISS_CODES = frozenset({"valid_explained", "false_positive", "duplicate_case"})


@dataclass(frozen=True)
class Action:
    name: str
    label: str
    from_statuses: frozenset[str]
    to_status: str
    roles: frozenset[str]
    needs_note: bool = False
    needs_resolution: bool = False


ACTIONS: dict[str, Action] = {
    a.name: a
    for a in (
        Action("start", "Start review", frozenset({"open"}), "in_review", frozenset(ROLES)),
        Action(
            "propose",
            "Propose resolution",
            frozenset({"in_review"}),
            "pending_approval",
            frozenset(ROLES),
            needs_note=True,
            needs_resolution=True,
        ),
        Action(
            "approve",
            "Approve",
            frozenset({"pending_approval"}),
            "resolved",
            REVIEWER_ROLES,
        ),
        Action(
            "reject",
            "Send back",
            frozenset({"pending_approval"}),
            "in_review",
            REVIEWER_ROLES,
            needs_note=True,
        ),
        Action(
            "dismiss",
            "Dismiss",
            frozenset({"open", "in_review"}),
            "dismissed",
            frozenset(ROLES),
            needs_note=True,
            needs_resolution=True,
        ),
        Action(
            "reopen",
            "Reopen",
            frozenset({"resolved", "dismissed"}),
            "in_review",
            REVIEWER_ROLES,
            needs_note=True,
        ),
    )
}


class WorkflowError(Exception):
    """A rule violation. ``status_code`` is the HTTP status to report."""

    def __init__(self, message: str, status_code: int = 422):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class Actor:
    id: int
    role: str


@dataclass(frozen=True)
class CaseState:
    status: str
    assignee_id: int | None
    proposed_by: int | None


def check_transition(
    case: CaseState,
    actor: Actor,
    action_name: str,
    note: str | None = None,
    resolution_code: str | None = None,
) -> Action:
    """Validate an action and return it, or raise WorkflowError."""
    action = ACTIONS.get(action_name)
    if action is None:
        raise WorkflowError(f"Unknown action '{action_name}'.")
    if case.status not in action.from_statuses:
        raise WorkflowError(
            f"Cannot {action.label.lower()} a case that is {case.status.replace('_', ' ')}.",
            status_code=409,
        )
    if actor.role not in action.roles:
        raise WorkflowError(f"Only an approver or admin can {action.label.lower()}.", 403)
    # Analysts work only their own or unassigned cases.
    if (
        action_name in ("start", "propose", "dismiss")
        and actor.role == "analyst"
        and case.assignee_id not in (None, actor.id)
    ):
        raise WorkflowError("This case is assigned to someone else.", 403)
    # Segregation of duties: whoever proposed a resolution cannot approve it.
    if action_name == "approve" and case.proposed_by == actor.id:
        raise WorkflowError("You cannot approve a resolution you proposed.", 403)
    check_input(action, note, resolution_code)
    return action


def check_input(action: Action, note: str | None, resolution_code: str | None) -> None:
    """Validate what the actor typed, which does not depend on the case."""
    if action.needs_note and not (note and note.strip()):
        raise WorkflowError("A note is required for this action.")
    if action.needs_resolution:
        if resolution_code not in RESOLUTION_CODES:
            raise WorkflowError("A valid resolution code is required.")
        if action.name == "dismiss" and resolution_code not in DISMISS_CODES:
            raise WorkflowError("Dismiss only with: " + ", ".join(sorted(DISMISS_CODES)) + ".")


def check_assign(case: CaseState, actor: Actor, assignee_id: int | None) -> None:
    """Analysts may take an unassigned case or release their own; approvers and
    admins may assign anyone."""
    if case.status not in OPEN_STATUSES:
        raise WorkflowError("Closed cases cannot be reassigned.", 409)
    if actor.role in REVIEWER_ROLES:
        return
    taking = assignee_id == actor.id and case.assignee_id is None
    releasing = assignee_id is None and case.assignee_id == actor.id
    if not (taking or releasing):
        raise WorkflowError("Analysts can only take unassigned cases or release their own.", 403)


def allowed_actions(case: CaseState, actor: Actor) -> list[str]:
    """Actions the actor could take right now (ignoring note/resolution input)."""
    out = []
    for name, action in ACTIONS.items():
        try:
            check_transition(
                case,
                actor,
                name,
                note="x",
                resolution_code="false_positive" if name == "dismiss" else "recovered",
            )
        except WorkflowError:
            continue
        out.append(action.name)
    return out
