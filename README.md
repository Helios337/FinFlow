# FinFlow - Finance Exception Management

![CI](https://github.com/Helios337/FinFlow/actions/workflows/ci.yml/badge.svg)
![Python](https://img.shields.io/badge/python-3.11-blue)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791)
![FastAPI](https://img.shields.io/badge/FastAPI-0.110%2B-009688)
![React](https://img.shields.io/badge/React-19-61dafb)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)

FinFlow finds problems in payment data and gives a finance team one place to resolve them.
It audits **227,033 real City of Chicago vendor payments** for duplicate and suspicious payments, reconciles a synthetic ERP ledger invoice-to-payment-to-bank, and evaluates financial controls.
Every finding becomes a case that analysts investigate and approvers sign off, with segregation of duties and an append-only audit trail.

**[Open the live demo](https://finflow-pwsl.onrender.com)** - it uses a sample of 7,876 payments, so its totals are smaller than the full audit below.
It sleeps when nobody is using it, so the first load can take about a minute.

## What it does

- **Spend audit on real public data** - six explainable rules (SA1-SA6) over the City of Chicago Payments open dataset flag exact and near-duplicate payments, split purchases, vendor outliers, unmatched reversals and placeholder amounts.
  On 2025-2026 data they surface $179.8M of potential duplicate recovery across 6,169 findings.
- **Exception workflow** - findings from every source open cases (open, in review, pending approval, resolved or dismissed) with role checks, segregation of duties, SLA due dates, optimistic locking and an immutable timeline.
- **ERP ledger analytics** - three-way reconciliation with a strict status priority, eight financial controls (C1-C8) and explainable anomaly detection on a deterministic, multi-currency synthetic ledger.
- **Web dashboard** - React and TypeScript, light and dark themes, a chart-or-table toggle on every chart, and a case queue built for daily triage.
- **AI copilot** - plain-English questions answered with validated, read-only SQL; it never invents numbers and cannot change data.
- **Classic deliverables** - an Excel workbook, Power BI dashboard documentation and processed CSV reports.

## Quick start

With Docker, the whole stack runs from one command:

```bash
docker compose up --build
```

Open the dashboard at http://localhost:8080 (API docs at http://localhost:8000/docs).
The one-shot `pipeline` service builds the ledger, loads the committed Chicago sample (7,876 real payments, no network needed), opens cases and adds demo workflow activity.
To audit the full dataset instead, start with `FINFLOW_PUBLIC=full docker compose up --build` (downloads about 227K rows from the City's API).

Use the **Acting as** switcher in the sidebar to work as an analyst, an approver or an admin.
This is a demo identity for role checks, not authentication.

### Local development

```bash
cp .env.example .env
docker compose up -d postgres              # PostgreSQL on host port 5433
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt ruff

python python/pipeline.py --seed-demo      # or: --public full for the complete dataset
uvicorn backend.main:app --reload          # API on http://localhost:8000
npm --prefix frontend install
npm --prefix frontend run dev              # dashboard on http://localhost:5173
python excel/build_workbook.py             # optional: Excel workbook from the processed reports
```

`make help` lists shortcuts for these commands (`make pipeline`, `make api`, `make web`, `make check`).
The pipeline is safe to re-run: ledger and findings are rebuilt while cases and their history are kept.

### Deploy the demo to Render

[render.yaml](render.yaml) runs the dashboard, the API and a database already filled with the Chicago sample in one free Render service.
In Render, choose **New > Blueprint**, connect this repository and apply it; there is nothing to fill in.

Every restart returns the demo to its starting data, so do not keep real work in it.
Free services sleep after 15 minutes without visitors, and the next visit takes about a minute to wake one.

## Architecture

```mermaid
flowchart TD
    city["City of Chicago Payments API<br/>public_data.py"] --> db[("PostgreSQL 16<br/>payments, 14 ledger tables, findings, cases")]
    erp["Synthetic ERP ledger<br/>data_generator.py, seeded"] --> db
    db --> audit["Spend audit, reconciliation,<br/>controls, anomalies"]
    audit --> cases["case_sync.py<br/>one case per finding"]
    cases --> db
    db --> api["FastAPI<br/>writes only the workflow tables"]
    api --> copilot["AI copilot<br/>SELECT only"]
    api --> web["React dashboard"]
```

`python/pipeline.py` runs the steps in order: generate ledger, migrate and load, reconcile and run controls, export reports, load Chicago payments, run the spend audit, sync cases, and optionally seed demo activity.
Schema changes are versioned SQL migrations in `sql/migrations/`, applied by `python/migrate.py`.

## Real data: City of Chicago payments

The [City of Chicago Payments dataset](https://catalog.data.gov/dataset/payments) (Socrata id `s4vu-giwb`, published on [data.cityofchicago.org](https://data.cityofchicago.org)) lists every vendor payment the City makes, in USD.
FinFlow fetches the years in `FINFLOW_PUBLIC_YEARS` (default 2025 and 2026) through the public API and caches them in `data/raw/public/`.
Use of the data is subject to the City of Chicago data portal's terms of use.

| Rule | Finds | Example reason |
|---|---|---|
| SA1 Exact duplicate | Same vendor, contract, amount and date on 2+ vouchers | "10 distinct vouchers paid $378,593.03 each to the same vendor on the same contract on 08 Jan 2026." |
| SA2 Near duplicate | Same vendor, contract and amount within 10 days | Names the voucher when one voucher was paid twice |
| SA3 Split payment | 3-10 sub-$10,000 direct vouchers to one vendor in one day totalling $10,000+ | |
| SA4 Vendor outlier | A payment 10x+ the vendor's median and 4+ robust sigma above it (log scale) | |
| SA5 Unmatched reversal | A negative payment with no matching original in the prior 180 days | |
| SA6 Placeholder amount | Sentinel values such as $99,999,999 | Excluded from spend totals |

Pension and annuity funds are excluded from SA1-SA4 because their statutory contributions are large and repeat by design.
Thresholds are configuration (`config.SPEND_AUDIT`), and each rule is documented in [docs/spec_v2.md](docs/spec_v2.md).

## Exception workflow

```
open --start--> in_review --propose--> pending_approval --approve--> resolved
  \               |   ^                      |
   \--dismiss-----+   +-------reject---------+
                 resolved / dismissed --reopen--> in_review
```

- Analysts take cases, investigate the evidence (payments, invoices, bank lines), comment, and propose a resolution or dismiss a false positive with a reason code and a note.
- Tick several cases in the queue to take, release, start or dismiss them together, or, as an approver, to hand them to a colleague.
  Every case still passes the same checks and gets its own entry in the audit trail; cases that cannot change are left as they are and listed with the reason.
  Proposals and approvals stay one at a time, because each needs a person to look at that case.
- Approvers or admins approve or send back the proposal; the person who proposed cannot approve it.
- Due dates follow severity (3, 7 or 14 days) and overdue cases get their own queue.
- Every action is an append-only event: the API's database role has no UPDATE or DELETE on `case_events`.
- Re-running the pipeline opens cases for new findings and withdraws untouched cases whose finding disappeared.

## ERP ledger analytics

The synthetic ledger models a medical-device company: about 80K rows across 14 tables, multi-currency with INR as the reporting currency, and a documented catalogue of injected errors used as ground truth in tests.

**Three-way reconciliation** matches invoice to payment (by `invoice_id`) to bank (by `payment.bank_reference`) and assigns each invoice exactly one status, in this priority:

| Priority | Status | Meaning |
|---|---|---|
| 1 | `DUPLICATE` | Cloned invoice id (`-D`) or identical vendor and amount |
| 2 | `CURRENCY_MISMATCH` | Payment currency differs from invoice currency |
| 3 | `AMOUNT_MISMATCH` | Payment exceeds invoice total plus tolerance (overpayment) |
| 4 | `MISSING_BANK_TRANSACTION` | Payment has no bank debit by reference |
| 5 | `PARTIAL_PAYMENT` | Payment is short of invoice total minus tolerance |
| 6 | `MATCHED` | Fully matched within tolerance |
| - | `MISSING_PAYMENT` | Invoice has no payment record |

The amount tolerance is `max(0.5% of invoice total, 0.01)`.

**Financial controls** run on every pipeline run:

| Rule | Control | Condition |
|---|---|---|
| C1 | Duplicate invoice | Same vendor and same amount |
| C2 | Payment authorization | Amount above 5,000,000 INR and not approved |
| C3 | Invoice vs PO | Invoice total exceeds the linked PO total |
| C4 | Payment vs invoice | Payment amount exceeds the invoice total |
| C5 | Inventory identity | Net movements do not explain the snapshot quantity |
| C6 | Late payment | Paid more than 30 days after terms |
| C7 | Wrong counterparty | Bank counterparty does not match the vendor name (fuzzy ratio below 0.6) |
| C8 | Duplicate bank entry | Same reference, amount and transaction type |

**Anomaly detection** is explainable: robust z-score (median and MAD) on bank transactions, IQR on invoice amounts, a vendor baseline, and an optional Isolation Forest layer.
Details are in [docs/business_rules.md](docs/business_rules.md) and [docs/data_dictionary.md](docs/data_dictionary.md).

## REST API

Interactive docs are served at `/docs`.
List endpoints are paginated (`page`, `page_size` up to 200) and return `{items, total, page, page_size}`.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Liveness and database check (503 when degraded) |
| GET | `/api/overview` | KPIs across cases, spend and the ledger |
| GET | `/api/cases` | Case queue: filter by status, source, severity, assignee, overdue; search |
| GET | `/api/cases/stats` | Counts by status and source, SLA and throughput figures |
| GET | `/api/cases/{id}` | Case with evidence, timeline and the actions allowed for the user |
| POST | `/api/cases/{id}/transition` | `start`, `propose`, `approve`, `reject`, `dismiss`, `reopen` |
| POST | `/api/cases/{id}/assign` | Take, release or assign a case |
| POST | `/api/cases/transition` | `start` or `dismiss` up to 200 cases; returns `done` and `failed` with reasons |
| POST | `/api/cases/assign` | Take, release or assign up to 200 cases, with the same answer |
| POST | `/api/cases/{id}/comments` | Add a comment |
| GET | `/api/users`, `/api/workflow` | Demo users; workflow states, actions and resolution codes |
| GET | `/api/spend/summary`, `/api/spend/departments` | Chicago spend totals, trends, top departments and vendors |
| GET | `/api/spend/payments`, `/api/spend/findings` | Payments and audit findings |
| GET | `/api/spend/findings/{key}`, `/api/spend/vendors/{key}` | One finding with its payments; vendor profile |
| GET | `/api/ledger/metrics` | Payables, receivables, match rate |
| GET | `/api/ledger/reconciliation`, `/controls`, `/anomalies` | Ledger results, each with a `/summary` |
| GET | `/api/ledger/vendors`, `/api/ledger/vendors/{id}` | Vendor list and vendor 360 |
| POST | `/api/ai/ask` | Ask the AI copilot |

Write endpoints need an `X-User-Id` header and return 403, 409 or 422 when a workflow rule is broken.

## AI copilot

The copilot translates a question into SQL, validates it, runs it as the read-only `financeops_ro` role inside a read-only transaction with a 5-second timeout and a 200-row cap, and explains only the rows it got back.
Validation allows a single `SELECT` statement with a `FROM` clause over allowlisted tables, and blocks write and sleep keywords.
Without `OPENAI_API_KEY` it answers common questions with built-in queries.
See [docs/ai_guardrails.md](docs/ai_guardrails.md).

## Configuration

All settings live in `.env` (see [.env.example](.env.example)).

| Variable | Default | Description |
|---|---|---|
| `POSTGRES_USER` / `PASSWORD` / `DB` | `financeops` | Admin role used by the pipeline |
| `POSTGRES_HOST` / `PORT` | `localhost` / `5433` | Database address (container 5432 maps to host 5433) |
| `POSTGRES_APP_PASSWORD` | `financeops` | Password of the API role `financeops_app` |
| `POSTGRES_RO_PASSWORD` | `financeops` | Password of the copilot role `financeops_ro` |
| `FINFLOW_PUBLIC_YEARS` | `2025,2026` | Chicago payment years to fetch |
| `CORS_ORIGINS` | `http://localhost:5173` | Browser origins allowed to call the API |
| `OPENAI_API_KEY` | empty | Leave empty for built-in answers |
| `OPENAI_BASE_URL` / `OPENAI_MODEL` | OpenAI / `gpt-4o-mini` | Any OpenAI-compatible endpoint |
| `FINFLOW_SEED` | `42` | Seed for the synthetic ledger |

## Testing

```bash
make check      # ruff, format check, TypeScript, oxlint, pytest, vitest
```

Run the pipeline first: the tests read the ledger files it generates.

- **Unit tests** cover reconciliation and control recall on injected errors, metric sanity, AI SQL guardrails, every workflow transition and permission rule, and each spend-audit rule on hand-built data.
- **Real-data tests** assert that all six rules fire on the committed Chicago sample and that every finding is well formed.
- **API integration tests** drive a full review cycle through the HTTP API against PostgreSQL and prove the database roles: the API cannot rewrite the audit trail and the copilot cannot write at all.
  They skip when no database is reachable.
- **Frontend tests** (vitest) cover formatting, the search box, and the case queue: selecting cases, acting on them together, conflicts and lost connections.

CI runs all of this against a PostgreSQL service and also builds both container images.

## Results (2025-2026 data)

| Metric | Value |
|---|---|
| Chicago payments audited | 227,033 payments to 26,435 vendors, $20.96B (Jan 2025 - Dec 2026) |
| Spend-audit findings | 6,169 (373 high severity) |
| Potential duplicate recovery (SA1 + SA2) | $179.8M |
| Exception cases opened | 3,785 across spend audit, reconciliation, controls and anomalies |
| Ledger reconciliation match rate | 76.2% of 7,067 invoices |
| Ledger control violations / anomalies | 489 / 1,538 |

Findings are leads for review, not confirmed overpayments.
For example, most SA4 value comes from bond debt-service payments to trustee banks, which an analyst would dismiss as valid.

## Repository layout

```
FinFlow/
├── python/        pipeline: data_generator, public_data, spend_audit, reconciliation,
│                  validation, anomaly_detection, persist, case_sync, migrate, pipeline
├── backend/       FastAPI app: routers/, services/, workflow.py (state machine),
│                  ai/copilot.py, seed_demo.py
├── frontend/      React + TypeScript dashboard (Vite, Tailwind, TanStack Query, Recharts)
├── sql/           schema, views, roles, migrations/
├── tests/         pytest suites (unit, real-data sample, API integration)
├── data/sample/   committed Chicago payments sample
├── excel/         Excel workbook builder
├── powerbi/       Power BI dashboard documentation
├── deploy/render/ single-container demo for Render (used by render.yaml)
├── docs/          spec, architecture, data dictionary, business rules, AI guardrails
├── Dockerfile, frontend/Dockerfile, docker-compose.yml, Makefile
└── .github/workflows/ci.yml
```

## Limitations

- Identity is a demo user switcher; there is no authentication.
- Spend-audit thresholds are heuristics tuned on 2025-2026 data, not legal limits.
- The ledger is synthetic and assumes one payment per invoice; inventory turnover is approximated without COGS.
- Power BI dashboards are authored in Power BI Desktop and are not part of the automated build.

## Contributing

New contributors are welcome.
[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, choosing an issue and opening a pull request.

## License

Released under the [MIT License](LICENSE), Copyright (c) 2026 Helios337.
The City of Chicago data remains subject to its publisher's terms.
