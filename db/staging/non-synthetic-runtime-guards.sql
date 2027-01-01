-- ============================================================================
-- MAN-FUND Non-Synthetic Runtime Guard Layer (J20)
-- ============================================================================
-- Applies ONLY to non-synthetic databases (staging / pilot / production).
-- Refuses execution on manfund_synthetic.
-- Keeps db/migrations/0001..0066 and local synthetic guards 100% untouched.
-- Preserves session_user checks, SET search_path = pg_catalog, and
-- REVOKE ALL ON FUNCTION ... FROM PUBLIC on every rewritten SECURITY DEFINER routine.
--
-- Intentionally kept unchanged (not rewritten):
--   - mf_sandbox.revoke_release_access()  [refuses synthetic; allows staging/prod]
--   - mf_identity.apply_local_reviewer()  [local offline bootstrap only; revoked from mf_auth in staging]
-- Rewritten routines: 73
-- ============================================================================

DO $guard$
BEGIN
  IF pg_catalog.lower(pg_catalog.current_database()) LIKE '%manfund_synthetic%' THEN
    RAISE EXCEPTION 'STAGING_PATH_REFUSED_ON_SYNTHETIC_DB' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM mf_meta.schema_version WHERE version = 66) THEN
    RAISE EXCEPTION 'Schema v66 required for non-synthetic runtime guards';
  END IF;
END
$guard$;

CREATE TABLE IF NOT EXISTS mf_meta.runtime_profile (
  id integer PRIMARY KEY CHECK (id = 1),
  environment text NOT NULL CHECK (environment IN ('staging', 'pilot', 'production')),
  provisioned_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
REVOKE ALL ON TABLE mf_meta.runtime_profile FROM PUBLIC;
ALTER TABLE mf_meta.runtime_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_meta.runtime_profile FORCE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS mf_meta.staging_migration_history (
  version integer PRIMARY KEY CHECK (version > 0),
  name text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
REVOKE ALL ON TABLE mf_meta.staging_migration_history FROM PUBLIC;
ALTER TABLE mf_meta.staging_migration_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_meta.staging_migration_history FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION mf_meta.is_release_database()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
  SELECT pg_catalog.lower(pg_catalog.current_database()) NOT LIKE '%manfund_synthetic%'
     AND EXISTS (
       SELECT 1
       FROM mf_meta.runtime_profile
       WHERE id = 1
         AND environment IN ('staging', 'pilot', 'production')
     );
$fn$;
REVOKE ALL ON FUNCTION mf_meta.is_release_database() FROM PUBLIC;

-- mf_assessments.submit_appeal(bearer bytea, p_attempt_id uuid, p_reason text)
CREATE OR REPLACE FUNCTION mf_assessments.submit_appeal(bearer bytea, p_attempt_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid;
  att mf_assessments.attempt%ROWTYPE;
  new_id uuid := gen_random_uuid();
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN RAISE EXCEPTION 'Denied' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(p_reason), '') IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'INVALID_APPEAL' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO att FROM mf_assessments.attempt WHERE id = p_attempt_id FOR UPDATE;
  IF att.id IS NULL OR att.applicant_id <> actor THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  INSERT INTO mf_assessments.evaluation_appeal(id, attempt_id, applicant_id, reviewer_id, reason, status)
    VALUES (new_id, p_attempt_id, actor, NULL, btrim(p_reason), 'OPEN');
  UPDATE mf_assessments.attempt SET status = 'APPEALED' WHERE id = p_attempt_id;
  RETURN jsonb_build_object('id', new_id, 'attemptId', p_attempt_id, 'reviewerId', NULL, 'status', 'OPEN');
END $function$;
REVOKE ALL ON FUNCTION mf_assessments.submit_appeal(bearer bytea, p_attempt_id uuid, p_reason text) FROM PUBLIC;

-- mf_community.claim_next_scheduled_post()
CREATE OR REPLACE FUNCTION mf_community.claim_next_scheduled_post()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_community.scheduled_post;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_row
    FROM mf_community.scheduled_post
    WHERE status = 'SCHEDULED'
      AND scheduled_at <= v_now
      AND (lease_until IS NULL OR lease_until <= v_now)
    ORDER BY scheduled_at ASC, created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
    IF v_row.id IS NULL THEN
        RETURN NULL;
    END IF;
    UPDATE mf_community.scheduled_post
    SET attempts = attempts + 1,
        lease_until = v_now + interval '30 seconds',
        updated_at = v_now
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN pg_catalog.jsonb_build_object(
        'id', v_row.id,
        'ownerId', v_row.owner_id,
        'channelId', v_row.channel_id,
        'payload', v_row.payload,
        'scheduledAt', v_row.scheduled_at,
        'recurrenceRule', v_row.recurrence_rule,
        'attempts', v_row.attempts,
        'leaseUntil', v_row.lease_until,
        'status', v_row.status
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.claim_next_scheduled_post() FROM PUBLIC;

-- mf_community.create_bot_account(p_owner_id uuid, p_bot_handle text, p_display_name text, p_description text, p_token_sha256 bytea, p_scopes text[])
CREATE OR REPLACE FUNCTION mf_community.create_bot_account(p_owner_id uuid, p_bot_handle text, p_display_name text, p_description text DEFAULT ''::text, p_token_sha256 bytea DEFAULT NULL::bytea, p_scopes text[] DEFAULT ARRAY['post:write'::text, 'channel:read'::text])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_owner mf_identity.account;
    v_handle text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_bot_handle, '')));
    v_display_name text := pg_catalog.btrim(coalesce(p_display_name, ''));
    v_description text := pg_catalog.left(coalesce(p_description, ''), 500);
    v_scopes text[] := coalesce(p_scopes, ARRAY['post:write', 'channel:read']::text[]);
    v_bot_account_id uuid;
    v_bot_id uuid;
    v_created_at timestamptz;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL OR p_owner_id IS NULL OR p_owner_id <> v_caller THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_owner
    FROM mf_identity.account a
    WHERE a.id = v_caller;
    IF NOT FOUND OR v_owner.lifecycle_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE = '42501';
    END IF;
    IF v_owner.is_bot = true OR EXISTS (
        SELECT 1 FROM mf_community.bot_account b WHERE b.account_id = v_caller
    ) THEN
        RAISE EXCEPTION 'BOT_CANNOT_CREATE_BOT' USING ERRCODE = '42501';
    END IF;
    IF v_handle !~ '^[a-z0-9][a-z0-9_-]{2,29}$' THEN
        RAISE EXCEPTION 'INVALID_BOT_HANDLE' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.char_length(v_display_name) NOT BETWEEN 2 AND 80 THEN
        RAISE EXCEPTION 'INVALID_DISPLAY_NAME' USING ERRCODE = '22023';
    END IF;
    IF p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_BOT_TOKEN' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.cardinality(v_scopes) < 1 THEN
        RAISE EXCEPTION 'INVALID_BOT_SCOPES' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM mf_profile.retired_handle rh WHERE rh.handle_canonical = v_handle)
       OR EXISTS (SELECT 1 FROM mf_profile.handle_reservation hr WHERE hr.handle_canonical = v_handle)
       OR EXISTS (SELECT 1 FROM mf_community.bot_account ba WHERE ba.bot_handle = v_handle) THEN
        RAISE EXCEPTION 'BOT_HANDLE_TAKEN' USING ERRCODE = '23505';
    END IF;
    v_bot_account_id := pg_catalog.gen_random_uuid();
    v_bot_id := pg_catalog.gen_random_uuid();
    BEGIN
        INSERT INTO mf_identity.account (
            id, email_normalized, email_verified_at, phone_verified_at,
            age_eligible, lifecycle_status, is_bot
        ) VALUES (
            v_bot_account_id,
            v_handle || '.bot@example.invalid',
            pg_catalog.clock_timestamp(),
            pg_catalog.clock_timestamp(),
            true,
            'ACTIVE',
            true
        );
        INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
        VALUES (v_bot_account_id, v_handle);
        INSERT INTO mf_profile.person_profile (account_id, stage_name, bio, bio_public)
        VALUES (v_bot_account_id, v_display_name, v_description, true);
        INSERT INTO mf_community.bot_account (
            id, account_id, owner_id, bot_handle, display_name, description, token_sha256, scopes
        ) VALUES (
            v_bot_id, v_bot_account_id, v_caller, v_handle, v_display_name, v_description, p_token_sha256, v_scopes
        )
        RETURNING created_at INTO v_created_at;
    EXCEPTION
        WHEN unique_violation THEN
            RAISE EXCEPTION 'BOT_HANDLE_TAKEN' USING ERRCODE = '23505';
    END;
    RETURN pg_catalog.jsonb_build_object(
        'botId', v_bot_id,
        'accountId', v_bot_account_id,
        'ownerId', v_caller,
        'botHandle', v_handle,
        'displayName', v_display_name,
        'description', v_description,
        'scopes', pg_catalog.to_jsonb(v_scopes),
        'disabledAt', NULL,
        'createdAt', v_created_at
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.create_bot_account(p_owner_id uuid, p_bot_handle text, p_display_name text, p_description text, p_token_sha256 bytea, p_scopes text[]) FROM PUBLIC;

-- mf_community.deliver_scheduled_post(p_scheduled_id uuid)
CREATE OR REPLACE FUNCTION mf_community.deliver_scheduled_post(p_scheduled_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_sched mf_community.scheduled_post;
    v_acct_status text;
    v_archived_at timestamptz;
    v_body text;
    v_priority text;
    v_root_post_id uuid;
    v_reply_to_post_id uuid;
    v_burn_on_read boolean;
    v_burn_ttl integer;
    v_sent_post_id uuid;
    v_sent_seq bigint;
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_step interval;
    v_next_at timestamptz;
    v_next_id uuid;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_sched
    FROM mf_community.scheduled_post
    WHERE id = p_scheduled_id
    FOR UPDATE;
    IF v_sched.id IS NULL THEN
        RAISE EXCEPTION 'SCHEDULED_POST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_sched.status <> 'SCHEDULED' THEN
        RAISE EXCEPTION 'SCHEDULED_POST_NOT_PENDING' USING ERRCODE = 'P0001';
    END IF;
    SELECT a.lifecycle_status INTO v_acct_status
    FROM mf_identity.account a
    WHERE a.id = v_sched.owner_id;
    IF v_acct_status IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE = '42501';
    END IF;
    IF v_sched.channel_id IS NULL THEN
        RAISE EXCEPTION 'CHANNEL_REQUIRED' USING ERRCODE = '22023';
    END IF;
    SELECT wc.archived_at INTO v_archived_at
    FROM mf_community.workspace_channel wc
    WHERE wc.id = v_sched.channel_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'CHANNEL_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'CHANNEL_ARCHIVED' USING ERRCODE = 'P0001';
    END IF;
    IF NOT mf_community.is_channel_member(v_sched.channel_id, v_sched.owner_id) THEN
        RAISE EXCEPTION 'NOT_CHANNEL_MEMBER' USING ERRCODE = '42501';
    END IF;
    v_body := pg_catalog.btrim(coalesce(v_sched.payload->>'body', ''));
    IF pg_catalog.char_length(v_body) < 1 OR pg_catalog.char_length(v_body) > 16000 THEN
        RAISE EXCEPTION 'INVALID_BODY' USING ERRCODE = '22023';
    END IF;
    v_priority := coalesce(nullif(v_sched.payload->>'priority', ''), 'standard');
    IF v_priority NOT IN ('standard', 'important', 'urgent') THEN
        v_priority := 'standard';
    END IF;
    v_root_post_id := coalesce(
        nullif(v_sched.payload->>'rootPostId', '')::uuid,
        nullif(v_sched.payload->>'root_post_id', '')::uuid
    );
    v_reply_to_post_id := coalesce(
        nullif(v_sched.payload->>'replyToPostId', '')::uuid,
        nullif(v_sched.payload->>'reply_to_post_id', '')::uuid
    );
    v_burn_on_read := coalesce(
        (v_sched.payload->>'burnOnRead')::boolean,
        (v_sched.payload->>'burn_on_read')::boolean,
        false
    );
    v_burn_ttl := greatest(
        1,
        least(
            coalesce(
                (v_sched.payload->>'burnTtlSeconds')::integer,
                (v_sched.payload->>'burn_ttl_seconds')::integer,
                10
            ),
            300
        )
    );
    INSERT INTO mf_community.channel_post (
        channel_id, author_id, root_post_id, reply_to_post_id,
        body, priority, is_ephemeral, burn_on_read, burn_ttl_seconds
    ) VALUES (
        v_sched.channel_id, v_sched.owner_id, v_root_post_id, v_reply_to_post_id,
        v_body, v_priority, v_burn_on_read, v_burn_on_read, v_burn_ttl
    )
    RETURNING id, seq INTO v_sent_post_id, v_sent_seq;
    UPDATE mf_community.scheduled_post
    SET status = 'SENT',
        sent_post_id = v_sent_post_id,
        sent_at = v_now,
        lease_until = NULL,
        last_error = NULL,
        updated_at = v_now
    WHERE id = v_sched.id;
    IF v_sched.recurrence_rule IN ('daily', 'weekly', 'monthly') THEN
        v_step := CASE v_sched.recurrence_rule
            WHEN 'daily' THEN interval '1 day'
            WHEN 'weekly' THEN interval '1 week'
            ELSE interval '1 month'
        END;
        v_next_at := greatest(v_sched.scheduled_at, v_now) + v_step;
        WHILE v_next_at <= v_now LOOP
            v_next_at := v_next_at + v_step;
        END LOOP;
        INSERT INTO mf_community.scheduled_post (
            owner_id, channel_id, payload, scheduled_at, recurrence_rule, status
        ) VALUES (
            v_sched.owner_id, v_sched.channel_id, v_sched.payload, v_next_at, v_sched.recurrence_rule, 'SCHEDULED'
        )
        RETURNING id INTO v_next_id;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'scheduledPostId', v_sched.id,
        'sentPostId', v_sent_post_id,
        'seq', v_sent_seq,
        'channelId', v_sched.channel_id,
        'nextScheduledId', v_next_id,
        'nextScheduledAt', v_next_at
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.deliver_scheduled_post(p_scheduled_id uuid) FROM PUBLIC;

-- mf_community.exchange_oauth_pkce_code(p_client_id text, p_code_sha256 bytea, p_code_verifier text, p_redirect_uri text, p_token_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_community.exchange_oauth_pkce_code(p_client_id text, p_code_sha256 bytea, p_code_verifier text, p_redirect_uri text, p_token_sha256 bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_app mf_community.oauth_client_app;
    v_code mf_community.oauth_auth_code;
    v_consent mf_community.oauth_consent_grant;
    v_acct mf_identity.account;
    v_effective_scopes text[];
    v_expires_at timestamptz;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_code_sha256 IS NULL OR pg_catalog.octet_length(p_code_sha256) <> 32
       OR p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;
    SELECT * INTO v_app
    FROM mf_community.oauth_client_app app
    WHERE app.client_id = pg_catalog.btrim(coalesce(p_client_id, ''))
      AND app.enabled = true;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;
    SELECT * INTO v_code
    FROM mf_community.oauth_auth_code c
    WHERE c.code_sha256 = p_code_sha256
    FOR UPDATE;
    IF NOT FOUND
       OR v_code.client_app_id <> v_app.id
       OR v_code.consumed_at IS NOT NULL
       OR v_code.expires_at <= pg_catalog.clock_timestamp()
       OR v_code.redirect_uri IS DISTINCT FROM p_redirect_uri
       OR NOT (p_redirect_uri = ANY(v_app.redirect_uris))
       OR p_code_verifier IS NULL
       OR pg_catalog.char_length(p_code_verifier) < 43
       OR pg_catalog.char_length(p_code_verifier) > 128
       OR NOT mf_identity.verify_pkce_s256(p_code_verifier, v_code.code_challenge) THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;
    SELECT * INTO v_acct
    FROM mf_identity.account a
    WHERE a.id = v_code.account_id
    FOR UPDATE;
    IF NOT FOUND OR v_acct.lifecycle_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;
    SELECT * INTO v_consent
    FROM mf_community.oauth_consent_grant g
    WHERE g.client_app_id = v_app.id
      AND g.account_id = v_code.account_id
      AND g.revoked_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;
    SELECT pg_catalog.array_agg(s ORDER BY ord)
    INTO v_effective_scopes
    FROM pg_catalog.unnest(v_code.scopes) WITH ORDINALITY AS t(s, ord)
    WHERE s = ANY(v_consent.granted_scopes)
      AND s = ANY(v_app.scopes);
    IF v_effective_scopes IS NULL OR pg_catalog.cardinality(v_effective_scopes) < 1 THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;
    UPDATE mf_community.oauth_auth_code
    SET consumed_at = pg_catalog.clock_timestamp()
    WHERE id = v_code.id;
    v_expires_at := pg_catalog.clock_timestamp() + interval '1 hour';
    INSERT INTO mf_community.oauth_access_token (
        client_app_id, account_id, token_sha256, scopes, expires_at
    ) VALUES (
        v_app.id, v_code.account_id, p_token_sha256, v_effective_scopes, v_expires_at
    );
    RETURN pg_catalog.jsonb_build_object(
        'accountId', v_code.account_id,
        'clientId', v_app.client_id,
        'clientAppId', v_app.id,
        'scopes', pg_catalog.to_jsonb(v_effective_scopes),
        'expiresAt', v_expires_at
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.exchange_oauth_pkce_code(p_client_id text, p_code_sha256 bytea, p_code_verifier text, p_redirect_uri text, p_token_sha256 bytea) FROM PUBLIC;

-- mf_community.fail_scheduled_post(p_scheduled_id uuid, p_error text, p_retry_seconds integer)
CREATE OR REPLACE FUNCTION mf_community.fail_scheduled_post(p_scheduled_id uuid, p_error text, p_retry_seconds integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_sched mf_community.scheduled_post;
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_next_status text;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_sched
    FROM mf_community.scheduled_post
    WHERE id = p_scheduled_id
    FOR UPDATE;
    IF v_sched.id IS NULL OR v_sched.status <> 'SCHEDULED' THEN
        RETURN pg_catalog.jsonb_build_object(
            'id', p_scheduled_id,
            'status', COALESCE(v_sched.status, 'MISSING')
        );
    END IF;
    IF p_retry_seconds IS NULL OR p_retry_seconds <= 0 OR v_sched.attempts >= 5 THEN
        v_next_status := 'FAILED';
        UPDATE mf_community.scheduled_post
        SET status = 'FAILED',
            lease_until = NULL,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 200),
            updated_at = v_now
        WHERE id = p_scheduled_id;
    ELSE
        v_next_status := 'SCHEDULED';
        UPDATE mf_community.scheduled_post
        SET status = 'SCHEDULED',
            scheduled_at = v_now + pg_catalog.make_interval(secs => p_retry_seconds),
            lease_until = NULL,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 200),
            updated_at = v_now
        WHERE id = p_scheduled_id;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'id', p_scheduled_id,
        'status', v_next_status
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.fail_scheduled_post(p_scheduled_id uuid, p_error text, p_retry_seconds integer) FROM PUBLIC;

-- mf_community.get_slash_command_signing_material(p_command_id uuid)
CREATE OR REPLACE FUNCTION mf_community.get_slash_command_signing_material(p_command_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_cmd mf_community.slash_command;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_command_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_cmd
    FROM mf_community.slash_command sc
    WHERE sc.id = p_command_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    IF v_cmd.owner_id IS DISTINCT FROM v_caller THEN
        IF NOT (
            (v_cmd.channel_id IS NULL AND v_cmd.subcommunity_id IS NULL)
            OR (v_cmd.channel_id IS NOT NULL AND mf_community.is_channel_member(v_cmd.channel_id, v_caller))
            OR (
                v_cmd.subcommunity_id IS NOT NULL
                AND (
                    mf_community.is_subcommunity_member(v_cmd.subcommunity_id, v_caller)
                    OR EXISTS (
                        SELECT 1 FROM mf_community.subcommunity sc
                        WHERE sc.id = v_cmd.subcommunity_id AND sc.owner_id = v_caller
                    )
                )
            )
        ) THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'id', v_cmd.id,
        'ownerId', v_cmd.owner_id,
        'channelId', v_cmd.channel_id,
        'subcommunityId', v_cmd.subcommunity_id,
        'triggerWord', v_cmd.trigger_word,
        'displayName', v_cmd.display_name,
        'targetUrl', v_cmd.target_url,
        'enabled', v_cmd.enabled,
        'hmacSecretEnvelope', v_cmd.hmac_secret_envelope,
        'hmacSecretSha256Hex', pg_catalog.encode(v_cmd.hmac_secret_sha256, 'hex'),
        'tokenSha256Hex', pg_catalog.encode(v_cmd.token_sha256, 'hex')
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.get_slash_command_signing_material(p_command_id uuid) FROM PUBLIC;

-- mf_community.revoke_oauth_consent_and_tokens(p_client_app_id uuid)
CREATE OR REPLACE FUNCTION mf_community.revoke_oauth_consent_and_tokens(p_client_app_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_consent_cnt integer := 0;
    v_token_cnt integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_community.oauth_consent_grant
    SET revoked_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    WHERE client_app_id = p_client_app_id
      AND account_id = v_caller
      AND revoked_at IS NULL;
    GET DIAGNOSTICS v_consent_cnt = ROW_COUNT;
    UPDATE mf_community.oauth_access_token
    SET revoked_at = pg_catalog.clock_timestamp()
    WHERE client_app_id = p_client_app_id
      AND account_id = v_caller
      AND revoked_at IS NULL;
    GET DIAGNOSTICS v_token_cnt = ROW_COUNT;
    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'clientAppId', p_client_app_id,
        'revokedConsentCount', v_consent_cnt,
        'revokedTokenCount', v_token_cnt
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.revoke_oauth_consent_and_tokens(p_client_app_id uuid) FROM PUBLIC;

-- mf_community.sweep_expired_burn_posts()
CREATE OR REPLACE FUNCTION mf_community.sweep_expired_burn_posts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_post mf_community.channel_post;
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_count integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    FOR v_post IN
        SELECT *
        FROM mf_community.channel_post
        WHERE (burn_on_read = true OR is_ephemeral = true)
          AND burned_at IS NULL
          AND burn_expires_at IS NOT NULL
          AND burn_expires_at <= v_now
        ORDER BY burn_expires_at ASC
        LIMIT 200
        FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE mf_community.channel_post
        SET body = '[BURNED]',
            burned_at = v_now,
            updated_at = v_now
        WHERE id = v_post.id;
        INSERT INTO mf_community.burn_audit_event (post_id, actor_id, action, occurred_at)
        VALUES (v_post.id, coalesce(v_post.revealed_by, v_post.author_id), 'BURNED', v_now);
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION mf_community.sweep_expired_burn_posts() FROM PUBLIC;

-- mf_community.sweep_expired_polls()
CREATE OR REPLACE FUNCTION mf_community.sweep_expired_polls()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_count integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    WITH due AS (
        SELECT cp.id
        FROM mf_community.creative_poll cp
        WHERE cp.closed_at IS NULL
          AND cp.closes_at IS NOT NULL
          AND cp.closes_at <= v_now
        ORDER BY cp.closes_at ASC
        FOR UPDATE SKIP LOCKED
    )
    UPDATE mf_community.creative_poll cp
    SET closed_at = v_now
    FROM due
    WHERE cp.id = due.id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION mf_community.sweep_expired_polls() FROM PUBLIC;

-- mf_community.verify_bot_token(p_token_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_community.verify_bot_token(p_token_sha256 bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_row record;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RETURN NULL;
    END IF;
    SELECT b.id AS bot_id, b.account_id, b.owner_id, b.bot_handle, b.display_name, b.scopes
    INTO v_row
    FROM mf_community.bot_account b
    JOIN mf_identity.account a ON a.id = b.account_id
    WHERE b.token_sha256 = p_token_sha256
      AND b.disabled_at IS NULL
      AND a.lifecycle_status = 'ACTIVE'
      AND a.is_bot = true;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'botId', v_row.bot_id,
        'accountId', v_row.account_id,
        'ownerId', v_row.owner_id,
        'botHandle', v_row.bot_handle,
        'displayName', v_row.display_name,
        'scopes', pg_catalog.to_jsonb(v_row.scopes)
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.verify_bot_token(p_token_sha256 bytea) FROM PUBLIC;

-- mf_community.verify_oauth_access_token(p_token_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_community.verify_oauth_access_token(p_token_sha256 bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_row record;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RETURN NULL;
    END IF;
    SELECT t.account_id, t.client_app_id, a.client_id, t.scopes, t.expires_at
    INTO v_row
    FROM mf_community.oauth_access_token t
    JOIN mf_community.oauth_client_app a ON a.id = t.client_app_id
    JOIN mf_community.oauth_consent_grant g ON g.client_app_id = t.client_app_id AND g.account_id = t.account_id
    JOIN mf_identity.account acct ON acct.id = t.account_id
    WHERE t.token_sha256 = p_token_sha256
      AND t.revoked_at IS NULL
      AND t.expires_at > pg_catalog.clock_timestamp()
      AND a.enabled = true
      AND g.revoked_at IS NULL
      AND acct.lifecycle_status = 'ACTIVE';
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'accountId', v_row.account_id,
        'clientAppId', v_row.client_app_id,
        'clientId', v_row.client_id,
        'scopes', pg_catalog.to_jsonb(v_row.scopes),
        'expiresAt', v_row.expires_at
    );
END $function$;
REVOKE ALL ON FUNCTION mf_community.verify_oauth_access_token(p_token_sha256 bytea) FROM PUBLIC;

-- mf_engagements.require_active_actor(p_bearer bytea)
CREATE OR REPLACE FUNCTION mf_engagements.require_active_actor(p_bearer bytea)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' OR p_bearer IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = p_bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END $function$;
REVOKE ALL ON FUNCTION mf_engagements.require_active_actor(p_bearer bytea) FROM PUBLIC;

-- mf_events.claim_next_podcast_ingest()
CREATE OR REPLACE FUNCTION mf_events.claim_next_podcast_ingest()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_show mf_events.podcast_show;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_show
    FROM mf_events.podcast_show ps
    WHERE ps.last_ingest_status = 'QUEUED'
    ORDER BY ps.ingest_requested_at ASC NULLS LAST, ps.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    UPDATE mf_events.podcast_show
    SET last_ingest_status = 'RUNNING',
        last_ingest_error = NULL,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = v_show.id;
    RETURN pg_catalog.jsonb_build_object(
        'id', v_show.id,
        'ownerId', v_show.owner_id,
        'slug', v_show.slug,
        'title', v_show.title,
        'feedUrl', v_show.feed_url
    );
END $function$;
REVOKE ALL ON FUNCTION mf_events.claim_next_podcast_ingest() FROM PUBLIC;

-- mf_events.complete_podcast_ingest(p_show_id uuid, p_status text, p_error text, p_episodes jsonb)
CREATE OR REPLACE FUNCTION mf_events.complete_podcast_ingest(p_show_id uuid, p_status text, p_error text DEFAULT NULL::text, p_episodes jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_show mf_events.podcast_show;
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, '')));
    v_ep jsonb;
    v_guid text;
    v_title text;
    v_audio_url text;
    v_desc text;
    v_website_url text;
    v_mime_type text;
    v_duration integer;
    v_byte_size bigint;
    v_ep_num integer;
    v_pub_at timestamptz;
    v_existing_id uuid;
    v_inserted integer := 0;
    v_deduped integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_show_id IS NULL OR v_status NOT IN ('SUCCEEDED', 'FAILED', 'BLOCKED_SSRF') THEN
        RAISE EXCEPTION 'INVALID_INGEST_STATUS' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_show
    FROM mf_events.podcast_show ps
    WHERE ps.id = p_show_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'SHOW_NOT_FOUND');
    END IF;
    IF v_status = 'SUCCEEDED' AND p_episodes IS NOT NULL AND pg_catalog.jsonb_typeof(p_episodes) = 'array' THEN
        FOR v_ep IN SELECT value FROM pg_catalog.jsonb_array_elements(p_episodes) LOOP
            v_guid := pg_catalog.btrim(coalesce(v_ep->>'guid', ''));
            v_title := pg_catalog.btrim(coalesce(v_ep->>'title', ''));
            v_audio_url := pg_catalog.btrim(coalesce(v_ep->>'audioUrl', v_ep->>'audio_url', ''));
            IF v_guid = '' OR pg_catalog.char_length(v_title) < 2 OR v_audio_url = '' THEN
                CONTINUE;
            END IF;
            v_title := pg_catalog.left(v_title, 200);
            v_desc := coalesce(v_ep->>'description', '');
            v_website_url := nullif(pg_catalog.btrim(coalesce(v_ep->>'websiteUrl', v_ep->>'website_url', '')), '');
            v_mime_type := coalesce(nullif(pg_catalog.btrim(coalesce(v_ep->>'mimeType', v_ep->>'mime_type', '')), ''), 'audio/mpeg');
            v_duration := nullif(v_ep->>'durationSeconds', '')::integer;
            IF v_duration IS NOT NULL AND v_duration <= 0 THEN
                v_duration := NULL;
            END IF;
            v_byte_size := nullif(v_ep->>'byteSize', '')::bigint;
            IF v_byte_size IS NOT NULL AND v_byte_size <= 0 THEN
                v_byte_size := NULL;
            END IF;
            v_ep_num := nullif(v_ep->>'episodeNumber', '')::integer;
            IF v_ep_num IS NOT NULL AND v_ep_num < 0 THEN
                v_ep_num := NULL;
            END IF;
            v_pub_at := coalesce(nullif(v_ep->>'publishedAt', '')::timestamptz, pg_catalog.clock_timestamp());
            SELECT pe.id INTO v_existing_id
            FROM mf_events.podcast_episode pe
            WHERE pe.show_id = p_show_id
              AND (
                  pe.guid = v_guid
                  OR pe.audio_url = v_audio_url
                  OR pg_catalog.lower(pg_catalog.btrim(pe.title)) = pg_catalog.lower(v_title)
              )
            ORDER BY pe.created_at ASC, pe.id ASC
            LIMIT 1;
            IF v_existing_id IS NOT NULL THEN
                UPDATE mf_events.podcast_episode
                SET description = CASE WHEN pg_catalog.btrim(v_desc) <> '' THEN v_desc ELSE description END,
                    website_url = coalesce(v_website_url, website_url),
                    mime_type = v_mime_type,
                    duration_seconds = coalesce(v_duration, duration_seconds),
                    byte_size = coalesce(v_byte_size, byte_size),
                    episode_number = coalesce(v_ep_num, episode_number)
                WHERE id = v_existing_id;
                v_deduped := v_deduped + 1;
            ELSE
                INSERT INTO mf_events.podcast_episode (
                    show_id, guid, title, audio_url, duration_seconds, published_at,
                    description, website_url, mime_type, byte_size, episode_number
                ) VALUES (
                    p_show_id, v_guid, v_title, v_audio_url, v_duration, v_pub_at,
                    v_desc, v_website_url, v_mime_type, v_byte_size, v_ep_num
                );
                v_inserted := v_inserted + 1;
            END IF;
        END LOOP;
    END IF;
    UPDATE mf_events.podcast_show
    SET last_ingest_status = v_status,
        last_ingest_error = CASE WHEN v_status = 'SUCCEEDED' THEN NULL ELSE pg_catalog.left(p_error, 500) END,
        last_ingested_at = CASE WHEN v_status = 'SUCCEEDED' THEN pg_catalog.clock_timestamp() ELSE last_ingested_at END,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_show_id;
    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'showId', p_show_id,
        'status', v_status,
        'insertedCount', v_inserted,
        'deduplicatedCount', v_deduped
    );
END $function$;
REVOKE ALL ON FUNCTION mf_events.complete_podcast_ingest(p_show_id uuid, p_status text, p_error text, p_episodes jsonb) FROM PUBLIC;

-- mf_events.rsvp_event(p_bearer bytea, p_event_id uuid)
CREATE OR REPLACE FUNCTION mf_events.rsvp_event(p_bearer bytea, p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid;
  ev mf_events.community_event%ROWTYPE;
  confirmed_count integer;
  next_status text;
  rec_id uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  actor := mf_engagements.require_active_actor(p_bearer);
  PERFORM pg_advisory_xact_lock(hashtextextended(p_event_id::text, 95001));
  SELECT * INTO ev FROM mf_events.community_event WHERE id = p_event_id AND status = 'PUBLISHED';
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_FOUND'; END IF;
  SELECT count(*)::int INTO confirmed_count FROM mf_events.event_rsvp WHERE event_id = p_event_id AND status = 'CONFIRMED';
  next_status := CASE WHEN confirmed_count < ev.capacity THEN 'CONFIRMED' ELSE 'WAITLISTED' END;
  INSERT INTO mf_events.event_rsvp(event_id, account_id, status) VALUES (p_event_id, actor, next_status)
  ON CONFLICT (event_id, account_id) DO UPDATE SET status = EXCLUDED.status
  RETURNING id INTO rec_id;
  RETURN jsonb_build_object(
    'id', rec_id, 'eventId', p_event_id, 'status', next_status,
    'meetingUrl', CASE WHEN next_status = 'CONFIRMED' THEN ev.meeting_url ELSE NULL END,
    'venueDetails', CASE WHEN next_status = 'CONFIRMED' THEN ev.venue_private_until_rsvp ELSE NULL END
  );
END $function$;
REVOKE ALL ON FUNCTION mf_events.rsvp_event(p_bearer bytea, p_event_id uuid) FROM PUBLIC;

-- mf_events.run_scheduled_catalog_ingest(p_force boolean)
CREATE OR REPLACE FUNCTION mf_events.run_scheduled_catalog_ingest(p_force boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_gate record;
    v_checked integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user NOT IN ('mf_processor', 'postgres') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF NOT coalesce(p_force, false)
       AND EXISTS (
           SELECT 1 FROM mf_events.catalog_ingest_run r
           WHERE r.ran_at > pg_catalog.clock_timestamp() - interval '1 hour'
       ) THEN
        RETURN pg_catalog.jsonb_build_object(
            'status', 'THROTTLED_HOURLY',
            'sourcesChecked', 0
        );
    END IF;
    FOR v_gate IN
        SELECT lsg.source_key, lsg.enabled
        FROM mf_events.licensed_source_gate lsg
        ORDER BY lsg.source_key
    LOOP
        IF coalesce(v_gate.enabled, false) = false THEN
            PERFORM mf_events.attempt_catalog_ingest(v_gate.source_key);
            v_checked := v_checked + 1;
        ELSE
            RAISE EXCEPTION 'LIVE_INGEST_NOT_AUTHORIZED' USING ERRCODE = '42501';
        END IF;
    END LOOP;
    RETURN pg_catalog.jsonb_build_object(
        'status', 'SKIPPED_LICENSE_DISABLED',
        'sourcesChecked', v_checked
    );
END $function$;
REVOKE ALL ON FUNCTION mf_events.run_scheduled_catalog_ingest(p_force boolean) FROM PUBLIC;

-- mf_governance.apply_deletion_tombstones()
CREATE OR REPLACE FUNCTION mf_governance.apply_deletion_tombstones()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_count integer := 0;
BEGIN
  IF NOT mf_meta.is_release_database() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  WITH purged AS (
    UPDATE mf_identity.account a
    SET lifecycle_status = 'TRUST_SUSPENDED'
    FROM mf_governance.deletion_tombstone t
    WHERE t.subject_type = 'ACCOUNT' AND a.id = t.subject_id AND a.lifecycle_status <> 'TRUST_SUSPENDED'
    RETURNING a.id
  )
  SELECT count(*)::int INTO v_count FROM purged;
  UPDATE mf_identity.session s SET revoked_at = clock_timestamp()
  FROM mf_governance.deletion_tombstone t
  WHERE t.subject_type = 'ACCOUNT' AND s.account_id = t.subject_id AND s.revoked_at IS NULL;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION mf_governance.apply_deletion_tombstones() FROM PUBLIC;

-- mf_governance.check_beta_gate(p_build_sha text)
CREATE OR REPLACE FUNCTION mf_governance.check_beta_gate(p_build_sha text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_gate mf_governance.release_gate;
  v_cnt integer := 0;
  v_open boolean := false;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_gate FROM mf_governance.release_gate WHERE build_sha = btrim(p_build_sha);
  IF v_gate.build_sha IS NOT NULL THEN
    SELECT count(*)::int INTO v_cnt FROM mf_governance.release_approval WHERE build_sha = v_gate.build_sha;
    v_open := v_gate.enrollment_enabled AND v_cnt >= v_gate.required_approvals;
  END IF;
  RETURN jsonb_build_object(
    'buildSha', btrim(p_build_sha),
    'enrollmentOpen', v_open,
    'approvals', v_cnt,
    'requiredApprovals', coalesce(v_gate.required_approvals, 2),
    'reason', CASE WHEN v_open THEN 'APPROVED' ELSE 'BETA_GATE_CLOSED' END
  );
END $function$;
REVOKE ALL ON FUNCTION mf_governance.check_beta_gate(p_build_sha text) FROM PUBLIC;

-- mf_governance.claim_next_compliance_job()
CREATE OR REPLACE FUNCTION mf_governance.claim_next_compliance_job()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_job mf_governance.compliance_export_job;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_job
    FROM mf_governance.compliance_export_job j
    WHERE (
            j.status = 'QUEUED'
            OR (j.status = 'RUNNING' AND j.lease_until IS NOT NULL AND j.lease_until < pg_catalog.clock_timestamp())
          )
      AND j.attempts < 3
    ORDER BY j.created_at ASC
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    UPDATE mf_governance.compliance_export_job
    SET status = 'RUNNING',
        lease_until = pg_catalog.clock_timestamp() + interval '60 seconds'
    WHERE id = v_job.id
    RETURNING * INTO v_job;
    RETURN pg_catalog.jsonb_build_object(
        'id', v_job.id,
        'requestedBy', v_job.requested_by,
        'scope', v_job.scope,
        'format', v_job.format,
        'dateFrom', v_job.date_from,
        'dateTo', v_job.date_to,
        'keywords', v_job.keywords,
        'attempts', v_job.attempts,
        'createdAt', v_job.created_at
    );
END $function$;
REVOKE ALL ON FUNCTION mf_governance.claim_next_compliance_job() FROM PUBLIC;

-- mf_governance.collect_compliance_export_data(p_job_id uuid)
CREATE OR REPLACE FUNCTION mf_governance.collect_compliance_export_data(p_job_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_job mf_governance.compliance_export_job;
    v_retention_days integer;
    v_retention_cutoff timestamptz;
    v_from timestamptz;
    v_to timestamptz;
    v_kw text;
    v_rows jsonb := '[]'::jsonb;
    v_tombstone_excluded integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_job_id IS NULL THEN
        RAISE EXCEPTION 'COMPLIANCE_JOB_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_job
    FROM mf_governance.compliance_export_job j
    WHERE j.id = p_job_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'COMPLIANCE_JOB_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    SELECT p.retention_days INTO v_retention_days
    FROM mf_governance.data_retention_policy p
    WHERE p.enabled = true
      AND (
          (v_job.scope = 'moderation_report' AND p.scope_type = 'moderation' AND p.scope_id IS NULL)
          OR (p.scope_type = 'global' AND p.scope_id IS NULL)
      )
    ORDER BY CASE WHEN p.scope_type = 'moderation' THEN 0 ELSE 1 END
    LIMIT 1;
    v_retention_days := coalesce(v_retention_days, 365);
    v_retention_cutoff := pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => v_retention_days);
    v_from := CASE
        WHEN v_job.date_from IS NOT NULL AND v_job.date_from > v_retention_cutoff THEN v_job.date_from
        ELSE v_retention_cutoff
    END;
    v_to := coalesce(v_job.date_to, pg_catalog.clock_timestamp() + interval '1 day');
    v_kw := pg_catalog.lower(pg_catalog.btrim(coalesce(v_job.keywords, '')));
    SELECT count(*)::integer INTO v_tombstone_excluded
    FROM mf_governance.deletion_tombstone dt
    WHERE dt.subject_type = 'ACCOUNT';
    IF v_job.scope = 'account_archive' THEN
        SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY ts DESC), '[]'::jsonb)
        INTO v_rows
        FROM (
            SELECT
                fp.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'feed_post',
                    'id', fp.id,
                    'authorId', fp.author_id,
                    'title', fp.title,
                    'body', fp.body,
                    'status', fp.visibility,
                    'createdAt', fp.created_at
                ) AS item
            FROM mf_community.feed_post fp
            WHERE fp.author_id = v_job.requested_by
              AND fp.deleted_at IS NULL
              AND fp.created_at >= v_from AND fp.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = fp.author_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(fp.title || ' ' || fp.body), v_kw) > 0)
            UNION ALL
            SELECT
                a.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'article',
                    'id', a.id,
                    'authorId', a.author_id,
                    'title', a.title,
                    'body', a.summary,
                    'status', a.status,
                    'createdAt', a.created_at
                ) AS item
            FROM mf_community.article a
            WHERE a.author_id = v_job.requested_by
              AND a.created_at >= v_from AND a.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = a.author_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(a.title || ' ' || a.summary), v_kw) > 0)
            UNION ALL
            SELECT
                cf.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'content_flag',
                    'id', cf.id,
                    'authorId', cf.reporter_id,
                    'title', cf.reason,
                    'body', cf.comment,
                    'status', cf.status,
                    'createdAt', cf.created_at
                ) AS item
            FROM mf_governance.content_flag cf
            WHERE cf.reporter_id = v_job.requested_by
              AND cf.created_at >= v_from AND cf.created_at <= v_to
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(cf.reason || ' ' || cf.comment), v_kw) > 0)
            UNION ALL
            SELECT
                aw.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'account_warning',
                    'id', aw.id,
                    'authorId', aw.account_id,
                    'title', aw.severity,
                    'body', aw.reason,
                    'status', aw.status,
                    'createdAt', aw.created_at
                ) AS item
            FROM mf_governance.account_warning aw
            WHERE aw.account_id = v_job.requested_by
              AND aw.created_at >= v_from AND aw.created_at <= v_to
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(aw.severity || ' ' || aw.reason), v_kw) > 0)
        ) sub;
    ELSIF v_job.scope = 'audit_csv' THEN
        SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY ts DESC), '[]'::jsonb)
        INTO v_rows
        FROM (
            SELECT
                ae.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'audit_event',
                    'id', ae.id,
                    'seq', ae.seq,
                    'actorId', ae.actor_id,
                    'scope', ae.scope,
                    'action', ae.action,
                    'result', ae.result,
                    'reason', ae.reason,
                    'createdAt', ae.created_at
                ) AS item
            FROM mf_platform.audit_event ae
            WHERE ae.created_at >= v_from AND ae.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id::text = ae.actor_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(ae.scope || ' ' || ae.action || ' ' || ae.reason), v_kw) > 0)
            ORDER BY ae.seq DESC
            LIMIT 5000
        ) sub;
    ELSE
        -- moderation_report
        SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY ts DESC), '[]'::jsonb)
        INTO v_rows
        FROM (
            SELECT
                cf.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'content_flag',
                    'id', cf.id,
                    'targetType', cf.target_type,
                    'targetId', cf.target_id,
                    'reason', cf.reason,
                    'status', cf.status,
                    'classifierLabel', cf.classifier_label,
                    'createdAt', cf.created_at
                ) AS item
            FROM mf_governance.content_flag cf
            WHERE cf.created_at >= v_from AND cf.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = cf.reporter_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(cf.reason || ' ' || cf.comment || ' ' || cf.decision_note), v_kw) > 0)
            UNION ALL
            SELECT
                aw.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'account_warning',
                    'id', aw.id,
                    'targetType', 'ACCOUNT',
                    'targetId', aw.account_id,
                    'reason', aw.reason,
                    'status', aw.status,
                    'severity', aw.severity,
                    'createdAt', aw.created_at
                ) AS item
            FROM mf_governance.account_warning aw
            WHERE aw.created_at >= v_from AND aw.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = aw.account_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(aw.severity || ' ' || aw.reason), v_kw) > 0)
            UNION ALL
            SELECT
                ma.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'moderation_action',
                    'id', ma.id,
                    'targetType', ma.target_type,
                    'targetId', ma.target_id,
                    'reason', ma.reason,
                    'status', ma.action,
                    'createdAt', ma.created_at
                ) AS item
            FROM mf_governance.moderation_action ma
            WHERE ma.created_at >= v_from AND ma.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT'
                    AND (dt.subject_id = ma.actor_id OR (ma.target_type = 'PROFILE' AND dt.subject_id = ma.target_id))
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(ma.action || ' ' || ma.reason), v_kw) > 0)
            UNION ALL
            SELECT
                db.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'domain_block',
                    'id', NULL,
                    'targetType', 'DOMAIN',
                    'targetId', db.domain,
                    'reason', db.reason,
                    'status', db.severity,
                    'createdAt', db.created_at
                ) AS item
            FROM mf_governance.domain_block db
            WHERE db.created_at >= v_from AND db.created_at <= v_to
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(db.domain || ' ' || db.reason), v_kw) > 0)
            UNION ALL
            SELECT
                ae.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'audit_event',
                    'id', ae.id,
                    'targetType', ae.scope,
                    'targetId', ae.actor_id,
                    'reason', ae.action || ': ' || ae.reason,
                    'status', ae.result,
                    'createdAt', ae.created_at
                ) AS item
            FROM mf_platform.audit_event ae
            WHERE ae.scope IN ('governance', 'moderation', 'compliance')
              AND ae.created_at >= v_from AND ae.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id::text = ae.actor_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(ae.action || ' ' || ae.reason), v_kw) > 0)
        ) sub;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'jobId', v_job.id,
        'scope', v_job.scope,
        'format', v_job.format,
        'retentionDaysApplied', v_retention_days,
        'effectiveFrom', v_from,
        'effectiveTo', v_to,
        'tombstoneAccountCount', v_tombstone_excluded,
        'rows', coalesce(v_rows, '[]'::jsonb)
    );
END $function$;
REVOKE ALL ON FUNCTION mf_governance.collect_compliance_export_data(p_job_id uuid) FROM PUBLIC;

-- mf_governance.complete_compliance_job(p_job_id uuid, p_status text, p_row_count integer, p_retention_days integer, p_artifact_text text, p_artifact_sha256 text, p_error text)
CREATE OR REPLACE FUNCTION mf_governance.complete_compliance_job(p_job_id uuid, p_status text, p_row_count integer, p_retention_days integer, p_artifact_text text, p_artifact_sha256 text, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_job mf_governance.compliance_export_job;
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, '')));
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_job_id IS NULL OR v_status NOT IN ('READY', 'FAILED', 'EXPIRED') THEN
        RETURN false;
    END IF;
    SELECT * INTO v_job
    FROM mf_governance.compliance_export_job j
    WHERE j.id = p_job_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    UPDATE mf_governance.compliance_export_job
    SET status = v_status,
        row_count = coalesce(p_row_count, 0),
        retention_days_applied = p_retention_days,
        artifact_text = CASE WHEN v_status = 'READY' THEN p_artifact_text ELSE NULL END,
        artifact_sha256 = CASE WHEN v_status = 'READY' THEN p_artifact_sha256 ELSE NULL END,
        attempts = attempts + 1,
        lease_until = NULL,
        last_error = pg_catalog.left(p_error, 500),
        completed_at = pg_catalog.clock_timestamp(),
        expires_at = CASE WHEN v_status = 'READY' THEN pg_catalog.clock_timestamp() + interval '7 days' ELSE expires_at END
    WHERE id = p_job_id;
    RETURN true;
END $function$;
REVOKE ALL ON FUNCTION mf_governance.complete_compliance_job(p_job_id uuid, p_status text, p_row_count integer, p_retention_days integer, p_artifact_text text, p_artifact_sha256 text, p_error text) FROM PUBLIC;

-- mf_governance.file_whistleblower_report(p_receipt_hash text, p_reporter uuid, p_accused uuid, p_project uuid, p_category text, p_summary text)
CREATE OR REPLACE FUNCTION mf_governance.file_whistleblower_report(p_receipt_hash text, p_reporter uuid, p_accused uuid, p_project uuid, p_category text, p_summary text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_owner uuid := NULL;
  v_excluded uuid[] := ARRAY[]::uuid[];
  v_id uuid := gen_random_uuid();
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project;
  END IF;
  IF p_accused IS NOT NULL THEN v_excluded := array_append(v_excluded, p_accused); END IF;
  IF v_owner IS NOT NULL AND NOT (v_owner = ANY(v_excluded)) THEN v_excluded := array_append(v_excluded, v_owner); END IF;
  INSERT INTO mf_governance.whistleblower_report(id, receipt_hash, reporter_id, accused_account_id, project_id, category, summary, conflict_excluded_ids)
  VALUES (v_id, p_receipt_hash, p_reporter, p_accused, p_project, p_category, btrim(p_summary), v_excluded);
  PERFORM mf_engagements.append_audit(coalesce(p_reporter::text, 'anonymous'), 'whistleblower', 'report.filed', 'ALLOW', 'id=' || v_id::text || ' cat=' || p_category);
  RETURN jsonb_build_object('reportId', v_id, 'status', 'OPEN');
END $function$;
REVOKE ALL ON FUNCTION mf_governance.file_whistleblower_report(p_receipt_hash text, p_reporter uuid, p_accused uuid, p_project uuid, p_category text, p_summary text) FROM PUBLIC;

-- mf_governance.log_privileged_deny(p_actor text, p_reason text)
CREATE OR REPLACE FUNCTION mf_governance.log_privileged_deny(p_actor text, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN mf_engagements.append_audit(p_actor, 'privileged_web', 'admin.access', 'DENY', left(p_reason, 200));
END $function$;
REVOKE ALL ON FUNCTION mf_governance.log_privileged_deny(p_actor text, p_reason text) FROM PUBLIC;

-- mf_governance.lookup_whistleblower_receipt(p_receipt_hash text)
CREATE OR REPLACE FUNCTION mf_governance.lookup_whistleblower_receipt(p_receipt_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_row record;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT id, category, status, resolution_note, created_at, updated_at INTO v_row
  FROM mf_governance.whistleblower_report WHERE receipt_hash = p_receipt_hash;
  IF v_row.id IS NULL THEN RETURN jsonb_build_object('found', false); END IF;
  RETURN jsonb_build_object('found', true, 'id', v_row.id, 'category', v_row.category,
    'status', v_row.status, 'resolutionNote', v_row.resolution_note, 'createdAt', v_row.created_at);
END $function$;
REVOKE ALL ON FUNCTION mf_governance.lookup_whistleblower_receipt(p_receipt_hash text) FROM PUBLIC;

-- mf_hiring.accept_notification_request(p_request_id uuid)
CREATE OR REPLACE FUNCTION mf_hiring.accept_notification_request(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_req mf_hiring.notification_request;
    v_item jsonb;
    v_flushed integer := 0;
    v_ins uuid;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_request_id IS NULL THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_req
    FROM mf_hiring.notification_request nr
    WHERE nr.id = p_request_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_req.account_id IS DISTINCT FROM v_caller THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_hiring.notification_request
    SET status = 'ACCEPTED',
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_request_id;
    FOR v_item IN SELECT elem FROM pg_catalog.jsonb_array_elements(coalesce(v_req.buffered_items, '[]'::jsonb)) AS elem LOOP
        v_ins := NULL;
        INSERT INTO mf_hiring.notification_inbox (
            recipient_id, actor_id, source_kind, event_type, title, summary, resource_ref, idempotency_key
        ) VALUES (
            v_req.account_id,
            coalesce(nullif(v_item->>'actorId', '')::uuid, v_req.sender_id),
            coalesce(nullif(v_item->>'sourceKind', ''), 'SOCIAL'),
            coalesce(nullif(v_item->>'eventType', ''), v_req.latest_event_type),
            pg_catalog.left(coalesce(nullif(v_item->>'title', ''), v_req.latest_title, 'Notification'), 160),
            pg_catalog.left(coalesce(v_item->>'summary', v_req.latest_summary, ''), 400),
            pg_catalog.left(coalesce(v_item->>'resourceRef', v_req.latest_resource_ref, ''), 300),
            coalesce(nullif(v_item->>'idempotencyKey', ''), 'req-accept:' || p_request_id::text || ':' || v_flushed::text)
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id INTO v_ins;
        IF v_ins IS NOT NULL THEN
            v_flushed := v_flushed + 1;
        END IF;
    END LOOP;
    RETURN pg_catalog.jsonb_build_object(
        'id', p_request_id,
        'status', 'ACCEPTED',
        'flushedCount', v_flushed
    );
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.accept_notification_request(p_request_id uuid) FROM PUBLIC;

-- mf_hiring.bind_application_plan(p_app uuid, p_expected integer, p_version integer, p_notice text)
CREATE OR REPLACE FUNCTION mf_hiring.bind_application_plan(p_app uuid, p_expected integer, p_version integer, p_notice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE a mf_hiring.application; actor uuid:=nullif(current_setting('manfund.account_id',true),'')::uuid; current_revision integer; chosen mf_hiring.opening_plan; result jsonb;
BEGIN
 IF session_user<>'mf_auth' OR NOT mf_meta.is_release_database() OR actor IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_app::text,87031));
 SELECT * INTO a FROM mf_hiring.application WHERE id=p_app FOR UPDATE;
 IF a.id IS NULL THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='22023'; END IF;
 SELECT coalesce(max(revision),0) INTO current_revision FROM mf_hiring.application_plan WHERE application_id=p_app;
 IF actor<>a.owner_id AND NOT(actor=a.applicant_id AND current_revision=0 AND p_expected=0) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF current_revision<>p_expected THEN RAISE EXCEPTION 'PLAN_VERSION_CONFLICT' USING ERRCODE='23P01'; END IF;
 IF current_revision>0 AND (nullif(btrim(p_notice),'') IS NULL OR length(btrim(p_notice))<5) THEN RAISE EXCEPTION 'PLAN_NOTICE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF current_revision>0 AND a.status IN('WITHDRAWN','REJECTED') THEN RAISE EXCEPTION 'APPLICATION_CLOSED' USING ERRCODE='23P01'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(a.opportunity_id::text,87030));
 SELECT * INTO chosen FROM mf_hiring.opening_plan WHERE opportunity_id=a.opportunity_id AND (p_version IS NULL OR version=p_version) ORDER BY version DESC LIMIT 1;
 IF p_version IS NOT NULL AND chosen.version IS NULL THEN RAISE EXCEPTION 'PLAN_NOT_FOUND' USING ERRCODE='22023'; END IF;
 INSERT INTO mf_hiring.application_plan(application_id,revision,plan_version,rounds,closing_at,actor_id,notice)
 VALUES(p_app,current_revision+1,coalesce(chosen.version,0),coalesce(chosen.rounds,'[]'::jsonb),chosen.closing_at,actor,CASE WHEN current_revision=0 THEN 'Plan accepted on application' ELSE btrim(p_notice) END)
 RETURNING to_jsonb(application_plan) INTO result;
 IF current_revision>0 THEN
  PERFORM mf_hiring.enqueue_notification(a.applicant_id,'INTERVIEW_SCHEDULED','Interview plan updated',left(p_notice,400),p_app::text,'plan:'||p_app||':'||(current_revision+1));
  PERFORM mf_hiring.enqueue_email_outbox('email:plan:'||p_app||':'||(current_revision+1),a.applicant_id,'INTERVIEW_SCHEDULED','Interview plan updated',left(p_notice,400),p_app::text);
 END IF;
 RETURN result;
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.bind_application_plan(p_app uuid, p_expected integer, p_version integer, p_notice text) FROM PUBLIC;

-- mf_hiring.claim_next_web_push()
CREATE OR REPLACE FUNCTION mf_hiring.claim_next_web_push()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_row record;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT d.id, d.subscription_id, d.account_id, d.title, d.body, d.target_path, d.attempts,
           s.endpoint, s.p256dh, s.auth_secret
    INTO v_row
    FROM mf_hiring.web_push_delivery d
    JOIN mf_hiring.web_push_subscription s ON s.id = d.subscription_id
    JOIN mf_identity.account a ON a.id = d.account_id
    WHERE (
            d.status = 'PENDING'
            OR (d.status = 'PROCESSING' AND d.lease_until IS NOT NULL AND d.lease_until < pg_catalog.clock_timestamp())
          )
      AND (d.next_retry_at IS NULL OR d.next_retry_at <= pg_catalog.clock_timestamp())
      AND d.attempts < 5
      AND s.enabled = true
      AND a.lifecycle_status = 'ACTIVE'
    ORDER BY d.created_at ASC
    LIMIT 1
    FOR UPDATE OF d SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    UPDATE mf_hiring.web_push_delivery
    SET status = 'PROCESSING',
        lease_until = pg_catalog.clock_timestamp() + interval '30 seconds'
    WHERE id = v_row.id;
    RETURN pg_catalog.jsonb_build_object(
        'deliveryId', v_row.id,
        'subscriptionId', v_row.subscription_id,
        'accountId', v_row.account_id,
        'endpoint', v_row.endpoint,
        'p256dh', v_row.p256dh,
        'authSecret', v_row.auth_secret,
        'title', v_row.title,
        'body', v_row.body,
        'targetPath', v_row.target_path,
        'attempts', v_row.attempts
    );
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.claim_next_web_push() FROM PUBLIC;

-- mf_hiring.complete_web_push(p_delivery_id uuid, p_outcome text, p_status_code integer, p_error text, p_retry_after_seconds integer)
CREATE OR REPLACE FUNCTION mf_hiring.complete_web_push(p_delivery_id uuid, p_outcome text, p_status_code integer DEFAULT NULL::integer, p_error text DEFAULT NULL::text, p_retry_after_seconds integer DEFAULT NULL::integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_del mf_hiring.web_push_delivery;
    v_outcome text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_outcome, '')));
    v_attempts integer;
    v_next_retry timestamptz;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_delivery_id IS NULL THEN
        RETURN false;
    END IF;
    SELECT * INTO v_del
    FROM mf_hiring.web_push_delivery d
    WHERE d.id = p_delivery_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    v_attempts := v_del.attempts + 1;
    IF v_outcome = 'SENT' THEN
        UPDATE mf_hiring.web_push_delivery
        SET status = 'SENT',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = NULL,
            lease_until = NULL,
            next_retry_at = NULL,
            sent_at = pg_catalog.clock_timestamp()
        WHERE id = p_delivery_id;
        UPDATE mf_hiring.web_push_subscription
        SET last_pushed_at = pg_catalog.clock_timestamp(),
            failure_count = 0,
            last_error = NULL,
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    ELSIF v_outcome = 'GONE' OR p_status_code IN (404, 410) THEN
        UPDATE mf_hiring.web_push_delivery
        SET status = 'DISCARDED',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = pg_catalog.left(coalesce(p_error, 'SUBSCRIPTION_GONE'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;
        UPDATE mf_hiring.web_push_subscription
        SET enabled = false,
            unsubscribed_at = coalesce(unsubscribed_at, pg_catalog.clock_timestamp()),
            failure_count = failure_count + 1,
            last_error = pg_catalog.left(coalesce(p_error, 'SUBSCRIPTION_GONE'), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    ELSIF v_outcome = 'RETRY' AND v_attempts < 5 THEN
        v_next_retry := pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => greatest(1, least(coalesce(p_retry_after_seconds, 60), 3600)));
        UPDATE mf_hiring.web_push_delivery
        SET status = 'PENDING',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = pg_catalog.left(coalesce(p_error, 'TRANSIENT_ERROR'), 300),
            lease_until = NULL,
            next_retry_at = v_next_retry
        WHERE id = p_delivery_id;
        UPDATE mf_hiring.web_push_subscription
        SET failure_count = failure_count + 1,
            last_error = pg_catalog.left(coalesce(p_error, 'TRANSIENT_ERROR'), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    ELSE
        UPDATE mf_hiring.web_push_delivery
        SET status = 'FAILED',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;
        UPDATE mf_hiring.web_push_subscription
        SET failure_count = failure_count + 1,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    END IF;
    RETURN true;
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.complete_web_push(p_delivery_id uuid, p_outcome text, p_status_code integer, p_error text, p_retry_after_seconds integer) FROM PUBLIC;

-- mf_hiring.decide_application(p_app_id uuid, p_next_status text, p_expected_version integer, p_respectful_message text, p_internal_notes text, p_advisory_suggestion text)
CREATE OR REPLACE FUNCTION mf_hiring.decide_application(p_app_id uuid, p_next_status text, p_expected_version integer, p_respectful_message text, p_internal_notes text, p_advisory_suggestion text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  row_rec mf_hiring.application%ROWTYPE;
  upd_rec mf_hiring.application%ROWTYPE;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO row_rec FROM mf_hiring.application WHERE id = p_app_id FOR UPDATE;
  IF row_rec.id IS NULL THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  IF row_rec.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF row_rec.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  UPDATE mf_hiring.application
  SET status = p_next_status,
      respectful_message = coalesce(p_respectful_message, ''),
      internal_notes = coalesce(p_internal_notes, internal_notes),
      advisory_suggestion = coalesce(p_advisory_suggestion, advisory_suggestion),
      human_actor_id = actor,
      decided_at = clock_timestamp(),
      version = version + 1,
      updated_at = clock_timestamp()
  WHERE id = p_app_id
  RETURNING * INTO upd_rec;
  RETURN jsonb_build_object(
    'id', upd_rec.id,
    'opportunity_id', upd_rec.opportunity_id,
    'project_id', upd_rec.project_id,
    'owner_id', upd_rec.owner_id,
    'applicant_id', upd_rec.applicant_id,
    'cover_note', upd_rec.cover_note,
    'qualifying_basis', upd_rec.qualifying_basis,
    'contact_consent_email', upd_rec.contact_consent_email,
    'contact_consent_phone', upd_rec.contact_consent_phone,
    'status', upd_rec.status,
    'respectful_message', upd_rec.respectful_message,
    'internal_notes', upd_rec.internal_notes,
    'advisory_suggestion', upd_rec.advisory_suggestion,
    'version', upd_rec.version,
    'submitted_at', upd_rec.submitted_at,
    'decided_at', upd_rec.decided_at,
    'updated_at', upd_rec.updated_at
  );
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.decide_application(p_app_id uuid, p_next_status text, p_expected_version integer, p_respectful_message text, p_internal_notes text, p_advisory_suggestion text) FROM PUBLIC;

-- mf_hiring.deliver_policy_notification(p_recipient_id uuid, p_actor_id uuid, p_event_type text, p_source_kind text, p_title text, p_summary text, p_resource_ref text, p_idempotency_key text, p_is_private_mention boolean, p_is_bot boolean)
CREATE OR REPLACE FUNCTION mf_hiring.deliver_policy_notification(p_recipient_id uuid, p_actor_id uuid, p_event_type text, p_source_kind text, p_title text, p_summary text, p_resource_ref text, p_idempotency_key text, p_is_private_mention boolean DEFAULT false, p_is_bot boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_is_gov boolean := false;
    v_mandatory boolean;
    v_source_kind text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_source_kind, 'HIRING')));
    v_event_type text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_event_type, '')));
    v_title text := pg_catalog.left(pg_catalog.btrim(coalesce(p_title, '')), 160);
    v_summary text := pg_catalog.left(coalesce(p_summary, ''), 400);
    v_resource_ref text := pg_catalog.left(coalesce(p_resource_ref, ''), 300);
    v_idem text := pg_catalog.btrim(coalesce(p_idempotency_key, ''));
    v_pol mf_hiring.notification_policy;
    v_for_not_following text := 'accept';
    v_for_not_followers text := 'accept';
    v_for_new_accounts text := 'filter';
    v_for_private_mentions text := 'filter';
    v_for_limited_accounts text := 'filter';
    v_for_bots text := 'accept';
    v_actor_created timestamptz;
    v_is_limited boolean := false;
    v_drop_reason text := NULL;
    v_filter_reason text := NULL;
    v_req_id uuid;
    v_item jsonb;
    v_pref_in_app boolean;
    v_inbox_id uuid;
    v_push_count integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL OR NOT EXISTS (
        SELECT 1 FROM mf_identity.account a WHERE a.id = v_caller AND a.lifecycle_status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_recipient_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM mf_identity.account a WHERE a.id = p_recipient_id AND a.lifecycle_status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'RECIPIENT_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_event_type NOT IN (
        'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
        'VAULT_SECURITY', 'SECURITY_ALERT',
        'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
        'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT'
    ) THEN
        RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
    END IF;
    IF v_source_kind NOT IN ('HIRING', 'SOCIAL', 'MODERATION', 'SYSTEM') THEN
        RAISE EXCEPTION 'INVALID_SOURCE_KIND' USING ERRCODE = '22023';
    END IF;
    IF v_title = '' THEN
        RAISE EXCEPTION 'INVALID_TITLE' USING ERRCODE = '22023';
    END IF;
    IF v_idem = '' OR pg_catalog.char_length(v_idem) > 200 THEN
        RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY' USING ERRCODE = '22023';
    END IF;
    v_is_gov := mf_identity.is_governance_operator(v_caller);
    v_mandatory := v_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING');
    IF p_actor_id IS DISTINCT FROM v_caller AND NOT v_is_gov THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF (v_mandatory OR v_source_kind = 'MODERATION')
       AND NOT v_is_gov
       AND NOT (v_event_type = 'SECURITY_ALERT' AND p_recipient_id = v_caller) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    -- Safety block & ModList block/mute suppression for non-mandatory events
    IF NOT v_mandatory AND p_actor_id IS NOT NULL AND p_actor_id <> p_recipient_id THEN
        IF EXISTS (
            SELECT 1 FROM mf_profile.safety_block b
            WHERE (b.blocker_id = p_recipient_id AND b.blocked_id = p_actor_id)
               OR (b.blocked_id = p_recipient_id AND b.blocker_id = p_actor_id)
        ) OR EXISTS (
            SELECT 1 FROM mf_governance.mod_list ml
            WHERE ml.owner_id = p_recipient_id
              AND ml.purpose IN ('block', 'mute')
              AND p_actor_id = ANY(ml.member_account_ids)
        ) THEN
            RETURN pg_catalog.jsonb_build_object(
                'route', 'drop',
                'delivered', false,
                'reason', 'BLOCKED_OR_MUTED'
            );
        END IF;
    END IF;
    -- 6-Axis Policy Evaluation (mandatory events bypass policy and always deliver to inbox)
    IF NOT v_mandatory THEN
        SELECT * INTO v_pol
        FROM mf_hiring.notification_policy np
        WHERE np.account_id = p_recipient_id;
        IF FOUND THEN
            v_for_not_following := v_pol.for_not_following;
            v_for_not_followers := v_pol.for_not_followers;
            v_for_new_accounts := v_pol.for_new_accounts;
            v_for_private_mentions := v_pol.for_private_mentions;
            v_for_limited_accounts := v_pol.for_limited_accounts;
            v_for_bots := v_pol.for_bots;
        END IF;
        IF p_actor_id IS NOT NULL AND p_actor_id <> p_recipient_id THEN
            IF NOT EXISTS (
                SELECT 1 FROM mf_community.follow_edge fe
                WHERE fe.follower_id = p_recipient_id AND fe.target_id = p_actor_id
            ) THEN
                IF v_for_not_following = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'NOT_FOLLOWING');
                ELSIF v_for_not_following = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'NOT_FOLLOWING');
                END IF;
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM mf_community.follow_edge fe
                WHERE fe.follower_id = p_actor_id AND fe.target_id = p_recipient_id
            ) THEN
                IF v_for_not_followers = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'NOT_FOLLOWER');
                ELSIF v_for_not_followers = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'NOT_FOLLOWER');
                END IF;
            END IF;
        END IF;
        IF p_actor_id IS NOT NULL THEN
            SELECT a.created_at INTO v_actor_created
            FROM mf_identity.account a
            WHERE a.id = p_actor_id;
            IF v_actor_created IS NOT NULL AND v_actor_created > pg_catalog.clock_timestamp() - interval '7 days' THEN
                IF v_for_new_accounts = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'NEW_ACCOUNT');
                ELSIF v_for_new_accounts = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'NEW_ACCOUNT');
                END IF;
            END IF;
            SELECT EXISTS (
                SELECT 1 FROM mf_governance.account_warning aw
                WHERE aw.account_id = p_actor_id
                  AND aw.status IN ('ACTIVE', 'APPEALED')
                  AND (aw.expires_at IS NULL OR aw.expires_at > pg_catalog.clock_timestamp())
                  AND aw.severity IN ('FREEZE', 'LIMITED', 'TEMPORARY_HOLD')
            ) INTO v_is_limited;
            IF v_is_limited THEN
                IF v_for_limited_accounts = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'LIMITED_ACCOUNT');
                ELSIF v_for_limited_accounts = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'LIMITED_ACCOUNT');
                END IF;
            END IF;
        END IF;
        IF coalesce(p_is_private_mention, false) THEN
            IF v_for_private_mentions = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'PRIVATE_MENTION');
            ELSIF v_for_private_mentions = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'PRIVATE_MENTION');
            END IF;
        END IF;
        IF coalesce(p_is_bot, false) THEN
            IF v_for_bots = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'BOT_ACCOUNT');
            ELSIF v_for_bots = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'BOT_ACCOUNT');
            END IF;
        END IF;
        IF v_drop_reason IS NOT NULL THEN
            RETURN pg_catalog.jsonb_build_object(
                'route', 'drop',
                'delivered', false,
                'reason', v_drop_reason
            );
        END IF;
        IF v_filter_reason IS NOT NULL AND p_actor_id IS NOT NULL THEN
            v_item := pg_catalog.jsonb_build_object(
                'eventType', v_event_type,
                'actorId', p_actor_id,
                'sourceKind', v_source_kind,
                'title', v_title,
                'summary', v_summary,
                'resourceRef', v_resource_ref,
                'idempotencyKey', v_idem,
                'createdAt', pg_catalog.clock_timestamp()
            );
            INSERT INTO mf_hiring.notification_request (
                account_id, sender_id, notifications_count, status,
                latest_event_type, latest_title, latest_summary, latest_resource_ref,
                buffered_items
            ) VALUES (
                p_recipient_id, p_actor_id, 1, 'PENDING',
                v_event_type, v_title, v_summary, v_resource_ref,
                pg_catalog.jsonb_build_array(v_item)
            )
            ON CONFLICT (account_id, sender_id) DO UPDATE
            SET notifications_count = CASE
                    WHEN mf_hiring.notification_request.status = 'PENDING'
                        THEN mf_hiring.notification_request.notifications_count + 1
                    ELSE 1
                END,
                status = 'PENDING',
                latest_event_type = EXCLUDED.latest_event_type,
                latest_title = EXCLUDED.latest_title,
                latest_summary = EXCLUDED.latest_summary,
                latest_resource_ref = EXCLUDED.latest_resource_ref,
                buffered_items = (
                    SELECT coalesce(pg_catalog.jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
                    FROM (
                        SELECT elem, ord
                        FROM pg_catalog.jsonb_array_elements(
                            CASE
                                WHEN mf_hiring.notification_request.status = 'PENDING'
                                    THEN mf_hiring.notification_request.buffered_items || pg_catalog.jsonb_build_array(v_item)
                                ELSE pg_catalog.jsonb_build_array(v_item)
                            END
                        ) WITH ORDINALITY AS t(elem, ord)
                        ORDER BY ord DESC
                        LIMIT 50
                    ) sub
                ),
                updated_at = pg_catalog.clock_timestamp()
            RETURNING id INTO v_req_id;
            RETURN pg_catalog.jsonb_build_object(
                'route', 'requests',
                'delivered', false,
                'requestId', v_req_id,
                'reason', v_filter_reason
            );
        END IF;
        SELECT np.in_app INTO v_pref_in_app
        FROM mf_hiring.notification_preference np
        WHERE np.account_id = p_recipient_id AND np.event_type = v_event_type;
        IF v_pref_in_app IS FALSE THEN
            RETURN pg_catalog.jsonb_build_object(
                'route', 'drop',
                'delivered', false,
                'reason', 'PREFERENCE_MUTED'
            );
        END IF;
    END IF;
    INSERT INTO mf_hiring.notification_inbox (
        recipient_id, actor_id, source_kind, event_type, title, summary, resource_ref, idempotency_key
    ) VALUES (
        p_recipient_id, p_actor_id, v_source_kind, v_event_type, v_title, v_summary, v_resource_ref, v_idem
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_inbox_id;
    IF v_inbox_id IS NOT NULL THEN
        WITH enq AS (
            INSERT INTO mf_hiring.web_push_delivery (
                subscription_id, account_id, title, body, target_path
            )
            SELECT s.id, p_recipient_id, v_title, v_summary,
                   CASE
                       WHEN v_resource_ref LIKE '/%' THEN pg_catalog.left(v_resource_ref, 300)
                       ELSE '/settings/notifications'
                   END
            FROM mf_hiring.web_push_subscription s
            WHERE s.account_id = p_recipient_id
              AND s.enabled = true
            RETURNING id
        )
        SELECT count(*)::integer INTO v_push_count FROM enq;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'route', 'inbox',
        'delivered', true,
        'notificationId', v_inbox_id,
        'deduplicated', (v_inbox_id IS NULL),
        'webPushQueued', v_push_count
    );
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.deliver_policy_notification(p_recipient_id uuid, p_actor_id uuid, p_event_type text, p_source_kind text, p_title text, p_summary text, p_resource_ref text, p_idempotency_key text, p_is_private_mention boolean, p_is_bot boolean) FROM PUBLIC;

-- mf_hiring.dismiss_notification_request(p_request_id uuid)
CREATE OR REPLACE FUNCTION mf_hiring.dismiss_notification_request(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_req mf_hiring.notification_request;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_request_id IS NULL THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_req
    FROM mf_hiring.notification_request nr
    WHERE nr.id = p_request_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_req.account_id IS DISTINCT FROM v_caller THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_hiring.notification_request
    SET status = 'DISMISSED',
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_request_id;
    RETURN pg_catalog.jsonb_build_object(
        'id', p_request_id,
        'status', 'DISMISSED'
    );
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.dismiss_notification_request(p_request_id uuid) FROM PUBLIC;

-- mf_hiring.enqueue_email_outbox(p_event_id text, p_recipient_id uuid, p_event_type text, p_subject text, p_summary text, p_resource_ref text)
CREATE OR REPLACE FUNCTION mf_hiring.enqueue_email_outbox(p_event_id text, p_recipient_id uuid, p_event_type text, p_subject text, p_summary text, p_resource_ref text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    mandatory boolean := p_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT');
    pref_email boolean;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' OR actor IS NULL THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF p_event_type NOT IN ('APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT') THEN
        RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
    END IF;
    IF p_recipient_id <> actor AND NOT EXISTS (
        SELECT FROM mf_hiring.application a
        WHERE (
            (a.applicant_id = actor AND (a.owner_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
            OR (a.owner_id = actor AND (a.applicant_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
            OR (mf_hiring.is_active_delegate(a.project_id, actor, NULL) AND (a.applicant_id = p_recipient_id OR a.owner_id = p_recipient_id))
        )
    ) AND NOT EXISTS (
        SELECT FROM mf_hiring.project_delegate d
        WHERE (d.owner_id = actor AND d.delegate_id = p_recipient_id)
           OR (d.delegate_id = actor AND d.owner_id = p_recipient_id)
    ) THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF NOT mandatory THEN
        SELECT email INTO pref_email
        FROM mf_hiring.notification_preference
        WHERE account_id = p_recipient_id AND event_type = p_event_type;
        IF pref_email IS FALSE THEN
            RETURN false;
        END IF;
    END IF;
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status, attempts)
    VALUES (
        p_event_id,
        p_event_type,
        pg_catalog.jsonb_build_object(
            'recipientId', p_recipient_id,
            'subject', pg_catalog.left(p_subject, 160),
            'summary', pg_catalog.left(coalesce(p_summary, ''), 400),
            'resourceRef', coalesce(p_resource_ref, '')
        ),
        'PENDING',
        0
    )
    ON CONFLICT (event_id) DO NOTHING;
    RETURN true;
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.enqueue_email_outbox(p_event_id text, p_recipient_id uuid, p_event_type text, p_subject text, p_summary text, p_resource_ref text) FROM PUBLIC;

-- mf_hiring.enqueue_notification(p_recipient_id uuid, p_event_type text, p_title text, p_summary text, p_resource_ref text, p_idempotency_key text)
CREATE OR REPLACE FUNCTION mf_hiring.enqueue_notification(p_recipient_id uuid, p_event_type text, p_title text, p_summary text, p_resource_ref text, p_idempotency_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  mandatory boolean := p_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT');
  pref_in_app boolean;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF p_event_type NOT IN ('APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT') THEN
    RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
  END IF;
  IF p_recipient_id <> actor AND NOT EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE (
      (a.applicant_id = actor AND (a.owner_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
      OR (a.owner_id = actor AND (a.applicant_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
      OR (mf_hiring.is_active_delegate(a.project_id, actor, NULL) AND (a.applicant_id = p_recipient_id OR a.owner_id = p_recipient_id))
    )
  ) AND NOT EXISTS (
    SELECT FROM mf_hiring.project_delegate d
    WHERE (d.owner_id = actor AND d.delegate_id = p_recipient_id)
       OR (d.delegate_id = actor AND d.owner_id = p_recipient_id)
  ) THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF NOT mandatory THEN
    SELECT in_app INTO pref_in_app
    FROM mf_hiring.notification_preference
    WHERE account_id = p_recipient_id AND event_type = p_event_type;
    IF pref_in_app IS FALSE THEN
      RETURN false;
    END IF;
  END IF;
  INSERT INTO mf_hiring.notification_inbox(id, recipient_id, event_type, title, summary, resource_ref, idempotency_key)
  VALUES (gen_random_uuid(), p_recipient_id, p_event_type, left(p_title, 160), left(coalesce(p_summary, ''), 400), coalesce(p_resource_ref, ''), p_idempotency_key)
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.enqueue_notification(p_recipient_id uuid, p_event_type text, p_title text, p_summary text, p_resource_ref text, p_idempotency_key text) FROM PUBLIC;

-- mf_hiring.issue_email_unsubscribe_token(p_account_id uuid, p_event_type text, p_token_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_hiring.issue_email_unsubscribe_token(p_account_id uuid, p_event_type text, p_token_sha256 bytea)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_id uuid;
    v_mandatory boolean;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_account_id IS NULL OR p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_UNSUBSCRIBE_TOKEN' USING ERRCODE = '22023';
    END IF;
    IF p_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING') THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;
    SELECT coalesce(np.mandatory, false) INTO v_mandatory
    FROM mf_hiring.notification_preference np
    WHERE np.account_id = p_account_id AND np.event_type = p_event_type;
    IF coalesce(v_mandatory, false) THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;
    INSERT INTO mf_hiring.email_unsubscribe_token (account_id, event_type, token_sha256)
    VALUES (p_account_id, p_event_type, p_token_sha256)
    RETURNING id INTO v_id;
    RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.issue_email_unsubscribe_token(p_account_id uuid, p_event_type text, p_token_sha256 bytea) FROM PUBLIC;

-- mf_hiring.list_availability_windows(p_account_id uuid, p_project_id uuid)
CREATE OR REPLACE FUNCTION mf_hiring.list_availability_windows(p_account_id uuid, p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF actor <> p_account_id
    AND NOT mf_hiring.is_project_owner(p_project_id, actor)
    AND NOT mf_hiring.is_active_delegate(p_project_id, actor, 'COORDINATOR') THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', w.id,
        'accountId', w.account_id,
        'dayOfWeek', w.day_of_week,
        'startMinute', w.start_minute,
        'endMinute', w.end_minute,
        'timezone', w.timezone,
        'active', w.active
      )
      ORDER BY w.day_of_week, w.start_minute
    )
    FROM mf_hiring.interviewer_availability w
    WHERE w.account_id = p_account_id AND w.active
  ), '[]'::jsonb);
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.list_availability_windows(p_account_id uuid, p_project_id uuid) FROM PUBLIC;

-- mf_hiring.list_my_applications(bearer bytea)
CREATE OR REPLACE FUNCTION mf_hiring.list_my_applications(bearer bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN
    RAISE EXCEPTION 'SESSION_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', app.id,
        'opportunity_id', app.opportunity_id,
        'opportunity_title', o.title,
        'project_id', app.project_id,
        'project_title', p.title,
        'owner_id', app.owner_id,
        'applicant_id', app.applicant_id,
        'applicant_stage_name', prof.stage_name,
        'applicant_email', CASE WHEN app.owner_id = actor AND app.contact_consent_email THEN acc.email_normalized ELSE NULL END,
        'cover_note', app.cover_note,
        'qualifying_basis', app.qualifying_basis,
        'contact_consent_email', app.contact_consent_email,
        'contact_consent_phone', app.contact_consent_phone,
        'status', app.status,
        'respectful_message', app.respectful_message,
        'internal_notes', CASE WHEN app.owner_id = actor THEN app.internal_notes ELSE NULL END,
        'advisory_suggestion', CASE WHEN app.owner_id = actor THEN app.advisory_suggestion ELSE NULL END,
        'can_coordinate', app.owner_id = actor OR mf_hiring.is_active_delegate(app.project_id, actor, 'COORDINATOR'),
        'can_message_delegate', mf_hiring.is_active_delegate(app.project_id, actor, 'INBOX_RESPONDER'),
        'version', app.version,
        'submitted_at', app.submitted_at,
        'decided_at', app.decided_at,
        'updated_at', app.updated_at
      )
      ORDER BY app.updated_at DESC
    )
    FROM (
      SELECT * FROM mf_hiring.application a
      WHERE a.applicant_id = actor
         OR a.owner_id = actor
         OR mf_hiring.is_active_delegate(a.project_id, actor, NULL)
      ORDER BY a.updated_at DESC
      LIMIT 100
    ) app
    JOIN mf_opportunities.opportunity o ON o.id = app.opportunity_id
    JOIN mf_opportunities.project p ON p.id = app.project_id
    LEFT JOIN mf_profile.person_profile prof ON prof.account_id = app.applicant_id
    LEFT JOIN mf_identity.account acc ON acc.id = app.applicant_id
  ), '[]'::jsonb);
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.list_my_applications(bearer bytea) FROM PUBLIC;

-- mf_hiring.qualification_officer(p_case text)
CREATE OR REPLACE FUNCTION mf_hiring.qualification_officer(p_case text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid:=nullif(current_setting('manfund.account_id',true),'')::uuid; subject uuid;
BEGIN
 IF session_user<>'mf_auth' OR NOT mf_meta.is_release_database() THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT c.subject_id INTO subject FROM mf_identity.review_case c JOIN mf_identity.officer_grant g ON g.case_id=c.id AND g.account_id=actor
 WHERE c.id=p_case AND c.assigned_officer_id=actor::text AND c.purpose=g.purpose AND c.grant_expires_at>clock_timestamp()
 AND g.starts_at<=clock_timestamp() AND g.expires_at>clock_timestamp() AND(c.sensitivity='NORMAL' OR g.purpose='high_review');
 IF subject IS NULL OR subject=actor OR NOT EXISTS(
  SELECT FROM mf_identity.session s JOIN mf_identity.account a ON a.id=s.account_id JOIN mf_identity.external_identity e USING(account_id,issuer,subject,audience)
  JOIN mf_identity.mfa_assertion m ON m.session_id=s.id AND m.account_id=s.account_id AND m.issuer=s.issuer AND m.subject=s.subject AND m.audience=s.audience
  WHERE s.account_id=actor AND s.token_sha256=decode(current_setting('manfund.bearer_hash',true),'hex') AND s.revoked_at IS NULL
  AND s.expires_at>clock_timestamp() AND s.epoch=a.revocation_epoch AND a.lifecycle_status='ACTIVE' AND e.subject_expires_at>clock_timestamp()
  AND m.revoked_at IS NULL AND m.verified_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp() AND m.expires_at>clock_timestamp() AND m.amr && ARRAY['totp','otp','mfa'])
 THEN RAISE EXCEPTION 'QUALIFICATION_REVIEW_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN subject;
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.qualification_officer(p_case text) FROM PUBLIC;

-- mf_hiring.record_interview_plan_revision(p_application_id uuid, p_round_id uuid, p_version integer, p_coordinator_id uuid, p_snapshot jsonb)
CREATE OR REPLACE FUNCTION mf_hiring.record_interview_plan_revision(p_application_id uuid, p_round_id uuid, p_version integer, p_coordinator_id uuid, p_snapshot jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth'
    OR p_coordinator_id <> nullif(current_setting('manfund.account_id', true), '')::uuid
    OR NOT mf_hiring.can_coordinate_application(p_application_id, p_coordinator_id)
    OR NOT EXISTS (
      SELECT FROM mf_hiring.application a
      WHERE a.id = p_application_id AND a.status IN ('SHORTLISTED', 'INTERVIEWING')
    ) THEN
    RAISE EXCEPTION 'INTERVIEW_PLAN_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  INSERT INTO mf_hiring.interview_plan_revision(id, application_id, round_id, version, coordinator_id, snapshot)
  VALUES (gen_random_uuid(), p_application_id, p_round_id, p_version, p_coordinator_id, p_snapshot);
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.record_interview_plan_revision(p_application_id uuid, p_round_id uuid, p_version integer, p_coordinator_id uuid, p_snapshot jsonb) FROM PUBLIC;

-- mf_hiring.unsubscribe_rfc8058(p_token_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_hiring.unsubscribe_rfc8058(p_token_sha256 bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_push mf_hiring.web_push_subscription;
    v_tok mf_hiring.email_unsubscribe_token;
    v_mandatory boolean := false;
    v_already boolean := false;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_UNSUBSCRIBE_TOKEN' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_push
    FROM mf_hiring.web_push_subscription wps
    WHERE wps.unsubscribe_token_sha256 = p_token_sha256
    FOR UPDATE;
    IF FOUND THEN
        UPDATE mf_hiring.web_push_subscription
        SET enabled = false,
            unsubscribed_at = coalesce(unsubscribed_at, pg_catalog.clock_timestamp()),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_push.id;
        RETURN pg_catalog.jsonb_build_object(
            'ok', true,
            'kind', 'web_push',
            'subscriptionId', v_push.id,
            'accountId', v_push.account_id
        );
    END IF;
    SELECT * INTO v_tok
    FROM mf_hiring.email_unsubscribe_token eut
    WHERE eut.token_sha256 = p_token_sha256
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_UNSUBSCRIBE_TOKEN' USING ERRCODE = 'P0001';
    END IF;
    IF v_tok.consumed_at IS NULL AND v_tok.expires_at <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'UNSUBSCRIBE_TOKEN_EXPIRED' USING ERRCODE = '22023';
    END IF;
    IF v_tok.event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING') THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;
    SELECT coalesce(np.mandatory, false) INTO v_mandatory
    FROM mf_hiring.notification_preference np
    WHERE np.account_id = v_tok.account_id AND np.event_type = v_tok.event_type;
    IF coalesce(v_mandatory, false) THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;
    v_already := (v_tok.consumed_at IS NOT NULL);
    IF NOT v_already THEN
        UPDATE mf_hiring.email_unsubscribe_token
        SET consumed_at = pg_catalog.clock_timestamp()
        WHERE id = v_tok.id;
    END IF;
    INSERT INTO mf_hiring.notification_preference (account_id, event_type, in_app, email, mandatory, updated_at)
    VALUES (v_tok.account_id, v_tok.event_type, true, false, false, pg_catalog.clock_timestamp())
    ON CONFLICT (account_id, event_type) DO UPDATE
    SET email = false,
        updated_at = pg_catalog.clock_timestamp()
    WHERE NOT mf_hiring.notification_preference.mandatory;
    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'kind', 'email',
        'accountId', v_tok.account_id,
        'eventType', v_tok.event_type,
        'alreadyConsumed', v_already
    );
END $function$;
REVOKE ALL ON FUNCTION mf_hiring.unsubscribe_rfc8058(p_token_sha256 bytea) FROM PUBLIC;

-- mf_identity.check_active_sessions(p_session_ids uuid[])
CREATE OR REPLACE FUNCTION mf_identity.check_active_sessions(p_session_ids uuid[])
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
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
END $function$;
REVOKE ALL ON FUNCTION mf_identity.check_active_sessions(p_session_ids uuid[]) FROM PUBLIC;

-- mf_identity.complete_passkey_login(p_credential_uuid uuid, p_next_sign_count bigint, p_device_id text, p_new_token_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_identity.complete_passkey_login(p_credential_uuid uuid, p_next_sign_count bigint, p_device_id text, p_new_token_sha256 bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_cred mf_identity.webauthn_credential;
    v_acct mf_identity.account;
    v_ext mf_identity.external_identity;
    v_session_id uuid;
    v_expires timestamptz;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_new_token_sha256 IS NULL OR octet_length(p_new_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_TOKEN' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_cred
    FROM mf_identity.webauthn_credential
    WHERE id = p_credential_uuid AND revoked_at IS NULL
    FOR UPDATE;
    IF v_cred.id IS NULL THEN
        RAISE EXCEPTION 'CREDENTIAL_NOT_FOUND' USING ERRCODE = '42501';
    END IF;
    IF NOT ((v_cred.sign_count = 0 AND p_next_sign_count >= 0) OR (v_cred.sign_count > 0 AND p_next_sign_count > v_cred.sign_count)) THEN
        RAISE EXCEPTION 'SIGN_COUNT_REGRESSION' USING ERRCODE = '23514';
    END IF;
    UPDATE mf_identity.webauthn_credential
    SET sign_count = p_next_sign_count, last_used_at = pg_catalog.clock_timestamp()
    WHERE id = v_cred.id;
    SELECT * INTO v_acct FROM mf_identity.account WHERE id = v_cred.account_id FOR UPDATE;
    IF v_acct.id IS NULL OR v_acct.lifecycle_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_ext
    FROM mf_identity.external_identity
    WHERE account_id = v_acct.id AND subject_expires_at > pg_catalog.clock_timestamp()
    ORDER BY subject_expires_at DESC, issuer ASC, subject ASC
    LIMIT 1;
    IF v_ext.account_id IS NULL THEN
        RAISE EXCEPTION 'EXTERNAL_IDENTITY_EXPIRED' USING ERRCODE = '42501';
    END IF;
    v_session_id := pg_catalog.gen_random_uuid();
    v_expires := LEAST(pg_catalog.clock_timestamp() + interval '1 hour', v_ext.subject_expires_at);
    INSERT INTO mf_identity.session (
        id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch
    ) VALUES (
        v_session_id, v_acct.id, v_ext.issuer, v_ext.subject, v_ext.audience,
        v_expires, p_new_token_sha256, nullif(btrim(p_device_id), ''), v_acct.revocation_epoch
    );
    INSERT INTO mf_identity.security_event (account_id, event_type, summary, metadata)
    VALUES (
        v_acct.id, 'passkey.login', 'Signed in with WebAuthn passkey',
        jsonb_build_object('credentialId', v_cred.id, 'sessionId', v_session_id)
    );
    RETURN jsonb_build_object(
        'accountId', v_acct.id,
        'sessionId', v_session_id,
        'expiresAt', v_expires,
        'epoch', v_acct.revocation_epoch
    );
END $function$;
REVOKE ALL ON FUNCTION mf_identity.complete_passkey_login(p_credential_uuid uuid, p_next_sign_count bigint, p_device_id text, p_new_token_sha256 bytea) FROM PUBLIC;

-- mf_identity.consume_realtime_ticket(p_ticket_sha256 bytea, p_origin text)
CREATE OR REPLACE FUNCTION mf_identity.consume_realtime_ticket(p_ticket_sha256 bytea, p_origin text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_ticket mf_identity.realtime_ticket;
    v_sess_expires timestamptz;
    v_origin text := nullif(pg_catalog.btrim(coalesce(p_origin, '')), '');
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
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
END $function$;
REVOKE ALL ON FUNCTION mf_identity.consume_realtime_ticket(p_ticket_sha256 bytea, p_origin text) FROM PUBLIC;

-- mf_identity.exchange_pkce_code(p_code_sha256 bytea, p_code_verifier text, p_redirect_uri text, p_device_id text, p_new_token_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_identity.exchange_pkce_code(p_code_sha256 bytea, p_code_verifier text, p_redirect_uri text, p_device_id text, p_new_token_sha256 bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_pkce mf_identity.pkce_exchange;
    v_acct mf_identity.account;
    v_ext mf_identity.external_identity;
    v_session_id uuid;
    v_expires timestamptz;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_new_token_sha256 IS NULL OR octet_length(p_new_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_TOKEN' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_pkce
    FROM mf_identity.pkce_exchange
    WHERE code_sha256 = p_code_sha256
    FOR UPDATE;
    IF v_pkce.id IS NULL
       OR v_pkce.consumed_at IS NOT NULL
       OR v_pkce.expires_at <= pg_catalog.clock_timestamp()
       OR v_pkce.redirect_uri IS DISTINCT FROM p_redirect_uri
       OR p_code_verifier IS NULL
       OR char_length(p_code_verifier) < 43
       OR char_length(p_code_verifier) > 128
       OR NOT mf_identity.verify_pkce_s256(p_code_verifier, v_pkce.code_challenge) THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;
    SELECT * INTO v_acct FROM mf_identity.account WHERE id = v_pkce.account_id FOR UPDATE;
    IF v_acct.id IS NULL OR v_acct.lifecycle_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_ext
    FROM mf_identity.external_identity
    WHERE account_id = v_acct.id AND subject_expires_at > pg_catalog.clock_timestamp()
    ORDER BY subject_expires_at DESC, issuer ASC, subject ASC
    LIMIT 1;
    IF v_ext.account_id IS NULL THEN
        RAISE EXCEPTION 'EXTERNAL_IDENTITY_EXPIRED' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_identity.pkce_exchange
    SET consumed_at = pg_catalog.clock_timestamp()
    WHERE id = v_pkce.id;
    v_session_id := pg_catalog.gen_random_uuid();
    v_expires := LEAST(pg_catalog.clock_timestamp() + interval '1 hour', v_ext.subject_expires_at);
    INSERT INTO mf_identity.session (
        id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch
    ) VALUES (
        v_session_id, v_acct.id, v_ext.issuer, v_ext.subject, v_ext.audience,
        v_expires, p_new_token_sha256, nullif(btrim(p_device_id), ''), v_acct.revocation_epoch
    );
    INSERT INTO mf_identity.security_event (account_id, event_type, summary, metadata)
    VALUES (
        v_acct.id, 'pkce.exchanged', 'Exchanged PKCE S256 authorization code for session',
        jsonb_build_object('clientKind', v_pkce.client_kind, 'sessionId', v_session_id)
    );
    RETURN jsonb_build_object(
        'accountId', v_acct.id,
        'sessionId', v_session_id,
        'expiresAt', v_expires,
        'epoch', v_acct.revocation_epoch,
        'clientKind', v_pkce.client_kind
    );
END $function$;
REVOKE ALL ON FUNCTION mf_identity.exchange_pkce_code(p_code_sha256 bytea, p_code_verifier text, p_redirect_uri text, p_device_id text, p_new_token_sha256 bytea) FROM PUBLIC;

-- mf_identity.issue_passkey_login_challenge(p_challenge_sha256 bytea, p_rp_id text, p_origin text, p_expires_at timestamp with time zone)
CREATE OR REPLACE FUNCTION mf_identity.issue_passkey_login_challenge(p_challenge_sha256 bytea, p_rp_id text, p_origin text, p_expires_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_id uuid;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_challenge_sha256 IS NULL OR octet_length(p_challenge_sha256) <> 32
       OR p_expires_at IS NULL OR p_expires_at <= pg_catalog.clock_timestamp()
       OR p_expires_at > pg_catalog.clock_timestamp() + interval '15 minutes' THEN
        RAISE EXCEPTION 'INVALID_CHALLENGE' USING ERRCODE = '22023';
    END IF;
    INSERT INTO mf_identity.passkey_challenge (account_id, purpose, challenge_sha256, rp_id, origin, expires_at)
    VALUES (NULL, 'assert', p_challenge_sha256, p_rp_id, p_origin, p_expires_at)
    RETURNING id INTO v_id;
    RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION mf_identity.issue_passkey_login_challenge(p_challenge_sha256 bytea, p_rp_id text, p_origin text, p_expires_at timestamp with time zone) FROM PUBLIC;

-- mf_identity.issue_realtime_ticket(p_bearer bytea, p_ticket_sha256 bytea, p_origin text, p_ttl_seconds integer)
CREATE OR REPLACE FUNCTION mf_identity.issue_realtime_ticket(p_bearer bytea, p_ticket_sha256 bytea, p_origin text, p_ttl_seconds integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_session_id uuid;
    v_account_id uuid;
    v_ttl integer;
    v_now timestamptz;
    v_expires_at timestamptz;
    v_origin text;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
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
END $function$;
REVOKE ALL ON FUNCTION mf_identity.issue_realtime_ticket(p_bearer bytea, p_ticket_sha256 bytea, p_origin text, p_ttl_seconds integer) FROM PUBLIC;

-- mf_identity.lookup_passkey_for_login(p_credential_id text, p_challenge_sha256 bytea)
CREATE OR REPLACE FUNCTION mf_identity.lookup_passkey_for_login(p_credential_id text, p_challenge_sha256 bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_chal mf_identity.passkey_challenge;
    v_cred mf_identity.webauthn_credential;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_identity.passkey_challenge
    SET consumed_at = pg_catalog.clock_timestamp()
    WHERE challenge_sha256 = p_challenge_sha256
      AND account_id IS NULL
      AND purpose = 'assert'
      AND consumed_at IS NULL
      AND expires_at > pg_catalog.clock_timestamp()
    RETURNING * INTO v_chal;
    IF v_chal.id IS NULL THEN
        RETURN jsonb_build_object('found', false, 'reason', 'CHALLENGE_INVALID_OR_EXPIRED');
    END IF;
    SELECT c.* INTO v_cred
    FROM mf_identity.webauthn_credential c
    JOIN mf_identity.account a ON a.id = c.account_id
    WHERE c.credential_id = p_credential_id
      AND c.revoked_at IS NULL
      AND a.lifecycle_status = 'ACTIVE';
    IF v_cred.id IS NULL THEN
        RETURN jsonb_build_object('found', false, 'reason', 'CREDENTIAL_NOT_FOUND', 'rpId', v_chal.rp_id, 'origin', v_chal.origin);
    END IF;
    RETURN jsonb_build_object(
        'found', true,
        'credentialUuid', v_cred.id,
        'accountId', v_cred.account_id,
        'publicKeySpki', v_cred.public_key_spki,
        'algorithm', v_cred.algorithm,
        'signCount', v_cred.sign_count,
        'rpId', v_chal.rp_id,
        'origin', v_chal.origin
    );
END $function$;
REVOKE ALL ON FUNCTION mf_identity.lookup_passkey_for_login(p_credential_id text, p_challenge_sha256 bytea) FROM PUBLIC;

-- mf_identity.refresh_realtime_subscriber_state(p_session_id uuid)
CREATE OR REPLACE FUNCTION mf_identity.refresh_realtime_subscriber_state(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_account_id uuid;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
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
END $function$;
REVOKE ALL ON FUNCTION mf_identity.refresh_realtime_subscriber_state(p_session_id uuid) FROM PUBLIC;

-- mf_identity.resolve_realtime_session(p_bearer bytea)
CREATE OR REPLACE FUNCTION mf_identity.resolve_realtime_session(p_bearer bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_session_id uuid;
    v_account_id uuid;
    v_expires_at timestamptz;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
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
END $function$;
REVOKE ALL ON FUNCTION mf_identity.resolve_realtime_session(p_bearer bytea) FROM PUBLIC;

-- mf_identity.revoke_all_sessions()
CREATE OR REPLACE FUNCTION mf_identity.revoke_all_sessions()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid:=nullif(current_setting('manfund.account_id',true),'')::uuid;
BEGIN
 IF NOT mf_meta.is_release_database() OR session_user<>'mf_auth' OR actor IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 UPDATE mf_identity.account SET revocation_epoch=revocation_epoch+1 WHERE id=actor;
 UPDATE mf_identity.session SET revoked_at=clock_timestamp() WHERE account_id=actor AND revoked_at IS NULL;
 UPDATE mf_identity.mfa_assertion SET revoked_at=clock_timestamp() WHERE account_id=actor AND revoked_at IS NULL;
 INSERT INTO mf_identity.security_event(account_id,event_type,summary) VALUES(actor,'security.recovered','All previous application sessions and MFA assertions revoked');
END $function$;
REVOKE ALL ON FUNCTION mf_identity.revoke_all_sessions() FROM PUBLIC;

-- mf_opportunities.b05_admin(bearer bytea, payload jsonb)
CREATE OR REPLACE FUNCTION mf_opportunities.b05_admin(bearer bytea, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid;
  proj mf_opportunities.project%ROWTYPE;
  task mf_assessments.assessment_task%ROWTYPE;
  action text := payload->>'action';
  expected_ver integer;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  JOIN mf_profile.admin_capability g ON g.account_id = s.account_id AND g.capability = 'opportunities'
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp()
    AND g.starts_at <= clock_timestamp()
    AND g.expires_at > clock_timestamp()
    AND EXISTS (
      SELECT FROM mf_identity.mfa_assertion m
      WHERE m.session_id = s.id
        AND m.account_id = s.account_id
        AND m.issuer = s.issuer
        AND m.subject = s.subject
        AND m.audience = s.audience
        AND m.revoked_at IS NULL
        AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp()
        AND m.amr && ARRAY['totp', 'mfa']
    )
  FOR UPDATE OF g;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF action = 'LIST' THEN
    RETURN jsonb_build_object(
      'projects', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'ownerId', p.owner_id, 'title', p.title, 'format', p.format,
          'region', p.region, 'primaryLanguage', p.primary_language, 'version', p.version,
          'publisherVerified', p.publisher_verified, 'photoIdLiveMatch', p.photo_id_live_match,
          'evidenceStatus', p.evidence_status, 'evidenceRef', p.evidence_ref, 'createdAt', p.created_at
        ) ORDER BY p.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM mf_opportunities.project ORDER BY created_at DESC LIMIT 200) p
      ),
      'heldTasks', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', t.id, 'ownerId', t.owner_id, 'opportunityId', t.opportunity_id,
          'title', t.title, 'durationMinutes', t.duration_minutes,
          'paid', t.paid, 'status', t.status, 'holdReason', t.hold_reason
        ) ORDER BY t.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM mf_assessments.assessment_task WHERE status = 'HELD_FOR_REVIEW' ORDER BY created_at DESC LIMIT 200) t
      )
    );
  END IF;
  IF action IN ('APPROVE_PROJECT', 'REJECT_PROJECT', 'WITHDRAW_PROJECT') THEN
    IF jsonb_typeof(payload->'expectedVersion') IS DISTINCT FROM 'number'
      OR (payload->>'expectedVersion') !~ '^[1-9][0-9]*$' THEN
      RAISE EXCEPTION 'EXPECTED_VERSION_REQUIRED' USING ERRCODE = '22023';
    END IF;
    expected_ver := (payload->>'expectedVersion')::integer;
    SELECT * INTO proj FROM mf_opportunities.project WHERE id = (payload->>'projectId')::uuid FOR UPDATE;
    IF proj.id IS NULL OR proj.owner_id = actor THEN
      RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF proj.version IS DISTINCT FROM expected_ver THEN
      RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE = '40001';
    END IF;
    IF action = 'APPROVE_PROJECT' THEN
      IF nullif(btrim(payload->>'evidenceRef'), '') IS NULL THEN
        RAISE EXCEPTION 'EVIDENCE_REF_REQUIRED' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_opportunities.project
      SET publisher_verified = true,
          photo_id_live_match = true,
          evidence_status = 'APPROVED',
          evidence_ref = btrim(payload->>'evidenceRef'),
          version = version + 1,
          updated_at = clock_timestamp()
      WHERE id = proj.id;
    ELSIF action = 'WITHDRAW_PROJECT' THEN
      UPDATE mf_opportunities.project
      SET evidence_status = 'WITHDRAWN', version = version + 1, updated_at = clock_timestamp()
      WHERE id = proj.id;
    ELSE
      UPDATE mf_opportunities.project
      SET evidence_status = 'REJECTED', version = version + 1, updated_at = clock_timestamp()
      WHERE id = proj.id;
    END IF;
    INSERT INTO mf_profile.admin_event(actor_id, capability, action, target)
    VALUES (actor, 'opportunities', action, proj.id::text);
    RETURN jsonb_build_object('status', 'SAVED', 'projectId', proj.id, 'action', action, 'version', proj.version + 1);
  END IF;
  IF action IN ('RELEASE_TASK', 'CLOSE_TASK') THEN
    SELECT * INTO task FROM mf_assessments.assessment_task WHERE id = (payload->>'taskId')::uuid FOR UPDATE;
    IF task.id IS NULL OR task.owner_id = actor THEN
      RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_assessments.assessment_task
    SET status = CASE WHEN action = 'RELEASE_TASK' THEN 'OPEN' ELSE 'CLOSED' END,
        hold_reason = CASE WHEN action = 'RELEASE_TASK' THEN NULL ELSE task.hold_reason END
    WHERE id = task.id;
    INSERT INTO mf_profile.admin_event(actor_id, capability, action, target)
    VALUES (actor, 'opportunities', action, task.id::text);
    RETURN jsonb_build_object('status', 'SAVED', 'taskId', task.id, 'action', action);
  END IF;
  RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
END $function$;
REVOKE ALL ON FUNCTION mf_opportunities.b05_admin(bearer bytea, payload jsonb) FROM PUBLIC;

-- mf_opportunities.published_opportunity_owner(p_opp_id uuid)
CREATE OR REPLACE FUNCTION mf_opportunities.published_opportunity_owner(p_opp_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_owner uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT o.owner_id INTO v_owner
  FROM mf_opportunities.opportunity o
  JOIN mf_opportunities.published_role_calls v ON v.id = o.id
  WHERE o.id = p_opp_id;
  RETURN v_owner;
END $function$;
REVOKE ALL ON FUNCTION mf_opportunities.published_opportunity_owner(p_opp_id uuid) FROM PUBLIC;

-- mf_orgs.corroborate_credit(p_bearer bytea, p_credit_id uuid, p_evidence_ref text)
CREATE OR REPLACE FUNCTION mf_orgs.corroborate_credit(p_bearer bytea, p_credit_id uuid, p_evidence_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid;
  rec mf_orgs.screen_credit%ROWTYPE;
  proj_owner uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  actor := mf_engagements.require_active_actor(p_bearer);
  SELECT * INTO rec FROM mf_orgs.screen_credit WHERE id = p_credit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREDIT_NOT_FOUND'; END IF;
  IF rec.project_id IS NULL THEN RAISE EXCEPTION 'PROJECT_REQUIRED_FOR_VERIFICATION' USING ERRCODE = '22023'; END IF;
  IF rec.account_id = actor THEN RAISE EXCEPTION 'SELF_CONFIRMATION_DENIED' USING ERRCODE = '42501'; END IF;
  SELECT owner_id INTO proj_owner FROM mf_opportunities.project WHERE id = rec.project_id;
  IF proj_owner IS NULL OR proj_owner <> actor THEN
    RAISE EXCEPTION 'PROJECT_OWNER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_orgs.screen_credit
  SET status = 'VERIFIED', corroborated_by = actor, corroborated_at = clock_timestamp(),
      evidence_ref = nullif(btrim(p_evidence_ref), ''), version = version + 1, updated_at = clock_timestamp()
  WHERE id = p_credit_id;
  INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id, details)
  VALUES (actor, 'CREDIT_VERIFIED', p_credit_id, jsonb_build_object('projectId', rec.project_id));
  RETURN jsonb_build_object('id', p_credit_id, 'status', 'VERIFIED', 'corroboratedBy', actor);
END $function$;
REVOKE ALL ON FUNCTION mf_orgs.corroborate_credit(p_bearer bytea, p_credit_id uuid, p_evidence_ref text) FROM PUBLIC;

-- mf_orgs.finalize_owner_transfer(p_bearer bytea, p_transfer_id uuid)
CREATE OR REPLACE FUNCTION mf_orgs.finalize_owner_transfer(p_bearer bytea, p_transfer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  reviewer uuid;
  tr mf_orgs.owner_transfer_request%ROWTYPE;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  reviewer := mf_governance.require_privileged_operator(p_bearer, 'governance');
  SELECT * INTO tr FROM mf_orgs.owner_transfer_request WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANSFER_NOT_FOUND'; END IF;
  IF tr.status <> 'PENDING_REVIEWER' OR tr.incoming_approved_at IS NULL THEN
    RAISE EXCEPTION 'DUAL_APPROVAL_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF reviewer IN (tr.from_owner_id, tr.to_owner_id) THEN
    RAISE EXCEPTION 'INDEPENDENT_REVIEWER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_opportunities.project
  SET owner_id = tr.to_owner_id, updated_at = clock_timestamp()
  WHERE id = tr.project_id AND owner_id = tr.from_owner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OWNER_CHANGED_CONFLICT'; END IF;
  UPDATE mf_orgs.owner_transfer_request
  SET reviewer_id = reviewer, reviewer_approved_at = clock_timestamp(),
      status = 'COMPLETED', updated_at = clock_timestamp()
  WHERE id = p_transfer_id;
  INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id, details)
  VALUES (reviewer, 'OWNER_TRANSFER_COMPLETED', tr.project_id,
    jsonb_build_object('transferId', p_transfer_id, 'from', tr.from_owner_id, 'to', tr.to_owner_id));
  RETURN jsonb_build_object('id', p_transfer_id, 'projectId', tr.project_id, 'newOwnerId', tr.to_owner_id, 'status', 'COMPLETED');
END $function$;
REVOKE ALL ON FUNCTION mf_orgs.finalize_owner_transfer(p_bearer bytea, p_transfer_id uuid) FROM PUBLIC;

-- mf_pilot.evaluate_pilot_kill_switch(p_build_sha text)
CREATE OR REPLACE FUNCTION mf_pilot.evaluate_pilot_kill_switch(p_build_sha text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_open_leaks integer := 0;
  v_gate jsonb;
  v_gate_ok boolean := false;
  v_recovery_ok boolean := false;
  v_budget_paused boolean := false;
  v_reasons text[] := ARRAY[]::text[];
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT count(*)::int INTO v_open_leaks
  FROM mf_governance.security_incident
  WHERE status = 'OPEN' AND severity IN ('HIGH', 'CRITICAL');
  IF v_open_leaks > 0 THEN v_reasons := array_append(v_reasons, 'OPEN_LEAK_INCIDENT'); END IF;
  v_gate := mf_governance.check_beta_gate(p_build_sha);
  v_gate_ok := coalesce((v_gate->>'enrollmentOpen')::boolean, false);
  IF NOT v_gate_ok THEN v_reasons := array_append(v_reasons, 'BROKEN_OR_MISSING_RELEASE_PROOF'); END IF;
  SELECT EXISTS (
    SELECT 1 FROM mf_pilot.pilot_recovery_check
    WHERE tombstones_verified = true AND checked_at >= clock_timestamp() - interval '7 days'
  ) INTO v_recovery_ok;
  IF NOT v_recovery_ok THEN v_reasons := array_append(v_reasons, 'RECOVERY_CHECK_STALE_OR_MISSING'); END IF;
  SELECT high_watermark_paused INTO v_budget_paused
  FROM mf_governance.cohort_budget_state WHERE id = 1;
  IF coalesce(v_budget_paused, false) THEN v_reasons := array_append(v_reasons, 'COHORT_HIGH_WATERMARK_PAUSED'); END IF;
  RETURN jsonb_build_object(
    'buildSha', btrim(p_build_sha),
    'enrollmentPermitted', (cardinality(v_reasons) = 0),
    'stopReasons', v_reasons,
    'checks', jsonb_build_object(
      'openLeakIncidents', v_open_leaks,
      'releaseGateOpen', v_gate_ok,
      'recoveryFresh', v_recovery_ok,
      'budgetPaused', coalesce(v_budget_paused, false)
    )
  );
END $function$;
REVOKE ALL ON FUNCTION mf_pilot.evaluate_pilot_kill_switch(p_build_sha text) FROM PUBLIC;

-- mf_platform.claim_next_webhook_delivery()
CREATE OR REPLACE FUNCTION mf_platform.claim_next_webhook_delivery()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_row record;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT d.id, d.webhook_id, d.owner_id, d.event_type, d.payload_json, d.attempts,
           w.target_url, w.secret_envelope, w.enabled, w.event_types
    INTO v_row
    FROM mf_platform.outbound_webhook_delivery d
    JOIN mf_platform.outbound_webhook w ON w.id = d.webhook_id
    JOIN mf_identity.account a ON a.id = d.owner_id
    WHERE (
            d.status = 'PENDING'
            OR (d.status = 'PROCESSING' AND d.lease_until IS NOT NULL AND d.lease_until < pg_catalog.clock_timestamp())
          )
      AND (d.next_retry_at IS NULL OR d.next_retry_at <= pg_catalog.clock_timestamp())
      AND d.attempts < 5
      AND w.enabled = true
      AND a.lifecycle_status = 'ACTIVE'
    ORDER BY d.created_at ASC
    LIMIT 1
    FOR UPDATE OF d SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    UPDATE mf_platform.outbound_webhook_delivery
    SET status = 'PROCESSING',
        lease_until = pg_catalog.clock_timestamp() + interval '30 seconds'
    WHERE id = v_row.id;
    RETURN pg_catalog.jsonb_build_object(
        'deliveryId', v_row.id,
        'webhookId', v_row.webhook_id,
        'ownerId', v_row.owner_id,
        'eventType', v_row.event_type,
        'payload', v_row.payload_json,
        'attempts', v_row.attempts,
        'targetUrl', v_row.target_url,
        'secretEnvelope', v_row.secret_envelope
    );
END $function$;
REVOKE ALL ON FUNCTION mf_platform.claim_next_webhook_delivery() FROM PUBLIC;

-- mf_platform.complete_webhook_delivery(p_delivery_id uuid, p_status text, p_http_status integer, p_error text, p_retry_after_seconds integer)
CREATE OR REPLACE FUNCTION mf_platform.complete_webhook_delivery(p_delivery_id uuid, p_status text, p_http_status integer DEFAULT NULL::integer, p_error text DEFAULT NULL::text, p_retry_after_seconds integer DEFAULT NULL::integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_del mf_platform.outbound_webhook_delivery;
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, '')));
    v_attempts integer;
    v_next_retry timestamptz;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_delivery_id IS NULL THEN
        RETURN false;
    END IF;
    SELECT * INTO v_del
    FROM mf_platform.outbound_webhook_delivery d
    WHERE d.id = p_delivery_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    v_attempts := v_del.attempts + 1;
    IF v_status = 'SENT' THEN
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'SENT',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = NULL,
            lease_until = NULL,
            next_retry_at = NULL,
            delivered_at = pg_catalog.clock_timestamp()
        WHERE id = p_delivery_id;
    ELSIF v_status = 'BLOCKED_SSRF' THEN
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'BLOCKED_SSRF',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = pg_catalog.left(coalesce(p_error, 'SSRF_BLOCKED'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;
    ELSIF v_status = 'RETRY' AND v_attempts < 5 THEN
        v_next_retry := pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => greatest(1, least(coalesce(p_retry_after_seconds, 60), 3600)));
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'PENDING',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = pg_catalog.left(coalesce(p_error, 'TRANSIENT_ERROR'), 300),
            lease_until = NULL,
            next_retry_at = v_next_retry
        WHERE id = p_delivery_id;
    ELSE
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'FAILED',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;
    END IF;
    RETURN true;
END $function$;
REVOKE ALL ON FUNCTION mf_platform.complete_webhook_delivery(p_delivery_id uuid, p_status text, p_http_status integer, p_error text, p_retry_after_seconds integer) FROM PUBLIC;

-- mf_platform.hydrate_realtime_event(p_table text, p_id uuid)
CREATE OR REPLACE FUNCTION mf_platform.hydrate_realtime_event(p_table text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_res jsonb;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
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
            'replyToPostId', cp.reply_to_post_id,
            'body', CASE
                WHEN cp.burned_at IS NOT NULL THEN '[BURNED]'
                WHEN (cp.burn_on_read OR cp.is_ephemeral) THEN '[BURN_ON_READ]'
                ELSE cp.body
            END,
            'burnedAt', cp.burned_at,
            'burnOnRead', cp.burn_on_read,
            'burnTtlSeconds', cp.burn_ttl_seconds,
            'revealedAt', cp.revealed_at,
            'burnExpiresAt', cp.burn_expires_at,
            'isPinned', cp.is_pinned,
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
                'subcommunityId', fp.subcommunity_id,
                'postKind', fp.post_kind,
                'title', fp.title,
                'tags', pg_catalog.to_jsonb(fp.tags),
                'visibility', fp.visibility,
                'moderationState', fp.moderation_state,
                'replyToPostId', fp.reply_to_post_id,
                'rootPostId', fp.root_post_id,
                'threadPosition', fp.thread_position,
                'contentWarning', fp.content_warning,
                'language', fp.language,
                'hashtags', pg_catalog.to_jsonb(fp.hashtags),
                'mentionAccountIds', pg_catalog.to_jsonb(fp.mention_account_ids),
                'likeCount', fp.like_count,
                'repostCount', fp.repost_count,
                'quoteCount', fp.quote_count,
                'replyCount', fp.reply_count,
                'revision', fp.revision,
                'editedAt', fp.edited_at,
                'deletedAt', fp.deleted_at,
                'pollId', fp.poll_id,
                'createdAt', fp.created_at
            )
            || CASE
                WHEN fp.moderation_state <> 'VISIBLE' OR fp.deleted_at IS NOT NULL THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('body', fp.body)
               END
            || CASE
                WHEN fp.deleted_at IS NOT NULL OR fp.moderation_state <> 'VISIBLE'
                    THEN pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
                WHEN fp.visibility = 'PUBLIC' THEN (
                    CASE
                        WHEN mf_community.get_private_subcommunity_recipients(fp.subcommunity_id) IS NULL
                            THEN '{}'::jsonb
                        ELSE pg_catalog.jsonb_build_object(
                            'recipientIds',
                            pg_catalog.to_jsonb(mf_community.get_private_subcommunity_recipients(fp.subcommunity_id))
                        )
                    END
                )
                WHEN fp.visibility = 'FOLLOWERS'
                    THEN pg_catalog.jsonb_build_object(
                        'recipientIds',
                        coalesce((
                            SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                            FROM (
                                SELECT fp.author_id AS acct_id
                                UNION
                                SELECT fe.follower_id AS acct_id
                                FROM mf_community.follow_edge fe
                                WHERE fe.target_id = fp.author_id
                            ) u
                            WHERE mf_community.get_private_subcommunity_recipients(fp.subcommunity_id) IS NULL
                               OR u.acct_id = ANY(mf_community.get_private_subcommunity_recipients(fp.subcommunity_id))
                        ), pg_catalog.jsonb_build_array(fp.author_id))
                    )
                WHEN fp.visibility = 'DIRECT'
                    THEN pg_catalog.jsonb_build_object(
                        'recipientIds',
                        coalesce((
                            SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                            FROM (
                                SELECT fp.author_id AS acct_id
                                UNION
                                SELECT m_id AS acct_id
                                FROM pg_catalog.unnest(fp.mention_account_ids) AS m_id
                            ) u
                            WHERE mf_community.get_private_subcommunity_recipients(fp.subcommunity_id) IS NULL
                               OR u.acct_id = ANY(mf_community.get_private_subcommunity_recipients(fp.subcommunity_id))
                        ), pg_catalog.jsonb_build_array(fp.author_id))
                    )
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
               END
        ) INTO v_res
        FROM mf_community.feed_post fp
        WHERE fp.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.quote_post' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', qp.id,
                'quotingPostId', qp.quoting_post_id,
                'quotedPostId', qp.quoted_post_id,
                'consentStatus', qp.consent_status,
                'detachedAt', qp.detached_at
            )
            || CASE
                WHEN qing.visibility = 'PUBLIC' AND qing.moderation_state = 'VISIBLE' AND qing.deleted_at IS NULL
                     AND mf_community.get_private_subcommunity_recipients(qing.subcommunity_id) IS NULL
                    THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object(
                    'recipientIds',
                    coalesce((
                        SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                        FROM (
                            SELECT qp.author_id AS acct_id
                            UNION
                            SELECT qed.author_id AS acct_id
                        ) u
                        WHERE u.acct_id IS NOT NULL
                    ), pg_catalog.jsonb_build_array(qp.author_id))
                )
               END
        ) INTO v_res
        FROM mf_community.quote_post qp
        JOIN mf_community.feed_post qing ON qing.id = qp.quoting_post_id
        JOIN mf_community.feed_post qed ON qed.id = qp.quoted_post_id
        WHERE qp.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.threadgate_policy' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'postId', tp.post_id,
                'ownerId', tp.owner_id,
                'replyScope', tp.reply_scope,
                'allowQuotes', tp.allow_quotes,
                'quoteApprovalMode', tp.quote_approval_mode,
                'hiddenReplyIds', pg_catalog.to_jsonb(tp.hidden_reply_ids)
            )
            || CASE
                WHEN fp.visibility = 'PUBLIC' AND fp.moderation_state = 'VISIBLE' AND fp.deleted_at IS NULL
                     AND mf_community.get_private_subcommunity_recipients(fp.subcommunity_id) IS NULL
                    THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(tp.owner_id))
               END
        ) INTO v_res
        FROM mf_community.threadgate_policy tp
        JOIN mf_community.feed_post fp ON fp.id = tp.post_id
        WHERE tp.post_id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.creative_poll' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'pollId', cp.id,
                'postId', cp.post_id,
                'closedAt', cp.closed_at,
                'closesAt', cp.closes_at
            )
            || CASE
                WHEN fp.id IS NOT NULL
                     AND (fp.visibility <> 'PUBLIC' OR fp.moderation_state <> 'VISIBLE' OR fp.deleted_at IS NOT NULL
                          OR mf_community.get_private_subcommunity_recipients(fp.subcommunity_id) IS NOT NULL)
                    THEN pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
                ELSE '{}'::jsonb
               END
        ) INTO v_res
        FROM mf_community.creative_poll cp
        LEFT JOIN mf_community.feed_post fp ON fp.id = cp.post_id
        WHERE cp.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.feed_like' OR p_table = 'mf_community.feed_repost' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'postId', fp.id,
                'likeCount', fp.like_count,
                'repostCount', fp.repost_count
            )
            || CASE
                WHEN fp.visibility = 'PUBLIC' AND fp.moderation_state = 'VISIBLE' AND fp.deleted_at IS NULL
                     AND mf_community.get_private_subcommunity_recipients(fp.subcommunity_id) IS NULL
                    THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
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
                WHEN p.visibility = 'PUBLIC' AND p.moderation_state = 'VISIBLE' THEN (
                    CASE
                        WHEN mf_community.get_private_subcommunity_recipients(p.subcommunity_id) IS NULL THEN NULL
                        ELSE pg_catalog.to_jsonb(mf_community.get_private_subcommunity_recipients(p.subcommunity_id))
                    END
                )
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
            'actorId', ni.actor_id,
            'sourceKind', ni.source_kind,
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
    ELSIF p_table = 'mf_hiring.notification_request' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', nr.id,
            'accountId', nr.account_id,
            'senderId', nr.sender_id,
            'notificationsCount', nr.notifications_count,
            'status', nr.status,
            'latestEventType', nr.latest_event_type,
            'latestTitle', nr.latest_title,
            'latestSummary', nr.latest_summary,
            'latestResourceRef', nr.latest_resource_ref,
            'updatedAt', nr.updated_at,
            'recipientIds', pg_catalog.jsonb_build_array(nr.account_id)
        ) INTO v_res
        FROM mf_hiring.notification_request nr
        WHERE nr.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.workspace_channel' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', wc.id,
            'slug', wc.slug,
            'displayName', wc.display_name,
            'channelType', wc.channel_type,
            'creatorId', wc.creator_id,
            'purpose', wc.purpose,
            'discoverable', wc.discoverable,
            'archivedAt', wc.archived_at,
            'createdAt', wc.created_at,
            'updatedAt', wc.updated_at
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
    ELSIF p_table = 'mf_community.post_reaction' THEN
        SELECT pg_catalog.jsonb_build_object(
            'postId', cp.id,
            'channelId', cp.channel_id
        ) INTO v_res
        FROM mf_community.channel_post cp
        WHERE cp.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.channel_bookmark' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', cb.id,
            'channelId', cb.channel_id,
            'displayName', cb.display_name,
            'url', cb.url,
            'emoji', cb.emoji,
            'sortOrder', cb.sort_order,
            'bookmarkType', cb.bookmark_type,
            'createdBy', cb.created_by,
            'createdAt', cb.created_at,
            'updatedAt', cb.updated_at
        ) INTO v_res
        FROM mf_community.channel_bookmark cb
        WHERE cb.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.channel_join_request' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', jr.id,
            'channelId', jr.channel_id,
            'requesterId', jr.requester_id,
            'status', jr.status,
            'decidedBy', jr.decided_by,
            'createdAt', jr.created_at,
            'recipientIds', coalesce((
                SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                FROM (
                    SELECT jr.requester_id AS acct_id
                    UNION
                    SELECT cm.account_id AS acct_id
                    FROM mf_community.channel_member cm
                    WHERE cm.channel_id = jr.channel_id AND cm.role IN ('owner', 'admin')
                    UNION
                    SELECT wc.creator_id AS acct_id
                    FROM mf_community.workspace_channel wc
                    WHERE wc.id = jr.channel_id
                ) u
            ), pg_catalog.jsonb_build_array(jr.requester_id))
        ) INTO v_res
        FROM mf_community.channel_join_request jr
        WHERE jr.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.post_acknowledgement' THEN
        SELECT pg_catalog.jsonb_build_object(
            'postId', cp.id,
            'channelId', cp.channel_id
        ) INTO v_res
        FROM mf_community.channel_post cp
        WHERE cp.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.server_draft' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', sd.id,
            'ownerId', sd.owner_id,
            'scope', sd.scope,
            'targetId', sd.target_id,
            'rootPostId', sd.root_post_id,
            'payload', sd.payload,
            'version', sd.version,
            'connectionId', sd.connection_id,
            'updatedAt', sd.updated_at,
            'recipientIds', pg_catalog.jsonb_build_array(sd.owner_id)
        ) INTO v_res
        FROM mf_community.server_draft sd
        WHERE sd.id = p_id;
        RETURN v_res;
    -- M5 Publishing Tables (with C2 private-subcommunity scoping)
    ELSIF p_table = 'mf_community.article' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', a.id,
                'authorId', a.author_id,
                'seriesId', a.series_id,
                'organizationId', a.organization_id,
                'subcommunityId', a.subcommunity_id,
                'slug', a.slug,
                'title', a.title,
                'summary', a.summary,
                'tags', pg_catalog.to_jsonb(a.tags),
                'canonicalUrl', a.canonical_url,
                'coverImageUrl', a.cover_image_url,
                'coverMediaId', a.cover_media_id,
                'aiDisclosureLevel', a.ai_disclosure_level,
                'status', a.status,
                'readingTimeMinutes', a.reading_time_minutes,
                'wordCount', a.word_count,
                'seriesPosition', a.series_position,
                'revision', a.revision,
                'publishedAt', a.published_at,
                'createdAt', a.created_at,
                'updatedAt', a.updated_at,
                'editedAt', a.edited_at
            )
            || CASE
                WHEN a.status = 'PUBLISHED' THEN (
                    CASE
                        WHEN mf_community.get_private_subcommunity_recipients(a.subcommunity_id) IS NULL
                            THEN '{}'::jsonb
                        ELSE pg_catalog.jsonb_build_object(
                            'recipientIds',
                            pg_catalog.to_jsonb(mf_community.get_private_subcommunity_recipients(a.subcommunity_id))
                        )
                    END
                )
                ELSE pg_catalog.jsonb_build_object(
                    'recipientIds',
                    coalesce((
                        SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                        FROM (
                            SELECT a.author_id AS acct_id
                            UNION
                            SELECT ac.coauthor_id AS acct_id
                            FROM mf_community.article_coauthor ac
                            WHERE ac.article_id = a.id
                              AND ac.status = 'ACCEPTED'
                        ) u
                    ), pg_catalog.jsonb_build_array(a.author_id))
                )
               END
        ) INTO v_res
        FROM mf_community.article a
        WHERE a.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.article_coauthor' THEN
        SELECT pg_catalog.jsonb_build_object(
            'articleId', a.id,
            'authorId', a.author_id,
            'coauthors', coalesce((
                SELECT pg_catalog.jsonb_agg(
                    pg_catalog.jsonb_build_object(
                        'coauthorId', ac.coauthor_id,
                        'status', ac.status
                    )
                    ORDER BY ac.created_at ASC, ac.coauthor_id ASC
                )
                FROM mf_community.article_coauthor ac
                WHERE ac.article_id = a.id
            ), '[]'::jsonb)
        ) INTO v_res
        FROM mf_community.article a
        WHERE a.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.article_context_note' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', cn.id,
                'articleId', cn.article_id,
                'authorId', cn.author_id,
                'noteText', cn.note_text,
                'noteKind', cn.note_kind,
                'status', cn.status,
                'moderatedBy', cn.moderated_by,
                'moderatedAt', cn.moderated_at,
                'createdAt', cn.created_at,
                'updatedAt', cn.updated_at
            )
            || CASE
                WHEN cn.status = 'PUBLISHED' AND a.status = 'PUBLISHED' THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object(
                    'recipientIds',
                    CASE
                        WHEN a.author_id <> cn.author_id
                            THEN pg_catalog.jsonb_build_array(a.author_id, cn.author_id)
                        ELSE pg_catalog.jsonb_build_array(cn.author_id)
                    END
                )
               END
        ) INTO v_res
        FROM mf_community.article_context_note cn
        JOIN mf_community.article a ON a.id = cn.article_id
        WHERE cn.id = p_id;
        RETURN v_res;
    -- M6 Discovery Tables
    ELSIF p_table = 'mf_community.starter_pack' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', sp.id,
            'creatorId', sp.creator_id,
            'slug', sp.slug,
            'title', sp.title,
            'description', sp.description,
            'memberAccountIds', pg_catalog.to_jsonb(sp.member_account_ids),
            'feedIds', pg_catalog.to_jsonb(sp.feed_ids),
            'bulkFollowCount', sp.bulk_follow_count,
            'createdAt', sp.created_at,
            'updatedAt', sp.updated_at
        ) INTO v_res
        FROM mf_community.starter_pack sp
        WHERE sp.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.curated_collection' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', cc.id,
                'ownerId', cc.owner_id,
                'slug', cc.slug,
                'title', cc.title,
                'description', cc.description,
                'visibility', cc.visibility,
                'itemKind', cc.item_kind,
                'itemIds', pg_catalog.to_jsonb(cc.item_ids),
                'createdAt', cc.created_at,
                'updatedAt', cc.updated_at
            )
            || CASE
                WHEN cc.visibility = 'public' THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(cc.owner_id))
               END
        ) INTO v_res
        FROM mf_community.curated_collection cc
        WHERE cc.id = p_id;
        RETURN v_res;
    -- M7 Rich Media Metadata (strictly owner-scoped)
    ELSIF p_table = 'mf_uploads.media_metadata' THEN
        SELECT pg_catalog.jsonb_build_object(
            'mediaId', mm.media_id,
            'ownerId', mm.owner_id,
            'scanStatus', mm.scan_status,
            'processingStatus', mm.processing_status,
            'processingError', mm.processing_error,
            'mediaKind', mm.media_kind,
            'mimeType', mm.mime_type,
            'blurhash', mm.blurhash,
            'dominantColor', mm.dominant_color,
            'width', mm.width,
            'height', mm.height,
            'aspectRatio', mm.aspect_ratio,
            'focalX', mm.focal_x,
            'focalY', mm.focal_y,
            'altText', mm.alt_text,
            'extractionStatus', mm.extraction_status,
            'extractedTextPreview', CASE
                WHEN mm.scan_status = 'CLEARED' THEN pg_catalog.left(coalesce(mm.extracted_text, ''), 300)
                ELSE ''
            END,
            'pageCount', mm.page_count,
            'recipientIds', pg_catalog.jsonb_build_array(mm.owner_id)
        ) INTO v_res
        FROM mf_uploads.media_metadata mm
        WHERE mm.media_id = p_id;
        RETURN v_res;
    -- M8 Moderation, Warnings & Compliance Tables (strictly scoped)
    ELSIF p_table = 'mf_governance.account_warning' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', aw.id,
            'accountId', aw.account_id,
            'severity', aw.severity,
            'status', aw.status,
            'reason', aw.reason,
            'reversible', aw.reversible,
            'appealDecision', aw.appeal_decision,
            'expiresAt', aw.expires_at,
            'createdAt', aw.created_at,
            'recipientIds', pg_catalog.jsonb_build_array(aw.account_id)
        ) INTO v_res
        FROM mf_governance.account_warning aw
        WHERE aw.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_governance.content_flag' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', cf.id,
            'targetType', cf.target_type,
            'targetId', cf.target_id,
            'reporterId', cf.reporter_id,
            'reason', cf.reason,
            'status', cf.status,
            'classifierLabel', cf.classifier_label,
            'classifierScore', cf.classifier_score,
            'updatedAt', cf.updated_at,
            'recipientIds', coalesce((
                SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                FROM (
                    SELECT cf.reporter_id AS acct_id
                    UNION
                    SELECT g.account_id AS acct_id
                    FROM mf_profile.admin_capability g
                    WHERE g.capability = 'governance'
                      AND g.starts_at <= pg_catalog.clock_timestamp()
                      AND g.expires_at > pg_catalog.clock_timestamp()
                ) u
            ), pg_catalog.jsonb_build_array(cf.reporter_id))
        ) INTO v_res
        FROM mf_governance.content_flag cf
        WHERE cf.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_governance.compliance_export_job' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', cej.id,
            'requestedBy', cej.requested_by,
            'scope', cej.scope,
            'format', cej.format,
            'status', cej.status,
            'rowCount', cej.row_count,
            'completedAt', cej.completed_at,
            'recipientIds', pg_catalog.jsonb_build_array(cej.requested_by)
        ) INTO v_res
        FROM mf_governance.compliance_export_job cej
        WHERE cej.id = p_id;
        RETURN v_res;
    -- M9 Subcommunities, Slash Commands, Podcasts, Event Sessions & Org Leads
    ELSIF p_table = 'mf_community.subcommunity' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', sc.id,
                'slug', sc.slug,
                'displayName', sc.display_name,
                'ownerId', sc.owner_id,
                'domain', sc.domain,
                'isRoot', sc.is_root,
                'defaultLocale', sc.default_locale,
                'discoverable', sc.discoverable,
                'cacheVersion', sc.cache_version,
                'createdAt', sc.created_at,
                'updatedAt', sc.updated_at
            )
            || CASE
                WHEN sc.discoverable = true THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object(
                    'recipientIds',
                    pg_catalog.to_jsonb(mf_community.get_private_subcommunity_recipients(sc.id))
                )
               END
        ) INTO v_res
        FROM mf_community.subcommunity sc
        WHERE sc.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_community.slash_command_execution' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', ex.id,
            'commandId', ex.command_id,
            'callerId', ex.caller_id,
            'channelId', ex.channel_id,
            'commandText', ex.command_text,
            'httpStatus', ex.http_status,
            'blockedSsrf', ex.blocked_ssrf,
            'responseType', ex.response_type,
            'responseText', ex.response_text,
            'createdAt', ex.created_at,
            'recipientIds', pg_catalog.jsonb_build_array(ex.caller_id)
        ) INTO v_res
        FROM mf_community.slash_command_execution ex
        WHERE ex.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_events.podcast_show' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', ps.id,
                'ownerId', ps.owner_id,
                'slug', ps.slug,
                'title', ps.title,
                'feedUrl', ps.feed_url,
                'published', ps.published,
                'lastIngestStatus', ps.last_ingest_status,
                'lastIngestedAt', ps.last_ingested_at,
                'updatedAt', ps.updated_at
            )
            || CASE
                WHEN ps.published = true THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(ps.owner_id))
               END
        ) INTO v_res
        FROM mf_events.podcast_show ps
        WHERE ps.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_events.event_session' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', es.id,
                'eventId', es.event_id,
                'parentSessionId', es.parent_session_id,
                'title', es.title,
                'description', es.description,
                'trackName', es.track_name,
                'speakerNames', pg_catalog.to_jsonb(es.speaker_names),
                'speakerHandles', pg_catalog.to_jsonb(es.speaker_handles),
                'roomOrArea', es.room_or_area,
                'sortOrder', es.sort_order,
                'startsAt', es.starts_at,
                'endsAt', es.ends_at,
                'streamUrl', NULL
            )
            || CASE
                WHEN ce.status = 'PUBLISHED' THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(ce.organizer_id))
               END
        ) INTO v_res
        FROM mf_events.event_session es
        JOIN mf_events.community_event ce ON ce.id = es.event_id
        WHERE es.id = p_id;
        RETURN v_res;
    ELSIF p_table = 'mf_orgs.org_lead_submission' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', ls.id,
            'orgId', ls.org_id,
            'showcasePageId', ls.showcase_page_id,
            'submitterId', ls.submitter_id,
            'preferredContact', ls.preferred_contact,
            'status', ls.status,
            'reviewedBy', ls.reviewed_by,
            'reviewedAt', ls.reviewed_at,
            'createdAt', ls.created_at,
            'updatedAt', ls.updated_at,
            'recipientIds', pg_catalog.jsonb_build_array(op.owner_id)
        ) INTO v_res
        FROM mf_orgs.org_lead_submission ls
        JOIN mf_orgs.org_profile op ON op.id = ls.org_id
        WHERE ls.id = p_id;
        RETURN v_res;
    END IF;
    RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION mf_platform.hydrate_realtime_event(p_table text, p_id uuid) FROM PUBLIC;

-- mf_platform.resolve_outbox_recipient_email(p_event_id text)
CREATE OR REPLACE FUNCTION mf_platform.resolve_outbox_recipient_email(p_event_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_recipient uuid;
  v_email text;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT nullif(o.payload->>'recipientId', '')::uuid INTO v_recipient
  FROM mf_platform.outbox_event o
  WHERE o.event_id = p_event_id;
  IF v_recipient IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT a.email_normalized INTO v_email
  FROM mf_identity.account a
  WHERE a.id = v_recipient AND a.lifecycle_status = 'ACTIVE';
  RETURN v_email;
END $function$;
REVOKE ALL ON FUNCTION mf_platform.resolve_outbox_recipient_email(p_event_id text) FROM PUBLIC;

-- mf_platform.sync_safelink_cursor(p_cursor text)
CREATE OR REPLACE FUNCTION mf_platform.sync_safelink_cursor(p_cursor text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_prev text;
    v_next text;
    v_trimmed text := nullif(pg_catalog.btrim(coalesce(p_cursor, '')), '');
    v_max_id bigint;
    v_next_num bigint;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT sc.cursor INTO v_prev
    FROM mf_platform.safelink_cursor sc
    WHERE sc.id = 1
    FOR UPDATE;
    SELECT coalesce(max(sr.id), 0) INTO v_max_id
    FROM mf_platform.safelink_rule sr;
    IF v_trimmed IS NOT NULL AND v_trimmed !~ '^[0-9]+$' THEN
        v_next := v_trimmed;
    ELSE
        v_next_num := greatest(
            CASE WHEN v_prev ~ '^[0-9]+$' THEN v_prev::bigint ELSE 0 END,
            v_max_id,
            CASE WHEN v_trimmed IS NOT NULL THEN v_trimmed::bigint ELSE 0 END
        );
        v_next := v_next_num::text;
    END IF;
    INSERT INTO mf_platform.safelink_cursor (id, cursor, updated_at)
    VALUES (1, v_next, pg_catalog.clock_timestamp())
    ON CONFLICT (id) DO UPDATE
    SET cursor = EXCLUDED.cursor,
        updated_at = EXCLUDED.updated_at;
    RETURN pg_catalog.jsonb_build_object(
        'cursor', v_next,
        'previousCursor', coalesce(v_prev, '0')
    );
END $function$;
REVOKE ALL ON FUNCTION mf_platform.sync_safelink_cursor(p_cursor text) FROM PUBLIC;

-- mf_prodops.approve_expense_claim(p_bearer bytea, p_claim_id uuid, p_stage integer)
CREATE OR REPLACE FUNCTION mf_prodops.approve_expense_claim(p_bearer bytea, p_claim_id uuid, p_stage integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid;
  c mf_prodops.expense_claim%ROWTYPE;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  actor := mf_engagements.require_active_actor(p_bearer);
  SELECT * INTO c FROM mf_prodops.expense_claim WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_NOT_FOUND'; END IF;
  IF NOT mf_prodops.is_project_participant(c.project_id, actor) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF c.claimant_id = actor THEN RAISE EXCEPTION 'SELF_APPROVAL_DENIED' USING ERRCODE = '42501'; END IF;
  IF p_stage = 1 AND c.status = 'SUBMITTED' THEN
    UPDATE mf_prodops.expense_claim SET first_approver_id = actor, status = 'FIRST_APPROVED', updated_at = pg_catalog.clock_timestamp() WHERE id = p_claim_id;
    RETURN pg_catalog.jsonb_build_object('id', p_claim_id, 'status', 'FIRST_APPROVED', 'paymentExecuted', false);
  ELSIF p_stage = 2 AND c.status = 'FIRST_APPROVED' THEN
    IF c.first_approver_id = actor THEN RAISE EXCEPTION 'DISTINCT_SECOND_APPROVER_REQUIRED' USING ERRCODE = '42501'; END IF;
    UPDATE mf_prodops.expense_claim SET second_approver_id = actor, status = 'APPROVED_NO_PAYOUT', updated_at = pg_catalog.clock_timestamp() WHERE id = p_claim_id;
    RETURN pg_catalog.jsonb_build_object('id', p_claim_id, 'status', 'APPROVED_NO_PAYOUT', 'paymentExecuted', false);
  END IF;
  RAISE EXCEPTION 'INVALID_APPROVAL_STAGE' USING ERRCODE = '22023';
END $function$;
REVOKE ALL ON FUNCTION mf_prodops.approve_expense_claim(p_bearer bytea, p_claim_id uuid, p_stage integer) FROM PUBLIC;

-- mf_prodops.decide_doc_change_approval(p_bearer bytea, p_approval_id uuid, p_decision text)
CREATE OR REPLACE FUNCTION mf_prodops.decide_doc_change_approval(p_bearer bytea, p_approval_id uuid, p_decision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid;
  v_decision text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_decision, '')));
  v_row mf_prodops.doc_change_approval%ROWTYPE;
  v_authorized boolean := false;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023';
  END IF;
  actor := mf_engagements.require_active_actor(p_bearer);
  SELECT * INTO v_row FROM mf_prodops.doc_change_approval WHERE id = p_approval_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_NOT_FOUND';
  END IF;
  IF v_row.status <> 'PENDING' THEN
    RAISE EXCEPTION 'APPROVAL_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  v_authorized := EXISTS (
    SELECT 1 FROM mf_opportunities.project p
    WHERE p.id = v_row.project_id AND p.owner_id = actor
  ) OR EXISTS (
    SELECT 1 FROM mf_hiring.project_delegate d
    WHERE d.project_id = v_row.project_id
      AND d.delegate_id = actor
      AND d.scope = 'COORDINATOR'
      AND d.revoked_at IS NULL
      AND d.starts_at <= pg_catalog.clock_timestamp()
      AND d.expires_at > pg_catalog.clock_timestamp()
  ) OR EXISTS (
    SELECT 1
    FROM mf_vault.vault_grant g
    JOIN mf_vault.studio_vault v ON v.id = g.vault_id
    WHERE v.project_id = v_row.project_id
      AND g.grantee_id = actor
      AND g.scope = 'MANAGE_CREW'
      AND g.revoked_at IS NULL
      AND g.starts_at <= pg_catalog.clock_timestamp()
      AND g.expires_at > pg_catalog.clock_timestamp()
  );
  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF actor = v_row.requested_by THEN
    RAISE EXCEPTION 'SELF_APPROVAL_DENIED' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_prodops.doc_change_approval
  SET status = v_decision,
      approver_id = actor,
      decided_at = pg_catalog.clock_timestamp()
  WHERE id = p_approval_id
  RETURNING * INTO v_row;
  INSERT INTO mf_prodops.activity_event(project_id, actor_id, event_type, summary)
  VALUES (
    v_row.project_id,
    actor,
    'DOC_CHANGE_' || v_decision,
    'Doc change ' || v_decision || ' for ' || v_row.document_id::text
  );
  RETURN pg_catalog.to_jsonb(v_row);
END $function$;
REVOKE ALL ON FUNCTION mf_prodops.decide_doc_change_approval(p_bearer bytea, p_approval_id uuid, p_decision text) FROM PUBLIC;

-- mf_profile.b04_admin(bearer bytea, cap text, payload jsonb)
CREATE OR REPLACE FUNCTION mf_profile.b04_admin(bearer bytea, cap text, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  actor uuid;
  node mf_profile.taxonomy_node%ROWTYPE;
  successor mf_profile.taxonomy_node%ROWTYPE;
  item mf_profile.portfolio_item%ROWTYPE;
  action text := payload->>'action';
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' OR cap NOT IN ('taxonomy', 'reels') THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
    JOIN mf_profile.admin_capability g ON g.account_id = s.account_id AND g.capability = cap
    WHERE s.token_sha256 = bearer AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
      AND s.epoch = a.revocation_epoch AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > clock_timestamp()
      AND g.starts_at <= clock_timestamp() AND g.expires_at > clock_timestamp()
      AND EXISTS (SELECT FROM mf_identity.mfa_assertion m WHERE m.session_id = s.id
        AND m.account_id = s.account_id AND m.issuer = s.issuer AND m.subject = s.subject
        AND m.audience = s.audience AND m.revoked_at IS NULL AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp() AND m.amr && ARRAY['totp', 'mfa'])
    FOR UPDATE OF g;
  IF actor IS NULL THEN RAISE EXCEPTION 'Denied' USING ERRCODE = '42501'; END IF;
  IF action = 'LIST' THEN
    IF cap = 'taxonomy' THEN
      RETURN jsonb_build_object(
        'nodes', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id), '[]') FROM mf_profile.taxonomy_node t),
        'history', (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY node_id, revision), '[]') FROM mf_profile.taxonomy_history h)
      );
    ELSE
      RETURN jsonb_build_object(
        'items', (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY created_at), '[]')
          FROM (SELECT id, title, account_id, reel_url, reference_status, rights_declared, preview_allowed, created_at
                FROM mf_profile.portfolio_item WHERE reel_url IS NOT NULL ORDER BY created_at DESC LIMIT 200) p)
      );
    END IF;
  END IF;
  IF cap = 'taxonomy' THEN
    SELECT * INTO node FROM mf_profile.taxonomy_node WHERE id = payload->>'id' FOR UPDATE;
    IF node.id IS NULL OR node.retired THEN RAISE EXCEPTION 'Unknown active node' USING ERRCODE = '22023'; END IF;
    IF node.revision IS DISTINCT FROM (payload->>'expectedRevision')::integer THEN RAISE EXCEPTION 'Revision conflict' USING ERRCODE = '40001'; END IF;
    IF action = 'EDIT' THEN
      IF nullif(btrim(payload->>'label'), '') IS NULL OR jsonb_typeof(payload->'localizedLabels') IS DISTINCT FROM 'object' OR jsonb_typeof(payload->'aliases') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid edit' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT FROM jsonb_each(payload->'localizedLabels') WHERE jsonb_typeof(value) <> 'string')
        OR EXISTS (SELECT FROM jsonb_array_elements(payload->'aliases') WHERE jsonb_typeof(value) <> 'string') THEN
        RAISE EXCEPTION 'Labels and aliases must be text' USING ERRCODE = '22023';
      END IF;
      IF payload ? 'department' AND NOT EXISTS (SELECT FROM mf_profile.taxonomy_node WHERE department = payload->>'department') THEN
        RAISE EXCEPTION 'Invalid department' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_profile.taxonomy_node
        SET label = payload->>'label',
            department = coalesce(payload->>'department', department),
            localized_labels = payload->'localizedLabels',
            aliases = ARRAY(SELECT jsonb_array_elements_text(payload->'aliases')),
            revision = revision + 1
        WHERE id = node.id;
    ELSIF action = 'MERGE' THEN
      SELECT * INTO successor FROM mf_profile.taxonomy_node WHERE id = payload->>'successorId' FOR UPDATE;
      IF successor.id IS NULL OR successor.retired OR successor.id = node.id THEN
        RAISE EXCEPTION 'Invalid successor' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_profile.taxonomy_node
        SET aliases = ARRAY(SELECT DISTINCT unnest(aliases || node.aliases || ARRAY[node.id, node.label])),
            revision = revision + 1
        WHERE id = successor.id;
      INSERT INTO mf_profile.taxonomy_history SELECT id, revision, to_jsonb(t) FROM mf_profile.taxonomy_node t WHERE id = successor.id;
      UPDATE mf_profile.taxonomy_node SET retired = true, successor_id = successor.id, revision = revision + 1 WHERE id = node.id;
    ELSE
      RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
    END IF;
    INSERT INTO mf_profile.taxonomy_history SELECT id, revision, to_jsonb(t) FROM mf_profile.taxonomy_node t WHERE id = node.id;
  ELSE
    SELECT * INTO item FROM mf_profile.portfolio_item WHERE id = (payload->>'id')::uuid AND reel_url IS NOT NULL FOR UPDATE;
    IF item.id IS NULL OR item.account_id = actor THEN RAISE EXCEPTION 'Denied' USING ERRCODE = '42501'; END IF;
    IF action IS NULL OR action NOT IN ('APPROVE', 'REJECT', 'WITHDRAW') OR (action = 'APPROVE' AND NOT item.rights_declared) THEN
      RAISE EXCEPTION 'Invalid decision' USING ERRCODE = '22023';
    END IF;
    UPDATE mf_profile.portfolio_item
      SET reference_status = CASE action WHEN 'APPROVE' THEN 'APPROVED' WHEN 'REJECT' THEN 'REJECTED' ELSE 'WITHDRAWN' END,
          preview_allowed = (action = 'APPROVE')
      WHERE id = item.id;
  END IF;
  INSERT INTO mf_profile.admin_event(actor_id, capability, action, target) VALUES (actor, cap, action, payload->>'id');
  RETURN jsonb_build_object('status', 'SAVED');
END $function$;
REVOKE ALL ON FUNCTION mf_profile.b04_admin(bearer bytea, cap text, payload jsonb) FROM PUBLIC;

-- mf_profile.claim_next_verified_link()
CREATE OR REPLACE FUNCTION mf_profile.claim_next_verified_link()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_id uuid;
    v_account_id uuid;
    v_url text;
    v_attempts integer;
    v_handle text;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT vl.id, vl.account_id, vl.url, vl.attempts, h.handle_canonical
    INTO v_id, v_account_id, v_url, v_attempts, v_handle
    FROM mf_profile.verified_link vl
    JOIN mf_identity.account a ON a.id = vl.account_id
    LEFT JOIN mf_profile.handle_reservation h ON h.account_id = vl.account_id
    WHERE vl.status = 'PENDING'
      AND a.lifecycle_status = 'ACTIVE'
      AND vl.attempts < 5
      AND (vl.next_retry_at IS NULL OR vl.next_retry_at <= pg_catalog.clock_timestamp())
    ORDER BY vl.created_at ASC
    LIMIT 1
    FOR UPDATE OF vl SKIP LOCKED;
    IF v_id IS NULL THEN
        RETURN NULL;
    END IF;
    UPDATE mf_profile.verified_link
    SET next_retry_at = pg_catalog.clock_timestamp() + interval '30 seconds',
        last_checked_at = pg_catalog.clock_timestamp()
    WHERE id = v_id;
    RETURN jsonb_build_object(
        'id', v_id,
        'accountId', v_account_id,
        'url', v_url,
        'attempts', v_attempts,
        'handle', v_handle
    );
END $function$;
REVOKE ALL ON FUNCTION mf_profile.claim_next_verified_link() FROM PUBLIC;

-- mf_profile.complete_verified_link(p_link_id uuid, p_status text, p_reason text, p_matched_href text, p_retry_after_seconds integer)
CREATE OR REPLACE FUNCTION mf_profile.complete_verified_link(p_link_id uuid, p_status text, p_reason text, p_matched_href text, p_retry_after_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_row mf_profile.verified_link;
    v_attempts integer;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_row FROM mf_profile.verified_link WHERE id = p_link_id FOR UPDATE;
    IF v_row.id IS NULL OR v_row.status = 'REVOKED' THEN
        RETURN false;
    END IF;
    v_attempts := v_row.attempts + 1;
    IF upper(coalesce(p_status, '')) = 'VERIFIED' THEN
        UPDATE mf_profile.verified_link
        SET status = 'VERIFIED',
            verified_at = pg_catalog.clock_timestamp(),
            last_checked_at = pg_catalog.clock_timestamp(),
            failure_reason = NULL,
            attempts = v_attempts,
            next_retry_at = NULL,
            matched_rel_me_href = left(nullif(btrim(p_matched_href), ''), 500)
        WHERE id = p_link_id;
    ELSIF upper(coalesce(p_status, '')) = 'RETRY' AND v_attempts < 5 THEN
        UPDATE mf_profile.verified_link
        SET status = 'PENDING',
            last_checked_at = pg_catalog.clock_timestamp(),
            failure_reason = left(coalesce(nullif(btrim(p_reason), ''), 'TRANSIENT_ERROR'), 300),
            attempts = v_attempts,
            next_retry_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => greatest(1, least(coalesce(p_retry_after_seconds, 60), 3600)))
        WHERE id = p_link_id;
    ELSE
        UPDATE mf_profile.verified_link
        SET status = 'FAILED',
            last_checked_at = pg_catalog.clock_timestamp(),
            failure_reason = left(coalesce(nullif(btrim(p_reason), ''), 'VERIFICATION_FAILED'), 300),
            attempts = v_attempts,
            next_retry_at = NULL
        WHERE id = p_link_id;
    END IF;
    RETURN true;
END $function$;
REVOKE ALL ON FUNCTION mf_profile.complete_verified_link(p_link_id uuid, p_status text, p_reason text, p_matched_href text, p_retry_after_seconds integer) FROM PUBLIC;

-- mf_profile.review_badge(bearer bytea, review_case_id text, action_name text, badge_id uuid, badge_tier text, claim_scope text, valid_until timestamp with time zone, source_reference text)
CREATE OR REPLACE FUNCTION mf_profile.review_badge(bearer bytea, review_case_id text, action_name text, badge_id uuid, badge_tier text, claim_scope text, valid_until timestamp with time zone, source_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; subject uuid; result uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Review denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
    WHERE s.token_sha256 = bearer AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
      AND s.epoch = a.revocation_epoch AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > clock_timestamp()
      AND EXISTS (SELECT FROM mf_identity.mfa_assertion m WHERE m.session_id = s.id
        AND m.account_id = s.account_id AND m.issuer = s.issuer AND m.subject = s.subject
        AND m.audience = s.audience AND m.revoked_at IS NULL AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp() AND m.amr && ARRAY['totp', 'mfa']);
  SELECT c.subject_id INTO subject FROM mf_identity.review_case c
    JOIN mf_identity.officer_grant g ON g.case_id = c.id AND g.account_id = actor
    WHERE c.id = review_case_id AND c.assigned_officer_id = actor::text
      AND c.purpose = g.purpose AND c.grant_expires_at > clock_timestamp()
      AND g.starts_at <= clock_timestamp() AND g.expires_at > clock_timestamp()
      AND (c.sensitivity = 'NORMAL' OR g.purpose = 'high_review') FOR UPDATE OF c, g;
  IF actor IS NULL OR subject IS NULL OR actor = subject THEN
    RAISE EXCEPTION 'Review denied' USING ERRCODE = '42501';
  END IF;
  IF action_name = 'ISSUE' THEN
    IF badge_tier NOT IN ('PERSONAL_IDENTITY', 'ORG_REPRESENTATION') OR badge_tier IS NULL
      OR valid_until IS NULL OR NOT isfinite(valid_until) OR valid_until <= clock_timestamp()
      OR nullif(btrim(claim_scope), '') IS NULL OR nullif(btrim(source_reference), '') IS NULL THEN
      RAISE EXCEPTION 'Invalid claim' USING ERRCODE = '22023';
    END IF;
    INSERT INTO mf_profile.badge(id, account_id, tier, issuer, scope, expires_at, disclosure, verification_source)
      VALUES (badge_id, subject, badge_tier, actor::text, claim_scope, valid_until,
        CASE WHEN badge_tier = 'ORG_REPRESENTATION' THEN 'Time-bounded organizational authority only. Not an endorsement or financial promise.'
        ELSE 'Identity check only. Not an endorsement or financial promise.' END, source_reference)
      RETURNING id INTO result;
  ELSIF action_name = 'REVOKE' THEN
    UPDATE mf_profile.badge SET revoked_at = clock_timestamp()
      WHERE id = badge_id AND account_id = subject AND revoked_at IS NULL RETURNING id INTO result;
    IF result IS NULL THEN RAISE EXCEPTION 'Review denied' USING ERRCODE = '42501'; END IF;
  ELSE
    RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
  END IF;
  INSERT INTO mf_profile.badge_review_event(id, badge_id, reviewer_id, case_id, action)
    VALUES (gen_random_uuid(), result, actor, review_case_id, action_name);
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION mf_profile.review_badge(bearer bytea, review_case_id text, action_name text, badge_id uuid, badge_tier text, claim_scope text, valid_until timestamp with time zone, source_reference text) FROM PUBLIC;

-- mf_uploads.claim_next_rich_media()
CREATE OR REPLACE FUNCTION mf_uploads.claim_next_rich_media()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_mo mf_uploads.media_object;
    v_mm mf_uploads.media_metadata;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT mo.* INTO v_mo
    FROM mf_uploads.media_object mo
    JOIN mf_uploads.media_metadata mm ON mm.media_id = mo.id
    WHERE mo.scan_status = 'PENDING_SCAN'
      AND mo.upload_session_id IS NOT NULL
      AND (
          mo.quarantine_bytes IS NOT NULL
          OR (mo.storage_backend = 's3' AND mo.quarantine_key IS NOT NULL)
      )
      AND mm.processing_status = 'QUEUED'
    ORDER BY mo.created_at ASC, mo.id ASC
    FOR UPDATE OF mo, mm SKIP LOCKED
    LIMIT 1;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    UPDATE mf_uploads.media_metadata
    SET processing_status = 'PROCESSING',
        updated_at = pg_catalog.clock_timestamp()
    WHERE media_id = v_mo.id
    RETURNING * INTO v_mm;
    RETURN pg_catalog.jsonb_build_object(
        'mediaId', v_mo.id,
        'ownerId', v_mo.owner_id,
        'filename', v_mm.filename,
        'mimeType', coalesce(v_mm.mime_type, v_mo.mime_type),
        'mediaKind', coalesce(v_mm.media_kind, v_mo.media_kind),
        'originalSha256', v_mo.original_sha256,
        'byteSize', v_mo.byte_size,
        'storageBackend', v_mo.storage_backend,
        'quarantineKey', v_mo.quarantine_key,
        'objectKey', v_mo.object_key,
        'quarantineBytesBase64', CASE
            WHEN v_mo.quarantine_bytes IS NOT NULL
            THEN pg_catalog.replace(pg_catalog.encode(v_mo.quarantine_bytes, 'base64'), E'\n', '')
            ELSE NULL
        END
    );
END $function$;
REVOKE ALL ON FUNCTION mf_uploads.claim_next_rich_media() FROM PUBLIC;

-- mf_uploads.complete_rich_media(p_media_id uuid, p_scan_status text, p_processing_status text, p_derivative_bytes bytea, p_derivative_sha256 text, p_blurhash text, p_dominant_color text, p_width integer, p_height integer, p_aspect_ratio real, p_duration_ms integer, p_video_codec text, p_audio_codec text, p_frame_rate real, p_extracted_text text, p_extraction_status text, p_page_count integer, p_processing_error text)
CREATE OR REPLACE FUNCTION mf_uploads.complete_rich_media(p_media_id uuid, p_scan_status text, p_processing_status text, p_derivative_bytes bytea, p_derivative_sha256 text, p_blurhash text, p_dominant_color text, p_width integer, p_height integer, p_aspect_ratio real, p_duration_ms integer, p_video_codec text, p_audio_codec text, p_frame_rate real, p_extracted_text text, p_extraction_status text, p_page_count integer, p_processing_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_mo mf_uploads.media_object;
    v_cleared boolean := (p_scan_status = 'CLEARED');
    v_has_deriv boolean;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;
    IF p_scan_status NOT IN (
        'CLEARED',
        'REJECTED_TYPE_MISMATCH',
        'QUARANTINED_MALWARE',
        'INTEGRITY_MISMATCH',
        'REJECTED_UNSUPPORTED_FORMAT',
        'REJECTED_DECODE',
        'REJECTED_VIDEO_BOUNDS'
    ) THEN
        RAISE EXCEPTION 'INVALID_SCAN_STATUS' USING ERRCODE = '22023';
    END IF;
    IF p_processing_status NOT IN ('COMPLETE', 'FAILED', 'BLOCKED_MALWARE') THEN
        RAISE EXCEPTION 'INVALID_PROCESSING_STATUS' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = p_media_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    v_has_deriv := (
        p_scan_status = 'CLEARED'
        AND (
            p_derivative_bytes IS NOT NULL
            OR (v_mo.storage_backend = 's3' AND p_derivative_sha256 IS NOT NULL)
        )
    );
    UPDATE mf_uploads.media_object
    SET scan_status = p_scan_status,
        bucket = CASE WHEN v_cleared THEN 'CLEARED' ELSE 'QUARANTINE' END,
        derivative_bytes = CASE WHEN v_cleared AND p_derivative_bytes IS NOT NULL THEN p_derivative_bytes ELSE NULL END,
        derivative_sha256 = CASE WHEN v_cleared AND (p_derivative_bytes IS NOT NULL OR p_derivative_sha256 IS NOT NULL) THEN p_derivative_sha256 ELSE NULL END,
        metadata_stripped = v_has_deriv,
        quarantine_bytes = CASE
            WHEN p_scan_status IN (
                'CLEARED',
                'REJECTED_TYPE_MISMATCH',
                'REJECTED_UNSUPPORTED_FORMAT',
                'REJECTED_DECODE',
                'REJECTED_VIDEO_BOUNDS'
            ) THEN NULL
            ELSE quarantine_bytes
        END
    WHERE id = p_media_id;
    UPDATE mf_uploads.media_metadata
    SET scan_status = p_scan_status,
        processing_status = p_processing_status,
        processing_error = p_processing_error,
        blurhash = CASE WHEN v_cleared THEN p_blurhash ELSE NULL END,
        dominant_color = CASE WHEN v_cleared THEN p_dominant_color ELSE NULL END,
        width = CASE WHEN v_cleared THEN p_width ELSE NULL END,
        height = CASE WHEN v_cleared THEN p_height ELSE NULL END,
        aspect_ratio = CASE WHEN v_cleared THEN p_aspect_ratio ELSE NULL END,
        duration_ms = CASE WHEN v_cleared THEN p_duration_ms ELSE NULL END,
        video_codec = CASE WHEN v_cleared THEN p_video_codec ELSE NULL END,
        audio_codec = CASE WHEN v_cleared THEN p_audio_codec ELSE NULL END,
        frame_rate = CASE WHEN v_cleared THEN p_frame_rate ELSE NULL END,
        extracted_text = CASE WHEN v_cleared THEN coalesce(p_extracted_text, '') ELSE '' END,
        extraction_status = CASE
            WHEN v_cleared THEN coalesce(p_extraction_status, 'NONE')
            WHEN p_extraction_status = 'FAILED' THEN 'FAILED'
            ELSE 'NONE'
        END,
        page_count = CASE WHEN v_cleared THEN p_page_count ELSE NULL END,
        processed_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    WHERE media_id = p_media_id;
    RETURN true;
END $function$;
REVOKE ALL ON FUNCTION mf_uploads.complete_rich_media(p_media_id uuid, p_scan_status text, p_processing_status text, p_derivative_bytes bytea, p_derivative_sha256 text, p_blurhash text, p_dominant_color text, p_width integer, p_height integer, p_aspect_ratio real, p_duration_ms integer, p_video_codec text, p_audio_codec text, p_frame_rate real, p_extracted_text text, p_extraction_status text, p_page_count integer, p_processing_error text) FROM PUBLIC;

-- mf_uploads.release_rich_media_claim(p_media_id uuid)
CREATE OR REPLACE FUNCTION mf_uploads.release_rich_media_claim(p_media_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;
    UPDATE mf_uploads.media_metadata mm
    SET processing_status = 'QUEUED',
        updated_at = pg_catalog.clock_timestamp()
    FROM mf_uploads.media_object mo
    WHERE mo.id = mm.media_id
      AND mm.media_id = p_media_id
      AND mm.processing_status = 'PROCESSING'
      AND mo.scan_status = 'PENDING_SCAN';
    RETURN FOUND;
END $function$;
REVOKE ALL ON FUNCTION mf_uploads.release_rich_media_claim(p_media_id uuid) FROM PUBLIC;

-- mf_uploads.requeue_stale_rich_media()
CREATE OR REPLACE FUNCTION mf_uploads.requeue_stale_rich_media()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_count integer := 0;
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    WITH stale AS (
        SELECT mm.media_id
        FROM mf_uploads.media_metadata mm
        JOIN mf_uploads.media_object mo ON mo.id = mm.media_id
        WHERE mm.processing_status = 'PROCESSING'
          AND mm.updated_at <= pg_catalog.clock_timestamp() - interval '5 minutes'
          AND mo.scan_status = 'PENDING_SCAN'
          AND (
              mo.quarantine_bytes IS NOT NULL
              OR (mo.storage_backend = 's3' AND mo.quarantine_key IS NOT NULL)
          )
        FOR UPDATE OF mm SKIP LOCKED
    )
    UPDATE mf_uploads.media_metadata mm
    SET processing_status = 'QUEUED',
        updated_at = pg_catalog.clock_timestamp()
    FROM stale
    WHERE mm.media_id = stale.media_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION mf_uploads.requeue_stale_rich_media() FROM PUBLIC;

-- mf_uploads.set_rich_media_variants(p_media_id uuid, p_storage_backend text, p_derivative_key text, p_webp_bytes bytea, p_webp_key text, p_webp_sha256 text, p_variants jsonb)
CREATE OR REPLACE FUNCTION mf_uploads.set_rich_media_variants(p_media_id uuid, p_storage_backend text, p_derivative_key text, p_webp_bytes bytea, p_webp_key text, p_webp_sha256 text, p_variants jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
    v_variants jsonb := coalesce(p_variants, '[]'::jsonb);
BEGIN
    IF NOT mf_meta.is_release_database() OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;
    IF p_storage_backend NOT IN ('pg', 's3') THEN
        RAISE EXCEPTION 'INVALID_STORAGE_BACKEND' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_typeof(v_variants) <> 'array' THEN
        RAISE EXCEPTION 'INVALID_VARIANTS' USING ERRCODE = '22023';
    END IF;
    UPDATE mf_uploads.media_object
    SET storage_backend = p_storage_backend,
        derivative_key = p_derivative_key,
        webp_derivative_bytes = p_webp_bytes,
        webp_derivative_key = p_webp_key,
        webp_sha256 = p_webp_sha256,
        variants_json = v_variants,
        metadata_stripped = CASE
            WHEN scan_status = 'CLEARED'
             AND (
                 derivative_bytes IS NOT NULL
                 OR p_webp_bytes IS NOT NULL
                 OR (p_storage_backend = 's3' AND (p_derivative_key IS NOT NULL OR p_webp_key IS NOT NULL))
             )
            THEN true
            ELSE metadata_stripped
        END
    WHERE id = p_media_id;
    RETURN FOUND;
END $function$;
REVOKE ALL ON FUNCTION mf_uploads.set_rich_media_variants(p_media_id uuid, p_storage_backend text, p_derivative_key text, p_webp_bytes bytea, p_webp_key text, p_webp_sha256 text, p_variants jsonb) FROM PUBLIC;

-- mf_vault.list_my_vaults(bearer bytea)
CREATE OR REPLACE FUNCTION mf_vault.list_my_vaults(bearer bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN
    RAISE EXCEPTION 'SESSION_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', v.id,
        'projectId', v.project_id,
        'projectTitle', p.title,
        'projectFormat', p.format,
        'status', v.status,
        'storagePolicyOk', v.storage_policy_ok,
        'accessPolicyOk', v.access_policy_ok,
        'candidateMemberCount', 0,
        'isOwner', v.owner_id = actor,
        'version', v.version,
        'grants', coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', g.id,
              'granteeId', g.grantee_id,
              'scope', g.scope,
              'expiresAt', (extract(epoch FROM g.expires_at) * 1000)::bigint,
              'revokedAt', CASE WHEN g.revoked_at IS NOT NULL THEN (extract(epoch FROM g.revoked_at) * 1000)::bigint ELSE NULL END,
              'isCandidateMembership', false
            )
            ORDER BY g.created_at DESC
          )
          FROM mf_vault.vault_grant g
          WHERE g.vault_id = v.id
            AND (v.owner_id = actor OR g.grantee_id = actor)
        ), '[]'::jsonb)
      )
      ORDER BY v.created_at DESC
    )
    FROM mf_vault.studio_vault v
    JOIN mf_opportunities.project p ON p.id = v.project_id
    WHERE v.owner_id = actor
       OR EXISTS (
         SELECT FROM mf_vault.vault_grant g
         WHERE g.vault_id = v.id
           AND g.grantee_id = actor
           AND g.revoked_at IS NULL
           AND g.starts_at <= clock_timestamp()
           AND g.expires_at > clock_timestamp()
       )
  ), '[]'::jsonb);
END $function$;
REVOKE ALL ON FUNCTION mf_vault.list_my_vaults(bearer bytea) FROM PUBLIC;

-- mf_vault.require_mfa_actor(bearer bytea)
CREATE OR REPLACE FUNCTION mf_vault.require_mfa_actor(bearer bytea)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid;
BEGIN
  IF NOT mf_meta.is_release_database() OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp()
    AND EXISTS (
      SELECT FROM mf_identity.mfa_assertion m
      WHERE m.session_id = s.id
        AND m.account_id = s.account_id
        AND m.issuer = s.issuer
        AND m.subject = s.subject
        AND m.audience = s.audience
        AND m.revoked_at IS NULL
        AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp()
        AND m.amr && ARRAY['totp', 'mfa']
    );
  IF actor IS NULL THEN
    RAISE EXCEPTION 'MFA_STEP_UP_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END $function$;
REVOKE ALL ON FUNCTION mf_vault.require_mfa_actor(bearer bytea) FROM PUBLIC;

