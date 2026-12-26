"""Case filter validation tests that do not require PostgreSQL."""

from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.deps import optional_actor
from backend.routers import cases as case_routes
from backend.workflow import Actor


@pytest.fixture
def client(monkeypatch):
    def list_cases(page, **kwargs):
        return {"items": [], "total": 0, "page": page.page, "page_size": page.page_size}

    service = Mock(side_effect=list_cases)
    monkeypatch.setattr(case_routes.cases, "list_cases", service)
    app = FastAPI()
    app.include_router(case_routes.router, prefix="/api")
    app.dependency_overrides[optional_actor] = lambda: Actor(id=1, role="analyst")
    with TestClient(app) as test_client:
        yield test_client, service


@pytest.mark.parametrize("assignee", [None, "me", "unassigned", "1", "2147483647"])
def test_valid_assignee_filter(client, assignee):
    test_client, service = client
    params = {} if assignee is None else {"assignee": assignee}
    assert test_client.get("/api/cases", params=params).status_code == 200
    service.assert_called_once()
    assert service.call_args.kwargs["assignee"] == assignee


@pytest.mark.parametrize("assignee", ["bogus", "1abc", "", "²", "2147483648", "9" * 5000])
def test_invalid_assignee_filter(client, assignee):
    test_client, service = client
    response = test_client.get("/api/cases", params={"assignee": assignee})
    assert response.status_code == 422
    assert "Invalid assignee filter" in response.json()["detail"]
    service.assert_not_called()
