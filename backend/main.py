"""FinFlow API."""

from __future__ import annotations

import logging
import os

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import db
from .deps import current_workspace
from .routers import analyze, cases, ledger, overview, spend
from .workflow import WorkflowError

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))

app = FastAPI(
    title="FinFlow API",
    version="2.0.0",
    description=(
        "Checks the payments you submit for duplicates and other problems, and tracks each "
        "finding through an audited case workflow."
    ),
)

origins = [o for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-User-Id"],
)


@app.exception_handler(WorkflowError)
async def workflow_error(_: Request, exc: WorkflowError):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})


api = APIRouter(prefix="/api", dependencies=[Depends(current_workspace)])


@api.get("/health", tags=["meta"])
def health():
    ok = db.ping()
    return JSONResponse(
        status_code=200 if ok else 503, content={"status": "ok" if ok else "degraded", "db": ok}
    )


for r in (analyze.router, overview.router, cases.router, spend.router, ledger.router):
    api.include_router(r)
app.include_router(api)
