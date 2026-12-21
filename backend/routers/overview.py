from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from ..deps import optional_actor
from ..schemas import AIAnswer, AIQuestion
from ..services import cases, ledger, spend
from ..workflow import Actor

router = APIRouter(tags=["overview"])


@router.get("/overview")
def overview(actor: Annotated[Actor | None, Depends(optional_actor)]):
    s = spend.summary()
    return {
        "cases": cases.stats(actor.id if actor else None),
        "ledger": ledger.metrics(),
        "spend": {
            k: s[k]
            for k in (
                "payments",
                "total_spend",
                "vendors",
                "departments",
                "first_date",
                "last_date",
                "total_findings",
                "total_exposure",
                "duplicate_exposure",
                "findings",
                "monthly",
                "loaded_at",
            )
        },
    }


@router.post("/ai/ask", response_model=AIAnswer, tags=["ai"])
async def ai_ask(q: AIQuestion):
    from ..ai.copilot import ask

    return await ask(q.question)
