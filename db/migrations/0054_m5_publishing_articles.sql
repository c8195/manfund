BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 53) THEN
        RAISE EXCEPTION 'Synthetic schema v53 required for Milestone M5 publishing';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Space Membership & Subcommunity Write RLS Repair (0046 left read-only)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_community.subcommunity_member (
    subcommunity_id uuid NOT NULL REFERENCES mf_community.subcommunity(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    role text NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('OWNER', 'MODERATOR', 'MEMBER')),
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED')),
    invited_by uuid REFERENCES mf_identity.account(id),
    joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (subcommunity_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_subcommunity_member_account
    ON mf_community.subcommunity_member (account_id, status);

REVOKE ALL ON TABLE mf_community.subcommunity_member FROM PUBLIC;
ALTER TABLE mf_community.subcommunity_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_community.subcommunity_member FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS subcomm_member_read ON mf_community.subcommunity_member;
CREATE POLICY subcomm_member_read ON mf_community.subcommunity_member FOR SELECT
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR status = 'ACTIVE'
        OR EXISTS (
            SELECT 1 FROM mf_community.subcommunity sc
            WHERE sc.id = subcommunity_id
              AND sc.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS subcomm_member_write ON mf_community.subcommunity_member;
CREATE POLICY subcomm_member_write ON mf_community.subcommunity_member FOR ALL
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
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

DROP POLICY IF EXISTS subcomm_write ON mf_community.subcommunity;
CREATE POLICY subcomm_write ON mf_community.subcommunity FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- ============================================================================
-- 2. Extend article_series, article, and article_context_note
-- ============================================================================

ALTER TABLE mf_community.article_series
    ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES mf_orgs.org_profile(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS subcommunity_id uuid REFERENCES mf_community.subcommunity(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

ALTER TABLE mf_community.article
    ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES mf_orgs.org_profile(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS subcommunity_id uuid REFERENCES mf_community.subcommunity(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS canonical_url text,
    ADD COLUMN IF NOT EXISTS cover_image_url text,
    ADD COLUMN IF NOT EXISTS body_html text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS toc_json jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS reading_time_minutes integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS word_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS series_position integer,
    ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS edited_at timestamptz,
    ADD COLUMN IF NOT EXISTS search_document tsvector;

DO $article_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article'::regclass
          AND conname = 'article_tags_max_4'
    ) THEN
        ALTER TABLE mf_community.article
            ADD CONSTRAINT article_tags_max_4 CHECK (cardinality(tags) <= 4);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article'::regclass
          AND conname = 'article_canonical_url_check'
    ) THEN
        ALTER TABLE mf_community.article
            ADD CONSTRAINT article_canonical_url_check
            CHECK (canonical_url IS NULL OR canonical_url ~ '^https?://[^@\s]+$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article'::regclass
          AND conname = 'article_cover_image_url_check'
    ) THEN
        ALTER TABLE mf_community.article
            ADD CONSTRAINT article_cover_image_url_check
            CHECK (cover_image_url IS NULL OR cover_image_url ~ '^https://[^@\s]+$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article'::regclass
          AND conname = 'article_reading_time_check'
    ) THEN
        ALTER TABLE mf_community.article
            ADD CONSTRAINT article_reading_time_check CHECK (reading_time_minutes >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article'::regclass
          AND conname = 'article_word_count_check'
    ) THEN
        ALTER TABLE mf_community.article
            ADD CONSTRAINT article_word_count_check CHECK (word_count >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article'::regclass
          AND conname = 'article_series_position_check'
    ) THEN
        ALTER TABLE mf_community.article
            ADD CONSTRAINT article_series_position_check
            CHECK (series_position IS NULL OR series_position >= 1);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article'::regclass
          AND conname = 'article_revision_check'
    ) THEN
        ALTER TABLE mf_community.article
            ADD CONSTRAINT article_revision_check CHECK (revision >= 1);
    END IF;
END $article_chk$;

CREATE INDEX IF NOT EXISTS idx_article_pub_feed
    ON mf_community.article (published_at DESC NULLS LAST, created_at DESC)
    WHERE status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_article_tags_gin
    ON mf_community.article USING GIN (tags);

CREATE INDEX IF NOT EXISTS idx_article_series_order
    ON mf_community.article (series_id, series_position ASC NULLS LAST, published_at ASC NULLS LAST, created_at ASC)
    WHERE series_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_article_search_gin
    ON mf_community.article USING GIN (search_document);

CREATE UNIQUE INDEX IF NOT EXISTS uq_article_published_canonical_url
    ON mf_community.article (canonical_url)
    WHERE status = 'PUBLISHED' AND canonical_url IS NOT NULL;

CREATE OR REPLACE FUNCTION mf_community.update_article_search_document()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    NEW.search_document :=
        pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(NEW.title, '')), 'A')
        || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, pg_catalog.array_to_string(coalesce(NEW.tags, ARRAY[]::text[]), ' ')), 'B')
        || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(NEW.summary, '')), 'C')
        || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(NEW.body_markdown, '')), 'D');
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.update_article_search_document() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_article_search_document ON mf_community.article;
CREATE TRIGGER trg_article_search_document
    BEFORE INSERT OR UPDATE OF title, summary, tags, body_markdown ON mf_community.article
    FOR EACH ROW EXECUTE FUNCTION mf_community.update_article_search_document();

UPDATE mf_community.article
SET search_document =
    pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(title, '')), 'A')
    || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, pg_catalog.array_to_string(coalesce(tags, ARRAY[]::text[]), ' ')), 'B')
    || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(summary, '')), 'C')
    || pg_catalog.setweight(pg_catalog.to_tsvector('simple'::regconfig, coalesce(body_markdown, '')), 'D')
WHERE search_document IS NULL;

ALTER TABLE mf_community.article_context_note
    ADD COLUMN IF NOT EXISTS note_kind text NOT NULL DEFAULT 'CONTEXT',
    ADD COLUMN IF NOT EXISTS moderated_by uuid REFERENCES mf_identity.account(id),
    ADD COLUMN IF NOT EXISTS moderated_at timestamptz,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $cn_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.article_context_note'::regclass
          AND conname = 'article_context_note_kind_check'
    ) THEN
        ALTER TABLE mf_community.article_context_note
            ADD CONSTRAINT article_context_note_kind_check
            CHECK (note_kind IN ('CONTEXT', 'CORRECTION', 'SOURCE'));
    END IF;
END $cn_chk$;

-- ============================================================================
-- 3. SECURITY DEFINER Helpers (SET search_path = pg_catalog, REVOKE PUBLIC)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_community.is_article_org_space_member(
    p_org_id uuid,
    p_subcommunity_id uuid,
    p_account_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_account_id IS NOT NULL
       AND (
           p_org_id IS NULL
           OR EXISTS (
               SELECT 1 FROM mf_orgs.org_profile op
               WHERE op.id = p_org_id AND op.owner_id = p_account_id
           )
           OR EXISTS (
               SELECT 1 FROM mf_orgs.org_member om
               WHERE om.org_id = p_org_id AND om.account_id = p_account_id AND om.status = 'ACTIVE'
           )
       )
       AND (
           p_subcommunity_id IS NULL
           OR EXISTS (
               SELECT 1 FROM mf_community.subcommunity sc
               WHERE sc.id = p_subcommunity_id AND sc.owner_id = p_account_id
           )
           OR EXISTS (
               SELECT 1 FROM mf_community.subcommunity_member sm
               WHERE sm.subcommunity_id = p_subcommunity_id AND sm.account_id = p_account_id AND sm.status = 'ACTIVE'
           )
       );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_article_org_space_member(uuid, uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.is_accepted_coauthor(
    p_article_id uuid,
    p_account_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_article_id IS NOT NULL
       AND p_account_id IS NOT NULL
       AND EXISTS (
           SELECT 1 FROM mf_community.article_coauthor ac
           WHERE ac.article_id = p_article_id
             AND ac.coauthor_id = p_account_id
             AND ac.status = 'ACCEPTED'
       );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_accepted_coauthor(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_community.get_unlisted_article_by_slug(
    p_slug text,
    p_author_handle text DEFAULT NULL
) RETURNS SETOF mf_community.article
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_handle text := nullif(pg_catalog.ltrim(pg_catalog.lower(pg_catalog.btrim(coalesce(p_author_handle, ''))), '@'), '');
BEGIN
    IF p_slug IS NULL OR pg_catalog.btrim(p_slug) = '' THEN
        RETURN;
    END IF;

    IF v_handle IS NOT NULL THEN
        RETURN QUERY
        SELECT a.*
        FROM mf_community.article a
        JOIN mf_profile.handle_reservation h ON h.account_id = a.author_id
        WHERE a.slug = p_slug
          AND h.handle_canonical = v_handle
          AND (
              (
                  a.status IN ('PUBLISHED', 'UNLISTED')
                  AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, v_viewer))
              )
              OR (
                  v_viewer IS NOT NULL
                  AND (a.author_id = v_viewer OR mf_community.is_accepted_coauthor(a.id, v_viewer))
              )
          )
        ORDER BY
            CASE a.status WHEN 'PUBLISHED' THEN 0 WHEN 'UNLISTED' THEN 1 WHEN 'DRAFT' THEN 2 ELSE 3 END,
            a.published_at DESC NULLS LAST,
            a.created_at DESC,
            a.id ASC
        LIMIT 1;
        RETURN;
    END IF;

    RETURN QUERY
    SELECT a.*
    FROM mf_community.article a
    WHERE a.slug = p_slug
      AND (
          (
              a.status IN ('PUBLISHED', 'UNLISTED')
              AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, v_viewer))
          )
          OR (
              v_viewer IS NOT NULL
              AND (a.author_id = v_viewer OR mf_community.is_accepted_coauthor(a.id, v_viewer))
          )
      )
    ORDER BY
        CASE a.status WHEN 'PUBLISHED' THEN 0 WHEN 'UNLISTED' THEN 1 WHEN 'DRAFT' THEN 2 ELSE 3 END,
        a.published_at DESC NULLS LAST,
        a.created_at DESC,
        a.id ASC
    LIMIT 1;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.get_unlisted_article_by_slug(text, text) FROM PUBLIC;

-- ============================================================================
-- 4. Integrity & Authorization Triggers (Article, Coauthor, Context Note)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_community.guard_article_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_series record;
BEGIN
    IF NEW.organization_id IS NOT NULL OR NEW.subcommunity_id IS NOT NULL THEN
        IF NOT mf_community.is_article_org_space_member(NEW.organization_id, NEW.subcommunity_id, NEW.author_id) THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF NEW.series_id IS NOT NULL THEN
        SELECT s.author_id, s.organization_id, s.subcommunity_id
        INTO v_series
        FROM mf_community.article_series s
        WHERE s.id = NEW.series_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'SERIES_UNPERMITTED' USING ERRCODE = '42501';
        END IF;

        IF v_series.author_id IS DISTINCT FROM NEW.author_id THEN
            IF NOT (
                (v_series.organization_id IS NOT NULL OR v_series.subcommunity_id IS NOT NULL)
                AND (v_series.organization_id IS NULL OR NEW.organization_id = v_series.organization_id)
                AND (v_series.subcommunity_id IS NULL OR NEW.subcommunity_id = v_series.subcommunity_id)
                AND mf_community.is_article_org_space_member(v_series.organization_id, v_series.subcommunity_id, NEW.author_id)
            ) THEN
                RAISE EXCEPTION 'SERIES_UNPERMITTED' USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF (NEW.organization_id IS NOT NULL AND NEW.organization_id IS DISTINCT FROM OLD.organization_id)
           OR (NEW.subcommunity_id IS NOT NULL AND NEW.subcommunity_id IS DISTINCT FROM OLD.subcommunity_id) THEN
            IF EXISTS (
                SELECT 1
                FROM mf_community.article_coauthor ac
                WHERE ac.article_id = NEW.id
                  AND ac.status IN ('INVITED', 'ACCEPTED')
                  AND NOT mf_community.is_article_org_space_member(NEW.organization_id, NEW.subcommunity_id, ac.coauthor_id)
            ) THEN
                RAISE EXCEPTION 'COAUTHOR_NOT_MEMBER' USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_article_write() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_article_write ON mf_community.article;
CREATE TRIGGER trg_guard_article_write
    BEFORE INSERT OR UPDATE ON mf_community.article
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_article_write();

CREATE OR REPLACE FUNCTION mf_community.guard_article_coauthor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_article record;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.article_id IS DISTINCT FROM OLD.article_id
           OR NEW.coauthor_id IS DISTINCT FROM OLD.coauthor_id THEN
            RAISE EXCEPTION 'IMMUTABLE_COAUTHOR_KEY' USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT a.author_id, a.organization_id, a.subcommunity_id
    INTO v_article
    FROM mf_community.article a
    WHERE a.id = NEW.article_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ARTICLE_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF NEW.coauthor_id = v_article.author_id THEN
        RAISE EXCEPTION 'SELF_COAUTHOR_DENIED' USING ERRCODE = '23514';
    END IF;

    IF mf_community.is_author_blocked_for_viewer(v_article.author_id, NEW.coauthor_id) THEN
        RAISE EXCEPTION 'BLOCKED_USER' USING ERRCODE = '42501';
    END IF;

    IF v_article.organization_id IS NOT NULL OR v_article.subcommunity_id IS NOT NULL THEN
        IF TG_OP = 'INSERT' OR NEW.status IN ('INVITED', 'ACCEPTED') THEN
            IF NOT mf_community.is_article_org_space_member(v_article.organization_id, v_article.subcommunity_id, NEW.coauthor_id) THEN
                RAISE EXCEPTION 'COAUTHOR_NOT_MEMBER' USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_article_coauthor() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_article_coauthor ON mf_community.article_coauthor;
CREATE TRIGGER trg_guard_article_coauthor
    BEFORE INSERT OR UPDATE ON mf_community.article_coauthor
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_article_coauthor();

CREATE OR REPLACE FUNCTION mf_community.guard_article_context_note()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_article record;
    v_actor uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
BEGIN
    SELECT a.author_id, a.status
    INTO v_article
    FROM mf_community.article a
    WHERE a.id = NEW.article_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ARTICLE_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status IS DISTINCT FROM 'PROPOSED' THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
        IF v_article.status NOT IN ('PUBLISHED', 'UNLISTED') AND v_article.author_id IS DISTINCT FROM NEW.author_id THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
        IF mf_community.is_author_blocked_for_viewer(v_article.author_id, NEW.author_id) THEN
            RAISE EXCEPTION 'BLOCKED_USER' USING ERRCODE = '42501';
        END IF;
        NEW.moderated_by := NULL;
        NEW.moderated_at := NULL;
        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE'
    IF NEW.article_id IS DISTINCT FROM OLD.article_id
       OR NEW.author_id IS DISTINCT FROM OLD.author_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.status IN ('PUBLISHED', 'DISMISSED') THEN
        IF v_actor IS NULL THEN
            IF session_user IN ('mf_auth', 'mf_processor') THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        ELSIF v_actor IS DISTINCT FROM v_article.author_id THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;

        IF v_actor IS NOT NULL AND v_actor IS DISTINCT FROM OLD.author_id THEN
            IF NEW.note_text IS DISTINCT FROM OLD.note_text
               OR NEW.note_kind IS DISTINCT FROM OLD.note_kind THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        END IF;

        IF NEW.status IN ('PUBLISHED', 'DISMISSED') THEN
            NEW.moderated_by := coalesce(v_actor, v_article.author_id);
            NEW.moderated_at := pg_catalog.clock_timestamp();
        ELSE
            NEW.moderated_by := NULL;
            NEW.moderated_at := NULL;
        END IF;
    ELSE
        -- PROPOSED -> PROPOSED: only note author may edit note_text / note_kind
        IF v_actor IS NULL THEN
            IF session_user IN ('mf_auth', 'mf_processor') THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        ELSIF v_actor IS DISTINCT FROM OLD.author_id THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;

    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.guard_article_context_note() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_article_context_note ON mf_community.article_context_note;
CREATE TRIGGER trg_guard_article_context_note
    BEFORE INSERT OR UPDATE ON mf_community.article_context_note
    FOR EACH ROW EXECUTE FUNCTION mf_community.guard_article_context_note();

-- ============================================================================
-- 5. Complete RLS Policies (Article, Series, Coauthor, Context Note)
-- ============================================================================

DROP POLICY IF EXISTS article_read ON mf_community.article;
CREATE POLICY article_read ON mf_community.article FOR SELECT
    USING (
        status = 'PUBLISHED'
        OR author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_accepted_coauthor(id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS article_write ON mf_community.article;
CREATE POLICY article_write ON mf_community.article FOR ALL
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS article_series_read ON mf_community.article_series;
CREATE POLICY article_series_read ON mf_community.article_series FOR SELECT USING (true);

DROP POLICY IF EXISTS article_series_write ON mf_community.article_series;
CREATE POLICY article_series_write ON mf_community.article_series FOR ALL
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS coauthor_party ON mf_community.article_coauthor;
CREATE POLICY coauthor_party ON mf_community.article_coauthor FOR SELECT
    USING (
        coauthor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id
              AND (
                  a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
                  OR (a.status = 'PUBLISHED' AND mf_community.article_coauthor.status = 'ACCEPTED')
              )
        )
    );

DROP POLICY IF EXISTS coauthor_write ON mf_community.article_coauthor;
CREATE POLICY coauthor_write ON mf_community.article_coauthor FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id
              AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS coauthor_update ON mf_community.article_coauthor;
CREATE POLICY coauthor_update ON mf_community.article_coauthor FOR UPDATE
    USING (coauthor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (
        coauthor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND status IN ('ACCEPTED', 'DECLINED')
    );

DROP POLICY IF EXISTS coauthor_delete ON mf_community.article_coauthor;
CREATE POLICY coauthor_delete ON mf_community.article_coauthor FOR DELETE
    USING (
        coauthor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id
              AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS context_note_read ON mf_community.article_context_note;
CREATE POLICY context_note_read ON mf_community.article_context_note FOR SELECT
    USING (
        status = 'PUBLISHED'
        OR author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id
              AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS context_note_write ON mf_community.article_context_note;
CREATE POLICY context_note_write ON mf_community.article_context_note FOR INSERT
    WITH CHECK (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND status = 'PROPOSED'
    );

DROP POLICY IF EXISTS context_note_update ON mf_community.article_context_note;
CREATE POLICY context_note_update ON mf_community.article_context_note FOR UPDATE
    USING (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id
              AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    )
    WITH CHECK (
        (
            author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            AND status = 'PROPOSED'
        )
        OR EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id
              AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND status IN ('PROPOSED', 'PUBLISHED', 'DISMISSED')
        )
    );

DROP POLICY IF EXISTS context_note_delete ON mf_community.article_context_note;
CREATE POLICY context_note_delete ON mf_community.article_context_note FOR DELETE
    USING (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id
              AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

-- ============================================================================
-- 6. Realtime Hydration & NOTIFY Triggers (Preserving All 0050-0052 Branches)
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

DROP TRIGGER IF EXISTS trg_rt_article ON mf_community.article;
CREATE TRIGGER trg_rt_article
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.article
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_article_coauthor ON mf_community.article_coauthor;
CREATE TRIGGER trg_rt_article_coauthor
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.article_coauthor
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_article_context_note ON mf_community.article_context_note;
CREATE TRIGGER trg_rt_article_context_note
    AFTER INSERT OR UPDATE OR DELETE ON mf_community.article_context_note
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- ============================================================================
-- 7. Explicit Least-Privilege SQL GRANTs inside Migration
-- ============================================================================
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_community TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_community.article_series,
            mf_community.subcommunity,
            mf_community.subcommunity_member,
            mf_community.article_context_note,
            mf_community.article_coauthor,
            mf_community.article
        TO mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_community.is_article_org_space_member(uuid, uuid, uuid),
            mf_community.is_accepted_coauthor(uuid, uuid),
            mf_community.get_unlisted_article_by_slug(text, text)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_platform TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (54)
ON CONFLICT (version) DO NOTHING;

COMMIT;
