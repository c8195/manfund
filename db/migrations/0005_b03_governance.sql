BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 4) THEN
        RAISE EXCEPTION 'Auth controls migration v4 required';
    END IF;
END
$guard$;

-- MF-006: Account revocation epoch and device handle
ALTER TABLE mf_identity.account
    ADD COLUMN IF NOT EXISTS revocation_epoch integer NOT NULL DEFAULT 1 CHECK (revocation_epoch >= 1);

-- MF-014: Distinct account lifecycle status (ACTIVE, USER_PAUSED, TRUST_SUSPENDED)
ALTER TABLE mf_identity.account
    ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'ACTIVE'
    CHECK (lifecycle_status IN ('ACTIVE', 'USER_PAUSED', 'TRUST_SUSPENDED'));

-- MF-007: Owner-scoped interrupted drafts
CREATE TABLE IF NOT EXISTS mf_identity.draft (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    step text NOT NULL,
    title text NOT NULL,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    return_path text NOT NULL CHECK (return_path LIKE '/%' AND return_path NOT LIKE '//%'),
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_identity.draft FROM PUBLIC;

-- MF-009: Self-scoped redacted security event history
CREATE TABLE IF NOT EXISTS mf_identity.security_event (
    seq bigserial PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    event_type text NOT NULL,
    summary text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_identity.security_event FROM PUBLIC;

-- MF-010: Versioned per-purpose consent events
CREATE TABLE IF NOT EXISTS mf_identity.consent_event (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    purpose text NOT NULL,
    notice_version text NOT NULL,
    granted boolean NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_identity.consent_event FROM PUBLIC;

-- MF-034 & MF-163: Scoped case grants & separated case lifecycle events
CREATE TABLE IF NOT EXISTS mf_identity.review_case (
    id text PRIMARY KEY,
    sensitivity text NOT NULL CHECK (sensitivity IN ('NORMAL', 'HIGH')),
    subject_id uuid NOT NULL REFERENCES mf_identity.account(id),
    assigned_officer_id text NULL,
    purpose text NULL,
    grant_expires_at timestamptz NULL,
    trace_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_identity.review_case FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (5)
ON CONFLICT (version) DO NOTHING;

COMMIT;
