BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 5) THEN
    RAISE EXCEPTION 'Governance migration v5 required';
  END IF;
END
$guard$;

ALTER TABLE mf_identity.account ADD COLUMN IF NOT EXISTS age_eligible boolean NOT NULL DEFAULT false;
-- Legacy sessions lack a digest and cannot authenticate.
ALTER TABLE mf_identity.session
  ADD COLUMN IF NOT EXISTS token_sha256 bytea CHECK (octet_length(token_sha256) = 32),
  ADD COLUMN IF NOT EXISTS device_id text,
  ADD COLUMN IF NOT EXISTS epoch integer CHECK (epoch > 0);
CREATE UNIQUE INDEX IF NOT EXISTS session_token ON mf_identity.session(token_sha256);
CREATE INDEX IF NOT EXISTS session_device ON mf_identity.session(account_id, device_id);
CREATE INDEX IF NOT EXISTS history_owner ON mf_identity.security_event(account_id, seq);
CREATE INDEX IF NOT EXISTS phone_owner ON mf_identity.phone_challenge(account_id, purpose);

-- Provisioned by a trusted reviewer, never by an HTTP request.
CREATE TABLE IF NOT EXISTS mf_identity.officer_grant (
  case_id text REFERENCES mf_identity.review_case(id),
  account_id uuid REFERENCES mf_identity.account(id),
  purpose text NOT NULL CHECK (purpose IN ('review','high_review')),
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > starts_at),
  PRIMARY KEY(case_id, account_id)
);
REVOKE ALL ON mf_identity.officer_grant FROM PUBLIC;

DO $policies$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['account','external_identity','session','email_challenge',
    'phone_challenge','consent_event','security_event','mfa_assertion','officer_grant','review_case']
  LOOP
    EXECUTE format('ALTER TABLE mf_identity.%I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('ALTER TABLE mf_identity.%I FORCE ROW LEVEL SECURITY',rel);
    EXECUTE format('DROP POLICY IF EXISTS auth_owner ON mf_identity.%I',rel);
    IF rel <> 'review_case' THEN
      EXECUTE format('CREATE POLICY auth_owner ON mf_identity.%I USING
        (%I = nullif(current_setting(''manfund.account_id'',true),'''')::uuid)',
        rel, CASE WHEN rel = 'account' THEN 'id' ELSE 'account_id' END);
    END IF;
  END LOOP;
END
$policies$;

DROP POLICY IF EXISTS bearer_lookup ON mf_identity.session;
CREATE POLICY bearer_lookup ON mf_identity.session FOR SELECT USING
  (token_sha256 = decode(current_setting('manfund.bearer_hash',true),'hex'));
CREATE POLICY auth_owner ON mf_identity.review_case USING (
  subject_id <> nullif(current_setting('manfund.account_id',true),'')::uuid
  AND EXISTS (SELECT FROM mf_identity.officer_grant g WHERE g.case_id = review_case.id
    AND g.purpose = CASE WHEN sensitivity='HIGH' THEN 'high_review' ELSE 'review' END
    AND g.starts_at <= clock_timestamp() AND g.expires_at > clock_timestamp())
) WITH CHECK (assigned_officer_id = current_setting('manfund.account_id',true));

INSERT INTO mf_meta.schema_version(version) VALUES (6) ON CONFLICT DO NOTHING;
COMMIT;
