-- Each visitor's payments, findings and cases live in their own workspace.
-- Row-level security applies it to every query of the API and copilot roles, so
-- a query that forgets to filter still cannot show someone else's data.

-- The API sets app.workspace at the start of each transaction (backend/db.py), and
-- the command-line pipeline is 'pipeline' (python/db.py). Without it there is no
-- workspace: no row matches, and none can be written.
CREATE FUNCTION current_workspace() RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('app.workspace', true), '')
$$;

ALTER TABLE public_payments ADD COLUMN workspace_id TEXT NOT NULL DEFAULT current_workspace();
ALTER TABLE audit_findings ADD COLUMN workspace_id TEXT NOT NULL DEFAULT current_workspace();
ALTER TABLE exception_cases ADD COLUMN workspace_id TEXT NOT NULL DEFAULT current_workspace();
ALTER TABLE case_events ADD COLUMN workspace_id TEXT NOT NULL DEFAULT current_workspace();

-- Two visitors may analyze the same file, so keys are unique per workspace.
ALTER TABLE public_payments DROP CONSTRAINT public_payments_pkey;
ALTER TABLE public_payments ADD PRIMARY KEY (workspace_id, payment_id);
ALTER TABLE audit_findings DROP CONSTRAINT audit_findings_finding_key_key;
ALTER TABLE audit_findings ADD UNIQUE (workspace_id, finding_key);
ALTER TABLE exception_cases DROP CONSTRAINT exception_cases_finding_key_key;
ALTER TABLE exception_cases ADD UNIQUE (workspace_id, finding_key);
CREATE INDEX ix_case_events_workspace ON case_events(workspace_id);

ALTER TABLE public_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE exception_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE case_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_workspace ON public_payments USING (workspace_id = current_workspace());
CREATE POLICY own_workspace ON audit_findings USING (workspace_id = current_workspace());
CREATE POLICY own_workspace ON exception_cases USING (workspace_id = current_workspace());
CREATE POLICY own_workspace ON case_events USING (workspace_id = current_workspace());

-- Lets the API drop a whole replaced workspace without a DELETE grant, so it
-- still cannot remove single entries from an audit trail.
CREATE FUNCTION discard_workspace(discarded TEXT) RETURNS VOID LANGUAGE sql
SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DELETE FROM case_events WHERE workspace_id = discarded;
    DELETE FROM exception_cases WHERE workspace_id = discarded;
    DELETE FROM audit_findings WHERE workspace_id = discarded;
    DELETE FROM public_payments WHERE workspace_id = discarded;
$$;
REVOKE EXECUTE ON FUNCTION discard_workspace(TEXT) FROM PUBLIC;
