"""Request dependencies."""

from __future__ import annotations

import re
from typing import Annotated

from fastapi import Cookie, Header, HTTPException

from . import db
from .services import cases
from .workflow import Actor

WORKSPACE_COOKIE = "finflow_workspace"


# async, so that the endpoint runs in the context this sets.
async def current_workspace(
    cookie: Annotated[str | None, Cookie(alias=WORKSPACE_COOKIE)] = None,
) -> str | None:
    """The visitor's workspace: a random id that only their browser holds. There
    is none until they analyze something."""
    found = cookie if cookie and re.fullmatch(r"[0-9a-f]{32}", cookie) else None
    db.workspace.set(found or "none")
    return found


def current_actor(x_user_id: Annotated[int | None, Header()] = None) -> Actor:
    """Demo identity: the acting user is chosen in the UI and sent as
    X-User-Id. This enforces roles but is not authentication."""
    if x_user_id is None:
        raise HTTPException(401, "Select a user (X-User-Id header) to perform this action.")
    user = cases.get_user(x_user_id)
    if user is None:
        raise HTTPException(401, "Unknown or inactive user.")
    return Actor(id=user["id"], role=user["role"])


def optional_actor(x_user_id: Annotated[int | None, Header()] = None) -> Actor | None:
    if x_user_id is None:
        return None
    user = cases.get_user(x_user_id)
    return Actor(id=user["id"], role=user["role"]) if user else None
