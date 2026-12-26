# Architecture - FinFlow

The web app analyzes what a visitor submits:

```
React dashboard ──► POST /api/analyze ────► services/analysis.py ──► spend_audit.audit()
                │                           (read and check the rows)     │
                │                                                         ▼
                │              public_payments + audit_findings + exception_cases
                │
                └─► POST /api/reconcile ──► services/analysis.py ──► reconciliation.reconcile()
                                                                          │
                                                                          ▼
                                           reconciled_invoices + exception_cases
```

All of it is stored in the visitor's workspace.
The command-line pipeline fills the payment, finding and case tables too, and the ledger tables, for the Excel, Power BI and CSV deliverables, in a workspace of its own that the web app never shows:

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
- **API (`backend/`)** - FastAPI with routers per area (`analyze`, `cases`, `spend`, `ledger`, `overview`), services holding the SQL, and `workflow.py` holding the case state machine as pure functions.
- **Dashboard (`frontend/`)** - React 19 and TypeScript with route-level code splitting, TanStack Query for server state, URL-backed filters, and Tailwind design tokens for light and dark themes.

## Pipeline order

1. `data_generator.py` - deterministic synthetic ledger with injected errors.
2. `db_loader.py` - applies migrations (`migrate.py`) and loads the ledger.
3. `persist.py` - reconciliation, controls and anomalies into the database.
4. `report_exporter.py` - processed CSV reports for Excel and Power BI.
5. `public_data.py` - City of Chicago payments (full download or the committed sample).
6. `spend_audit.py` - rules SA1-SA6 into `audit_findings`.
7. `case_sync.py` - one case per finding; withdraws untouched cases whose finding disappeared.

## Database roles

| Role | Used by | Privileges |
|---|---|---|
| admin (`POSTGRES_USER`) | Pipeline | Owns the schema, loads and rebuilds data |
| `financeops_app` | API | SELECT on everything; INSERT and UPDATE on `exception_cases`; INSERT only on `public_payments`, `audit_findings`, `reconciled_invoices` and `case_events`; in its workspace only |
| `financeops_ro` | AI copilot | SELECT only, on the tables listed in `sql/readonly_role.sql`; in its workspace only |

The audit trail is append-only because the API role was never granted UPDATE or DELETE on `case_events`, not because of application code.
Integration tests assert this against a real database.

## Workspaces

Every row of `public_payments`, `audit_findings`, `reconciled_invoices`, `exception_cases` and `case_events` belongs to a workspace.
The first `POST /api/analyze` or `/api/reconcile` creates one with a random id and sets that id as an HttpOnly cookie.
Later ones keep the workspace and replace only the results of their own kind.
For each request the API reads the cookie, and `backend/db.py` sets `app.workspace` at the start of every transaction.
Row-level security policies compare it with `workspace_id`, so the queries in `services/` and the copilot's SQL need no filter of their own.
A request without a cookie sees no rows.

The admin role bypasses row-level security, so pipeline SQL filters on `current_workspace()` itself; outside the API that is `'pipeline'`.
The API role has no DELETE grant: it can only drop all results of one kind in its workspace, through the `clear_results` function.

## Workflow concurrency

Each workflow write runs in one transaction that locks the case row (`SELECT ... FOR UPDATE`), checks the transition rules, compares the caller's expected `version`, updates the case and appends the event.
A stale screen therefore gets a 409 instead of silently overwriting someone else's change.

## Conventions

- Ledger reporting currency is INR, converted through `fx_rates`; payments in the spend audit are USD.
- Bank amounts are signed (debit negative).
- Reconciliation status is a strict priority: DUPLICATE > CURRENCY_MISMATCH > AMOUNT_MISMATCH > MISSING_BANK_TRANSACTION > PARTIAL_PAYMENT > BANK_UNDERPAID > WRONG_PAYEE > LATE_PAYMENT > MATCHED (MISSING_PAYMENT when no payment exists).
  BANK_UNDERPAID, WRONG_PAYEE and LATE_PAYMENT are given only to pasted data; the pipeline reports the last two as controls C7 and C6.
