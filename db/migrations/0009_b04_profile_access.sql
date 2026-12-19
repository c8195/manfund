BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 8) THEN
    RAISE EXCEPTION 'Profile migration v8 required';
  END IF;
  -- Earlier fixture code incorrectly treated a rights assertion as a scan result.
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 9) THEN
    UPDATE mf_profile.portfolio_item SET scan_status='PENDING', preview_allowed=false;
  END IF;
END
$guard$;

ALTER TABLE mf_profile.person_profile ADD COLUMN IF NOT EXISTS links text[] NOT NULL DEFAULT '{}';
-- This disposable fixture stores bounded synthetic PNGs only. No object read grant.
ALTER TABLE mf_uploads.media_object
  ADD COLUMN IF NOT EXISTS private_bytes bytea CHECK (octet_length(private_bytes) BETWEEN 24 AND 40960),
  ADD COLUMN IF NOT EXISTS portfolio_id uuid UNIQUE REFERENCES mf_profile.portfolio_item(id);
ALTER TABLE mf_identity.account ADD COLUMN IF NOT EXISTS upload_bytes bigint NOT NULL DEFAULT 0
  CHECK (upload_bytes BETWEEN 0 AND 10485760);
CREATE TABLE IF NOT EXISTS mf_profile.onboarding_step (
  account_id uuid REFERENCES mf_identity.account(id),
  step text NOT NULL,
  data jsonb NOT NULL,
  skipped boolean NOT NULL,
  PRIMARY KEY (account_id, step)
);
CREATE TABLE IF NOT EXISTS mf_profile.support_request (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  kind text NOT NULL CHECK (kind IN ('help','safety')),
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
DO $policies$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['portfolio_item','onboarding_step','support_request']
  LOOP
    EXECUTE format('ALTER TABLE mf_profile.%I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('ALTER TABLE mf_profile.%I FORCE ROW LEVEL SECURITY',rel);
    EXECUTE format('DROP POLICY IF EXISTS profile_owner ON mf_profile.%I',rel);
    EXECUTE format('CREATE POLICY profile_owner ON mf_profile.%I USING
      (account_id = nullif(current_setting(''manfund.account_id'',true),'''')::uuid)',rel);
  END LOOP;
END
$policies$;

-- Only expose the requested public projection, never the private account row.
CREATE OR REPLACE VIEW mf_profile.public_card WITH (security_barrier=true) AS
SELECT p.account_id, p.stage_name, p.pronouns, p.links,
       CASE WHEN p.bio_public THEN p.bio END AS bio,
       h.handle_canonical,
       (SELECT count(*)::int FROM mf_profile.portfolio_item i WHERE i.account_id=p.account_id
          AND i.rights_declared AND i.scan_status='CLEAN' AND i.preview_allowed) AS eligible
FROM mf_profile.person_profile p JOIN mf_identity.account a ON a.id=p.account_id
LEFT JOIN mf_profile.handle_reservation h ON h.account_id=p.account_id
WHERE a.lifecycle_status='ACTIVE' AND a.age_eligible AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND p.account_id::text=current_setting('manfund.public_target',true)
  AND NOT EXISTS (SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id=p.account_id AND b.blocked_id::text=current_setting('manfund.account_id',true))
       OR (b.blocked_id=p.account_id AND b.blocker_id::text=current_setting('manfund.account_id',true)));

CREATE OR REPLACE VIEW mf_profile.unavailable_handle WITH (security_barrier=true) AS
SELECT handle_canonical FROM mf_profile.retired_handle
WHERE handle_canonical=current_setting('manfund.requested_handle',true);

REVOKE ALL ON mf_profile.public_card, mf_profile.unavailable_handle FROM PUBLIC;
INSERT INTO mf_meta.schema_version(version) VALUES (9) ON CONFLICT DO NOTHING;
COMMIT;
