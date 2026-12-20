BEGIN;
DO $guard$ BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version=13) THEN
    RAISE EXCEPTION 'Migration 13 required';
  END IF;
END $guard$;
ALTER TABLE mf_uploads.media_object ADD COLUMN IF NOT EXISTS derivative_bytes bytea
  CHECK (octet_length(derivative_bytes) <= 16777216);
CREATE UNIQUE INDEX IF NOT EXISTS portfolio_owner_key ON mf_profile.portfolio_item(id,account_id);
DO $ownership$ BEGIN
  IF NOT EXISTS(SELECT FROM pg_constraint WHERE conname='media_portfolio_owner'
    AND conrelid='mf_uploads.media_object'::regclass) THEN
    ALTER TABLE mf_uploads.media_object ADD CONSTRAINT media_portfolio_owner
      FOREIGN KEY(portfolio_id,owner_id) REFERENCES mf_profile.portfolio_item(id,account_id);
  END IF;
END $ownership$;
CREATE OR REPLACE VIEW mf_profile.public_portfolio_derivative WITH(security_barrier=true) AS
SELECT p.id,p.title,p.account_id,encode(m.derivative_bytes,'base64') AS png
FROM mf_profile.portfolio_item p JOIN mf_uploads.media_object m ON m.portfolio_id=p.id AND m.owner_id=p.account_id
WHERE p.rights_declared AND p.scan_status='CLEAN' AND p.preview_allowed
  AND m.scan_status='CLEARED' AND m.metadata_stripped AND m.derivative_bytes IS NOT NULL
  AND EXISTS(SELECT FROM mf_profile.public_card c WHERE c.account_id=p.account_id);
REVOKE ALL ON mf_profile.public_portfolio_derivative FROM PUBLIC;
DROP POLICY IF EXISTS media_processor ON mf_uploads.media_object;
CREATE POLICY media_processor ON mf_uploads.media_object
  USING (current_user='mf_processor') WITH CHECK (current_user='mf_processor');
DROP POLICY IF EXISTS portfolio_processor ON mf_profile.portfolio_item;
CREATE POLICY portfolio_processor ON mf_profile.portfolio_item
  USING (current_user='mf_processor') WITH CHECK (current_user='mf_processor');
ALTER TABLE mf_profile.badge ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE mf_profile.badge ADD COLUMN IF NOT EXISTS verification_source text;
CREATE OR REPLACE VIEW mf_profile.public_profile_badge WITH(security_barrier=true) AS
SELECT b.id,b.tier,b.issuer,b.scope,b.expires_at,b.disclosure FROM mf_profile.badge b
WHERE b.revoked_at IS NULL AND b.expires_at>clock_timestamp()
  AND EXISTS(SELECT FROM mf_profile.public_card c WHERE c.account_id=b.account_id);
REVOKE ALL ON mf_profile.public_profile_badge FROM PUBLIC;
CREATE TABLE IF NOT EXISTS mf_profile.badge_review_event (
  id uuid PRIMARY KEY, badge_id uuid NOT NULL REFERENCES mf_profile.badge(id),
  reviewer_id uuid NOT NULL REFERENCES mf_identity.account(id), case_id text NOT NULL,
  action text NOT NULL CHECK(action IN ('ISSUE','REVOKE')), created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON mf_profile.badge_review_event FROM PUBLIC;
ALTER TABLE mf_profile.badge_review_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.badge_review_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS review_event_owner ON mf_profile.badge_review_event;
CREATE POLICY review_event_owner ON mf_profile.badge_review_event
  USING (reviewer_id=nullif(current_setting('manfund.account_id',true),'')::uuid);
CREATE OR REPLACE FUNCTION mf_profile.review_badge(
  bearer bytea, review_case_id text, action_name text, badge_id uuid, badge_tier text,
  claim_scope text, valid_until timestamptz, source_reference text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE actor uuid; subject uuid; result uuid;
BEGIN
  IF current_database()<>'manfund_synthetic' OR session_user<>'mf_auth' THEN
    RAISE EXCEPTION 'Review denied' USING ERRCODE='42501';
  END IF;
  SELECT s.account_id INTO actor FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id=s.account_id
    JOIN mf_identity.external_identity e USING(account_id,issuer,subject,audience)
    WHERE s.token_sha256=bearer AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND s.epoch=a.revocation_epoch AND a.lifecycle_status='ACTIVE'
      AND e.subject_expires_at>clock_timestamp()
      AND EXISTS(SELECT FROM mf_identity.mfa_assertion m WHERE m.session_id=s.id
        AND m.account_id=s.account_id AND m.issuer=s.issuer AND m.subject=s.subject
        AND m.audience=s.audience AND m.verified_at<=clock_timestamp()
        AND m.expires_at>clock_timestamp() AND m.amr && ARRAY['totp','mfa']);
  SELECT c.subject_id INTO subject FROM mf_identity.review_case c
    JOIN mf_identity.officer_grant g ON g.case_id=c.id AND g.account_id=actor
    WHERE c.id=review_case_id AND c.assigned_officer_id=actor::text
      AND c.purpose=g.purpose AND c.grant_expires_at>clock_timestamp()
      AND g.starts_at<=clock_timestamp() AND g.expires_at>clock_timestamp()
      AND (c.sensitivity='NORMAL' OR g.purpose='high_review') FOR UPDATE OF c,g;
  IF actor IS NULL OR subject IS NULL OR actor=subject THEN
    RAISE EXCEPTION 'Review denied' USING ERRCODE='42501';
  END IF;
  IF action_name='ISSUE' THEN
    IF badge_tier NOT IN ('PERSONAL_IDENTITY','ORG_REPRESENTATION') OR badge_tier IS NULL
      OR valid_until IS NULL OR NOT isfinite(valid_until) OR valid_until<=clock_timestamp()
      OR nullif(btrim(claim_scope),'') IS NULL OR nullif(btrim(source_reference),'') IS NULL THEN
      RAISE EXCEPTION 'Invalid claim' USING ERRCODE='22023';
    END IF;
    INSERT INTO mf_profile.badge(id,account_id,tier,issuer,scope,expires_at,disclosure,verification_source)
      VALUES(badge_id,subject,badge_tier,actor::text,claim_scope,valid_until,
        CASE WHEN badge_tier='ORG_REPRESENTATION' THEN 'Time-bounded organizational authority only. Not an endorsement or financial promise.'
        ELSE 'Identity check only. Not an endorsement or financial promise.' END,source_reference)
      RETURNING id INTO result;
  ELSIF action_name='REVOKE' THEN
    UPDATE mf_profile.badge SET revoked_at=clock_timestamp()
      WHERE id=badge_id AND account_id=subject AND revoked_at IS NULL RETURNING id INTO result;
    IF result IS NULL THEN RAISE EXCEPTION 'Review denied' USING ERRCODE='42501'; END IF;
  ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
  INSERT INTO mf_profile.badge_review_event(id,badge_id,reviewer_id,case_id,action)
    VALUES(gen_random_uuid(),result,actor,review_case_id,action_name);
  RETURN result;
END $body$;
REVOKE ALL ON FUNCTION mf_profile.review_badge(bytea,text,text,uuid,text,text,timestamptz,text) FROM PUBLIC;
DO $existing_role$ BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='mf_auth') THEN
    REVOKE INSERT,UPDATE,DELETE ON mf_profile.badge FROM mf_auth;
    GRANT SELECT ON mf_profile.public_profile_badge,mf_profile.public_portfolio_derivative TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_profile.review_badge(bytea,text,text,uuid,text,text,timestamptz,text) TO mf_auth;
  END IF;
END $existing_role$;
INSERT INTO mf_meta.schema_version(version) VALUES(14) ON CONFLICT DO NOTHING;
COMMIT;
