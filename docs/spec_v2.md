# FinFlow v2 - Spec

## Objective

Turn FinFlow from a batch analytics pipeline into a working finance-operations application.
Analysts and approvers use a web dashboard to review findings produced from both the synthetic ERP ledger and a real public payments dataset, and drive each finding to closure through an audited exception workflow.

## Input

The dashboard starts empty and analyzes only what a visitor pastes or uploads: payments for the spend audit, or invoices, payments and bank transactions for the reconciliation.
A link above each input opens a page with example data to copy; it never fills the input by itself.
Each visitor's data is a separate workspace (see [architecture.md](architecture.md)).
The reconciliation includes the checks of controls C1, C4, C6, C7 and C8.
The other controls and the anomalies need a full ledger and run only in the command-line pipeline.

## Users

- **Analyst** - triages exceptions, investigates, comments, proposes a resolution or dismisses a false positive.
- **Approver** - approves or sends back proposed resolutions, reopens closed cases.
- **Admin** - everything an approver can do, plus reassignment of any case.

## Data sources of the command-line pipeline

1. **Synthetic ERP ledger (existing)** - deterministic medical-device company ledger in INR with injected errors.
   Produces reconciliation exceptions, control violations (C1-C8) and anomalies.
2. **Real public data (new)** - City of Chicago "Payments" open dataset (Socrata id `s4vu-giwb`), all vendor payments made by the City, in USD.
   FinFlow loads calendar years 2025 and 2026 (227,033 real payments to 26,435 vendors) through the public Socrata API.
   Raw extracts are cached under `data/raw/public/` (git-ignored).
   A committed sample under `data/sample/` keeps tests and CI offline: complete payment histories of 120 vendors, chosen so that every audit rule fires on genuine data.

Vendor names are normalized into a `vendor_key` (upper case, punctuation and legal suffixes such as INC, LLC and CORP removed, `&` read as AND), so that "ACME, INC." and "Acme Inc" are one vendor.

## Real-data use case: AP spend audit

Duplicate-payment recovery and spend auditing is a standard internal-audit activity.
FinFlow runs the following explainable rules on the payments and writes each hit to `audit_findings`:

| Rule | Name | Condition |
|---|---|---|
| SA1 | Exact duplicate | Same vendor, contract, amount and check date on 2+ distinct vouchers, amount >= $1,000 |
| SA2 | Near duplicate | Same vendor, contract and amount paid on 2+ different dates within 10 days (shorter than a bi-weekly cycle), amount >= $1,000 |
| SA3 | Split payment | One vendor, one day, 3-10 direct-voucher (non-contract) payments of differing amounts, each below $10,000, whose sum reaches $10,000 |
| SA4 | Vendor outlier | Vendor with 10+ payments; payment 4+ robust sigma above the vendor median on log scale, at least 10x the median and >= $50,000 |
| SA5 | Unmatched reversal | Negative payment with no same-vendor positive payment of the same absolute amount in the prior 180 days |
| SA6 | Placeholder amount | Amount of 99,999,999 or more (sentinel value, data-quality issue) |

Rule details:

- Voucher numbers are not unique in the source data.
  A row repeated with the same voucher on the same day counts once for SA1.
  The same voucher paid on two different dates is a re-payment: SA2 counts it and names the voucher in the reason.
- SA3 considers direct vouchers only.
  Contract payments are governed by the contract and are routinely paid in same-day batches, so they are not split-purchase risk.
  Identical repeated amounts are SA1 material, not a split.
- Statutory payees (pension, annuity and retirement funds) receive large, regular, legally mandated contributions.
  They are excluded from the purchase rules SA1-SA4, which otherwise flag every installment.
  The data-integrity rules SA5 and SA6 still apply to every payee.
- SA6 placeholder amounts are excluded from spend totals in the dashboard and reported as a data-quality notice.

Thresholds live in `config.SPEND_AUDIT`.
They are heuristics for review triage, not legal limits.
Every finding carries a stable `finding_key` (rule id plus a hash of its payment ids), an exposure in USD, a severity and a human-readable reason with a recommended action.

Exposure means different things per rule, and the dashboard reports them separately:

- **Potential duplicate recovery** is the SA1 and SA2 exposure: the extra payments beyond the first.
- **Value under review** is the total exposure of all findings, including SA4 outliers whose full amount is examined but not presumed lost.

## Exception workflow

Findings from every source become `exception_cases`.
Spend-audit findings of HIGH and MEDIUM severity open cases; LOW findings stay browsable on the Spend audit page.
Each case is keyed by its finding's `finding_key`, so re-running the pipeline never duplicates cases or overwrites workflow state.
When a finding disappears (for example after a rule is tuned), its case is withdrawn automatically, but only if nobody has touched it: it is dismissed as a false positive with a system event in its timeline.

States and transitions:

```
open --start--> in_review --propose--> pending_approval --approve--> resolved
  \               |   ^                      |
   \--dismiss-----+   +-------reject---------+
                 resolved / dismissed --reopen--> in_review
```

- Starting review on an unassigned case assigns it to whoever started it.
- Propose and dismiss require a resolution code and a note.
  Dismiss accepts only `valid_explained`, `false_positive` or `duplicate_case`.
- Approve, reject (shown as "Send back") and reopen require the Approver or Admin role.
  Reject and reopen require a note.
- Segregation of duties: whoever proposed a resolution cannot approve it.
- Analysts may start, propose or dismiss only cases assigned to them or unassigned.
  They may take an unassigned case or release their own; approvers and admins may assign anyone.
- Every write locks the case row and checks an optional expected `version` (optimistic locking), so two people acting on stale screens get a 409 instead of overwriting each other.
- Start, dismiss and assign also work on up to 200 cases at once.
  Each case runs in its own transaction with the same rules, version check and event, so one that cannot change is reported and does not block the others.
  Propose, approve, reject and reopen are single-case only: each needs a person to look at that case.
- Every action writes an immutable row to `case_events` (actor, action, from and to status, comment, timestamp).

SLA due dates follow severity: HIGH 3 days, MEDIUM 7 days, LOW 14 days (`config.CASE_SLA_DAYS`).

Identity is an "acting as" user sent in the `X-User-Id` header and checked against `app_users`.
This enforces roles in the API but is not authentication; real auth is out of scope.

## Database

- PostgreSQL 16 stays the single store.
- Versioned SQL migrations in `sql/migrations/NNN_name.sql`, tracked in `schema_migrations`, applied by `python/migrate.py`.
- Three roles:
  - admin (pipeline): owns the schema and loads data.
  - `financeops_app` (API): SELECT everywhere, INSERT and UPDATE only on `exception_cases`, INSERT only on `public_payments`, `audit_findings`, `reconciled_invoices` and `case_events`.
    Row-level security limits it, and the copilot role, to one workspace.
    The audit trail is append-only at the grant level.
  - `financeops_ro` (AI copilot): SELECT only.
- `python/migrate.py` sets the non-admin role passwords from `POSTGRES_APP_PASSWORD` and `POSTGRES_RO_PASSWORD`.

## API

All routes live under `/api`.
List endpoints are paginated (`page`, `page_size` up to 200, response `{items, total, page, page_size}`) and support filters, free-text search and allowlisted sorting.
Resources: analyze, reconcile, overview KPIs, spend summary, payments, findings and vendor profiles, ledger metrics, reconciliation, controls, anomalies, vendor 360, cases (list, detail, assign and transition for one or many, comment, stats), users and workflow metadata.
Workflow rule violations return 403 (role or ownership), 409 (wrong state or stale version) or 422 (missing note or invalid code).

## Frontend

React + TypeScript (Vite), Tailwind CSS, TanStack Query, React Router, Recharts.
Pages: Analyze (the input, and the only page until something has been analyzed), Example payments, Overview, Cases (queue with actions on several cases, and detail with timeline and actions), Spend audit, Reconciliation, Vendors, AI copilot.
The Controls & anomalies and ledger vendor pages are in the code but not reachable.
Light and dark themes; below 1024px the sidebar becomes a drawer.
Every chart has a table view.

## Delivery

- `python python/pipeline.py` runs every pipeline step in order and is safe to re-run.
- `docker compose up --build` runs Postgres, the one-shot migration, the API and the web app (nginx serving the built SPA and proxying `/api`).
- CI: ruff lint and format check, the pipeline on the committed sample, pytest (unit and API integration against a Postgres service), frontend typecheck, lint, tests and build, and both container image builds.

## Out of scope

Real authentication and SSO, email notifications, writing back to any source system.
