BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 12) THEN
    RAISE EXCEPTION 'Public handle view migration v12 required';
  END IF;
END
$guard$;

-- Allow exact (issuer, subject) lookup under forced RLS strictly for server-side
-- OIDC login verification (never matches unscoped queries or partial keys).
DROP POLICY IF EXISTS oidc_subject_lookup ON mf_identity.external_identity;
CREATE POLICY oidc_subject_lookup ON mf_identity.external_identity FOR SELECT USING (
  issuer = nullif(current_setting('manfund.oidc_issuer', true), '')
  AND subject = nullif(current_setting('manfund.oidc_subject', true), '')
);

INSERT INTO mf_meta.schema_version (version) VALUES (13)
ON CONFLICT (version) DO NOTHING;

COMMIT;
