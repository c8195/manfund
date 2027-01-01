BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 71) THEN
        RAISE EXCEPTION 'Schema v71 required for 0072 J22/J24 worker health and outbox fencing';
    END IF;
END
$guard$;

-- ============================================================================
-- J22: Distinguish unknown queue_depth (NULL) from genuinely empty (0),
--      and allow STOPPED_TIMEOUT heartbeat status when drain times out.
-- ============================================================================

ALTER TABLE mf_platform.worker_heartbeat
    ALTER COLUMN queue_depth DROP NOT NULL;

ALTER TABLE mf_platform.worker_heartbeat
    DROP CONSTRAINT IF EXISTS worker_heartbeat_queue_depth_check;

ALTER TABLE mf_platform.worker_heartbeat
    ADD CONSTRAINT worker_heartbeat_queue_depth_check
    CHECK (queue_depth IS NULL OR queue_depth >= 0);

ALTER TABLE mf_platform.worker_heartbeat
    DROP CONSTRAINT IF EXISTS worker_heartbeat_status_check;

ALTER TABLE mf_platform.worker_heartbeat
    ADD CONSTRAINT worker_heartbeat_status_check
    CHECK (status IN ('STARTING', 'READY', 'DRAINING', 'STOPPED', 'STOPPED_TIMEOUT', 'DEGRADED'));

CREATE OR REPLACE FUNCTION mf_platform.upsert_worker_heartbeat(
    p_worker_id text,
    p_lane text,
    p_host text,
    p_pid integer,
    p_status text,
    p_in_flight integer DEFAULT 0,
    p_queue_depth integer DEFAULT NULL,
    p_last_error text DEFAULT NULL,
    p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_id text := pg_catalog.btrim(coalesce(p_worker_id, ''));
    v_lane text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_lane, 'all')));
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, 'READY')));
    v_depth integer := CASE WHEN p_queue_depth IS NULL THEN NULL ELSE greatest(0, p_queue_depth) END;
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
    IF v_status NOT IN ('STARTING', 'READY', 'DRAINING', 'STOPPED', 'STOPPED_TIMEOUT', 'DEGRADED') THEN
        RAISE EXCEPTION 'INVALID_WORKER_STATUS' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_platform.worker_heartbeat (
        worker_id, lane, host, pid, status, in_flight, queue_depth, last_error, metadata, started_at, last_beat_at
    ) VALUES (
        v_id, v_lane, pg_catalog.left(coalesce(p_host, ''), 255), greatest(0, coalesce(p_pid, 0)),
        v_status, greatest(0, coalesce(p_in_flight, 0)), v_depth,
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

-- Live queue depth & oldest age metrics per lane across worker_job and email outbox.
CREATE OR REPLACE FUNCTION mf_platform.get_worker_queue_metrics()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_total integer := 0;
    v_by_lane jsonb := '{}'::jsonb;
    v_oldest_by_lane jsonb := '{}'::jsonb;
    v_outbox_pending integer := 0;
    v_outbox_processing integer := 0;
    v_outbox_unknown integer := 0;
    v_outbox_oldest float8 := 0;
    v_rec record;
BEGIN
    IF session_user NOT IN ('mf_processor', 'mf_auth', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT
        count(*) FILTER (WHERE o.status IN ('PENDING', 'UNKNOWN'))::int,
        count(*) FILTER (WHERE o.status = 'PROCESSING')::int,
        count(*) FILTER (WHERE o.status = 'UNKNOWN')::int,
        coalesce(
            EXTRACT(EPOCH FROM (v_now - pg_catalog.min(o.created_at) FILTER (WHERE o.status IN ('PENDING', 'UNKNOWN')))),
            0
        )::float8
    INTO v_outbox_pending, v_outbox_processing, v_outbox_unknown, v_outbox_oldest
    FROM mf_platform.outbox_event o
    WHERE o.status IN ('PENDING', 'PROCESSING', 'UNKNOWN')
      AND o.event_type IN (
          'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
          'VAULT_SECURITY', 'SECURITY_ALERT',
          'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
          'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT',
          'NOTIFICATION_EMAIL'
      )
      AND pg_catalog.jsonb_typeof(o.payload->'recipientId') = 'string'
      AND (o.payload->>'recipientId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

    FOR v_rec IN
        SELECT
            l.lane,
            coalesce(j.queued_count, 0)::int AS queued_count,
            coalesce(j.oldest_age_seconds, 0)::float8 AS oldest_age_seconds
        FROM (VALUES ('critical'), ('default'), ('media'), ('export'), ('maintenance')) AS l(lane)
        LEFT JOIN (
            SELECT
                wj.lane,
                count(*) FILTER (WHERE wj.status = 'QUEUED')::int AS queued_count,
                coalesce(
                    EXTRACT(EPOCH FROM (v_now - pg_catalog.min(wj.created_at) FILTER (WHERE wj.status = 'QUEUED'))),
                    0
                )::float8 AS oldest_age_seconds
            FROM mf_platform.worker_job wj
            GROUP BY wj.lane
        ) j ON j.lane = l.lane
    LOOP
        IF v_rec.lane = 'critical' THEN
            v_by_lane := v_by_lane || pg_catalog.jsonb_build_object(v_rec.lane, v_rec.queued_count + v_outbox_pending);
            v_oldest_by_lane := v_oldest_by_lane || pg_catalog.jsonb_build_object(
                v_rec.lane,
                greatest(0, pg_catalog.round(greatest(v_rec.oldest_age_seconds, v_outbox_oldest)::numeric, 2))::float8
            );
            v_total := v_total + v_rec.queued_count + v_outbox_pending;
        ELSE
            v_by_lane := v_by_lane || pg_catalog.jsonb_build_object(v_rec.lane, v_rec.queued_count);
            v_oldest_by_lane := v_oldest_by_lane || pg_catalog.jsonb_build_object(
                v_rec.lane,
                greatest(0, pg_catalog.round(v_rec.oldest_age_seconds::numeric, 2))::float8
            );
            v_total := v_total + v_rec.queued_count;
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'collectedAt', v_now,
        'total', v_total,
        'byLane', v_by_lane,
        'oldestPendingAgeSecondsByLane', v_oldest_by_lane,
        'outboxPending', v_outbox_pending,
        'outboxProcessing', v_outbox_processing,
        'outboxUnknown', v_outbox_unknown,
        'outboxOldestAgeSeconds', greatest(0, pg_catalog.round(v_outbox_oldest::numeric, 2))::float8
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.get_worker_queue_metrics() FROM PUBLIC;

-- ============================================================================
-- J24: Email outbox claim-generation fencing, stable delivery_ref,
--      UNKNOWN reconciliation state, SUPPRESSED preference/tombstone state,
--      backoff next_attempt_at, and poison replay helper.
-- ============================================================================

ALTER TABLE mf_platform.outbox_event
    ADD COLUMN IF NOT EXISTS claim_generation bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS claimed_by text NULL,
    ADD COLUMN IF NOT EXISTS claim_token uuid NULL,
    ADD COLUMN IF NOT EXISTS delivery_ref text NULL,
    ADD COLUMN IF NOT EXISTS smtp_message_id text NULL,
    ADD COLUMN IF NOT EXISTS reconciliation_note text NULL,
    ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS accepted_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp();

DO $oe_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_platform.outbox_event'::regclass
          AND conname = 'outbox_event_claim_generation_check'
    ) THEN
        ALTER TABLE mf_platform.outbox_event
            ADD CONSTRAINT outbox_event_claim_generation_check CHECK (claim_generation >= 0);
    END IF;
END $oe_chk$;

ALTER TABLE mf_platform.outbox_event
    DROP CONSTRAINT IF EXISTS outbox_event_status_check;

ALTER TABLE mf_platform.outbox_event
    ADD CONSTRAINT outbox_event_status_check
    CHECK (status IN ('PENDING', 'PROCESSING', 'UNKNOWN', 'SENT', 'SUPPRESSED', 'POISON'));

CREATE INDEX IF NOT EXISTS idx_outbox_event_claim
    ON mf_platform.outbox_event (status, next_attempt_at, lease_until, created_at);

CREATE INDEX IF NOT EXISTS idx_outbox_event_delivery_ref
    ON mf_platform.outbox_event (delivery_ref)
    WHERE delivery_ref IS NOT NULL;

ALTER TABLE mf_platform.event_delivery
    ADD COLUMN IF NOT EXISTS delivery_ref text NULL,
    ADD COLUMN IF NOT EXISTS smtp_message_id text NULL,
    ADD COLUMN IF NOT EXISTS claim_generation bigint NULL;

-- Returns suppression reason for an outbox event (or NULL when email delivery is permitted).
-- Enforces intended event allowlist, recipient UUID validity, deletion tombstones,
-- active account status, and current notification_preference (mandatory events locked ON).
CREATE OR REPLACE FUNCTION mf_platform.get_outbox_suppression_reason(p_event_id text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_event_type text;
    v_recipient_text text;
    v_recipient uuid;
    v_lifecycle text;
    v_email_enabled boolean;
    v_mandatory boolean;
    v_is_mandatory_type boolean;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;

    SELECT o.event_type, o.payload->>'recipientId'
    INTO v_event_type, v_recipient_text
    FROM mf_platform.outbox_event o
    WHERE o.event_id = p_event_id;

    IF NOT FOUND THEN
        RETURN 'EVENT_NOT_FOUND';
    END IF;

    IF v_event_type NOT IN (
        'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
        'VAULT_SECURITY', 'SECURITY_ALERT',
        'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
        'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT',
        'NOTIFICATION_EMAIL'
    ) THEN
        RETURN 'UNINTENDED_EVENT';
    END IF;

    IF v_recipient_text IS NULL OR v_recipient_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN 'MISSING_RECIPIENT';
    END IF;
    v_recipient := v_recipient_text::uuid;

    IF EXISTS (
        SELECT 1 FROM mf_governance.deletion_tombstone dt
        WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = v_recipient
    ) THEN
        RETURN 'ACCOUNT_DELETED_TOMBSTONE';
    END IF;

    SELECT a.lifecycle_status INTO v_lifecycle
    FROM mf_identity.account a
    WHERE a.id = v_recipient;

    IF NOT FOUND THEN
        RETURN 'ACCOUNT_NOT_FOUND';
    END IF;
    IF v_lifecycle <> 'ACTIVE' THEN
        RETURN 'ACCOUNT_INACTIVE';
    END IF;

    v_is_mandatory_type := v_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING');
    IF NOT v_is_mandatory_type THEN
        SELECT np.email, np.mandatory
        INTO v_email_enabled, v_mandatory
        FROM mf_hiring.notification_preference np
        WHERE np.account_id = v_recipient AND np.event_type = v_event_type;

        IF FOUND AND NOT coalesce(v_mandatory, false) AND NOT coalesce(v_email_enabled, true) THEN
            RETURN 'PREFERENCE_OPTED_OUT';
        END IF;
    END IF;

    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.get_outbox_suppression_reason(text) FROM PUBLIC;

-- Worker-only email lookup now enforces suppression rules (allowlist, tombstones,
-- active account status, and current notification preferences) at delivery time.
CREATE OR REPLACE FUNCTION mf_platform.resolve_outbox_recipient_email(p_event_id text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_reason text;
    v_recipient uuid;
    v_email text;
BEGIN
    IF session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;

    v_reason := mf_platform.get_outbox_suppression_reason(p_event_id);
    IF v_reason IS NOT NULL THEN
        RETURN NULL;
    END IF;

    SELECT nullif(o.payload->>'recipientId', '')::uuid INTO v_recipient
    FROM mf_platform.outbox_event o
    WHERE o.event_id = p_event_id;

    SELECT a.email_normalized INTO v_email
    FROM mf_identity.account a
    WHERE a.id = v_recipient AND a.lifecycle_status = 'ACTIVE';

    RETURN v_email;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) FROM PUBLIC;

-- Safe poison-message recovery helper: refuses already-delivered or tombstoned events.
CREATE OR REPLACE FUNCTION mf_platform.replay_poison_outbox_event(
    p_event_id text,
    p_reason text DEFAULT 'manual replay'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_row mf_platform.outbox_event;
    v_suppression text;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_row
    FROM mf_platform.outbox_event o
    WHERE o.event_id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'EVENT_NOT_FOUND');
    END IF;

    IF v_row.status <> 'POISON' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'NOT_POISON', 'status', v_row.status);
    END IF;

    IF EXISTS (
        SELECT 1 FROM mf_platform.event_delivery d
        WHERE d.consumer = 'mailpit-smtp' AND d.event_id = p_event_id
    ) THEN
        UPDATE mf_platform.outbox_event
        SET status = 'SENT',
            lease_until = NULL,
            claimed_by = NULL,
            claim_token = NULL,
            next_attempt_at = NULL,
            reconciliation_note = pg_catalog.left('already delivered on poison replay: ' || coalesce(p_reason, ''), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE event_id = p_event_id;
        RETURN pg_catalog.jsonb_build_object('ok', true, 'status', 'SENT', 'deduplicated', true);
    END IF;

    v_suppression := mf_platform.get_outbox_suppression_reason(p_event_id);
    IF v_suppression IS NOT NULL THEN
        UPDATE mf_platform.outbox_event
        SET status = 'SUPPRESSED',
            lease_until = NULL,
            claimed_by = NULL,
            claim_token = NULL,
            next_attempt_at = NULL,
            last_error = v_suppression,
            reconciliation_note = pg_catalog.left('suppressed on poison replay: ' || v_suppression, 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE event_id = p_event_id;
        RETURN pg_catalog.jsonb_build_object('ok', true, 'status', 'SUPPRESSED', 'reason', v_suppression);
    END IF;

    UPDATE mf_platform.outbox_event
    SET status = 'PENDING',
        attempts = 0,
        lease_until = NULL,
        claimed_by = NULL,
        claim_token = NULL,
        next_attempt_at = NULL,
        last_error = NULL,
        reconciliation_note = pg_catalog.left('replayed from poison: ' || coalesce(p_reason, ''), 300),
        updated_at = pg_catalog.clock_timestamp()
    WHERE event_id = p_event_id;

    RETURN pg_catalog.jsonb_build_object('ok', true, 'status', 'PENDING', 'deliveryRef', v_row.delivery_ref);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.replay_poison_outbox_event(text, text) FROM PUBLIC;

-- Least-privilege grants for worker role on new columns & RPCs
DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT UPDATE (
            claim_generation, claimed_by, claim_token, delivery_ref,
            smtp_message_id, reconciliation_note, next_attempt_at, accepted_at, updated_at
        ) ON mf_platform.outbox_event TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.get_worker_queue_metrics() TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.get_outbox_suppression_reason(text) TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.replay_poison_outbox_event(text, text) TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.upsert_worker_heartbeat(text, text, text, integer, text, integer, integer, text, jsonb) TO mf_processor;
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT EXECUTE ON FUNCTION mf_platform.get_worker_queue_metrics() TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (72)
ON CONFLICT (version) DO NOTHING;

COMMIT;
