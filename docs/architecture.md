# Architecture - FinFlow

```
City of Chicago Payments API          Synthetic ERP generator (Faker, seeded)
        │ public_data.py                       │ data_generator.py -> data/raw/*.csv
        ▼                                      ▼
┌────────────────────────── PostgreSQL 16 ──────────────────────────┐
│ public_payments ──► spend_audit.py ──► audit_findings             │
│ ledger tables (14) ──► persist.py ──► reconciliation_results,     │
│                                       controls_violations,        │
│                                       anomalies                   │
│ all findings ──► case_sync.py ──► exception_cases + case_events   │
└───────────────────────────────────────────────────────────────────┘
        │                         │                        │
        │ financeops_app          │ financeops_ro          │ admin role
        ▼                         ▼                        ▼
  FastAPI /api ──────────► AI copilot (SELECT only)   pipeline, Excel,
        │                                             Power BI, reports
        ▼
  React dashboard (Vite in development, nginx in Docker)
```

## Components

- **Pipeline (`python/`)** - plain Python modules run in order by `pipeline.py`.
  Each step is idempotent: ledger and findings tables are rebuilt, workflow tables are only appended to or updated.
- **Database** - PostgreSQL 16, schema in `sql/schema.sql` and `sql/views.sql`, later changes as numbered files in `sql/migrations/` tracked in `schema_migrations`.
- **API (`backend/`)** - FastAPI with routers per area (`cases`, `spend`, `ledger`, `overview`), services holding the SQL, and `workflow.py` holding the case state machine as pure functions.
- **Dashboard (`frontend/`)** - React 19 and TypeScript with route-level code splitting, TanStack Query for server state, URL-backed filters, and Tailwind design tokens for light and dark themes.

## Pipeline order

1. `data_generator.py` - deterministic synthetic ledger with injected errors.
2. `db_loader.py` - applies migrations (`migrate.py`) and loads the ledger.
3. `persist.py` - reconciliation, controls and anomalies into the database.
4. `report_exporter.py` - processed CSV reports for Excel and Power BI.
5. `public_data.py` - City of Chicago payments (full download or the committed sample).
6. `spend_audit.py` - rules SA1-SA6 into `audit_findings`.
7. `case_sync.py` - one case per finding; withdraws untouched cases whose finding disappeared.
8. `backend/seed_demo.py` (optional) - demo workflow activity through the real service layer.

## Database roles

| Role | Used by | Privileges |
|---|---|---|
| admin (`POSTGRES_USER`) | Pipeline | Owns the schema, loads and rebuilds data |
| `financeops_app` | API | SELECT on everything; INSERT and UPDATE on `exception_cases`; INSERT only on `case_events` |
| `financeops_ro` | AI copilot | SELECT only, on the tables listed in `sql/readonly_role.sql` |

The audit trail is append-only because the API role was never granted UPDATE or DELETE on `case_events`, not because of application code.
Integration tests assert this against a real database.

## Workflow concurrency

Each workflow write runs in one transaction that locks the case row (`SELECT ... FOR UPDATE`), checks the transition rules, compares the caller's expected `version`, updates the case and appends the event.
A stale screen therefore gets a 409 instead of silently overwriting someone else's change.

## Conventions

- Ledger reporting currency is INR, converted through `fx_rates`; Chicago data is USD.
  Totals that mix both sources convert ledger amounts at the latest FX rate and say so on screen.
- Bank amounts are signed (debit negative).
- Reconciliation status is a strict priority: DUPLICATE > CURRENCY_MISMATCH > AMOUNT_MISMATCH > MISSING_BANK_TRANSACTION > PARTIAL_PAYMENT > MATCHED (MISSING_PAYMENT when no payment exists).
