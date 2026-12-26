-- FinFlow :: API role. Writes only what a visitor analyzes and the workflow tables,
-- and reads those only in its own workspace (row-level security, sql/migrations/).
-- case_events is append-only: no UPDATE or DELETE is granted on it.
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'financeops_app') THEN
        CREATE ROLE financeops_app LOGIN PASSWORD 'financeops';
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO financeops_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO financeops_app;
GRANT INSERT, UPDATE ON exception_cases, ai_questions TO financeops_app;
GRANT INSERT ON case_events, public_payments, audit_findings, reconciled_invoices TO financeops_app;
GRANT USAGE, SELECT ON SEQUENCE exception_cases_id_seq, case_events_id_seq, audit_findings_id_seq
    TO financeops_app;
GRANT EXECUTE ON FUNCTION clear_results(TEXT) TO financeops_app;
