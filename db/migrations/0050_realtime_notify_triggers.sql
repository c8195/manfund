BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 49) THEN
        RAISE EXCEPTION 'Synthetic schema v49 required for Milestone M2';
    END IF;
END
$guard$;

-- 1. New Tables (Forced RLS)

-- 1.1 Short-lived single-use realtime WS/SSE ticket (hashed at rest, max 60s TTL)
CREATE TABLE IF NOT EXISTS mf_identity.realtime_ticket (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    session_id uuid NOT NULL REFERENCES mf_identity.session(id) ON DELETE CASCADE,
    ticket_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(ticket_sha256) = 32),
    origin text NOT NULL CHECK (char_length(btrim(origin)) BETWEEN 1 AND 255),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '60 seconds')
);

CREATE INDEX IF NOT EXISTS idx_realtime_ticket_active
    ON mf_identity.realtime_ticket (account_id, expires_at)
    WHERE consumed_at IS NULL;

REVOKE ALL ON TABLE mf_identity.realtime_ticket FROM PUBLIC;
ALTER TABLE mf_identity.realtime_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_identity.realtime_ticket FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS realtime_ticket_owner ON mf_identity.realtime_ticket;
CREATE POLICY realtime_ticket_owner ON mf_identity.realtime_ticket FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 1.2 Account presence status (mutual-block-filtered read, self-only write)
CREATE TABLE IF NOT EXISTS mf_community.account_presence (
    account_id uuid PRIMARY KEY REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'away', 'dnd', 'offline')),
    custom_text text NOT NULL DEFAULT '' CHECK (char_length(custom_text) <= 100),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON TABLE mf_community.account_presence FROM PUBLIC;
ALTER TABLE mf_community.account_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.account_presence FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_presence_read ON mf_community.account_presence;
CREATE POLICY account_presence_read ON mf_community.account_presence FOR SELECT
    USING (
        NULLIF(pg_catalog.current_setting('manfund.account_id', true), '') IS NOT NULL
        AND NOT EXISTS (
            SELECT 1 FROM mf_profile.safety_block b
            WHERE (b.blocker_id = account_id AND b.blocked_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
               OR (b.blocked_id = account_id AND b.blocker_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

DROP POLICY IF EXISTS account_presence_insert ON mf_community.account_presence;
CREATE POLICY account_presence_insert ON mf_community.account_presence FOR INSERT
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS account_presence_update ON mf_community.account_presence;
CREATE POLICY account_presence_update ON mf_community.account_presence FOR UPDATE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 2. SECURITY DEFINER RPCs & Least-Privilege Role Separation

-- Internal helper (no PUBLIC/role EXECUTE grant): loads channels, blocks, mutes, muted threads, and active custom filters
CREATE OR REPLACE FUNCTION mf_identity.build_realtime_subscriber_state(p_account_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT pg_catalog.jsonb_build_object(
        'channels', coalesce((
            SELECT pg_catalog.jsonb_agg(cm.channel_id ORDER BY cm.channel_id)
            FROM mf_community.channel_member cm
            WHERE cm.account_id = p_account_id
        ), '[]'::jsonb),
        'blockedIds', coalesce((
            SELECT pg_catalog.jsonb_agg(u.id ORDER BY u.id)
            FROM (
                SELECT b.blocked_id AS id
                FROM mf_profile.safety_block b
                WHERE b.blocker_id = p_account_id
                UNION
                SELECT b.blocker_id AS id
                FROM mf_profile.safety_block b
                WHERE b.blocked_id = p_account_id
                UNION
                SELECT m_id AS id
                FROM mf_governance.mod_list ml, pg_catalog.unnest(ml.member_account_ids) AS m_id
                WHERE ml.owner_id = p_account_id AND ml.purpose = 'block'
            ) u
        ), '[]'::jsonb),
        'mutedIds', coalesce((
            SELECT pg_catalog.jsonb_agg(u.id ORDER BY u.id)
            FROM (
                SELECT DISTINCT m_id AS id
                FROM mf_governance.mod_list ml, pg_catalog.unnest(ml.member_account_ids) AS m_id
                WHERE ml.owner_id = p_account_id AND ml.purpose = 'mute'
            ) u
        ), '[]'::jsonb),
        'mutedThreads', coalesce((
            SELECT pg_catalog.jsonb_agg(tm.root_post_id ORDER BY tm.root_post_id)
            FROM mf_governance.thread_mute tm
            WHERE tm.account_id = p_account_id
        ), '[]'::jsonb),
        'customFilters', coalesce((
            SELECT pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                    'id', cf.id,
                    'phrase', cf.phrase,
                    'action', cf.action,
                    'contexts', pg_catalog.to_jsonb(cf.contexts),
                    'expiresAt', cf.expires_at
                )
                ORDER BY cf.created_at ASC, cf.id ASC
            )
            FROM mf_governance.custom_filter cf
            WHERE cf.account_id = p_account_id
              AND (cf.expires_at IS NULL OR cf.expires_at > pg_catalog.clock_timestamp())
        ), '[]'::jsonb)
    );
$fn$;
REVOKE ALL ON FUNCTION mf_identity.build_realtime_subscriber_state(uuid) FROM PUBLIC;

-- 2.1 Issue short-lived single-use realtime ticket (mf_auth ONLY)
CREATE OR REPLACE FUNCTION mf_identity.issue_realtime_ticket(
    p_bearer bytea, p_ticket_sha256 bytea, p_origin text, p_ttl_seconds integer DEFAULT 30
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_session_id uuid;
    v_account_id uuid;
    v_ttl integer;
    v_now timestamptz;
    v_expires_at timestamptz;
    v_origin text;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_bearer IS NULL OR pg_catalog.octet_length(p_bearer) <> 32 THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_ticket_sha256 IS NULL OR pg_catalog.octet_length(p_ticket_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_TICKET' USING ERRCODE = '22023';
    END IF;
    v_origin := pg_catalog.btrim(coalesce(p_origin, ''));
    IF pg_catalog.char_length(v_origin) NOT BETWEEN 1 AND 255 THEN
        RAISE EXCEPTION 'INVALID_ORIGIN' USING ERRCODE = '22023';
    END IF;

    SELECT s.id, s.account_id
    INTO v_session_id, v_account_id
    FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e
      ON e.account_id = s.account_id
     AND e.issuer = s.issuer
     AND e.subject = s.subject
     AND e.audience = s.audience
    WHERE s.token_sha256 = p_bearer
      AND s.revoked_at IS NULL
      AND s.expires_at > pg_catalog.clock_timestamp()
      AND s.epoch = a.revocation_epoch
      AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > pg_catalog.clock_timestamp()
    LIMIT 1;

    IF v_session_id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    v_ttl := greatest(1, least(coalesce(p_ttl_seconds, 30), 60));
    v_now := pg_catalog.clock_timestamp();
    v_expires_at := v_now + pg_catalog.make_interval(secs => v_ttl);

    INSERT INTO mf_identity.realtime_ticket (
        account_id, session_id, ticket_sha256, origin, expires_at, created_at
    ) VALUES (
        v_account_id, v_session_id, p_ticket_sha256, v_origin, v_expires_at, v_now
    );

    RETURN pg_catalog.jsonb_build_object(
        'accountId', v_account_id,
        'sessionId', v_session_id,
        'expiresAt', v_expires_at
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.issue_realtime_ticket(bytea, bytea, text, integer) FROM PUBLIC;

-- 2.2 Atomically consume single-use realtime ticket (mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_identity.consume_realtime_ticket(
    p_ticket_sha256 bytea, p_origin text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_ticket mf_identity.realtime_ticket;
    v_sess_expires timestamptz;
    v_origin text := nullif(pg_catalog.btrim(coalesce(p_origin, '')), '');
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_ticket_sha256 IS NULL OR pg_catalog.octet_length(p_ticket_sha256) <> 32 THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'TICKET_INVALID');
    END IF;

    UPDATE mf_identity.realtime_ticket t
    SET consumed_at = pg_catalog.clock_timestamp()
    WHERE t.ticket_sha256 = p_ticket_sha256
      AND t.consumed_at IS NULL
      AND t.expires_at > pg_catalog.clock_timestamp()
    RETURNING * INTO v_ticket;

    IF v_ticket.id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'TICKET_INVALID_OR_EXPIRED');
    END IF;

    IF v_origin IS NOT NULL AND v_ticket.origin IS DISTINCT FROM v_origin THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'ORIGIN_MISMATCH');
    END IF;

    SELECT LEAST(s.expires_at, e.subject_expires_at)
    INTO v_sess_expires
    FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e
      ON e.account_id = s.account_id
     AND e.issuer = s.issuer
     AND e.subject = s.subject
     AND e.audience = s.audience
    WHERE s.id = v_ticket.session_id
      AND s.account_id = v_ticket.account_id
      AND s.revoked_at IS NULL
      AND s.expires_at > pg_catalog.clock_timestamp()
      AND s.epoch = a.revocation_epoch
      AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > pg_catalog.clock_timestamp()
    LIMIT 1;

    IF v_sess_expires IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'SESSION_INVALID_OR_REVOKED');
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'accountId', v_ticket.account_id,
        'sessionId', v_ticket.session_id,
        'expiresAt', v_sess_expires
    ) || mf_identity.build_realtime_subscriber_state(v_ticket.account_id);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.consume_realtime_ticket(bytea, text) FROM PUBLIC;

-- 2.3 Resolve active cookie/Bearer session for gateway (mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_identity.resolve_realtime_session(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_session_id uuid;
    v_account_id uuid;
    v_expires_at timestamptz;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_bearer IS NULL OR pg_catalog.octet_length(p_bearer) <> 32 THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'SESSION_INVALID_OR_REVOKED');
    END IF;

    SELECT s.id, s.account_id, LEAST(s.expires_at, e.subject_expires_at)
    INTO v_session_id, v_account_id, v_expires_at
    FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e
      ON e.account_id = s.account_id
     AND e.issuer = s.issuer
     AND e.subject = s.subject
     AND e.audience = s.audience
    WHERE s.token_sha256 = p_bearer
      AND s.revoked_at IS NULL
      AND s.expires_at > pg_catalog.clock_timestamp()
      AND s.epoch = a.revocation_epoch
      AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > pg_catalog.clock_timestamp()
    LIMIT 1;

    IF v_session_id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'SESSION_INVALID_OR_REVOKED');
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'accountId', v_account_id,
        'sessionId', v_session_id,
        'expiresAt', v_expires_at
    ) || mf_identity.build_realtime_subscriber_state(v_account_id);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.resolve_realtime_session(bytea) FROM PUBLIC;

-- 2.4 Batch active-session check for authCheckInterval=5s reaper (mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_identity.check_active_sessions(p_session_ids uuid[])
RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_session_ids IS NULL OR pg_catalog.cardinality(p_session_ids) = 0 THEN
        RETURN ARRAY[]::uuid[];
    END IF;

    RETURN coalesce((
        SELECT pg_catalog.array_agg(s.id)
        FROM mf_identity.session s
        JOIN mf_identity.account a ON a.id = s.account_id
        JOIN mf_identity.external_identity e
          ON e.account_id = s.account_id
         AND e.issuer = s.issuer
         AND e.subject = s.subject
         AND e.audience = s.audience
        WHERE s.id = ANY(p_session_ids)
          AND s.revoked_at IS NULL
          AND s.expires_at > pg_catalog.clock_timestamp()
          AND s.epoch = a.revocation_epoch
          AND a.lifecycle_status = 'ACTIVE'
          AND e.subject_expires_at > pg_catalog.clock_timestamp()
    ), ARRAY[]::uuid[]);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.check_active_sessions(uuid[]) FROM PUBLIC;

-- 2.5 Refresh live subscriber filters/blocks/mutes/channels by session ID (mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_identity.refresh_realtime_subscriber_state(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_account_id uuid;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_session_id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'SESSION_INVALID_OR_REVOKED');
    END IF;

    SELECT s.account_id
    INTO v_account_id
    FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e
      ON e.account_id = s.account_id
     AND e.issuer = s.issuer
     AND e.subject = s.subject
     AND e.audience = s.audience
    WHERE s.id = p_session_id
      AND s.revoked_at IS NULL
      AND s.expires_at > pg_catalog.clock_timestamp()
      AND s.epoch = a.revocation_epoch
      AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > pg_catalog.clock_timestamp()
    LIMIT 1;

    IF v_account_id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'SESSION_INVALID_OR_REVOKED');
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'accountId', v_account_id
    ) || mf_identity.build_realtime_subscriber_state(v_account_id);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.refresh_realtime_subscriber_state(uuid) FROM PUBLIC;

-- 2.6 Hydrate full safe display payload when pg_notify exceeds preview size (mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_platform.hydrate_realtime_event(p_table text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_res jsonb;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_table IS NULL OR p_id IS NULL THEN
        RETURN NULL;
    END IF;

    IF p_table = 'mf_community.channel_post' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', cp.id,
            'seq', cp.seq,
            'channelId', cp.channel_id,
            'authorId', cp.author_id,
            'rootPostId', cp.root_post_id,
            'body', CASE WHEN cp.burned_at IS NOT NULL THEN '[BURNED]' ELSE cp.body END,
            'burnedAt', cp.burned_at,
            'priority', cp.priority,
            'revision', cp.revision,
            'createdAt', cp.created_at
        ) INTO v_res
        FROM mf_community.channel_post cp
        WHERE cp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.feed_post' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', fp.id,
                'authorId', fp.author_id,
                'postKind', fp.post_kind,
                'title', fp.title,
                'tags', pg_catalog.to_jsonb(fp.tags),
                'visibility', fp.visibility,
                'moderationState', fp.moderation_state,
                'createdAt', fp.created_at
            )
            || CASE
                WHEN fp.moderation_state <> 'VISIBLE' THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('body', fp.body)
               END
            || CASE
                WHEN fp.visibility <> 'PUBLIC' OR fp.moderation_state <> 'VISIBLE'
                    THEN pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
                ELSE '{}'::jsonb
               END
        ) INTO v_res
        FROM mf_community.feed_post fp
        WHERE fp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.post_comment' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', c.id,
            'postId', c.post_id,
            'authorId', c.author_id,
            'body', c.body,
            'isAcceptedAnswer', c.is_accepted_answer,
            'recipientIds', CASE
                WHEN p.visibility = 'PUBLIC' AND p.moderation_state = 'VISIBLE' THEN NULL
                WHEN p.author_id = c.author_id THEN pg_catalog.jsonb_build_array(c.author_id)
                ELSE pg_catalog.jsonb_build_array(p.author_id, c.author_id)
            END,
            'createdAt', c.created_at
        ) INTO v_res
        FROM mf_community.post_comment c
        JOIN mf_community.feed_post p ON p.id = c.post_id
        WHERE c.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.dm_message' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', dm.id,
            'threadId', dm.thread_id,
            'senderId', dm.sender_id,
            'body', dm.body,
            'recipientIds', pg_catalog.jsonb_build_array(t.initiator_id, t.recipient_id),
            'createdAt', dm.created_at
        ) INTO v_res
        FROM mf_community.dm_message dm
        JOIN mf_community.dm_thread t ON t.id = dm.thread_id
        WHERE dm.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_hiring.inquiry_message' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', im.id,
            'applicationId', im.application_id,
            'senderId', im.sender_id,
            'ownerId', im.owner_id,
            'applicantId', im.applicant_id,
            'body', im.body,
            'recipientIds', coalesce((
                SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                FROM (
                    SELECT im.owner_id AS acct_id
                    UNION
                    SELECT im.applicant_id AS acct_id
                    UNION
                    SELECT d.delegate_id AS acct_id
                    FROM mf_hiring.application a
                    JOIN mf_hiring.project_delegate d ON d.project_id = a.project_id
                    WHERE a.id = im.application_id
                      AND d.scope = 'INBOX_RESPONDER'
                      AND d.revoked_at IS NULL
                      AND d.starts_at <= pg_catalog.clock_timestamp()
                      AND d.expires_at > pg_catalog.clock_timestamp()
                ) u
            ), '[]'::jsonb),
            'createdAt', im.created_at
        ) INTO v_res
        FROM mf_hiring.inquiry_message im
        WHERE im.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_hiring.notification_inbox' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', ni.id,
            'recipientId', ni.recipient_id,
            'eventType', ni.event_type,
            'title', ni.title,
            'summary', ni.summary,
            'resourceRef', ni.resource_ref,
            'readAt', ni.read_at,
            'recipientIds', pg_catalog.jsonb_build_array(ni.recipient_id),
            'createdAt', ni.created_at
        ) INTO v_res
        FROM mf_hiring.notification_inbox ni
        WHERE ni.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.workspace_channel' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', wc.id,
            'slug', wc.slug,
            'displayName', wc.display_name,
            'channelType', wc.channel_type,
            'creatorId', wc.creator_id,
            'purpose', wc.purpose,
            'archivedAt', wc.archived_at,
            'createdAt', wc.created_at
        ) INTO v_res
        FROM mf_community.workspace_channel wc
        WHERE wc.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.account_presence' THEN
        SELECT pg_catalog.jsonb_build_object(
            'accountId', ap.account_id,
            'status', ap.status,
            'customText', ap.custom_text,
            'updatedAt', ap.updated_at
        ) INTO v_res
        FROM mf_community.account_presence ap
        WHERE ap.account_id = p_id;
        RETURN v_res;
    END IF;

    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.hydrate_realtime_event(text, uuid) FROM PUBLIC;

-- 3. PG LISTEN/NOTIFY Trigger Function (`mf_realtime` channel, <= 7800-byte payload ceiling)
CREATE OR REPLACE FUNCTION mf_platform.emit_realtime_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_rec jsonb;
    v_old jsonb;
    v_fq_table text := TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
    v_category text;
    v_event text;
    v_id uuid;
    v_channel_id uuid;
    v_thread_id uuid;
    v_root_post_id uuid;
    v_author_id uuid;
    v_recipient_ids uuid[];
    v_silent_refresh_ids uuid[];
    v_filter_context text;
    v_mandatory boolean := false;
    v_needs_hydration boolean := false;
    v_preview_text text;
    v_payload jsonb := '{}'::jsonb;
    v_envelope jsonb;
    v_text text;
    v_parent_author uuid;
    v_parent_vis text;
    v_parent_mod text;
BEGIN
    v_rec := CASE WHEN TG_OP = 'DELETE' THEN pg_catalog.to_jsonb(OLD) ELSE pg_catalog.to_jsonb(NEW) END;
    v_old := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN pg_catalog.to_jsonb(OLD) ELSE NULL END;

    -- Category 1: post
    IF v_fq_table = 'mf_community.channel_post' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := (v_rec->>'channel_id')::uuid;
        v_root_post_id := nullif(v_rec->>'root_post_id', '')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_filter_context := 'feed';
        IF TG_OP = 'INSERT' THEN
            v_event := 'post.created';
        ELSIF TG_OP = 'DELETE' THEN
            v_event := 'post.deleted';
        ELSIF (v_old->>'burned_at') IS NULL AND (v_rec->>'burned_at') IS NOT NULL THEN
            v_event := 'post.burned';
        ELSE
            v_event := 'post.updated';
        END IF;
        IF TG_OP <> 'DELETE' THEN
            IF (v_rec->>'burned_at') IS NOT NULL THEN
                v_preview_text := '[BURNED]';
                v_needs_hydration := false;
            ELSE
                v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
                v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;
            END IF;
        END IF;

    ELSIF v_fq_table = 'mf_community.feed_post' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_filter_context := 'feed';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'post.created' WHEN 'UPDATE' THEN 'post.updated' ELSE 'post.deleted' END;
        IF coalesce(v_rec->>'visibility', 'PUBLIC') <> 'PUBLIC'
           OR coalesce(v_rec->>'moderation_state', 'VISIBLE') <> 'VISIBLE' THEN
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        IF TG_OP <> 'DELETE' THEN
            IF coalesce(v_rec->>'moderation_state', 'VISIBLE') = 'VISIBLE' THEN
                v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
                v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160 OR coalesce(v_rec->>'title', '') <> '';
            ELSE
                v_preview_text := NULL;
                v_needs_hydration := false;
            END IF;
        END IF;

    ELSIF v_fq_table = 'mf_community.post_comment' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_root_post_id := (v_rec->>'post_id')::uuid;
        v_filter_context := 'feed';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'post.commented' WHEN 'UPDATE' THEN 'post.comment_updated' ELSE 'post.comment_deleted' END;
        SELECT p.author_id, p.visibility, p.moderation_state
        INTO v_parent_author, v_parent_vis, v_parent_mod
        FROM mf_community.feed_post p
        WHERE p.id = v_root_post_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' THEN
            v_recipient_ids := NULL;
        ELSIF v_parent_author IS NOT NULL AND v_parent_author <> v_author_id THEN
            v_recipient_ids := ARRAY[v_parent_author, v_author_id];
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
            v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;
        END IF;

    -- Category 2: DM
    ELSIF v_fq_table = 'mf_community.dm_message' THEN
        v_category := 'DM';
        v_event := 'dm.message';
        v_id := (v_rec->>'id')::uuid;
        v_thread_id := (v_rec->>'thread_id')::uuid;
        v_author_id := (v_rec->>'sender_id')::uuid;
        SELECT ARRAY[t.initiator_id, t.recipient_id]
        INTO v_recipient_ids
        FROM mf_community.dm_thread t
        WHERE t.id = v_thread_id;
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;

    ELSIF v_fq_table = 'mf_community.dm_thread' THEN
        v_category := 'DM';
        v_event := 'dm.thread_updated';
        v_id := (v_rec->>'id')::uuid;
        v_thread_id := v_id;
        v_recipient_ids := ARRAY[(v_rec->>'initiator_id')::uuid, (v_rec->>'recipient_id')::uuid];
        v_payload := pg_catalog.jsonb_build_object('threadId', v_id, 'status', v_rec->>'status');

    ELSIF v_fq_table = 'mf_hiring.inquiry_message' THEN
        v_category := 'DM';
        v_event := 'dm.inquiry';
        v_id := (v_rec->>'id')::uuid;
        v_thread_id := (v_rec->>'application_id')::uuid;
        v_author_id := (v_rec->>'sender_id')::uuid;
        SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
        INTO v_recipient_ids
        FROM (
            SELECT (v_rec->>'owner_id')::uuid AS acct_id
            UNION
            SELECT (v_rec->>'applicant_id')::uuid AS acct_id
            UNION
            SELECT d.delegate_id AS acct_id
            FROM mf_hiring.application a
            JOIN mf_hiring.project_delegate d ON d.project_id = a.project_id
            WHERE a.id = (v_rec->>'application_id')::uuid
              AND d.scope = 'INBOX_RESPONDER'
              AND d.revoked_at IS NULL
              AND d.starts_at <= pg_catalog.clock_timestamp()
              AND d.expires_at > pg_catalog.clock_timestamp()
        ) u;
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;

    -- Category 3: channel
    ELSIF v_fq_table = 'mf_community.workspace_channel' THEN
        v_category := 'channel';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'channel.created' ELSE 'channel.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'creator_id')::uuid;
        IF v_rec->>'channel_type' = 'public' THEN
            v_channel_id := NULL;
            v_recipient_ids := NULL;
        ELSE
            v_channel_id := v_id;
            IF TG_OP = 'INSERT' THEN
                v_recipient_ids := ARRAY[v_author_id];
            END IF;
        END IF;
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'display_name', ''), 160);
        v_payload := pg_catalog.jsonb_build_object(
            'channelId', v_id,
            'slug', v_rec->>'slug',
            'displayName', v_rec->>'display_name',
            'channelType', v_rec->>'channel_type'
        );
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'purpose', '')) > 0;

    ELSIF v_fq_table = 'mf_community.channel_member' THEN
        v_category := 'channel';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'channel.member_added' ELSE 'channel.member_removed' END;
        v_id := (v_rec->>'channel_id')::uuid;
        v_channel_id := v_id;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_recipient_ids := ARRAY[v_author_id];
        v_payload := pg_catalog.jsonb_build_object('channelId', v_id, 'accountId', v_author_id);

    -- Category 4: notification
    ELSIF v_fq_table = 'mf_hiring.notification_inbox' THEN
        v_category := 'notification';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'notification.created' ELSE 'notification.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'recipient_id')::uuid];
        v_mandatory := coalesce(v_rec->>'event_type', '') IN ('VAULT_SECURITY', 'SECURITY_ALERT');
        v_filter_context := 'notifications';
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', '') || ' ' || coalesce(v_rec->>'summary', ''), 160);
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'summary', '')) > 160;

    -- Category 5: presence
    ELSIF v_fq_table = 'mf_community.account_presence' THEN
        v_category := 'presence';
        v_event := 'presence.updated';
        v_id := (v_rec->>'account_id')::uuid;
        v_author_id := v_id;
        v_payload := pg_catalog.jsonb_build_object(
            'accountId', v_author_id,
            'status', v_rec->>'status',
            'customText', coalesce(v_rec->>'custom_text', ''),
            'updatedAt', v_rec->>'updated_at'
        );

    -- Category 6: filters_changed
    ELSIF v_fq_table = 'mf_governance.custom_filter' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'account_id')::uuid];

    ELSIF v_fq_table = 'mf_profile.safety_block' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'blocker_id')::uuid;
        -- Privacy invariant: notify blocker ONLY; silent cache refresh for blocked_id
        v_recipient_ids := ARRAY[(v_rec->>'blocker_id')::uuid];
        v_silent_refresh_ids := ARRAY[(v_rec->>'blocked_id')::uuid];

    ELSIF v_fq_table = 'mf_governance.thread_mute' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'root_post_id')::uuid;
        v_root_post_id := v_id;
        v_recipient_ids := ARRAY[(v_rec->>'account_id')::uuid];

    ELSIF v_fq_table = 'mf_governance.mod_list' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'owner_id')::uuid];
    ELSE
        RETURN NULL;
    END IF;

    v_envelope := pg_catalog.jsonb_build_object(
        'v', 1,
        'category', v_category,
        'event', v_event,
        'table', v_fq_table,
        'op', TG_OP,
        'id', v_id,
        'channelId', v_channel_id,
        'threadId', v_thread_id,
        'rootPostId', v_root_post_id,
        'authorId', v_author_id,
        'recipientIds', CASE WHEN v_recipient_ids IS NULL THEN NULL ELSE pg_catalog.to_jsonb(v_recipient_ids) END,
        'silentRefreshIds', CASE WHEN v_silent_refresh_ids IS NULL THEN NULL ELSE pg_catalog.to_jsonb(v_silent_refresh_ids) END,
        'filterContext', v_filter_context,
        'mandatory', v_mandatory,
        'needsHydration', v_needs_hydration,
        'payload', v_payload,
        'previewText', v_preview_text,
        'emittedAt', pg_catalog.clock_timestamp()
    );

    v_text := v_envelope::text;
    IF pg_catalog.octet_length(v_text) > 7800 THEN
        v_needs_hydration := (TG_OP <> 'DELETE');
        v_envelope := (v_envelope - 'previewText' - 'payload') || pg_catalog.jsonb_build_object(
            'needsHydration', v_needs_hydration,
            'previewText', NULL,
            'payload', '{}'::jsonb
        );
        v_text := v_envelope::text;
    END IF;
    IF pg_catalog.octet_length(v_text) > 7800 THEN
        v_envelope := v_envelope || pg_catalog.jsonb_build_object(
            'recipientIds', CASE WHEN v_recipient_ids IS NULL THEN NULL ELSE '[]'::jsonb END,
            'silentRefreshIds', NULL,
            'needsHydration', CASE WHEN v_recipient_ids IS NOT NULL THEN true ELSE (TG_OP <> 'DELETE') END
        );
        v_text := v_envelope::text;
    END IF;

    PERFORM pg_catalog.pg_notify('mf_realtime', v_text);
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.emit_realtime_notify() FROM PUBLIC;

-- 4. Trigger Bindings Across All 6 Required Event Categories

-- Category 1: post
DROP TRIGGER IF EXISTS trg_rt_channel_post ON mf_community.channel_post;
CREATE TRIGGER trg_rt_channel_post
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.channel_post
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_feed_post ON mf_community.feed_post;
CREATE TRIGGER trg_rt_feed_post
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.feed_post
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_post_comment ON mf_community.post_comment;
CREATE TRIGGER trg_rt_post_comment
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.post_comment
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- Category 2: DM
DROP TRIGGER IF EXISTS trg_rt_dm_message ON mf_community.dm_message;
CREATE TRIGGER trg_rt_dm_message
    AFTER INSERT ON mf_community.dm_message
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_dm_thread ON mf_community.dm_thread;
CREATE TRIGGER trg_rt_dm_thread
    AFTER INSERT OR UPDATE ON mf_community.dm_thread
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_inquiry_message ON mf_hiring.inquiry_message;
CREATE TRIGGER trg_rt_inquiry_message
    AFTER INSERT OR UPDATE ON mf_hiring.inquiry_message
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- Category 3: channel
DROP TRIGGER IF EXISTS trg_rt_workspace_channel ON mf_community.workspace_channel;
CREATE TRIGGER trg_rt_workspace_channel
    AFTER INSERT OR UPDATE ON mf_community.workspace_channel
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_channel_member ON mf_community.channel_member;
CREATE TRIGGER trg_rt_channel_member
    AFTER INSERT OR DELETE ON mf_community.channel_member
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- Category 4: notification
DROP TRIGGER IF EXISTS trg_rt_notification_inbox ON mf_hiring.notification_inbox;
CREATE TRIGGER trg_rt_notification_inbox
    AFTER INSERT OR UPDATE ON mf_hiring.notification_inbox
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- Category 5: presence
DROP TRIGGER IF EXISTS trg_rt_account_presence ON mf_community.account_presence;
CREATE TRIGGER trg_rt_account_presence
    AFTER INSERT OR UPDATE ON mf_community.account_presence
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- Category 6: filters_changed
DROP TRIGGER IF EXISTS trg_rt_custom_filter ON mf_governance.custom_filter;
CREATE TRIGGER trg_rt_custom_filter
    AFTER INSERT OR UPDATE OR DELETE ON mf_governance.custom_filter
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_safety_block ON mf_profile.safety_block;
CREATE TRIGGER trg_rt_safety_block
    AFTER INSERT OR DELETE ON mf_profile.safety_block
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_thread_mute ON mf_governance.thread_mute;
CREATE TRIGGER trg_rt_thread_mute
    AFTER INSERT OR DELETE ON mf_governance.thread_mute
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_mod_list ON mf_governance.mod_list;
CREATE TRIGGER trg_rt_mod_list
    AFTER INSERT OR UPDATE OR DELETE ON mf_governance.mod_list
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- 5. Explicit Least-Privilege SQL GRANTs inside Migration
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_identity, mf_community TO mf_auth;
        GRANT SELECT ON mf_identity.realtime_ticket TO mf_auth;
        GRANT SELECT, INSERT, UPDATE ON mf_community.account_presence TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_identity.issue_realtime_ticket(bytea, bytea, text, integer) TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_identity, mf_platform TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_identity.consume_realtime_ticket(bytea, text),
            mf_identity.resolve_realtime_session(bytea),
            mf_identity.check_active_sessions(uuid[]),
            mf_identity.refresh_realtime_subscriber_state(uuid),
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (50)
ON CONFLICT (version) DO NOTHING;

COMMIT;
