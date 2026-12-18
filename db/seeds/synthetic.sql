BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR current_setting('manfund.fixture_mode', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Synthetic fixture target required' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 1) THEN
        RAISE EXCEPTION 'Bootstrap migration required';
    END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_fixture;
REVOKE ALL ON SCHEMA mf_fixture FROM PUBLIC;
CREATE TABLE IF NOT EXISTS mf_fixture.sample (
    label text PRIMARY KEY CHECK (label IN ('synthetic-alpha', 'synthetic-beta'))
);
REVOKE ALL ON TABLE mf_fixture.sample FROM PUBLIC;
INSERT INTO mf_fixture.sample (label) VALUES ('synthetic-alpha'), ('synthetic-beta')
ON CONFLICT (label) DO NOTHING;

COMMIT;
