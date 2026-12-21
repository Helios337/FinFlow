-- ============================================================================
-- FinFlow :: Read-only role for the AI copilot
--
-- The AI SQL copilot connects as this role so it can never modify data, even
-- if a generated query slips past the SQL guardrails. Writes happen only
-- through the pipeline's admin role and the API's workflow role
-- (sql/app_role.sql).
--
-- Applied by python/migrate.py on every run (so grants always cover the
-- current set of relations); migrate.py also sets the password from
-- POSTGRES_RO_PASSWORD.
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'financeops_ro') THEN
        CREATE ROLE financeops_ro LOGIN PASSWORD 'financeops';
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO financeops_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO financeops_ro;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO financeops_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO financeops_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO financeops_ro;
