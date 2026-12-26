-- ============================================================================
-- FinFlow :: Read-only role for the AI copilot
--
-- The AI SQL copilot connects as this role so it can never modify data, even
-- if a generated query slips past the SQL guardrails. Writes happen only
-- through the pipeline's admin role and the API's workflow role
-- (sql/app_role.sql).
--
-- It can read only the tables and views listed below. Keep the list in step
-- with ALLOWED_TABLES in backend/ai/copilot.py (an integration test compares
-- them). New relations are not readable until they are added to both.
--
-- Applied by python/migrate.py on every run. The REVOKEs clear earlier grants
-- first, so databases created when this role could read every table lose that
-- access too. migrate.py also sets the password from POSTGRES_RO_PASSWORD.
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'financeops_ro') THEN
        CREATE ROLE financeops_ro LOGIN PASSWORD 'financeops';
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO financeops_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM financeops_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM financeops_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM financeops_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM financeops_ro;

GRANT SELECT ON
    vendors,
    vendor_invoices,
    payments,
    bank_transactions,
    purchase_orders,
    purchase_order_items,
    customer_invoices,
    customers,
    inventory,
    inventory_movements,
    reconciliation_results,
    anomalies,
    controls_violations,
    warehouses,
    products,
    employees,
    expenses,
    fx_rates,
    v_vendor_invoices_inr,
    v_ap_aging,
    v_reconciliation_summary,
    public_payments,
    audit_findings,
    reconciled_invoices,
    exception_cases
TO financeops_ro;
