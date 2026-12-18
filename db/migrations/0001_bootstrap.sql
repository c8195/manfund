BEGIN;

CREATE SCHEMA IF NOT EXISTS mf_meta;
REVOKE ALL ON SCHEMA mf_meta FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_meta.schema_version (
    version integer PRIMARY KEY CHECK (version > 0),
    applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_meta.schema_version FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (1)
ON CONFLICT (version) DO NOTHING;

COMMIT;
