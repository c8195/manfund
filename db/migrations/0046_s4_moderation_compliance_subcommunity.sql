BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 45) THEN
        RAISE EXCEPTION 'Synthetic schema v45 required for Wave S4';
    END IF;
END
$guard$;

-- S4: Labelers (max 20 per user), muted words/tags, modlists, thread mutes, CustomFilter (clean-room)
CREATE TABLE IF NOT EXISTS mf_governance.labeler_subscription (
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    labeler_id uuid NOT NULL,
    labeler_name text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (account_id, labeler_id)
);

CREATE TABLE IF NOT EXISTS mf_governance.custom_filter (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    phrase text NOT NULL CHECK (char_length(btrim(phrase)) BETWEEN 1 AND 120),
    action text NOT NULL CHECK (action IN ('warn', 'blur', 'hide')),
    contexts text[] NOT NULL DEFAULT ARRAY['feed', 'search', 'notifications']::text[],
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_governance.mod_list (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 100),
    purpose text NOT NULL CHECK (purpose IN ('mute', 'block', 'curate')),
    member_account_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_governance.thread_mute (
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    root_post_id uuid NOT NULL,
    muted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (account_id, root_post_id)
);

-- S4: NotificationPolicy filtering + Web Push subscriptions (VAPID)
CREATE TABLE IF NOT EXISTS mf_hiring.notification_policy (
    account_id uuid PRIMARY KEY REFERENCES mf_identity.account(id),
    filter_not_following boolean NOT NULL DEFAULT false,
    filter_new_accounts boolean NOT NULL DEFAULT true,
    filter_bots boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_hiring.web_push_subscription (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    endpoint text NOT NULL UNIQUE CHECK (endpoint ~ '^https://'),
    p256dh text NOT NULL,
    auth_secret text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S4: Content flagging queue, account warning strikes, domain blocks, reversible ADR-018 holds
CREATE TABLE IF NOT EXISTS mf_governance.account_warning (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    issuer_id uuid NOT NULL REFERENCES mf_identity.account(id),
    severity text NOT NULL CHECK (severity IN ('NONE', 'FREEZE', 'LIMITED', 'TEMPORARY_HOLD')),
    reason text NOT NULL CHECK (char_length(btrim(reason)) >= 10),
    reversible boolean NOT NULL DEFAULT true CHECK (reversible = true),
    appealed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (account_id <> issuer_id)
);

CREATE TABLE IF NOT EXISTS mf_governance.domain_block (
    domain text PRIMARY KEY CHECK (domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
    severity text NOT NULL CHECK (severity IN ('silence', 'suspend')),
    reason text NOT NULL,
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_governance.compliance_export_job (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requested_by uuid NOT NULL REFERENCES mf_identity.account(id),
    scope text NOT NULL CHECK (scope IN ('account_archive', 'audit_csv', 'moderation_report')),
    status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'RUNNING', 'READY', 'EXPIRED', 'FAILED')),
    row_count integer,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz
);

-- S4: Subcommunity (Forem Subforem equivalent), signed outbound webhooks, gated Federation/FASP ports
CREATE TABLE IF NOT EXISTS mf_community.subcommunity (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,48}$'),
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 80),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    description text NOT NULL DEFAULT '',
    discoverable boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_platform.outbound_webhook (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    target_url text NOT NULL CHECK (target_url ~ '^https://'),
    event_types text[] NOT NULL CHECK (cardinality(event_types) >= 1),
    hmac_secret_sha256 bytea NOT NULL CHECK (octet_length(hmac_secret_sha256) = 32),
    enabled boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Federation & FASP stay strictly feature-flagged OFF by default (R06 media-withdrawal safety)
CREATE TABLE IF NOT EXISTS mf_platform.federation_gate (
    gate_key text PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false CHECK (enabled = false),
    reason text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO mf_platform.federation_gate (gate_key, enabled, reason) VALUES
    ('activitypub_s2s', false, 'Disabled pending R06 media-withdrawal safety & privacy sign-off'),
    ('fasp_external_provider', false, 'Disabled pending external provider review & DPA approval')
ON CONFLICT (gate_key) DO NOTHING;

-- Force RLS on all Wave S4 tables
DO $rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['labeler_subscription','custom_filter','mod_list','thread_mute','account_warning','domain_block','compliance_export_job'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_governance.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_governance.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_governance.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
    FOREACH tbl IN ARRAY ARRAY['notification_policy','web_push_subscription'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_hiring.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_hiring.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_hiring.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
    REVOKE ALL ON TABLE mf_community.subcommunity FROM PUBLIC;
    ALTER TABLE mf_community.subcommunity ENABLE ROW LEVEL SECURITY;
    ALTER TABLE mf_community.subcommunity FORCE ROW LEVEL SECURITY;
    FOREACH tbl IN ARRAY ARRAY['outbound_webhook','federation_gate'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_platform.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_platform.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_platform.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
END $rls$;

DROP POLICY IF EXISTS labeler_owner ON mf_governance.labeler_subscription;
CREATE POLICY labeler_owner ON mf_governance.labeler_subscription FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS filter_owner ON mf_governance.custom_filter;
CREATE POLICY filter_owner ON mf_governance.custom_filter FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS mod_list_owner ON mf_governance.mod_list;
CREATE POLICY mod_list_owner ON mf_governance.mod_list FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS thread_mute_owner ON mf_governance.thread_mute;
CREATE POLICY thread_mute_owner ON mf_governance.thread_mute FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS warn_subject ON mf_governance.account_warning;
CREATE POLICY warn_subject ON mf_governance.account_warning FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
           OR issuer_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS domain_block_read ON mf_governance.domain_block;
CREATE POLICY domain_block_read ON mf_governance.domain_block FOR SELECT USING (true);
DROP POLICY IF EXISTS compliance_owner ON mf_governance.compliance_export_job;
CREATE POLICY compliance_owner ON mf_governance.compliance_export_job FOR ALL
    USING (requested_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (requested_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS notif_pol_owner ON mf_hiring.notification_policy;
CREATE POLICY notif_pol_owner ON mf_hiring.notification_policy FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS web_push_owner ON mf_hiring.web_push_subscription;
CREATE POLICY web_push_owner ON mf_hiring.web_push_subscription FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS subcomm_read ON mf_community.subcommunity;
CREATE POLICY subcomm_read ON mf_community.subcommunity FOR SELECT USING (discoverable = true OR owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS webhook_owner ON mf_platform.outbound_webhook;
CREATE POLICY webhook_owner ON mf_platform.outbound_webhook FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS fed_gate_read ON mf_platform.federation_gate;
CREATE POLICY fed_gate_read ON mf_platform.federation_gate FOR SELECT USING (true);

INSERT INTO mf_meta.schema_version (version) VALUES (46)
ON CONFLICT (version) DO NOTHING;

COMMIT;
