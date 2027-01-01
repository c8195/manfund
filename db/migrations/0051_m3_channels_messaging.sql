BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 50) THEN
        RAISE EXCEPTION 'Synthetic schema v50 required for Milestone M3';
    END IF;
END
$guard$;

-- 1. Additive Columns & Constraints on S2/M3 Channel & Messaging Tables

-- 1.1 workspace_channel: discoverable private channels, race-free 1:1 DM deduplication key, updated_at
ALTER TABLE mf_community.workspace_channel
    ADD COLUMN IF NOT EXISTS discoverable boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS dm_key text,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $wc_constraints$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.workspace_channel'::regclass
          AND conname = 'workspace_channel_discoverable_private_check'
    ) THEN
        ALTER TABLE mf_community.workspace_channel
            ADD CONSTRAINT workspace_channel_discoverable_private_check
            CHECK (NOT discoverable OR channel_type = 'private');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.workspace_channel'::regclass
          AND conname = 'workspace_channel_dm_key_key'
    ) THEN
        ALTER TABLE mf_community.workspace_channel
            ADD CONSTRAINT workspace_channel_dm_key_key UNIQUE (dm_key);
    END IF;
END $wc_constraints$;

-- 1.2 channel_bookmark: ordering, emoji, bookmark_type, updated_at
ALTER TABLE mf_community.channel_bookmark
    ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS emoji text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS bookmark_type text NOT NULL DEFAULT 'link',
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $cb_constraints$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.channel_bookmark'::regclass
          AND conname = 'channel_bookmark_bookmark_type_check'
    ) THEN
        ALTER TABLE mf_community.channel_bookmark
            ADD CONSTRAINT channel_bookmark_bookmark_type_check
            CHECK (bookmark_type IN ('link', 'post'));
    END IF;
END $cb_constraints$;

-- 1.3 custom_emoji: glyph & bounded inline PNG data URL
ALTER TABLE mf_community.custom_emoji
    ADD COLUMN IF NOT EXISTS glyph text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS image_data_url text;

DO $ce_constraints$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.custom_emoji'::regclass
          AND conname = 'custom_emoji_image_data_url_check'
    ) THEN
        ALTER TABLE mf_community.custom_emoji
            ADD CONSTRAINT custom_emoji_image_data_url_check
            CHECK (
                image_data_url IS NULL
                OR (char_length(image_data_url) <= 65536 AND image_data_url ~ '^data:image/png;base64,')
            );
    END IF;
END $ce_constraints$;

-- 1.4 channel_post: reply_to_post_id, pin metadata, configurable burn-on-read reveal + countdown
ALTER TABLE mf_community.channel_post
    ADD COLUMN IF NOT EXISTS reply_to_post_id uuid REFERENCES mf_community.channel_post(id),
    ADD COLUMN IF NOT EXISTS pinned_at timestamptz,
    ADD COLUMN IF NOT EXISTS pinned_by uuid REFERENCES mf_identity.account(id),
    ADD COLUMN IF NOT EXISTS burn_ttl_seconds integer NOT NULL DEFAULT 10,
    ADD COLUMN IF NOT EXISTS revealed_at timestamptz,
    ADD COLUMN IF NOT EXISTS revealed_by uuid REFERENCES mf_identity.account(id),
    ADD COLUMN IF NOT EXISTS burn_expires_at timestamptz;

DO $cp_constraints$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.channel_post'::regclass
          AND conname = 'channel_post_burn_ttl_seconds_check'
    ) THEN
        ALTER TABLE mf_community.channel_post
            ADD CONSTRAINT channel_post_burn_ttl_seconds_check
            CHECK (burn_ttl_seconds BETWEEN 1 AND 300);
    END IF;
END $cp_constraints$;

CREATE INDEX IF NOT EXISTS idx_channel_post_channel_seq
    ON mf_community.channel_post (channel_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_channel_post_root_seq
    ON mf_community.channel_post (root_post_id, seq ASC)
    WHERE root_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_channel_post_burn_due
    ON mf_community.channel_post (burn_expires_at)
    WHERE (burn_on_read = true OR is_ephemeral = true) AND burned_at IS NULL AND burn_expires_at IS NOT NULL;

-- 1.5 server_draft: thread-scoped drafts, echo suppression connection_id, unique NULLS NOT DISTINCT key
ALTER TABLE mf_community.server_draft
    ADD COLUMN IF NOT EXISTS root_post_id uuid REFERENCES mf_community.channel_post(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS connection_id text;

DO $sd_constraints$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.server_draft'::regclass
          AND conname = 'server_draft_owner_scope_target_root_nnd_key'
    ) THEN
        ALTER TABLE mf_community.server_draft
            ADD CONSTRAINT server_draft_owner_scope_target_root_nnd_key
            UNIQUE NULLS NOT DISTINCT (owner_id, scope, target_id, root_post_id);
    END IF;
END $sd_constraints$;

-- 1.6 scheduled_post: worker lease, retry attempts, error & delivery tracking
ALTER TABLE mf_community.scheduled_post
    ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS lease_until timestamptz,
    ADD COLUMN IF NOT EXISTS last_error text,
    ADD COLUMN IF NOT EXISTS sent_post_id uuid REFERENCES mf_community.channel_post(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS sent_at timestamptz,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $sp_constraints$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.scheduled_post'::regclass
          AND conname = 'scheduled_post_attempts_check'
    ) THEN
        ALTER TABLE mf_community.scheduled_post
            ADD CONSTRAINT scheduled_post_attempts_check CHECK (attempts >= 0);
    END IF;
END $sp_constraints$;

CREATE INDEX IF NOT EXISTS idx_scheduled_post_due
    ON mf_community.scheduled_post (scheduled_at ASC)
    WHERE status = 'SCHEDULED';

-- 1.7 post_reminder: optional note & fired timestamp
ALTER TABLE mf_community.post_reminder
    ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS fired_at timestamptz;

-- 1.8 New table: mf_community.post_reaction
CREATE TABLE IF NOT EXISTS mf_community.post_reaction (
    post_id uuid NOT NULL REFERENCES mf_community.channel_post(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    emoji_name text NOT NULL CHECK (
        emoji_name ~ '^[a-z0-9_+-]{1,48}$'
        OR char_length(btrim(emoji_name)) BETWEEN 1 AND 32
    ),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (post_id, account_id, emoji_name)
);

CREATE INDEX IF NOT EXISTS idx_post_reaction_post
    ON mf_community.post_reaction (post_id, created_at ASC);

REVOKE ALL ON TABLE mf_community.post_reaction FROM PUBLIC;
ALTER TABLE mf_community.post_reaction ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.post_reaction FORCE ROW LEVEL SECURITY;

-- 2. Complete FORCE RLS Policies Across All M3 Tables

-- 2.1 workspace_channel
DROP POLICY IF EXISTS channel_visible ON mf_community.workspace_channel;
CREATE POLICY channel_visible ON mf_community.workspace_channel FOR SELECT
    USING (
        channel_type = 'public'
        OR (channel_type = 'private' AND discoverable = true)
        OR creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_channel_member(id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS channel_update ON mf_community.workspace_channel;
CREATE POLICY channel_update ON mf_community.workspace_channel FOR UPDATE
    USING (mf_community.is_channel_admin(id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid))
    WITH CHECK (mf_community.is_channel_admin(id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

-- 2.2 channel_member (insert/update/delete + trigger guard for role/owner invariants)
DROP POLICY IF EXISTS ch_member_insert ON mf_community.channel_member;
CREATE POLICY ch_member_insert ON mf_community.channel_member FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM mf_community.workspace_channel wc
            WHERE wc.id = channel_id
              AND (
                  (wc.channel_type <> 'dm' AND mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid))
                  OR (
                      wc.channel_type = 'public'
                      AND account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                      AND role = 'member'
                  )
                  OR (
                      wc.channel_type IN ('public', 'group_dm')
                      AND mf_community.is_channel_member(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
                      AND role = 'member'
                  )
              )
        )
    );

DROP POLICY IF EXISTS ch_member_update ON mf_community.channel_member;
CREATE POLICY ch_member_update ON mf_community.channel_member FOR UPDATE
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    )
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

CREATE OR REPLACE FUNCTION mf_community.guard_channel_member_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid;
    v_channel_id uuid;
    v_channel_type text;
    v_creator_id uuid;
    v_actor_role text;
    v_is_admin boolean;
    v_other_owners boolean;
BEGIN
    v_actor := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    IF v_actor IS NULL THEN
        IF session_user = 'mf_auth' THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;

    v_channel_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.channel_id ELSE NEW.channel_id END;

    SELECT wc.channel_type, wc.creator_id
    INTO v_channel_type, v_creator_id
    FROM mf_community.workspace_channel wc
    WHERE wc.id = v_channel_id;

    IF v_channel_type IS NULL THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;

    SELECT cm.role
    INTO v_actor_role
    FROM mf_community.channel_member cm
    WHERE cm.channel_id = v_channel_id AND cm.account_id = v_actor;

    v_is_admin := mf_community.is_channel_admin(v_channel_id, v_actor);

    IF TG_OP = 'INSERT' THEN
        IF v_actor_role = 'guest' AND NEW.account_id <> v_actor THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;

        IF NEW.role = 'owner' THEN
            IF NOT (
                v_actor_role = 'owner'
                OR (v_creator_id = v_actor AND NEW.account_id = v_actor AND v_actor_role IS NULL)
            ) THEN
                RAISE EXCEPTION 'OWNER_ROLE_REQUIRED' USING ERRCODE = '42501';
            END IF;
        ELSIF NEW.role = 'admin' THEN
            IF NOT v_is_admin OR v_actor_role = 'guest' THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        ELSIF NOT v_is_admin AND NEW.role <> 'member' THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;

        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.channel_id IS DISTINCT FROM OLD.channel_id OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
            RAISE EXCEPTION 'IMMUTABLE_MEMBERSHIP_KEY' USING ERRCODE = '42501';
        END IF;

        IF NEW.role IS DISTINCT FROM OLD.role THEN
            IF NOT v_is_admin THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
            IF (OLD.role = 'owner' OR NEW.role = 'owner') AND v_actor_role IS DISTINCT FROM 'owner' THEN
                RAISE EXCEPTION 'OWNER_ROLE_REQUIRED' USING ERRCODE = '42501';
            END IF;
            IF OLD.role = 'owner' AND NEW.role <> 'owner' AND v_channel_type NOT IN ('dm', 'group_dm') THEN
                SELECT EXISTS (
                    SELECT 1 FROM mf_community.channel_member cm
                    WHERE cm.channel_id = OLD.channel_id
                      AND cm.account_id <> OLD.account_id
                      AND cm.role = 'owner'
                ) INTO v_other_owners;
                IF NOT v_other_owners THEN
                    RAISE EXCEPTION 'LAST_OWNER_PROTECTED' USING ERRCODE = 'P0001';
                END IF;
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    -- TG_OP = 'DELETE'
    IF OLD.account_id <> v_actor THEN
        IF NOT v_is_admin THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
        IF OLD.role = 'owner' AND v_actor_role IS DISTINCT FROM 'owner' THEN
            RAISE EXCEPTION 'OWNER_ROLE_REQUIRED' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF OLD.role = 'owner' AND v_channel_type NOT IN ('dm', 'group_dm') THEN
        SELECT EXISTS (
            SELECT 1 FROM mf_community.channel_member cm
            WHERE cm.channel_id = OLD.channel_id
              AND cm.account_id <> OLD.account_id
              AND cm.role = 'owner'
        ) INTO v_other_owners;
        IF NOT v_other_owners THEN
            RAISE EXCEPTION 'LAST_OWNER_PROTECTED' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    RETURN OLD;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_channel_member_update() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_channel_member_update ON mf_community.channel_member;
CREATE TRIGGER trg_guard_channel_member_update
    BEFORE INSERT OR UPDATE OR DELETE ON mf_community.channel_member
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_channel_member_update();

-- 2.3 channel_join_request: requester + channel admin SELECT, requester INSERT/DELETE (pending), admin-only UPDATE
DROP POLICY IF EXISTS join_req_party ON mf_community.channel_join_request;
CREATE POLICY join_req_party ON mf_community.channel_join_request FOR SELECT
    USING (
        requester_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS join_req_insert ON mf_community.channel_join_request;
CREATE POLICY join_req_insert ON mf_community.channel_join_request FOR INSERT
    WITH CHECK (
        requester_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND status = 'PENDING'
        AND decided_by IS NULL
    );

DROP POLICY IF EXISTS join_req_update ON mf_community.channel_join_request;
CREATE POLICY join_req_update ON mf_community.channel_join_request FOR UPDATE
    USING (mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid))
    WITH CHECK (mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS join_req_delete ON mf_community.channel_join_request;
CREATE POLICY join_req_delete ON mf_community.channel_join_request FOR DELETE
    USING (
        requester_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND status = 'PENDING'
    );

-- 2.4 channel_bookmark: member read, non-guest member write
DROP POLICY IF EXISTS bookmark_read ON mf_community.channel_bookmark;
CREATE POLICY bookmark_read ON mf_community.channel_bookmark FOR SELECT
    USING (mf_community.is_channel_member(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS bookmark_insert ON mf_community.channel_bookmark;
CREATE POLICY bookmark_insert ON mf_community.channel_bookmark FOR INSERT
    WITH CHECK (
        created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.channel_member cm
            WHERE cm.channel_id = channel_id
              AND cm.account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND cm.role <> 'guest'
        )
    );

DROP POLICY IF EXISTS bookmark_update ON mf_community.channel_bookmark;
CREATE POLICY bookmark_update ON mf_community.channel_bookmark FOR UPDATE
    USING (
        EXISTS (
            SELECT 1 FROM mf_community.channel_member cm
            WHERE cm.channel_id = channel_id
              AND cm.account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND cm.role <> 'guest'
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM mf_community.channel_member cm
            WHERE cm.channel_id = channel_id
              AND cm.account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND cm.role <> 'guest'
        )
    );

DROP POLICY IF EXISTS bookmark_delete ON mf_community.channel_bookmark;
CREATE POLICY bookmark_delete ON mf_community.channel_bookmark FOR DELETE
    USING (
        EXISTS (
            SELECT 1 FROM mf_community.channel_member cm
            WHERE cm.channel_id = channel_id
              AND cm.account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND cm.role <> 'guest'
        )
    );

-- 2.5 custom_emoji: read all, creator insert/delete
DROP POLICY IF EXISTS custom_emoji_read ON mf_community.custom_emoji;
CREATE POLICY custom_emoji_read ON mf_community.custom_emoji FOR SELECT USING (true);

DROP POLICY IF EXISTS custom_emoji_insert ON mf_community.custom_emoji;
CREATE POLICY custom_emoji_insert ON mf_community.custom_emoji FOR INSERT
    WITH CHECK (creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS custom_emoji_delete ON mf_community.custom_emoji;
CREATE POLICY custom_emoji_delete ON mf_community.custom_emoji FOR DELETE
    USING (creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 2.6 channel_post_revision: channel members SELECT, author/admin INSERT (never burned or burn_on_read/ephemeral)
DROP POLICY IF EXISTS post_rev_select ON mf_community.channel_post_revision;
CREATE POLICY post_rev_select ON mf_community.channel_post_revision FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND NOT (cp.burn_on_read OR cp.is_ephemeral)
              AND mf_community.is_channel_member(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

DROP POLICY IF EXISTS post_rev_insert ON mf_community.channel_post_revision;
CREATE POLICY post_rev_insert ON mf_community.channel_post_revision FOR INSERT
    WITH CHECK (
        editor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND NOT (cp.burn_on_read OR cp.is_ephemeral)
              AND (
                  cp.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                  OR mf_community.is_channel_admin(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
              )
        )
    );

-- 2.7 post_acknowledgement: channel members SELECT on non-burned post, self INSERT/DELETE
DROP POLICY IF EXISTS ack_self ON mf_community.post_acknowledgement;
DROP POLICY IF EXISTS ack_select ON mf_community.post_acknowledgement;
CREATE POLICY ack_select ON mf_community.post_acknowledgement FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND mf_community.is_channel_member(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

DROP POLICY IF EXISTS ack_insert ON mf_community.post_acknowledgement;
CREATE POLICY ack_insert ON mf_community.post_acknowledgement FOR INSERT
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND mf_community.is_channel_member(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

DROP POLICY IF EXISTS ack_delete ON mf_community.post_acknowledgement;
CREATE POLICY ack_delete ON mf_community.post_acknowledgement FOR DELETE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 2.8 post_reaction: channel members SELECT/INSERT/DELETE on non-burned post
DROP POLICY IF EXISTS reaction_select ON mf_community.post_reaction;
CREATE POLICY reaction_select ON mf_community.post_reaction FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND mf_community.is_channel_member(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

DROP POLICY IF EXISTS reaction_insert ON mf_community.post_reaction;
CREATE POLICY reaction_insert ON mf_community.post_reaction FOR INSERT
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND mf_community.is_channel_member(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

DROP POLICY IF EXISTS reaction_delete ON mf_community.post_reaction;
CREATE POLICY reaction_delete ON mf_community.post_reaction FOR DELETE
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND mf_community.is_channel_member(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

-- 2.9 post_reminder: owner SELECT/UPDATE/DELETE, owner + channel member on non-burned post INSERT
DROP POLICY IF EXISTS reminder_owner ON mf_community.post_reminder;
DROP POLICY IF EXISTS reminder_select ON mf_community.post_reminder;
CREATE POLICY reminder_select ON mf_community.post_reminder FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS reminder_insert ON mf_community.post_reminder;
CREATE POLICY reminder_insert ON mf_community.post_reminder FOR INSERT
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.channel_post cp
            WHERE cp.id = post_id
              AND cp.burned_at IS NULL
              AND mf_community.is_channel_member(cp.channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        )
    );

DROP POLICY IF EXISTS reminder_update ON mf_community.post_reminder;
CREATE POLICY reminder_update ON mf_community.post_reminder FOR UPDATE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS reminder_delete ON mf_community.post_reminder;
CREATE POLICY reminder_delete ON mf_community.post_reminder FOR DELETE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 2.10 burn_audit_event: actor or channel member/post author can audit burn events (even after burned_at is set; never exposes body)
CREATE OR REPLACE FUNCTION mf_community.can_view_burn_audit(p_post_id uuid, p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_account_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM mf_community.channel_post cp
        WHERE cp.id = p_post_id
          AND (
              cp.author_id = p_account_id
              OR mf_community.is_channel_member(cp.channel_id, p_account_id)
          )
    );
$fn$;
REVOKE ALL ON FUNCTION mf_community.can_view_burn_audit(uuid, uuid) FROM PUBLIC;

DROP POLICY IF EXISTS burn_audit_read ON mf_community.burn_audit_event;
CREATE POLICY burn_audit_read ON mf_community.burn_audit_event FOR SELECT
    USING (
        actor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.can_view_burn_audit(post_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

-- 3. SECURITY DEFINER RPCs (All SET search_path = pg_catalog, REVOKE ALL FROM PUBLIC)

-- 3.0 Least-privilege active-account check helper under mf_auth (mf_identity.account has FORCE RLS)
CREATE OR REPLACE FUNCTION mf_community.filter_active_account_ids(p_account_ids uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT COALESCE(
        (SELECT pg_catalog.array_agg(a.id)
         FROM mf_identity.account a
         WHERE a.id = ANY(p_account_ids)
           AND a.lifecycle_status = 'ACTIVE'),
        ARRAY[]::uuid[]
    );
$fn$;
REVOKE ALL ON FUNCTION mf_community.filter_active_account_ids(uuid[]) FROM PUBLIC;

-- 3.1 Burn-on-read reveal with server-enforced post-reveal countdown & immutable audit
CREATE OR REPLACE FUNCTION mf_community.reveal_burn_post(p_post_id uuid, p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid;
    v_post mf_community.channel_post;
    v_now timestamptz;
    v_expires timestamptz;
BEGIN
    v_caller := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    IF p_actor_id IS NULL OR v_caller IS NULL OR p_actor_id <> v_caller THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_post
    FROM mf_community.channel_post
    WHERE id = p_post_id
    FOR UPDATE;

    IF v_post.id IS NULL THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF NOT mf_community.is_channel_member(v_post.channel_id, p_actor_id) THEN
        RAISE EXCEPTION 'NOT_CHANNEL_MEMBER' USING ERRCODE = '42501';
    END IF;

    IF NOT (v_post.burn_on_read OR v_post.is_ephemeral) THEN
        RAISE EXCEPTION 'POST_NOT_BURN_ON_READ' USING ERRCODE = 'P0001';
    END IF;

    v_now := pg_catalog.clock_timestamp();

    IF v_post.burned_at IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object(
            'found', true,
            'burned', true,
            'id', v_post.id,
            'channelId', v_post.channel_id,
            'body', '[BURNED]',
            'burnedAt', v_post.burned_at
        );
    END IF;

    IF v_post.burn_expires_at IS NOT NULL AND v_post.burn_expires_at <= v_now THEN
        UPDATE mf_community.channel_post
        SET body = '[BURNED]',
            burned_at = v_now,
            updated_at = v_now
        WHERE id = p_post_id;

        INSERT INTO mf_community.burn_audit_event (post_id, actor_id, action, occurred_at)
        VALUES (p_post_id, p_actor_id, 'BURNED', v_now);

        RETURN pg_catalog.jsonb_build_object(
            'found', true,
            'burned', true,
            'id', v_post.id,
            'channelId', v_post.channel_id,
            'body', '[BURNED]',
            'burnedAt', v_now
        );
    END IF;

    IF v_post.revealed_at IS NULL THEN
        v_expires := v_now + pg_catalog.make_interval(secs => v_post.burn_ttl_seconds);
        UPDATE mf_community.channel_post
        SET revealed_at = v_now,
            revealed_by = p_actor_id,
            burn_expires_at = v_expires,
            updated_at = v_now
        WHERE id = p_post_id
        RETURNING * INTO v_post;

        INSERT INTO mf_community.burn_audit_event (post_id, actor_id, action, occurred_at)
        VALUES (p_post_id, p_actor_id, 'REVEALED', v_now);
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'found', true,
        'burned', false,
        'id', v_post.id,
        'channelId', v_post.channel_id,
        'body', v_post.body,
        'burnTtlSeconds', v_post.burn_ttl_seconds,
        'revealedAt', v_post.revealed_at,
        'burnExpiresAt', v_post.burn_expires_at
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_community.reveal_burn_post(uuid, uuid) FROM PUBLIC;

-- 3.2 Burn a single expired burn-on-read / ephemeral post
CREATE OR REPLACE FUNCTION mf_community.burn_expired_post(p_post_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_post mf_community.channel_post;
    v_now timestamptz;
BEGIN
    SELECT * INTO v_post
    FROM mf_community.channel_post
    WHERE id = p_post_id
      AND (burn_on_read = true OR is_ephemeral = true)
      AND burned_at IS NULL
      AND burn_expires_at IS NOT NULL
      AND burn_expires_at <= pg_catalog.clock_timestamp()
    FOR UPDATE;

    IF v_post.id IS NULL THEN
        RETURN false;
    END IF;

    v_now := pg_catalog.clock_timestamp();
    UPDATE mf_community.channel_post
    SET body = '[BURNED]',
        burned_at = v_now,
        updated_at = v_now
    WHERE id = p_post_id;

    INSERT INTO mf_community.burn_audit_event (post_id, actor_id, action, occurred_at)
    VALUES (p_post_id, coalesce(v_post.revealed_by, v_post.author_id), 'BURNED', v_now);

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.burn_expired_post(uuid) FROM PUBLIC;

-- 3.3 Sweep all overdue burn-on-read posts (mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_community.sweep_expired_burn_posts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_post mf_community.channel_post;
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_count integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sweep_expired_burn_posts() FROM PUBLIC;

-- 3.4 Typing indicator notify helper (mf_auth)
CREATE OR REPLACE FUNCTION mf_community.emit_typing_indicator(
    p_channel_id uuid, p_actor_id uuid, p_root_post_id uuid DEFAULT NULL, p_is_typing boolean DEFAULT true
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid;
    v_now timestamptz;
    v_expires timestamptz;
    v_envelope jsonb;
BEGIN
    v_caller := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    IF p_actor_id IS NULL OR v_caller IS NULL OR p_actor_id <> v_caller THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    IF p_channel_id IS NULL OR NOT mf_community.is_channel_member(p_channel_id, p_actor_id) THEN
        RAISE EXCEPTION 'NOT_CHANNEL_MEMBER' USING ERRCODE = '42501';
    END IF;

    v_now := pg_catalog.clock_timestamp();
    v_expires := v_now + interval '4 seconds';
    v_envelope := pg_catalog.jsonb_build_object(
        'v', 1,
        'category', 'channel',
        'event', 'typing.updated',
        'table', 'mf_community.channel_member',
        'op', 'TYPING',
        'id', p_channel_id,
        'channelId', p_channel_id,
        'threadId', NULL,
        'rootPostId', p_root_post_id,
        'authorId', p_actor_id,
        'recipientIds', NULL,
        'silentRefreshIds', NULL,
        'filterContext', 'feed',
        'mandatory', false,
        'needsHydration', false,
        'payload', pg_catalog.jsonb_build_object(
            'channelId', p_channel_id,
            'accountId', p_actor_id,
            'rootPostId', p_root_post_id,
            'isTyping', coalesce(p_is_typing, true),
            'expiresAt', v_expires
        ),
        'previewText', NULL,
        'emittedAt', v_now
    );

    PERFORM pg_catalog.pg_notify('mf_realtime', v_envelope::text);
    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.emit_typing_indicator(uuid, uuid, uuid, boolean) FROM PUBLIC;

-- 3.5 Scheduled post dispatcher RPCs (mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_community.claim_next_scheduled_post()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_community.scheduled_post;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.claim_next_scheduled_post() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.deliver_scheduled_post(p_scheduled_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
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
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.deliver_scheduled_post(uuid) FROM PUBLIC;

DROP FUNCTION IF EXISTS mf_community.fail_scheduled_post(uuid, text, integer);
CREATE OR REPLACE FUNCTION mf_community.fail_scheduled_post(
    p_scheduled_id uuid, p_error text, p_retry_seconds integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_sched mf_community.scheduled_post;
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_next_status text;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.fail_scheduled_post(uuid, text, integer) FROM PUBLIC;

-- 3.6 Atomic 1:1 DM & Group DM creation / deduplication (mf_auth)
CREATE OR REPLACE FUNCTION mf_community.find_or_create_dm_channel(
    p_actor_id uuid, p_peer_ids uuid[], p_display_name text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid;
    v_peers uuid[];
    v_peer_count integer;
    v_active_count integer;
    v_channel_type text;
    v_dm_key text;
    v_slug text;
    v_display_name text;
    v_chan mf_community.workspace_channel;
    v_peer uuid;
BEGIN
    v_caller := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    IF p_actor_id IS NULL OR v_caller IS NULL OR p_actor_id <> v_caller THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(pg_catalog.array_agg(DISTINCT u ORDER BY u), ARRAY[]::uuid[])
    INTO v_peers
    FROM pg_catalog.unnest(coalesce(p_peer_ids, ARRAY[]::uuid[])) AS u
    WHERE u IS NOT NULL AND u <> p_actor_id;

    v_peer_count := coalesce(pg_catalog.cardinality(v_peers), 0);
    IF v_peer_count = 0 THEN
        RAISE EXCEPTION 'SELF_DM_FORBIDDEN' USING ERRCODE = '22023';
    END IF;
    IF v_peer_count > 7 THEN
        RAISE EXCEPTION 'GROUP_DM_MAX_8_MEMBERS' USING ERRCODE = '22023';
    END IF;

    SELECT count(*)::integer
    INTO v_active_count
    FROM mf_identity.account a
    WHERE a.id = ANY(v_peers) AND a.lifecycle_status = 'ACTIVE';

    IF v_active_count <> v_peer_count THEN
        RAISE EXCEPTION 'PEER_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (
        SELECT 1 FROM mf_profile.safety_block b
        WHERE (b.blocker_id = p_actor_id AND b.blocked_id = ANY(v_peers))
           OR (b.blocked_id = p_actor_id AND b.blocker_id = ANY(v_peers))
    ) THEN
        RAISE EXCEPTION 'BLOCKED_USER' USING ERRCODE = '42501';
    END IF;

    IF v_peer_count = 1 THEN
        v_channel_type := 'dm';
        v_dm_key := 'dm:' || least(p_actor_id::text, v_peers[1]::text) || ':' || greatest(p_actor_id::text, v_peers[1]::text);
        v_slug := 'dm-' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
        v_display_name := coalesce(nullif(pg_catalog.left(pg_catalog.btrim(p_display_name), 80), ''), 'Direct Message');
    ELSE
        v_channel_type := 'group_dm';
        v_dm_key := NULL;
        v_slug := 'gdm-' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
        v_display_name := coalesce(nullif(pg_catalog.left(pg_catalog.btrim(p_display_name), 80), ''), 'Group Message');
    END IF;

    IF pg_catalog.char_length(pg_catalog.btrim(v_display_name)) < 2 THEN
        v_display_name := CASE WHEN v_channel_type = 'dm' THEN 'Direct Message' ELSE 'Group Message' END;
    END IF;

    IF v_dm_key IS NOT NULL THEN
        INSERT INTO mf_community.workspace_channel (
            slug, display_name, channel_type, creator_id, dm_key
        ) VALUES (
            v_slug, v_display_name, v_channel_type, p_actor_id, v_dm_key
        )
        ON CONFLICT (dm_key) DO NOTHING
        RETURNING * INTO v_chan;

        IF v_chan.id IS NULL THEN
            SELECT * INTO v_chan
            FROM mf_community.workspace_channel
            WHERE dm_key = v_dm_key;
        END IF;
    ELSE
        INSERT INTO mf_community.workspace_channel (
            slug, display_name, channel_type, creator_id, dm_key
        ) VALUES (
            v_slug, v_display_name, v_channel_type, p_actor_id, NULL
        )
        RETURNING * INTO v_chan;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM mf_community.channel_member cm
        WHERE cm.channel_id = v_chan.id AND cm.account_id = p_actor_id
    ) THEN
        INSERT INTO mf_community.channel_member (channel_id, account_id, role)
        VALUES (
            v_chan.id,
            p_actor_id,
            CASE WHEN v_chan.creator_id = p_actor_id THEN 'owner' ELSE 'member' END
        )
        ON CONFLICT (channel_id, account_id) DO NOTHING;
    END IF;

    FOREACH v_peer IN ARRAY v_peers LOOP
        IF NOT EXISTS (
            SELECT 1 FROM mf_community.channel_member cm
            WHERE cm.channel_id = v_chan.id AND cm.account_id = v_peer
        ) THEN
            INSERT INTO mf_community.channel_member (channel_id, account_id, role)
            VALUES (v_chan.id, v_peer, 'member')
            ON CONFLICT (channel_id, account_id) DO NOTHING;
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'id', v_chan.id,
        'slug', v_chan.slug,
        'displayName', v_chan.display_name,
        'channelType', v_chan.channel_type,
        'creatorId', v_chan.creator_id,
        'dmKey', v_chan.dm_key,
        'createdAt', v_chan.created_at
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_community.find_or_create_dm_channel(uuid, uuid[], text) FROM PUBLIC;

-- 4. Realtime Hydration & NOTIFY Triggers (Burn-on-Read Leak Fix + M3 Events)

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
    END IF;

    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.hydrate_realtime_event(text, uuid) FROM PUBLIC;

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
    v_connection_id text;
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
            ELSIF coalesce((v_rec->>'burn_on_read')::boolean, false)
               OR coalesce((v_rec->>'is_ephemeral')::boolean, false) THEN
                v_preview_text := '[BURN_ON_READ]';
                v_needs_hydration := false;
            ELSE
                v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
                v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;
            END IF;
        END IF;

    ELSIF v_fq_table = 'mf_community.post_reaction' THEN
        v_category := 'post';
        v_event := CASE WHEN TG_OP = 'DELETE' THEN 'reaction.removed' ELSE 'reaction.added' END;
        v_id := (v_rec->>'post_id')::uuid;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_filter_context := 'feed';
        SELECT cp.channel_id, cp.root_post_id
        INTO v_channel_id, v_root_post_id
        FROM mf_community.channel_post cp
        WHERE cp.id = v_id;
        IF v_channel_id IS NULL THEN
            RETURN NULL;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'channelId', v_channel_id,
            'accountId', v_author_id,
            'emojiName', v_rec->>'emoji_name'
        );

    ELSIF v_fq_table = 'mf_community.post_acknowledgement' THEN
        v_category := 'post';
        v_event := 'post.acknowledged';
        v_id := (v_rec->>'post_id')::uuid;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_filter_context := 'feed';
        SELECT cp.channel_id, cp.root_post_id
        INTO v_channel_id, v_root_post_id
        FROM mf_community.channel_post cp
        WHERE cp.id = v_id;
        IF v_channel_id IS NULL THEN
            RETURN NULL;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'channelId', v_channel_id,
            'accountId', v_author_id,
            'acknowledged', (TG_OP <> 'DELETE')
        );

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

    ELSIF v_fq_table = 'mf_community.channel_bookmark' THEN
        v_category := 'channel';
        v_event := 'bookmark.updated';
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := (v_rec->>'channel_id')::uuid;
        v_author_id := (v_rec->>'created_by')::uuid;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'channelId', v_channel_id,
            'displayName', v_rec->>'display_name',
            'url', v_rec->>'url',
            'emoji', coalesce(v_rec->>'emoji', ''),
            'sortOrder', coalesce((v_rec->>'sort_order')::integer, 0),
            'op', TG_OP
        );

    ELSIF v_fq_table = 'mf_community.channel_join_request' THEN
        v_category := 'channel';
        v_event := 'join_request.updated';
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := NULL;
        v_author_id := (v_rec->>'requester_id')::uuid;
        SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
        INTO v_recipient_ids
        FROM (
            SELECT (v_rec->>'requester_id')::uuid AS acct_id
            UNION
            SELECT cm.account_id AS acct_id
            FROM mf_community.channel_member cm
            WHERE cm.channel_id = (v_rec->>'channel_id')::uuid
              AND cm.role IN ('owner', 'admin')
            UNION
            SELECT wc.creator_id AS acct_id
            FROM mf_community.workspace_channel wc
            WHERE wc.id = (v_rec->>'channel_id')::uuid
        ) u;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'channelId', (v_rec->>'channel_id')::uuid,
            'requesterId', v_author_id,
            'status', v_rec->>'status',
            'decidedBy', nullif(v_rec->>'decided_by', '')::uuid,
            'op', TG_OP
        );

    ELSIF v_fq_table = 'mf_community.server_draft' THEN
        v_category := 'channel';
        v_event := CASE WHEN TG_OP = 'DELETE' THEN 'draft.deleted' ELSE 'draft.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := NULL;
        v_root_post_id := nullif(v_rec->>'root_post_id', '')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_recipient_ids := ARRAY[v_author_id];
        v_connection_id := pg_catalog.left(
            CASE
                WHEN TG_OP = 'DELETE' THEN NULLIF(pg_catalog.current_setting('manfund.connection_id', true), '')
                ELSE coalesce(
                    nullif(v_rec->>'connection_id', ''),
                    NULLIF(pg_catalog.current_setting('manfund.connection_id', true), '')
                )
            END,
            128
        );
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'scope', v_rec->>'scope',
            'targetId', nullif(v_rec->>'target_id', '')::uuid,
            'rootPostId', v_root_post_id,
            'version', (v_rec->>'version')::integer,
            'connectionId', v_connection_id
        );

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
        'connectionId', v_connection_id,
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

-- M3 trigger bindings
DROP TRIGGER IF EXISTS trg_rt_post_reaction ON mf_community.post_reaction;
CREATE TRIGGER trg_rt_post_reaction
    AFTER INSERT OR DELETE ON mf_community.post_reaction
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_channel_bookmark ON mf_community.channel_bookmark;
CREATE TRIGGER trg_rt_channel_bookmark
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.channel_bookmark
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_channel_join_request ON mf_community.channel_join_request;
CREATE TRIGGER trg_rt_channel_join_request
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.channel_join_request
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_post_acknowledgement ON mf_community.post_acknowledgement;
CREATE TRIGGER trg_rt_post_acknowledgement
    AFTER INSERT OR DELETE ON mf_community.post_acknowledgement
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_server_draft ON mf_community.server_draft;
CREATE TRIGGER trg_rt_server_draft
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.server_draft
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- 5. Explicit Least-Privilege SQL GRANTs inside Migration
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_community TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_community.workspace_channel,
            mf_community.channel_member,
            mf_community.sidebar_category,
            mf_community.channel_join_request,
            mf_community.channel_bookmark,
            mf_community.custom_emoji,
            mf_community.channel_post,
            mf_community.channel_post_revision,
            mf_community.post_acknowledgement,
            mf_community.post_reaction,
            mf_community.server_draft,
            mf_community.scheduled_post,
            mf_community.post_reminder
        TO mf_auth;
        GRANT SELECT, INSERT ON mf_community.burn_audit_event TO mf_auth;
        GRANT USAGE, SELECT ON SEQUENCE
            mf_community.channel_post_seq_seq,
            mf_community.burn_audit_event_id_seq
        TO mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_community.is_channel_member(uuid, uuid),
            mf_community.is_channel_admin(uuid, uuid),
            mf_community.can_view_burn_audit(uuid, uuid),
            mf_community.filter_active_account_ids(uuid[]),
            mf_community.burn_ephemeral_post(uuid, uuid),
            mf_community.reveal_burn_post(uuid, uuid),
            mf_community.burn_expired_post(uuid),
            mf_community.emit_typing_indicator(uuid, uuid, uuid, boolean),
            mf_community.find_or_create_dm_channel(uuid, uuid[], text)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_community, mf_platform TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_community.burn_expired_post(uuid),
            mf_community.sweep_expired_burn_posts(),
            mf_community.claim_next_scheduled_post(),
            mf_community.deliver_scheduled_post(uuid),
            mf_community.fail_scheduled_post(uuid, text, integer),
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (51)
ON CONFLICT (version) DO NOTHING;

COMMIT;
