-- One row per invoice a visitor reconciles. Kept apart from the ledger tables,
-- which hold the generated company and are emptied on every pipeline run.
CREATE TABLE reconciled_invoices (
    workspace_id TEXT NOT NULL DEFAULT current_workspace(),
    invoice_id   VARCHAR(40) NOT NULL,
    vendor_name  TEXT NOT NULL,
    invoice_date DATE NOT NULL,
    due_date     DATE,
    currency     VARCHAR(3) NOT NULL,
    total_amount NUMERIC(16,2) NOT NULL,
    status       VARCHAR(30) NOT NULL,
    amount_diff  NUMERIC,
    notes        TEXT,
    payments     JSONB NOT NULL,   -- the payments that name this invoice, as evidence
    PRIMARY KEY (workspace_id, invoice_id)
);
ALTER TABLE reconciled_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_workspace ON reconciled_invoices USING (workspace_id = current_workspace());

-- A workspace now holds the results of two analyses, and a new one replaces only
-- its own kind. Like discard_workspace, this spares the API a DELETE grant, so it
-- still cannot remove single entries from an audit trail.
CREATE FUNCTION clear_results(cleared TEXT) RETURNS VOID LANGUAGE sql
SECURITY DEFINER SET search_path = public, pg_temp AS $$
    -- Two analyses at once would otherwise both insert the same keys.
    SELECT pg_advisory_xact_lock(hashtextextended(current_workspace(), 0));
    -- Nobody can add an event to a case while it is being deleted.
    SELECT 1 FROM exception_cases
        WHERE workspace_id = current_workspace() AND source = cleared FOR UPDATE;
    DELETE FROM case_events e USING exception_cases c
        WHERE c.id = e.case_id AND c.workspace_id = current_workspace() AND c.source = cleared;
    DELETE FROM exception_cases WHERE workspace_id = current_workspace() AND source = cleared;
    DELETE FROM audit_findings
        WHERE workspace_id = current_workspace() AND cleared = 'spend_audit';
    DELETE FROM public_payments
        WHERE workspace_id = current_workspace() AND cleared = 'spend_audit';
    DELETE FROM reconciled_invoices
        WHERE workspace_id = current_workspace() AND cleared = 'reconciliation';
$$;
REVOKE EXECUTE ON FUNCTION clear_results(TEXT) FROM PUBLIC;
DROP FUNCTION discard_workspace(TEXT);
