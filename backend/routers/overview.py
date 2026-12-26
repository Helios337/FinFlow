from __future__ import annotations

from typing import Annotated

from anyio import to_thread
from fastapi import APIRouter, Depends, HTTPException

from ..ai import copilot
from ..deps import optional_actor
from ..schemas import AIAnswer, AIQuestion, AIQuestionsLeft
from ..services import cases, ledger, questions, spend
from ..workflow import Actor

router = APIRouter(tags=["overview"])


@router.get("/overview")
def overview(actor: Annotated[Actor | None, Depends(optional_actor)]):
    s = spend.summary()
    return {
        "cases": cases.stats(actor.id if actor else None),
        "reconciliation": ledger.reconciliation_summary(),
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
    # Built-in answers cost nothing, so only questions to a model are counted.
    counted = copilot.has_model()
    if counted and not await to_thread.run_sync(questions.take):
        if await to_thread.run_sync(questions.left):
            raise HTTPException(409, "Analyze some data first, then ask about it.")
        raise HTTPException(429, f"You have used all {questions.LIMIT} of your questions.")
    answer = await copilot.ask(q.question, [turn.model_dump() for turn in q.history])
    if counted and answer["mode"] != "llm":
        await to_thread.run_sync(questions.give_back)
    return answer


@router.get("/ai/questions", response_model=AIQuestionsLeft, tags=["ai"])
def ai_questions():
    """How many questions this visitor can still ask; left is null if they are not counted."""
    return {"limit": questions.LIMIT, "left": questions.left() if copilot.has_model() else None}
