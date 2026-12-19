BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 2) THEN
        RAISE EXCEPTION 'Platform migration v2 required';
    END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_identity;
REVOKE ALL ON SCHEMA mf_identity FROM PUBLIC;

-- MF-001: Account -> ExternalIdentity -> Session -> EmailChallenge
CREATE TABLE IF NOT EXISTS mf_identity.account (
    id uuid PRIMARY KEY,
    email_normalized text NOT NULL CHECK (email_normalized = lower(btrim(email_normalized)) AND position('@' in email_normalized) > 1),
    email_verified_at timestamptz NULL,
    phone_verified_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_identity.account FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_identity.external_identity (
    issuer text NOT NULL,
    subject text NOT NULL,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    audience text NOT NULL,
    subject_expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (issuer, subject)
);
REVOKE ALL ON TABLE mf_identity.external_identity FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_identity.session (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    issuer text NOT NULL,
    subject text NOT NULL,
    audience text NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (issuer, subject) REFERENCES mf_identity.external_identity(issuer, subject)
);
REVOKE ALL ON TABLE mf_identity.session FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_identity.email_challenge (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    email_normalized text NOT NULL,
    token_sha256 bytea NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz NULL,
    revoked_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_identity.email_challenge FROM PUBLIC;

CREATE INDEX IF NOT EXISTS idx_email_challenge_account_active
    ON mf_identity.email_challenge (account_id)
    WHERE consumed_at IS NULL AND revoked_at IS NULL;

INSERT INTO mf_meta.schema_version (version) VALUES (3)
ON CONFLICT (version) DO NOTHING;

COMMIT;
