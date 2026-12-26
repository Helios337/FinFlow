# FinFlow - Finance Exception Management

![CI](https://github.com/Helios337/FinFlow/actions/workflows/ci.yml/badge.svg)
![Python](https://img.shields.io/badge/python-3.11-blue)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791)
![FastAPI](https://img.shields.io/badge/FastAPI-0.110%2B-009688)
![React](https://img.shields.io/badge/React-19-61dafb)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)

FinFlow finds problems in payment data and gives a finance team one place to resolve them.
Paste a list of payments, and it looks for duplicates, split purchases and unusual amounts, and explains each finding.
Every finding that matters becomes a case that analysts investigate and approvers sign off, with segregation of duties and an append-only audit trail.

**[Open the app](https://finflow-pwsl.onrender.com)** - it starts empty.
If you have no data to hand, a link above the input opens 323 real City of Chicago payments to copy and paste.
The site sleeps when nobody is using it, so the first load can take about a minute.

## What it does

- **Your payments in, findings out** - paste CSV or spreadsheet cells, or choose a file.
  Nothing is loaded for you, and a row that cannot be read is named with what to fix.
- **Spend audit** - six explainable rules (SA1-SA6) flag exact and near-duplicate payments, split purchases, vendor outliers, unmatched reversals and placeholder amounts.
  On the full City of Chicago data for 2025-2026 they surface $179.8M of potential duplicate recovery across 6,169 findings.
- **Exception workflow** - findings from every source open cases (open, in review, pending approval, resolved or dismissed) with role checks, segregation of duties, SLA due dates, optimistic locking and an immutable timeline.
- **Invoice reconciliation** - paste invoices, payments and bank transactions, and each invoice gets one status: matched, unpaid, partly paid, overpaid, duplicate, wrong currency, not in the bank, underpaid by the bank, wrong payee or paid late.
- **Vendor list** - every vendor in your invoices and payments, with what is still to pay and how many problems were found.
- **Separate data for each visitor** - PostgreSQL row-level security keeps every browser's data, findings and cases apart.
- **ERP ledger analytics (command line)** - the same reconciliation, eight financial controls (C1-C8) and explainable anomaly detection on a deterministic, multi-currency synthetic ledger.
- **Web dashboard** - React and TypeScript, light and dark themes, a chart-or-table toggle on every chart, and a case queue built for daily triage.
- **AI copilot** - answers plain-English questions, follow-ups included, by reading your analyzed data; it cannot change anything and shows the rows behind each answer.
- **Classic deliverables** - an Excel workbook, Power BI dashboard documentation and processed CSV reports.

## Quick start

With Docker, the whole stack runs from one command:

```bash
docker compose up --build
```

Open the dashboard at http://localhost:8080 (API docs at http://localhost:8000/docs).
It starts empty: paste your payments, or open the example payments from the link above the input and paste those.

Use the **Acting as** switcher in the sidebar to work as an analyst, an approver or an admin.
It lets one person try the approval steps; it is not a login.

### Local development

```bash
cp .env.example .env
docker compose up -d postgres              # PostgreSQL on host port 5433
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt ruff

python python/migrate.py                   # creates the tables
uvicorn backend.main:app --reload          # API on http://localhost:8000
npm --prefix frontend install
npm --prefix frontend run dev              # dashboard on http://localhost:5173
```

`make help` lists shortcuts for these commands (`make migrate`, `make api`, `make web`, `make check`).

### Command-line pipeline

The pipeline builds the synthetic ledger and audits the City of Chicago data for the Excel, Power BI and CSV deliverables.
The web app does not need it and does not show its results.

```bash
python python/pipeline.py                  # or: --public full for the complete dataset (about 227K rows)
python excel/build_workbook.py             # optional: Excel workbook from the processed reports
```

It is safe to re-run: ledger and findings are rebuilt while cases and their history are kept.

### Deploy to Render

[render.yaml](render.yaml) runs the dashboard, the API and an empty database in one free Render service.
In Render, choose **New > Blueprint**, connect this repository and apply it; there is nothing to fill in.

Every restart empties the database, so do not keep real work in it.
Free services sleep after 15 minutes without visitors, which also deletes what was analyzed; the next visit takes about a minute to wake one.

## Architecture

```mermaid
flowchart TD
    web["React dashboard<br/>pasted payments"] <--> api["FastAPI<br/>POST /api/analyze, /api/reconcile"]
    api --> audit["spend_audit.py, case_sync.py<br/>findings and cases"]
    audit --> db[("PostgreSQL 16<br/>one workspace per visitor")]
    db --> api
    db --> copilot["AI copilot<br/>SELECT only"]
    copilot --> api
    cli["Command-line pipeline<br/>Chicago data, synthetic ledger"] --> db
```

`python/pipeline.py` runs the steps in order: generate ledger, migrate and load, reconcile and run controls, export reports, load Chicago payments, run the spend audit, and sync cases.
Schema changes are versioned SQL migrations in `sql/migrations/`, applied by `python/migrate.py`.

## Your data

The first row names the columns, in any order and any letter case.
Commas, semicolons and tabs all work as separators, so cells copied from a spreadsheet can be pasted directly.

| Column | Needed | Content |
|---|---|---|
| `vendor_name` | yes | Who was paid |
| `amount` | yes | US dollars, like `1234.50` or `$1,234.50`; negative for a reversal |
| `check_date` | yes | `01/31/2026` (month first) or `2026-01-31` |
| `voucher_number` | no | Tells two payments apart from one payment listed twice |
| `contract_number` | no | `DV` marks a purchase without a contract; the split-payment rule checks only those |
| `department_name` | no | Who paid |
| `payment_id` | no | Your own reference, different on every row |

To reconcile invoices, paste three lists:

| List | Needed columns | Optional columns |
|---|---|---|
| Invoices | `invoice_id`, `vendor_name`, `invoice_date`, `total_amount` | `due_date`, `currency` |
| Payments | `invoice_id`, `amount`, `bank_reference` | `payment_id`, `payment_date`, `currency` |
| Bank transactions | `reference`, `amount` (negative for money that left the bank) | `counterparty`, `currency` |

An invoice can have several payments, and one bank transaction can pay several invoices.
Without a `currency` column, amounts are read as US dollars.

The limit is 20,000 rows or 5 MB for each list.
If any row cannot be read, nothing is analyzed and the message names the rows to fix.
Analyzing new data deletes your earlier results of the same kind and their review history.

Your results are tied to a random id in a cookie, and PostgreSQL shows each request only the rows with its id.
Anyone who can use the same browser can see them, and whoever runs the server can read its database.
When an AI key is set, the copilot sends your question, the last few questions and answers, and up to 50 rows of each query result to that provider.

## Real data: City of Chicago payments

The example payments and the command-line audit use this dataset.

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
- Re-running the command-line pipeline opens cases for new findings and withdraws untouched cases whose finding disappeared.

## ERP ledger analytics

This part runs from the command line on a generated company.
The reconciliation is also in the dashboard, where it checks the data you paste, together with controls C1, C4, C6, C7 and C8.
The other controls need approvals, purchase orders or inventory.

The synthetic ledger models a medical-device company: about 80K rows across 14 tables, multi-currency with INR as the reporting currency, and a documented catalogue of injected errors used as ground truth in tests.

**Three-way reconciliation** matches invoice to payment (by `invoice_id`) to bank (by `payment.bank_reference`) and assigns each invoice exactly one status, in this priority:

| Priority | Status | Meaning |
|---|---|---|
| 1 | `DUPLICATE` | Same vendor, amount and currency as an invoice at most 5 days earlier, which keeps its own status |
| 2 | `CURRENCY_MISMATCH` | Payment currency differs from invoice currency |
| 3 | `AMOUNT_MISMATCH` | Payment exceeds invoice total plus tolerance (overpayment) |
| 4 | `MISSING_BANK_TRANSACTION` | Payment has no bank debit by reference |
| 5 | `PARTIAL_PAYMENT` | Payment is short of invoice total minus tolerance |
| 6 | `MATCHED` | Fully matched within tolerance |
| - | `MISSING_PAYMENT` | Invoice has no payment record |

The amount tolerance is `max(0.5% of invoice total, 0.01)`.
For pasted data, the amount the bank paid out for each reference is compared too: more counts as `AMOUNT_MISMATCH`, less as `BANK_UNDERPAID`.
An invoice without any of these problems can still be `WRONG_PAYEE` (the bank names someone other than the vendor) or `LATE_PAYMENT` (paid more than 30 days after the due date).
A shorter delay is only a note on the invoice.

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
Every endpoint answers for the workspace in the `finflow_workspace` cookie, which `/api/analyze` and `/api/reconcile` set.
List endpoints are paginated (`page`, `page_size` up to 200) and return `{items, total, page, page_size}`.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Liveness and database check (503 when degraded) |
| POST | `/api/analyze` | Check the payments in `data`; replaces this browser's earlier payment results |
| POST | `/api/reconcile` | Reconcile `invoices`, `payments` and `bank_transactions`; replaces this browser's earlier reconciliation |
| GET | `/api/overview` | KPIs across cases and spend |
| GET | `/api/cases` | Case queue: filter by status, source, severity, assignee, overdue; search |
| GET | `/api/cases/stats` | Counts by status and source, SLA and throughput figures |
| GET | `/api/cases/{id}` | Case with evidence, timeline and the actions allowed for the user |
| POST | `/api/cases/{id}/transition` | `start`, `propose`, `approve`, `reject`, `dismiss`, `reopen` |
| POST | `/api/cases/{id}/assign` | Take, release or assign a case |
| POST | `/api/cases/transition` | `start` or `dismiss` up to 200 cases; returns `done` and `failed` with reasons |
| POST | `/api/cases/assign` | Take, release or assign up to 200 cases, with the same answer |
| POST | `/api/cases/{id}/comments` | Add a comment |
| GET | `/api/users`, `/api/workflow` | Users to act as; workflow states, actions and resolution codes |
| GET | `/api/spend/summary`, `/api/spend/departments` | Spend totals, trends, top departments and vendors |
| GET | `/api/spend/payments`, `/api/spend/findings` | Payments and audit findings |
| GET | `/api/spend/findings/{key}`, `/api/spend/vendors/{key}` | One finding with its payments; vendor profile |
| GET | `/api/ledger/metrics` | Payables, receivables, match rate |
| GET | `/api/ledger/reconciliation`, `/controls`, `/anomalies` | The visitor's reconciliation, and the generated ledger's controls and anomalies; each has a `/summary` |
| GET | `/api/ledger/vendors`, `/api/ledger/vendors/{id}` | The visitor's vendors, and one vendor of the generated ledger |
| POST | `/api/ai/ask` | Ask the AI copilot |
| GET | `/api/ai/questions` | How many questions the visitor has left |

Write endpoints need an `X-User-Id` header and return 403, 409 or 422 when a workflow rule is broken.

## AI copilot

The AI model answers a question by running up to a few SQL queries, reading the rows and correcting a query that fails.
Each query is validated and runs as the read-only `financeops_ro` role inside a read-only transaction with a 5-second timeout and a 200-row cap.
Validation allows a single `SELECT` statement with a `FROM` clause over allowlisted tables, and blocks write and sleep keywords.
It sees only the payments, findings, invoices and cases of the visitor who asks.
To switch it on, put an [OpenRouter](https://openrouter.ai) key in `.env` as `OPENROUTER_API_KEY`, or use any OpenAI-compatible endpoint whose model supports tool calls.
Without a key, or when the model does not answer, common questions still work with built-in queries.
Each visitor can ask 15 questions in total.
Visitors are told apart by a cookie, so someone who clears it and analyzes data again gets 15 more.
On a public site your key pays for all of them, so give that key a credit limit too.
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
| `OPENROUTER_API_KEY` | empty | Switches the AI copilot on; without any key it gives built-in answers |
| `OPENROUTER_MODEL` | `openai/gpt-6.1-terra` | Any OpenRouter model that supports tool calls; cheaper ones gave wrong figures in our trials |
| `OPENAI_API_KEY` | empty | Used instead when there is no OpenRouter key |
| `OPENAI_BASE_URL` / `OPENAI_MODEL` | OpenAI / `gpt-4o-mini` | Any OpenAI-compatible endpoint |
| `FINFLOW_SEED` | `42` | Seed for the synthetic ledger |

## Testing

```bash
make check      # ruff, format check, TypeScript, oxlint, pytest, vitest
```

Run `make pipeline` first: the tests read the ledger files it generates.

- **Unit tests** cover reconciliation and control recall on injected errors, metric sanity, AI SQL guardrails, every workflow transition and permission rule, and each spend-audit rule on hand-built data.
- **Real-data tests** assert that all six rules fire on the committed Chicago sample and that every finding is well formed.
- **Input tests** cover the formats that are accepted and the message for each mistake.
- **API integration tests** drive a full review cycle through the HTTP API against PostgreSQL, prove that visitors never see each other's data, and prove the database roles: the API cannot rewrite the audit trail and the copilot cannot write at all.
  They skip when no database is reachable.
- **Frontend tests** (vitest) cover formatting, the payment input, the search box, and the case queue: selecting cases, acting on them together, conflicts and lost connections.

CI runs all of this against a PostgreSQL service and also builds both container images.

## Results (2025-2026 data)

From the command-line pipeline with `--public full`.

| Metric | Value |
|---|---|
| Chicago payments audited | 227,033 payments to 26,435 vendors, $20.96B (Jan 2025 - Dec 2026) |
| Spend-audit findings | 6,169 (373 high severity) |
| Potential duplicate recovery (SA1 + SA2) | $179.8M |
| Exception cases opened | 3,734 across spend audit, reconciliation, controls and anomalies |
| Ledger reconciliation match rate | 76.8% of 7,067 invoices |
| Ledger control violations / anomalies | 489 / 1,538 |

Findings are leads for review, not confirmed overpayments.
For example, most SA4 value comes from bond debt-service payments to trustee banks, which an analyst would dismiss as valid.

## Repository layout

```
FinFlow/
├── python/        pipeline: data_generator, public_data, spend_audit, reconciliation,
│                  validation, anomaly_detection, persist, case_sync, migrate, pipeline
├── backend/       FastAPI app: routers/, services/, workflow.py (state machine),
│                  ai/copilot.py
├── frontend/      React + TypeScript dashboard (Vite, Tailwind, TanStack Query, Recharts)
├── sql/           schema, views, roles, migrations/
├── tests/         pytest suites (unit, real-data sample, API integration)
├── data/sample/   committed Chicago payments sample
├── excel/         Excel workbook builder
├── powerbi/       Power BI dashboard documentation
├── deploy/render/ single container for Render (used by render.yaml)
├── docs/          spec, architecture, data dictionary, business rules, AI guardrails
├── Dockerfile, frontend/Dockerfile, docker-compose.yml, Makefile
└── .github/workflows/ci.yml
```

## Limitations

- There are no accounts: a browser cookie leads to your results, and the user switcher only sets the role.
- The payment check reads every amount as US dollars; the reconciliation keeps each invoice in its own currency and converts nothing.
- A visitor's data stays in the database until they analyze something new; a long-running server needs its own cleanup of abandoned workspaces.
- Spend-audit thresholds are heuristics tuned on 2025-2026 data, not legal limits.
- The ledger is synthetic and assumes one payment per invoice; inventory turnover is approximated without COGS.
- Power BI dashboards are authored in Power BI Desktop and are not part of the automated build.

## Development

FinFlow does not accept outside contributions.
[CONTRIBUTING.md](CONTRIBUTING.md) covers the setup, the code layout and the rules the code relies on, for its maintainer.

## License

Released under the [MIT License](LICENSE), Copyright (c) 2026 Helios337.
The City of Chicago data remains subject to its publisher's terms.
