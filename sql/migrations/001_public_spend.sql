-- Real public data: City of Chicago vendor payments (Socrata s4vu-giwb), USD.
CREATE TABLE IF NOT EXISTS public_payments (
    payment_id        VARCHAR(40) PRIMARY KEY,   -- Socrata row id (:id), stable
    voucher_number    VARCHAR(40),
    amount            NUMERIC(16,2) NOT NULL,
    check_date        DATE NOT NULL,
    department_name   TEXT,
    contract_number   VARCHAR(40),
    is_direct_voucher BOOLEAN NOT NULL DEFAULT FALSE,
    vendor_name       TEXT NOT NULL,
    vendor_key        TEXT NOT NULL,             -- normalized vendor name
    currency          VARCHAR(3) NOT NULL DEFAULT 'USD',
    source            VARCHAR(40) NOT NULL DEFAULT 'chicago_payments',
    loaded_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_public_payments_vendor ON public_payments(vendor_key, check_date);
CREATE INDEX IF NOT EXISTS ix_public_payments_date ON public_payments(check_date);
CREATE INDEX IF NOT EXISTS ix_public_payments_dept ON public_payments(department_name);

CREATE TABLE IF NOT EXISTS audit_findings (
    id                 SERIAL PRIMARY KEY,
    finding_key        VARCHAR(64) NOT NULL UNIQUE,
    rule_id            VARCHAR(10) NOT NULL,
    rule_name          TEXT NOT NULL,
    severity           VARCHAR(10) NOT NULL,
    vendor_name        TEXT,
    vendor_key         TEXT,
    department_name    TEXT,
    contract_number    VARCHAR(40),
    exposure           NUMERIC(16,2) NOT NULL DEFAULT 0,
    currency           VARCHAR(3) NOT NULL DEFAULT 'USD',
    payment_count      INTEGER NOT NULL,
    payment_ids        TEXT[] NOT NULL,
    first_date         DATE,
    last_date          DATE,
    reason             TEXT NOT NULL,
    recommended_action TEXT,
    detected_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_audit_findings_rule ON audit_findings(rule_id, severity);
CREATE INDEX IF NOT EXISTS ix_audit_findings_vendor ON audit_findings(vendor_key);
