"""Case filter validation tests that do not require PostgreSQL."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.routers import cases as case_routes


@pytest.fixture
def client(monkeypatch):
    def list_cases(page, **kwargs):
        return {"items": [], "total": 0, "page": page.page, "page_size": page.page_size}

    monkeypatch.setattr(case_routes.cases, "list_cases", list_cases)
    app = FastAPI()
    app.include_router(case_routes.router, prefix="/api")
    with TestClient(app) as test_client:
        yield test_client


@pytest.mark.parametrize("assignee", [None, "me", "unassigned", "1", "2147483647"])
def test_valid_assignee_filter(client, assignee):
    params = {} if assignee is None else {"assignee": assignee}
    assert client.get("/api/cases", params=params).status_code == 200


@pytest.mark.parametrize("assignee", ["bogus", "1abc", "", "²", "2147483648", "9" * 5000])
def test_invalid_assignee_filter(client, assignee):
    response = client.get("/api/cases", params={"assignee": assignee})
    assert response.status_code == 422
    assert "Invalid assignee filter" in response.json()["detail"]
