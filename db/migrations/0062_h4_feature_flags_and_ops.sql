BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 61) THEN
        RAISE EXCEPTION 'Schema v61 required for H4 feature flags and ops telemetry';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Persistent Feature Flags w/ Targeting & Immutable Audit Trail (#46, MF-168)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_platform.feature_flag (
    environment text NOT NULL CHECK (environment IN ('local', 'test', 'staging', 'production', 'live')),
    flag_key text NOT NULL CHECK (flag_key ~ '^[a-zA-Z0-9._-]{2,80}$'),
    enabled boolean NOT NULL DEFAULT false,
    rollout_percent integer NOT NULL DEFAULT 0 CHECK (rollout_percent BETWEEN 0 AND 100),
    target_actors text[] NOT NULL DEFAULT ARRAY[]::text[],
    target_groups text[] NOT NULL DEFAULT ARRAY[]::text[],
    description text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(description) <= 500),
    updated_by uuid NULL REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (environment, flag_key)
);

REVOKE ALL ON TABLE mf_platform.feature_flag FROM PUBLIC;
ALTER TABLE mf_platform.feature_flag ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.feature_flag FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feature_flag_read_roles ON mf_platform.feature_flag;
CREATE POLICY feature_flag_read_roles ON mf_platform.feature_flag FOR SELECT
    USING (current_user IN ('mf_auth', 'mf_processor')
        OR mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS feature_flag_gov_write ON mf_platform.feature_flag;
CREATE POLICY feature_flag_gov_write ON mf_platform.feature_flag FOR ALL
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid))
    WITH CHECK (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE TABLE IF NOT EXISTS mf_platform.feature_flag_audit (
    id bigserial PRIMARY KEY,
    environment text NOT NULL CHECK (environment IN ('local', 'test', 'staging', 'production', 'live')),
    flag_key text NOT NULL CHECK (flag_key ~ '^[a-zA-Z0-9._-]{2,80}$'),
    actor_id uuid NULL REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    prev_enabled boolean NULL,
    next_enabled boolean NOT NULL,
    prev_rollout_percent integer NULL,
    next_rollout_percent integer NOT NULL CHECK (next_rollout_percent BETWEEN 0 AND 100),
    reason text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(reason) <= 500),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

REVOKE ALL ON TABLE mf_platform.feature_flag_audit FROM PUBLIC;
ALTER TABLE mf_platform.feature_flag_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.feature_flag_audit FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feature_flag_audit_gov_read ON mf_platform.feature_flag_audit;
CREATE POLICY feature_flag_audit_gov_read ON mf_platform.feature_flag_audit FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE OR REPLACE FUNCTION mf_platform.prevent_feature_flag_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
BEGIN
    RAISE EXCEPTION 'FEATURE_FLAG_AUDIT_IMMUTABLE' USING ERRCODE = '42501';
END
$fn$;

DROP TRIGGER IF EXISTS trg_feature_flag_audit_immutable ON mf_platform.feature_flag_audit;
CREATE TRIGGER trg_feature_flag_audit_immutable
    BEFORE UPDATE OR DELETE ON mf_platform.feature_flag_audit
    FOR EACH ROW EXECUTE FUNCTION mf_platform.prevent_feature_flag_audit_mutation();

-- Keep sensitive/gated defaults strictly CLOSED in every environment.
INSERT INTO mf_platform.feature_flag (environment, flag_key, enabled, rollout_percent, description)
SELECT env, gate.flag_key, false, 0, gate.description
FROM unnest(ARRAY['local', 'test', 'staging', 'production', 'live']) AS env
CROSS JOIN (
    VALUES
        ('adr012_financial_execution', 'ADR-012 financial custody/payments remain closed'),
        ('federation_gate', 'Federation gate remains closed'),
        ('licensed_catalog_ingest', 'MF-069..077 licensed catalog remains closed'),
        ('b09_live_enrollment', 'B09 live pilot enrollment remains closed')
) AS gate(flag_key, description)
ON CONFLICT (environment, flag_key) DO NOTHING;

CREATE OR REPLACE FUNCTION mf_platform.set_feature_flag(
    p_bearer bytea,
    p_environment text,
    p_flag_key text,
    p_enabled boolean,
    p_rollout_percent integer DEFAULT 100,
    p_target_actors text[] DEFAULT ARRAY[]::text[],
    p_target_groups text[] DEFAULT ARRAY[]::text[],
    p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    v_actor uuid;
    v_prev mf_platform.feature_flag%ROWTYPE;
    v_had_prev boolean := false;
    v_pct integer;
BEGIN
    IF session_user NOT IN ('mf_auth', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    v_actor := mf_governance.require_privileged_operator(p_bearer, 'governance');

    IF p_environment NOT IN ('local', 'test', 'staging', 'production', 'live') THEN
        RAISE EXCEPTION 'INVALID_ENVIRONMENT' USING ERRCODE = '22023';
    END IF;
    IF p_flag_key IS NULL OR p_flag_key !~ '^[a-zA-Z0-9._-]{2,80}$' THEN
        RAISE EXCEPTION 'INVALID_FLAG_KEY' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(p_enabled, false)
       AND p_flag_key IN ('adr012_financial_execution', 'federation_gate', 'licensed_catalog_ingest', 'b09_live_enrollment') THEN
        RAISE EXCEPTION 'GOVERNANCE_GATE_CLOSED' USING ERRCODE = '42501';
    END IF;

    v_pct := GREATEST(0, LEAST(100, COALESCE(p_rollout_percent, 0)));

    SELECT * INTO v_prev
    FROM mf_platform.feature_flag
    WHERE environment = p_environment AND flag_key = p_flag_key
    FOR UPDATE;
    v_had_prev := FOUND;

    INSERT INTO mf_platform.feature_flag (
        environment, flag_key, enabled, rollout_percent, target_actors, target_groups, updated_by, updated_at
    ) VALUES (
        p_environment, p_flag_key, COALESCE(p_enabled, false), v_pct,
        COALESCE(p_target_actors, ARRAY[]::text[]),
        COALESCE(p_target_groups, ARRAY[]::text[]),
        v_actor, pg_catalog.clock_timestamp()
    )
    ON CONFLICT (environment, flag_key) DO UPDATE SET
        enabled = EXCLUDED.enabled,
        rollout_percent = EXCLUDED.rollout_percent,
        target_actors = EXCLUDED.target_actors,
        target_groups = EXCLUDED.target_groups,
        updated_by = v_actor,
        updated_at = pg_catalog.clock_timestamp();

    INSERT INTO mf_platform.feature_flag_audit (
        environment, flag_key, actor_id, prev_enabled, next_enabled,
        prev_rollout_percent, next_rollout_percent, reason
    ) VALUES (
        p_environment, p_flag_key, v_actor,
        CASE WHEN v_had_prev THEN v_prev.enabled ELSE NULL END,
        COALESCE(p_enabled, false),
        CASE WHEN v_had_prev THEN v_prev.rollout_percent ELSE NULL END,
        v_pct,
        pg_catalog.left(COALESCE(p_reason, ''), 500)
    );

    RETURN pg_catalog.jsonb_build_object(
        'environment', p_environment,
        'flagKey', p_flag_key,
        'enabled', COALESCE(p_enabled, false),
        'rolloutPercent', v_pct
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_platform.set_feature_flag(bytea, text, text, boolean, integer, text[], text[], text) FROM PUBLIC;

-- ============================================================================
-- 2. Backup Verification & RTO/RPO Telemetry Log (#26, #126)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_platform.backup_verification_log (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    backup_id text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(backup_id)) BETWEEN 1 AND 160),
    sha256_hex text NOT NULL CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
    bytes_size bigint NOT NULL CHECK (bytes_size >= 0),
    rto_ms integer NOT NULL CHECK (rto_ms >= 0),
    rpo_seconds integer NOT NULL CHECK (rpo_seconds >= 0),
    sla_rto_met boolean NOT NULL,
    sla_rpo_met boolean NOT NULL,
    tombstones_applied integer NOT NULL DEFAULT 0 CHECK (tombstones_applied >= 0),
    verified_by text NOT NULL DEFAULT 'backup-verify' CHECK (pg_catalog.char_length(verified_by) <= 120),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

REVOKE ALL ON TABLE mf_platform.backup_verification_log FROM PUBLIC;
ALTER TABLE mf_platform.backup_verification_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.backup_verification_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backup_log_processor_write ON mf_platform.backup_verification_log;
CREATE POLICY backup_log_processor_write ON mf_platform.backup_verification_log FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS backup_log_gov_read ON mf_platform.backup_verification_log;
CREATE POLICY backup_log_gov_read ON mf_platform.backup_verification_log FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE OR REPLACE FUNCTION mf_platform.record_backup_verification(
    p_backup_id text,
    p_sha256_hex text,
    p_bytes_size bigint,
    p_rto_ms integer,
    p_rpo_seconds integer,
    p_tombstones_applied integer DEFAULT 0,
    p_verified_by text DEFAULT 'backup-verify'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    v_rto_met boolean := COALESCE(p_rto_ms, 0) <= 86400000;
    v_rpo_met boolean := COALESCE(p_rpo_seconds, 0) <= 86400;
    v_id uuid;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    INSERT INTO mf_platform.backup_verification_log (
        backup_id, sha256_hex, bytes_size, rto_ms, rpo_seconds,
        sla_rto_met, sla_rpo_met, tombstones_applied, verified_by
    ) VALUES (
        p_backup_id, lower(p_sha256_hex), p_bytes_size, p_rto_ms, p_rpo_seconds,
        v_rto_met, v_rpo_met, COALESCE(p_tombstones_applied, 0),
        pg_catalog.left(COALESCE(p_verified_by, 'backup-verify'), 120)
    )
    RETURNING id INTO v_id;

    RETURN pg_catalog.jsonb_build_object(
        'id', v_id,
        'slaRtoMet', v_rto_met,
        'slaRpoMet', v_rpo_met
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_platform.record_backup_verification(text, text, bigint, integer, integer, integer, text) FROM PUBLIC;

-- Least-privilege role grants
DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT SELECT ON mf_platform.feature_flag TO mf_auth;
        GRANT SELECT ON mf_platform.feature_flag_audit TO mf_auth;
        GRANT SELECT ON mf_platform.backup_verification_log TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_platform.set_feature_flag(bytea, text, text, boolean, integer, text[], text[], text) TO mf_auth;
    END IF;

    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT SELECT ON mf_platform.feature_flag TO mf_processor;
        GRANT SELECT, INSERT ON mf_platform.backup_verification_log TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.record_backup_verification(text, text, bigint, integer, integer, integer, text) TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (62)
ON CONFLICT (version) DO NOTHING;

COMMIT;
