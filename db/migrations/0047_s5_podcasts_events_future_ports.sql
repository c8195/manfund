BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 46) THEN
        RAISE EXCEPTION 'Synthetic schema v46 required for Wave S5';
    END IF;
END
$guard$;

-- S5: Non-monetized Podcast RSS directories & episodes (clean-room Forem pattern)
CREATE TABLE IF NOT EXISTS mf_events.podcast_show (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,64}$'),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 140),
    feed_url text NOT NULL CHECK (feed_url ~ '^https://'),
    monetization_enabled boolean NOT NULL DEFAULT false CHECK (monetization_enabled = false),
    published boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_events.podcast_episode (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    show_id uuid NOT NULL REFERENCES mf_events.podcast_show(id) ON DELETE CASCADE,
    guid text NOT NULL,
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
    audio_url text NOT NULL CHECK (audio_url ~ '^https://'),
    duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds > 0),
    published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (show_id, guid)
);

-- S5: Hierarchical multi-session Events / Festival schedules
CREATE TABLE IF NOT EXISTS mf_events.event_session (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id uuid NOT NULL REFERENCES mf_events.community_event(id) ON DELETE CASCADE,
    parent_session_id uuid REFERENCES mf_events.event_session(id) ON DELETE SET NULL,
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 140),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    ticket_price_enabled boolean NOT NULL DEFAULT false CHECK (ticket_price_enabled = false),
    CHECK (ends_at > starts_at)
);

-- S5: Org showcase pages & consent-gated lead enquiry forms
CREATE TABLE IF NOT EXISTS mf_orgs.org_showcase_page (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES mf_orgs.org_profile(id) ON DELETE CASCADE,
    slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,64}$'),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
    body_markdown text NOT NULL DEFAULT '',
    published boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (org_id, slug)
);

CREATE TABLE IF NOT EXISTS mf_orgs.org_lead_submission (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES mf_orgs.org_profile(id) ON DELETE CASCADE,
    submitter_id uuid NOT NULL REFERENCES mf_identity.account(id),
    message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 10 AND 2000),
    contact_consent boolean NOT NULL CHECK (contact_consent = true),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S5: MF-076 hourly catalog ingest scaffolding (strictly blocked by licensed_source_gate.enabled=false)
CREATE TABLE IF NOT EXISTS mf_events.catalog_ingest_run (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_key text NOT NULL REFERENCES mf_events.licensed_source_gate(source_key),
    status text NOT NULL CHECK (status IN ('SKIPPED_LICENSE_DISABLED', 'DRY_RUN', 'BLOCKED')),
    rate_budget_remaining integer NOT NULL DEFAULT 0 CHECK (rate_budget_remaining >= 0),
    note text NOT NULL DEFAULT '',
    ran_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Force RLS on all Wave S5 tables
DO $rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['podcast_show','podcast_episode','event_session','catalog_ingest_run'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_events.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_events.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_events.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
    FOREACH tbl IN ARRAY ARRAY['org_showcase_page','org_lead_submission'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_orgs.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_orgs.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_orgs.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
END $rls$;

DROP POLICY IF EXISTS podcast_show_read ON mf_events.podcast_show;
CREATE POLICY podcast_show_read ON mf_events.podcast_show FOR SELECT
    USING (published = true OR owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS podcast_show_write ON mf_events.podcast_show;
CREATE POLICY podcast_show_write ON mf_events.podcast_show FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS podcast_ep_read ON mf_events.podcast_episode;
CREATE POLICY podcast_ep_read ON mf_events.podcast_episode FOR SELECT USING (true);
DROP POLICY IF EXISTS event_session_read ON mf_events.event_session;
CREATE POLICY event_session_read ON mf_events.event_session FOR SELECT USING (true);
DROP POLICY IF EXISTS catalog_ingest_read ON mf_events.catalog_ingest_run;
CREATE POLICY catalog_ingest_read ON mf_events.catalog_ingest_run FOR SELECT USING (true);
DROP POLICY IF EXISTS org_showcase_read ON mf_orgs.org_showcase_page;
CREATE POLICY org_showcase_read ON mf_orgs.org_showcase_page FOR SELECT USING (published = true);
DROP POLICY IF EXISTS org_lead_party ON mf_orgs.org_lead_submission;
CREATE POLICY org_lead_party ON mf_orgs.org_lead_submission FOR SELECT
    USING (submitter_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
           OR mf_orgs.is_org_owner(org_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));
DROP POLICY IF EXISTS org_lead_insert ON mf_orgs.org_lead_submission;
CREATE POLICY org_lead_insert ON mf_orgs.org_lead_submission FOR INSERT
    WITH CHECK (submitter_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- MF-076 fail-closed ingest trigger helper
CREATE OR REPLACE FUNCTION mf_events.attempt_catalog_ingest(p_source_key text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_enabled boolean;
BEGIN
    SELECT enabled INTO v_enabled FROM mf_events.licensed_source_gate WHERE source_key = p_source_key;
    IF coalesce(v_enabled, false) = false THEN
        INSERT INTO mf_events.catalog_ingest_run (source_key, status, rate_budget_remaining, note)
        VALUES (p_source_key, 'SKIPPED_LICENSE_DISABLED', 0, 'Commercial license gate disabled');
        RETURN 'SKIPPED_LICENSE_DISABLED';
    END IF;
    RAISE EXCEPTION 'LIVE_INGEST_NOT_AUTHORIZED' USING ERRCODE = '42501';
END $fn$;
REVOKE ALL ON FUNCTION mf_events.attempt_catalog_ingest(text) FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (47)
ON CONFLICT (version) DO NOTHING;

COMMIT;
