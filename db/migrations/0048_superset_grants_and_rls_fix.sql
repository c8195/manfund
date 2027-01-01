BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 47) THEN
        RAISE EXCEPTION 'Synthetic schema v47 required for M0 superset grants & RLS fix';
    END IF;
END
$guard$;

-- 1. Fix 0043 passkey_chal_owner: never expose account_id IS NULL challenges to other callers
DROP POLICY IF EXISTS passkey_chal_owner ON mf_identity.passkey_challenge;
CREATE POLICY passkey_chal_owner ON mf_identity.passkey_challenge FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 2. Fix 0044 workspace_channel NULLS NOT DISTINCT unique slug, private invites, post RLS, burn_ephemeral_post
DO $ch_uq$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.workspace_channel'::regclass
          AND conname = 'workspace_channel_project_id_slug_key'
    ) THEN
        ALTER TABLE mf_community.workspace_channel DROP CONSTRAINT workspace_channel_project_id_slug_key;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_community.workspace_channel'::regclass
          AND conname = 'workspace_channel_project_slug_nnd_key'
    ) THEN
        ALTER TABLE mf_community.workspace_channel
            ADD CONSTRAINT workspace_channel_project_slug_nnd_key UNIQUE NULLS NOT DISTINCT (project_id, slug);
    END IF;
END $ch_uq$;

CREATE OR REPLACE FUNCTION mf_community.is_channel_admin(p_channel_id uuid, p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT EXISTS (
        SELECT 1 FROM mf_community.channel_member m
        WHERE m.channel_id = p_channel_id AND m.account_id = p_account_id AND m.role IN ('owner', 'admin')
    ) OR EXISTS (
        SELECT 1 FROM mf_community.workspace_channel wc
        WHERE wc.id = p_channel_id AND wc.creator_id = p_account_id
    );
$fn$;
REVOKE ALL ON FUNCTION mf_community.is_channel_admin(uuid, uuid) FROM PUBLIC;

DROP POLICY IF EXISTS ch_member_insert ON mf_community.channel_member;
CREATE POLICY ch_member_insert ON mf_community.channel_member FOR INSERT
    WITH CHECK (
        mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        OR (
            account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
            AND EXISTS (
                SELECT 1 FROM mf_community.workspace_channel wc
                WHERE wc.id = channel_id AND wc.channel_type = 'public'
            )
        )
    );

DROP POLICY IF EXISTS ch_member_delete ON mf_community.channel_member;
CREATE POLICY ch_member_delete ON mf_community.channel_member FOR DELETE
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS ch_post_insert ON mf_community.channel_post;
CREATE POLICY ch_post_insert ON mf_community.channel_post FOR INSERT
    WITH CHECK (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND mf_community.is_channel_member(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS ch_post_update ON mf_community.channel_post;
CREATE POLICY ch_post_update ON mf_community.channel_post FOR UPDATE
    USING (
        burned_at IS NULL
        AND (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
             OR mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid))
    )
    WITH CHECK (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS ch_post_delete ON mf_community.channel_post;
CREATE POLICY ch_post_delete ON mf_community.channel_post FOR DELETE
    USING (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_community.is_channel_admin(channel_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

CREATE OR REPLACE FUNCTION mf_community.burn_ephemeral_post(p_post_id uuid, p_actor_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_channel uuid;
BEGIN
    SELECT channel_id INTO v_channel FROM mf_community.channel_post
    WHERE id = p_post_id AND (is_ephemeral = true OR burn_on_read = true) AND burned_at IS NULL FOR UPDATE;
    IF v_channel IS NULL THEN RETURN false; END IF;
    IF NOT mf_community.is_channel_member(v_channel, p_actor_id) THEN
        RAISE EXCEPTION 'NOT_CHANNEL_MEMBER' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_community.channel_post SET body = '[BURNED]', burned_at = clock_timestamp() WHERE id = p_post_id;
    INSERT INTO mf_community.burn_audit_event (post_id, actor_id, action) VALUES (p_post_id, p_actor_id, 'BURNED');
    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.burn_ephemeral_post(uuid, uuid) FROM PUBLIC;

-- 3. Fix 0045 coauthor visibility + missing write RLS policies
DROP POLICY IF EXISTS coauthor_party ON mf_community.article_coauthor;
CREATE POLICY coauthor_party ON mf_community.article_coauthor FOR SELECT
    USING (
        coauthor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.article a
            WHERE a.id = article_id AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );
DROP POLICY IF EXISTS coauthor_write ON mf_community.article_coauthor;
CREATE POLICY coauthor_write ON mf_community.article_coauthor FOR INSERT
    WITH CHECK (EXISTS (
        SELECT 1 FROM mf_community.article a
        WHERE a.id = article_id AND a.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));
DROP POLICY IF EXISTS coauthor_update ON mf_community.article_coauthor;
CREATE POLICY coauthor_update ON mf_community.article_coauthor FOR UPDATE
    USING (coauthor_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS context_note_write ON mf_community.article_context_note;
CREATE POLICY context_note_write ON mf_community.article_context_note FOR INSERT
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS context_note_update ON mf_community.article_context_note;
CREATE POLICY context_note_update ON mf_community.article_context_note FOR UPDATE
    USING (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS quote_post_write ON mf_community.quote_post;
CREATE POLICY quote_post_write ON mf_community.quote_post FOR INSERT
    WITH CHECK (author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS quote_post_update ON mf_community.quote_post;
CREATE POLICY quote_post_update ON mf_community.quote_post FOR UPDATE
    USING (
        author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_community.feed_post fp
            WHERE fp.id = quoted_post_id AND fp.author_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS survey_tmpl_write ON mf_community.survey_template;
CREATE POLICY survey_tmpl_write ON mf_community.survey_template FOR ALL
    USING (creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS starter_pack_write ON mf_community.starter_pack;
CREATE POLICY starter_pack_write ON mf_community.starter_pack FOR ALL
    USING (creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (creator_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS collection_write ON mf_community.curated_collection;
CREATE POLICY collection_write ON mf_community.curated_collection FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 4. Fix 0046 max-20 labeler trigger, warning/domain_block write RLS, and ADR-010 -> R06 citation
CREATE OR REPLACE FUNCTION mf_governance.enforce_max_20_labelers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF (SELECT count(*) FROM mf_governance.labeler_subscription WHERE account_id = NEW.account_id) >= 20 THEN
        RAISE EXCEPTION 'MAX_LABELERS_EXCEEDED' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.enforce_max_20_labelers() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_max_20_labelers ON mf_governance.labeler_subscription;
CREATE TRIGGER trg_max_20_labelers
    BEFORE INSERT ON mf_governance.labeler_subscription
    FOR EACH ROW EXECUTE FUNCTION mf_governance.enforce_max_20_labelers();

DROP POLICY IF EXISTS warn_insert ON mf_governance.account_warning;
CREATE POLICY warn_insert ON mf_governance.account_warning FOR INSERT
    WITH CHECK (issuer_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid AND issuer_id <> account_id);

DROP POLICY IF EXISTS domain_block_write ON mf_governance.domain_block;
CREATE POLICY domain_block_write ON mf_governance.domain_block FOR ALL
    USING (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- Correct mis-cited ADR-010 (storage adapter) -> R06 (media-withdrawal safety)
UPDATE mf_platform.federation_gate
SET reason = 'Disabled pending R06 media-withdrawal safety & privacy sign-off'
WHERE gate_key = 'activitypub_s2s';

-- 5. Fix 0047 org_showcase_read owner draft access + missing write RLS
DROP POLICY IF EXISTS org_showcase_read ON mf_orgs.org_showcase_page;
CREATE POLICY org_showcase_read ON mf_orgs.org_showcase_page FOR SELECT
    USING (
        published = true
        OR mf_orgs.is_org_owner(org_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );
DROP POLICY IF EXISTS org_showcase_write ON mf_orgs.org_showcase_page;
CREATE POLICY org_showcase_write ON mf_orgs.org_showcase_page FOR ALL
    USING (mf_orgs.is_org_owner(org_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid))
    WITH CHECK (mf_orgs.is_org_owner(org_id, NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS podcast_ep_write ON mf_events.podcast_episode;
CREATE POLICY podcast_ep_write ON mf_events.podcast_episode FOR ALL
    USING (EXISTS (
        SELECT 1 FROM mf_events.podcast_show ps
        WHERE ps.id = show_id AND ps.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM mf_events.podcast_show ps
        WHERE ps.id = show_id AND ps.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

DROP POLICY IF EXISTS event_session_write ON mf_events.event_session;
CREATE POLICY event_session_write ON mf_events.event_session FOR ALL
    USING (EXISTS (
        SELECT 1 FROM mf_events.community_event ce
        WHERE ce.id = event_id AND ce.organizer_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM mf_events.community_event ce
        WHERE ce.id = event_id AND ce.organizer_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

-- 6. Explicit least-privilege SQL GRANTs inside migration (fixes fresh-init vs upgrading parity!)
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_identity, mf_profile, mf_community, mf_governance, mf_platform, mf_events, mf_orgs TO mf_auth;
        GRANT SELECT, INSERT, UPDATE ON
            mf_identity.webauthn_credential, mf_identity.passkey_challenge,
            mf_identity.age_assurance_state
        TO mf_auth;
        GRANT SELECT ON mf_identity.abac_policy TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_identity.is_ip_allowed(inet, text) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_identity.verify_pkce_s256(text, text) TO mf_auth;
        GRANT SELECT, INSERT, UPDATE ON mf_profile.verified_link TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_community.workspace_channel, mf_community.channel_member,
            mf_community.channel_post, mf_community.article,
            mf_community.article_coauthor, mf_community.article_context_note,
            mf_community.quote_post, mf_community.survey_template,
            mf_community.starter_pack, mf_community.curated_collection
        TO mf_auth;
        GRANT USAGE, SELECT ON SEQUENCE mf_community.channel_post_seq_seq TO mf_auth;
        GRANT SELECT, INSERT ON mf_community.burn_audit_event TO mf_auth;
        GRANT USAGE, SELECT ON SEQUENCE mf_community.burn_audit_event_id_seq TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_community.is_channel_member(uuid, uuid) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_community.is_channel_admin(uuid, uuid) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_community.burn_ephemeral_post(uuid, uuid) TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON mf_governance.custom_filter TO mf_auth;
        GRANT SELECT, INSERT, DELETE ON mf_governance.labeler_subscription TO mf_auth;
        GRANT SELECT ON mf_platform.federation_gate TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON mf_events.podcast_show, mf_events.podcast_episode, mf_events.event_session TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON mf_orgs.org_showcase_page TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_events.attempt_catalog_ingest(text) TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (48)
ON CONFLICT (version) DO NOTHING;

COMMIT;
