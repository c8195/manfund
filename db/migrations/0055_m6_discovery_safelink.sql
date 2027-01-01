BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 54) THEN
        RAISE EXCEPTION 'Synthetic schema v54 required for Milestone M6 discovery & safelink';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Starter Packs (mf_community.starter_pack) + Atomic Bulk-Follow RPC
-- ============================================================================

ALTER TABLE mf_community.starter_pack
    ADD COLUMN IF NOT EXISTS feed_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
    ADD COLUMN IF NOT EXISTS bulk_follow_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $sp_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.starter_pack'::regclass
          AND conname = 'starter_pack_bulk_follow_count_check'
    ) THEN
        ALTER TABLE mf_community.starter_pack
            ADD CONSTRAINT starter_pack_bulk_follow_count_check CHECK (bulk_follow_count >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.starter_pack'::regclass
          AND conname = 'starter_pack_member_account_ids_max_50'
    ) THEN
        ALTER TABLE mf_community.starter_pack
            ADD CONSTRAINT starter_pack_member_account_ids_max_50 CHECK (cardinality(member_account_ids) <= 50);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.starter_pack'::regclass
          AND conname = 'starter_pack_feed_ids_max_5'
    ) THEN
        ALTER TABLE mf_community.starter_pack
            ADD CONSTRAINT starter_pack_feed_ids_max_5 CHECK (cardinality(feed_ids) <= 5);
    END IF;
END $sp_chk$;

DROP POLICY IF EXISTS starter_pack_read ON mf_community.starter_pack;
CREATE POLICY starter_pack_read ON mf_community.starter_pack FOR SELECT
    USING (
        NOT mf_community.is_author_blocked_for_viewer(
            creator_id,
            NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

CREATE OR REPLACE FUNCTION mf_community.bulk_follow_starter_pack(p_pack_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_creator_id uuid;
    v_members uuid[];
    v_uid uuid;
    v_inserted uuid;
    v_followed uuid[] := ARRAY[]::uuid[];
    v_skipped uuid[] := ARRAY[]::uuid[];
    v_newly_followed integer := 0;
BEGIN
    IF v_actor IS NULL OR NOT EXISTS (
        SELECT 1 FROM mf_identity.account a
        WHERE a.id = v_actor AND a.lifecycle_status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    IF p_pack_id IS NULL THEN
        RAISE EXCEPTION 'STARTER_PACK_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT sp.creator_id, sp.member_account_ids
    INTO v_creator_id, v_members
    FROM mf_community.starter_pack sp
    WHERE sp.id = p_pack_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'STARTER_PACK_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF mf_community.is_author_blocked_for_viewer(v_creator_id, v_actor) THEN
        RAISE EXCEPTION 'BLOCKED_USER' USING ERRCODE = '42501';
    END IF;

    FOREACH v_uid IN ARRAY coalesce(v_members, ARRAY[]::uuid[]) LOOP
        IF v_uid IS NOT NULL AND (
            v_uid = v_actor OR mf_community.is_author_blocked_for_viewer(v_uid, v_actor)
        ) THEN
            IF NOT (v_uid = ANY(v_skipped)) THEN
                v_skipped := array_append(v_skipped, v_uid);
            END IF;
        ELSE
            v_inserted := NULL;
            INSERT INTO mf_community.follow_edge (follower_id, target_id)
            VALUES (v_actor, v_uid)
            ON CONFLICT (follower_id, target_id) DO NOTHING
            RETURNING target_id INTO v_inserted;

            IF v_inserted IS NOT NULL THEN
                v_newly_followed := v_newly_followed + 1;
            END IF;

            IF NOT (v_uid = ANY(v_followed)) THEN
                v_followed := array_append(v_followed, v_uid);
            END IF;
        END IF;
    END LOOP;

    UPDATE mf_community.starter_pack
    SET bulk_follow_count = bulk_follow_count + 1,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_pack_id;

    RETURN pg_catalog.jsonb_build_object(
        'packId', p_pack_id,
        'followedAccountIds', pg_catalog.to_jsonb(v_followed),
        'newlyFollowedCount', v_newly_followed,
        'skippedBlockedOrSelfIds', pg_catalog.to_jsonb(v_skipped)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_community.bulk_follow_starter_pack(uuid) FROM PUBLIC;

-- ============================================================================
-- 2. Curated Collections (mf_community.curated_collection) + Unlisted Lookup RPC
-- ============================================================================

ALTER TABLE mf_community.curated_collection
    ADD COLUMN IF NOT EXISTS slug text,
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS item_kind text NOT NULL DEFAULT 'mixed',
    ADD COLUMN IF NOT EXISTS items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $cc_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.curated_collection'::regclass
          AND conname = 'curated_collection_slug_check'
    ) THEN
        ALTER TABLE mf_community.curated_collection
            ADD CONSTRAINT curated_collection_slug_check
            CHECK (slug IS NULL OR slug ~ '^[a-z0-9][a-z0-9_-]{1,80}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.curated_collection'::regclass
          AND conname = 'curated_collection_owner_slug_nnd_key'
    ) THEN
        ALTER TABLE mf_community.curated_collection
            ADD CONSTRAINT curated_collection_owner_slug_nnd_key
            UNIQUE NULLS NOT DISTINCT (owner_id, slug);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.curated_collection'::regclass
          AND conname = 'curated_collection_description_check'
    ) THEN
        ALTER TABLE mf_community.curated_collection
            ADD CONSTRAINT curated_collection_description_check
            CHECK (char_length(description) <= 500);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.curated_collection'::regclass
          AND conname = 'curated_collection_item_kind_check'
    ) THEN
        ALTER TABLE mf_community.curated_collection
            ADD CONSTRAINT curated_collection_item_kind_check
            CHECK (item_kind IN ('mixed', 'post', 'article', 'opportunity', 'profile'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.curated_collection'::regclass
          AND conname = 'curated_collection_items_json_array_check'
    ) THEN
        ALTER TABLE mf_community.curated_collection
            ADD CONSTRAINT curated_collection_items_json_array_check
            CHECK (jsonb_typeof(items_json) = 'array');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.curated_collection'::regclass
          AND conname = 'curated_collection_item_ids_max_100'
    ) THEN
        ALTER TABLE mf_community.curated_collection
            ADD CONSTRAINT curated_collection_item_ids_max_100
            CHECK (cardinality(item_ids) <= 100);
    END IF;
END $cc_chk$;

DROP POLICY IF EXISTS collection_read ON mf_community.curated_collection;
CREATE POLICY collection_read ON mf_community.curated_collection FOR SELECT
    USING (
        (
            visibility = 'public'
            AND NOT mf_community.is_author_blocked_for_viewer(
                owner_id,
                NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            )
        )
        OR owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    );

CREATE OR REPLACE FUNCTION mf_community.get_curated_collection_by_id_or_slug(
    p_id uuid DEFAULT NULL,
    p_owner_handle text DEFAULT NULL,
    p_slug text DEFAULT NULL
) RETURNS SETOF mf_community.curated_collection
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_handle text := nullif(pg_catalog.ltrim(pg_catalog.lower(pg_catalog.btrim(coalesce(p_owner_handle, ''))), '@'), '');
    v_slug text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_slug, ''))), '');
BEGIN
    IF p_id IS NOT NULL THEN
        RETURN QUERY
        SELECT c.*
        FROM mf_community.curated_collection c
        WHERE c.id = p_id
          AND (
              c.owner_id = v_viewer
              OR (
                  c.visibility IN ('public', 'unlisted')
                  AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(c.owner_id, v_viewer))
              )
          )
        LIMIT 1;
        RETURN;
    END IF;

    IF v_slug IS NULL THEN
        RETURN;
    END IF;

    IF v_handle IS NOT NULL THEN
        RETURN QUERY
        SELECT c.*
        FROM mf_community.curated_collection c
        JOIN mf_profile.handle_reservation h ON h.account_id = c.owner_id
        WHERE c.slug = v_slug
          AND h.handle_canonical = v_handle
          AND (
              c.owner_id = v_viewer
              OR (
                  c.visibility IN ('public', 'unlisted')
                  AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(c.owner_id, v_viewer))
              )
          )
        ORDER BY
            CASE c.visibility WHEN 'public' THEN 0 WHEN 'unlisted' THEN 1 ELSE 2 END,
            c.created_at DESC,
            c.id ASC
        LIMIT 1;
        RETURN;
    END IF;

    RETURN QUERY
    SELECT c.*
    FROM mf_community.curated_collection c
    WHERE c.slug = v_slug
      AND (
          c.owner_id = v_viewer
          OR (
              c.visibility IN ('public', 'unlisted')
              AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(c.owner_id, v_viewer))
          )
      )
    ORDER BY
        CASE c.visibility WHEN 'public' THEN 0 WHEN 'unlisted' THEN 1 ELSE 2 END,
        c.created_at DESC,
        c.id ASC
    LIMIT 1;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.get_curated_collection_by_id_or_slug(uuid, text, text) FROM PUBLIC;

-- ============================================================================
-- 3. Custom Feeds (mf_community.feed_config — ADR-009 FTS-first)
-- ============================================================================

ALTER TABLE mf_community.feed_config
    ADD COLUMN IF NOT EXISTS slug text,
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS targeting_bucket text NOT NULL DEFAULT 'all',
    ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS lookback_hours integer NOT NULL DEFAULT 240,
    ADD COLUMN IF NOT EXISTS recency_weight numeric(6,3) NOT NULL DEFAULT 1.0,
    ADD COLUMN IF NOT EXISTS tag_weight numeric(6,3) NOT NULL DEFAULT 1.0,
    ADD COLUMN IF NOT EXISTS follow_weight numeric(6,3) NOT NULL DEFAULT 1.5,
    ADD COLUMN IF NOT EXISTS fts_weight numeric(6,3) NOT NULL DEFAULT 2.0,
    ADD COLUMN IF NOT EXISTS diversity_weight numeric(6,3) NOT NULL DEFAULT 0.5,
    ADD COLUMN IF NOT EXISTS include_tags text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS exclude_tags text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS languages text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp();

UPDATE mf_community.feed_config
SET semantic_search_enabled = false
WHERE semantic_search_enabled IS DISTINCT FROM false;

DO $fc_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_slug_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_slug_check
            CHECK (slug IS NULL OR slug ~ '^[a-z0-9][a-z0-9_-]{1,64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_account_slug_nnd_key'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_account_slug_nnd_key
            UNIQUE NULLS NOT DISTINCT (account_id, slug);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_description_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_description_check CHECK (char_length(description) <= 300);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_targeting_bucket_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_targeting_bucket_check
            CHECK (targeting_bucket IN ('all', 'feed_new_user', 'feed_casual_user', 'feed_active_user', 'feed_power_user', 'digest'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_lookback_hours_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_lookback_hours_check CHECK (lookback_hours BETWEEN 1 AND 720);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_recency_weight_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_recency_weight_check CHECK (recency_weight BETWEEN 0 AND 10);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_tag_weight_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_tag_weight_check CHECK (tag_weight BETWEEN 0 AND 10);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_follow_weight_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_follow_weight_check CHECK (follow_weight BETWEEN 0 AND 10);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_fts_weight_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_fts_weight_check CHECK (fts_weight BETWEEN 0 AND 10);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_diversity_weight_check'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_diversity_weight_check CHECK (diversity_weight BETWEEN 0 AND 10);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_include_tags_max_16'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_include_tags_max_16 CHECK (cardinality(include_tags) <= 16);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_exclude_tags_max_16'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_exclude_tags_max_16 CHECK (cardinality(exclude_tags) <= 16);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_languages_max_10'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_languages_max_10 CHECK (cardinality(languages) <= 10);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.feed_config'::regclass
          AND conname = 'feed_config_adr009_fts_only'
    ) THEN
        ALTER TABLE mf_community.feed_config
            ADD CONSTRAINT feed_config_adr009_fts_only CHECK (semantic_search_enabled = false);
    END IF;
END $fc_chk$;

DROP POLICY IF EXISTS feed_config_owner ON mf_community.feed_config;
DROP POLICY IF EXISTS feed_config_read ON mf_community.feed_config;
DROP POLICY IF EXISTS feed_config_insert ON mf_community.feed_config;
DROP POLICY IF EXISTS feed_config_update ON mf_community.feed_config;
DROP POLICY IF EXISTS feed_config_delete ON mf_community.feed_config;

CREATE POLICY feed_config_read ON mf_community.feed_config FOR SELECT
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR (
            is_public = true
            AND archived = false
            AND NOT mf_community.is_author_blocked_for_viewer(
                account_id,
                NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            )
        )
    );

CREATE POLICY feed_config_insert ON mf_community.feed_config FOR INSERT
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE POLICY feed_config_update ON mf_community.feed_config FOR UPDATE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE POLICY feed_config_delete ON mf_community.feed_config FOR DELETE
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- ============================================================================
-- 4. Search FTS on feed_post & Sensitive Avatar Labels (mf_governance.account_label)
-- ============================================================================

ALTER TABLE mf_community.feed_post
    ADD COLUMN IF NOT EXISTS search_document tsvector;

CREATE INDEX IF NOT EXISTS idx_feed_post_search_gin
    ON mf_community.feed_post USING GIN (search_document);

CREATE OR REPLACE FUNCTION mf_community.update_feed_post_search_document()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    NEW.search_document :=
        pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(NEW.title, '')), 'A')
        || pg_catalog.setweight(
            pg_catalog.to_tsvector(
                'simple'::regconfig,
                pg_catalog.array_to_string(coalesce(NEW.tags, ARRAY[]::text[]), ' ')
                || ' '
                || pg_catalog.array_to_string(coalesce(NEW.hashtags, ARRAY[]::text[]), ' ')
            ),
            'B'
        )
        || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(NEW.body, '')), 'C');
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.update_feed_post_search_document() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_feed_post_search_document ON mf_community.feed_post;
CREATE TRIGGER trg_feed_post_search_document
    BEFORE INSERT OR UPDATE OF title, tags, hashtags, body ON mf_community.feed_post
    FOR EACH ROW EXECUTE FUNCTION mf_community.update_feed_post_search_document();

UPDATE mf_community.feed_post
SET search_document =
    pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(title, '')), 'A')
    || pg_catalog.setweight(
        pg_catalog.to_tsvector(
            'simple'::regconfig,
            pg_catalog.array_to_string(coalesce(tags, ARRAY[]::text[]), ' ')
            || ' '
            || pg_catalog.array_to_string(coalesce(hashtags, ARRAY[]::text[]), ' ')
        ),
        'B'
    )
    || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(body, '')), 'C')
WHERE search_document IS NULL;

CREATE TABLE IF NOT EXISTS mf_governance.account_label (
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    label_val text NOT NULL CHECK (label_val IN ('!hide','!warn','porn','sexual','nudity','graphic-media','gore','sensitive','impersonation','scam','spam')),
    reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 300),
    issued_by uuid NOT NULL REFERENCES mf_identity.account(id),
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (account_id, label_val)
);

CREATE INDEX IF NOT EXISTS idx_account_label_active
    ON mf_governance.account_label (account_id)
    WHERE revoked_at IS NULL;

REVOKE ALL ON TABLE mf_governance.account_label FROM PUBLIC;
ALTER TABLE mf_governance.account_label ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_governance.account_label FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_label_read ON mf_governance.account_label;
CREATE POLICY account_label_read ON mf_governance.account_label FOR SELECT
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

CREATE OR REPLACE FUNCTION mf_governance.manage_account_label(
    p_bearer bytea,
    p_op text,
    p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_op text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_op, '')));
    v_target_id uuid;
    v_label text;
    v_reason text;
    v_row mf_governance.account_label;
BEGIN
    IF v_op NOT IN ('issue', 'revoke') THEN
        RAISE EXCEPTION 'INVALID_OP' USING ERRCODE = '22023';
    END IF;

    v_target_id := nullif(pg_catalog.btrim(coalesce(p_payload->>'accountId', '')), '')::uuid;
    v_label := pg_catalog.btrim(coalesce(p_payload->>'labelVal', ''));
    v_reason := pg_catalog.left(pg_catalog.btrim(coalesce(p_payload->>'reason', '')), 300);

    IF v_target_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_ACCOUNT' USING ERRCODE = '22023';
    END IF;
    IF v_label NOT IN ('!hide','!warn','porn','sexual','nudity','graphic-media','gore','sensitive','impersonation','scam','spam') THEN
        RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM mf_identity.account a WHERE a.id = v_target_id) THEN
        RAISE EXCEPTION 'ACCOUNT_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_op = 'issue' THEN
        INSERT INTO mf_governance.account_label (account_id, label_val, reason, issued_by, revoked_at)
        VALUES (v_target_id, v_label, v_reason, v_actor, NULL)
        ON CONFLICT (account_id, label_val) DO UPDATE
        SET revoked_at = NULL,
            issued_by = v_actor,
            reason = EXCLUDED.reason
        RETURNING * INTO v_row;
    ELSE
        UPDATE mf_governance.account_label
        SET revoked_at = pg_catalog.clock_timestamp()
        WHERE account_id = v_target_id
          AND label_val = v_label
          AND revoked_at IS NULL
        RETURNING * INTO v_row;
    END IF;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'governance',
        'account_label.' || v_op,
        'ALLOW',
        'target=' || v_target_id::text || ' label=' || v_label
    );

    RETURN pg_catalog.jsonb_build_object(
        'accountId', v_target_id,
        'labelVal', v_label,
        'op', v_op,
        'active', (v_op = 'issue'),
        'reason', coalesce(v_row.reason, v_reason),
        'revokedAt', v_row.revoked_at
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.manage_account_label(bytea, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.set_self_sensitive_avatar(p_sensitive boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_still_active boolean := false;
    v_gov_locked boolean := false;
BEGIN
    IF v_actor IS NULL OR NOT EXISTS (
        SELECT 1 FROM mf_identity.account a
        WHERE a.id = v_actor AND a.lifecycle_status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    IF coalesce(p_sensitive, false) THEN
        INSERT INTO mf_governance.account_label (account_id, label_val, reason, issued_by, revoked_at)
        VALUES (v_actor, 'sensitive', 'Self-marked sensitive avatar', v_actor, NULL)
        ON CONFLICT (account_id, label_val) DO UPDATE
        SET revoked_at = NULL,
            issued_by = v_actor,
            reason = 'Self-marked sensitive avatar'
        WHERE mf_governance.account_label.revoked_at IS NOT NULL
           OR mf_governance.account_label.issued_by = v_actor;
    ELSE
        UPDATE mf_governance.account_label
        SET revoked_at = pg_catalog.clock_timestamp()
        WHERE account_id = v_actor
          AND label_val = 'sensitive'
          AND issued_by = v_actor
          AND revoked_at IS NULL;
    END IF;

    SELECT
        EXISTS (
            SELECT 1 FROM mf_governance.account_label al
            WHERE al.account_id = v_actor AND al.label_val = 'sensitive' AND al.revoked_at IS NULL
        ),
        EXISTS (
            SELECT 1 FROM mf_governance.account_label al
            WHERE al.account_id = v_actor AND al.label_val = 'sensitive' AND al.revoked_at IS NULL AND al.issued_by <> v_actor
        )
    INTO v_still_active, v_gov_locked;

    RETURN pg_catalog.jsonb_build_object(
        'accountId', v_actor,
        'sensitive', v_still_active,
        'governanceLocked', v_gov_locked
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.set_self_sensitive_avatar(boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.is_avatar_hidden_for_og(
    p_account_id uuid,
    p_viewer_id uuid DEFAULT NULL
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_account_id IS NULL
        OR NOT EXISTS (
            SELECT 1 FROM mf_identity.account a
            WHERE a.id = p_account_id AND a.lifecycle_status = 'ACTIVE'
        )
        OR EXISTS (
            SELECT 1 FROM mf_governance.account_label al
            WHERE al.account_id = p_account_id AND al.revoked_at IS NULL
        )
        OR EXISTS (
            SELECT 1 FROM mf_governance.account_warning aw
            WHERE aw.account_id = p_account_id
              AND aw.severity IN ('FREEZE', 'LIMITED', 'TEMPORARY_HOLD')
        )
        OR mf_governance.is_target_hidden('PROFILE', p_account_id)
        OR (
            p_viewer_id IS NOT NULL AND (
                mf_community.is_author_blocked_for_viewer(p_account_id, p_viewer_id)
                OR EXISTS (
                    SELECT 1 FROM mf_governance.mod_list ml
                    WHERE ml.owner_id = p_viewer_id
                      AND ml.purpose = 'mute'
                      AND p_account_id = ANY(ml.member_account_ids)
                )
            )
        );
$fn$;
REVOKE ALL ON FUNCTION mf_governance.is_avatar_hidden_for_og(uuid, uuid) FROM PUBLIC;

-- ============================================================================
-- 5. SafeLink Tables, Short Link Extensions & Security Definer RPCs
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_platform.safelink_rule (
    id bigserial PRIMARY KEY,
    event_type text NOT NULL DEFAULT 'addRule' CHECK (event_type IN ('addRule', 'removeRule')),
    url text NOT NULL CHECK (char_length(btrim(url)) BETWEEN 3 AND 1024),
    pattern text NOT NULL CHECK (pattern IN ('domain', 'url', 'subdomain')),
    action text NOT NULL CHECK (action IN ('allow', 'warn', 'block', 'whitelist')),
    reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 300),
    created_by uuid REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_safelink_rule_lookup
    ON mf_platform.safelink_rule (lower(url), pattern, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS mf_platform.safelink_cursor (
    id bigint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    cursor text NOT NULL DEFAULT '0',
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE mf_platform.short_link
    ADD COLUMN IF NOT EXISTS target_type text NOT NULL DEFAULT 'external',
    ADD COLUMN IF NOT EXISTS target_ref_id uuid,
    ADD COLUMN IF NOT EXISTS click_count bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS expires_at timestamptz;

DO $sl_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_platform.short_link'::regclass
          AND conname = 'short_link_target_type_check'
    ) THEN
        ALTER TABLE mf_platform.short_link
            ADD CONSTRAINT short_link_target_type_check
            CHECK (target_type IN ('external', 'starter_pack', 'collection', 'post', 'article'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_platform.short_link'::regclass
          AND conname = 'short_link_click_count_check'
    ) THEN
        ALTER TABLE mf_platform.short_link
            ADD CONSTRAINT short_link_click_count_check CHECK (click_count >= 0);
    END IF;
END $sl_chk$;

DROP POLICY IF EXISTS short_link_update ON mf_platform.short_link;
CREATE POLICY short_link_update ON mf_platform.short_link FOR UPDATE
    USING (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS short_link_delete ON mf_platform.short_link;
CREATE POLICY short_link_delete ON mf_platform.short_link FOR DELETE
    USING (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DO $sl_rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['safelink_rule', 'safelink_cursor'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_platform.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_platform.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_platform.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
END $sl_rls$;

DROP POLICY IF EXISTS safelink_rule_gov_read ON mf_platform.safelink_rule;
CREATE POLICY safelink_rule_gov_read ON mf_platform.safelink_rule FOR SELECT
    USING (mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS safelink_cursor_gov_read ON mf_platform.safelink_cursor;
CREATE POLICY safelink_cursor_gov_read ON mf_platform.safelink_cursor FOR SELECT
    USING (mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

CREATE OR REPLACE FUNCTION mf_platform.evaluate_safelink(p_url text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_raw text := pg_catalog.btrim(coalesce(p_url, ''));
    v_rest text;
    v_no_frag text;
    v_auth text;
    v_pq text;
    v_q_idx integer;
    v_path text;
    v_query text;
    v_host text;
    v_hostport text;
    v_url_key text;
    v_url_lower text;
    v_action text;
    v_pattern text;
    v_reason text;
BEGIN
    IF v_raw = '' OR v_raw !~* '^https?://' THEN
        RETURN pg_catalog.jsonb_build_object(
            'action', 'none',
            'matchedPattern', NULL,
            'reason', ''
        );
    END IF;

    v_rest := pg_catalog.regexp_replace(v_raw, '^https?://', '', 'i');
    v_no_frag := pg_catalog.regexp_replace(v_rest, '#.*$', '');
    v_auth := pg_catalog.regexp_replace(v_no_frag, '[/?].*$', '');
    v_pq := pg_catalog.substr(v_no_frag, pg_catalog.char_length(v_auth) + 1);
    v_auth := pg_catalog.regexp_replace(v_auth, '^.*@', '');

    IF v_auth LIKE '[%]%' THEN
        v_host := pg_catalog.lower(pg_catalog.regexp_replace(v_auth, '^\[([^\]]+)\](?::[0-9]+)?$', '\1'));
    ELSE
        v_host := pg_catalog.lower(pg_catalog.regexp_replace(v_auth, ':[0-9]+$', ''));
    END IF;
    v_host := pg_catalog.rtrim(v_host, '.');

    v_hostport := pg_catalog.regexp_replace(pg_catalog.lower(v_auth), '\.+(:[0-9]+)?$', '\1');
    IF v_raw ~* '^http://' THEN
        v_hostport := pg_catalog.regexp_replace(v_hostport, ':80$', '');
    ELSE
        v_hostport := pg_catalog.regexp_replace(v_hostport, ':443$', '');
    END IF;

    v_q_idx := pg_catalog.strpos(v_pq, '?');
    IF v_q_idx > 0 THEN
        v_path := pg_catalog.rtrim(pg_catalog.left(v_pq, v_q_idx - 1), '/');
        v_query := pg_catalog.substr(v_pq, v_q_idx);
    ELSE
        v_path := pg_catalog.rtrim(v_pq, '/');
        v_query := '';
    END IF;

    v_url_key := pg_catalog.lower(v_hostport || v_path || v_query);
    v_url_lower := pg_catalog.lower(v_raw);

    WITH normalized_rules AS (
        SELECT
            r.id,
            r.event_type,
            r.url,
            r.pattern,
            r.action,
            r.reason,
            CASE
                WHEN r.pattern IN ('domain', 'subdomain') THEN
                    pg_catalog.rtrim(
                        CASE
                            WHEN d_parts.domain_auth LIKE '[%]%' THEN
                                pg_catalog.lower(pg_catalog.regexp_replace(d_parts.domain_auth, '^\[([^\]]+)\](?::[0-9]+)?$', '\1'))
                            ELSE
                                pg_catalog.lower(pg_catalog.regexp_replace(d_parts.domain_auth, ':[0-9]+$', ''))
                        END,
                        '.'
                    )
                ELSE
                    pg_catalog.lower(u_parts.hostport || u_parts.norm_path || u_parts.norm_query)
            END AS norm_key
        FROM mf_platform.safelink_rule r
        CROSS JOIN LATERAL (
            SELECT
                pg_catalog.regexp_replace(
                    pg_catalog.regexp_replace(
                        pg_catalog.regexp_replace(pg_catalog.btrim(r.url), '^https?://', '', 'i'),
                        '[/?#].*$', ''
                    ),
                    '^.*@', ''
                ) AS domain_auth
        ) d_parts
        CROSS JOIN LATERAL (
            SELECT
                pg_catalog.regexp_replace(
                    pg_catalog.regexp_replace(pg_catalog.btrim(r.url), '^https?://', '', 'i'),
                    '#.*$', ''
                ) AS no_frag
        ) f
        CROSS JOIN LATERAL (
            SELECT
                pg_catalog.regexp_replace(f.no_frag, '[/?].*$', '') AS auth_raw
        ) a
        CROSS JOIN LATERAL (
            SELECT
                pg_catalog.substr(f.no_frag, pg_catalog.char_length(a.auth_raw) + 1) AS pq,
                pg_catalog.regexp_replace(
                    pg_catalog.lower(pg_catalog.regexp_replace(a.auth_raw, '^.*@', '')),
                    '\.+(:[0-9]+)?$', '\1'
                ) AS hostport_raw
        ) p
        CROSS JOIN LATERAL (
            SELECT
                CASE
                    WHEN pg_catalog.btrim(r.url) ~* '^http://' THEN pg_catalog.regexp_replace(p.hostport_raw, ':80$', '')
                    ELSE pg_catalog.regexp_replace(p.hostport_raw, ':443$', '')
                END AS hostport,
                CASE
                    WHEN pg_catalog.strpos(p.pq, '?') > 0 THEN
                        pg_catalog.rtrim(pg_catalog.left(p.pq, pg_catalog.strpos(p.pq, '?') - 1), '/')
                    ELSE
                        pg_catalog.rtrim(p.pq, '/')
                END AS norm_path,
                CASE
                    WHEN pg_catalog.strpos(p.pq, '?') > 0 THEN
                        pg_catalog.substr(p.pq, pg_catalog.strpos(p.pq, '?'))
                    ELSE
                        ''
                END AS norm_query
        ) u_parts
    ),
    active_rules AS (
        SELECT DISTINCT ON (nr.norm_key, nr.pattern)
               nr.id, nr.event_type, nr.url, nr.norm_key, nr.pattern, nr.action, nr.reason
        FROM normalized_rules nr
        WHERE nr.norm_key <> ''
        ORDER BY nr.norm_key, nr.pattern, nr.id DESC
    )
    SELECT ar.action, ar.pattern, ar.reason
    INTO v_action, v_pattern, v_reason
    FROM active_rules ar
    WHERE ar.event_type = 'addRule'
      AND (
          (ar.pattern = 'url' AND (v_url_lower = pg_catalog.lower(pg_catalog.btrim(ar.url)) OR v_url_key = ar.norm_key))
          OR (ar.pattern = 'domain' AND v_host = ar.norm_key)
          OR (
              ar.pattern = 'subdomain'
              AND (
                  v_host = ar.norm_key
                  OR (
                      pg_catalog.char_length(v_host) > pg_catalog.char_length(ar.norm_key)
                      AND pg_catalog.right(v_host, pg_catalog.char_length(ar.norm_key) + 1) = '.' || ar.norm_key
                  )
              )
          )
      )
    ORDER BY
        CASE ar.pattern WHEN 'url' THEN 1 WHEN 'domain' THEN 2 ELSE 3 END ASC,
        CASE ar.action WHEN 'block' THEN 1 WHEN 'warn' THEN 2 WHEN 'whitelist' THEN 3 ELSE 4 END ASC,
        ar.id DESC
    LIMIT 1;

    RETURN pg_catalog.jsonb_build_object(
        'action', coalesce(v_action, 'none'),
        'matchedPattern', v_pattern,
        'reason', coalesce(v_reason, '')
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.evaluate_safelink(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.resolve_short_link(p_slug text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_slug text := pg_catalog.btrim(coalesce(p_slug, ''));
    v_link mf_platform.short_link;
    v_eval jsonb;
BEGIN
    IF v_slug = '' THEN
        RETURN pg_catalog.jsonb_build_object(
            'found', false,
            'slug', '',
            'targetUrl', NULL,
            'targetType', NULL,
            'targetRefId', NULL,
            'riskLevel', NULL,
            'ruleAction', 'none',
            'ruleReason', ''
        );
    END IF;

    SELECT * INTO v_link
    FROM mf_platform.short_link sl
    WHERE sl.slug = v_slug
      AND (sl.expires_at IS NULL OR sl.expires_at > pg_catalog.clock_timestamp())
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object(
            'found', false,
            'slug', v_slug,
            'targetUrl', NULL,
            'targetType', NULL,
            'targetRefId', NULL,
            'riskLevel', NULL,
            'ruleAction', 'none',
            'ruleReason', ''
        );
    END IF;

    UPDATE mf_platform.short_link
    SET click_count = click_count + 1
    WHERE slug = v_slug;

    v_eval := mf_platform.evaluate_safelink(v_link.target_url);

    RETURN pg_catalog.jsonb_build_object(
        'found', true,
        'slug', v_link.slug,
        'targetUrl', v_link.target_url,
        'targetType', v_link.target_type,
        'targetRefId', v_link.target_ref_id,
        'riskLevel', v_link.risk_level,
        'ruleAction', coalesce(v_eval->>'action', 'none'),
        'ruleReason', coalesce(v_eval->>'reason', '')
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.resolve_short_link(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.manage_safelink_rule(p_bearer bytea, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_event_type text := coalesce(nullif(pg_catalog.btrim(p_payload->>'eventType'), ''), 'addRule');
    v_url text := pg_catalog.btrim(coalesce(p_payload->>'url', ''));
    v_pattern text := pg_catalog.btrim(coalesce(p_payload->>'pattern', ''));
    v_action text := pg_catalog.btrim(coalesce(p_payload->>'action', ''));
    v_reason text := pg_catalog.left(pg_catalog.btrim(coalesce(p_payload->>'reason', '')), 300);
    v_row mf_platform.safelink_rule;
BEGIN
    IF v_event_type NOT IN ('addRule', 'removeRule') THEN
        RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
    END IF;
    IF v_pattern NOT IN ('domain', 'url', 'subdomain') THEN
        RAISE EXCEPTION 'INVALID_PATTERN' USING ERRCODE = '22023';
    END IF;
    IF v_action NOT IN ('allow', 'warn', 'block', 'whitelist') THEN
        RAISE EXCEPTION 'INVALID_ACTION' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.char_length(v_url) NOT BETWEEN 3 AND 1024 THEN
        RAISE EXCEPTION 'INVALID_URL' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_platform.safelink_rule (event_type, url, pattern, action, reason, created_by)
    VALUES (v_event_type, v_url, v_pattern, v_action, v_reason, v_actor)
    RETURNING * INTO v_row;

    INSERT INTO mf_platform.safelink_cursor (id, cursor, updated_at)
    VALUES (1, v_row.id::text, pg_catalog.clock_timestamp())
    ON CONFLICT (id) DO UPDATE
    SET cursor = EXCLUDED.cursor,
        updated_at = EXCLUDED.updated_at;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'safelink',
        'safelink.' || v_event_type,
        'ALLOW',
        'rule=' || v_row.id::text || ' pattern=' || v_pattern || ' action=' || v_action
    );

    RETURN pg_catalog.jsonb_build_object(
        'id', v_row.id,
        'eventType', v_row.event_type,
        'url', v_row.url,
        'pattern', v_row.pattern,
        'action', v_row.action,
        'reason', v_row.reason,
        'createdBy', v_row.created_by,
        'createdAt', v_row.created_at,
        'cursor', v_row.id::text
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.manage_safelink_rule(bytea, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.sync_safelink_cursor(p_cursor text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_prev text;
    v_next text;
    v_trimmed text := nullif(pg_catalog.btrim(coalesce(p_cursor, '')), '');
    v_max_id bigint;
    v_next_num bigint;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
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
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.sync_safelink_cursor(text) FROM PUBLIC;

INSERT INTO mf_platform.safelink_rule (event_type, url, pattern, action, reason)
SELECT 'addRule', 'phishing.example.invalid', 'domain', 'block', 'Synthetic phishing test domain'
WHERE NOT EXISTS (
    SELECT 1 FROM mf_platform.safelink_rule
    WHERE lower(url) = 'phishing.example.invalid' AND pattern = 'domain' AND event_type = 'addRule'
);

INSERT INTO mf_platform.safelink_rule (event_type, url, pattern, action, reason)
SELECT 'addRule', 'caution.example.invalid', 'domain', 'warn', 'Synthetic caution test domain'
WHERE NOT EXISTS (
    SELECT 1 FROM mf_platform.safelink_rule
    WHERE lower(url) = 'caution.example.invalid' AND pattern = 'domain' AND event_type = 'addRule'
);

INSERT INTO mf_platform.safelink_cursor (id, cursor)
VALUES (1, '2')
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 6. Realtime Hydration & NOTIFY Triggers (Preserving All M2-M5 Branches + M6)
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

    -- M5 Publishing Tables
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
                WHEN a.status = 'PUBLISHED' THEN '{}'::jsonb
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
    v_article_author uuid;
    v_article_status text;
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

    -- M5 Publishing Events (strictly scoped recipientIds)
    ELSIF v_fq_table = 'mf_community.article' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_filter_context := 'feed';
        IF TG_OP = 'DELETE' THEN
            v_event := 'article.deleted';
        ELSIF v_rec->>'status' = 'PUBLISHED' AND (TG_OP = 'INSERT' OR coalesce(v_old->>'status', '') <> 'PUBLISHED') THEN
            v_event := 'article.published';
        ELSE
            v_event := 'article.updated';
        END IF;

        IF v_rec->>'status' = 'PUBLISHED' THEN
            v_recipient_ids := NULL;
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
            'subcommunityId', nullif(v_rec->>'subcommunity_id', '')::uuid,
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

DROP TRIGGER IF EXISTS trg_rt_starter_pack ON mf_community.starter_pack;
CREATE TRIGGER trg_rt_starter_pack
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.starter_pack
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_curated_collection ON mf_community.curated_collection;
CREATE TRIGGER trg_rt_curated_collection
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.curated_collection
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- ============================================================================
-- 7. Explicit Least-Privilege SQL GRANTs inside Migration
-- ============================================================================
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_community, mf_governance, mf_platform TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_community.feed_config,
            mf_platform.short_link
        TO mf_auth;
        GRANT SELECT ON
            mf_governance.account_label,
            mf_platform.safelink_rule,
            mf_platform.safelink_cursor
        TO mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_community.bulk_follow_starter_pack(uuid),
            mf_community.get_curated_collection_by_id_or_slug(uuid, text, text),
            mf_governance.manage_account_label(bytea, text, jsonb),
            mf_governance.set_self_sensitive_avatar(boolean),
            mf_governance.is_avatar_hidden_for_og(uuid, uuid),
            mf_platform.evaluate_safelink(text),
            mf_platform.resolve_short_link(text),
            mf_platform.manage_safelink_rule(bytea, jsonb)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_platform TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_platform.sync_safelink_cursor(text),
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (55)
ON CONFLICT (version) DO NOTHING;

COMMIT;
