BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 7) THEN
        RAISE EXCEPTION 'Handle migration v7 required';
    END IF;
END
$guard$;

-- MF-019..MF-025: Profile, personas, portfolio items, and credential claims
CREATE TABLE IF NOT EXISTS mf_profile.person_profile (
    account_id uuid PRIMARY KEY REFERENCES mf_identity.account(id),
    stage_name text NOT NULL,
    legal_name_private text NULL,
    pronouns text NULL,
    bio text NOT NULL DEFAULT '',
    bio_public boolean NOT NULL DEFAULT false,
    active_persona text NOT NULL DEFAULT 'actor',
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_profile.person_profile FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_profile.portfolio_item (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    title text NOT NULL,
    rights_declared boolean NOT NULL DEFAULT false,
    scan_status text NOT NULL DEFAULT 'PENDING' CHECK (scan_status IN ('PENDING', 'CLEAN', 'FLAGGED')),
    preview_allowed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_profile.portfolio_item FROM PUBLIC;

-- MF-038: Personal safety blocks
CREATE TABLE IF NOT EXISTS mf_profile.safety_block (
    blocker_id uuid NOT NULL REFERENCES mf_identity.account(id),
    blocked_id uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
REVOKE ALL ON TABLE mf_profile.safety_block FROM PUBLIC;

-- MF-040: Versioned film craft taxonomy
CREATE TABLE IF NOT EXISTS mf_profile.taxonomy_node (
    id text PRIMARY KEY,
    label text NOT NULL,
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    retired boolean NOT NULL DEFAULT false,
    successor_id text NULL REFERENCES mf_profile.taxonomy_node(id)
);
REVOKE ALL ON TABLE mf_profile.taxonomy_node FROM PUBLIC;

-- MF-126, MF-130..MF-132, MF-171: Upload quarantine & integrity tracking
CREATE SCHEMA IF NOT EXISTS mf_uploads;
REVOKE ALL ON SCHEMA mf_uploads FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_uploads.media_object (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    bucket text NOT NULL CHECK (bucket IN ('QUARANTINE', 'CLEARED', 'DERIVATIVES')),
    object_key text NOT NULL UNIQUE,
    original_sha256 text NOT NULL CHECK (length(original_sha256) = 64),
    derivative_sha256 text NULL,
    scan_status text NOT NULL DEFAULT 'PENDING_SCAN' CHECK (scan_status IN ('PENDING_SCAN', 'CLEARED', 'REJECTED_TYPE_MISMATCH', 'QUARANTINED_MALWARE', 'INTEGRITY_MISMATCH')),
    metadata_stripped boolean NOT NULL DEFAULT false,
    byte_size bigint NOT NULL CHECK (byte_size > 0),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_uploads.media_object FROM PUBLIC;

ALTER TABLE mf_profile.person_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.person_profile FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS profile_owner ON mf_profile.person_profile;
CREATE POLICY profile_owner ON mf_profile.person_profile
    USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

ALTER TABLE mf_uploads.media_object ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_uploads.media_object FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS media_owner ON mf_uploads.media_object;
CREATE POLICY media_owner ON mf_uploads.media_object
    USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

INSERT INTO mf_meta.schema_version (version) VALUES (8)
ON CONFLICT (version) DO NOTHING;

COMMIT;
