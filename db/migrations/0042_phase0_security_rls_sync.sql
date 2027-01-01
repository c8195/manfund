BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 41) THEN
        RAISE EXCEPTION 'Events catalog migration v41 required';
    END IF;
END
$guard$;

-- Phase 0 (MF-007): Close the sole non-system table RLS gap on mf_identity.draft.
-- Keep least-privilege table grants untouched (no implicit PUBLIC or mf_auth grant).
ALTER TABLE mf_identity.draft ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_identity.draft FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mf_identity.draft FROM PUBLIC;

DROP POLICY IF EXISTS draft_owner_all ON mf_identity.draft;
CREATE POLICY draft_owner_all ON mf_identity.draft
    FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

INSERT INTO mf_meta.schema_version (version) VALUES (42)
ON CONFLICT (version) DO NOTHING;

COMMIT;
