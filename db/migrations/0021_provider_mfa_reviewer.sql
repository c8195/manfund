BEGIN;
DO $guard$ BEGIN
  IF current_database()<>'manfund_synthetic' OR NOT EXISTS(SELECT FROM mf_meta.schema_version WHERE version=20) THEN
    RAISE EXCEPTION 'Synthetic schema version 20 required';
  END IF;
END $guard$;

-- Only the offline local bootstrap may configure identities. No HTTP self-grant.
CREATE TABLE IF NOT EXISTS mf_identity.local_reviewer_assignment(
  issuer text NOT NULL, subject text NOT NULL, expires_at timestamptz NOT NULL,
  PRIMARY KEY(issuer,subject)
);
REVOKE ALL ON mf_identity.local_reviewer_assignment FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.apply_local_reviewer(bearer bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE actor uuid; valid_until timestamptz;
BEGIN
  IF current_database()<>'manfund_synthetic' OR session_user<>'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE='42501';
  END IF;
  SELECT s.account_id,g.expires_at INTO actor,valid_until
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id=s.account_id
  JOIN mf_identity.local_reviewer_assignment g USING(issuer,subject)
  WHERE s.token_sha256=bearer AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
    AND s.epoch=a.revocation_epoch AND a.lifecycle_status='ACTIVE' AND g.expires_at>clock_timestamp();
  IF actor IS NULL THEN RETURN false; END IF;
  INSERT INTO mf_profile.admin_capability(account_id,capability,starts_at,expires_at)
    VALUES(actor,'opportunities',clock_timestamp(),valid_until)
    ON CONFLICT(account_id,capability) DO UPDATE SET starts_at=EXCLUDED.starts_at,expires_at=EXCLUDED.expires_at;
  INSERT INTO mf_identity.security_event(account_id,event_type,summary)
    VALUES(actor,'review.permission.assigned','Explicit local reviewer assignment applied');
  RETURN true;
END $body$;
REVOKE ALL ON FUNCTION mf_identity.apply_local_reviewer(bytea) FROM PUBLIC;
DROP POLICY IF EXISTS own_capability_read ON mf_profile.admin_capability;
CREATE POLICY own_capability_read ON mf_profile.admin_capability FOR SELECT
  USING(account_id=nullif(current_setting('manfund.account_id',true),'')::uuid);
DO $grants$ BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='mf_auth') THEN
    GRANT SELECT ON mf_profile.admin_capability TO mf_auth;
    GRANT INSERT ON mf_identity.mfa_assertion TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_identity.apply_local_reviewer(bytea) TO mf_auth;
  END IF;
END $grants$;
INSERT INTO mf_meta.schema_version(version) VALUES(21) ON CONFLICT DO NOTHING;
COMMIT;
