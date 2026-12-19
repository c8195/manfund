BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 3) THEN
        RAISE EXCEPTION 'Identity migration v3 required';
    END IF;
END
$guard$;

-- MF-003: Mobile OTP challenges (separate registration vs step-up, hashed phone & code, retry cap)
CREATE TABLE IF NOT EXISTS mf_identity.phone_challenge (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    phone_sha256 text NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('REGISTRATION', 'STEP_UP')),
    code_sha256 bytea NOT NULL,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 3),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz NULL,
    revoked_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_identity.phone_challenge FROM PUBLIC;

-- MF-004: Session-bound provider MFA assertions (never stores TOTP seeds locally)
CREATE TABLE IF NOT EXISTS mf_identity.mfa_assertion (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    session_id uuid NOT NULL REFERENCES mf_identity.session(id),
    issuer text NOT NULL,
    subject text NOT NULL,
    audience text NOT NULL,
    amr text[] NOT NULL CHECK (cardinality(amr) >= 1),
    verified_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (issuer, subject) REFERENCES mf_identity.external_identity(issuer, subject)
);
REVOKE ALL ON TABLE mf_identity.mfa_assertion FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (4)
ON CONFLICT (version) DO NOTHING;

COMMIT;
