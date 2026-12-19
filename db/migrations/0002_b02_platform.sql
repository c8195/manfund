BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 1) THEN
        RAISE EXCEPTION 'Bootstrap migration v1 required';
    END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_platform;
REVOKE ALL ON SCHEMA mf_platform FROM PUBLIC;

-- MF-164: Append-only privileged audit events
CREATE TABLE IF NOT EXISTS mf_platform.audit_event (
    seq bigserial PRIMARY KEY,
    id uuid NOT NULL UNIQUE,
    actor_id text NOT NULL,
    scope text NOT NULL,
    action text NOT NULL,
    result text NOT NULL CHECK (result IN ('ALLOW', 'DENY', 'HOLD')),
    reason text NOT NULL,
    corrects_event_id uuid NULL REFERENCES mf_platform.audit_event(id),
    prev_hash text NOT NULL,
    entry_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_platform.audit_event FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.reject_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_event is append-only' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_event_immutable ON mf_platform.audit_event;
CREATE TRIGGER trg_audit_event_immutable
    BEFORE UPDATE OR DELETE ON mf_platform.audit_event
    FOR EACH ROW EXECUTE FUNCTION mf_platform.reject_audit_mutation();

-- MF-161: Idempotent mutation records
CREATE TABLE IF NOT EXISTS mf_platform.idempotency_key (
    actor_id text NOT NULL,
    route text NOT NULL,
    idempotency_key text NOT NULL,
    request_digest text NOT NULL,
    response_status integer NOT NULL,
    response_body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (actor_id, route, idempotency_key)
);
REVOKE ALL ON TABLE mf_platform.idempotency_key FROM PUBLIC;

-- MF-162: Optimistic concurrency + soft-delete tombstone
CREATE TABLE IF NOT EXISTS mf_platform.versioned_record (
    id text PRIMARY KEY,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    payload jsonb NOT NULL,
    deleted_at timestamptz NULL,
    blob_purged_at timestamptz NULL
);
REVOKE ALL ON TABLE mf_platform.versioned_record FROM PUBLIC;

-- MF-167: Transactional outbox + consumer delivery deduplication
CREATE TABLE IF NOT EXISTS mf_platform.outbox_event (
    event_id text PRIMARY KEY,
    event_type text NOT NULL,
    payload jsonb NOT NULL,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SENT', 'POISON')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    lease_until timestamptz NULL,
    last_error text NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON TABLE mf_platform.outbox_event FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_platform.event_delivery (
    consumer text NOT NULL,
    event_id text NOT NULL REFERENCES mf_platform.outbox_event(event_id),
    delivered_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (consumer, event_id)
);
REVOKE ALL ON TABLE mf_platform.event_delivery FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (2)
ON CONFLICT (version) DO NOTHING;

COMMIT;
