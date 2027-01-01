BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 51) THEN
        RAISE EXCEPTION 'Synthetic schema v51 required for Milestone M4';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Existing Table Upgrades (Preserving L4 / S3 Compatibility)
-- ============================================================================

-- 1.1 mf_community.creative_poll: multi-format polls (single, multi, scale <= 20, text)
ALTER TABLE mf_community.creative_poll
    ALTER COLUMN options SET DEFAULT ARRAY[]::text[];

ALTER TABLE mf_community.creative_poll
    ADD COLUMN IF NOT EXISTS poll_type text NOT NULL DEFAULT 'single'
        CHECK (poll_type IN ('single', 'multi', 'scale', 'text')),
    ADD COLUMN IF NOT EXISTS post_id uuid REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS scale_min integer,
    ADD COLUMN IF NOT EXISTS scale_max integer,
    ADD COLUMN IF NOT EXISTS max_choices integer CHECK (max_choices IS NULL OR max_choices >= 1),
    ADD COLUMN IF NOT EXISTS allow_skip boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS closes_at timestamptz,
    ADD COLUMN IF NOT EXISTS closed_at timestamptz;

ALTER TABLE mf_community.creative_poll
    DROP CONSTRAINT IF EXISTS creative_poll_options_check;

DO $cpoll_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.creative_poll'::regclass
          AND conname = 'creative_poll_type_bounds_check'
    ) THEN
        ALTER TABLE mf_community.creative_poll
            ADD CONSTRAINT creative_poll_type_bounds_check
            CHECK (
                (
                    poll_type IN ('single', 'multi')
                    AND array_length(options, 1) BETWEEN 2 AND 15
                    AND (max_choices IS NULL OR max_choices <= array_length(options, 1))
                )
                OR (
                    poll_type = 'scale'
                    AND coalesce(array_length(options, 1), 0) = 0
                    AND scale_min IS NOT NULL
                    AND scale_max IS NOT NULL
                    AND scale_max > scale_min
                    AND (scale_max - scale_min) <= 20
                )
                OR (
                    poll_type = 'text'
                    AND coalesce(array_length(options, 1), 0) = 0
                )
            );
    END IF;
END $cpoll_chk$;

CREATE INDEX IF NOT EXISTS idx_creative_poll_post
    ON mf_community.creative_poll (post_id)
    WHERE post_id IS NOT NULL;

-- 1.2 mf_community.feed_post: visibility, content warning, reply tree, counts, revisions, soft-delete, poll link
ALTER TABLE mf_community.feed_post
    DROP CONSTRAINT IF EXISTS feed_post_visibility_check;
ALTER TABLE mf_community.feed_post
    ADD CONSTRAINT feed_post_visibility_check
    CHECK (visibility IN ('PUBLIC', 'UNLISTED', 'FOLLOWERS', 'PRIVATE', 'DIRECT', 'DRAFT'));

ALTER TABLE mf_community.feed_post
    DROP CONSTRAINT IF EXISTS feed_post_post_kind_check;
ALTER TABLE mf_community.feed_post
    ADD CONSTRAINT feed_post_post_kind_check
    CHECK (post_kind IN ('UPDATE', 'QUESTION', 'REVIEW', 'NEWS_SUBMISSION', 'THREAD'));

ALTER TABLE mf_community.feed_post
    ADD COLUMN IF NOT EXISTS content_warning text NOT NULL DEFAULT '' CHECK (char_length(content_warning) <= 240),
    ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en' CHECK (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
    ADD COLUMN IF NOT EXISTS reply_to_post_id uuid REFERENCES mf_community.feed_post(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS root_post_id uuid REFERENCES mf_community.feed_post(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS thread_position integer NOT NULL DEFAULT 0 CHECK (thread_position >= 0),
    ADD COLUMN IF NOT EXISTS hashtags text[] NOT NULL DEFAULT ARRAY[]::text[] CHECK (cardinality(hashtags) <= 16),
    ADD COLUMN IF NOT EXISTS mention_account_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[] CHECK (cardinality(mention_account_ids) <= 20),
    ADD COLUMN IF NOT EXISTS like_count integer NOT NULL DEFAULT 0 CHECK (like_count >= 0),
    ADD COLUMN IF NOT EXISTS repost_count integer NOT NULL DEFAULT 0 CHECK (repost_count >= 0),
    ADD COLUMN IF NOT EXISTS quote_count integer NOT NULL DEFAULT 0 CHECK (quote_count >= 0),
    ADD COLUMN IF NOT EXISTS reply_count integer NOT NULL DEFAULT 0 CHECK (reply_count >= 0),
    ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    ADD COLUMN IF NOT EXISTS edited_at timestamptz,
    ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
    ADD COLUMN IF NOT EXISTS poll_id uuid REFERENCES mf_community.creative_poll(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_feed_post_root_created
    ON mf_community.feed_post (root_post_id, thread_position ASC, created_at ASC)
    WHERE root_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_feed_post_reply_to
    ON mf_community.feed_post (reply_to_post_id)
    WHERE reply_to_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_feed_post_hashtags_gin
    ON mf_community.feed_post USING gin (hashtags);
CREATE INDEX IF NOT EXISTS idx_feed_post_author_created
    ON mf_community.feed_post (author_id, created_at DESC);

-- Helper for safety_block + mod_list block check (does not query feed_post -> zero RLS recursion)
CREATE OR REPLACE FUNCTION mf_community.is_author_blocked_for_viewer(p_author_id uuid, p_viewer_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_viewer_id IS NOT NULL AND (
        EXISTS (
            SELECT 1 FROM mf_profile.safety_block b
            WHERE (b.blocker_id = p_author_id AND b.blocked_id = p_viewer_id)
               OR (b.blocked_id = p_author_id AND b.blocker_id = p_viewer_id)
        )
        OR EXISTS (
            SELECT 1 FROM mf_governance.mod_list ml
            WHERE ml.owner_id = p_viewer_id
              AND ml.purpose = 'block'
              AND p_author_id = ANY(ml.member_account_ids)
        )
    );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_author_blocked_for_viewer(uuid, uuid) FROM PUBLIC;

-- Visibility helper used across dependent tables, triggers, and RPCs
CREATE OR REPLACE FUNCTION mf_community.is_feed_post_visible(p_post_id uuid, p_viewer_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT EXISTS (
        SELECT 1
        FROM mf_community.feed_post fp
        WHERE fp.id = p_post_id
          AND fp.deleted_at IS NULL
          AND (
              fp.author_id = p_viewer_id
              OR (
                  fp.moderation_state = 'VISIBLE'
                  AND NOT mf_community.is_author_blocked_for_viewer(fp.author_id, p_viewer_id)
                  AND (
                      fp.visibility IN ('PUBLIC', 'UNLISTED')
                      OR (
                          fp.visibility = 'FOLLOWERS'
                          AND p_viewer_id IS NOT NULL
                          AND EXISTS (
                              SELECT 1 FROM mf_community.follow_edge fe
                              WHERE fe.follower_id = p_viewer_id
                                AND fe.target_id = fp.author_id
                          )
                      )
                      OR (
                          fp.visibility = 'DIRECT'
                          AND p_viewer_id IS NOT NULL
                          AND p_viewer_id = ANY(fp.mention_account_ids)
                      )
                  )
              )
          )
    );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_feed_post_visible(uuid, uuid) FROM PUBLIC;

-- Upgrade feed_post RLS (no self-table recursion; split write policies so soft-deleted rows remain hidden)
DROP POLICY IF EXISTS feed_read ON mf_community.feed_post;
DROP POLICY IF EXISTS feed_write ON mf_community.feed_post;
DROP POLICY IF EXISTS feed_insert ON mf_community.feed_post;
DROP POLICY IF EXISTS feed_update ON mf_community.feed_post;
DROP POLICY IF EXISTS feed_delete ON mf_community.feed_post;

CREATE POLICY feed_read ON mf_community.feed_post FOR SELECT
    USING (
        deleted_at IS NULL
        AND (
            author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            OR (
                moderation_state = 'VISIBLE'
                AND NOT mf_community.is_author_blocked_for_viewer(
                    author_id,
                    NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                )
                AND (
                    visibility IN ('PUBLIC', 'UNLISTED')
                    OR (
                        visibility = 'FOLLOWERS'
                        AND NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid IS NOT NULL
                        AND EXISTS (
                            SELECT 1 FROM mf_community.follow_edge fe
                            WHERE fe.follower_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                              AND fe.target_id = author_id
                        )
                    )
                    OR (
                        visibility = 'DIRECT'
                        AND NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid IS NOT NULL
                        AND NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid = ANY(mention_account_ids)
                    )
                )
            )
        )
    );

CREATE POLICY feed_insert ON mf_community.feed_post FOR INSERT
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE POLICY feed_update ON mf_community.feed_post FOR UPDATE
    USING (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND deleted_at IS NULL
    )
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE POLICY feed_delete ON mf_community.feed_post FOR DELETE
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- Preserve exact L4 column names & order in mf_community.public_feed while filtering soft-deleted posts
CREATE OR REPLACE VIEW mf_community.public_feed WITH (security_barrier = true) AS
SELECT id, post_kind, title, body, tags, source_attribution, reaction_count, created_at
FROM mf_community.feed_post
WHERE visibility = 'PUBLIC' AND moderation_state = 'VISIBLE' AND deleted_at IS NULL
ORDER BY created_at DESC;
REVOKE ALL ON mf_community.public_feed FROM PUBLIC;

-- Reply count synchronization trigger on mf_community.feed_post
CREATE OR REPLACE FUNCTION mf_community.sync_feed_post_reply_count()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.deleted_at IS NULL THEN
            IF NEW.reply_to_post_id IS NOT NULL THEN
                UPDATE mf_community.feed_post
                SET reply_count = reply_count + 1
                WHERE id = NEW.reply_to_post_id;
            END IF;
            IF NEW.root_post_id IS NOT NULL AND NEW.root_post_id IS DISTINCT FROM NEW.reply_to_post_id THEN
                UPDATE mf_community.feed_post
                SET reply_count = reply_count + 1
                WHERE id = NEW.root_post_id;
            END IF;
        END IF;
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
            IF OLD.reply_to_post_id IS NOT NULL THEN
                UPDATE mf_community.feed_post
                SET reply_count = greatest(0, reply_count - 1)
                WHERE id = OLD.reply_to_post_id;
            END IF;
            IF OLD.root_post_id IS NOT NULL AND OLD.root_post_id IS DISTINCT FROM OLD.reply_to_post_id THEN
                UPDATE mf_community.feed_post
                SET reply_count = greatest(0, reply_count - 1)
                WHERE id = OLD.root_post_id;
            END IF;
        ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
            IF NEW.reply_to_post_id IS NOT NULL THEN
                UPDATE mf_community.feed_post
                SET reply_count = reply_count + 1
                WHERE id = NEW.reply_to_post_id;
            END IF;
            IF NEW.root_post_id IS NOT NULL AND NEW.root_post_id IS DISTINCT FROM NEW.reply_to_post_id THEN
                UPDATE mf_community.feed_post
                SET reply_count = reply_count + 1
                WHERE id = NEW.root_post_id;
            END IF;
        END IF;
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        IF OLD.deleted_at IS NULL THEN
            IF OLD.reply_to_post_id IS NOT NULL THEN
                UPDATE mf_community.feed_post
                SET reply_count = greatest(0, reply_count - 1)
                WHERE id = OLD.reply_to_post_id;
            END IF;
            IF OLD.root_post_id IS NOT NULL AND OLD.root_post_id IS DISTINCT FROM OLD.reply_to_post_id THEN
                UPDATE mf_community.feed_post
                SET reply_count = greatest(0, reply_count - 1)
                WHERE id = OLD.root_post_id;
            END IF;
        END IF;
        RETURN OLD;
    END IF;
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sync_feed_post_reply_count() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_feed_post_reply_count_ins ON mf_community.feed_post;
CREATE TRIGGER trg_sync_feed_post_reply_count_ins
    AFTER INSERT ON mf_community.feed_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_feed_post_reply_count();

DROP TRIGGER IF EXISTS trg_sync_feed_post_reply_count_upd ON mf_community.feed_post;
CREATE TRIGGER trg_sync_feed_post_reply_count_upd
    AFTER UPDATE OF deleted_at ON mf_community.feed_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_feed_post_reply_count();

DROP TRIGGER IF EXISTS trg_sync_feed_post_reply_count_del ON mf_community.feed_post;
CREATE TRIGGER trg_sync_feed_post_reply_count_del
    AFTER DELETE ON mf_community.feed_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_feed_post_reply_count();

-- 1.3 mf_community.threadgate_policy: quote approval mode, hidden replies, tight RLS & reply enforcement
ALTER TABLE mf_community.threadgate_policy
    ADD COLUMN IF NOT EXISTS quote_approval_mode text NOT NULL DEFAULT 'AUTO'
        CHECK (quote_approval_mode IN ('AUTO', 'MANUAL', 'NONE')),
    ADD COLUMN IF NOT EXISTS hidden_reply_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[];

CREATE OR REPLACE FUNCTION mf_community.sync_threadgate_quote_mode()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.allow_quotes = false AND NEW.quote_approval_mode = 'AUTO' THEN
            NEW.quote_approval_mode := 'NONE';
        ELSIF NEW.quote_approval_mode = 'NONE' THEN
            NEW.allow_quotes := false;
        ELSE
            NEW.allow_quotes := true;
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.quote_approval_mode IS DISTINCT FROM OLD.quote_approval_mode THEN
        NEW.allow_quotes := (NEW.quote_approval_mode <> 'NONE');
    ELSIF NEW.allow_quotes IS DISTINCT FROM OLD.allow_quotes THEN
        IF NEW.allow_quotes = false THEN
            NEW.quote_approval_mode := 'NONE';
        ELSIF NEW.quote_approval_mode = 'NONE' THEN
            NEW.quote_approval_mode := 'AUTO';
        END IF;
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sync_threadgate_quote_mode() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_threadgate_quote_mode ON mf_community.threadgate_policy;
CREATE TRIGGER trg_sync_threadgate_quote_mode
    BEFORE INSERT OR UPDATE ON mf_community.threadgate_policy
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_threadgate_quote_mode();

UPDATE mf_community.threadgate_policy
SET quote_approval_mode = 'NONE'
WHERE allow_quotes = false AND quote_approval_mode <> 'NONE';

DO $tg_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.threadgate_policy'::regclass
          AND conname = 'threadgate_allow_quotes_mode_check'
    ) THEN
        ALTER TABLE mf_community.threadgate_policy
            ADD CONSTRAINT threadgate_allow_quotes_mode_check
            CHECK (allow_quotes = (quote_approval_mode <> 'NONE'));
    END IF;
END $tg_chk$;

DROP POLICY IF EXISTS threadgate_write ON mf_community.threadgate_policy;
CREATE POLICY threadgate_write ON mf_community.threadgate_policy FOR ALL
    USING (
        owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.feed_post fp
            WHERE fp.id = post_id
              AND fp.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND fp.deleted_at IS NULL
        )
    )
    WITH CHECK (
        owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.feed_post fp
            WHERE fp.id = post_id
              AND fp.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND fp.deleted_at IS NULL
        )
    );

CREATE OR REPLACE FUNCTION mf_community.enforce_threadgate_reply()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_target_id uuid;
    v_root_id uuid;
    v_parent record;
    v_root record;
    v_pol record;
    v_check_id uuid;
    v_check_mentions uuid[];
BEGIN
    IF TG_TABLE_NAME = 'feed_post' THEN
        IF NEW.reply_to_post_id IS NULL THEN
            NEW.reply_to_post_id := NEW.root_post_id;
        END IF;
        v_target_id := NEW.reply_to_post_id;
    ELSE
        v_target_id := NEW.post_id;
    END IF;

    IF v_target_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT fp.id, fp.author_id, fp.root_post_id, fp.visibility, fp.moderation_state, fp.deleted_at, fp.mention_account_ids
    INTO v_parent
    FROM mf_community.feed_post fp
    WHERE fp.id = v_target_id;

    IF NOT FOUND OR v_parent.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'POST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_parent.visibility IN ('DRAFT', 'PRIVATE') AND NEW.author_id <> v_parent.author_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_parent.moderation_state <> 'VISIBLE' AND NEW.author_id <> v_parent.author_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF NOT mf_community.is_feed_post_visible(v_parent.id, NEW.author_id) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    v_root_id := coalesce(v_parent.root_post_id, v_parent.id);
    IF TG_TABLE_NAME = 'feed_post' THEN
        NEW.root_post_id := v_root_id;
    END IF;

    IF v_root_id <> v_parent.id THEN
        SELECT fp.id, fp.author_id, fp.root_post_id, fp.visibility, fp.moderation_state, fp.deleted_at, fp.mention_account_ids
        INTO v_root
        FROM mf_community.feed_post fp
        WHERE fp.id = v_root_id;

        IF NOT FOUND OR v_root.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'POST_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;
        IF v_root.visibility IN ('DRAFT', 'PRIVATE') AND NEW.author_id <> v_root.author_id THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
        IF v_root.moderation_state <> 'VISIBLE' AND NEW.author_id <> v_root.author_id THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
        IF NOT mf_community.is_feed_post_visible(v_root.id, NEW.author_id) THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    ELSE
        v_root := v_parent;
    END IF;

    -- Evaluate threadgate policy on both root and parent (if distinct)
    FOR i IN 1..2 LOOP
        IF i = 1 THEN
            v_check_id := v_root.id;
            v_check_mentions := coalesce(v_root.mention_account_ids, ARRAY[]::uuid[]);
        ELSE
            IF v_parent.id = v_root.id THEN
                EXIT;
            END IF;
            v_check_id := v_parent.id;
            v_check_mentions := coalesce(v_parent.mention_account_ids, ARRAY[]::uuid[]);
        END IF;

        SELECT tp.owner_id, tp.reply_scope
        INTO v_pol
        FROM mf_community.threadgate_policy tp
        WHERE tp.post_id = v_check_id;

        IF FOUND THEN
            IF v_pol.reply_scope = 'FOLLOWERS' THEN
                IF NEW.author_id <> v_pol.owner_id
                   AND NOT EXISTS (
                       SELECT 1 FROM mf_community.follow_edge fe
                       WHERE fe.follower_id = NEW.author_id
                         AND fe.target_id = v_pol.owner_id
                   ) THEN
                    RAISE EXCEPTION 'THREADGATE_REPLY_DENIED' USING ERRCODE = '42501';
                END IF;
            ELSIF v_pol.reply_scope = 'MENTIONED' THEN
                IF NEW.author_id <> v_pol.owner_id
                   AND NOT (NEW.author_id = ANY(v_check_mentions)) THEN
                    RAISE EXCEPTION 'THREADGATE_REPLY_DENIED' USING ERRCODE = '42501';
                END IF;
            ELSIF v_pol.reply_scope = 'NONE' THEN
                IF NEW.author_id <> v_pol.owner_id THEN
                    RAISE EXCEPTION 'THREADGATE_REPLY_DENIED' USING ERRCODE = '42501';
                END IF;
            END IF;
        END IF;
    END LOOP;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.enforce_threadgate_reply() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_enforce_threadgate_feed_post ON mf_community.feed_post;
CREATE TRIGGER trg_enforce_threadgate_feed_post
    BEFORE INSERT OR UPDATE OF reply_to_post_id, root_post_id ON mf_community.feed_post
    FOR EACH ROW
    WHEN (NEW.reply_to_post_id IS NOT NULL OR NEW.root_post_id IS NOT NULL)
    EXECUTE FUNCTION mf_community.enforce_threadgate_reply();

DROP TRIGGER IF EXISTS trg_enforce_threadgate_post_comment ON mf_community.post_comment;
CREATE TRIGGER trg_enforce_threadgate_post_comment
    BEFORE INSERT OR UPDATE OF post_id ON mf_community.post_comment
    FOR EACH ROW
    EXECUTE FUNCTION mf_community.enforce_threadgate_reply();

CREATE OR REPLACE FUNCTION mf_community.guard_creative_poll_post()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF NEW.post_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM mf_community.feed_post fp
            WHERE fp.id = NEW.post_id
              AND fp.deleted_at IS NULL
              AND fp.author_id = NEW.creator_id
        ) THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_creative_poll_post() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_creative_poll_post ON mf_community.creative_poll;
CREATE TRIGGER trg_guard_creative_poll_post
    BEFORE INSERT OR UPDATE ON mf_community.creative_poll
    FOR EACH ROW
    WHEN (NEW.post_id IS NOT NULL)
    EXECUTE FUNCTION mf_community.guard_creative_poll_post();

-- 1.4 mf_community.quote_post: FEP-044f detach state machine, RLS, guard & quote_count sync
ALTER TABLE mf_community.quote_post
    ADD COLUMN IF NOT EXISTS detached_at timestamptz,
    ADD COLUMN IF NOT EXISTS detached_by uuid REFERENCES mf_identity.account(id);

DROP POLICY IF EXISTS quote_post_read ON mf_community.quote_post;
CREATE POLICY quote_post_read ON mf_community.quote_post FOR SELECT
    USING (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR (
            EXISTS (
                SELECT 1 FROM mf_community.feed_post qed
                WHERE qed.id = quoted_post_id
                  AND qed.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            )
            AND (
                mf_community.is_feed_post_visible(quoting_post_id, NULL)
                OR mf_community.is_feed_post_visible(
                    quoting_post_id,
                    NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                )
            )
        )
        OR (
            consent_status = 'APPROVED'
            AND mf_community.is_feed_post_visible(
                quoting_post_id,
                NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            )
        )
    );

CREATE OR REPLACE FUNCTION mf_community.guard_quote_post()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_quoting record;
    v_quoted record;
    v_tg record;
    v_actor uuid;
    v_quoted_author uuid;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.quoting_post_id = NEW.quoted_post_id THEN
            RAISE EXCEPTION 'SELF_QUOTE_FORBIDDEN' USING ERRCODE = '22023';
        END IF;

        SELECT fp.author_id, fp.deleted_at
        INTO v_quoting
        FROM mf_community.feed_post fp
        WHERE fp.id = NEW.quoting_post_id;

        IF NOT FOUND OR v_quoting.deleted_at IS NOT NULL OR v_quoting.author_id <> NEW.author_id THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;

        SELECT fp.author_id, fp.visibility, fp.moderation_state, fp.deleted_at
        INTO v_quoted
        FROM mf_community.feed_post fp
        WHERE fp.id = NEW.quoted_post_id;

        IF NOT FOUND OR v_quoted.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'POST_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

        IF NEW.author_id <> v_quoted.author_id THEN
            IF v_quoted.moderation_state <> 'VISIBLE'
               OR v_quoted.visibility NOT IN ('PUBLIC', 'UNLISTED', 'FOLLOWERS') THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
            IF mf_community.is_author_blocked_for_viewer(v_quoted.author_id, NEW.author_id) THEN
                RAISE EXCEPTION 'BLOCKED_USER' USING ERRCODE = '42501';
            END IF;
            IF NOT mf_community.is_feed_post_visible(NEW.quoted_post_id, NEW.author_id) THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        END IF;

        SELECT tp.allow_quotes, tp.quote_approval_mode
        INTO v_tg
        FROM mf_community.threadgate_policy tp
        WHERE tp.post_id = NEW.quoted_post_id;

        IF FOUND AND NEW.author_id <> v_quoted.author_id THEN
            IF NOT v_tg.allow_quotes OR v_tg.quote_approval_mode = 'NONE' THEN
                RAISE EXCEPTION 'QUOTE_NOT_ALLOWED' USING ERRCODE = '42501';
            ELSIF v_tg.quote_approval_mode = 'MANUAL' THEN
                NEW.consent_status := 'PENDING';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE'
    IF NEW.quoting_post_id IS DISTINCT FROM OLD.quoting_post_id
       OR NEW.quoted_post_id IS DISTINCT FROM OLD.quoted_post_id
       OR NEW.author_id IS DISTINCT FROM OLD.author_id THEN
        RAISE EXCEPTION 'IMMUTABLE_QUOTE_KEY' USING ERRCODE = '42501';
    END IF;

    IF NEW.consent_status IS DISTINCT FROM OLD.consent_status THEN
        v_actor := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
        SELECT fp.author_id INTO v_quoted_author
        FROM mf_community.feed_post fp
        WHERE fp.id = NEW.quoted_post_id;

        IF v_actor IS NULL THEN
            IF session_user IN ('mf_auth', 'mf_processor') THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        ELSIF v_actor IS DISTINCT FROM v_quoted_author THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;

        IF NEW.consent_status = 'DETACHED_BY_AUTHOR' THEN
            NEW.detached_at := coalesce(NEW.detached_at, pg_catalog.clock_timestamp());
            NEW.detached_by := coalesce(NEW.detached_by, v_actor, v_quoted_author);
        ELSIF NEW.consent_status = 'APPROVED' THEN
            NEW.detached_at := NULL;
            NEW.detached_by := NULL;
        END IF;
    END IF;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_quote_post() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_quote_post ON mf_community.quote_post;
CREATE TRIGGER trg_guard_quote_post
    BEFORE INSERT OR UPDATE ON mf_community.quote_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_quote_post();

CREATE OR REPLACE FUNCTION mf_community.recompute_feed_post_quote_count(p_quoted_post_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    UPDATE mf_community.feed_post fp
    SET quote_count = (
        SELECT count(*)::integer
        FROM mf_community.quote_post qp
        JOIN mf_community.feed_post qfp ON qfp.id = qp.quoting_post_id
        WHERE qp.quoted_post_id = fp.id
          AND qp.consent_status = 'APPROVED'
          AND qfp.deleted_at IS NULL
          AND qfp.moderation_state = 'VISIBLE'
          AND qfp.visibility NOT IN ('DRAFT', 'PRIVATE')
    )
    WHERE fp.id = p_quoted_post_id;
$fn$;
REVOKE ALL ON FUNCTION mf_community.recompute_feed_post_quote_count(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.sync_feed_post_quote_count()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM mf_community.recompute_feed_post_quote_count(NEW.quoted_post_id);
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.quoted_post_id IS DISTINCT FROM NEW.quoted_post_id THEN
            PERFORM mf_community.recompute_feed_post_quote_count(OLD.quoted_post_id);
            PERFORM mf_community.recompute_feed_post_quote_count(NEW.quoted_post_id);
        ELSIF OLD.consent_status IS DISTINCT FROM NEW.consent_status THEN
            PERFORM mf_community.recompute_feed_post_quote_count(NEW.quoted_post_id);
        END IF;
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        PERFORM mf_community.recompute_feed_post_quote_count(OLD.quoted_post_id);
        RETURN OLD;
    END IF;
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sync_feed_post_quote_count() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_feed_post_quote_count ON mf_community.quote_post;
CREATE TRIGGER trg_sync_feed_post_quote_count
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.quote_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_feed_post_quote_count();

CREATE OR REPLACE FUNCTION mf_community.sync_quoting_post_quote_counts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_quoted_id uuid;
BEGIN
    IF (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
       OR (OLD.visibility IS DISTINCT FROM NEW.visibility)
       OR (OLD.moderation_state IS DISTINCT FROM NEW.moderation_state) THEN
        FOR v_quoted_id IN
            SELECT DISTINCT qp.quoted_post_id
            FROM mf_community.quote_post qp
            WHERE qp.quoting_post_id = NEW.id
        LOOP
            PERFORM mf_community.recompute_feed_post_quote_count(v_quoted_id);
        END LOOP;
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sync_quoting_post_quote_counts() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_quoting_post_quote_counts ON mf_community.feed_post;
CREATE TRIGGER trg_sync_quoting_post_quote_counts
    AFTER UPDATE OF deleted_at, visibility, moderation_state ON mf_community.feed_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_quoting_post_quote_counts();

-- ============================================================================
-- 2. New Tables in 0052 (All Forced RLS + REVOKE ALL FROM PUBLIC)
-- ============================================================================

-- 2.1 Immutable Feed Post Edit Revisions
CREATE TABLE IF NOT EXISTS mf_community.feed_post_revision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    revision integer NOT NULL CHECK (revision >= 1),
    editor_id uuid NOT NULL REFERENCES mf_identity.account(id),
    title text NOT NULL DEFAULT '',
    body text NOT NULL,
    content_warning text NOT NULL DEFAULT '',
    language text NOT NULL DEFAULT 'en',
    alt_texts_json jsonb NOT NULL DEFAULT '[]'::jsonb,
    edited_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (post_id, revision)
);

CREATE OR REPLACE FUNCTION mf_community.forbid_feed_post_revision_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    RAISE EXCEPTION 'IMMUTABLE_REVISION_LEDGER' USING ERRCODE = '42501';
END $fn$;
REVOKE ALL ON FUNCTION mf_community.forbid_feed_post_revision_mutation() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_forbid_feed_post_revision_mutation ON mf_community.feed_post_revision;
CREATE TRIGGER trg_forbid_feed_post_revision_mutation
    BEFORE UPDATE OR DELETE ON mf_community.feed_post_revision
    FOR EACH ROW EXECUTE FUNCTION mf_community.forbid_feed_post_revision_mutation();

-- 2.2 Gallery Attachments (>4 up to 12 items, portfolio/media or SafeLink LINK_CARD)
CREATE TABLE IF NOT EXISTS mf_community.feed_post_attachment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES mf_identity.account(id),
    portfolio_item_id uuid REFERENCES mf_profile.portfolio_item(id) ON DELETE SET NULL,
    media_id uuid REFERENCES mf_uploads.media_object(id) ON DELETE SET NULL,
    attachment_kind text NOT NULL DEFAULT 'IMAGE' CHECK (attachment_kind IN ('IMAGE', 'LINK_CARD')),
    url text CHECK (url IS NULL OR url ~ '^https://[^@\s]+$'),
    alt_text text NOT NULL DEFAULT '' CHECK (char_length(alt_text) <= 2000),
    sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 11),
    width integer CHECK (width IS NULL OR width > 0),
    height integer CHECK (height IS NULL OR height > 0),
    is_gallery_promoted boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (post_id, sort_order),
    CONSTRAINT feed_post_attachment_kind_check CHECK (
        (attachment_kind = 'IMAGE' AND (portfolio_item_id IS NOT NULL OR media_id IS NOT NULL) AND url IS NULL)
        OR (attachment_kind = 'LINK_CARD' AND url IS NOT NULL AND portfolio_item_id IS NULL AND media_id IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_feed_post_attachment_post
    ON mf_community.feed_post_attachment (post_id, sort_order ASC);

CREATE OR REPLACE FUNCTION mf_community.guard_feed_post_attachment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_post_author uuid;
    v_post_deleted timestamptz;
    v_count integer;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.post_id IS DISTINCT FROM OLD.post_id
           OR NEW.author_id IS DISTINCT FROM OLD.author_id THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT fp.author_id, fp.deleted_at
    INTO v_post_author, v_post_deleted
    FROM mf_community.feed_post fp
    WHERE fp.id = NEW.post_id;

    IF NOT FOUND OR v_post_deleted IS NOT NULL OR v_post_author <> NEW.author_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' THEN
        SELECT count(*)::integer INTO v_count
        FROM mf_community.feed_post_attachment a
        WHERE a.post_id = NEW.post_id;

        IF v_count >= 12 THEN
            RAISE EXCEPTION 'MAX_ATTACHMENTS_EXCEEDED' USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW.portfolio_item_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM mf_profile.portfolio_item pi
            WHERE pi.id = NEW.portfolio_item_id AND pi.account_id = NEW.author_id
        ) THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF NEW.media_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM mf_uploads.media_object mo
            WHERE mo.id = NEW.media_id AND mo.owner_id = NEW.author_id
        ) THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_feed_post_attachment() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_feed_post_attachment ON mf_community.feed_post_attachment;
CREATE TRIGGER trg_guard_feed_post_attachment
    BEFORE INSERT OR UPDATE ON mf_community.feed_post_attachment
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_feed_post_attachment();

-- 2.3 Likes & Reposts
CREATE TABLE IF NOT EXISTS mf_community.feed_like (
    post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (post_id, account_id)
);

CREATE TABLE IF NOT EXISTS mf_community.feed_repost (
    post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (post_id, account_id)
);

CREATE OR REPLACE FUNCTION mf_community.sync_feed_post_like_count()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE mf_community.feed_post
        SET like_count = like_count + 1
        WHERE id = NEW.post_id;
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE mf_community.feed_post
        SET like_count = greatest(0, like_count - 1)
        WHERE id = OLD.post_id;
        RETURN OLD;
    END IF;
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sync_feed_post_like_count() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_feed_post_like_count ON mf_community.feed_like;
CREATE TRIGGER trg_sync_feed_post_like_count
    AFTER INSERT OR DELETE ON mf_community.feed_like
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_feed_post_like_count();

CREATE OR REPLACE FUNCTION mf_community.sync_feed_post_repost_count()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE mf_community.feed_post
        SET repost_count = repost_count + 1
        WHERE id = NEW.post_id;
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE mf_community.feed_post
        SET repost_count = greatest(0, repost_count - 1)
        WHERE id = OLD.post_id;
        RETURN OLD;
    END IF;
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sync_feed_post_repost_count() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_feed_post_repost_count ON mf_community.feed_repost;
CREATE TRIGGER trg_sync_feed_post_repost_count
    AFTER INSERT OR DELETE ON mf_community.feed_repost
    FOR EACH ROW EXECUTE FUNCTION mf_community.sync_feed_post_repost_count();

-- 2.4 Poll Skips & Multi-Format Vote Guard
CREATE TABLE IF NOT EXISTS mf_community.poll_skip (
    poll_id uuid NOT NULL REFERENCES mf_community.creative_poll(id) ON DELETE CASCADE,
    voter_id uuid NOT NULL REFERENCES mf_identity.account(id),
    skipped_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (poll_id, voter_id)
);

ALTER TABLE mf_community.poll_vote
    ADD COLUMN IF NOT EXISTS option_indices integer[] NOT NULL DEFAULT ARRAY[]::integer[],
    ADD COLUMN IF NOT EXISTS scale_value integer,
    ADD COLUMN IF NOT EXISTS text_answer text
        CHECK (text_answer IS NULL OR char_length(btrim(text_answer)) BETWEEN 1 AND 500);

CREATE OR REPLACE FUNCTION mf_community.guard_poll_vote()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_poll mf_community.creative_poll;
    v_opt_len integer;
    v_cnt integer;
    v_distinct integer;
BEGIN
    SELECT * INTO v_poll
    FROM mf_community.creative_poll cp
    WHERE cp.id = NEW.poll_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'POLL_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_poll.post_id IS NOT NULL
       AND NOT mf_community.is_feed_post_visible(v_poll.post_id, NEW.voter_id) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF v_poll.closed_at IS NOT NULL
       OR (v_poll.closes_at IS NOT NULL AND v_poll.closes_at <= pg_catalog.clock_timestamp()) THEN
        RAISE EXCEPTION 'POLL_CLOSED' USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (
        SELECT 1 FROM mf_community.poll_skip ps
        WHERE ps.poll_id = NEW.poll_id AND ps.voter_id = NEW.voter_id
    ) THEN
        RAISE EXCEPTION 'POLL_ALREADY_SKIPPED' USING ERRCODE = '23505';
    END IF;

    IF v_poll.poll_type = 'single' THEN
        v_opt_len := coalesce(pg_catalog.array_length(v_poll.options, 1), 0);
        IF NEW.option_index IS NULL OR NEW.option_index < 0 OR NEW.option_index >= v_opt_len THEN
            RAISE EXCEPTION 'INVALID_POLL_SELECTION' USING ERRCODE = '22023';
        END IF;
        NEW.option_indices := ARRAY[NEW.option_index];
        NEW.scale_value := NULL;
        NEW.text_answer := NULL;
    ELSIF v_poll.poll_type = 'multi' THEN
        v_opt_len := coalesce(pg_catalog.array_length(v_poll.options, 1), 0);
        v_cnt := coalesce(pg_catalog.cardinality(NEW.option_indices), 0);
        IF v_cnt < 1 THEN
            RAISE EXCEPTION 'INVALID_POLL_SELECTION' USING ERRCODE = '22023';
        END IF;
        SELECT count(DISTINCT x)::integer INTO v_distinct
        FROM pg_catalog.unnest(NEW.option_indices) AS x;
        IF v_distinct <> v_cnt THEN
            RAISE EXCEPTION 'INVALID_POLL_SELECTION' USING ERRCODE = '22023';
        END IF;
        IF EXISTS (
            SELECT 1 FROM pg_catalog.unnest(NEW.option_indices) AS x
            WHERE x IS NULL OR x < 0 OR x >= v_opt_len
        ) THEN
            RAISE EXCEPTION 'INVALID_POLL_SELECTION' USING ERRCODE = '22023';
        END IF;
        IF v_cnt > coalesce(v_poll.max_choices, v_opt_len) THEN
            RAISE EXCEPTION 'INVALID_POLL_SELECTION' USING ERRCODE = '22023';
        END IF;
        NEW.option_index := NEW.option_indices[1];
        NEW.scale_value := NULL;
        NEW.text_answer := NULL;
    ELSIF v_poll.poll_type = 'scale' THEN
        IF NEW.scale_value IS NULL
           OR NEW.scale_value < v_poll.scale_min
           OR NEW.scale_value > v_poll.scale_max THEN
            RAISE EXCEPTION 'INVALID_POLL_SELECTION' USING ERRCODE = '22023';
        END IF;
        NEW.option_index := NEW.scale_value - v_poll.scale_min;
        NEW.option_indices := ARRAY[]::integer[];
        NEW.text_answer := NULL;
    ELSIF v_poll.poll_type = 'text' THEN
        NEW.text_answer := pg_catalog.btrim(NEW.text_answer);
        IF NEW.text_answer IS NULL OR pg_catalog.char_length(NEW.text_answer) NOT BETWEEN 1 AND 500 THEN
            RAISE EXCEPTION 'INVALID_POLL_SELECTION' USING ERRCODE = '22023';
        END IF;
        NEW.option_index := 0;
        NEW.option_indices := ARRAY[]::integer[];
        NEW.scale_value := NULL;
    END IF;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_poll_vote() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_poll_vote ON mf_community.poll_vote;
CREATE TRIGGER trg_guard_poll_vote
    BEFORE INSERT OR UPDATE ON mf_community.poll_vote
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_poll_vote();

CREATE OR REPLACE FUNCTION mf_community.guard_poll_skip()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_poll mf_community.creative_poll;
BEGIN
    SELECT * INTO v_poll
    FROM mf_community.creative_poll cp
    WHERE cp.id = NEW.poll_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'POLL_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_poll.post_id IS NOT NULL
       AND NOT mf_community.is_feed_post_visible(v_poll.post_id, NEW.voter_id) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF NOT v_poll.allow_skip THEN
        RAISE EXCEPTION 'POLL_SKIP_NOT_ALLOWED' USING ERRCODE = '42501';
    END IF;

    IF v_poll.closed_at IS NOT NULL
       OR (v_poll.closes_at IS NOT NULL AND v_poll.closes_at <= pg_catalog.clock_timestamp()) THEN
        RAISE EXCEPTION 'POLL_CLOSED' USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (
        SELECT 1 FROM mf_community.poll_vote pv
        WHERE pv.poll_id = NEW.poll_id AND pv.voter_id = NEW.voter_id
    ) THEN
        RAISE EXCEPTION 'POLL_ALREADY_VOTED' USING ERRCODE = '23505';
    END IF;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_poll_skip() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_poll_skip ON mf_community.poll_skip;
CREATE TRIGGER trg_guard_poll_skip
    BEFORE INSERT ON mf_community.poll_skip
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_poll_skip();

-- Force RLS on all 5 new tables in 0052
DO $rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'feed_post_revision',
        'feed_post_attachment',
        'feed_like',
        'feed_repost',
        'poll_skip'
    ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_community.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_community.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_community.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
END $rls$;

DROP POLICY IF EXISTS feed_rev_read ON mf_community.feed_post_revision;
CREATE POLICY feed_rev_read ON mf_community.feed_post_revision FOR SELECT
    USING (mf_community.is_feed_post_visible(post_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS feed_rev_insert ON mf_community.feed_post_revision;
CREATE POLICY feed_rev_insert ON mf_community.feed_post_revision FOR INSERT
    WITH CHECK (
        editor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_community.feed_post fp
            WHERE fp.id = post_id
              AND fp.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND fp.deleted_at IS NULL
        )
    );

DROP POLICY IF EXISTS feed_attach_read ON mf_community.feed_post_attachment;
CREATE POLICY feed_attach_read ON mf_community.feed_post_attachment FOR SELECT
    USING (mf_community.is_feed_post_visible(post_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS feed_attach_insert ON mf_community.feed_post_attachment;
CREATE POLICY feed_attach_insert ON mf_community.feed_post_attachment FOR INSERT
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS feed_attach_update ON mf_community.feed_post_attachment;
CREATE POLICY feed_attach_update ON mf_community.feed_post_attachment FOR UPDATE
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS feed_attach_delete ON mf_community.feed_post_attachment;
CREATE POLICY feed_attach_delete ON mf_community.feed_post_attachment FOR DELETE
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS feed_like_read ON mf_community.feed_like;
CREATE POLICY feed_like_read ON mf_community.feed_like FOR SELECT
    USING (mf_community.is_feed_post_visible(post_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS feed_like_insert ON mf_community.feed_like;
CREATE POLICY feed_like_insert ON mf_community.feed_like FOR INSERT
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND mf_community.is_feed_post_visible(post_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS feed_like_delete ON mf_community.feed_like;
CREATE POLICY feed_like_delete ON mf_community.feed_like FOR DELETE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS feed_repost_read ON mf_community.feed_repost;
CREATE POLICY feed_repost_read ON mf_community.feed_repost FOR SELECT
    USING (mf_community.is_feed_post_visible(post_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS feed_repost_insert ON mf_community.feed_repost;
CREATE POLICY feed_repost_insert ON mf_community.feed_repost FOR INSERT
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND mf_community.is_feed_post_visible(post_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS feed_repost_delete ON mf_community.feed_repost;
CREATE POLICY feed_repost_delete ON mf_community.feed_repost FOR DELETE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS poll_read ON mf_community.creative_poll;
CREATE POLICY poll_read ON mf_community.creative_poll FOR SELECT
    USING (
        post_id IS NULL
        OR mf_community.is_feed_post_visible(
            post_id,
            NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS poll_skip_read ON mf_community.poll_skip;
CREATE POLICY poll_skip_read ON mf_community.poll_skip FOR SELECT
    USING (voter_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS poll_skip_insert ON mf_community.poll_skip;
CREATE POLICY poll_skip_insert ON mf_community.poll_skip FOR INSERT
    WITH CHECK (voter_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS poll_skip_delete ON mf_community.poll_skip;
CREATE POLICY poll_skip_delete ON mf_community.poll_skip FOR DELETE
    USING (voter_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- ============================================================================
-- 3. SECURITY DEFINER Helpers (SET search_path = pg_catalog)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_community.get_poll_summary(p_poll_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid;
    v_poll mf_community.creative_poll;
    v_is_closed boolean;
    v_votes_count integer;
    v_skips_count integer;
    v_opt_len integer;
    v_option_counts jsonb := '[]'::jsonb;
    v_scale_buckets jsonb := '[]'::jsonb;
    v_scale_avg numeric := NULL;
    v_text_answers jsonb := '[]'::jsonb;
    v_viewer_vote jsonb := NULL;
    v_viewer_voted boolean := false;
    v_viewer_skipped boolean := false;
    v_vote_rec mf_community.poll_vote;
BEGIN
    v_viewer := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;

    SELECT * INTO v_poll
    FROM mf_community.creative_poll cp
    WHERE cp.id = p_poll_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF v_poll.post_id IS NOT NULL
       AND NOT mf_community.is_feed_post_visible(v_poll.post_id, v_viewer) THEN
        RETURN NULL;
    END IF;

    v_is_closed := (
        v_poll.closed_at IS NOT NULL
        OR (v_poll.closes_at IS NOT NULL AND v_poll.closes_at <= pg_catalog.clock_timestamp())
    );

    SELECT count(*)::integer INTO v_votes_count
    FROM mf_community.poll_vote pv
    WHERE pv.poll_id = p_poll_id;

    SELECT count(*)::integer INTO v_skips_count
    FROM mf_community.poll_skip ps
    WHERE ps.poll_id = p_poll_id;

    IF v_poll.poll_type = 'single' THEN
        v_opt_len := coalesce(pg_catalog.array_length(v_poll.options, 1), 0);
        IF v_opt_len > 0 THEN
            SELECT coalesce(pg_catalog.jsonb_agg(cnt ORDER BY idx), '[]'::jsonb)
            INTO v_option_counts
            FROM (
                SELECT gs AS idx,
                       (SELECT count(*)::integer FROM mf_community.poll_vote pv
                        WHERE pv.poll_id = p_poll_id AND pv.option_index = gs) AS cnt
                FROM pg_catalog.generate_series(0, v_opt_len - 1) AS gs
            ) q;
        END IF;
    ELSIF v_poll.poll_type = 'multi' THEN
        v_opt_len := coalesce(pg_catalog.array_length(v_poll.options, 1), 0);
        IF v_opt_len > 0 THEN
            SELECT coalesce(pg_catalog.jsonb_agg(cnt ORDER BY idx), '[]'::jsonb)
            INTO v_option_counts
            FROM (
                SELECT gs AS idx,
                       (SELECT count(*)::integer FROM mf_community.poll_vote pv
                        WHERE pv.poll_id = p_poll_id AND gs = ANY(pv.option_indices)) AS cnt
                FROM pg_catalog.generate_series(0, v_opt_len - 1) AS gs
            ) q;
        END IF;
    ELSIF v_poll.poll_type = 'scale' THEN
        SELECT coalesce(pg_catalog.jsonb_agg(cnt ORDER BY val), '[]'::jsonb),
               coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('value', val, 'count', cnt) ORDER BY val), '[]'::jsonb)
        INTO v_option_counts, v_scale_buckets
        FROM (
            SELECT gs AS val,
                   (SELECT count(*)::integer FROM mf_community.poll_vote pv
                    WHERE pv.poll_id = p_poll_id AND pv.scale_value = gs) AS cnt
            FROM pg_catalog.generate_series(v_poll.scale_min, v_poll.scale_max) AS gs
        ) q;

        SELECT pg_catalog.round(avg(pv.scale_value)::numeric, 2)
        INTO v_scale_avg
        FROM mf_community.poll_vote pv
        WHERE pv.poll_id = p_poll_id AND pv.scale_value IS NOT NULL;
    ELSIF v_poll.poll_type = 'text' THEN
        SELECT coalesce(pg_catalog.jsonb_agg(t.text_answer), '[]'::jsonb)
        INTO v_text_answers
        FROM (
            SELECT pv.text_answer
            FROM mf_community.poll_vote pv
            WHERE pv.poll_id = p_poll_id AND pv.text_answer IS NOT NULL
            ORDER BY pv.created_at DESC
            LIMIT 25
        ) t;
    END IF;

    IF v_viewer IS NOT NULL THEN
        SELECT * INTO v_vote_rec
        FROM mf_community.poll_vote pv
        WHERE pv.poll_id = p_poll_id AND pv.voter_id = v_viewer;

        IF FOUND THEN
            v_viewer_voted := true;
            v_viewer_vote := pg_catalog.jsonb_build_object(
                'optionIndex', v_vote_rec.option_index,
                'optionIndices', pg_catalog.to_jsonb(v_vote_rec.option_indices),
                'scaleValue', v_vote_rec.scale_value,
                'textAnswer', v_vote_rec.text_answer
            );
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM mf_community.poll_skip ps
            WHERE ps.poll_id = p_poll_id AND ps.voter_id = v_viewer
        ) INTO v_viewer_skipped;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'id', v_poll.id,
        'creatorId', v_poll.creator_id,
        'postId', v_poll.post_id,
        'question', v_poll.question,
        'pollType', v_poll.poll_type,
        'options', pg_catalog.to_jsonb(v_poll.options),
        'scaleMin', v_poll.scale_min,
        'scaleMax', v_poll.scale_max,
        'maxChoices', v_poll.max_choices,
        'allowSkip', v_poll.allow_skip,
        'isFinancialOffering', v_poll.is_financial_offering,
        'closesAt', v_poll.closes_at,
        'closedAt', v_poll.closed_at,
        'isClosed', v_is_closed,
        'createdAt', v_poll.created_at,
        'votesCount', v_votes_count,
        'skipsCount', v_skips_count,
        'optionCounts', v_option_counts,
        'scaleBuckets', v_scale_buckets,
        'scaleAverage', v_scale_avg,
        'textAnswers', v_text_answers,
        'viewerVoted', v_viewer_voted,
        'viewerSkipped', v_viewer_skipped,
        'viewerVote', v_viewer_vote
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_community.get_poll_summary(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.get_cleared_attachment_preview(p_attachment_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid;
    v_att mf_community.feed_post_attachment;
    v_b64 text;
BEGIN
    v_viewer := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;

    SELECT * INTO v_att
    FROM mf_community.feed_post_attachment a
    WHERE a.id = p_attachment_id;

    IF NOT FOUND OR v_att.attachment_kind <> 'IMAGE' THEN
        RETURN NULL;
    END IF;

    IF NOT mf_community.is_feed_post_visible(v_att.post_id, v_viewer) THEN
        RETURN NULL;
    END IF;

    IF v_att.portfolio_item_id IS NOT NULL THEN
        SELECT pg_catalog.encode(m.derivative_bytes, 'base64')
        INTO v_b64
        FROM mf_profile.portfolio_item p
        JOIN mf_uploads.media_object m
          ON m.portfolio_id = p.id AND m.owner_id = p.account_id
        WHERE p.id = v_att.portfolio_item_id
          AND p.account_id = v_att.author_id
          AND m.owner_id = v_att.author_id
          AND p.scan_status = 'CLEAN'
          AND p.preview_allowed = true
          AND m.scan_status = 'CLEARED'
          AND m.metadata_stripped = true
          AND m.derivative_bytes IS NOT NULL
        LIMIT 1;
    ELSIF v_att.media_id IS NOT NULL THEN
        SELECT pg_catalog.encode(m.derivative_bytes, 'base64')
        INTO v_b64
        FROM mf_uploads.media_object m
        LEFT JOIN mf_profile.portfolio_item p
          ON p.id = m.portfolio_id AND p.account_id = m.owner_id
        WHERE m.id = v_att.media_id
          AND m.owner_id = v_att.author_id
          AND m.scan_status = 'CLEARED'
          AND m.metadata_stripped = true
          AND m.derivative_bytes IS NOT NULL
          AND (m.portfolio_id IS NULL OR (p.account_id = v_att.author_id AND p.scan_status = 'CLEAN' AND p.preview_allowed = true))
        LIMIT 1;
    END IF;

    IF v_b64 IS NULL THEN
        RETURN NULL;
    END IF;

    RETURN 'data:image/png;base64,' || v_b64;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.get_cleared_attachment_preview(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.get_attachment_scan_status(p_attachment_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT mo.scan_status
    FROM mf_community.feed_post_attachment fpa
    JOIN mf_uploads.media_object mo ON mo.id = fpa.media_id
    LEFT JOIN mf_profile.portfolio_item pi ON pi.id = fpa.portfolio_item_id
    WHERE fpa.id = p_attachment_id
      AND fpa.attachment_kind = 'IMAGE'
      AND fpa.media_id IS NOT NULL
      AND mo.owner_id = fpa.author_id
      AND (fpa.portfolio_item_id IS NULL OR pi.account_id = fpa.author_id)
      AND mf_community.is_feed_post_visible(
          fpa.post_id,
          NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
      )
    LIMIT 1;
$fn$;
REVOKE ALL ON FUNCTION mf_community.get_attachment_scan_status(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.soft_delete_feed_post(p_post_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid;
    v_author uuid;
    v_deleted timestamptz;
BEGIN
    v_viewer := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    IF v_viewer IS NULL OR p_post_id IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT fp.author_id, fp.deleted_at
    INTO v_author, v_deleted
    FROM mf_community.feed_post fp
    WHERE fp.id = p_post_id
    FOR UPDATE;

    IF NOT FOUND OR v_deleted IS NOT NULL THEN
        RETURN false;
    END IF;

    IF v_author IS DISTINCT FROM v_viewer THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_community.feed_post
    SET deleted_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_post_id;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.soft_delete_feed_post(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.sweep_expired_polls()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_count integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sweep_expired_polls() FROM PUBLIC;

-- ============================================================================
-- 4. Realtime Hydration & NOTIFY Extensions (Preserving All M2/M3 Branches)
-- ============================================================================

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
                WHEN fp.visibility = 'PUBLIC'
                    THEN '{}'::jsonb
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
                     AND (fp.visibility <> 'PUBLIC' OR fp.moderation_state <> 'VISIBLE' OR fp.deleted_at IS NOT NULL)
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
    v_parent_del timestamptz;
    v_quoting_post_id uuid;
    v_quoted_post_id uuid;
    v_quoting_author uuid;
    v_quoting_vis text;
    v_quoting_mod text;
    v_quoting_del timestamptz;
    v_quoted_author uuid;
    v_poll_post_id uuid;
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
        v_root_post_id := nullif(v_rec->>'root_post_id', '')::uuid;
        v_filter_context := 'feed';
        IF TG_OP = 'INSERT' THEN
            v_event := 'post.created';
        ELSIF TG_OP = 'DELETE' THEN
            v_event := 'post.deleted';
        ELSIF (v_old->>'deleted_at') IS NULL AND (v_rec->>'deleted_at') IS NOT NULL THEN
            v_event := 'post.deleted';
        ELSE
            v_event := 'post.updated';
        END IF;

        IF nullif(v_rec->>'deleted_at', '') IS NOT NULL
           OR coalesce(v_rec->>'moderation_state', 'VISIBLE') <> 'VISIBLE' THEN
            v_recipient_ids := ARRAY[v_author_id];
        ELSIF coalesce(v_rec->>'visibility', 'PUBLIC') = 'PUBLIC' THEN
            v_recipient_ids := NULL;
        ELSIF v_rec->>'visibility' = 'FOLLOWERS' THEN
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT fe.follower_id AS acct_id
                FROM mf_community.follow_edge fe
                WHERE fe.target_id = v_author_id
            ) u;
        ELSIF v_rec->>'visibility' = 'DIRECT' THEN
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT m_txt::uuid AS acct_id
                FROM pg_catalog.jsonb_array_elements_text(coalesce(v_rec->'mention_account_ids', '[]'::jsonb)) AS m_txt
            ) u;
        ELSE
            -- UNLISTED, PRIVATE, DRAFT
            v_recipient_ids := ARRAY[v_author_id];
        END IF;

        IF TG_OP <> 'DELETE' AND v_event <> 'post.deleted' THEN
            IF coalesce(v_rec->>'moderation_state', 'VISIBLE') = 'VISIBLE' THEN
                v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
                v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160 OR coalesce(v_rec->>'title', '') <> '';
            ELSE
                v_preview_text := NULL;
                v_needs_hydration := false;
            END IF;
        ELSE
            v_preview_text := NULL;
            v_needs_hydration := false;
        END IF;

    ELSIF v_fq_table = 'mf_community.quote_post' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_quoting_post_id := (v_rec->>'quoting_post_id')::uuid;
        v_quoted_post_id := (v_rec->>'quoted_post_id')::uuid;
        v_filter_context := 'feed';
        IF TG_OP <> 'DELETE' AND v_rec->>'consent_status' = 'DETACHED_BY_AUTHOR' THEN
            v_event := 'quote.detached';
            -- Clear authorId on detach so blockedIds filter never suppresses live hide
            v_author_id := NULL;
        ELSIF TG_OP = 'INSERT' THEN
            v_event := 'quote.created';
            v_author_id := (v_rec->>'author_id')::uuid;
        ELSE
            v_event := 'quote.updated';
            v_author_id := (v_rec->>'author_id')::uuid;
        END IF;

        SELECT fp.author_id, fp.visibility, fp.moderation_state, fp.deleted_at
        INTO v_quoting_author, v_quoting_vis, v_quoting_mod, v_quoting_del
        FROM mf_community.feed_post fp
        WHERE fp.id = v_quoting_post_id;

        SELECT fp.author_id
        INTO v_quoted_author
        FROM mf_community.feed_post fp
        WHERE fp.id = v_quoted_post_id;

        IF v_quoting_vis = 'PUBLIC' AND v_quoting_mod = 'VISIBLE' AND v_quoting_del IS NULL THEN
            v_recipient_ids := NULL;
        ELSE
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT coalesce(v_quoting_author, (v_rec->>'author_id')::uuid) AS acct_id
                UNION
                SELECT v_quoted_author AS acct_id
            ) u
            WHERE u.acct_id IS NOT NULL;
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'quotingPostId', v_quoting_post_id,
            'quotedPostId', v_quoted_post_id,
            'consentStatus', v_rec->>'consent_status',
            'detachedAt', nullif(v_rec->>'detached_at', '')
        );

    ELSIF v_fq_table = 'mf_community.threadgate_policy' THEN
        v_category := 'post';
        v_event := 'threadgate.updated';
        v_id := (v_rec->>'post_id')::uuid;
        v_root_post_id := v_id;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_filter_context := 'feed';
        SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
        INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
        FROM mf_community.feed_post p
        WHERE p.id = v_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' AND v_parent_del IS NULL THEN
            v_recipient_ids := NULL;
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'ownerId', v_author_id,
            'replyScope', v_rec->>'reply_scope',
            'allowQuotes', (v_rec->>'allow_quotes')::boolean,
            'quoteApprovalMode', v_rec->>'quote_approval_mode',
            'hiddenReplyIds', coalesce(v_rec->'hidden_reply_ids', '[]'::jsonb)
        );

    ELSIF v_fq_table = 'mf_community.creative_poll' THEN
        v_category := 'post';
        v_event := 'poll.updated';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'creator_id')::uuid;
        v_poll_post_id := nullif(v_rec->>'post_id', '')::uuid;
        v_filter_context := 'feed';
        v_needs_hydration := false;
        IF v_poll_post_id IS NOT NULL THEN
            SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
            INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
            FROM mf_community.feed_post p
            WHERE p.id = v_poll_post_id;
            IF FOUND AND (v_parent_vis <> 'PUBLIC' OR v_parent_mod <> 'VISIBLE' OR v_parent_del IS NOT NULL) THEN
                v_recipient_ids := ARRAY[v_parent_author];
            END IF;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'pollId', v_id,
            'postId', v_poll_post_id
        );

    ELSIF v_fq_table IN ('mf_community.poll_vote', 'mf_community.poll_skip') THEN
        v_category := 'post';
        v_event := 'poll.updated';
        v_id := (v_rec->>'poll_id')::uuid;
        v_author_id := NULL;
        v_filter_context := 'feed';
        v_needs_hydration := false;
        SELECT cp.post_id
        INTO v_poll_post_id
        FROM mf_community.creative_poll cp
        WHERE cp.id = v_id;
        IF v_poll_post_id IS NOT NULL THEN
            SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
            INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
            FROM mf_community.feed_post p
            WHERE p.id = v_poll_post_id;
            IF FOUND AND (v_parent_vis <> 'PUBLIC' OR v_parent_mod <> 'VISIBLE' OR v_parent_del IS NOT NULL) THEN
                v_recipient_ids := ARRAY[v_parent_author];
            END IF;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'pollId', v_id,
            'postId', v_poll_post_id
        );

    ELSIF v_fq_table IN ('mf_community.feed_like', 'mf_community.feed_repost') THEN
        v_category := 'post';
        v_event := CASE WHEN v_fq_table = 'mf_community.feed_like' THEN 'post.liked' ELSE 'post.reposted' END;
        v_id := (v_rec->>'post_id')::uuid;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_filter_context := 'feed';
        SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
        INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
        FROM mf_community.feed_post p
        WHERE p.id = v_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' AND v_parent_del IS NULL THEN
            v_recipient_ids := NULL;
        ELSIF v_parent_author IS NOT NULL AND v_parent_author <> v_author_id THEN
            v_recipient_ids := ARRAY[v_parent_author, v_author_id];
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'accountId', v_author_id,
            'active', (TG_OP <> 'DELETE')
        );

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

-- M4 trigger bindings
DROP TRIGGER IF EXISTS trg_rt_quote_post ON mf_community.quote_post;
CREATE TRIGGER trg_rt_quote_post
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.quote_post
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_threadgate_policy ON mf_community.threadgate_policy;
CREATE TRIGGER trg_rt_threadgate_policy
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.threadgate_policy
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_creative_poll ON mf_community.creative_poll;
CREATE TRIGGER trg_rt_creative_poll
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.creative_poll
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_poll_vote ON mf_community.poll_vote;
CREATE TRIGGER trg_rt_poll_vote
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.poll_vote
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_poll_skip ON mf_community.poll_skip;
CREATE TRIGGER trg_rt_poll_skip
    AFTER INSERT OR DELETE ON mf_community.poll_skip
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_feed_like ON mf_community.feed_like;
CREATE TRIGGER trg_rt_feed_like
    AFTER INSERT OR DELETE ON mf_community.feed_like
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_feed_repost ON mf_community.feed_repost;
CREATE TRIGGER trg_rt_feed_repost
    AFTER INSERT OR DELETE ON mf_community.feed_repost
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- ============================================================================
-- 5. Explicit Least-Privilege SQL GRANTs inside Migration
-- ============================================================================
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_community, mf_governance, mf_uploads TO mf_auth;
        GRANT SELECT, INSERT ON mf_community.feed_post_revision TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_community.threadgate_policy,
            mf_community.feed_post_attachment,
            mf_community.feed_like,
            mf_community.feed_repost,
            mf_community.poll_skip,
            mf_community.survey_response,
            mf_governance.mod_list,
            mf_governance.thread_mute,
            mf_uploads.media_metadata
        TO mf_auth;
        REVOKE SELECT ON mf_uploads.media_object FROM mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_community.is_author_blocked_for_viewer(uuid, uuid),
            mf_community.is_feed_post_visible(uuid, uuid),
            mf_community.get_poll_summary(uuid),
            mf_community.get_attachment_scan_status(uuid),
            mf_community.get_cleared_attachment_preview(uuid),
            mf_community.soft_delete_feed_post(uuid)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_community, mf_platform TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_community.sweep_expired_polls(),
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (52)
ON CONFLICT (version) DO NOTHING;

COMMIT;
