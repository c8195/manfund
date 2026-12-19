BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 6) THEN
        RAISE EXCEPTION 'Auth API migration v6 required';
    END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_profile;
REVOKE ALL ON SCHEMA mf_profile FROM PUBLIC;

-- MF-008: Unique canonical handle reservation with cooldown & retired alias tracking
CREATE TABLE IF NOT EXISTS mf_profile.handle_reservation (
    account_id uuid PRIMARY KEY REFERENCES mf_identity.account(id),
    handle_canonical text NOT NULL UNIQUE CHECK (handle_canonical = lower(btrim(handle_canonical)) AND length(handle_canonical) BETWEEN 3 AND 30),
    last_renamed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cooldown_seconds integer NOT NULL DEFAULT 2592000 CHECK (cooldown_seconds >= 0)
);
REVOKE ALL ON TABLE mf_profile.handle_reservation FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_profile.retired_handle (
    handle_canonical text PRIMARY KEY,
    former_account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    retired_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_profile.retired_handle FROM PUBLIC;

ALTER TABLE mf_profile.handle_reservation ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.handle_reservation FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS handle_owner ON mf_profile.handle_reservation;
CREATE POLICY handle_owner ON mf_profile.handle_reservation
    USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

ALTER TABLE mf_profile.retired_handle ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.retired_handle FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retired_owner ON mf_profile.retired_handle;
CREATE POLICY retired_owner ON mf_profile.retired_handle
    USING (former_account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

INSERT INTO mf_meta.schema_version (version) VALUES (7)
ON CONFLICT (version) DO NOTHING;

COMMIT;
