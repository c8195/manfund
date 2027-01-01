BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 44) THEN
        RAISE EXCEPTION 'Synthetic schema v44 required for Wave S3';
    END IF;
END
$guard$;

-- S3: Long-form articles, series, co-authors, context notes (clean-room Forem pattern)
CREATE TABLE IF NOT EXISTS mf_community.article_series (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL REFERENCES mf_identity.account(id),
    slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,80}$'),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
    description text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (author_id, slug)
);

CREATE TABLE IF NOT EXISTS mf_community.article (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL REFERENCES mf_identity.account(id),
    series_id uuid REFERENCES mf_community.article_series(id) ON DELETE SET NULL,
    slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,120}$'),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 180),
    summary text NOT NULL DEFAULT '',
    body_markdown text NOT NULL CHECK (char_length(body_markdown) BETWEEN 1 AND 100000),
    ai_disclosure_level text NOT NULL DEFAULT 'NONE'
        CHECK (ai_disclosure_level IN ('NONE', 'ASSISTED_EDITING', 'CO_GENERATED', 'FULL_GENERATED')),
    status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'UNLISTED', 'ARCHIVED')),
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (author_id, slug)
);

CREATE TABLE IF NOT EXISTS mf_community.article_coauthor (
    article_id uuid NOT NULL REFERENCES mf_community.article(id) ON DELETE CASCADE,
    coauthor_id uuid NOT NULL REFERENCES mf_identity.account(id),
    status text NOT NULL DEFAULT 'INVITED' CHECK (status IN ('INVITED', 'ACCEPTED', 'DECLINED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (article_id, coauthor_id)
);

CREATE TABLE IF NOT EXISTS mf_community.article_context_note (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id uuid NOT NULL REFERENCES mf_community.article(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES mf_identity.account(id),
    note_text text NOT NULL CHECK (char_length(btrim(note_text)) BETWEEN 10 AND 1000),
    status text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'PUBLISHED', 'DISMISSED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S3: Threads, threadgate/postgate, FEP-044f consent-respecting quote posts
CREATE TABLE IF NOT EXISTS mf_community.threadgate_policy (
    post_id uuid PRIMARY KEY REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    reply_scope text NOT NULL DEFAULT 'EVERYONE' CHECK (reply_scope IN ('EVERYONE', 'FOLLOWERS', 'MENTIONED', 'NONE')),
    allow_quotes boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.quote_post (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quoting_post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    quoted_post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES mf_identity.account(id),
    consent_status text NOT NULL DEFAULT 'APPROVED' CHECK (consent_status IN ('APPROVED', 'DETACHED_BY_AUTHOR', 'PENDING')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (quoting_post_id, quoted_post_id)
);

-- S3: Extended multi-format survey templates (ADR-012 non-financial)
CREATE TABLE IF NOT EXISTS mf_community.survey_template (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id uuid NOT NULL REFERENCES mf_identity.account(id),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 160),
    questions_json jsonb NOT NULL,
    is_financial_offering boolean NOT NULL DEFAULT false CHECK (is_financial_offering = false),
    closes_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.survey_response (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    survey_id uuid NOT NULL REFERENCES mf_community.survey_template(id) ON DELETE CASCADE,
    respondent_id uuid NOT NULL REFERENCES mf_identity.account(id),
    answers_json jsonb NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (survey_id, respondent_id)
);

-- S3: Starter packs, curated collections & tunable feed configs (ADR-009 FTS-first)
CREATE TABLE IF NOT EXISTS mf_community.starter_pack (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id uuid NOT NULL REFERENCES mf_identity.account(id),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,64}$'),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
    description text NOT NULL DEFAULT '',
    member_account_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.curated_collection (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 100),
    item_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
    visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted', 'private')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.feed_config (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
    chronological_only boolean NOT NULL DEFAULT true,
    weights_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    semantic_search_enabled boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S3: Media metadata (BlurHash, focal points, ALT-text, ADR-020 bounded preview), chunked upload sessions, SafeLink short links
CREATE TABLE IF NOT EXISTS mf_uploads.media_metadata (
    media_id uuid PRIMARY KEY REFERENCES mf_uploads.media_object(id) ON DELETE CASCADE,
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    alt_text text NOT NULL DEFAULT '' CHECK (char_length(alt_text) <= 2000),
    blurhash text CHECK (blurhash IS NULL OR char_length(blurhash) BETWEEN 6 AND 128),
    focal_x real NOT NULL DEFAULT 0.0 CHECK (focal_x BETWEEN -1.0 AND 1.0),
    focal_y real NOT NULL DEFAULT 0.0 CHECK (focal_y BETWEEN -1.0 AND 1.0),
    is_public_mass_video boolean NOT NULL DEFAULT false CHECK (is_public_mass_video = false),
    extracted_text text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_uploads.upload_session (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    filename text NOT NULL CHECK (char_length(btrim(filename)) BETWEEN 1 AND 255),
    mime_type text NOT NULL,
    total_bytes bigint NOT NULL CHECK (total_bytes > 0 AND total_bytes <= 52428800),
    received_bytes bigint NOT NULL DEFAULT 0 CHECK (received_bytes >= 0 AND received_bytes <= total_bytes),
    status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'COMPLETING', 'COMPLETED', 'ABORTED')),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_platform.short_link (
    slug text PRIMARY KEY CHECK (slug ~ '^[A-Za-z0-9_-]{4,32}$'),
    target_url text NOT NULL CHECK (target_url ~ '^https?://'),
    risk_level text NOT NULL DEFAULT 'SAFE' CHECK (risk_level IN ('SAFE', 'WARN')),
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Force RLS on all Wave S3 tables
DO $rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'article_series','article','article_coauthor','article_context_note',
        'threadgate_policy','quote_post','survey_template','survey_response',
        'starter_pack','curated_collection','feed_config'
    ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_community.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_community.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_community.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
    FOREACH tbl IN ARRAY ARRAY['media_metadata','upload_session'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_uploads.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_uploads.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_uploads.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
    REVOKE ALL ON TABLE mf_platform.short_link FROM PUBLIC;
    ALTER TABLE mf_platform.short_link ENABLE ROW LEVEL SECURITY;
    ALTER TABLE mf_platform.short_link FORCE ROW LEVEL SECURITY;
END $rls$;

DROP POLICY IF EXISTS article_series_read ON mf_community.article_series;
CREATE POLICY article_series_read ON mf_community.article_series FOR SELECT USING (true);
DROP POLICY IF EXISTS article_series_write ON mf_community.article_series;
CREATE POLICY article_series_write ON mf_community.article_series FOR ALL
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS article_read ON mf_community.article;
CREATE POLICY article_read ON mf_community.article FOR SELECT
    USING (status = 'PUBLISHED' OR author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS article_write ON mf_community.article;
CREATE POLICY article_write ON mf_community.article FOR ALL
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS coauthor_party ON mf_community.article_coauthor;
CREATE POLICY coauthor_party ON mf_community.article_coauthor FOR SELECT
    USING (coauthor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS context_note_read ON mf_community.article_context_note;
CREATE POLICY context_note_read ON mf_community.article_context_note FOR SELECT
    USING (status = 'PUBLISHED' OR author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS threadgate_read ON mf_community.threadgate_policy;
CREATE POLICY threadgate_read ON mf_community.threadgate_policy FOR SELECT USING (true);
DROP POLICY IF EXISTS threadgate_write ON mf_community.threadgate_policy;
CREATE POLICY threadgate_write ON mf_community.threadgate_policy FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS quote_post_read ON mf_community.quote_post;
CREATE POLICY quote_post_read ON mf_community.quote_post FOR SELECT
    USING (consent_status = 'APPROVED' OR author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS survey_tmpl_read ON mf_community.survey_template;
CREATE POLICY survey_tmpl_read ON mf_community.survey_template FOR SELECT USING (true);
DROP POLICY IF EXISTS survey_resp_self ON mf_community.survey_response;
CREATE POLICY survey_resp_self ON mf_community.survey_response FOR ALL
    USING (respondent_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (respondent_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS starter_pack_read ON mf_community.starter_pack;
CREATE POLICY starter_pack_read ON mf_community.starter_pack FOR SELECT USING (true);
DROP POLICY IF EXISTS collection_read ON mf_community.curated_collection;
CREATE POLICY collection_read ON mf_community.curated_collection FOR SELECT
    USING (visibility = 'public' OR owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS feed_config_owner ON mf_community.feed_config;
CREATE POLICY feed_config_owner ON mf_community.feed_config FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS media_meta_owner ON mf_uploads.media_metadata;
CREATE POLICY media_meta_owner ON mf_uploads.media_metadata FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS upload_sess_owner ON mf_uploads.upload_session;
CREATE POLICY upload_sess_owner ON mf_uploads.upload_session FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS short_link_read ON mf_platform.short_link;
CREATE POLICY short_link_read ON mf_platform.short_link FOR SELECT USING (true);
DROP POLICY IF EXISTS short_link_write ON mf_platform.short_link;
CREATE POLICY short_link_write ON mf_platform.short_link FOR INSERT
    WITH CHECK (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

INSERT INTO mf_meta.schema_version (version) VALUES (45)
ON CONFLICT (version) DO NOTHING;

COMMIT;
