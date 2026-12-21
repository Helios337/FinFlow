# FinFlow developer commands. Run `make help` for the list.
PY ?= python

.PHONY: help db pipeline pipeline-full api web test lint format check stack

help:  ## Show this help
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  %-14s %s\n", $$1, $$2}'

db:  ## Start PostgreSQL only (host port 5433)
	docker compose up -d postgres

pipeline:  ## Ledger + offline Chicago sample + cases + demo activity
	$(PY) python/pipeline.py --public sample --seed-demo

pipeline-full:  ## Same, with the full Chicago download (network, ~30s)
	$(PY) python/pipeline.py --public full --seed-demo

api:  ## API with reload on http://localhost:8000
	uvicorn backend.main:app --reload --port 8000

web:  ## Dashboard dev server on http://localhost:5173
	npm --prefix frontend run dev

test:  ## Python tests (DB tests skip if PostgreSQL is down) and frontend tests
	$(PY) -m pytest
	npm --prefix frontend test

lint:  ## Ruff, format check, TypeScript and oxlint
	ruff check .
	ruff format --check .
	npm --prefix frontend run typecheck
	npm --prefix frontend run lint

format:  ## Apply ruff formatting
	ruff format .

check: lint test  ## Everything CI runs (except the image builds)

stack:  ## Whole stack in Docker: dashboard on http://localhost:8080
	docker compose up --build
