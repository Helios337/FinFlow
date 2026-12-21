-- Exception-management workflow (written by the API through financeops_app).
CREATE TABLE IF NOT EXISTS app_users (
    id         SERIAL PRIMARY KEY,
    full_name  TEXT NOT NULL,
    email      TEXT NOT NULL UNIQUE,
    role       VARCHAR(20) NOT NULL CHECK (role IN ('analyst', 'approver', 'admin')),
    active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exception_cases (
    id              SERIAL PRIMARY KEY,
    finding_key     VARCHAR(120) NOT NULL UNIQUE,
    source          VARCHAR(20) NOT NULL
                    CHECK (source IN ('spend_audit', 'reconciliation', 'control', 'anomaly')),
    source_ref      VARCHAR(120) NOT NULL,
    category        VARCHAR(60) NOT NULL,
    title           TEXT NOT NULL,
    description     TEXT,
    severity        VARCHAR(10) NOT NULL CHECK (severity IN ('HIGH', 'MEDIUM', 'LOW')),
    amount          NUMERIC(16,2),
    currency        VARCHAR(3),
    entity_name     TEXT,
    status          VARCHAR(20) NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'in_review', 'pending_approval', 'resolved', 'dismissed')),
    assignee_id     INTEGER REFERENCES app_users(id),
    resolution_code VARCHAR(40),
    resolution_note TEXT,
    proposed_by     INTEGER REFERENCES app_users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    due_at          TIMESTAMPTZ NOT NULL,
    resolved_at     TIMESTAMPTZ,
    version         INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_cases_status ON exception_cases(status, severity);
CREATE INDEX IF NOT EXISTS ix_cases_assignee ON exception_cases(assignee_id, status);
CREATE INDEX IF NOT EXISTS ix_cases_source ON exception_cases(source, category);
CREATE INDEX IF NOT EXISTS ix_cases_due ON exception_cases(due_at);

CREATE TABLE IF NOT EXISTS case_events (
    id          BIGSERIAL PRIMARY KEY,
    case_id     INTEGER NOT NULL REFERENCES exception_cases(id),
    actor_id    INTEGER REFERENCES app_users(id),   -- NULL = system
    event_type  VARCHAR(20) NOT NULL
                CHECK (event_type IN ('created', 'assigned', 'transition', 'comment')),
    action      VARCHAR(20),
    from_status VARCHAR(20),
    to_status   VARCHAR(20),
    comment     TEXT,
    payload     JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_case_events_case ON case_events(case_id, created_at);

-- Demo identities (no authentication; see docs/spec_v2.md).
INSERT INTO app_users (full_name, email, role) VALUES
    ('Priya Raman', 'priya.raman@finflow.example', 'analyst'),
    ('Daniel Okafor', 'daniel.okafor@finflow.example', 'analyst'),
    ('Mei Lin', 'mei.lin@finflow.example', 'analyst'),
    ('Sofia Alvarez', 'sofia.alvarez@finflow.example', 'approver'),
    ('Arjun Mehta', 'arjun.mehta@finflow.example', 'admin')
ON CONFLICT (email) DO NOTHING;
