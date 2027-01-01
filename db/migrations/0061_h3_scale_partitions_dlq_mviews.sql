BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 60) THEN
        RAISE EXCEPTION 'Schema v60 required for H3 scale, partitions, DLQ & materialized views';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Worker Priority Queue, Unified Dead-Letter Queue & Heartbeat (#21, #36, #75, #93, #97)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_platform.worker_job (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lane text NOT NULL DEFAULT 'default'
        CHECK (lane IN ('critical', 'default', 'media', 'export', 'maintenance')),
    priority integer NOT NULL DEFAULT 0,
    job_type text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(job_type)) BETWEEN 1 AND 120),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'QUEUED'
        CHECK (status IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'DEAD')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 100),
    run_after timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    lease_until timestamptz NULL,
    locked_by text NULL,
    dedup_key text NULL,
    last_error text NULL,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    completed_at timestamptz NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_worker_job_active_dedup
    ON mf_platform.worker_job (dedup_key)
    WHERE dedup_key IS NOT NULL AND status IN ('QUEUED', 'PROCESSING');

CREATE INDEX IF NOT EXISTS idx_worker_job_claim
    ON mf_platform.worker_job (lane, priority DESC, run_after ASC, created_at ASC)
    WHERE status IN ('QUEUED', 'PROCESSING');

REVOKE ALL ON TABLE mf_platform.worker_job FROM PUBLIC;
ALTER TABLE mf_platform.worker_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.worker_job FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS worker_job_processor ON mf_platform.worker_job;
CREATE POLICY worker_job_processor ON mf_platform.worker_job FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS worker_job_gov_read ON mf_platform.worker_job;
CREATE POLICY worker_job_gov_read ON mf_platform.worker_job FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE TABLE IF NOT EXISTS mf_platform.worker_dlq (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lane text NOT NULL CHECK (lane IN ('critical', 'default', 'media', 'export', 'maintenance')),
    job_type text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(job_type)) BETWEEN 1 AND 120),
    source_table text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(source_table)) BETWEEN 1 AND 120),
    source_id text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(source_id)) BETWEEN 1 AND 160),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    error_code text NOT NULL DEFAULT 'WORKER_ERROR'
        CHECK (pg_catalog.char_length(pg_catalog.btrim(error_code)) BETWEEN 1 AND 120),
    error_message text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(error_message) <= 1000),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    status text NOT NULL DEFAULT 'DEAD' CHECK (status IN ('DEAD', 'REPLAYED', 'DISCARDED')),
    replayed_by uuid NULL REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    replayed_at timestamptz NULL,
    discarded_by uuid NULL REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    discarded_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_worker_dlq_dead_source
    ON mf_platform.worker_dlq (source_table, source_id)
    WHERE status = 'DEAD';

CREATE INDEX IF NOT EXISTS idx_worker_dlq_status_lane
    ON mf_platform.worker_dlq (status, lane, created_at DESC);

REVOKE ALL ON TABLE mf_platform.worker_dlq FROM PUBLIC;
ALTER TABLE mf_platform.worker_dlq ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.worker_dlq FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS worker_dlq_processor ON mf_platform.worker_dlq;
CREATE POLICY worker_dlq_processor ON mf_platform.worker_dlq FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS worker_dlq_gov_read ON mf_platform.worker_dlq;
CREATE POLICY worker_dlq_gov_read ON mf_platform.worker_dlq FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE TABLE IF NOT EXISTS mf_platform.worker_heartbeat (
    worker_id text PRIMARY KEY CHECK (pg_catalog.char_length(pg_catalog.btrim(worker_id)) BETWEEN 1 AND 160),
    lane text NOT NULL CHECK (lane IN ('critical', 'default', 'media', 'export', 'maintenance', 'all')),
    host text NOT NULL DEFAULT '',
    pid integer NOT NULL DEFAULT 0 CHECK (pid >= 0),
    status text NOT NULL CHECK (status IN ('STARTING', 'READY', 'DRAINING', 'STOPPED', 'DEGRADED')),
    in_flight integer NOT NULL DEFAULT 0 CHECK (in_flight >= 0),
    queue_depth integer NOT NULL DEFAULT 0 CHECK (queue_depth >= 0),
    last_error text NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    started_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    last_beat_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_worker_heartbeat_lane_beat
    ON mf_platform.worker_heartbeat (lane, last_beat_at DESC);

REVOKE ALL ON TABLE mf_platform.worker_heartbeat FROM PUBLIC;
ALTER TABLE mf_platform.worker_heartbeat ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.worker_heartbeat FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS worker_heartbeat_processor ON mf_platform.worker_heartbeat;
CREATE POLICY worker_heartbeat_processor ON mf_platform.worker_heartbeat FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS worker_heartbeat_gov_read ON mf_platform.worker_heartbeat;
CREATE POLICY worker_heartbeat_gov_read ON mf_platform.worker_heartbeat FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

-- ============================================================================
-- 2. Persistent Consumer Cursor & Replayable Outbox Bridge (#94)
-- ============================================================================

ALTER TABLE mf_platform.outbox_event
    ADD COLUMN IF NOT EXISTS seq bigserial;

CREATE INDEX IF NOT EXISTS idx_outbox_event_seq
    ON mf_platform.outbox_event (seq ASC);

CREATE TABLE IF NOT EXISTS mf_platform.event_consumer_cursor (
    consumer_id text PRIMARY KEY CHECK (pg_catalog.char_length(pg_catalog.btrim(consumer_id)) BETWEEN 1 AND 160),
    last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    last_event_id text NULL,
    cursor_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

REVOKE ALL ON TABLE mf_platform.event_consumer_cursor FROM PUBLIC;
ALTER TABLE mf_platform.event_consumer_cursor ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.event_consumer_cursor FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_cursor_processor ON mf_platform.event_consumer_cursor;
CREATE POLICY event_cursor_processor ON mf_platform.event_consumer_cursor FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS event_cursor_gov_read ON mf_platform.event_consumer_cursor;
CREATE POLICY event_cursor_gov_read ON mf_platform.event_consumer_cursor FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

-- ============================================================================
-- 3. Non-Destructive Range-Partitioned Append-Log Tables (#71, #95)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_platform.audit_event_archive (
    seq bigint NOT NULL,
    id uuid NOT NULL,
    actor_id text NOT NULL,
    scope text NOT NULL,
    action text NOT NULL,
    result text NOT NULL CHECK (result IN ('ALLOW', 'DENY', 'HOLD')),
    reason text NOT NULL,
    corrects_event_id uuid NULL,
    prev_hash text NOT NULL,
    entry_hash text NOT NULL,
    created_at timestamptz NOT NULL,
    archived_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (id, created_at),
    UNIQUE (seq, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS mf_platform.audit_event_archive_default
    PARTITION OF mf_platform.audit_event_archive DEFAULT;

REVOKE ALL ON TABLE mf_platform.audit_event_archive FROM PUBLIC;
REVOKE ALL ON TABLE mf_platform.audit_event_archive_default FROM PUBLIC;
ALTER TABLE mf_platform.audit_event_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.audit_event_archive FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_archive_processor ON mf_platform.audit_event_archive;
CREATE POLICY audit_archive_processor ON mf_platform.audit_event_archive FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS audit_archive_gov_read ON mf_platform.audit_event_archive;
CREATE POLICY audit_archive_gov_read ON mf_platform.audit_event_archive FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE TABLE IF NOT EXISTS mf_governance.rate_limit_hit_log (
    id bigint NOT NULL,
    bucket text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(bucket)) BETWEEN 1 AND 80),
    subject_key text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(subject_key)) BETWEEN 1 AND 128),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS mf_governance.rate_limit_hit_log_default
    PARTITION OF mf_governance.rate_limit_hit_log DEFAULT;

CREATE INDEX IF NOT EXISTS idx_rl_hit_log_bucket_subject
    ON mf_governance.rate_limit_hit_log (bucket, subject_key, created_at DESC);

REVOKE ALL ON TABLE mf_governance.rate_limit_hit_log FROM PUBLIC;
REVOKE ALL ON TABLE mf_governance.rate_limit_hit_log_default FROM PUBLIC;
ALTER TABLE mf_governance.rate_limit_hit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_governance.rate_limit_hit_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rl_hit_log_processor ON mf_governance.rate_limit_hit_log;
CREATE POLICY rl_hit_log_processor ON mf_governance.rate_limit_hit_log FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS rl_hit_log_gov_read ON mf_governance.rate_limit_hit_log;
CREATE POLICY rl_hit_log_gov_read ON mf_governance.rate_limit_hit_log FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE TABLE IF NOT EXISTS mf_hiring.notification_archive (
    id uuid NOT NULL,
    recipient_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    actor_id uuid NULL,
    source_kind text NOT NULL DEFAULT 'HIRING',
    event_type text NOT NULL,
    title text NOT NULL,
    summary text NOT NULL DEFAULT '',
    resource_ref text NOT NULL DEFAULT '',
    read_at timestamptz NULL,
    idempotency_key text NOT NULL,
    created_at timestamptz NOT NULL,
    archived_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS mf_hiring.notification_archive_default
    PARTITION OF mf_hiring.notification_archive DEFAULT;

CREATE INDEX IF NOT EXISTS idx_notif_archive_recipient
    ON mf_hiring.notification_archive (recipient_id, created_at DESC);

REVOKE ALL ON TABLE mf_hiring.notification_archive FROM PUBLIC;
REVOKE ALL ON TABLE mf_hiring.notification_archive_default FROM PUBLIC;
ALTER TABLE mf_hiring.notification_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.notification_archive FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notif_archive_processor ON mf_hiring.notification_archive;
CREATE POLICY notif_archive_processor ON mf_hiring.notification_archive FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS notif_archive_self_read ON mf_hiring.notification_archive;
CREATE POLICY notif_archive_self_read ON mf_hiring.notification_archive FOR SELECT
    USING (recipient_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS mf_platform.realtime_event_log (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    channel text NOT NULL DEFAULT 'mf_realtime',
    category text NOT NULL,
    event_name text NOT NULL,
    source_table text NULL,
    source_id uuid NULL,
    actor_id uuid NULL,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS mf_platform.realtime_event_log_default
    PARTITION OF mf_platform.realtime_event_log DEFAULT;

CREATE INDEX IF NOT EXISTS idx_realtime_event_log_cat_time
    ON mf_platform.realtime_event_log (category, created_at DESC);

REVOKE ALL ON TABLE mf_platform.realtime_event_log FROM PUBLIC;
REVOKE ALL ON TABLE mf_platform.realtime_event_log_default FROM PUBLIC;
ALTER TABLE mf_platform.realtime_event_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.realtime_event_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS realtime_log_processor ON mf_platform.realtime_event_log;
CREATE POLICY realtime_log_processor ON mf_platform.realtime_event_log FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

DROP POLICY IF EXISTS realtime_log_gov_read ON mf_platform.realtime_event_log;
CREATE POLICY realtime_log_gov_read ON mf_platform.realtime_event_log FOR SELECT
    USING (mf_identity.is_governance_operator(nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

-- ============================================================================
-- 4. Worker Queue, DLQ, Heartbeat, Cursor & Partition Maintenance RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_platform.enqueue_worker_job(
    p_lane text,
    p_job_type text,
    p_payload jsonb DEFAULT '{}'::jsonb,
    p_priority integer DEFAULT 0,
    p_max_attempts integer DEFAULT 5,
    p_run_after timestamptz DEFAULT NULL,
    p_dedup_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_lane text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_lane, 'default')));
    v_type text := pg_catalog.btrim(coalesce(p_job_type, ''));
    v_dedup text := nullif(pg_catalog.btrim(coalesce(p_dedup_key, '')), '');
    v_max_attempts integer := coalesce(p_max_attempts, 5);
    v_run_after timestamptz := coalesce(p_run_after, pg_catalog.clock_timestamp());
    v_row mf_platform.worker_job;
    v_deduplicated boolean := false;
BEGIN
    IF session_user NOT IN ('mf_auth', 'mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_lane NOT IN ('critical', 'default', 'media', 'export', 'maintenance') THEN
        RAISE EXCEPTION 'INVALID_WORKER_LANE' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.char_length(v_type) NOT BETWEEN 1 AND 120 THEN
        RAISE EXCEPTION 'INVALID_JOB_TYPE' USING ERRCODE = '22023';
    END IF;
    IF v_max_attempts NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'INVALID_MAX_ATTEMPTS' USING ERRCODE = '22023';
    END IF;

    IF v_dedup IS NOT NULL THEN
        INSERT INTO mf_platform.worker_job (
            lane, priority, job_type, payload, status, max_attempts, run_after, dedup_key
        ) VALUES (
            v_lane, coalesce(p_priority, 0), v_type, coalesce(p_payload, '{}'::jsonb),
            'QUEUED', v_max_attempts, v_run_after, v_dedup
        )
        ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL AND status IN ('QUEUED', 'PROCESSING')
        DO NOTHING
        RETURNING * INTO v_row;

        IF v_row.id IS NULL THEN
            v_deduplicated := true;
            SELECT * INTO v_row
            FROM mf_platform.worker_job
            WHERE dedup_key = v_dedup AND status IN ('QUEUED', 'PROCESSING')
            LIMIT 1;
        END IF;
    ELSE
        INSERT INTO mf_platform.worker_job (
            lane, priority, job_type, payload, status, max_attempts, run_after
        ) VALUES (
            v_lane, coalesce(p_priority, 0), v_type, coalesce(p_payload, '{}'::jsonb),
            'QUEUED', v_max_attempts, v_run_after
        )
        RETURNING * INTO v_row;
    END IF;

    RETURN pg_catalog.to_jsonb(v_row) || pg_catalog.jsonb_build_object('deduplicated', v_deduplicated);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.enqueue_worker_job(text, text, jsonb, integer, integer, timestamptz, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.claim_next_worker_job(
    p_lane text,
    p_worker_id text,
    p_lease_seconds integer DEFAULT 60
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_lane text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_lane, 'default')));
    v_worker text := pg_catalog.btrim(coalesce(p_worker_id, ''));
    v_lease integer := greatest(5, least(coalesce(p_lease_seconds, 60), 3600));
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_platform.worker_job;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_lane NOT IN ('critical', 'default', 'media', 'export', 'maintenance') THEN
        RAISE EXCEPTION 'INVALID_WORKER_LANE' USING ERRCODE = '22023';
    END IF;
    IF v_worker = '' THEN
        RAISE EXCEPTION 'INVALID_WORKER_ID' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row
    FROM mf_platform.worker_job j
    WHERE j.lane = v_lane
      AND (
          (j.status = 'QUEUED' AND j.run_after <= v_now)
          OR (j.status = 'PROCESSING' AND j.lease_until IS NOT NULL AND j.lease_until <= v_now)
      )
      AND j.attempts < j.max_attempts
    ORDER BY j.priority DESC, j.run_after ASC, j.created_at ASC
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE mf_platform.worker_job
    SET status = 'PROCESSING',
        attempts = attempts + 1,
        lease_until = v_now + pg_catalog.make_interval(secs => v_lease),
        locked_by = v_worker,
        updated_at = v_now
    WHERE id = v_row.id
    RETURNING * INTO v_row;

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.claim_next_worker_job(text, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.complete_worker_job(
    p_job_id uuid,
    p_worker_id text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_worker text := nullif(pg_catalog.btrim(coalesce(p_worker_id, '')), '');
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_job_id IS NULL THEN
        RETURN false;
    END IF;

    UPDATE mf_platform.worker_job
    SET status = 'COMPLETED',
        lease_until = NULL,
        locked_by = NULL,
        completed_at = v_now,
        updated_at = v_now
    WHERE id = p_job_id
      AND status IN ('QUEUED', 'PROCESSING')
      AND (v_worker IS NULL OR locked_by IS NULL OR locked_by = v_worker);

    RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.complete_worker_job(uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.fail_worker_job(
    p_job_id uuid,
    p_worker_id text,
    p_error_code text,
    p_error_message text,
    p_retry_after_seconds integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_platform.worker_job;
    v_err_code text := pg_catalog.left(coalesce(nullif(pg_catalog.btrim(p_error_code), ''), 'WORKER_ERROR'), 120);
    v_err_msg text := pg_catalog.left(coalesce(p_error_message, ''), 1000);
    v_dlq mf_platform.worker_dlq;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_job_id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'status', 'MISSING');
    END IF;

    SELECT * INTO v_row
    FROM mf_platform.worker_job j
    WHERE j.id = p_job_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'status', 'MISSING');
    END IF;

    IF p_retry_after_seconds IS NOT NULL AND p_retry_after_seconds > 0 AND v_row.attempts < v_row.max_attempts THEN
        UPDATE mf_platform.worker_job
        SET status = 'QUEUED',
            run_after = v_now + pg_catalog.make_interval(secs => greatest(1, least(p_retry_after_seconds, 86400))),
            lease_until = NULL,
            locked_by = NULL,
            last_error = pg_catalog.left(v_err_code || ': ' || v_err_msg, 500),
            updated_at = v_now
        WHERE id = p_job_id
        RETURNING * INTO v_row;

        RETURN pg_catalog.jsonb_build_object(
            'ok', true,
            'id', v_row.id,
            'status', v_row.status,
            'attempts', v_row.attempts,
            'dlqId', NULL
        );
    END IF;

    UPDATE mf_platform.worker_job
    SET status = 'DEAD',
        lease_until = NULL,
        locked_by = NULL,
        last_error = pg_catalog.left(v_err_code || ': ' || v_err_msg, 500),
        updated_at = v_now
    WHERE id = p_job_id
    RETURNING * INTO v_row;

    INSERT INTO mf_platform.worker_dlq (
        lane, job_type, source_table, source_id, payload, error_code, error_message, attempts, status, created_at, updated_at
    ) VALUES (
        v_row.lane, v_row.job_type, 'mf_platform.worker_job', v_row.id::text,
        v_row.payload, v_err_code, v_err_msg, v_row.attempts, 'DEAD', v_now, v_now
    )
    ON CONFLICT (source_table, source_id) WHERE status = 'DEAD'
    DO UPDATE SET
        lane = EXCLUDED.lane,
        job_type = EXCLUDED.job_type,
        payload = EXCLUDED.payload,
        error_code = EXCLUDED.error_code,
        error_message = EXCLUDED.error_message,
        attempts = greatest(mf_platform.worker_dlq.attempts, EXCLUDED.attempts),
        updated_at = v_now
    RETURNING * INTO v_dlq;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'id', v_row.id,
        'status', v_row.status,
        'attempts', v_row.attempts,
        'dlqId', v_dlq.id
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.fail_worker_job(uuid, text, text, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.record_worker_dlq(
    p_lane text,
    p_job_type text,
    p_source_table text,
    p_source_id text,
    p_payload jsonb DEFAULT '{}'::jsonb,
    p_error_code text DEFAULT 'WORKER_ERROR',
    p_error_message text DEFAULT '',
    p_attempts integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_lane text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_lane, 'default')));
    v_job_type text := pg_catalog.btrim(coalesce(p_job_type, ''));
    v_src_table text := pg_catalog.btrim(coalesce(p_source_table, ''));
    v_src_id text := pg_catalog.btrim(coalesce(p_source_id, ''));
    v_err_code text := pg_catalog.left(coalesce(nullif(pg_catalog.btrim(p_error_code), ''), 'WORKER_ERROR'), 120);
    v_err_msg text := pg_catalog.left(coalesce(p_error_message, ''), 1000);
    v_attempts integer := greatest(0, coalesce(p_attempts, 1));
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_platform.worker_dlq;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_lane NOT IN ('critical', 'default', 'media', 'export', 'maintenance') THEN
        RAISE EXCEPTION 'INVALID_WORKER_LANE' USING ERRCODE = '22023';
    END IF;
    IF v_job_type = '' OR v_src_table = '' OR v_src_id = '' THEN
        RAISE EXCEPTION 'INVALID_DLQ_SOURCE' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_platform.worker_dlq (
        lane, job_type, source_table, source_id, payload, error_code, error_message, attempts, status, created_at, updated_at
    ) VALUES (
        v_lane, v_job_type, v_src_table, v_src_id, coalesce(p_payload, '{}'::jsonb),
        v_err_code, v_err_msg, v_attempts, 'DEAD', v_now, v_now
    )
    ON CONFLICT (source_table, source_id) WHERE status = 'DEAD'
    DO UPDATE SET
        lane = EXCLUDED.lane,
        job_type = EXCLUDED.job_type,
        payload = EXCLUDED.payload,
        error_code = EXCLUDED.error_code,
        error_message = EXCLUDED.error_message,
        attempts = greatest(mf_platform.worker_dlq.attempts, EXCLUDED.attempts),
        updated_at = v_now
    RETURNING * INTO v_row;

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.record_worker_dlq(text, text, text, text, jsonb, text, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.upsert_worker_heartbeat(
    p_worker_id text,
    p_lane text,
    p_host text,
    p_pid integer,
    p_status text,
    p_in_flight integer DEFAULT 0,
    p_queue_depth integer DEFAULT 0,
    p_last_error text DEFAULT NULL,
    p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_id text := pg_catalog.btrim(coalesce(p_worker_id, ''));
    v_lane text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_lane, 'all')));
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, 'READY')));
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_platform.worker_heartbeat;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.char_length(v_id) NOT BETWEEN 1 AND 160 THEN
        RAISE EXCEPTION 'INVALID_WORKER_ID' USING ERRCODE = '22023';
    END IF;
    IF v_lane NOT IN ('critical', 'default', 'media', 'export', 'maintenance', 'all') THEN
        RAISE EXCEPTION 'INVALID_WORKER_LANE' USING ERRCODE = '22023';
    END IF;
    IF v_status NOT IN ('STARTING', 'READY', 'DRAINING', 'STOPPED', 'DEGRADED') THEN
        RAISE EXCEPTION 'INVALID_WORKER_STATUS' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_platform.worker_heartbeat (
        worker_id, lane, host, pid, status, in_flight, queue_depth, last_error, metadata, started_at, last_beat_at
    ) VALUES (
        v_id, v_lane, pg_catalog.left(coalesce(p_host, ''), 255), greatest(0, coalesce(p_pid, 0)),
        v_status, greatest(0, coalesce(p_in_flight, 0)), greatest(0, coalesce(p_queue_depth, 0)),
        pg_catalog.left(p_last_error, 500), coalesce(p_metadata, '{}'::jsonb), v_now, v_now
    )
    ON CONFLICT (worker_id) DO UPDATE SET
        lane = EXCLUDED.lane,
        host = EXCLUDED.host,
        pid = EXCLUDED.pid,
        status = EXCLUDED.status,
        in_flight = EXCLUDED.in_flight,
        queue_depth = EXCLUDED.queue_depth,
        last_error = EXCLUDED.last_error,
        metadata = EXCLUDED.metadata,
        last_beat_at = v_now
    RETURNING * INTO v_row;

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.upsert_worker_heartbeat(text, text, text, integer, text, integer, integer, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.get_worker_health_summary(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
    IF session_user NOT IN ('mf_auth', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'actorId', v_actor,
        'collectedAt', v_now,
        'workers', coalesce((
            SELECT pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                    'workerId', h.worker_id,
                    'lane', h.lane,
                    'host', h.host,
                    'pid', h.pid,
                    'status', h.status,
                    'inFlight', h.in_flight,
                    'queueDepth', h.queue_depth,
                    'lastError', h.last_error,
                    'metadata', h.metadata,
                    'startedAt', h.started_at,
                    'lastBeatAt', h.last_beat_at,
                    'stale', (h.last_beat_at < v_now - interval '60 seconds')
                )
                ORDER BY h.last_beat_at DESC, h.worker_id ASC
            )
            FROM mf_platform.worker_heartbeat h
        ), '[]'::jsonb),
        'dlqCounts', pg_catalog.jsonb_build_object(
            'dead', (SELECT count(*)::bigint FROM mf_platform.worker_dlq WHERE status = 'DEAD'),
            'replayed', (SELECT count(*)::bigint FROM mf_platform.worker_dlq WHERE status = 'REPLAYED'),
            'discarded', (SELECT count(*)::bigint FROM mf_platform.worker_dlq WHERE status = 'DISCARDED')
        ),
        'queueCounts', pg_catalog.jsonb_build_object(
            'queued', (SELECT count(*)::bigint FROM mf_platform.worker_job WHERE status = 'QUEUED'),
            'processing', (SELECT count(*)::bigint FROM mf_platform.worker_job WHERE status = 'PROCESSING'),
            'completed', (SELECT count(*)::bigint FROM mf_platform.worker_job WHERE status = 'COMPLETED'),
            'dead', (SELECT count(*)::bigint FROM mf_platform.worker_job WHERE status = 'DEAD')
        ),
        'outboxCounts', pg_catalog.jsonb_build_object(
            'pending', (SELECT count(*)::bigint FROM mf_platform.outbox_event WHERE status = 'PENDING'),
            'processing', (SELECT count(*)::bigint FROM mf_platform.outbox_event WHERE status = 'PROCESSING'),
            'sent', (SELECT count(*)::bigint FROM mf_platform.outbox_event WHERE status = 'SENT'),
            'poison', (SELECT count(*)::bigint FROM mf_platform.outbox_event WHERE status = 'POISON')
        )
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.get_worker_health_summary(bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.list_worker_dlq(
    p_bearer bytea,
    p_status text DEFAULT NULL,
    p_lane text DEFAULT NULL,
    p_limit integer DEFAULT 50
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_status text := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, ''))), '');
    v_lane text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_lane, ''))), '');
    v_limit integer := greatest(1, least(coalesce(p_limit, 50), 200));
    v_items jsonb;
BEGIN
    IF session_user NOT IN ('mf_auth', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_status IS NOT NULL AND v_status NOT IN ('DEAD', 'REPLAYED', 'DISCARDED') THEN
        RAISE EXCEPTION 'INVALID_DLQ_STATUS' USING ERRCODE = '22023';
    END IF;
    IF v_lane IS NOT NULL AND v_lane NOT IN ('critical', 'default', 'media', 'export', 'maintenance') THEN
        RAISE EXCEPTION 'INVALID_WORKER_LANE' USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY created_at DESC), '[]'::jsonb)
    INTO v_items
    FROM (
        SELECT
            d.created_at,
            pg_catalog.jsonb_build_object(
                'id', d.id,
                'lane', d.lane,
                'jobType', d.job_type,
                'sourceTable', d.source_table,
                'sourceId', d.source_id,
                'payload', d.payload,
                'errorCode', d.error_code,
                'errorMessage', d.error_message,
                'attempts', d.attempts,
                'status', d.status,
                'replayedBy', d.replayed_by,
                'replayedAt', d.replayed_at,
                'discardedBy', d.discarded_by,
                'discardedAt', d.discarded_at,
                'createdAt', d.created_at,
                'updatedAt', d.updated_at
            ) AS item
        FROM mf_platform.worker_dlq d
        WHERE (v_status IS NULL OR d.status = v_status)
          AND (v_lane IS NULL OR d.lane = v_lane)
        ORDER BY d.created_at DESC
        LIMIT v_limit
    ) sub;

    RETURN pg_catalog.jsonb_build_object(
        'actorId', v_actor,
        'items', v_items,
        'count', pg_catalog.jsonb_array_length(v_items)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.list_worker_dlq(bytea, text, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.replay_worker_dlq(
    p_bearer bytea,
    p_dlq_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_dlq mf_platform.worker_dlq;
    v_src_uuid uuid;
    v_mo mf_uploads.media_object;
    v_requeued_job_id uuid := NULL;
BEGIN
    IF session_user NOT IN ('mf_auth', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_dlq_id IS NULL THEN
        RAISE EXCEPTION 'DLQ_ENTRY_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_dlq
    FROM mf_platform.worker_dlq d
    WHERE d.id = p_dlq_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'DLQ_ENTRY_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_dlq.status <> 'DEAD' THEN
        RAISE EXCEPTION 'DLQ_STATE_CONFLICT' USING ERRCODE = '23P01';
    END IF;

    IF v_dlq.source_table IN (
        'mf_platform.outbound_webhook_delivery',
        'mf_hiring.web_push_delivery',
        'mf_community.scheduled_post',
        'mf_governance.compliance_export_job',
        'mf_uploads.media_metadata',
        'mf_uploads.media_object',
        'mf_platform.worker_job'
    ) THEN
        IF v_dlq.source_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            IF v_dlq.source_table IN ('mf_uploads.media_metadata', 'mf_uploads.media_object') THEN
                RAISE EXCEPTION 'MEDIA_QUARANTINE_EXPIRED' USING ERRCODE = '23P01';
            END IF;
            RAISE EXCEPTION 'DLQ_SOURCE_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;
        v_src_uuid := v_dlq.source_id::uuid;
    END IF;

    IF v_dlq.source_table = 'mf_platform.outbox_event' THEN
        UPDATE mf_platform.outbox_event
        SET status = 'PENDING',
            attempts = 0,
            lease_until = NULL,
            last_error = NULL
        WHERE event_id = v_dlq.source_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DLQ_SOURCE_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

    ELSIF v_dlq.source_table = 'mf_platform.outbound_webhook_delivery' THEN
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'PENDING',
            attempts = 0,
            next_retry_at = NULL,
            lease_until = NULL,
            last_error = NULL
        WHERE id = v_src_uuid;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DLQ_SOURCE_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

    ELSIF v_dlq.source_table = 'mf_hiring.web_push_delivery' THEN
        UPDATE mf_hiring.web_push_delivery
        SET status = 'PENDING',
            attempts = 0,
            next_retry_at = NULL,
            lease_until = NULL,
            last_error = NULL
        WHERE id = v_src_uuid;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DLQ_SOURCE_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

    ELSIF v_dlq.source_table = 'mf_community.scheduled_post' THEN
        UPDATE mf_community.scheduled_post
        SET status = 'SCHEDULED',
            attempts = 0,
            lease_until = NULL,
            last_error = NULL,
            updated_at = v_now
        WHERE id = v_src_uuid;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DLQ_SOURCE_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

    ELSIF v_dlq.source_table = 'mf_governance.compliance_export_job' THEN
        UPDATE mf_governance.compliance_export_job
        SET status = 'QUEUED',
            attempts = 0,
            lease_until = NULL,
            last_error = NULL
        WHERE id = v_src_uuid;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DLQ_SOURCE_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

    ELSIF v_dlq.source_table IN ('mf_uploads.media_metadata', 'mf_uploads.media_object') THEN
        SELECT * INTO v_mo
        FROM mf_uploads.media_object mo
        WHERE mo.id = v_src_uuid
        FOR UPDATE;

        IF NOT FOUND OR (
            v_mo.quarantine_bytes IS NULL
            AND NOT (v_mo.storage_backend = 's3' AND v_mo.quarantine_key IS NOT NULL)
        ) THEN
            RAISE EXCEPTION 'MEDIA_QUARANTINE_EXPIRED' USING ERRCODE = '23P01';
        END IF;

        UPDATE mf_uploads.media_object
        SET scan_status = 'PENDING_SCAN',
            bucket = 'QUARANTINE'
        WHERE id = v_src_uuid;

        UPDATE mf_uploads.media_metadata
        SET scan_status = 'PENDING_SCAN',
            processing_status = 'QUEUED',
            processing_error = NULL,
            updated_at = v_now
        WHERE media_id = v_src_uuid;

    ELSIF v_dlq.source_table = 'mf_platform.worker_job' THEN
        UPDATE mf_platform.worker_job
        SET status = 'QUEUED',
            attempts = 0,
            run_after = v_now,
            lease_until = NULL,
            locked_by = NULL,
            last_error = NULL,
            completed_at = NULL,
            updated_at = v_now
        WHERE id = v_src_uuid;
        IF NOT FOUND THEN
            INSERT INTO mf_platform.worker_job (
                lane, priority, job_type, payload, status, attempts, run_after
            ) VALUES (
                v_dlq.lane, 0, v_dlq.job_type, coalesce(v_dlq.payload, '{}'::jsonb), 'QUEUED', 0, v_now
            )
            RETURNING id INTO v_requeued_job_id;
        END IF;

    ELSE
        INSERT INTO mf_platform.worker_job (
            lane, priority, job_type, payload, status, attempts, run_after
        ) VALUES (
            v_dlq.lane, 0, v_dlq.job_type, coalesce(v_dlq.payload, '{}'::jsonb), 'QUEUED', 0, v_now
        )
        RETURNING id INTO v_requeued_job_id;
    END IF;

    UPDATE mf_platform.worker_dlq
    SET status = 'REPLAYED',
        replayed_by = v_actor,
        replayed_at = v_now,
        updated_at = v_now
    WHERE id = p_dlq_id
    RETURNING * INTO v_dlq;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'worker_dlq',
        'worker_dlq.replay',
        'ALLOW',
        'dlq=' || p_dlq_id::text || ' table=' || v_dlq.source_table || ' id=' || v_dlq.source_id
    );

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'replayed', true,
        'dlq', pg_catalog.to_jsonb(v_dlq),
        'requeuedJobId', v_requeued_job_id
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.replay_worker_dlq(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.discard_worker_dlq(
    p_bearer bytea,
    p_dlq_id uuid,
    p_reason text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_dlq mf_platform.worker_dlq;
BEGIN
    IF session_user NOT IN ('mf_auth', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_dlq_id IS NULL THEN
        RAISE EXCEPTION 'DLQ_ENTRY_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_dlq
    FROM mf_platform.worker_dlq d
    WHERE d.id = p_dlq_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'DLQ_ENTRY_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_dlq.status <> 'DEAD' THEN
        RAISE EXCEPTION 'DLQ_STATE_CONFLICT' USING ERRCODE = '23P01';
    END IF;

    UPDATE mf_platform.worker_dlq
    SET status = 'DISCARDED',
        discarded_by = v_actor,
        discarded_at = v_now,
        updated_at = v_now
    WHERE id = p_dlq_id
    RETURNING * INTO v_dlq;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'worker_dlq',
        'worker_dlq.discard',
        'ALLOW',
        'dlq=' || p_dlq_id::text || ' reason=' || pg_catalog.left(coalesce(p_reason, ''), 200)
    );

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'discarded', true,
        'dlq', pg_catalog.to_jsonb(v_dlq)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.discard_worker_dlq(bytea, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.get_event_consumer_cursor(p_consumer_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_id text := pg_catalog.btrim(coalesce(p_consumer_id, ''));
    v_row mf_platform.event_consumer_cursor;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.char_length(v_id) NOT BETWEEN 1 AND 160 THEN
        RAISE EXCEPTION 'INVALID_CONSUMER_ID' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row
    FROM mf_platform.event_consumer_cursor c
    WHERE c.consumer_id = v_id;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object(
            'consumer_id', v_id,
            'last_seq', 0,
            'last_event_id', NULL,
            'cursor_meta', '{}'::jsonb,
            'updated_at', NULL
        );
    END IF;

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.get_event_consumer_cursor(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.advance_event_consumer_cursor(
    p_consumer_id text,
    p_last_seq bigint,
    p_last_event_id text DEFAULT NULL,
    p_cursor_meta jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_id text := pg_catalog.btrim(coalesce(p_consumer_id, ''));
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_platform.event_consumer_cursor;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.char_length(v_id) NOT BETWEEN 1 AND 160 THEN
        RAISE EXCEPTION 'INVALID_CONSUMER_ID' USING ERRCODE = '22023';
    END IF;
    IF p_last_seq IS NULL OR p_last_seq < 0 THEN
        RAISE EXCEPTION 'INVALID_CURSOR_SEQ' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_platform.event_consumer_cursor (
        consumer_id, last_seq, last_event_id, cursor_meta, updated_at
    ) VALUES (
        v_id, p_last_seq, p_last_event_id, coalesce(p_cursor_meta, '{}'::jsonb), v_now
    )
    ON CONFLICT (consumer_id) DO UPDATE SET
        last_seq = greatest(mf_platform.event_consumer_cursor.last_seq, EXCLUDED.last_seq),
        last_event_id = CASE
            WHEN EXCLUDED.last_seq >= mf_platform.event_consumer_cursor.last_seq THEN EXCLUDED.last_event_id
            ELSE mf_platform.event_consumer_cursor.last_event_id
        END,
        cursor_meta = coalesce(EXCLUDED.cursor_meta, mf_platform.event_consumer_cursor.cursor_meta),
        updated_at = v_now
    RETURNING * INTO v_row;

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.advance_event_consumer_cursor(text, bigint, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.replay_outbox_events(
    p_after_seq bigint DEFAULT 0,
    p_limit integer DEFAULT 100
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_after bigint := greatest(0, coalesce(p_after_seq, 0));
    v_limit integer := greatest(1, least(coalesce(p_limit, 100), 1000));
    v_events jsonb;
    v_max_seq bigint;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT
        coalesce(pg_catalog.jsonb_agg(item ORDER BY seq ASC), '[]'::jsonb),
        coalesce(max(seq), v_after)
    INTO v_events, v_max_seq
    FROM (
        SELECT
            o.seq,
            pg_catalog.jsonb_build_object(
                'seq', o.seq,
                'eventId', o.event_id,
                'eventType', o.event_type,
                'payload', o.payload,
                'status', o.status,
                'attempts', o.attempts,
                'createdAt', o.created_at
            ) AS item
        FROM mf_platform.outbox_event o
        WHERE o.seq > v_after
        ORDER BY o.seq ASC
        LIMIT v_limit
    ) sub;

    RETURN pg_catalog.jsonb_build_object(
        'afterSeq', v_after,
        'lastSeq', v_max_seq,
        'events', v_events
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.replay_outbox_events(bigint, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.ensure_monthly_partitions(p_months_ahead integer DEFAULT 2)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_months integer := greatest(0, least(coalesce(p_months_ahead, 2), 24));
    v_base_month timestamp := pg_catalog.date_trunc('month', pg_catalog.clock_timestamp() AT TIME ZONE 'UTC');
    v_offset integer;
    v_start_ts timestamptz;
    v_end_ts timestamptz;
    v_suffix text;
    v_tbl record;
    v_part_name text;
    v_created integer := 0;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    FOR v_tbl IN
        SELECT * FROM (VALUES
            ('mf_platform', 'audit_event_archive'),
            ('mf_governance', 'rate_limit_hit_log'),
            ('mf_hiring', 'notification_archive'),
            ('mf_platform', 'realtime_event_log')
        ) AS t(schema_name, table_name)
    LOOP
        FOR v_offset IN 0 .. v_months LOOP
            v_start_ts := (v_base_month + pg_catalog.make_interval(months => v_offset)) AT TIME ZONE 'UTC';
            v_end_ts := (v_base_month + pg_catalog.make_interval(months => v_offset + 1)) AT TIME ZONE 'UTC';
            v_suffix := pg_catalog.to_char(v_base_month + pg_catalog.make_interval(months => v_offset), 'YYYY_MM');
            v_part_name := v_tbl.table_name || '_p_' || v_suffix;

            IF pg_catalog.to_regclass(pg_catalog.format('%I.%I', v_tbl.schema_name, v_part_name)) IS NULL THEN
                EXECUTE pg_catalog.format(
                    'CREATE TABLE IF NOT EXISTS %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)',
                    v_tbl.schema_name, v_part_name,
                    v_tbl.schema_name, v_tbl.table_name,
                    v_start_ts, v_end_ts
                );
                EXECUTE pg_catalog.format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC', v_tbl.schema_name, v_part_name);
                v_created := v_created + 1;
            END IF;
        END LOOP;
    END LOOP;

    RETURN v_created;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.ensure_monthly_partitions(integer) FROM PUBLIC;

SELECT mf_platform.ensure_monthly_partitions(2);

CREATE OR REPLACE FUNCTION mf_platform.drop_expired_partitions(
    p_table text,
    p_retain_days integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_table text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_table, '')));
    v_schema text;
    v_rel text;
    v_cutoff timestamptz;
    v_part record;
    v_m text[];
    v_part_end timestamptz;
    v_bound text;
    v_dropped text[] := ARRAY[]::text[];
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_table NOT IN (
        'mf_platform.audit_event_archive',
        'mf_governance.rate_limit_hit_log',
        'mf_hiring.notification_archive',
        'mf_platform.realtime_event_log'
    ) THEN
        RAISE EXCEPTION 'INVALID_PARTITION_TABLE' USING ERRCODE = '22023';
    END IF;
    IF p_retain_days IS NULL OR p_retain_days < 1 THEN
        RAISE EXCEPTION 'INVALID_RETENTION_DAYS' USING ERRCODE = '22023';
    END IF;
    IF v_table IN ('mf_platform.audit_event_archive', 'mf_platform.realtime_event_log')
       AND p_retain_days < 180 THEN
        RAISE EXCEPTION 'CERT_IN_180D_FLOOR_VIOLATION' USING ERRCODE = '22023';
    END IF;

    v_schema := pg_catalog.split_part(v_table, '.', 1);
    v_rel := pg_catalog.split_part(v_table, '.', 2);
    v_cutoff := pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => p_retain_days);

    FOR v_part IN
        SELECT c.relname, pg_catalog.pg_get_expr(c.relpartbound, c.oid) AS bound_expr
        FROM pg_catalog.pg_inherits i
        JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
        WHERE i.inhparent = (v_schema || '.' || v_rel)::regclass
        ORDER BY c.relname ASC
    LOOP
        v_bound := coalesce(v_part.bound_expr, '');
        IF v_bound = 'DEFAULT' OR v_part.relname LIKE '%\_default' THEN
            CONTINUE;
        END IF;

        v_part_end := NULL;
        v_m := pg_catalog.regexp_match(v_part.relname, '_p_([0-9]{4})_([0-9]{2})$');
        IF v_m IS NOT NULL THEN
            v_part_end := (pg_catalog.make_timestamptz(v_m[1]::integer, v_m[2]::integer, 1, 0, 0, 0, 'UTC') + interval '1 month');
        ELSE
            v_m := pg_catalog.regexp_match(v_bound, 'TO \(''([^'']+)''\)');
            IF v_m IS NOT NULL THEN
                v_part_end := v_m[1]::timestamptz;
            END IF;
        END IF;

        IF v_part_end IS NOT NULL AND v_part_end <= v_cutoff THEN
            EXECUTE pg_catalog.format('DROP TABLE IF EXISTS %I.%I', v_schema, v_part.relname);
            v_dropped := pg_catalog.array_append(v_dropped, v_schema || '.' || v_part.relname);
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'table', v_table,
        'retainDays', p_retain_days,
        'cutoff', v_cutoff,
        'droppedPartitions', pg_catalog.to_jsonb(v_dropped),
        'droppedCount', coalesce(pg_catalog.cardinality(v_dropped), 0)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.drop_expired_partitions(text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.archive_old_rows(
    p_audit_retain_days integer DEFAULT 180,
    p_other_retain_days integer DEFAULT 90
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_audit_cutoff timestamptz;
    v_other_cutoff timestamptz;
    v_audit_count integer := 0;
    v_rl_count integer := 0;
    v_notif_count integer := 0;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_audit_retain_days IS NULL OR p_audit_retain_days < 180 THEN
        RAISE EXCEPTION 'CERT_IN_180D_FLOOR_VIOLATION' USING ERRCODE = '22023';
    END IF;
    IF p_other_retain_days IS NULL OR p_other_retain_days < 1 THEN
        RAISE EXCEPTION 'INVALID_RETENTION_DAYS' USING ERRCODE = '22023';
    END IF;

    PERFORM mf_platform.ensure_monthly_partitions(2);
    v_audit_cutoff := v_now - pg_catalog.make_interval(days => p_audit_retain_days);
    v_other_cutoff := v_now - pg_catalog.make_interval(days => p_other_retain_days);

    -- Non-destructive snapshot of audit_event (append-only trigger preserved)
    INSERT INTO mf_platform.audit_event_archive (
        seq, id, actor_id, scope, action, result, reason, corrects_event_id,
        prev_hash, entry_hash, created_at, archived_at
    )
    SELECT
        ae.seq, ae.id, ae.actor_id, ae.scope, ae.action, ae.result, ae.reason,
        ae.corrects_event_id, ae.prev_hash, ae.entry_hash, ae.created_at, v_now
    FROM mf_platform.audit_event ae
    WHERE ae.created_at < v_audit_cutoff
    ON CONFLICT (id, created_at) DO NOTHING;
    GET DIAGNOSTICS v_audit_count = ROW_COUNT;

    WITH moved_rl AS (
        DELETE FROM mf_governance.rate_limit_hit r
        WHERE r.created_at < v_other_cutoff
        RETURNING r.id, r.bucket, r.subject_key, r.created_at
    ),
    ins_rl AS (
        INSERT INTO mf_governance.rate_limit_hit_log (id, bucket, subject_key, created_at)
        SELECT id, bucket, subject_key, created_at
        FROM moved_rl
        ON CONFLICT (id, created_at) DO NOTHING
        RETURNING 1
    )
    SELECT count(*)::integer INTO v_rl_count FROM ins_rl;

    WITH moved_notif AS (
        DELETE FROM mf_hiring.notification_inbox n
        WHERE n.read_at IS NOT NULL
          AND n.created_at < v_other_cutoff
        RETURNING n.id, n.recipient_id, n.actor_id, n.source_kind, n.event_type,
                  n.title, n.summary, n.resource_ref, n.read_at, n.idempotency_key, n.created_at
    ),
    ins_notif AS (
        INSERT INTO mf_hiring.notification_archive (
            id, recipient_id, actor_id, source_kind, event_type, title, summary,
            resource_ref, read_at, idempotency_key, created_at, archived_at
        )
        SELECT
            id, recipient_id, actor_id, source_kind, event_type, title, summary,
            resource_ref, read_at, idempotency_key, created_at, v_now
        FROM moved_notif
        ON CONFLICT (id, created_at) DO NOTHING
        RETURNING 1
    )
    SELECT count(*)::integer INTO v_notif_count FROM ins_notif;

    RETURN pg_catalog.jsonb_build_object(
        'auditArchived', v_audit_count,
        'rateLimitArchived', v_rl_count,
        'notificationsArchived', v_notif_count,
        'auditRetainDays', p_audit_retain_days,
        'otherRetainDays', p_other_retain_days
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.archive_old_rows(integer, integer) FROM PUBLIC;

-- ============================================================================
-- 5. Least-Privilege Quarantine Media GC RPCs (respects active / APPEAL_HELD cases)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_uploads.list_expired_gc_candidates(
    p_quarantine_retain_days integer DEFAULT 7,
    p_limit integer DEFAULT 100
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_days integer := greatest(1, coalesce(p_quarantine_retain_days, 7));
    v_limit integer := greatest(1, least(coalesce(p_limit, 100), 500));
    v_cutoff timestamptz := pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => v_days);
    v_candidates jsonb;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
    INTO v_candidates
    FROM (
        SELECT
            mo.created_at,
            pg_catalog.jsonb_build_object(
                'mediaId', mo.id,
                'ownerId', mo.owner_id,
                'scanStatus', mo.scan_status,
                'storageBackend', mo.storage_backend,
                'objectKey', mo.object_key,
                'quarantineKey', mo.quarantine_key,
                'byteSize', mo.byte_size,
                'createdAt', mo.created_at
            ) AS item
        FROM mf_uploads.media_object mo
        WHERE mo.scan_status IN (
            'REJECTED_TYPE_MISMATCH',
            'QUARANTINED_MALWARE',
            'INTEGRITY_MISMATCH',
            'REJECTED_UNSUPPORTED_FORMAT',
            'REJECTED_DECODE',
            'REJECTED_VIDEO_BOUNDS'
        )
          AND (mo.quarantine_bytes IS NOT NULL OR mo.quarantine_key IS NOT NULL)
          AND mo.created_at < v_cutoff
          AND NOT EXISTS (
              SELECT 1 FROM mf_governance.evidence_retention_case erc
              WHERE (erc.status IN ('ACTIVE', 'APPEAL_HELD') OR erc.appeal_held = true)
                AND (
                    erc.subject_ref = mo.id::text
                    OR erc.subject_ref = mo.object_key
                    OR (mo.quarantine_key IS NOT NULL AND erc.subject_ref = mo.quarantine_key)
                )
          )
        ORDER BY mo.created_at ASC, mo.id ASC
        LIMIT v_limit
    ) sub;

    RETURN pg_catalog.jsonb_build_object(
        'retainDays', v_days,
        'cutoff', v_cutoff,
        'candidates', v_candidates,
        'count', pg_catalog.jsonb_array_length(v_candidates)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.list_expired_gc_candidates(integer, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_uploads.purge_expired_quarantine_media(
    p_media_ids uuid[],
    p_quarantine_retain_days integer DEFAULT 7
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_days integer := greatest(1, coalesce(p_quarantine_retain_days, 7));
    v_cutoff timestamptz := pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => v_days);
    v_id uuid;
    v_mo mf_uploads.media_object;
    v_held boolean;
    v_purged_ids uuid[] := ARRAY[]::uuid[];
    v_s3_keys text[] := ARRAY[]::text[];
    v_skipped_held uuid[] := ARRAY[]::uuid[];
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_media_ids IS NULL OR pg_catalog.cardinality(p_media_ids) = 0 THEN
        RETURN pg_catalog.jsonb_build_object(
            'purgedCount', 0,
            'purgedMediaIds', '[]'::jsonb,
            'purgedS3Keys', '[]'::jsonb,
            'skippedHeldIds', '[]'::jsonb
        );
    END IF;

    FOREACH v_id IN ARRAY p_media_ids LOOP
        IF v_id IS NULL THEN
            CONTINUE;
        END IF;

        SELECT * INTO v_mo
        FROM mf_uploads.media_object mo
        WHERE mo.id = v_id
        FOR UPDATE;

        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM mf_governance.evidence_retention_case erc
            WHERE (erc.status IN ('ACTIVE', 'APPEAL_HELD') OR erc.appeal_held = true)
              AND (
                  erc.subject_ref = v_mo.id::text
                  OR erc.subject_ref = v_mo.object_key
                  OR (v_mo.quarantine_key IS NOT NULL AND erc.subject_ref = v_mo.quarantine_key)
              )
        ) INTO v_held;

        IF v_held THEN
            v_skipped_held := pg_catalog.array_append(v_skipped_held, v_mo.id);
            CONTINUE;
        END IF;

        IF v_mo.scan_status NOT IN (
            'REJECTED_TYPE_MISMATCH',
            'QUARANTINED_MALWARE',
            'INTEGRITY_MISMATCH',
            'REJECTED_UNSUPPORTED_FORMAT',
            'REJECTED_DECODE',
            'REJECTED_VIDEO_BOUNDS'
        ) OR v_mo.created_at >= v_cutoff
          OR (v_mo.quarantine_bytes IS NULL AND v_mo.quarantine_key IS NULL) THEN
            CONTINUE;
        END IF;

        IF v_mo.storage_backend = 's3' AND v_mo.quarantine_key IS NOT NULL THEN
            v_s3_keys := pg_catalog.array_append(v_s3_keys, v_mo.quarantine_key);
        END IF;

        UPDATE mf_uploads.media_object
        SET quarantine_bytes = NULL,
            quarantine_key = NULL
        WHERE id = v_mo.id;

        v_purged_ids := pg_catalog.array_append(v_purged_ids, v_mo.id);
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'purgedCount', coalesce(pg_catalog.cardinality(v_purged_ids), 0),
        'purgedMediaIds', pg_catalog.to_jsonb(v_purged_ids),
        'purgedS3Keys', pg_catalog.to_jsonb(v_s3_keys),
        'skippedHeldIds', pg_catalog.to_jsonb(v_skipped_held)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.purge_expired_quarantine_media(uuid[], integer) FROM PUBLIC;

-- ============================================================================
-- 6. CONCURRENTLY-Refreshable Materialized Views (#98)
--    SECURITY DEFINER source functions preserve strict FORCE RLS on PII tables
--    while allowing mf_processor (as MV owner) to run top-level
--    REFRESH MATERIALIZED VIEW CONCURRENTLY without 42501.
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_community.mv_trending_hashtags_src()
RETURNS TABLE (
    tag text,
    post_count bigint,
    engagement_score bigint,
    last_used_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT
        pg_catalog.lower(pg_catalog.btrim(h.tag)) AS tag,
        count(*)::bigint AS post_count,
        coalesce(sum(fp.like_count + fp.repost_count + fp.reply_count), 0)::bigint AS engagement_score,
        max(fp.created_at) AS last_used_at
    FROM mf_community.feed_post fp
    CROSS JOIN LATERAL pg_catalog.unnest(fp.hashtags) AS h(tag)
    WHERE fp.visibility = 'PUBLIC'
      AND fp.moderation_state = 'VISIBLE'
      AND fp.deleted_at IS NULL
      AND pg_catalog.btrim(h.tag) <> ''
    GROUP BY pg_catalog.lower(pg_catalog.btrim(h.tag));
$fn$;
REVOKE ALL ON FUNCTION mf_community.mv_trending_hashtags_src() FROM PUBLIC;

CREATE MATERIALIZED VIEW IF NOT EXISTS mf_community.mv_trending_hashtags AS
SELECT tag, post_count, engagement_score, last_used_at
FROM mf_community.mv_trending_hashtags_src();

CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_trending_hashtags_tag
    ON mf_community.mv_trending_hashtags (tag);

CREATE OR REPLACE FUNCTION mf_profile.mv_creator_stats_src()
RETURNS TABLE (
    account_id uuid,
    follower_count bigint,
    public_post_count bigint,
    published_article_count bigint,
    verified_credit_count bigint,
    cleared_portfolio_count bigint,
    last_activity_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT
        a.id AS account_id,
        coalesce(fc.follower_count, 0)::bigint AS follower_count,
        coalesce(pc.public_post_count, 0)::bigint AS public_post_count,
        coalesce(ac.published_article_count, 0)::bigint AS published_article_count,
        coalesce(cc.verified_credit_count, 0)::bigint AS verified_credit_count,
        coalesce(pic.cleared_portfolio_count, 0)::bigint AS cleared_portfolio_count,
        greatest(
            coalesce(pc.last_post_at, a.created_at),
            coalesce(ac.last_article_at, a.created_at),
            a.created_at
        ) AS last_activity_at
    FROM mf_identity.account a
    LEFT JOIN (
        SELECT target_id AS account_id, count(*)::bigint AS follower_count
        FROM mf_community.follow_edge
        GROUP BY target_id
    ) fc ON fc.account_id = a.id
    LEFT JOIN (
        SELECT author_id AS account_id, count(*)::bigint AS public_post_count, max(created_at) AS last_post_at
        FROM mf_community.feed_post
        WHERE visibility = 'PUBLIC' AND moderation_state = 'VISIBLE' AND deleted_at IS NULL
        GROUP BY author_id
    ) pc ON pc.account_id = a.id
    LEFT JOIN (
        SELECT author_id AS account_id, count(*)::bigint AS published_article_count, max(published_at) AS last_article_at
        FROM mf_community.article
        WHERE status = 'PUBLISHED'
        GROUP BY author_id
    ) ac ON ac.account_id = a.id
    LEFT JOIN (
        SELECT account_id, count(*)::bigint AS verified_credit_count
        FROM mf_orgs.screen_credit
        WHERE status = 'VERIFIED'
        GROUP BY account_id
    ) cc ON cc.account_id = a.id
    LEFT JOIN (
        SELECT account_id, count(*)::bigint AS cleared_portfolio_count
        FROM mf_profile.portfolio_item
        WHERE scan_status = 'CLEAN' AND preview_allowed = true
        GROUP BY account_id
    ) pic ON pic.account_id = a.id
    WHERE a.lifecycle_status = 'ACTIVE';
$fn$;
REVOKE ALL ON FUNCTION mf_profile.mv_creator_stats_src() FROM PUBLIC;

CREATE MATERIALIZED VIEW IF NOT EXISTS mf_profile.mv_creator_stats AS
SELECT
    account_id,
    follower_count,
    public_post_count,
    published_article_count,
    verified_credit_count,
    cleared_portfolio_count,
    last_activity_at
FROM mf_profile.mv_creator_stats_src();

CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_creator_stats_acct
    ON mf_profile.mv_creator_stats (account_id);

CREATE OR REPLACE FUNCTION mf_governance.mv_retention_cohort_src()
RETURNS TABLE (
    evidence_class text,
    status text,
    case_count bigint,
    appeal_held_count bigint,
    earliest_expires_at timestamptz,
    latest_created_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT
        rp.evidence_class,
        st.status,
        count(erc.id)::bigint AS case_count,
        count(erc.id) FILTER (WHERE erc.appeal_held = true)::bigint AS appeal_held_count,
        min(erc.expires_at) AS earliest_expires_at,
        max(erc.created_at) AS latest_created_at
    FROM mf_governance.retention_policy rp
    CROSS JOIN (VALUES ('ACTIVE'), ('APPEAL_HELD'), ('PURGED')) AS st(status)
    LEFT JOIN mf_governance.evidence_retention_case erc
      ON erc.evidence_class = rp.evidence_class
     AND erc.status = st.status
    GROUP BY rp.evidence_class, st.status;
$fn$;
REVOKE ALL ON FUNCTION mf_governance.mv_retention_cohort_src() FROM PUBLIC;

CREATE MATERIALIZED VIEW IF NOT EXISTS mf_governance.mv_retention_cohort_summary AS
SELECT
    evidence_class,
    status,
    case_count,
    appeal_held_count,
    earliest_expires_at,
    latest_created_at
FROM mf_governance.mv_retention_cohort_src();

CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_retention_cohort_summary
    ON mf_governance.mv_retention_cohort_summary (evidence_class, status);

REVOKE ALL ON mf_community.mv_trending_hashtags FROM PUBLIC;
REVOKE ALL ON mf_profile.mv_creator_stats FROM PUBLIC;
REVOKE ALL ON mf_governance.mv_retention_cohort_summary FROM PUBLIC;

-- ============================================================================
-- 7. Explicit Least-Privilege SQL GRANTs & Materialized View Ownership
-- ============================================================================

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_platform, mf_governance, mf_hiring, mf_community, mf_profile TO mf_auth;

        GRANT SELECT ON
            mf_platform.worker_job,
            mf_platform.worker_dlq,
            mf_platform.worker_heartbeat,
            mf_platform.event_consumer_cursor,
            mf_platform.audit_event_archive,
            mf_platform.realtime_event_log,
            mf_governance.rate_limit_hit_log,
            mf_hiring.notification_archive,
            mf_community.mv_trending_hashtags,
            mf_profile.mv_creator_stats,
            mf_governance.mv_retention_cohort_summary
        TO mf_auth;

        GRANT EXECUTE ON FUNCTION
            mf_platform.enqueue_worker_job(text, text, jsonb, integer, integer, timestamptz, text),
            mf_platform.get_worker_health_summary(bytea),
            mf_platform.list_worker_dlq(bytea, text, text, integer),
            mf_platform.replay_worker_dlq(bytea, uuid),
            mf_platform.discard_worker_dlq(bytea, uuid, text)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_platform, mf_governance, mf_hiring, mf_uploads, mf_community, mf_profile TO mf_processor;

        GRANT SELECT, INSERT, UPDATE ON
            mf_platform.worker_job,
            mf_platform.worker_dlq,
            mf_platform.worker_heartbeat,
            mf_platform.event_consumer_cursor
        TO mf_processor;

        GRANT SELECT, INSERT ON
            mf_platform.audit_event_archive,
            mf_governance.rate_limit_hit_log,
            mf_hiring.notification_archive,
            mf_platform.realtime_event_log
        TO mf_processor;

        GRANT SELECT ON
            mf_community.mv_trending_hashtags,
            mf_profile.mv_creator_stats,
            mf_governance.mv_retention_cohort_summary
        TO mf_processor;

        ALTER MATERIALIZED VIEW mf_community.mv_trending_hashtags OWNER TO mf_processor;
        ALTER MATERIALIZED VIEW mf_profile.mv_creator_stats OWNER TO mf_processor;
        ALTER MATERIALIZED VIEW mf_governance.mv_retention_cohort_summary OWNER TO mf_processor;

        GRANT EXECUTE ON FUNCTION
            mf_platform.enqueue_worker_job(text, text, jsonb, integer, integer, timestamptz, text),
            mf_platform.claim_next_worker_job(text, text, integer),
            mf_platform.complete_worker_job(uuid, text),
            mf_platform.fail_worker_job(uuid, text, text, text, integer),
            mf_platform.record_worker_dlq(text, text, text, text, jsonb, text, text, integer),
            mf_platform.upsert_worker_heartbeat(text, text, text, integer, text, integer, integer, text, jsonb),
            mf_platform.get_event_consumer_cursor(text),
            mf_platform.advance_event_consumer_cursor(text, bigint, text, jsonb),
            mf_platform.replay_outbox_events(bigint, integer),
            mf_platform.ensure_monthly_partitions(integer),
            mf_platform.drop_expired_partitions(text, integer),
            mf_platform.archive_old_rows(integer, integer),
            mf_uploads.list_expired_gc_candidates(integer, integer),
            mf_uploads.purge_expired_quarantine_media(uuid[], integer),
            mf_community.mv_trending_hashtags_src(),
            mf_profile.mv_creator_stats_src(),
            mf_governance.mv_retention_cohort_src()
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (61)
ON CONFLICT (version) DO NOTHING;

COMMIT;
