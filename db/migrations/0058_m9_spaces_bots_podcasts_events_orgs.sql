BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 57) THEN
        RAISE EXCEPTION 'Synthetic schema v57 required for Milestone M9';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Subcommunity Spaces, Cache Sentinel & Optional Feed Post Scoping
-- ============================================================================

ALTER TABLE mf_community.subcommunity
    ADD COLUMN IF NOT EXISTS domain text,
    ADD COLUMN IF NOT EXISTS is_root boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS default_locale text NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS rules_markdown text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS cache_version bigint NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $sc_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.subcommunity'::regclass
          AND conname = 'subcommunity_domain_check'
    ) THEN
        ALTER TABLE mf_community.subcommunity
            ADD CONSTRAINT subcommunity_domain_check
            CHECK (domain IS NULL OR domain ~ '^[a-z0-9][a-z0-9.-]{1,120}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.subcommunity'::regclass
          AND conname = 'subcommunity_default_locale_check'
    ) THEN
        ALTER TABLE mf_community.subcommunity
            ADD CONSTRAINT subcommunity_default_locale_check
            CHECK (default_locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.subcommunity'::regclass
          AND conname = 'subcommunity_rules_markdown_check'
    ) THEN
        ALTER TABLE mf_community.subcommunity
            ADD CONSTRAINT subcommunity_rules_markdown_check
            CHECK (char_length(rules_markdown) <= 10000);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.subcommunity'::regclass
          AND conname = 'subcommunity_cache_version_check'
    ) THEN
        ALTER TABLE mf_community.subcommunity
            ADD CONSTRAINT subcommunity_cache_version_check
            CHECK (cache_version >= 1);
    END IF;
END $sc_chk$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_subcommunity_domain
    ON mf_community.subcommunity (lower(domain))
    WHERE domain IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_subcommunity_single_root
    ON mf_community.subcommunity (is_root)
    WHERE is_root = true;

CREATE TABLE IF NOT EXISTS mf_community.subcommunity_cache_sentinel (
    sentinel_key text PRIMARY KEY CHECK (sentinel_key IN ('subcommunities_global')),
    generation bigint NOT NULL DEFAULT 1 CHECK (generation >= 1),
    last_subcommunity_id uuid,
    last_op text NOT NULL DEFAULT 'INIT',
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON TABLE mf_community.subcommunity_cache_sentinel FROM PUBLIC;
ALTER TABLE mf_community.subcommunity_cache_sentinel ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.subcommunity_cache_sentinel FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS subcomm_sentinel_read ON mf_community.subcommunity_cache_sentinel;
CREATE POLICY subcomm_sentinel_read ON mf_community.subcommunity_cache_sentinel FOR SELECT
    USING (true);

INSERT INTO mf_community.subcommunity_cache_sentinel (sentinel_key, generation, last_subcommunity_id, last_op)
VALUES ('subcommunities_global', 1, NULL, 'INIT')
ON CONFLICT (sentinel_key) DO NOTHING;

CREATE OR REPLACE FUNCTION mf_community.normalize_subcommunity_row()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $fn$
BEGIN
    NEW.domain := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(NEW.domain, ''))), '');
    IF TG_OP = 'UPDATE' THEN
        NEW.cache_version := OLD.cache_version + 1;
        NEW.updated_at := pg_catalog.clock_timestamp();
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.normalize_subcommunity_row() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_normalize_subcommunity_row ON mf_community.subcommunity;
CREATE TRIGGER trg_normalize_subcommunity_row
    BEFORE INSERT OR UPDATE ON mf_community.subcommunity
    FOR EACH ROW EXECUTE FUNCTION mf_community.normalize_subcommunity_row();

CREATE OR REPLACE FUNCTION mf_community.bump_subcommunity_cache_sentinel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_subcomm_id uuid;
BEGIN
    v_subcomm_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
    INSERT INTO mf_community.subcommunity_cache_sentinel (
        sentinel_key, generation, last_subcommunity_id, last_op, updated_at
    ) VALUES (
        'subcommunities_global', 1, v_subcomm_id, TG_OP, pg_catalog.clock_timestamp()
    )
    ON CONFLICT (sentinel_key) DO UPDATE
    SET generation = mf_community.subcommunity_cache_sentinel.generation + 1,
        last_subcommunity_id = EXCLUDED.last_subcommunity_id,
        last_op = EXCLUDED.last_op,
        updated_at = EXCLUDED.updated_at;
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.bump_subcommunity_cache_sentinel() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_bump_subcommunity_cache_sentinel ON mf_community.subcommunity;
CREATE TRIGGER trg_bump_subcommunity_cache_sentinel
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.subcommunity
    FOR EACH ROW EXECUTE FUNCTION mf_community.bump_subcommunity_cache_sentinel();

CREATE OR REPLACE FUNCTION mf_community.is_subcommunity_member(
    p_subcommunity_id uuid,
    p_account_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_subcommunity_id IS NOT NULL
       AND p_account_id IS NOT NULL
       AND EXISTS (
           SELECT 1 FROM mf_community.subcommunity_member sm
           WHERE sm.subcommunity_id = p_subcommunity_id
             AND sm.account_id = p_account_id
             AND sm.status = 'ACTIVE'
       );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_subcommunity_member(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.can_view_subcommunity_content(
    p_subcommunity_id uuid,
    p_viewer_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_subcommunity_id IS NULL
       OR EXISTS (
           SELECT 1 FROM mf_community.subcommunity sc
           WHERE sc.id = p_subcommunity_id
             AND (
                 sc.discoverable = true
                 OR (
                     p_viewer_id IS NOT NULL
                     AND (
                         sc.owner_id = p_viewer_id
                         OR mf_community.is_subcommunity_member(sc.id, p_viewer_id)
                     )
                 )
             )
       );
$fn$;
REVOKE ALL ON FUNCTION mf_community.can_view_subcommunity_content(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.get_private_subcommunity_recipients(
    p_subcommunity_id uuid
) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT CASE
        WHEN p_subcommunity_id IS NULL THEN NULL::uuid[]
        WHEN EXISTS (
            SELECT 1 FROM mf_community.subcommunity sc
            WHERE sc.id = p_subcommunity_id AND sc.discoverable = true
        ) THEN NULL::uuid[]
        ELSE coalesce((
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            FROM (
                SELECT sc.owner_id AS acct_id
                FROM mf_community.subcommunity sc
                WHERE sc.id = p_subcommunity_id
                UNION
                SELECT sm.account_id AS acct_id
                FROM mf_community.subcommunity_member sm
                WHERE sm.subcommunity_id = p_subcommunity_id
                  AND sm.status = 'ACTIVE'
            ) u
        ), ARRAY[]::uuid[])
    END;
$fn$;
REVOKE ALL ON FUNCTION mf_community.get_private_subcommunity_recipients(uuid) FROM PUBLIC;

DROP POLICY IF EXISTS subcomm_read ON mf_community.subcommunity;
CREATE POLICY subcomm_read ON mf_community.subcommunity FOR SELECT
    USING (
        discoverable = true
        OR owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_subcommunity_member(
            id,
            NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS subcomm_member_read ON mf_community.subcommunity_member;
CREATE POLICY subcomm_member_read ON mf_community.subcommunity_member FOR SELECT
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.subcommunity sc
            WHERE sc.id = subcommunity_id
              AND (
                  sc.discoverable = true
                  OR sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              )
        )
        OR mf_community.is_subcommunity_member(
            subcommunity_id,
            NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS subcomm_member_write ON mf_community.subcommunity_member;
DROP POLICY IF EXISTS subcomm_member_insert ON mf_community.subcommunity_member;
DROP POLICY IF EXISTS subcomm_member_update ON mf_community.subcommunity_member;
DROP POLICY IF EXISTS subcomm_member_delete ON mf_community.subcommunity_member;

CREATE POLICY subcomm_member_insert ON mf_community.subcommunity_member FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM mf_community.subcommunity sc
            WHERE sc.id = subcommunity_id
              AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
        OR (
            account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            AND role = 'MEMBER'
            AND status = 'ACTIVE'
            AND EXISTS (
                SELECT 1 FROM mf_community.subcommunity sc
                WHERE sc.id = subcommunity_id
                  AND sc.discoverable = true
            )
        )
    );

CREATE POLICY subcomm_member_update ON mf_community.subcommunity_member FOR UPDATE
    USING (
        EXISTS (
            SELECT 1 FROM mf_community.subcommunity sc
            WHERE sc.id = subcommunity_id
              AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM mf_community.subcommunity sc
            WHERE sc.id = subcommunity_id
              AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

CREATE POLICY subcomm_member_delete ON mf_community.subcommunity_member FOR DELETE
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.subcommunity sc
            WHERE sc.id = subcommunity_id
              AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

-- Optional space scoping on mf_community.feed_post & public_feed
ALTER TABLE mf_community.feed_post
    ADD COLUMN IF NOT EXISTS subcommunity_id uuid REFERENCES mf_community.subcommunity(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_feed_post_subcommunity
    ON mf_community.feed_post (subcommunity_id, created_at DESC)
    WHERE subcommunity_id IS NOT NULL;

CREATE OR REPLACE FUNCTION mf_community.guard_feed_post_subcommunity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF NEW.subcommunity_id IS NOT NULL
       AND (
           TG_OP = 'INSERT'
           OR NEW.subcommunity_id IS DISTINCT FROM OLD.subcommunity_id
           OR NEW.author_id IS DISTINCT FROM OLD.author_id
       ) THEN
        IF NOT (
            mf_community.is_subcommunity_member(NEW.subcommunity_id, NEW.author_id)
            OR EXISTS (
                SELECT 1 FROM mf_community.subcommunity sc
                WHERE sc.id = NEW.subcommunity_id AND sc.owner_id = NEW.author_id
            )
        ) THEN
            RAISE EXCEPTION 'SUBCOMMUNITY_MEMBERSHIP_REQUIRED' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_feed_post_subcommunity() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_feed_post_subcommunity ON mf_community.feed_post;
CREATE TRIGGER trg_guard_feed_post_subcommunity
    BEFORE INSERT OR UPDATE ON mf_community.feed_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_feed_post_subcommunity();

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
                  AND mf_community.can_view_subcommunity_content(fp.subcommunity_id, p_viewer_id)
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

DROP POLICY IF EXISTS feed_read ON mf_community.feed_post;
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
                AND mf_community.can_view_subcommunity_content(
                    subcommunity_id,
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

CREATE OR REPLACE VIEW mf_community.public_feed WITH (security_barrier = true) AS
SELECT id, post_kind, title, body, tags, source_attribution, reaction_count, created_at
FROM mf_community.feed_post
WHERE visibility = 'PUBLIC'
  AND moderation_state = 'VISIBLE'
  AND deleted_at IS NULL
  AND (
      subcommunity_id IS NULL
      OR EXISTS (
          SELECT 1 FROM mf_community.subcommunity sc
          WHERE sc.id = subcommunity_id AND sc.discoverable = true
      )
  )
ORDER BY created_at DESC;
REVOKE ALL ON mf_community.public_feed FROM PUBLIC;

-- ============================================================================
-- 2. Bot Accounts & Bot Badge (mf_identity.account, mf_community.bot_account)
-- ============================================================================

ALTER TABLE mf_identity.account
    ADD COLUMN IF NOT EXISTS is_bot boolean NOT NULL DEFAULT false;

ALTER TABLE mf_community.bot_account
    ADD COLUMN IF NOT EXISTS bot_handle text,
    ADD COLUMN IF NOT EXISTS token_sha256 bytea,
    ADD COLUMN IF NOT EXISTS scopes text[] NOT NULL DEFAULT ARRAY['post:write', 'channel:read']::text[],
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

UPDATE mf_community.bot_account b
SET bot_handle = coalesce(
    (
        SELECT h.handle_canonical
        FROM mf_profile.handle_reservation h
        WHERE h.account_id = b.account_id
          AND h.handle_canonical ~ '^[a-z0-9][a-z0-9_-]{2,29}$'
    ),
    'bot-' || substr(replace(b.id::text, '-', ''), 1, 12)
)
WHERE b.bot_handle IS NULL;

ALTER TABLE mf_community.bot_account
    ALTER COLUMN bot_handle SET NOT NULL;

DO $bot_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.bot_account'::regclass
          AND conname = 'bot_account_handle_check'
    ) THEN
        ALTER TABLE mf_community.bot_account
            ADD CONSTRAINT bot_account_handle_check
            CHECK (bot_handle ~ '^[a-z0-9][a-z0-9_-]{2,29}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.bot_account'::regclass
          AND conname = 'bot_account_token_sha256_check'
    ) THEN
        ALTER TABLE mf_community.bot_account
            ADD CONSTRAINT bot_account_token_sha256_check
            CHECK (token_sha256 IS NULL OR octet_length(token_sha256) = 32);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.bot_account'::regclass
          AND conname = 'bot_account_scopes_check'
    ) THEN
        ALTER TABLE mf_community.bot_account
            ADD CONSTRAINT bot_account_scopes_check
            CHECK (cardinality(scopes) >= 1);
    END IF;
END $bot_chk$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bot_account_handle
    ON mf_community.bot_account (bot_handle);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bot_account_token_sha256
    ON mf_community.bot_account (token_sha256)
    WHERE token_sha256 IS NOT NULL;

CREATE OR REPLACE FUNCTION mf_community.guard_bot_account_row()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF EXISTS (
            SELECT 1 FROM mf_identity.account a
            WHERE a.id = NEW.owner_id AND a.is_bot = true
        ) OR EXISTS (
            SELECT 1 FROM mf_community.bot_account b
            WHERE b.account_id = NEW.owner_id
        ) THEN
            RAISE EXCEPTION 'BOT_CANNOT_CREATE_BOT' USING ERRCODE = '42501';
        END IF;
        IF NEW.account_id IS NULL
           OR NEW.account_id = NEW.owner_id
           OR NOT EXISTS (
               SELECT 1 FROM mf_identity.account a
               WHERE a.id = NEW.account_id AND a.is_bot = true
           ) THEN
            RAISE EXCEPTION 'INVALID_BOT_ACCOUNT' USING ERRCODE = '42501';
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.id IS DISTINCT FROM OLD.id
           OR NEW.account_id IS DISTINCT FROM OLD.account_id
           OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
           OR NEW.bot_handle IS DISTINCT FROM OLD.bot_handle THEN
            RAISE EXCEPTION 'IMMUTABLE_BOT_IDENTITY' USING ERRCODE = '42501';
        END IF;
        NEW.updated_at := pg_catalog.clock_timestamp();
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_bot_account_row() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_bot_account_row ON mf_community.bot_account;
CREATE TRIGGER trg_guard_bot_account_row
    BEFORE INSERT OR UPDATE ON mf_community.bot_account
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_bot_account_row();

CREATE OR REPLACE FUNCTION mf_community.create_bot_account(
    p_owner_id uuid,
    p_bot_handle text,
    p_display_name text,
    p_description text DEFAULT '',
    p_token_sha256 bytea DEFAULT NULL,
    p_scopes text[] DEFAULT ARRAY['post:write', 'channel:read']::text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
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
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.create_bot_account(uuid, text, text, text, bytea, text[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.get_bot_badges(p_account_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT coalesce((
        SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
                'accountId', a.id,
                'botId', b.id,
                'botHandle', coalesce(b.bot_handle, h.handle_canonical),
                'displayName', coalesce(b.display_name, p.stage_name, h.handle_canonical, 'Bot'),
                'active', (a.lifecycle_status = 'ACTIVE' AND (b.id IS NULL OR b.disabled_at IS NULL))
            )
            ORDER BY a.id
        )
        FROM mf_identity.account a
        LEFT JOIN mf_community.bot_account b ON b.account_id = a.id
        LEFT JOIN mf_profile.handle_reservation h ON h.account_id = a.id
        LEFT JOIN mf_profile.person_profile p ON p.account_id = a.id
        WHERE a.id = ANY(coalesce(p_account_ids, ARRAY[]::uuid[]))
          AND (a.is_bot = true OR b.id IS NOT NULL)
    ), '[]'::jsonb);
$fn$;
REVOKE ALL ON FUNCTION mf_community.get_bot_badges(uuid[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.is_bot_account(p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_account_id IS NOT NULL
       AND (
           EXISTS (
               SELECT 1 FROM mf_identity.account a
               WHERE a.id = p_account_id AND a.is_bot = true
           )
           OR EXISTS (
               SELECT 1 FROM mf_community.bot_account b
               WHERE b.account_id = p_account_id AND b.disabled_at IS NULL
           )
       );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_bot_account(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.verify_bot_token(p_token_sha256 bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_row record;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.verify_bot_token(bytea) FROM PUBLIC;

-- ============================================================================
-- 3. Slash Commands & Execution Log
-- ============================================================================

ALTER TABLE mf_community.slash_command
    DROP CONSTRAINT IF EXISTS slash_command_target_url_check;
ALTER TABLE mf_community.slash_command
    ADD CONSTRAINT slash_command_target_url_check
    CHECK (target_url ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');

ALTER TABLE mf_community.slash_command
    ADD COLUMN IF NOT EXISTS channel_id uuid REFERENCES mf_community.workspace_channel(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS subcommunity_id uuid REFERENCES mf_community.subcommunity(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS auto_complete boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS auto_complete_hint text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS hmac_secret_envelope jsonb,
    ADD COLUMN IF NOT EXISTS hmac_secret_sha256 bytea,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $slash_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.slash_command'::regclass
          AND conname = 'slash_command_hmac_secret_sha256_check'
    ) THEN
        ALTER TABLE mf_community.slash_command
            ADD CONSTRAINT slash_command_hmac_secret_sha256_check
            CHECK (hmac_secret_sha256 IS NULL OR octet_length(hmac_secret_sha256) = 32);
    END IF;
END $slash_chk$;

DROP POLICY IF EXISTS slash_owner ON mf_community.slash_command;
CREATE POLICY slash_owner ON mf_community.slash_command FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (
        owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND (
            channel_id IS NULL
            OR mf_community.is_channel_member(
                channel_id,
                NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            )
        )
        AND (
            subcommunity_id IS NULL
            OR mf_community.is_subcommunity_member(
                subcommunity_id,
                NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            )
            OR EXISTS (
                SELECT 1 FROM mf_community.subcommunity sc
                WHERE sc.id = subcommunity_id
                  AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            )
        )
    );

DROP POLICY IF EXISTS slash_read_autocomplete ON mf_community.slash_command;
CREATE POLICY slash_read_autocomplete ON mf_community.slash_command FOR SELECT
    USING (
        NULLIF(pg_catalog.current_setting('manfund.account_id', true), '') IS NOT NULL
        AND (
            owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            OR (
                enabled = true
                AND (
                    (channel_id IS NULL AND subcommunity_id IS NULL)
                    OR (
                        channel_id IS NOT NULL
                        AND mf_community.is_channel_member(
                            channel_id,
                            NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                        )
                    )
                    OR (
                        subcommunity_id IS NOT NULL
                        AND (
                            mf_community.is_subcommunity_member(
                                subcommunity_id,
                                NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                            )
                            OR EXISTS (
                                SELECT 1 FROM mf_community.subcommunity sc
                                WHERE sc.id = subcommunity_id
                                  AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                            )
                        )
                    )
                )
            )
        )
    );

CREATE OR REPLACE FUNCTION mf_community.get_slash_command_signing_material(p_command_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_cmd mf_community.slash_command;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.get_slash_command_signing_material(uuid) FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_community.slash_command_execution (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    command_id uuid NOT NULL REFERENCES mf_community.slash_command(id) ON DELETE CASCADE,
    caller_id uuid NOT NULL REFERENCES mf_identity.account(id),
    channel_id uuid REFERENCES mf_community.workspace_channel(id) ON DELETE SET NULL,
    command_text text NOT NULL CHECK (char_length(command_text) BETWEEN 1 AND 1000),
    signature_header text NOT NULL DEFAULT '',
    http_status integer,
    blocked_ssrf boolean NOT NULL DEFAULT false,
    response_type text NOT NULL DEFAULT 'ephemeral' CHECK (response_type IN ('ephemeral', 'in_channel', 'error')),
    response_text text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_slash_command_exec_cmd
    ON mf_community.slash_command_execution (command_id, created_at DESC);

REVOKE ALL ON TABLE mf_community.slash_command_execution FROM PUBLIC;
ALTER TABLE mf_community.slash_command_execution ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.slash_command_execution FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS slash_exec_read ON mf_community.slash_command_execution;
CREATE POLICY slash_exec_read ON mf_community.slash_command_execution FOR SELECT
    USING (
        caller_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.slash_command sc
            WHERE sc.id = command_id
              AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS slash_exec_insert ON mf_community.slash_command_execution;
CREATE POLICY slash_exec_insert ON mf_community.slash_command_execution FOR INSERT
    WITH CHECK (caller_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- ============================================================================
-- 4. OAuth2 PKCE (S256) Client Apps, Consent Grants, Codes & Tokens
-- ============================================================================

ALTER TABLE mf_community.oauth_client_app
    ALTER COLUMN secret_sha256 DROP NOT NULL;

ALTER TABLE mf_community.oauth_client_app
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS homepage_url text,
    ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS require_pkce boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $oauth_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.oauth_client_app'::regclass
          AND conname = 'oauth_client_app_no_trusted_bypass'
    ) THEN
        ALTER TABLE mf_community.oauth_client_app
            ADD CONSTRAINT oauth_client_app_no_trusted_bypass
            CHECK (is_trusted = false);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.oauth_client_app'::regclass
          AND conname = 'oauth_client_app_require_pkce_check'
    ) THEN
        ALTER TABLE mf_community.oauth_client_app
            ADD CONSTRAINT oauth_client_app_require_pkce_check
            CHECK (require_pkce = true);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.oauth_client_app'::regclass
          AND conname = 'oauth_client_app_homepage_url_check'
    ) THEN
        ALTER TABLE mf_community.oauth_client_app
            ADD CONSTRAINT oauth_client_app_homepage_url_check
            CHECK (homepage_url IS NULL OR homepage_url ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');
    END IF;
END $oauth_chk$;

CREATE OR REPLACE FUNCTION mf_community.guard_oauth_client_app()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $fn$
DECLARE
    v_uri text;
BEGIN
    IF NEW.is_trusted IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'OAUTH_TRUSTED_BYPASS_FORBIDDEN' USING ERRCODE = '23514';
    END IF;
    IF NEW.require_pkce IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'OAUTH_PKCE_REQUIRED' USING ERRCODE = '23514';
    END IF;
    IF NEW.scopes IS NULL OR pg_catalog.cardinality(NEW.scopes) < 1 THEN
        RAISE EXCEPTION 'OAUTH_SCOPES_REQUIRED' USING ERRCODE = '23514';
    END IF;
    IF NEW.redirect_uris IS NULL OR pg_catalog.cardinality(NEW.redirect_uris) < 1 THEN
        RAISE EXCEPTION 'OAUTH_REDIRECT_URI_REQUIRED' USING ERRCODE = '23514';
    END IF;
    FOREACH v_uri IN ARRAY NEW.redirect_uris LOOP
        IF v_uri IS NULL
           OR v_uri ~ '://' AND v_uri ~ '://[^/]*@'
           OR v_uri !~ '^(https://[^#@\s]+|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?(/[^\s#]*)?|manfund://[^\s#@]+)$' THEN
            RAISE EXCEPTION 'INVALID_OAUTH_REDIRECT_URI' USING ERRCODE = '22023';
        END IF;
    END LOOP;
    IF TG_OP = 'UPDATE' THEN
        NEW.updated_at := pg_catalog.clock_timestamp();
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_oauth_client_app() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_oauth_client_app ON mf_community.oauth_client_app;
CREATE TRIGGER trg_guard_oauth_client_app
    BEFORE INSERT OR UPDATE ON mf_community.oauth_client_app
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_oauth_client_app();

CREATE TABLE IF NOT EXISTS mf_community.oauth_consent_grant (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_app_id uuid NOT NULL REFERENCES mf_community.oauth_client_app(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    granted_scopes text[] NOT NULL CHECK (cardinality(granted_scopes) >= 1),
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (client_app_id, account_id)
);

REVOKE ALL ON TABLE mf_community.oauth_consent_grant FROM PUBLIC;
ALTER TABLE mf_community.oauth_consent_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.oauth_consent_grant FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS oauth_consent_owner ON mf_community.oauth_consent_grant;
CREATE POLICY oauth_consent_owner ON mf_community.oauth_consent_grant FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS mf_community.oauth_auth_code (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_app_id uuid NOT NULL REFERENCES mf_community.oauth_client_app(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    code_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(code_sha256) = 32),
    code_challenge text NOT NULL CHECK (code_challenge ~ '^[A-Za-z0-9_-]{43,128}$'),
    challenge_method text NOT NULL DEFAULT 'S256' CHECK (challenge_method = 'S256'),
    redirect_uri text NOT NULL CHECK (
        redirect_uri !~ '://[^/]*@'
        AND redirect_uri ~ '^(https://[^#@\s]+|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?(/[^\s#]*)?|manfund://[^\s#]+)$'
    ),
    scopes text[] NOT NULL CHECK (cardinality(scopes) >= 1),
    state_nonce text NOT NULL DEFAULT '',
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);

REVOKE ALL ON TABLE mf_community.oauth_auth_code FROM PUBLIC;
ALTER TABLE mf_community.oauth_auth_code ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.oauth_auth_code FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS oauth_code_owner ON mf_community.oauth_auth_code;
CREATE POLICY oauth_code_owner ON mf_community.oauth_auth_code FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS mf_community.oauth_access_token (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_app_id uuid NOT NULL REFERENCES mf_community.oauth_client_app(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    token_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(token_sha256) = 32),
    scopes text[] NOT NULL CHECK (cardinality(scopes) >= 1),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (expires_at > created_at)
);

REVOKE ALL ON TABLE mf_community.oauth_access_token FROM PUBLIC;
ALTER TABLE mf_community.oauth_access_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.oauth_access_token FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS oauth_token_owner ON mf_community.oauth_access_token;
CREATE POLICY oauth_token_owner ON mf_community.oauth_access_token FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION mf_community.get_oauth_client_for_consent(p_client_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT pg_catalog.jsonb_build_object(
        'id', app.id,
        'clientId', app.client_id,
        'displayName', app.display_name,
        'description', app.description,
        'homepageUrl', app.homepage_url,
        'redirectUris', pg_catalog.to_jsonb(app.redirect_uris),
        'scopes', pg_catalog.to_jsonb(app.scopes),
        'isTrusted', app.is_trusted,
        'isPublic', app.is_public,
        'requirePkce', app.require_pkce,
        'enabled', app.enabled
    )
    FROM mf_community.oauth_client_app app
    WHERE app.client_id = pg_catalog.btrim(coalesce(p_client_id, ''))
      AND app.enabled = true;
$fn$;
REVOKE ALL ON FUNCTION mf_community.get_oauth_client_for_consent(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.exchange_oauth_pkce_code(
    p_client_id text,
    p_code_sha256 bytea,
    p_code_verifier text,
    p_redirect_uri text,
    p_token_sha256 bytea
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_app mf_community.oauth_client_app;
    v_code mf_community.oauth_auth_code;
    v_consent mf_community.oauth_consent_grant;
    v_acct mf_identity.account;
    v_effective_scopes text[];
    v_expires_at timestamptz;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.exchange_oauth_pkce_code(text, bytea, text, text, bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.verify_oauth_access_token(p_token_sha256 bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_row record;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.verify_oauth_access_token(bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.revoke_oauth_consent_and_tokens(p_client_app_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_consent_cnt integer := 0;
    v_token_cnt integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_community.revoke_oauth_consent_and_tokens(uuid) FROM PUBLIC;

-- ============================================================================
-- 5. Podcasts (mf_events.podcast_show, mf_events.podcast_episode)
-- ============================================================================

ALTER TABLE mf_events.podcast_show
    DROP CONSTRAINT IF EXISTS podcast_show_feed_url_check;
ALTER TABLE mf_events.podcast_show
    ADD CONSTRAINT podcast_show_feed_url_check
    CHECK (feed_url ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');

ALTER TABLE mf_events.podcast_show
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS author_name text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS image_url text,
    ADD COLUMN IF NOT EXISTS website_url text,
    ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS last_ingested_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_ingest_status text NOT NULL DEFAULT 'IDLE',
    ADD COLUMN IF NOT EXISTS last_ingest_error text,
    ADD COLUMN IF NOT EXISTS ingest_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $ps_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_events.podcast_show'::regclass
          AND conname = 'podcast_show_ingest_status_check'
    ) THEN
        ALTER TABLE mf_events.podcast_show
            ADD CONSTRAINT podcast_show_ingest_status_check
            CHECK (last_ingest_status IN ('IDLE', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED_SSRF'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_events.podcast_show'::regclass
          AND conname = 'podcast_show_image_url_check'
    ) THEN
        ALTER TABLE mf_events.podcast_show
            ADD CONSTRAINT podcast_show_image_url_check
            CHECK (image_url IS NULL OR image_url ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_events.podcast_show'::regclass
          AND conname = 'podcast_show_website_url_check'
    ) THEN
        ALTER TABLE mf_events.podcast_show
            ADD CONSTRAINT podcast_show_website_url_check
            CHECK (website_url IS NULL OR website_url ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');
    END IF;
END $ps_chk$;

ALTER TABLE mf_events.podcast_episode
    DROP CONSTRAINT IF EXISTS podcast_episode_audio_url_check;
ALTER TABLE mf_events.podcast_episode
    ADD CONSTRAINT podcast_episode_audio_url_check
    CHECK (audio_url ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');

ALTER TABLE mf_events.podcast_episode
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS website_url text,
    ADD COLUMN IF NOT EXISTS mime_type text NOT NULL DEFAULT 'audio/mpeg',
    ADD COLUMN IF NOT EXISTS byte_size bigint,
    ADD COLUMN IF NOT EXISTS episode_number integer,
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $pe_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_events.podcast_episode'::regclass
          AND conname = 'podcast_episode_byte_size_check'
    ) THEN
        ALTER TABLE mf_events.podcast_episode
            ADD CONSTRAINT podcast_episode_byte_size_check
            CHECK (byte_size IS NULL OR byte_size > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_events.podcast_episode'::regclass
          AND conname = 'podcast_episode_number_check'
    ) THEN
        ALTER TABLE mf_events.podcast_episode
            ADD CONSTRAINT podcast_episode_number_check
            CHECK (episode_number IS NULL OR episode_number >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_events.podcast_episode'::regclass
          AND conname = 'uq_podcast_episode_show_audio'
    ) THEN
        ALTER TABLE mf_events.podcast_episode
            ADD CONSTRAINT uq_podcast_episode_show_audio UNIQUE (show_id, audio_url);
    END IF;
END $pe_chk$;

DROP POLICY IF EXISTS podcast_ep_read ON mf_events.podcast_episode;
CREATE POLICY podcast_ep_read ON mf_events.podcast_episode FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_events.podcast_show ps
            WHERE ps.id = show_id
              AND (
                  ps.published = true
                  OR ps.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              )
        )
    );

CREATE OR REPLACE FUNCTION mf_events.claim_next_podcast_ingest()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_show mf_events.podcast_show;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_events.claim_next_podcast_ingest() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_events.complete_podcast_ingest(
    p_show_id uuid,
    p_status text,
    p_error text DEFAULT NULL,
    p_episodes jsonb DEFAULT '[]'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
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
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_events.complete_podcast_ingest(uuid, text, text, jsonb) FROM PUBLIC;

-- ============================================================================
-- 6. Multi-Session Events Hierarchy & MF-076 Scheduled Ingest
-- ============================================================================

ALTER TABLE mf_events.event_session
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS track_name text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS speaker_names text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS speaker_handles text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS stream_url text,
    ADD COLUMN IF NOT EXISTS room_or_area text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $es_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_events.event_session'::regclass
          AND conname = 'event_session_stream_url_check'
    ) THEN
        ALTER TABLE mf_events.event_session
            ADD CONSTRAINT event_session_stream_url_check
            CHECK (stream_url IS NULL OR stream_url ~ '^https://[^@\s]+$');
    END IF;
END $es_chk$;

CREATE OR REPLACE FUNCTION mf_events.guard_event_session_hierarchy()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_cur_id uuid;
    v_parent_event_id uuid;
    v_depth integer := 0;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.event_id IS DISTINCT FROM OLD.event_id THEN
            RAISE EXCEPTION 'IMMUTABLE_EVENT_ID' USING ERRCODE = '42501';
        END IF;
        NEW.updated_at := pg_catalog.clock_timestamp();
    END IF;

    IF NEW.parent_session_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.parent_session_id = NEW.id THEN
        RAISE EXCEPTION 'SESSION_HIERARCHY_CYCLE' USING ERRCODE = '23P01';
    END IF;

    SELECT es.event_id INTO v_parent_event_id
    FROM mf_events.event_session es
    WHERE es.id = NEW.parent_session_id;

    IF NOT FOUND OR v_parent_event_id IS DISTINCT FROM NEW.event_id THEN
        RAISE EXCEPTION 'PARENT_SESSION_EVENT_MISMATCH' USING ERRCODE = '23514';
    END IF;

    v_cur_id := NEW.parent_session_id;
    WHILE v_cur_id IS NOT NULL LOOP
        v_depth := v_depth + 1;
        IF v_depth > 16 THEN
            RAISE EXCEPTION 'SESSION_HIERARCHY_CYCLE' USING ERRCODE = '23P01';
        END IF;

        SELECT es.parent_session_id INTO v_cur_id
        FROM mf_events.event_session es
        WHERE es.id = v_cur_id;

        IF v_cur_id = NEW.id THEN
            RAISE EXCEPTION 'SESSION_HIERARCHY_CYCLE' USING ERRCODE = '23P01';
        END IF;
    END LOOP;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_events.guard_event_session_hierarchy() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_event_session_hierarchy ON mf_events.event_session;
CREATE TRIGGER trg_guard_event_session_hierarchy
    BEFORE INSERT OR UPDATE ON mf_events.event_session
    FOR EACH ROW EXECUTE FUNCTION mf_events.guard_event_session_hierarchy();

DROP POLICY IF EXISTS event_session_read ON mf_events.event_session;
CREATE POLICY event_session_read ON mf_events.event_session FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_events.community_event ce
            WHERE ce.id = event_id
              AND (
                  ce.status = 'PUBLISHED'
                  OR ce.organizer_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              )
        )
    );

CREATE OR REPLACE FUNCTION mf_events.run_scheduled_catalog_ingest(p_force boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_gate record;
    v_checked integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user NOT IN ('mf_processor', 'postgres') THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_events.run_scheduled_catalog_ingest(boolean) FROM PUBLIC;

-- ============================================================================
-- 7. Org Showcase Pages & Owner-Only Lead Submission Inbox
-- ============================================================================

ALTER TABLE mf_orgs.org_showcase_page
    ADD COLUMN IF NOT EXISTS body_html text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS lead_form_enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS lead_form_title text NOT NULL DEFAULT 'Get in touch',
    ADD COLUMN IF NOT EXISTS lead_form_description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS lead_button_text text NOT NULL DEFAULT 'Send enquiry',
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DROP POLICY IF EXISTS org_showcase_read ON mf_orgs.org_showcase_page;
CREATE POLICY org_showcase_read ON mf_orgs.org_showcase_page FOR SELECT
    USING (
        (
            published = true
            AND EXISTS (
                SELECT 1 FROM mf_orgs.org_profile op
                WHERE op.id = org_id AND op.visibility = 'PUBLIC'
            )
        )
        OR mf_orgs.is_org_owner(org_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

ALTER TABLE mf_orgs.org_lead_submission
    ADD COLUMN IF NOT EXISTS showcase_page_id uuid REFERENCES mf_orgs.org_showcase_page(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS preferred_contact text NOT NULL DEFAULT 'IN_APP',
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'NEW',
    ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES mf_identity.account(id),
    ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $org_lead_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_orgs.org_lead_submission'::regclass
          AND conname = 'org_lead_submission_preferred_contact_check'
    ) THEN
        ALTER TABLE mf_orgs.org_lead_submission
            ADD CONSTRAINT org_lead_submission_preferred_contact_check
            CHECK (preferred_contact IN ('IN_APP', 'EMAIL'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_orgs.org_lead_submission'::regclass
          AND conname = 'org_lead_submission_status_check'
    ) THEN
        ALTER TABLE mf_orgs.org_lead_submission
            ADD CONSTRAINT org_lead_submission_status_check
            CHECK (status IN ('NEW', 'REVIEWED', 'ARCHIVED'));
    END IF;
END $org_lead_chk$;

DROP POLICY IF EXISTS org_lead_owner_update ON mf_orgs.org_lead_submission;
CREATE POLICY org_lead_owner_update ON mf_orgs.org_lead_submission FOR UPDATE
    USING (mf_orgs.is_org_owner(org_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid))
    WITH CHECK (mf_orgs.is_org_owner(org_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE OR REPLACE FUNCTION mf_orgs.guard_org_lead_immutable_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $fn$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.showcase_page_id IS DISTINCT FROM OLD.showcase_page_id
       OR NEW.submitter_id IS DISTINCT FROM OLD.submitter_id
       OR NEW.message IS DISTINCT FROM OLD.message
       OR NEW.contact_consent IS DISTINCT FROM OLD.contact_consent
       OR NEW.preferred_contact IS DISTINCT FROM OLD.preferred_contact
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'IMMUTABLE_LEAD_FIELDS' USING ERRCODE = '42501';
    END IF;
    IF NEW.status IN ('REVIEWED', 'ARCHIVED') AND NEW.status IS DISTINCT FROM OLD.status THEN
        NEW.reviewed_at := coalesce(NEW.reviewed_at, pg_catalog.clock_timestamp());
    END IF;
    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_orgs.guard_org_lead_immutable_fields() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_org_lead_immutable_fields ON mf_orgs.org_lead_submission;
CREATE TRIGGER trg_guard_org_lead_immutable_fields
    BEFORE UPDATE ON mf_orgs.org_lead_submission
    FOR EACH ROW EXECUTE FUNCTION mf_orgs.guard_org_lead_immutable_fields();

-- ============================================================================
-- 8. Realtime Hydration & NOTIFY (All 0050-0057 Branches Preserved + M9)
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
    v_parent_subcomm_id uuid;
    v_quoting_post_id uuid;
    v_quoted_post_id uuid;
    v_quoting_author uuid;
    v_quoting_vis text;
    v_quoting_mod text;
    v_quoting_del timestamptz;
    v_quoting_subcomm_id uuid;
    v_quoted_author uuid;
    v_poll_post_id uuid;
    v_article_author uuid;
    v_article_status text;
    v_subcomm_id uuid;
    v_subcomm_recipients uuid[];
    v_event_organizer uuid;
    v_event_status text;
    v_org_owner uuid;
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
        v_subcomm_id := nullif(v_rec->>'subcommunity_id', '')::uuid;
        v_subcomm_recipients := mf_community.get_private_subcommunity_recipients(v_subcomm_id);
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
            v_recipient_ids := v_subcomm_recipients;
        ELSIF v_rec->>'visibility' = 'FOLLOWERS' THEN
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT fe.follower_id AS acct_id
                FROM mf_community.follow_edge fe
                WHERE fe.target_id = v_author_id
            ) u
            WHERE v_subcomm_recipients IS NULL OR u.acct_id = ANY(v_subcomm_recipients);
            IF v_recipient_ids IS NULL THEN
                v_recipient_ids := ARRAY[v_author_id];
            END IF;
        ELSIF v_rec->>'visibility' = 'DIRECT' THEN
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT m_txt::uuid AS acct_id
                FROM pg_catalog.jsonb_array_elements_text(coalesce(v_rec->'mention_account_ids', '[]'::jsonb)) AS m_txt
            ) u
            WHERE v_subcomm_recipients IS NULL OR u.acct_id = ANY(v_subcomm_recipients);
            IF v_recipient_ids IS NULL THEN
                v_recipient_ids := ARRAY[v_author_id];
            END IF;
        ELSE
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
            v_author_id := NULL;
        ELSIF TG_OP = 'INSERT' THEN
            v_event := 'quote.created';
            v_author_id := (v_rec->>'author_id')::uuid;
        ELSE
            v_event := 'quote.updated';
            v_author_id := (v_rec->>'author_id')::uuid;
        END IF;

        SELECT fp.author_id, fp.visibility, fp.moderation_state, fp.deleted_at, fp.subcommunity_id
        INTO v_quoting_author, v_quoting_vis, v_quoting_mod, v_quoting_del, v_quoting_subcomm_id
        FROM mf_community.feed_post fp
        WHERE fp.id = v_quoting_post_id;

        SELECT fp.author_id
        INTO v_quoted_author
        FROM mf_community.feed_post fp
        WHERE fp.id = v_quoted_post_id;

        IF v_quoting_vis = 'PUBLIC' AND v_quoting_mod = 'VISIBLE' AND v_quoting_del IS NULL
           AND mf_community.get_private_subcommunity_recipients(v_quoting_subcomm_id) IS NULL THEN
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
        SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at, p.subcommunity_id
        INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del, v_parent_subcomm_id
        FROM mf_community.feed_post p
        WHERE p.id = v_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' AND v_parent_del IS NULL
           AND mf_community.get_private_subcommunity_recipients(v_parent_subcomm_id) IS NULL THEN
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
            SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at, p.subcommunity_id
            INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del, v_parent_subcomm_id
            FROM mf_community.feed_post p
            WHERE p.id = v_poll_post_id;
            IF FOUND AND (
                v_parent_vis <> 'PUBLIC' OR v_parent_mod <> 'VISIBLE' OR v_parent_del IS NOT NULL
                OR mf_community.get_private_subcommunity_recipients(v_parent_subcomm_id) IS NOT NULL
            ) THEN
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
            SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at, p.subcommunity_id
            INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del, v_parent_subcomm_id
            FROM mf_community.feed_post p
            WHERE p.id = v_poll_post_id;
            IF FOUND AND (
                v_parent_vis <> 'PUBLIC' OR v_parent_mod <> 'VISIBLE' OR v_parent_del IS NOT NULL
                OR mf_community.get_private_subcommunity_recipients(v_parent_subcomm_id) IS NOT NULL
            ) THEN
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
        SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at, p.subcommunity_id
        INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del, v_parent_subcomm_id
        FROM mf_community.feed_post p
        WHERE p.id = v_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' AND v_parent_del IS NULL
           AND mf_community.get_private_subcommunity_recipients(v_parent_subcomm_id) IS NULL THEN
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
        SELECT p.author_id, p.visibility, p.moderation_state, p.subcommunity_id
        INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_subcomm_id
        FROM mf_community.feed_post p
        WHERE p.id = v_root_post_id;
        v_subcomm_recipients := mf_community.get_private_subcommunity_recipients(v_parent_subcomm_id);
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' THEN
            v_recipient_ids := v_subcomm_recipients;
        ELSIF v_parent_author IS NOT NULL AND v_parent_author <> v_author_id THEN
            v_recipient_ids := ARRAY[v_parent_author, v_author_id];
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
            v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;
        END IF;

    -- M5 Publishing Events (with C2 private-subcommunity scoping)
    ELSIF v_fq_table = 'mf_community.article' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_subcomm_id := nullif(v_rec->>'subcommunity_id', '')::uuid;
        v_subcomm_recipients := mf_community.get_private_subcommunity_recipients(v_subcomm_id);
        v_filter_context := 'feed';
        IF TG_OP = 'DELETE' THEN
            v_event := 'article.deleted';
        ELSIF v_rec->>'status' = 'PUBLISHED' AND (TG_OP = 'INSERT' OR coalesce(v_old->>'status', '') <> 'PUBLISHED') THEN
            v_event := 'article.published';
        ELSE
            v_event := 'article.updated';
        END IF;

        IF v_rec->>'status' = 'PUBLISHED' THEN
            v_recipient_ids := v_subcomm_recipients;
        ELSE
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT ac.coauthor_id AS acct_id
                FROM mf_community.article_coauthor ac
                WHERE ac.article_id = v_id
                  AND ac.status = 'ACCEPTED'
            ) u;
            IF v_recipient_ids IS NULL THEN
                v_recipient_ids := ARRAY[v_author_id];
            END IF;
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'authorId', v_author_id,
            'slug', v_rec->>'slug',
            'title', v_rec->>'title',
            'status', v_rec->>'status',
            'seriesId', nullif(v_rec->>'series_id', '')::uuid,
            'organizationId', nullif(v_rec->>'organization_id', '')::uuid,
            'subcommunityId', v_subcomm_id,
            'tags', coalesce(v_rec->'tags', '[]'::jsonb)
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', '') || ' ' || coalesce(v_rec->>'summary', ''), 160);
            v_needs_hydration := true;
        END IF;

    ELSIF v_fq_table = 'mf_community.article_coauthor' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'coauthor.invited' WHEN 'UPDATE' THEN 'coauthor.updated' ELSE 'coauthor.removed' END;
        v_id := (v_rec->>'article_id')::uuid;
        v_filter_context := 'feed';
        SELECT a.author_id
        INTO v_article_author
        FROM mf_community.article a
        WHERE a.id = v_id;

        IF TG_OP = 'INSERT' THEN
            v_author_id := coalesce(v_article_author, (v_rec->>'coauthor_id')::uuid);
        ELSE
            v_author_id := (v_rec->>'coauthor_id')::uuid;
        END IF;

        IF v_article_author IS NOT NULL AND v_article_author <> (v_rec->>'coauthor_id')::uuid THEN
            v_recipient_ids := ARRAY[v_article_author, (v_rec->>'coauthor_id')::uuid];
        ELSE
            v_recipient_ids := ARRAY[(v_rec->>'coauthor_id')::uuid];
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'articleId', v_id,
            'coauthorId', (v_rec->>'coauthor_id')::uuid,
            'status', v_rec->>'status'
        );

    ELSIF v_fq_table = 'mf_community.article_context_note' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'context_note.submitted' WHEN 'UPDATE' THEN 'context_note.updated' ELSE 'context_note.deleted' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_filter_context := 'feed';
        SELECT a.author_id, a.status
        INTO v_article_author, v_article_status
        FROM mf_community.article a
        WHERE a.id = (v_rec->>'article_id')::uuid;

        IF TG_OP <> 'DELETE' AND v_rec->>'status' = 'PUBLISHED' AND v_article_status = 'PUBLISHED' THEN
            v_recipient_ids := NULL;
        ELSIF v_article_author IS NOT NULL AND v_article_author <> v_author_id THEN
            v_recipient_ids := ARRAY[v_article_author, v_author_id];
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'articleId', (v_rec->>'article_id')::uuid,
            'authorId', v_author_id,
            'noteKind', coalesce(v_rec->>'note_kind', 'CONTEXT'),
            'status', v_rec->>'status'
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'note_text', ''), 160);
            v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'note_text', '')) > 160;
        END IF;

    -- M6 Discovery Events (starter_pack public, curated_collection scoped by visibility)
    ELSIF v_fq_table = 'mf_community.starter_pack' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'starter_pack.created' WHEN 'UPDATE' THEN 'starter_pack.updated' ELSE 'starter_pack.deleted' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'creator_id')::uuid;
        v_filter_context := 'feed';
        v_recipient_ids := NULL;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'creatorId', v_author_id,
            'slug', v_rec->>'slug',
            'title', v_rec->>'title',
            'bulkFollowCount', coalesce((v_rec->>'bulk_follow_count')::integer, 0)
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', ''), 160);
            v_needs_hydration := true;
        END IF;

    ELSIF v_fq_table = 'mf_community.curated_collection' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'collection.created' WHEN 'UPDATE' THEN 'collection.updated' ELSE 'collection.deleted' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_filter_context := 'feed';
        IF coalesce(v_rec->>'visibility', 'private') = 'public' THEN
            v_recipient_ids := NULL;
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'ownerId', v_author_id,
            'slug', v_rec->>'slug',
            'title', v_rec->>'title',
            'visibility', v_rec->>'visibility',
            'itemKind', coalesce(v_rec->>'item_kind', 'mixed')
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', ''), 160);
            v_needs_hydration := true;
        END IF;

    -- M7 Rich Media Metadata Events (media_id PK, strictly owner-scoped)
    ELSIF v_fq_table = 'mf_uploads.media_metadata' THEN
        v_category := 'media';
        v_id := (v_rec->>'media_id')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_recipient_ids := ARRAY[v_author_id];
        v_event := CASE
            WHEN TG_OP = 'INSERT' THEN 'media.queued'
            WHEN v_rec->>'processing_status' IN ('COMPLETE', 'FAILED', 'BLOCKED_MALWARE') THEN 'media.processed'
            ELSE 'media.updated'
        END;
        v_payload := pg_catalog.jsonb_build_object(
            'mediaId', v_id,
            'ownerId', v_author_id,
            'scanStatus', v_rec->>'scan_status',
            'processingStatus', v_rec->>'processing_status',
            'processingError', nullif(v_rec->>'processing_error', ''),
            'mediaKind', v_rec->>'media_kind',
            'mimeType', v_rec->>'mime_type',
            'blurhash', nullif(v_rec->>'blurhash', ''),
            'dominantColor', nullif(v_rec->>'dominant_color', ''),
            'width', nullif(v_rec->>'width', '')::integer,
            'height', nullif(v_rec->>'height', '')::integer,
            'focalX', nullif(v_rec->>'focal_x', '')::real,
            'focalY', nullif(v_rec->>'focal_y', '')::real,
            'extractionStatus', v_rec->>'extraction_status',
            'pageCount', nullif(v_rec->>'page_count', '')::integer
        );
        v_needs_hydration := (TG_OP <> 'DELETE');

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

    -- Category 4: notification (incl. M8 requests, warnings, flags, compliance jobs)
    ELSIF v_fq_table = 'mf_hiring.notification_inbox' THEN
        v_category := 'notification';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'notification.created' ELSE 'notification.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'recipient_id')::uuid];
        v_mandatory := coalesce(v_rec->>'event_type', '') IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING');
        v_filter_context := 'notifications';
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', '') || ' ' || coalesce(v_rec->>'summary', ''), 160);
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'summary', '')) > 160;

    ELSIF v_fq_table = 'mf_hiring.notification_request' THEN
        v_category := 'notification';
        v_event := 'notification_request.updated';
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'account_id')::uuid];
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'accountId', (v_rec->>'account_id')::uuid,
            'senderId', (v_rec->>'sender_id')::uuid,
            'notificationsCount', (v_rec->>'notifications_count')::integer,
            'status', v_rec->>'status',
            'latestEventType', v_rec->>'latest_event_type'
        );

    ELSIF v_fq_table = 'mf_governance.account_warning' THEN
        v_category := 'notification';
        v_event := 'warning.updated';
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'account_id')::uuid];
        v_mandatory := true;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'accountId', (v_rec->>'account_id')::uuid,
            'severity', v_rec->>'severity',
            'status', v_rec->>'status',
            'appealDecision', nullif(v_rec->>'appeal_decision', '')
        );

    ELSIF v_fq_table = 'mf_governance.content_flag' THEN
        v_category := 'notification';
        v_event := 'content_flag.updated';
        v_id := (v_rec->>'id')::uuid;
        SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
        INTO v_recipient_ids
        FROM (
            SELECT (v_rec->>'reporter_id')::uuid AS acct_id
            UNION
            SELECT g.account_id AS acct_id
            FROM mf_profile.admin_capability g
            WHERE g.capability = 'governance'
              AND g.starts_at <= pg_catalog.clock_timestamp()
              AND g.expires_at > pg_catalog.clock_timestamp()
        ) u;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'targetType', v_rec->>'target_type',
            'targetId', (v_rec->>'target_id')::uuid,
            'status', v_rec->>'status',
            'reason', v_rec->>'reason'
        );

    ELSIF v_fq_table = 'mf_governance.compliance_export_job' THEN
        v_category := 'notification';
        v_event := 'compliance_job.updated';
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'requested_by')::uuid];
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'scope', v_rec->>'scope',
            'format', v_rec->>'format',
            'status', v_rec->>'status',
            'rowCount', nullif(v_rec->>'row_count', '')::integer
        );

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

    ELSIF v_fq_table IN ('mf_governance.custom_filter_keyword', 'mf_governance.custom_filter_status') THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'filter_id')::uuid;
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

    -- M9 Real-time Branches (Subcommunities, Slash Commands, Podcasts, Event Sessions, Org Leads)
    ELSIF v_fq_table = 'mf_community.subcommunity' THEN
        v_category := 'channel';
        v_event := CASE WHEN TG_OP = 'DELETE' THEN 'subcommunity.deleted' ELSE 'subcommunity.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        IF coalesce((v_rec->>'discoverable')::boolean, true) THEN
            v_recipient_ids := NULL;
        ELSE
            v_recipient_ids := coalesce(
                mf_community.get_private_subcommunity_recipients(v_id),
                ARRAY[v_author_id]
            );
            IF TG_OP = 'DELETE' THEN
                v_recipient_ids := ARRAY[v_author_id];
            END IF;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'slug', v_rec->>'slug',
            'displayName', v_rec->>'display_name',
            'discoverable', coalesce((v_rec->>'discoverable')::boolean, true),
            'cacheVersion', coalesce((v_rec->>'cache_version')::bigint, 1)
        );
        v_needs_hydration := (TG_OP <> 'DELETE');

    ELSIF v_fq_table = 'mf_community.slash_command_execution' THEN
        v_category := 'channel';
        v_event := 'command.executed';
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := nullif(v_rec->>'channel_id', '')::uuid;
        v_author_id := (v_rec->>'caller_id')::uuid;
        v_recipient_ids := ARRAY[v_author_id];
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'commandId', (v_rec->>'command_id')::uuid,
            'callerId', v_author_id,
            'channelId', v_channel_id,
            'responseType', v_rec->>'response_type',
            'blockedSsrf', coalesce((v_rec->>'blocked_ssrf')::boolean, false)
        );
        v_needs_hydration := (TG_OP <> 'DELETE');

    ELSIF v_fq_table = 'mf_events.podcast_show' THEN
        v_category := 'post';
        v_event := 'podcast.updated';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_filter_context := 'feed';
        IF coalesce((v_rec->>'published')::boolean, false) THEN
            v_recipient_ids := NULL;
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'ownerId', v_author_id,
            'slug', v_rec->>'slug',
            'title', v_rec->>'title',
            'published', coalesce((v_rec->>'published')::boolean, false),
            'lastIngestStatus', v_rec->>'last_ingest_status'
        );
        v_needs_hydration := (TG_OP <> 'DELETE');

    ELSIF v_fq_table = 'mf_events.event_session' THEN
        v_category := 'post';
        v_event := 'event_session.updated';
        v_id := (v_rec->>'id')::uuid;
        v_filter_context := 'feed';
        SELECT ce.organizer_id, ce.status
        INTO v_event_organizer, v_event_status
        FROM mf_events.community_event ce
        WHERE ce.id = (v_rec->>'event_id')::uuid;
        v_author_id := v_event_organizer;
        IF v_event_status = 'PUBLISHED' THEN
            v_recipient_ids := NULL;
        ELSIF v_event_organizer IS NOT NULL THEN
            v_recipient_ids := ARRAY[v_event_organizer];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'eventId', (v_rec->>'event_id')::uuid,
            'parentSessionId', nullif(v_rec->>'parent_session_id', '')::uuid,
            'title', v_rec->>'title',
            'trackName', coalesce(v_rec->>'track_name', ''),
            'startsAt', v_rec->>'starts_at',
            'endsAt', v_rec->>'ends_at',
            'streamUrl', NULL
        );
        v_needs_hydration := (TG_OP <> 'DELETE');

    ELSIF v_fq_table = 'mf_orgs.org_lead_submission' THEN
        v_category := 'notification';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'org_lead.created' ELSE 'org_lead.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'submitter_id')::uuid;
        v_filter_context := 'notifications';
        SELECT op.owner_id
        INTO v_org_owner
        FROM mf_orgs.org_profile op
        WHERE op.id = (v_rec->>'org_id')::uuid;
        IF v_org_owner IS NULL THEN
            RETURN NULL;
        END IF;
        v_recipient_ids := ARRAY[v_org_owner];
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'orgId', (v_rec->>'org_id')::uuid,
            'showcasePageId', nullif(v_rec->>'showcase_page_id', '')::uuid,
            'preferredContact', coalesce(v_rec->>'preferred_contact', 'IN_APP'),
            'status', coalesce(v_rec->>'status', 'NEW')
        );
        v_needs_hydration := (TG_OP <> 'DELETE');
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

DROP TRIGGER IF EXISTS trg_rt_subcommunity ON mf_community.subcommunity;
CREATE TRIGGER trg_rt_subcommunity
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.subcommunity
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_slash_command_execution ON mf_community.slash_command_execution;
CREATE TRIGGER trg_rt_slash_command_execution
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.slash_command_execution
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_podcast_show ON mf_events.podcast_show;
CREATE TRIGGER trg_rt_podcast_show
    AFTER INSERT OR UPDATE OR DELETE ON mf_events.podcast_show
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_event_session ON mf_events.event_session;
CREATE TRIGGER trg_rt_event_session
    AFTER INSERT OR UPDATE OR DELETE ON mf_events.event_session
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_org_lead_submission ON mf_orgs.org_lead_submission;
CREATE TRIGGER trg_rt_org_lead_submission
    AFTER INSERT OR UPDATE OR DELETE ON mf_orgs.org_lead_submission
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- ============================================================================
-- 9. Explicit Least-Privilege SQL GRANTs inside Migration
-- ============================================================================

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_community, mf_events, mf_orgs TO mf_auth;

        -- Subcommunity cache sentinel
        GRANT SELECT ON mf_community.subcommunity_cache_sentinel TO mf_auth;

        -- Bot accounts (never SELECT token_sha256; creation only via create_bot_account)
        REVOKE ALL ON TABLE mf_community.bot_account FROM mf_auth;
        REVOKE INSERT ON TABLE mf_community.bot_account FROM mf_auth;
        GRANT SELECT (
            id, account_id, owner_id, bot_handle, display_name,
            description, scopes, disabled_at, created_at, updated_at
        ) ON TABLE mf_community.bot_account TO mf_auth;
        GRANT UPDATE, DELETE ON TABLE mf_community.bot_account TO mf_auth;

        -- Slash commands (never SELECT token_sha256, hmac_secret_envelope, hmac_secret_sha256)
        REVOKE ALL ON TABLE mf_community.slash_command FROM mf_auth;
        GRANT SELECT (
            id, owner_id, channel_id, subcommunity_id, trigger_word,
            display_name, description, auto_complete, auto_complete_hint,
            target_url, enabled, created_at, updated_at
        ) ON TABLE mf_community.slash_command TO mf_auth;
        GRANT INSERT, UPDATE, DELETE ON TABLE mf_community.slash_command TO mf_auth;
        GRANT SELECT, INSERT ON TABLE mf_community.slash_command_execution TO mf_auth;

        -- OAuth2 PKCE apps (never SELECT secret_sha256) & consent/code/token tables
        REVOKE ALL ON TABLE mf_community.oauth_client_app FROM mf_auth;
        GRANT SELECT (
            id, owner_id, client_id, display_name, description, homepage_url,
            redirect_uris, scopes, is_trusted, is_public, require_pkce,
            enabled, created_at, updated_at
        ) ON TABLE mf_community.oauth_client_app TO mf_auth;
        GRANT INSERT, UPDATE, DELETE ON TABLE mf_community.oauth_client_app TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_community.oauth_consent_grant,
            mf_community.oauth_auth_code,
            mf_community.oauth_access_token
        TO mf_auth;

        -- MF-076 catalog ingest history read
        GRANT SELECT ON TABLE mf_events.catalog_ingest_run TO mf_auth;

        -- Org lead submission inbox (column-scoped UPDATE only)
        REVOKE ALL ON TABLE mf_orgs.org_lead_submission FROM mf_auth;
        GRANT SELECT, INSERT ON TABLE mf_orgs.org_lead_submission TO mf_auth;
        GRANT UPDATE (status, reviewed_by, reviewed_at, updated_at)
            ON TABLE mf_orgs.org_lead_submission TO mf_auth;

        -- M9 SECURITY DEFINER RPCs for mf_auth
        GRANT EXECUTE ON FUNCTION
            mf_community.is_subcommunity_member(uuid, uuid),
            mf_community.can_view_subcommunity_content(uuid, uuid),
            mf_community.create_bot_account(uuid, text, text, text, bytea, text[]),
            mf_community.get_bot_badges(uuid[]),
            mf_community.is_bot_account(uuid),
            mf_community.verify_bot_token(bytea),
            mf_community.get_slash_command_signing_material(uuid),
            mf_community.get_oauth_client_for_consent(text),
            mf_community.exchange_oauth_pkce_code(text, bytea, text, text, bytea),
            mf_community.verify_oauth_access_token(bytea),
            mf_community.revoke_oauth_consent_and_tokens(uuid)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_events, mf_community, mf_orgs, mf_platform TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_events.claim_next_podcast_ingest(),
            mf_events.complete_podcast_ingest(uuid, text, text, jsonb),
            mf_events.run_scheduled_catalog_ingest(boolean),
            mf_events.attempt_catalog_ingest(text),
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (58)
ON CONFLICT (version) DO NOTHING;

COMMIT;
