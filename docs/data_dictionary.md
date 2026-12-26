# Data Dictionary - FinFlow

## Synthetic ERP ledger

All monetary amounts are positive except `bank_transactions.amount` (signed:
debit < 0, credit > 0). `injected_error` columns are ground-truth tags for tests
only and are never used by business logic.

| Table | Key columns | Notes |
|---|---|---|
| vendors | vendor_id (PK), vendor_name, country, region, vendor_category, payment_terms_days, currency, status | Master |
| customers | customer_id (PK), customer_type, currency | Master |
| warehouses | warehouse_id (PK), country, city, warehouse_type, capacity_units | Master |
| products | product_id (PK), category, unit_cost, selling_price | Master |
| employees | employee_id (PK), department, manager_id | Master |
| fx_rates | rate_date, from_currency, to_currency, rate | INR base (1 unit from = rate INR) |
| purchase_orders | po_id (PK), vendor_id, warehouse_id, total_amount | PO total = Σ items |
| purchase_order_items | po_item_id, po_id, product_id, quantity, unit_price | |
| vendor_invoices | invoice_id (PK), vendor_id, po_id, due_date, subtotal, tax, total_amount, status | subtotal+tax=total |
| payments | payment_id (PK), invoice_id, payment_date, amount, currency, bank_reference, approval_status | 1:1 to invoice |
| bank_transactions | transaction_id (PK), transaction_type, reference, amount(signed), currency, counterparty | matched by reference |
| customer_invoices | customer_invoice_id (PK), customer_id, subtotal, tax, total_amount, status | Receivables |
| inventory | inventory_id, warehouse_id, product_id, quantity, unit_cost, inventory_value, snapshot_date | Month-end snapshots |
| inventory_movements | movement_id, product_id, source/destination_warehouse, quantity, unit_cost, movement_type, movement_date | Event ledger |
| expenses | expense_id, employee_id, category, amount, approval_status | |
| reconciliation_results | invoice_id, payment_id, bank_reference, status, confidence, amount_diff | Engine output |
| anomalies | transaction_id, source_table, anomaly_type, score, severity, reason | Engine output |
| controls_violations | rule_id, entity_type, entity_id, severity, description | Engine output |

## Injected error catalogue
duplicate_invoice, missing_payment, amount_mismatch (overpayment), currency_mismatch, timing_diff (120-180 days late), wrong_vendor_mapping, duplicate_bank, inventory_mismatch, unusual_txn.
Rates are in `config.ERROR_RATES`.

## Payments and findings (migration 001)

Migration 003 adds `workspace_id` to these two tables, `exception_cases` and `case_events`.
Keys marked unique are unique within a workspace, and row-level security shows the API and the copilot one workspace at a time.

| Table | Key columns | Notes |
|---|---|---|
| public_payments | payment_id (PK with workspace_id), voucher_number, amount, check_date, department_name, contract_number, is_direct_voucher, vendor_name, vendor_key, currency, source, loaded_at | Payments in USD: submitted by a visitor, or City of Chicago data loaded by the pipeline (`payment_id` is then the Socrata row id). `vendor_key` is the normalized vendor name. `contract_number = 'DV'` marks a direct voucher (non-contract purchase), which never carries a department. Voucher numbers are not unique. |
| audit_findings | finding_key (unique), rule_id, rule_name, severity, vendor_name, vendor_key, department_name, contract_number, exposure, currency, payment_count, payment_ids (text[]), first_date, last_date, reason, recommended_action, detected_at | Spend-audit output, rebuilt on every run. `finding_key` is the rule id plus a hash of the sorted payment ids, so it is stable across runs. |
| reconciled_invoices | invoice_id (PK with workspace_id), vendor_name, vendor_key, invoice_date, due_date, currency, total_amount, status, amount_diff, notes, payments (jsonb) | Migrations 004 and 005. One row per invoice a visitor reconciled, in its own currency. `payments` holds the payments that name the invoice, each with what the bank paid out for its reference. The pipeline's results stay in `reconciliation_results`. |
| ai_questions | workspace_id (PK), asked | Migration 006. How many questions a visitor has asked the AI copilot. Kept when new data is analyzed. |

## Exception workflow (migration 002)

| Table | Key columns | Notes |
|---|---|---|
| app_users | id (PK), full_name, email (unique), role (analyst, approver, admin), active | Users of the "acting as" switcher |
| exception_cases | id (PK), finding_key (unique), source (spend_audit, reconciliation, control, anomaly), source_ref, category, title, description, severity, amount, currency, entity_name, status, assignee_id, resolution_code, resolution_note, proposed_by, created_at, updated_at, due_at, resolved_at, version | One case per finding. `version` increments on every change (optimistic locking). Shown to users as `FF-` plus the zero-padded id. |
| case_events | id (PK), case_id, actor_id (NULL for system events), event_type (created, assigned, transition, comment), action, from_status, to_status, comment, payload (jsonb), created_at | Append-only audit trail: the API role can insert but never update or delete. |
| schema_migrations | version (PK), applied_at | Migration files already applied |
