BEGIN;
DO $guard$ BEGIN
  IF current_database()<>'manfund_synthetic' OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version=28) THEN
    RAISE EXCEPTION 'Synthetic schema v28 required';
  END IF;
END $guard$;
ALTER TABLE mf_opportunities.application_draft ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1 CHECK(version>0);
INSERT INTO mf_meta.schema_version(version) VALUES(29) ON CONFLICT DO NOTHING;
COMMIT;
