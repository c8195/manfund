BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 43) THEN
        RAISE EXCEPTION 'Synthetic schema v43 required for Wave S2';
    END IF;
END
$guard$;

-- S2: Workspace channels, categories, join requests, bookmarks, pins, custom emojis (clean-room)
CREATE TABLE IF NOT EXISTS mf_community.workspace_channel (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid REFERENCES mf_opportunities.project(id),
    slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 80),
    channel_type text NOT NULL CHECK (channel_type IN ('public', 'private', 'dm', 'group_dm')),
    creator_id uuid NOT NULL REFERENCES mf_identity.account(id),
    purpose text NOT NULL DEFAULT '',
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (project_id, slug)
);

CREATE TABLE IF NOT EXISTS mf_community.channel_member (
    channel_id uuid NOT NULL REFERENCES mf_community.workspace_channel(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member', 'guest')),
    notify_level text NOT NULL DEFAULT 'all' CHECK (notify_level IN ('all', 'mentions', 'none')),
    last_read_seq bigint NOT NULL DEFAULT 0,
    joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (channel_id, account_id)
);

CREATE TABLE IF NOT EXISTS mf_community.sidebar_category (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 64),
    sort_order integer NOT NULL DEFAULT 0,
    channel_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.channel_join_request (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id uuid NOT NULL REFERENCES mf_community.workspace_channel(id) ON DELETE CASCADE,
    requester_id uuid NOT NULL REFERENCES mf_identity.account(id),
    note text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED')),
    decided_by uuid REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (channel_id, requester_id)
);

CREATE TABLE IF NOT EXISTS mf_community.channel_bookmark (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id uuid NOT NULL REFERENCES mf_community.workspace_channel(id) ON DELETE CASCADE,
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 80),
    url text NOT NULL CHECK (url ~ '^https://'),
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.custom_emoji (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE CHECK (name ~ '^[a-z0-9_+-]{2,48}$'),
    creator_id uuid NOT NULL REFERENCES mf_identity.account(id),
    media_sha256 text NOT NULL CHECK (char_length(media_sha256) = 64),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S2: Channel posts with priority, pinning, edit history, reminders, persistent acks, burn-on-read
CREATE TABLE IF NOT EXISTS mf_community.channel_post (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    seq bigserial UNIQUE NOT NULL,
    channel_id uuid NOT NULL REFERENCES mf_community.workspace_channel(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES mf_identity.account(id),
    root_post_id uuid REFERENCES mf_community.channel_post(id),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 16000),
    priority text NOT NULL DEFAULT 'standard' CHECK (priority IN ('standard', 'important', 'urgent')),
    is_pinned boolean NOT NULL DEFAULT false,
    is_ephemeral boolean NOT NULL DEFAULT false,
    burn_on_read boolean NOT NULL DEFAULT false,
    burned_at timestamptz,
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.channel_post_revision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id uuid NOT NULL REFERENCES mf_community.channel_post(id) ON DELETE CASCADE,
    revision integer NOT NULL,
    editor_id uuid NOT NULL REFERENCES mf_identity.account(id),
    body text NOT NULL,
    edited_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (post_id, revision)
);

CREATE TABLE IF NOT EXISTS mf_community.post_acknowledgement (
    post_id uuid NOT NULL REFERENCES mf_community.channel_post(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    acknowledged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (post_id, account_id)
);

CREATE TABLE IF NOT EXISTS mf_community.server_draft (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    scope text NOT NULL CHECK (scope IN ('channel', 'dm', 'feed', 'article')),
    target_id uuid,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.scheduled_post (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    channel_id uuid REFERENCES mf_community.workspace_channel(id) ON DELETE CASCADE,
    payload jsonb NOT NULL,
    scheduled_at timestamptz NOT NULL,
    recurrence_rule text CHECK (recurrence_rule IS NULL OR recurrence_rule IN ('daily', 'weekly', 'monthly')),
    status text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'SENT', 'CANCELLED', 'FAILED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.post_reminder (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    post_id uuid NOT NULL REFERENCES mf_community.channel_post(id) ON DELETE CASCADE,
    remind_at timestamptz NOT NULL,
    completed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S2: Extension ports (Bots, Webhooks, Slash Commands, Interactive Dialogs, OAuth2 apps)
CREATE TABLE IF NOT EXISTS mf_community.bot_account (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL UNIQUE REFERENCES mf_identity.account(id),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 80),
    description text NOT NULL DEFAULT '',
    disabled_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.slash_command (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    trigger_word text NOT NULL UNIQUE CHECK (trigger_word ~ '^[a-z0-9_-]{2,32}$'),
    target_url text NOT NULL CHECK (target_url ~ '^https://'),
    token_sha256 bytea NOT NULL CHECK (octet_length(token_sha256) = 32),
    enabled boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.oauth_client_app (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    client_id text NOT NULL UNIQUE CHECK (char_length(client_id) BETWEEN 8 AND 64),
    secret_sha256 bytea NOT NULL CHECK (octet_length(secret_sha256) = 32),
    display_name text NOT NULL,
    redirect_uris text[] NOT NULL CHECK (cardinality(redirect_uris) >= 1),
    scopes text[] NOT NULL DEFAULT ARRAY['read']::text[],
    is_trusted boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.burn_audit_event (
    id bigserial PRIMARY KEY,
    post_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
    action text NOT NULL CHECK (action IN ('REVEALED', 'BURNED')),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Force RLS on all S2 tables
DO $rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'workspace_channel','channel_member','sidebar_category','channel_join_request',
        'channel_bookmark','custom_emoji','channel_post','channel_post_revision',
        'post_acknowledgement','server_draft','scheduled_post','post_reminder',
        'bot_account','slash_command','oauth_client_app','burn_audit_event'
    ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_community.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_community.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_community.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
END $rls$;

-- Helper to avoid RLS recursion on channel membership checks
CREATE OR REPLACE FUNCTION mf_community.is_channel_member(p_channel_id uuid, p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT EXISTS (
        SELECT 1 FROM mf_community.channel_member m
        WHERE m.channel_id = p_channel_id AND m.account_id = p_account_id
    );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_channel_member(uuid, uuid) FROM PUBLIC;

-- Scoped RLS policies
DROP POLICY IF EXISTS channel_visible ON mf_community.workspace_channel;
CREATE POLICY channel_visible ON mf_community.workspace_channel FOR SELECT
    USING (channel_type = 'public'
           OR creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
           OR mf_community.is_channel_member(id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));
DROP POLICY IF EXISTS channel_create ON mf_community.workspace_channel;
CREATE POLICY channel_create ON mf_community.workspace_channel FOR INSERT
    WITH CHECK (creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS ch_member_self ON mf_community.channel_member;
CREATE POLICY ch_member_self ON mf_community.channel_member FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
           OR mf_community.is_channel_member(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));
DROP POLICY IF EXISTS ch_member_insert ON mf_community.channel_member;
CREATE POLICY ch_member_insert ON mf_community.channel_member FOR INSERT
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                AND EXISTS (
                    SELECT 1 FROM mf_community.workspace_channel wc
                    WHERE wc.id = channel_id
                      AND (wc.creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                           OR wc.channel_type = 'public')
                ));

DROP POLICY IF EXISTS ch_post_read ON mf_community.channel_post;
CREATE POLICY ch_post_read ON mf_community.channel_post FOR SELECT
    USING (burned_at IS NULL
           AND (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                OR mf_community.is_channel_member(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)));
DROP POLICY IF EXISTS ch_post_insert ON mf_community.channel_post;
CREATE POLICY ch_post_insert ON mf_community.channel_post FOR INSERT
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS sidebar_cat_owner ON mf_community.sidebar_category;
CREATE POLICY sidebar_cat_owner ON mf_community.sidebar_category FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS server_draft_owner ON mf_community.server_draft;
CREATE POLICY server_draft_owner ON mf_community.server_draft FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS scheduled_post_owner ON mf_community.scheduled_post;
CREATE POLICY scheduled_post_owner ON mf_community.scheduled_post FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS reminder_owner ON mf_community.post_reminder;
CREATE POLICY reminder_owner ON mf_community.post_reminder FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS ack_self ON mf_community.post_acknowledgement;
CREATE POLICY ack_self ON mf_community.post_acknowledgement FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS join_req_party ON mf_community.channel_join_request;
CREATE POLICY join_req_party ON mf_community.channel_join_request FOR SELECT
    USING (requester_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
           OR mf_community.is_channel_member(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS bookmark_read ON mf_community.channel_bookmark;
CREATE POLICY bookmark_read ON mf_community.channel_bookmark FOR SELECT
    USING (mf_community.is_channel_member(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS custom_emoji_read ON mf_community.custom_emoji;
CREATE POLICY custom_emoji_read ON mf_community.custom_emoji FOR SELECT USING (true);

DROP POLICY IF EXISTS bot_owner ON mf_community.bot_account;
CREATE POLICY bot_owner ON mf_community.bot_account FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS slash_owner ON mf_community.slash_command;
CREATE POLICY slash_owner ON mf_community.slash_command FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS oauth_app_owner ON mf_community.oauth_client_app;
CREATE POLICY oauth_app_owner ON mf_community.oauth_client_app FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS burn_audit_read ON mf_community.burn_audit_event;
CREATE POLICY burn_audit_read ON mf_community.burn_audit_event FOR SELECT
    USING (actor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- Audited burn-on-read helper: wipes body and records immutable audit entry atomically
CREATE OR REPLACE FUNCTION mf_community.burn_ephemeral_post(p_post_id uuid, p_actor_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_channel uuid;
BEGIN
    SELECT channel_id INTO v_channel FROM mf_community.channel_post
    WHERE id = p_post_id AND burn_on_read = true AND burned_at IS NULL FOR UPDATE;
    IF v_channel IS NULL THEN RETURN false; END IF;
    IF NOT mf_community.is_channel_member(v_channel, p_actor_id) THEN
        RAISE EXCEPTION 'NOT_CHANNEL_MEMBER' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_community.channel_post SET body = '[BURNED]', burned_at = clock_timestamp() WHERE id = p_post_id;
    INSERT INTO mf_community.burn_audit_event (post_id, actor_id, action) VALUES (p_post_id, p_actor_id, 'BURNED');
    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.burn_ephemeral_post(uuid, uuid) FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (44)
ON CONFLICT (version) DO NOTHING;

COMMIT;
