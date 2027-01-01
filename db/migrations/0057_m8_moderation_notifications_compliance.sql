BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 56) THEN
        RAISE EXCEPTION 'Synthetic schema v56 required for Milestone M8 moderation, notifications & compliance';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Labelers (mf_governance.labeler_subscription, labeler_catalog)
-- ============================================================================

ALTER TABLE mf_governance.labeler_subscription
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

CREATE OR REPLACE FUNCTION mf_governance.enforce_max_20_labelers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(NEW.account_id::text, 99048)
    );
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

CREATE TABLE IF NOT EXISTS mf_governance.labeler_catalog (
    id uuid PRIMARY KEY,
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,64}$'),
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 100),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 400),
    default_action text NOT NULL DEFAULT 'warn' CHECK (default_action IN ('warn', 'blur', 'hide')),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON TABLE mf_governance.labeler_catalog FROM PUBLIC;
ALTER TABLE mf_governance.labeler_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_governance.labeler_catalog FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS labeler_catalog_read ON mf_governance.labeler_catalog;
CREATE POLICY labeler_catalog_read ON mf_governance.labeler_catalog FOR SELECT
    USING (true);

INSERT INTO mf_governance.labeler_catalog (id, slug, display_name, description, default_action, active)
VALUES
    ('91000000-0000-4000-8000-000000000001', 'spoilers-guard', 'Spoilers Guard', 'Flags unmasked plot spoilers and finale leaks in feed discussions.', 'blur', true),
    ('91000000-0000-4000-8000-000000000002', 'spam-shield', 'Spam Shield', 'Deterministic local detection for promotional spam and link farms.', 'hide', true),
    ('91000000-0000-4000-8000-000000000003', 'ai-disclosure-check', 'AI Disclosure Check', 'Highlights posts and articles missing clear AI assistance disclosures.', 'warn', true),
    ('91000000-0000-4000-8000-000000000004', 'crew-safety-watch', 'Crew Safety Watch', 'Surfaces set safety advisories, off-hours call warnings, and credit alerts.', 'warn', true)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 2. CustomFilter v2 (custom_filter, custom_filter_keyword, custom_filter_status)
-- ============================================================================

ALTER TABLE mf_governance.custom_filter
    DROP CONSTRAINT IF EXISTS custom_filter_phrase_check;
ALTER TABLE mf_governance.custom_filter
    ADD CONSTRAINT custom_filter_phrase_check CHECK (char_length(btrim(phrase)) BETWEEN 1 AND 256);

ALTER TABLE mf_governance.custom_filter
    ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

UPDATE mf_governance.custom_filter
SET title = pg_catalog.btrim(phrase)
WHERE pg_catalog.btrim(title) = '' AND pg_catalog.btrim(phrase) <> '';

DO $cf_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_governance.custom_filter'::regclass
          AND conname = 'custom_filter_title_check'
    ) THEN
        ALTER TABLE mf_governance.custom_filter
            ADD CONSTRAINT custom_filter_title_check
            CHECK (char_length(btrim(title)) BETWEEN 1 AND 256);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_governance.custom_filter'::regclass
          AND conname = 'custom_filter_contexts_check'
    ) THEN
        ALTER TABLE mf_governance.custom_filter
            ADD CONSTRAINT custom_filter_contexts_check
            CHECK (
                cardinality(contexts) >= 1
                AND contexts <@ ARRAY['home', 'notifications', 'public', 'thread', 'account', 'feed', 'search']::text[]
            );
    END IF;
END $cf_chk$;

CREATE OR REPLACE FUNCTION mf_governance.sync_custom_filter_title_phrase()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $fn$
BEGIN
    IF pg_catalog.btrim(coalesce(NEW.title, '')) = '' AND pg_catalog.btrim(coalesce(NEW.phrase, '')) <> '' THEN
        NEW.title := pg_catalog.btrim(NEW.phrase);
    END IF;
    IF pg_catalog.btrim(coalesce(NEW.phrase, '')) = '' AND pg_catalog.btrim(coalesce(NEW.title, '')) <> '' THEN
        NEW.phrase := pg_catalog.btrim(NEW.title);
    END IF;
    IF pg_catalog.char_length(pg_catalog.btrim(coalesce(NEW.title, ''))) NOT BETWEEN 1 AND 256 THEN
        RAISE EXCEPTION 'INVALID_FILTER_TITLE' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        NEW.updated_at := pg_catalog.clock_timestamp();
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.sync_custom_filter_title_phrase() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_custom_filter_title_phrase ON mf_governance.custom_filter;
CREATE TRIGGER trg_sync_custom_filter_title_phrase
    BEFORE INSERT OR UPDATE ON mf_governance.custom_filter
    FOR EACH ROW EXECUTE FUNCTION mf_governance.sync_custom_filter_title_phrase();

CREATE TABLE IF NOT EXISTS mf_governance.custom_filter_keyword (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    filter_id uuid NOT NULL REFERENCES mf_governance.custom_filter(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    keyword text NOT NULL CHECK (char_length(btrim(keyword)) BETWEEN 1 AND 512),
    whole_word boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (filter_id, keyword, whole_word)
);

CREATE INDEX IF NOT EXISTS idx_custom_filter_keyword_filter
    ON mf_governance.custom_filter_keyword (filter_id);

REVOKE ALL ON TABLE mf_governance.custom_filter_keyword FROM PUBLIC;
ALTER TABLE mf_governance.custom_filter_keyword ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_governance.custom_filter_keyword FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS custom_filter_keyword_owner ON mf_governance.custom_filter_keyword;
CREATE POLICY custom_filter_keyword_owner ON mf_governance.custom_filter_keyword FOR ALL
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_governance.custom_filter cf
            WHERE cf.id = filter_id AND cf.account_id = account_id
        )
    )
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_governance.custom_filter cf
            WHERE cf.id = filter_id AND cf.account_id = account_id
        )
    );

CREATE TABLE IF NOT EXISTS mf_governance.custom_filter_status (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    filter_id uuid NOT NULL REFERENCES mf_governance.custom_filter(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (filter_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_custom_filter_status_filter
    ON mf_governance.custom_filter_status (filter_id);

REVOKE ALL ON TABLE mf_governance.custom_filter_status FROM PUBLIC;
ALTER TABLE mf_governance.custom_filter_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_governance.custom_filter_status FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS custom_filter_status_owner ON mf_governance.custom_filter_status;
CREATE POLICY custom_filter_status_owner ON mf_governance.custom_filter_status FOR ALL
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_governance.custom_filter cf
            WHERE cf.id = filter_id AND cf.account_id = account_id
        )
    )
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_governance.custom_filter cf
            WHERE cf.id = filter_id AND cf.account_id = account_id
        )
        AND mf_community.is_feed_post_visible(post_id, account_id)
    );

-- ============================================================================
-- 3. NotificationPolicy v2, Inbox Constraints, Requests & RFC 8058 Tokens
-- ============================================================================

ALTER TABLE mf_hiring.notification_inbox
    ALTER COLUMN id SET DEFAULT gen_random_uuid();

ALTER TABLE mf_hiring.notification_inbox
    DROP CONSTRAINT IF EXISTS notification_inbox_event_type_check;
ALTER TABLE mf_hiring.notification_inbox
    ADD CONSTRAINT notification_inbox_event_type_check
    CHECK (event_type IN (
        'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
        'VAULT_SECURITY', 'SECURITY_ALERT',
        'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
        'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT'
    ));

ALTER TABLE mf_hiring.notification_inbox
    ADD COLUMN IF NOT EXISTS actor_id uuid REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS source_kind text NOT NULL DEFAULT 'HIRING';

DO $ni_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_hiring.notification_inbox'::regclass
          AND conname = 'notification_inbox_source_kind_check'
    ) THEN
        ALTER TABLE mf_hiring.notification_inbox
            ADD CONSTRAINT notification_inbox_source_kind_check
            CHECK (source_kind IN ('HIRING', 'SOCIAL', 'MODERATION', 'SYSTEM'));
    END IF;
END $ni_chk$;

ALTER TABLE mf_hiring.notification_preference
    DROP CONSTRAINT IF EXISTS notification_preference_event_type_check;
ALTER TABLE mf_hiring.notification_preference
    ADD CONSTRAINT notification_preference_event_type_check
    CHECK (event_type IN (
        'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
        'VAULT_SECURITY', 'SECURITY_ALERT',
        'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
        'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT'
    ));

ALTER TABLE mf_hiring.notification_policy
    ADD COLUMN IF NOT EXISTS for_not_following text NOT NULL DEFAULT 'accept',
    ADD COLUMN IF NOT EXISTS for_not_followers text NOT NULL DEFAULT 'accept',
    ADD COLUMN IF NOT EXISTS for_new_accounts text NOT NULL DEFAULT 'filter',
    ADD COLUMN IF NOT EXISTS for_private_mentions text NOT NULL DEFAULT 'filter',
    ADD COLUMN IF NOT EXISTS for_limited_accounts text NOT NULL DEFAULT 'filter',
    ADD COLUMN IF NOT EXISTS for_bots text NOT NULL DEFAULT 'accept';

DO $np_chk$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_hiring.notification_policy'::regclass AND conname = 'notification_policy_for_not_following_check') THEN
        ALTER TABLE mf_hiring.notification_policy ADD CONSTRAINT notification_policy_for_not_following_check CHECK (for_not_following IN ('accept', 'filter', 'drop'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_hiring.notification_policy'::regclass AND conname = 'notification_policy_for_not_followers_check') THEN
        ALTER TABLE mf_hiring.notification_policy ADD CONSTRAINT notification_policy_for_not_followers_check CHECK (for_not_followers IN ('accept', 'filter', 'drop'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_hiring.notification_policy'::regclass AND conname = 'notification_policy_for_new_accounts_check') THEN
        ALTER TABLE mf_hiring.notification_policy ADD CONSTRAINT notification_policy_for_new_accounts_check CHECK (for_new_accounts IN ('accept', 'filter', 'drop'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_hiring.notification_policy'::regclass AND conname = 'notification_policy_for_private_mentions_check') THEN
        ALTER TABLE mf_hiring.notification_policy ADD CONSTRAINT notification_policy_for_private_mentions_check CHECK (for_private_mentions IN ('accept', 'filter', 'drop'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_hiring.notification_policy'::regclass AND conname = 'notification_policy_for_limited_accounts_check') THEN
        ALTER TABLE mf_hiring.notification_policy ADD CONSTRAINT notification_policy_for_limited_accounts_check CHECK (for_limited_accounts IN ('accept', 'filter', 'drop'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_hiring.notification_policy'::regclass AND conname = 'notification_policy_for_bots_check') THEN
        ALTER TABLE mf_hiring.notification_policy ADD CONSTRAINT notification_policy_for_bots_check CHECK (for_bots IN ('accept', 'filter', 'drop'));
    END IF;
END $np_chk$;

CREATE OR REPLACE FUNCTION mf_hiring.sync_notification_policy_axes()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.for_not_following <> 'accept' THEN
            NEW.filter_not_following := true;
        ELSIF NEW.filter_not_following = true THEN
            NEW.for_not_following := 'filter';
        END IF;

        IF NEW.for_new_accounts = 'accept' AND NEW.filter_new_accounts = true THEN
            NEW.filter_new_accounts := false;
        ELSIF NEW.for_new_accounts = 'filter' AND NEW.filter_new_accounts = false THEN
            NEW.for_new_accounts := 'accept';
        ELSIF NEW.for_new_accounts = 'drop' THEN
            NEW.filter_new_accounts := true;
        END IF;

        IF NEW.for_bots <> 'accept' THEN
            NEW.filter_bots := true;
        ELSIF NEW.filter_bots = true THEN
            NEW.for_bots := 'filter';
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.for_not_following IS DISTINCT FROM OLD.for_not_following THEN
            NEW.filter_not_following := (NEW.for_not_following <> 'accept');
        ELSIF NEW.filter_not_following IS DISTINCT FROM OLD.filter_not_following THEN
            NEW.for_not_following := CASE WHEN NEW.filter_not_following THEN 'filter' ELSE 'accept' END;
        END IF;

        IF NEW.for_new_accounts IS DISTINCT FROM OLD.for_new_accounts THEN
            NEW.filter_new_accounts := (NEW.for_new_accounts <> 'accept');
        ELSIF NEW.filter_new_accounts IS DISTINCT FROM OLD.filter_new_accounts THEN
            NEW.for_new_accounts := CASE WHEN NEW.filter_new_accounts THEN 'filter' ELSE 'accept' END;
        END IF;

        IF NEW.for_bots IS DISTINCT FROM OLD.for_bots THEN
            NEW.filter_bots := (NEW.for_bots <> 'accept');
        ELSIF NEW.filter_bots IS DISTINCT FROM OLD.filter_bots THEN
            NEW.for_bots := CASE WHEN NEW.filter_bots THEN 'filter' ELSE 'accept' END;
        END IF;

        NEW.updated_at := pg_catalog.clock_timestamp();
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.sync_notification_policy_axes() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_sync_notification_policy_axes ON mf_hiring.notification_policy;
CREATE TRIGGER trg_sync_notification_policy_axes
    BEFORE INSERT OR UPDATE ON mf_hiring.notification_policy
    FOR EACH ROW EXECUTE FUNCTION mf_hiring.sync_notification_policy_axes();

CREATE TABLE IF NOT EXISTS mf_hiring.notification_request (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    sender_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    notifications_count integer NOT NULL DEFAULT 1 CHECK (notifications_count >= 1),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DISMISSED')),
    latest_event_type text NOT NULL DEFAULT 'SOCIAL_MENTION',
    latest_title text NOT NULL DEFAULT '',
    latest_summary text NOT NULL DEFAULT '',
    latest_resource_ref text NOT NULL DEFAULT '',
    buffered_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(buffered_items) = 'array'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (account_id, sender_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_request_account_status
    ON mf_hiring.notification_request (account_id, status, updated_at DESC);

REVOKE ALL ON TABLE mf_hiring.notification_request FROM PUBLIC;
ALTER TABLE mf_hiring.notification_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.notification_request FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_request_owner ON mf_hiring.notification_request;
CREATE POLICY notification_request_owner ON mf_hiring.notification_request FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS mf_hiring.email_unsubscribe_token (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    event_type text NOT NULL CHECK (event_type IN (
        'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
        'VAULT_SECURITY', 'SECURITY_ALERT',
        'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
        'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT'
    )),
    token_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(token_sha256) = 32),
    consumed_at timestamptz,
    expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '90 days'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON TABLE mf_hiring.email_unsubscribe_token FROM PUBLIC;
ALTER TABLE mf_hiring.email_unsubscribe_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.email_unsubscribe_token FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS email_unsubscribe_token_owner_read ON mf_hiring.email_unsubscribe_token;
CREATE POLICY email_unsubscribe_token_owner_read ON mf_hiring.email_unsubscribe_token FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION mf_hiring.issue_email_unsubscribe_token(
    p_account_id uuid,
    p_event_type text,
    p_token_sha256 bytea
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_id uuid;
    v_mandatory boolean;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_account_id IS NULL OR p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_UNSUBSCRIBE_TOKEN' USING ERRCODE = '22023';
    END IF;
    IF p_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING') THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;
    SELECT coalesce(np.mandatory, false) INTO v_mandatory
    FROM mf_hiring.notification_preference np
    WHERE np.account_id = p_account_id AND np.event_type = p_event_type;
    IF coalesce(v_mandatory, false) THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;

    INSERT INTO mf_hiring.email_unsubscribe_token (account_id, event_type, token_sha256)
    VALUES (p_account_id, p_event_type, p_token_sha256)
    RETURNING id INTO v_id;

    RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.issue_email_unsubscribe_token(uuid, text, bytea) FROM PUBLIC;

-- ============================================================================
-- 4. Web Push Subscriptions & Delivery Queue + RFC 8058 Unsubscribe
-- ============================================================================

ALTER TABLE mf_hiring.web_push_subscription
    DROP CONSTRAINT IF EXISTS web_push_subscription_endpoint_check;
ALTER TABLE mf_hiring.web_push_subscription
    ADD CONSTRAINT web_push_subscription_endpoint_check
    CHECK (endpoint ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');

ALTER TABLE mf_hiring.web_push_subscription
    ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS user_agent text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS unsubscribe_token_sha256 bytea UNIQUE,
    ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz,
    ADD COLUMN IF NOT EXISTS failure_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_pushed_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_error text,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $wps_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_hiring.web_push_subscription'::regclass
          AND conname = 'web_push_subscription_unsub_sha_check'
    ) THEN
        ALTER TABLE mf_hiring.web_push_subscription
            ADD CONSTRAINT web_push_subscription_unsub_sha_check
            CHECK (unsubscribe_token_sha256 IS NULL OR octet_length(unsubscribe_token_sha256) = 32);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_hiring.web_push_subscription'::regclass
          AND conname = 'web_push_subscription_failure_count_check'
    ) THEN
        ALTER TABLE mf_hiring.web_push_subscription
            ADD CONSTRAINT web_push_subscription_failure_count_check
            CHECK (failure_count >= 0);
    END IF;
END $wps_chk$;

CREATE TABLE IF NOT EXISTS mf_hiring.web_push_delivery (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    subscription_id uuid NOT NULL REFERENCES mf_hiring.web_push_subscription(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
    body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 500),
    target_path text NOT NULL DEFAULT '/settings/notifications' CHECK (char_length(target_path) <= 300),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DISCARDED')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_retry_at timestamptz,
    lease_until timestamptz,
    last_status_code integer,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_web_push_delivery_pending
    ON mf_hiring.web_push_delivery (status, next_retry_at, created_at)
    WHERE status IN ('PENDING', 'PROCESSING');

REVOKE ALL ON TABLE mf_hiring.web_push_delivery FROM PUBLIC;
ALTER TABLE mf_hiring.web_push_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.web_push_delivery FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS web_push_delivery_owner_select ON mf_hiring.web_push_delivery;
CREATE POLICY web_push_delivery_owner_select ON mf_hiring.web_push_delivery FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS web_push_delivery_owner_insert ON mf_hiring.web_push_delivery;
CREATE POLICY web_push_delivery_owner_insert ON mf_hiring.web_push_delivery FOR INSERT
    WITH CHECK (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_hiring.web_push_subscription s
            WHERE s.id = subscription_id AND s.account_id = account_id
        )
    );

CREATE OR REPLACE FUNCTION mf_hiring.deliver_policy_notification(
    p_recipient_id uuid,
    p_actor_id uuid,
    p_event_type text,
    p_source_kind text,
    p_title text,
    p_summary text,
    p_resource_ref text,
    p_idempotency_key text,
    p_is_private_mention boolean DEFAULT false,
    p_is_bot boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_is_gov boolean := false;
    v_mandatory boolean;
    v_source_kind text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_source_kind, 'HIRING')));
    v_event_type text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_event_type, '')));
    v_title text := pg_catalog.left(pg_catalog.btrim(coalesce(p_title, '')), 160);
    v_summary text := pg_catalog.left(coalesce(p_summary, ''), 400);
    v_resource_ref text := pg_catalog.left(coalesce(p_resource_ref, ''), 300);
    v_idem text := pg_catalog.btrim(coalesce(p_idempotency_key, ''));
    v_pol mf_hiring.notification_policy;
    v_for_not_following text := 'accept';
    v_for_not_followers text := 'accept';
    v_for_new_accounts text := 'filter';
    v_for_private_mentions text := 'filter';
    v_for_limited_accounts text := 'filter';
    v_for_bots text := 'accept';
    v_actor_created timestamptz;
    v_is_limited boolean := false;
    v_drop_reason text := NULL;
    v_filter_reason text := NULL;
    v_req_id uuid;
    v_item jsonb;
    v_pref_in_app boolean;
    v_inbox_id uuid;
    v_push_count integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL OR NOT EXISTS (
        SELECT 1 FROM mf_identity.account a WHERE a.id = v_caller AND a.lifecycle_status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_recipient_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM mf_identity.account a WHERE a.id = p_recipient_id AND a.lifecycle_status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'RECIPIENT_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_event_type NOT IN (
        'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
        'VAULT_SECURITY', 'SECURITY_ALERT',
        'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
        'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT'
    ) THEN
        RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
    END IF;
    IF v_source_kind NOT IN ('HIRING', 'SOCIAL', 'MODERATION', 'SYSTEM') THEN
        RAISE EXCEPTION 'INVALID_SOURCE_KIND' USING ERRCODE = '22023';
    END IF;
    IF v_title = '' THEN
        RAISE EXCEPTION 'INVALID_TITLE' USING ERRCODE = '22023';
    END IF;
    IF v_idem = '' OR pg_catalog.char_length(v_idem) > 200 THEN
        RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY' USING ERRCODE = '22023';
    END IF;

    v_is_gov := mf_identity.is_governance_operator(v_caller);
    v_mandatory := v_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING');

    IF p_actor_id IS DISTINCT FROM v_caller AND NOT v_is_gov THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF (v_mandatory OR v_source_kind = 'MODERATION')
       AND NOT v_is_gov
       AND NOT (v_event_type = 'SECURITY_ALERT' AND p_recipient_id = v_caller) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    -- Safety block & ModList block/mute suppression for non-mandatory events
    IF NOT v_mandatory AND p_actor_id IS NOT NULL AND p_actor_id <> p_recipient_id THEN
        IF EXISTS (
            SELECT 1 FROM mf_profile.safety_block b
            WHERE (b.blocker_id = p_recipient_id AND b.blocked_id = p_actor_id)
               OR (b.blocked_id = p_recipient_id AND b.blocker_id = p_actor_id)
        ) OR EXISTS (
            SELECT 1 FROM mf_governance.mod_list ml
            WHERE ml.owner_id = p_recipient_id
              AND ml.purpose IN ('block', 'mute')
              AND p_actor_id = ANY(ml.member_account_ids)
        ) THEN
            RETURN pg_catalog.jsonb_build_object(
                'route', 'drop',
                'delivered', false,
                'reason', 'BLOCKED_OR_MUTED'
            );
        END IF;
    END IF;

    -- 6-Axis Policy Evaluation (mandatory events bypass policy and always deliver to inbox)
    IF NOT v_mandatory THEN
        SELECT * INTO v_pol
        FROM mf_hiring.notification_policy np
        WHERE np.account_id = p_recipient_id;

        IF FOUND THEN
            v_for_not_following := v_pol.for_not_following;
            v_for_not_followers := v_pol.for_not_followers;
            v_for_new_accounts := v_pol.for_new_accounts;
            v_for_private_mentions := v_pol.for_private_mentions;
            v_for_limited_accounts := v_pol.for_limited_accounts;
            v_for_bots := v_pol.for_bots;
        END IF;

        IF p_actor_id IS NOT NULL AND p_actor_id <> p_recipient_id THEN
            IF NOT EXISTS (
                SELECT 1 FROM mf_community.follow_edge fe
                WHERE fe.follower_id = p_recipient_id AND fe.target_id = p_actor_id
            ) THEN
                IF v_for_not_following = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'NOT_FOLLOWING');
                ELSIF v_for_not_following = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'NOT_FOLLOWING');
                END IF;
            END IF;

            IF NOT EXISTS (
                SELECT 1 FROM mf_community.follow_edge fe
                WHERE fe.follower_id = p_actor_id AND fe.target_id = p_recipient_id
            ) THEN
                IF v_for_not_followers = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'NOT_FOLLOWER');
                ELSIF v_for_not_followers = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'NOT_FOLLOWER');
                END IF;
            END IF;
        END IF;

        IF p_actor_id IS NOT NULL THEN
            SELECT a.created_at INTO v_actor_created
            FROM mf_identity.account a
            WHERE a.id = p_actor_id;

            IF v_actor_created IS NOT NULL AND v_actor_created > pg_catalog.clock_timestamp() - interval '7 days' THEN
                IF v_for_new_accounts = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'NEW_ACCOUNT');
                ELSIF v_for_new_accounts = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'NEW_ACCOUNT');
                END IF;
            END IF;

            SELECT EXISTS (
                SELECT 1 FROM mf_governance.account_warning aw
                WHERE aw.account_id = p_actor_id
                  AND aw.status IN ('ACTIVE', 'APPEALED')
                  AND (aw.expires_at IS NULL OR aw.expires_at > pg_catalog.clock_timestamp())
                  AND aw.severity IN ('FREEZE', 'LIMITED', 'TEMPORARY_HOLD')
            ) INTO v_is_limited;

            IF v_is_limited THEN
                IF v_for_limited_accounts = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'LIMITED_ACCOUNT');
                ELSIF v_for_limited_accounts = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'LIMITED_ACCOUNT');
                END IF;
            END IF;
        END IF;

        IF coalesce(p_is_private_mention, false) THEN
            IF v_for_private_mentions = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'PRIVATE_MENTION');
            ELSIF v_for_private_mentions = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'PRIVATE_MENTION');
            END IF;
        END IF;

        IF coalesce(p_is_bot, false) THEN
            IF v_for_bots = 'drop' THEN v_drop_reason := coalesce(v_drop_reason, 'BOT_ACCOUNT');
            ELSIF v_for_bots = 'filter' THEN v_filter_reason := coalesce(v_filter_reason, 'BOT_ACCOUNT');
            END IF;
        END IF;

        IF v_drop_reason IS NOT NULL THEN
            RETURN pg_catalog.jsonb_build_object(
                'route', 'drop',
                'delivered', false,
                'reason', v_drop_reason
            );
        END IF;

        IF v_filter_reason IS NOT NULL AND p_actor_id IS NOT NULL THEN
            v_item := pg_catalog.jsonb_build_object(
                'eventType', v_event_type,
                'actorId', p_actor_id,
                'sourceKind', v_source_kind,
                'title', v_title,
                'summary', v_summary,
                'resourceRef', v_resource_ref,
                'idempotencyKey', v_idem,
                'createdAt', pg_catalog.clock_timestamp()
            );

            INSERT INTO mf_hiring.notification_request (
                account_id, sender_id, notifications_count, status,
                latest_event_type, latest_title, latest_summary, latest_resource_ref,
                buffered_items
            ) VALUES (
                p_recipient_id, p_actor_id, 1, 'PENDING',
                v_event_type, v_title, v_summary, v_resource_ref,
                pg_catalog.jsonb_build_array(v_item)
            )
            ON CONFLICT (account_id, sender_id) DO UPDATE
            SET notifications_count = CASE
                    WHEN mf_hiring.notification_request.status = 'PENDING'
                        THEN mf_hiring.notification_request.notifications_count + 1
                    ELSE 1
                END,
                status = 'PENDING',
                latest_event_type = EXCLUDED.latest_event_type,
                latest_title = EXCLUDED.latest_title,
                latest_summary = EXCLUDED.latest_summary,
                latest_resource_ref = EXCLUDED.latest_resource_ref,
                buffered_items = (
                    SELECT coalesce(pg_catalog.jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
                    FROM (
                        SELECT elem, ord
                        FROM pg_catalog.jsonb_array_elements(
                            CASE
                                WHEN mf_hiring.notification_request.status = 'PENDING'
                                    THEN mf_hiring.notification_request.buffered_items || pg_catalog.jsonb_build_array(v_item)
                                ELSE pg_catalog.jsonb_build_array(v_item)
                            END
                        ) WITH ORDINALITY AS t(elem, ord)
                        ORDER BY ord DESC
                        LIMIT 50
                    ) sub
                ),
                updated_at = pg_catalog.clock_timestamp()
            RETURNING id INTO v_req_id;

            RETURN pg_catalog.jsonb_build_object(
                'route', 'requests',
                'delivered', false,
                'requestId', v_req_id,
                'reason', v_filter_reason
            );
        END IF;

        SELECT np.in_app INTO v_pref_in_app
        FROM mf_hiring.notification_preference np
        WHERE np.account_id = p_recipient_id AND np.event_type = v_event_type;

        IF v_pref_in_app IS FALSE THEN
            RETURN pg_catalog.jsonb_build_object(
                'route', 'drop',
                'delivered', false,
                'reason', 'PREFERENCE_MUTED'
            );
        END IF;
    END IF;

    INSERT INTO mf_hiring.notification_inbox (
        recipient_id, actor_id, source_kind, event_type, title, summary, resource_ref, idempotency_key
    ) VALUES (
        p_recipient_id, p_actor_id, v_source_kind, v_event_type, v_title, v_summary, v_resource_ref, v_idem
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_inbox_id;

    IF v_inbox_id IS NOT NULL THEN
        WITH enq AS (
            INSERT INTO mf_hiring.web_push_delivery (
                subscription_id, account_id, title, body, target_path
            )
            SELECT s.id, p_recipient_id, v_title, v_summary,
                   CASE
                       WHEN v_resource_ref LIKE '/%' THEN pg_catalog.left(v_resource_ref, 300)
                       ELSE '/settings/notifications'
                   END
            FROM mf_hiring.web_push_subscription s
            WHERE s.account_id = p_recipient_id
              AND s.enabled = true
            RETURNING id
        )
        SELECT count(*)::integer INTO v_push_count FROM enq;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'route', 'inbox',
        'delivered', true,
        'notificationId', v_inbox_id,
        'deduplicated', (v_inbox_id IS NULL),
        'webPushQueued', v_push_count
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.deliver_policy_notification(uuid, uuid, text, text, text, text, text, text, boolean, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.accept_notification_request(p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_req mf_hiring.notification_request;
    v_item jsonb;
    v_flushed integer := 0;
    v_ins uuid;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_request_id IS NULL THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_req
    FROM mf_hiring.notification_request nr
    WHERE nr.id = p_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_req.account_id IS DISTINCT FROM v_caller THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_hiring.notification_request
    SET status = 'ACCEPTED',
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_request_id;

    FOR v_item IN SELECT elem FROM pg_catalog.jsonb_array_elements(coalesce(v_req.buffered_items, '[]'::jsonb)) AS elem LOOP
        v_ins := NULL;
        INSERT INTO mf_hiring.notification_inbox (
            recipient_id, actor_id, source_kind, event_type, title, summary, resource_ref, idempotency_key
        ) VALUES (
            v_req.account_id,
            coalesce(nullif(v_item->>'actorId', '')::uuid, v_req.sender_id),
            coalesce(nullif(v_item->>'sourceKind', ''), 'SOCIAL'),
            coalesce(nullif(v_item->>'eventType', ''), v_req.latest_event_type),
            pg_catalog.left(coalesce(nullif(v_item->>'title', ''), v_req.latest_title, 'Notification'), 160),
            pg_catalog.left(coalesce(v_item->>'summary', v_req.latest_summary, ''), 400),
            pg_catalog.left(coalesce(v_item->>'resourceRef', v_req.latest_resource_ref, ''), 300),
            coalesce(nullif(v_item->>'idempotencyKey', ''), 'req-accept:' || p_request_id::text || ':' || v_flushed::text)
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id INTO v_ins;

        IF v_ins IS NOT NULL THEN
            v_flushed := v_flushed + 1;
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'id', p_request_id,
        'status', 'ACCEPTED',
        'flushedCount', v_flushed
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.accept_notification_request(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.dismiss_notification_request(p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_caller uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_req mf_hiring.notification_request;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_request_id IS NULL THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_req
    FROM mf_hiring.notification_request nr
    WHERE nr.id = p_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOTIFICATION_REQUEST_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_req.account_id IS DISTINCT FROM v_caller THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_hiring.notification_request
    SET status = 'DISMISSED',
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_request_id;

    RETURN pg_catalog.jsonb_build_object(
        'id', p_request_id,
        'status', 'DISMISSED'
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.dismiss_notification_request(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.claim_next_web_push()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_row record;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT d.id, d.subscription_id, d.account_id, d.title, d.body, d.target_path, d.attempts,
           s.endpoint, s.p256dh, s.auth_secret
    INTO v_row
    FROM mf_hiring.web_push_delivery d
    JOIN mf_hiring.web_push_subscription s ON s.id = d.subscription_id
    JOIN mf_identity.account a ON a.id = d.account_id
    WHERE (
            d.status = 'PENDING'
            OR (d.status = 'PROCESSING' AND d.lease_until IS NOT NULL AND d.lease_until < pg_catalog.clock_timestamp())
          )
      AND (d.next_retry_at IS NULL OR d.next_retry_at <= pg_catalog.clock_timestamp())
      AND d.attempts < 5
      AND s.enabled = true
      AND a.lifecycle_status = 'ACTIVE'
    ORDER BY d.created_at ASC
    LIMIT 1
    FOR UPDATE OF d SKIP LOCKED;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE mf_hiring.web_push_delivery
    SET status = 'PROCESSING',
        lease_until = pg_catalog.clock_timestamp() + interval '30 seconds'
    WHERE id = v_row.id;

    RETURN pg_catalog.jsonb_build_object(
        'deliveryId', v_row.id,
        'subscriptionId', v_row.subscription_id,
        'accountId', v_row.account_id,
        'endpoint', v_row.endpoint,
        'p256dh', v_row.p256dh,
        'authSecret', v_row.auth_secret,
        'title', v_row.title,
        'body', v_row.body,
        'targetPath', v_row.target_path,
        'attempts', v_row.attempts
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.claim_next_web_push() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.complete_web_push(
    p_delivery_id uuid,
    p_outcome text,
    p_status_code integer DEFAULT NULL,
    p_error text DEFAULT NULL,
    p_retry_after_seconds integer DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_del mf_hiring.web_push_delivery;
    v_outcome text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_outcome, '')));
    v_attempts integer;
    v_next_retry timestamptz;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_delivery_id IS NULL THEN
        RETURN false;
    END IF;

    SELECT * INTO v_del
    FROM mf_hiring.web_push_delivery d
    WHERE d.id = p_delivery_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    v_attempts := v_del.attempts + 1;

    IF v_outcome = 'SENT' THEN
        UPDATE mf_hiring.web_push_delivery
        SET status = 'SENT',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = NULL,
            lease_until = NULL,
            next_retry_at = NULL,
            sent_at = pg_catalog.clock_timestamp()
        WHERE id = p_delivery_id;

        UPDATE mf_hiring.web_push_subscription
        SET last_pushed_at = pg_catalog.clock_timestamp(),
            failure_count = 0,
            last_error = NULL,
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    ELSIF v_outcome = 'GONE' OR p_status_code IN (404, 410) THEN
        UPDATE mf_hiring.web_push_delivery
        SET status = 'DISCARDED',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = pg_catalog.left(coalesce(p_error, 'SUBSCRIPTION_GONE'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;

        UPDATE mf_hiring.web_push_subscription
        SET enabled = false,
            unsubscribed_at = coalesce(unsubscribed_at, pg_catalog.clock_timestamp()),
            failure_count = failure_count + 1,
            last_error = pg_catalog.left(coalesce(p_error, 'SUBSCRIPTION_GONE'), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    ELSIF v_outcome = 'RETRY' AND v_attempts < 5 THEN
        v_next_retry := pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => greatest(1, least(coalesce(p_retry_after_seconds, 60), 3600)));
        UPDATE mf_hiring.web_push_delivery
        SET status = 'PENDING',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = pg_catalog.left(coalesce(p_error, 'TRANSIENT_ERROR'), 300),
            lease_until = NULL,
            next_retry_at = v_next_retry
        WHERE id = p_delivery_id;

        UPDATE mf_hiring.web_push_subscription
        SET failure_count = failure_count + 1,
            last_error = pg_catalog.left(coalesce(p_error, 'TRANSIENT_ERROR'), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    ELSE
        UPDATE mf_hiring.web_push_delivery
        SET status = 'FAILED',
            attempts = v_attempts,
            last_status_code = p_status_code,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;

        UPDATE mf_hiring.web_push_subscription
        SET failure_count = failure_count + 1,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_del.subscription_id;
    END IF;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.complete_web_push(uuid, text, integer, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.unsubscribe_rfc8058(p_token_sha256 bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_push mf_hiring.web_push_subscription;
    v_tok mf_hiring.email_unsubscribe_token;
    v_mandatory boolean := false;
    v_already boolean := false;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_UNSUBSCRIBE_TOKEN' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_push
    FROM mf_hiring.web_push_subscription wps
    WHERE wps.unsubscribe_token_sha256 = p_token_sha256
    FOR UPDATE;

    IF FOUND THEN
        UPDATE mf_hiring.web_push_subscription
        SET enabled = false,
            unsubscribed_at = coalesce(unsubscribed_at, pg_catalog.clock_timestamp()),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_push.id;

        RETURN pg_catalog.jsonb_build_object(
            'ok', true,
            'kind', 'web_push',
            'subscriptionId', v_push.id,
            'accountId', v_push.account_id
        );
    END IF;

    SELECT * INTO v_tok
    FROM mf_hiring.email_unsubscribe_token eut
    WHERE eut.token_sha256 = p_token_sha256
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_UNSUBSCRIBE_TOKEN' USING ERRCODE = 'P0001';
    END IF;

    IF v_tok.consumed_at IS NULL AND v_tok.expires_at <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'UNSUBSCRIBE_TOKEN_EXPIRED' USING ERRCODE = '22023';
    END IF;

    IF v_tok.event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING') THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(np.mandatory, false) INTO v_mandatory
    FROM mf_hiring.notification_preference np
    WHERE np.account_id = v_tok.account_id AND np.event_type = v_tok.event_type;

    IF coalesce(v_mandatory, false) THEN
        RAISE EXCEPTION 'MANDATORY_NOTIFICATION_LOCKED' USING ERRCODE = '42501';
    END IF;

    v_already := (v_tok.consumed_at IS NOT NULL);

    IF NOT v_already THEN
        UPDATE mf_hiring.email_unsubscribe_token
        SET consumed_at = pg_catalog.clock_timestamp()
        WHERE id = v_tok.id;
    END IF;

    INSERT INTO mf_hiring.notification_preference (account_id, event_type, in_app, email, mandatory, updated_at)
    VALUES (v_tok.account_id, v_tok.event_type, true, false, false, pg_catalog.clock_timestamp())
    ON CONFLICT (account_id, event_type) DO UPDATE
    SET email = false,
        updated_at = pg_catalog.clock_timestamp()
    WHERE NOT mf_hiring.notification_preference.mandatory;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'kind', 'email',
        'accountId', v_tok.account_id,
        'eventType', v_tok.event_type,
        'alreadyConsumed', v_already
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.unsubscribe_rfc8058(bytea) FROM PUBLIC;

-- ============================================================================
-- 5. Content Flagging Queue (mf_governance.content_flag)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_governance.content_flag (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type text NOT NULL CHECK (target_type IN ('POST', 'ARTICLE', 'COMMENT', 'PROFILE', 'CHANNEL_POST')),
    target_id uuid NOT NULL,
    reporter_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    reason text NOT NULL CHECK (reason IN ('SPAM', 'HARASSMENT', 'IMPERSONATION', 'SENSITIVE_MEDIA', 'OFF_TOPIC', 'MISINFORMATION', 'SAFETY_CONCERN', 'OTHER')),
    comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ASSIGNED', 'REMOVED', 'RETAINED', 'DISMISSED')),
    assigned_reviewer_id uuid REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    decided_by uuid REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    decision_note text NOT NULL DEFAULT '' CHECK (char_length(decision_note) <= 1000),
    classifier_label text,
    classifier_score numeric(4, 3) CHECK (classifier_score IS NULL OR (classifier_score >= 0 AND classifier_score <= 1)),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    decided_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_content_flag_status_created
    ON mf_governance.content_flag (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_content_flag_reporter
    ON mf_governance.content_flag (reporter_id, created_at DESC);

REVOKE ALL ON TABLE mf_governance.content_flag FROM PUBLIC;
ALTER TABLE mf_governance.content_flag ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_governance.content_flag FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS content_flag_read ON mf_governance.content_flag;
CREATE POLICY content_flag_read ON mf_governance.content_flag FOR SELECT
    USING (
        reporter_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS content_flag_insert ON mf_governance.content_flag;
CREATE POLICY content_flag_insert ON mf_governance.content_flag FOR INSERT
    WITH CHECK (
        reporter_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND status = 'PENDING'
        AND assigned_reviewer_id IS NULL
        AND decided_by IS NULL
        AND decided_at IS NULL
    );

CREATE OR REPLACE FUNCTION mf_governance.decide_content_flag(
    p_bearer bytea,
    p_flag_id uuid,
    p_decision text,
    p_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_decision text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_decision, '')));
    v_note text := pg_catalog.left(pg_catalog.btrim(coalesce(p_note, '')), 1000);
    v_flag mf_governance.content_flag;
BEGIN
    IF v_decision NOT IN ('ASSIGNED', 'REMOVED', 'RETAINED', 'DISMISSED') THEN
        RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023';
    END IF;
    IF p_flag_id IS NULL THEN
        RAISE EXCEPTION 'FLAG_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_flag
    FROM mf_governance.content_flag cf
    WHERE cf.id = p_flag_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'FLAG_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    UPDATE mf_governance.content_flag
    SET status = v_decision,
        assigned_reviewer_id = CASE WHEN v_decision = 'ASSIGNED' THEN v_actor ELSE coalesce(assigned_reviewer_id, v_actor) END,
        decided_by = CASE WHEN v_decision IN ('REMOVED', 'RETAINED', 'DISMISSED') THEN v_actor ELSE decided_by END,
        decision_note = CASE WHEN v_note <> '' THEN v_note ELSE decision_note END,
        decided_at = CASE WHEN v_decision IN ('REMOVED', 'RETAINED', 'DISMISSED') THEN pg_catalog.clock_timestamp() ELSE decided_at END,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_flag_id
    RETURNING * INTO v_flag;

    IF v_decision = 'REMOVED' THEN
        IF v_flag.target_type = 'POST' THEN
            UPDATE mf_community.feed_post
            SET moderation_state = 'HIDDEN'
            WHERE id = v_flag.target_id;
        ELSIF v_flag.target_type = 'PROFILE' THEN
            INSERT INTO mf_governance.moderation_action (
                id, target_type, target_id, target_revision, action, reason, classifier_suggestion, actor_id
            ) VALUES (
                gen_random_uuid(), 'PROFILE', v_flag.target_id, 1, 'HIDE',
                coalesce(nullif(v_note, ''), 'Flagged profile removed by governance review'),
                v_flag.classifier_label, v_actor
            );
        END IF;
    END IF;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'governance',
        'content_flag.' || pg_catalog.lower(v_decision),
        'ALLOW',
        'flag=' || p_flag_id::text || ' target=' || v_flag.target_type || ':' || v_flag.target_id::text
    );

    RETURN pg_catalog.to_jsonb(v_flag);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.decide_content_flag(bytea, uuid, text, text) FROM PUBLIC;

-- ============================================================================
-- 6. Reversible Account Warnings, Independent Appeals & OG Avatar Fix
-- ============================================================================

ALTER TABLE mf_governance.account_warning
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN IF NOT EXISTS flag_id uuid REFERENCES mf_governance.content_flag(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS classifier_label text,
    ADD COLUMN IF NOT EXISTS classifier_score numeric(4, 3),
    ADD COLUMN IF NOT EXISTS expires_at timestamptz,
    ADD COLUMN IF NOT EXISTS appeal_reason text,
    ADD COLUMN IF NOT EXISTS appeal_decision text,
    ADD COLUMN IF NOT EXISTS appeal_reviewer_id uuid REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS appeal_review_note text,
    ADD COLUMN IF NOT EXISTS appeal_reviewed_at timestamptz,
    ADD COLUMN IF NOT EXISTS overruled_at timestamptz,
    ADD COLUMN IF NOT EXISTS overruled_by uuid REFERENCES mf_identity.account(id) ON DELETE SET NULL;

DO $aw_chk$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_governance.account_warning'::regclass AND conname = 'account_warning_status_check') THEN
        ALTER TABLE mf_governance.account_warning ADD CONSTRAINT account_warning_status_check CHECK (status IN ('ACTIVE', 'APPEALED', 'OVERRULED', 'EXPIRED'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_governance.account_warning'::regclass AND conname = 'account_warning_classifier_score_check') THEN
        ALTER TABLE mf_governance.account_warning ADD CONSTRAINT account_warning_classifier_score_check CHECK (classifier_score IS NULL OR (classifier_score >= 0 AND classifier_score <= 1));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_governance.account_warning'::regclass AND conname = 'account_warning_appeal_reason_check') THEN
        ALTER TABLE mf_governance.account_warning ADD CONSTRAINT account_warning_appeal_reason_check CHECK (appeal_reason IS NULL OR char_length(btrim(appeal_reason)) BETWEEN 5 AND 1000);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_governance.account_warning'::regclass AND conname = 'account_warning_appeal_decision_check') THEN
        ALTER TABLE mf_governance.account_warning ADD CONSTRAINT account_warning_appeal_decision_check CHECK (appeal_decision IS NULL OR appeal_decision IN ('UPHELD', 'REVERSED'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_governance.account_warning'::regclass AND conname = 'account_warning_independent_reviewer_check') THEN
        ALTER TABLE mf_governance.account_warning ADD CONSTRAINT account_warning_independent_reviewer_check CHECK (appeal_reviewer_id IS NULL OR appeal_reviewer_id <> issuer_id);
    END IF;
END $aw_chk$;

DROP POLICY IF EXISTS warn_insert ON mf_governance.account_warning;
DROP POLICY IF EXISTS warn_subject ON mf_governance.account_warning;
CREATE POLICY warn_subject ON mf_governance.account_warning FOR SELECT
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR issuer_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

CREATE OR REPLACE FUNCTION mf_governance.issue_account_warning(
    p_bearer bytea,
    p_account_id uuid,
    p_severity text,
    p_reason text,
    p_flag_id uuid DEFAULT NULL,
    p_classifier_label text DEFAULT NULL,
    p_classifier_score numeric DEFAULT NULL,
    p_expires_at timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_sev text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_severity, '')));
    v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
    v_row mf_governance.account_warning;
BEGIN
    IF p_account_id IS NULL OR NOT EXISTS (SELECT 1 FROM mf_identity.account a WHERE a.id = p_account_id) THEN
        RAISE EXCEPTION 'ACCOUNT_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF p_account_id = v_actor THEN
        RAISE EXCEPTION 'SELF_WARNING_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_sev NOT IN ('NONE', 'FREEZE', 'LIMITED', 'TEMPORARY_HOLD') THEN
        RAISE EXCEPTION 'INVALID_SEVERITY' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.char_length(v_reason) < 10 THEN
        RAISE EXCEPTION 'INVALID_REASON' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_governance.account_warning (
        account_id, issuer_id, severity, reason, reversible, status,
        flag_id, classifier_label, classifier_score, expires_at
    ) VALUES (
        p_account_id, v_actor, v_sev, v_reason, true, 'ACTIVE',
        p_flag_id, nullif(pg_catalog.btrim(coalesce(p_classifier_label, '')), ''), p_classifier_score, p_expires_at
    )
    RETURNING * INTO v_row;

    INSERT INTO mf_hiring.notification_inbox (
        recipient_id, actor_id, source_kind, event_type, title, summary, resource_ref, idempotency_key
    ) VALUES (
        p_account_id,
        v_actor,
        'MODERATION',
        'ACCOUNT_WARNING',
        'Account warning issued (' || v_sev || ')',
        pg_catalog.left(v_reason, 400),
        '/moderation',
        'account_warning:' || v_row.id::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'governance',
        'account_warning.issue',
        'ALLOW',
        'warning=' || v_row.id::text || ' target=' || p_account_id::text || ' severity=' || v_sev
    );

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.issue_account_warning(bytea, uuid, text, text, uuid, text, numeric, timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.appeal_account_warning(
    p_bearer bytea,
    p_warning_id uuid,
    p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
    v_row mf_governance.account_warning;
BEGIN
    IF p_warning_id IS NULL THEN
        RAISE EXCEPTION 'WARNING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF pg_catalog.char_length(v_reason) NOT BETWEEN 5 AND 1000 THEN
        RAISE EXCEPTION 'INVALID_APPEAL_REASON' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row
    FROM mf_governance.account_warning aw
    WHERE aw.id = p_warning_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'WARNING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_row.account_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_row.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'APPEAL_STATE_CONFLICT' USING ERRCODE = '23P01';
    END IF;

    UPDATE mf_governance.account_warning
    SET status = 'APPEALED',
        appealed_at = pg_catalog.clock_timestamp(),
        appeal_reason = v_reason
    WHERE id = p_warning_id
    RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'moderation',
        'account_warning.appeal',
        'ALLOW',
        'warning=' || p_warning_id::text
    );

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.appeal_account_warning(bytea, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.decide_account_warning_appeal(
    p_bearer bytea,
    p_warning_id uuid,
    p_decision text,
    p_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_decision text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_decision, '')));
    v_note text := pg_catalog.left(pg_catalog.btrim(coalesce(p_note, '')), 1000);
    v_row mf_governance.account_warning;
BEGIN
    IF p_warning_id IS NULL THEN
        RAISE EXCEPTION 'WARNING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_decision NOT IN ('UPHELD', 'REVERSED') THEN
        RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row
    FROM mf_governance.account_warning aw
    WHERE aw.id = p_warning_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'WARNING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_row.status <> 'APPEALED' THEN
        RAISE EXCEPTION 'APPEAL_STATE_CONFLICT' USING ERRCODE = '23P01';
    END IF;
    IF v_row.issuer_id = v_actor THEN
        PERFORM mf_engagements.append_audit(
            v_actor::text,
            'moderation',
            'account_warning.appeal_decide',
            'DENY',
            'APPEAL_REQUIRES_INDEPENDENT_REVIEWER warning=' || p_warning_id::text
        );
        RAISE EXCEPTION 'APPEAL_REQUIRES_INDEPENDENT_REVIEWER' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_governance.account_warning
    SET status = CASE WHEN v_decision = 'REVERSED' THEN 'OVERRULED' ELSE 'ACTIVE' END,
        appeal_decision = v_decision,
        appeal_reviewer_id = v_actor,
        appeal_review_note = v_note,
        appeal_reviewed_at = pg_catalog.clock_timestamp(),
        overruled_at = CASE WHEN v_decision = 'REVERSED' THEN pg_catalog.clock_timestamp() ELSE overruled_at END,
        overruled_by = CASE WHEN v_decision = 'REVERSED' THEN v_actor ELSE overruled_by END
    WHERE id = p_warning_id
    RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'moderation',
        'account_warning.appeal_' || pg_catalog.lower(v_decision),
        'ALLOW',
        'warning=' || p_warning_id::text
    );

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.decide_account_warning_appeal(bytea, uuid, text, text) FROM PUBLIC;

-- Fix 0055:687 is_avatar_hidden_for_og so overruled/expired warnings stop hiding OG avatars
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
              AND aw.status IN ('ACTIVE', 'APPEALED')
              AND (aw.expires_at IS NULL OR aw.expires_at > pg_catalog.clock_timestamp())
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
-- 7. Domain Blocks (mf_governance.domain_block — private_comment & MFA guard)
-- ============================================================================

ALTER TABLE mf_governance.domain_block
    DROP CONSTRAINT IF EXISTS domain_block_severity_check;
ALTER TABLE mf_governance.domain_block
    ADD CONSTRAINT domain_block_severity_check
    CHECK (severity IN ('silence', 'suspend', 'noop'));

ALTER TABLE mf_governance.domain_block
    ADD COLUMN IF NOT EXISTS reject_media boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS reject_reports boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS obfuscate boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS private_comment text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS public_comment text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DROP POLICY IF EXISTS domain_block_write ON mf_governance.domain_block;

CREATE OR REPLACE FUNCTION mf_governance.manage_domain_block(
    p_bearer bytea,
    p_op text,
    p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_op text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_op, 'UPSERT')));
    v_domain text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_payload->>'domain', '')));
    v_severity text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_payload->>'severity', 'silence')));
    v_reason text := pg_catalog.left(pg_catalog.btrim(coalesce(p_payload->>'reason', p_payload->>'publicComment', 'Domain policy block')), 500);
    v_row mf_governance.domain_block;
BEGIN
    IF v_domain !~ '^[a-z0-9.-]+\.[a-z]{2,}$' THEN
        RAISE EXCEPTION 'INVALID_DOMAIN' USING ERRCODE = '22023';
    END IF;

    IF v_op IN ('UPSERT', 'CREATE', 'UPDATE') THEN
        IF v_severity NOT IN ('silence', 'suspend', 'noop') THEN
            RAISE EXCEPTION 'INVALID_SEVERITY' USING ERRCODE = '22023';
        END IF;

        INSERT INTO mf_governance.domain_block (
            domain, severity, reason, reject_media, reject_reports, obfuscate,
            private_comment, public_comment, created_by, updated_at
        ) VALUES (
            v_domain,
            v_severity,
            v_reason,
            coalesce((p_payload->>'rejectMedia')::boolean, false),
            coalesce((p_payload->>'rejectReports')::boolean, false),
            coalesce((p_payload->>'obfuscate')::boolean, false),
            pg_catalog.left(coalesce(p_payload->>'privateComment', ''), 1000),
            pg_catalog.left(coalesce(p_payload->>'publicComment', ''), 1000),
            v_actor,
            pg_catalog.clock_timestamp()
        )
        ON CONFLICT (domain) DO UPDATE
        SET severity = EXCLUDED.severity,
            reason = EXCLUDED.reason,
            reject_media = EXCLUDED.reject_media,
            reject_reports = EXCLUDED.reject_reports,
            obfuscate = EXCLUDED.obfuscate,
            private_comment = CASE
                WHEN p_payload ? 'privateComment' THEN EXCLUDED.private_comment
                ELSE mf_governance.domain_block.private_comment
            END,
            public_comment = CASE
                WHEN p_payload ? 'publicComment' THEN EXCLUDED.public_comment
                ELSE mf_governance.domain_block.public_comment
            END,
            updated_at = pg_catalog.clock_timestamp()
        RETURNING * INTO v_row;

        PERFORM mf_engagements.append_audit(
            v_actor::text,
            'governance',
            'domain_block.upsert',
            'ALLOW',
            'domain=' || v_domain || ' severity=' || v_severity
        );
        RETURN pg_catalog.to_jsonb(v_row);

    ELSIF v_op = 'DELETE' THEN
        DELETE FROM mf_governance.domain_block WHERE domain = v_domain RETURNING * INTO v_row;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'DOMAIN_BLOCK_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;
        PERFORM mf_engagements.append_audit(
            v_actor::text,
            'governance',
            'domain_block.delete',
            'ALLOW',
            'domain=' || v_domain
        );
        RETURN pg_catalog.jsonb_build_object('deleted', true, 'domain', v_domain);
    ELSE
        RAISE EXCEPTION 'INVALID_OP' USING ERRCODE = '22023';
    END IF;
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.manage_domain_block(bytea, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.list_domain_blocks_admin(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
BEGIN
    PERFORM mf_engagements.append_audit(v_actor::text, 'governance', 'domain_block.list_admin', 'ALLOW', 'count_check');
    RETURN coalesce((
        SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
                'domain', db.domain,
                'severity', db.severity,
                'reason', db.reason,
                'rejectMedia', db.reject_media,
                'rejectReports', db.reject_reports,
                'obfuscate', db.obfuscate,
                'privateComment', db.private_comment,
                'publicComment', db.public_comment,
                'createdBy', db.created_by,
                'createdAt', db.created_at,
                'updatedAt', db.updated_at
            )
            ORDER BY db.created_at DESC, db.domain ASC
        )
        FROM mf_governance.domain_block db
    ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.list_domain_blocks_admin(bytea) FROM PUBLIC;

-- ============================================================================
-- 8. Data Retention Policies & Compliance Export Jobs
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_governance.data_retention_policy (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_type text NOT NULL CHECK (scope_type IN ('global', 'channel', 'moderation')),
    scope_id uuid,
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 120),
    retention_days integer NOT NULL CHECK (retention_days BETWEEN 1 AND 3650),
    enabled boolean NOT NULL DEFAULT true,
    updated_by uuid REFERENCES mf_identity.account(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE NULLS NOT DISTINCT (scope_type, scope_id)
);

REVOKE ALL ON TABLE mf_governance.data_retention_policy FROM PUBLIC;
ALTER TABLE mf_governance.data_retention_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_governance.data_retention_policy FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS data_retention_policy_read ON mf_governance.data_retention_policy;
CREATE POLICY data_retention_policy_read ON mf_governance.data_retention_policy FOR SELECT
    USING (true);

INSERT INTO mf_governance.data_retention_policy (id, scope_type, scope_id, display_name, retention_days, enabled)
VALUES ('92000000-0000-4000-8000-000000000001', 'global', NULL, 'Global Platform Retention', 365, true)
ON CONFLICT (scope_type, scope_id) DO NOTHING;

ALTER TABLE mf_governance.compliance_export_job
    ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'csv',
    ADD COLUMN IF NOT EXISTS date_from timestamptz,
    ADD COLUMN IF NOT EXISTS date_to timestamptz,
    ADD COLUMN IF NOT EXISTS keywords text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS retention_days_applied integer,
    ADD COLUMN IF NOT EXISTS artifact_text text,
    ADD COLUMN IF NOT EXISTS artifact_sha256 text,
    ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS lease_until timestamptz,
    ADD COLUMN IF NOT EXISTS last_error text,
    ADD COLUMN IF NOT EXISTS expires_at timestamptz;

DO $cej_chk$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_governance.compliance_export_job'::regclass AND conname = 'compliance_export_job_format_check') THEN
        ALTER TABLE mf_governance.compliance_export_job ADD CONSTRAINT compliance_export_job_format_check CHECK (format IN ('csv', 'json'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mf_governance.compliance_export_job'::regclass AND conname = 'compliance_export_job_attempts_check') THEN
        ALTER TABLE mf_governance.compliance_export_job ADD CONSTRAINT compliance_export_job_attempts_check CHECK (attempts >= 0);
    END IF;
END $cej_chk$;

DROP POLICY IF EXISTS compliance_owner ON mf_governance.compliance_export_job;
DROP POLICY IF EXISTS compliance_job_read ON mf_governance.compliance_export_job;
CREATE POLICY compliance_job_read ON mf_governance.compliance_export_job FOR SELECT
    USING (
        requested_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

CREATE OR REPLACE FUNCTION mf_governance.create_compliance_export_job(
    p_bearer bytea,
    p_scope text,
    p_format text DEFAULT 'csv',
    p_date_from timestamptz DEFAULT NULL,
    p_date_to timestamptz DEFAULT NULL,
    p_keywords text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_scope text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_scope, '')));
    v_format text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_format, 'csv')));
    v_keywords text := pg_catalog.left(pg_catalog.btrim(coalesce(p_keywords, '')), 200);
    v_actor uuid;
    v_row mf_governance.compliance_export_job;
BEGIN
    IF v_scope NOT IN ('account_archive', 'audit_csv', 'moderation_report') THEN
        RAISE EXCEPTION 'INVALID_COMPLIANCE_SCOPE' USING ERRCODE = '22023';
    END IF;
    IF v_format NOT IN ('csv', 'json') THEN
        RAISE EXCEPTION 'INVALID_EXPORT_FORMAT' USING ERRCODE = '22023';
    END IF;
    IF p_date_from IS NOT NULL AND p_date_to IS NOT NULL AND p_date_to < p_date_from THEN
        RAISE EXCEPTION 'INVALID_DATE_RANGE' USING ERRCODE = '22023';
    END IF;

    IF v_scope = 'account_archive' THEN
        v_actor := mf_engagements.require_active_actor(p_bearer);
    ELSE
        v_actor := mf_governance.require_privileged_operator(p_bearer, 'governance');
    END IF;

    INSERT INTO mf_governance.compliance_export_job (
        requested_by, scope, status, format, date_from, date_to, keywords
    ) VALUES (
        v_actor, v_scope, 'QUEUED', v_format, p_date_from, p_date_to, v_keywords
    )
    RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'compliance',
        'compliance_export.create',
        'ALLOW',
        'job=' || v_row.id::text || ' scope=' || v_scope || ' format=' || v_format
    );

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.create_compliance_export_job(bytea, text, text, timestamptz, timestamptz, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.upsert_data_retention_policy(
    p_bearer bytea,
    p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_scope_type text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_payload->>'scopeType', 'global')));
    v_scope_id uuid := nullif(pg_catalog.btrim(coalesce(p_payload->>'scopeId', '')), '')::uuid;
    v_name text := pg_catalog.btrim(coalesce(p_payload->>'displayName', ''));
    v_days integer := (p_payload->>'retentionDays')::integer;
    v_enabled boolean := coalesce((p_payload->>'enabled')::boolean, true);
    v_row mf_governance.data_retention_policy;
BEGIN
    IF v_scope_type NOT IN ('global', 'channel', 'moderation') THEN
        RAISE EXCEPTION 'INVALID_SCOPE_TYPE' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.char_length(v_name) NOT BETWEEN 2 AND 120 THEN
        RAISE EXCEPTION 'INVALID_DISPLAY_NAME' USING ERRCODE = '22023';
    END IF;
    IF v_days IS NULL OR v_days NOT BETWEEN 1 AND 3650 THEN
        RAISE EXCEPTION 'INVALID_RETENTION_DAYS' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_governance.data_retention_policy (
        scope_type, scope_id, display_name, retention_days, enabled, updated_by, updated_at
    ) VALUES (
        v_scope_type, v_scope_id, v_name, v_days, v_enabled, v_actor, pg_catalog.clock_timestamp()
    )
    ON CONFLICT (scope_type, scope_id) DO UPDATE
    SET display_name = EXCLUDED.display_name,
        retention_days = EXCLUDED.retention_days,
        enabled = EXCLUDED.enabled,
        updated_by = v_actor,
        updated_at = pg_catalog.clock_timestamp()
    RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'governance',
        'retention_policy.upsert',
        'ALLOW',
        'scope=' || v_scope_type || ' days=' || v_days::text
    );

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.upsert_data_retention_policy(bytea, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.claim_next_compliance_job()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_job mf_governance.compliance_export_job;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_job
    FROM mf_governance.compliance_export_job j
    WHERE (
            j.status = 'QUEUED'
            OR (j.status = 'RUNNING' AND j.lease_until IS NOT NULL AND j.lease_until < pg_catalog.clock_timestamp())
          )
      AND j.attempts < 3
    ORDER BY j.created_at ASC
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE mf_governance.compliance_export_job
    SET status = 'RUNNING',
        lease_until = pg_catalog.clock_timestamp() + interval '60 seconds'
    WHERE id = v_job.id
    RETURNING * INTO v_job;

    RETURN pg_catalog.jsonb_build_object(
        'id', v_job.id,
        'requestedBy', v_job.requested_by,
        'scope', v_job.scope,
        'format', v_job.format,
        'dateFrom', v_job.date_from,
        'dateTo', v_job.date_to,
        'keywords', v_job.keywords,
        'attempts', v_job.attempts,
        'createdAt', v_job.created_at
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.claim_next_compliance_job() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.collect_compliance_export_data(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_job mf_governance.compliance_export_job;
    v_retention_days integer;
    v_retention_cutoff timestamptz;
    v_from timestamptz;
    v_to timestamptz;
    v_kw text;
    v_rows jsonb := '[]'::jsonb;
    v_tombstone_excluded integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_job_id IS NULL THEN
        RAISE EXCEPTION 'COMPLIANCE_JOB_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_job
    FROM mf_governance.compliance_export_job j
    WHERE j.id = p_job_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'COMPLIANCE_JOB_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT p.retention_days INTO v_retention_days
    FROM mf_governance.data_retention_policy p
    WHERE p.enabled = true
      AND (
          (v_job.scope = 'moderation_report' AND p.scope_type = 'moderation' AND p.scope_id IS NULL)
          OR (p.scope_type = 'global' AND p.scope_id IS NULL)
      )
    ORDER BY CASE WHEN p.scope_type = 'moderation' THEN 0 ELSE 1 END
    LIMIT 1;

    v_retention_days := coalesce(v_retention_days, 365);
    v_retention_cutoff := pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => v_retention_days);
    v_from := CASE
        WHEN v_job.date_from IS NOT NULL AND v_job.date_from > v_retention_cutoff THEN v_job.date_from
        ELSE v_retention_cutoff
    END;
    v_to := coalesce(v_job.date_to, pg_catalog.clock_timestamp() + interval '1 day');
    v_kw := pg_catalog.lower(pg_catalog.btrim(coalesce(v_job.keywords, '')));

    SELECT count(*)::integer INTO v_tombstone_excluded
    FROM mf_governance.deletion_tombstone dt
    WHERE dt.subject_type = 'ACCOUNT';

    IF v_job.scope = 'account_archive' THEN
        SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY ts DESC), '[]'::jsonb)
        INTO v_rows
        FROM (
            SELECT
                fp.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'feed_post',
                    'id', fp.id,
                    'authorId', fp.author_id,
                    'title', fp.title,
                    'body', fp.body,
                    'status', fp.visibility,
                    'createdAt', fp.created_at
                ) AS item
            FROM mf_community.feed_post fp
            WHERE fp.author_id = v_job.requested_by
              AND fp.deleted_at IS NULL
              AND fp.created_at >= v_from AND fp.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = fp.author_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(fp.title || ' ' || fp.body), v_kw) > 0)

            UNION ALL

            SELECT
                a.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'article',
                    'id', a.id,
                    'authorId', a.author_id,
                    'title', a.title,
                    'body', a.summary,
                    'status', a.status,
                    'createdAt', a.created_at
                ) AS item
            FROM mf_community.article a
            WHERE a.author_id = v_job.requested_by
              AND a.created_at >= v_from AND a.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = a.author_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(a.title || ' ' || a.summary), v_kw) > 0)

            UNION ALL

            SELECT
                cf.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'content_flag',
                    'id', cf.id,
                    'authorId', cf.reporter_id,
                    'title', cf.reason,
                    'body', cf.comment,
                    'status', cf.status,
                    'createdAt', cf.created_at
                ) AS item
            FROM mf_governance.content_flag cf
            WHERE cf.reporter_id = v_job.requested_by
              AND cf.created_at >= v_from AND cf.created_at <= v_to
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(cf.reason || ' ' || cf.comment), v_kw) > 0)

            UNION ALL

            SELECT
                aw.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'account_warning',
                    'id', aw.id,
                    'authorId', aw.account_id,
                    'title', aw.severity,
                    'body', aw.reason,
                    'status', aw.status,
                    'createdAt', aw.created_at
                ) AS item
            FROM mf_governance.account_warning aw
            WHERE aw.account_id = v_job.requested_by
              AND aw.created_at >= v_from AND aw.created_at <= v_to
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(aw.severity || ' ' || aw.reason), v_kw) > 0)
        ) sub;

    ELSIF v_job.scope = 'audit_csv' THEN
        SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY ts DESC), '[]'::jsonb)
        INTO v_rows
        FROM (
            SELECT
                ae.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'audit_event',
                    'id', ae.id,
                    'seq', ae.seq,
                    'actorId', ae.actor_id,
                    'scope', ae.scope,
                    'action', ae.action,
                    'result', ae.result,
                    'reason', ae.reason,
                    'createdAt', ae.created_at
                ) AS item
            FROM mf_platform.audit_event ae
            WHERE ae.created_at >= v_from AND ae.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id::text = ae.actor_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(ae.scope || ' ' || ae.action || ' ' || ae.reason), v_kw) > 0)
            ORDER BY ae.seq DESC
            LIMIT 5000
        ) sub;

    ELSE
        -- moderation_report
        SELECT coalesce(pg_catalog.jsonb_agg(item ORDER BY ts DESC), '[]'::jsonb)
        INTO v_rows
        FROM (
            SELECT
                cf.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'content_flag',
                    'id', cf.id,
                    'targetType', cf.target_type,
                    'targetId', cf.target_id,
                    'reason', cf.reason,
                    'status', cf.status,
                    'classifierLabel', cf.classifier_label,
                    'createdAt', cf.created_at
                ) AS item
            FROM mf_governance.content_flag cf
            WHERE cf.created_at >= v_from AND cf.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = cf.reporter_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(cf.reason || ' ' || cf.comment || ' ' || cf.decision_note), v_kw) > 0)

            UNION ALL

            SELECT
                aw.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'account_warning',
                    'id', aw.id,
                    'targetType', 'ACCOUNT',
                    'targetId', aw.account_id,
                    'reason', aw.reason,
                    'status', aw.status,
                    'severity', aw.severity,
                    'createdAt', aw.created_at
                ) AS item
            FROM mf_governance.account_warning aw
            WHERE aw.created_at >= v_from AND aw.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = aw.account_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(aw.severity || ' ' || aw.reason), v_kw) > 0)

            UNION ALL

            SELECT
                ma.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'moderation_action',
                    'id', ma.id,
                    'targetType', ma.target_type,
                    'targetId', ma.target_id,
                    'reason', ma.reason,
                    'status', ma.action,
                    'createdAt', ma.created_at
                ) AS item
            FROM mf_governance.moderation_action ma
            WHERE ma.created_at >= v_from AND ma.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT'
                    AND (dt.subject_id = ma.actor_id OR (ma.target_type = 'PROFILE' AND dt.subject_id = ma.target_id))
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(ma.action || ' ' || ma.reason), v_kw) > 0)

            UNION ALL

            SELECT
                db.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'domain_block',
                    'id', NULL,
                    'targetType', 'DOMAIN',
                    'targetId', db.domain,
                    'reason', db.reason,
                    'status', db.severity,
                    'createdAt', db.created_at
                ) AS item
            FROM mf_governance.domain_block db
            WHERE db.created_at >= v_from AND db.created_at <= v_to
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(db.domain || ' ' || db.reason), v_kw) > 0)

            UNION ALL

            SELECT
                ae.created_at AS ts,
                pg_catalog.jsonb_build_object(
                    'recordType', 'audit_event',
                    'id', ae.id,
                    'targetType', ae.scope,
                    'targetId', ae.actor_id,
                    'reason', ae.action || ': ' || ae.reason,
                    'status', ae.result,
                    'createdAt', ae.created_at
                ) AS item
            FROM mf_platform.audit_event ae
            WHERE ae.scope IN ('governance', 'moderation', 'compliance')
              AND ae.created_at >= v_from AND ae.created_at <= v_to
              AND NOT EXISTS (
                  SELECT 1 FROM mf_governance.deletion_tombstone dt
                  WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id::text = ae.actor_id
              )
              AND (v_kw = '' OR pg_catalog.strpos(pg_catalog.lower(ae.action || ' ' || ae.reason), v_kw) > 0)
        ) sub;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'jobId', v_job.id,
        'scope', v_job.scope,
        'format', v_job.format,
        'retentionDaysApplied', v_retention_days,
        'effectiveFrom', v_from,
        'effectiveTo', v_to,
        'tombstoneAccountCount', v_tombstone_excluded,
        'rows', coalesce(v_rows, '[]'::jsonb)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.collect_compliance_export_data(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.complete_compliance_job(
    p_job_id uuid,
    p_status text,
    p_row_count integer,
    p_retention_days integer,
    p_artifact_text text,
    p_artifact_sha256 text,
    p_error text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_job mf_governance.compliance_export_job;
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, '')));
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_job_id IS NULL OR v_status NOT IN ('READY', 'FAILED', 'EXPIRED') THEN
        RETURN false;
    END IF;

    SELECT * INTO v_job
    FROM mf_governance.compliance_export_job j
    WHERE j.id = p_job_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    UPDATE mf_governance.compliance_export_job
    SET status = v_status,
        row_count = coalesce(p_row_count, 0),
        retention_days_applied = p_retention_days,
        artifact_text = CASE WHEN v_status = 'READY' THEN p_artifact_text ELSE NULL END,
        artifact_sha256 = CASE WHEN v_status = 'READY' THEN p_artifact_sha256 ELSE NULL END,
        attempts = attempts + 1,
        lease_until = NULL,
        last_error = pg_catalog.left(p_error, 500),
        completed_at = pg_catalog.clock_timestamp(),
        expires_at = CASE WHEN v_status = 'READY' THEN pg_catalog.clock_timestamp() + interval '7 days' ELSE expires_at END
    WHERE id = p_job_id;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.complete_compliance_job(uuid, text, integer, integer, text, text, text) FROM PUBLIC;

-- ============================================================================
-- 9. Outbound Webhooks & Delivery Queue (mf_platform.outbound_webhook*)
-- ============================================================================

ALTER TABLE mf_platform.outbound_webhook
    DROP CONSTRAINT IF EXISTS outbound_webhook_target_url_check;
ALTER TABLE mf_platform.outbound_webhook
    ADD CONSTRAINT outbound_webhook_target_url_check
    CHECK (target_url ~ '^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?/)');

ALTER TABLE mf_platform.outbound_webhook
    ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT 'Webhook',
    ADD COLUMN IF NOT EXISTS secret_envelope jsonb,
    ADD COLUMN IF NOT EXISTS secret_prefix text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

CREATE TABLE IF NOT EXISTS mf_platform.outbound_webhook_delivery (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    webhook_id uuid NOT NULL REFERENCES mf_platform.outbound_webhook(id) ON DELETE CASCADE,
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    event_type text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 120),
    payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'BLOCKED_SSRF')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_retry_at timestamptz,
    lease_until timestamptz,
    http_status integer,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_outbound_webhook_delivery_pending
    ON mf_platform.outbound_webhook_delivery (status, next_retry_at, created_at)
    WHERE status IN ('PENDING', 'PROCESSING');

REVOKE ALL ON TABLE mf_platform.outbound_webhook_delivery FROM PUBLIC;
ALTER TABLE mf_platform.outbound_webhook_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.outbound_webhook_delivery FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS webhook_delivery_owner_select ON mf_platform.outbound_webhook_delivery;
CREATE POLICY webhook_delivery_owner_select ON mf_platform.outbound_webhook_delivery FOR SELECT
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS webhook_delivery_owner_insert ON mf_platform.outbound_webhook_delivery;
CREATE POLICY webhook_delivery_owner_insert ON mf_platform.outbound_webhook_delivery FOR INSERT
    WITH CHECK (
        owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_platform.outbound_webhook w
            WHERE w.id = webhook_id AND w.owner_id = owner_id
        )
    );

CREATE OR REPLACE FUNCTION mf_platform.claim_next_webhook_delivery()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_row record;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT d.id, d.webhook_id, d.owner_id, d.event_type, d.payload_json, d.attempts,
           w.target_url, w.secret_envelope, w.enabled, w.event_types
    INTO v_row
    FROM mf_platform.outbound_webhook_delivery d
    JOIN mf_platform.outbound_webhook w ON w.id = d.webhook_id
    JOIN mf_identity.account a ON a.id = d.owner_id
    WHERE (
            d.status = 'PENDING'
            OR (d.status = 'PROCESSING' AND d.lease_until IS NOT NULL AND d.lease_until < pg_catalog.clock_timestamp())
          )
      AND (d.next_retry_at IS NULL OR d.next_retry_at <= pg_catalog.clock_timestamp())
      AND d.attempts < 5
      AND w.enabled = true
      AND a.lifecycle_status = 'ACTIVE'
    ORDER BY d.created_at ASC
    LIMIT 1
    FOR UPDATE OF d SKIP LOCKED;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE mf_platform.outbound_webhook_delivery
    SET status = 'PROCESSING',
        lease_until = pg_catalog.clock_timestamp() + interval '30 seconds'
    WHERE id = v_row.id;

    RETURN pg_catalog.jsonb_build_object(
        'deliveryId', v_row.id,
        'webhookId', v_row.webhook_id,
        'ownerId', v_row.owner_id,
        'eventType', v_row.event_type,
        'payload', v_row.payload_json,
        'attempts', v_row.attempts,
        'targetUrl', v_row.target_url,
        'secretEnvelope', v_row.secret_envelope
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.claim_next_webhook_delivery() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.complete_webhook_delivery(
    p_delivery_id uuid,
    p_status text,
    p_http_status integer DEFAULT NULL,
    p_error text DEFAULT NULL,
    p_retry_after_seconds integer DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_del mf_platform.outbound_webhook_delivery;
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, '')));
    v_attempts integer;
    v_next_retry timestamptz;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_delivery_id IS NULL THEN
        RETURN false;
    END IF;

    SELECT * INTO v_del
    FROM mf_platform.outbound_webhook_delivery d
    WHERE d.id = p_delivery_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    v_attempts := v_del.attempts + 1;

    IF v_status = 'SENT' THEN
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'SENT',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = NULL,
            lease_until = NULL,
            next_retry_at = NULL,
            delivered_at = pg_catalog.clock_timestamp()
        WHERE id = p_delivery_id;
    ELSIF v_status = 'BLOCKED_SSRF' THEN
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'BLOCKED_SSRF',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = pg_catalog.left(coalesce(p_error, 'SSRF_BLOCKED'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;
    ELSIF v_status = 'RETRY' AND v_attempts < 5 THEN
        v_next_retry := pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => greatest(1, least(coalesce(p_retry_after_seconds, 60), 3600)));
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'PENDING',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = pg_catalog.left(coalesce(p_error, 'TRANSIENT_ERROR'), 300),
            lease_until = NULL,
            next_retry_at = v_next_retry
        WHERE id = p_delivery_id;
    ELSE
        UPDATE mf_platform.outbound_webhook_delivery
        SET status = 'FAILED',
            attempts = v_attempts,
            http_status = p_http_status,
            last_error = pg_catalog.left(coalesce(p_error, 'DELIVERY_FAILED'), 300),
            lease_until = NULL,
            next_retry_at = NULL
        WHERE id = p_delivery_id;
    END IF;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.complete_webhook_delivery(uuid, text, integer, text, integer) FROM PUBLIC;

-- ============================================================================
-- 10. Prometheus Metrics RPC (mf_platform.collect_prometheus_metrics)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_platform.collect_prometheus_metrics()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT pg_catalog.jsonb_build_object(
        'activeAccounts', (SELECT count(*)::bigint FROM mf_identity.account WHERE lifecycle_status = 'ACTIVE'),
        'pendingFlags', (SELECT count(*)::bigint FROM mf_governance.content_flag WHERE status IN ('PENDING', 'ASSIGNED')),
        'resolvedFlags', (SELECT count(*)::bigint FROM mf_governance.content_flag WHERE status IN ('REMOVED', 'RETAINED', 'DISMISSED')),
        'activeWarnings', (SELECT count(*)::bigint FROM mf_governance.account_warning WHERE status = 'ACTIVE'),
        'appealedWarnings', (SELECT count(*)::bigint FROM mf_governance.account_warning WHERE status = 'APPEALED'),
        'domainBlocks', (SELECT count(*)::bigint FROM mf_governance.domain_block),
        'pendingNotifications', (SELECT count(*)::bigint FROM mf_hiring.notification_inbox WHERE read_at IS NULL),
        'pendingNotificationRequests', (SELECT count(*)::bigint FROM mf_hiring.notification_request WHERE status = 'PENDING'),
        'activeWebPushSubscriptions', (SELECT count(*)::bigint FROM mf_hiring.web_push_subscription WHERE enabled = true),
        'pendingWebPushDeliveries', (SELECT count(*)::bigint FROM mf_hiring.web_push_delivery WHERE status IN ('PENDING', 'PROCESSING')),
        'failedWebPushDeliveries', (SELECT count(*)::bigint FROM mf_hiring.web_push_delivery WHERE status IN ('FAILED', 'DISCARDED')),
        'queuedComplianceJobs', (SELECT count(*)::bigint FROM mf_governance.compliance_export_job WHERE status IN ('QUEUED', 'RUNNING')),
        'readyComplianceJobs', (SELECT count(*)::bigint FROM mf_governance.compliance_export_job WHERE status = 'READY'),
        'enabledWebhooks', (SELECT count(*)::bigint FROM mf_platform.outbound_webhook WHERE enabled = true),
        'pendingWebhookDeliveries', (SELECT count(*)::bigint FROM mf_platform.outbound_webhook_delivery WHERE status IN ('PENDING', 'PROCESSING')),
        'blockedSsrfWebhookDeliveries', (SELECT count(*)::bigint FROM mf_platform.outbound_webhook_delivery WHERE status = 'BLOCKED_SSRF'),
        'activeUploadSessions', (SELECT count(*)::bigint FROM mf_uploads.upload_session WHERE status = 'OPEN'),
        'clearedMediaObjects', (SELECT count(*)::bigint FROM mf_uploads.media_object WHERE scan_status = 'CLEARED'),
        'federationEnabled', coalesce((SELECT bool_or(enabled) FROM mf_platform.federation_gate), false)
    );
$fn$;
REVOKE ALL ON FUNCTION mf_platform.collect_prometheus_metrics() FROM PUBLIC;

-- ============================================================================
-- 11. Cumulative Realtime Subscriber State, Hydration & NOTIFY Triggers
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_identity.build_realtime_subscriber_state(p_account_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT pg_catalog.jsonb_build_object(
        'channels', coalesce((
            SELECT pg_catalog.jsonb_agg(cm.channel_id ORDER BY cm.channel_id)
            FROM mf_community.channel_member cm
            WHERE cm.account_id = p_account_id
        ), '[]'::jsonb),
        'blockedIds', coalesce((
            SELECT pg_catalog.jsonb_agg(u.id ORDER BY u.id)
            FROM (
                SELECT b.blocked_id AS id
                FROM mf_profile.safety_block b
                WHERE b.blocker_id = p_account_id
                UNION
                SELECT b.blocker_id AS id
                FROM mf_profile.safety_block b
                WHERE b.blocked_id = p_account_id
                UNION
                SELECT m_id AS id
                FROM mf_governance.mod_list ml, pg_catalog.unnest(ml.member_account_ids) AS m_id
                WHERE ml.owner_id = p_account_id AND ml.purpose = 'block'
            ) u
        ), '[]'::jsonb),
        'mutedIds', coalesce((
            SELECT pg_catalog.jsonb_agg(u.id ORDER BY u.id)
            FROM (
                SELECT DISTINCT m_id AS id
                FROM mf_governance.mod_list ml, pg_catalog.unnest(ml.member_account_ids) AS m_id
                WHERE ml.owner_id = p_account_id AND ml.purpose = 'mute'
            ) u
        ), '[]'::jsonb),
        'mutedThreads', coalesce((
            SELECT pg_catalog.jsonb_agg(tm.root_post_id ORDER BY tm.root_post_id)
            FROM mf_governance.thread_mute tm
            WHERE tm.account_id = p_account_id
        ), '[]'::jsonb),
        'customFilters', coalesce((
            SELECT pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                    'id', cf.id,
                    'title', CASE WHEN pg_catalog.btrim(cf.title) <> '' THEN cf.title ELSE cf.phrase END,
                    'phrase', cf.phrase,
                    'action', cf.action,
                    'contexts', pg_catalog.to_jsonb(cf.contexts),
                    'expiresAt', cf.expires_at,
                    'keywords', coalesce((
                        SELECT pg_catalog.jsonb_agg(
                            pg_catalog.jsonb_build_object(
                                'keyword', cfk.keyword,
                                'wholeWord', cfk.whole_word
                            )
                            ORDER BY cfk.created_at ASC, cfk.id ASC
                        )
                        FROM mf_governance.custom_filter_keyword cfk
                        WHERE cfk.filter_id = cf.id
                    ), '[]'::jsonb),
                    'statusIds', coalesce((
                        SELECT pg_catalog.jsonb_agg(cfs.post_id ORDER BY cfs.created_at ASC, cfs.id ASC)
                        FROM mf_governance.custom_filter_status cfs
                        WHERE cfs.filter_id = cf.id
                    ), '[]'::jsonb)
                )
                ORDER BY cf.created_at ASC, cf.id ASC
            )
            FROM mf_governance.custom_filter cf
            WHERE cf.account_id = p_account_id
              AND (cf.expires_at IS NULL OR cf.expires_at > pg_catalog.clock_timestamp())
        ), '[]'::jsonb)
    );
$fn$;
REVOKE ALL ON FUNCTION mf_identity.build_realtime_subscriber_state(uuid) FROM PUBLIC;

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

DROP TRIGGER IF EXISTS trg_rt_custom_filter_keyword ON mf_governance.custom_filter_keyword;
CREATE TRIGGER trg_rt_custom_filter_keyword
    AFTER INSERT OR UPDATE OR DELETE ON mf_governance.custom_filter_keyword
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_custom_filter_status ON mf_governance.custom_filter_status;
CREATE TRIGGER trg_rt_custom_filter_status
    AFTER INSERT OR UPDATE OR DELETE ON mf_governance.custom_filter_status
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_notification_request ON mf_hiring.notification_request;
CREATE TRIGGER trg_rt_notification_request
    AFTER INSERT OR UPDATE OR DELETE ON mf_hiring.notification_request
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_account_warning ON mf_governance.account_warning;
CREATE TRIGGER trg_rt_account_warning
    AFTER INSERT OR UPDATE OR DELETE ON mf_governance.account_warning
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_content_flag ON mf_governance.content_flag;
CREATE TRIGGER trg_rt_content_flag
    AFTER INSERT OR UPDATE OR DELETE ON mf_governance.content_flag
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

DROP TRIGGER IF EXISTS trg_rt_compliance_export_job ON mf_governance.compliance_export_job;
CREATE TRIGGER trg_rt_compliance_export_job
    AFTER INSERT OR UPDATE OR DELETE ON mf_governance.compliance_export_job
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- ============================================================================
-- 12. Explicit Least-Privilege SQL GRANTs inside Migration
-- ============================================================================

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_governance, mf_hiring, mf_platform TO mf_auth;

        -- Labelers & CustomFilter v2
        GRANT SELECT ON mf_governance.labeler_catalog TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_governance.labeler_subscription,
            mf_governance.custom_filter_keyword,
            mf_governance.custom_filter_status
        TO mf_auth;

        -- Notifications v2 & Web Push
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_hiring.notification_policy,
            mf_hiring.web_push_subscription
        TO mf_auth;
        GRANT SELECT ON
            mf_hiring.notification_request,
            mf_hiring.email_unsubscribe_token,
            mf_hiring.web_push_delivery
        TO mf_auth;
        GRANT INSERT (subscription_id, account_id, title, body, target_path)
            ON mf_hiring.web_push_delivery TO mf_auth;

        -- Content Flagging Queue (INSERT column-scoped, decisions via RPC)
        GRANT SELECT ON mf_governance.content_flag TO mf_auth;
        GRANT INSERT (target_type, target_id, reporter_id, reason, comment, classifier_label, classifier_score)
            ON mf_governance.content_flag TO mf_auth;

        -- Account Warnings (SELECT-only; mutations strictly via RPC)
        REVOKE INSERT, UPDATE, DELETE ON TABLE mf_governance.account_warning FROM mf_auth;
        GRANT SELECT ON mf_governance.account_warning TO mf_auth;

        -- Domain Blocks (column-level SELECT excluding private_comment; writes via RPC)
        REVOKE ALL ON TABLE mf_governance.domain_block FROM mf_auth;
        GRANT SELECT (
            domain, severity, reason, reject_media, reject_reports, obfuscate,
            public_comment, created_by, created_at, updated_at
        ) ON TABLE mf_governance.domain_block TO mf_auth;

        -- Data Retention & Compliance Export Jobs (SELECT-only; writes via RPC)
        GRANT SELECT ON
            mf_governance.data_retention_policy,
            mf_governance.compliance_export_job
        TO mf_auth;

        -- Outbound Webhooks & Delivery Queue
        GRANT SELECT, INSERT, UPDATE, DELETE ON mf_platform.outbound_webhook TO mf_auth;
        GRANT SELECT ON mf_platform.outbound_webhook_delivery TO mf_auth;
        GRANT INSERT (webhook_id, owner_id, event_type, payload_json)
            ON mf_platform.outbound_webhook_delivery TO mf_auth;

        -- M8 SECURITY DEFINER RPCs for mf_auth
        GRANT EXECUTE ON FUNCTION
            mf_hiring.deliver_policy_notification(uuid, uuid, text, text, text, text, text, text, boolean, boolean),
            mf_hiring.accept_notification_request(uuid),
            mf_hiring.dismiss_notification_request(uuid),
            mf_hiring.unsubscribe_rfc8058(bytea),
            mf_governance.decide_content_flag(bytea, uuid, text, text),
            mf_governance.issue_account_warning(bytea, uuid, text, text, uuid, text, numeric, timestamptz),
            mf_governance.appeal_account_warning(bytea, uuid, text),
            mf_governance.decide_account_warning_appeal(bytea, uuid, text, text),
            mf_governance.is_avatar_hidden_for_og(uuid, uuid),
            mf_governance.manage_domain_block(bytea, text, jsonb),
            mf_governance.list_domain_blocks_admin(bytea),
            mf_governance.create_compliance_export_job(bytea, text, text, timestamptz, timestamptz, text),
            mf_governance.upsert_data_retention_policy(bytea, jsonb),
            mf_platform.collect_prometheus_metrics()
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_hiring, mf_governance, mf_platform TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_hiring.issue_email_unsubscribe_token(uuid, text, bytea),
            mf_hiring.claim_next_web_push(),
            mf_hiring.complete_web_push(uuid, text, integer, text, integer),
            mf_governance.claim_next_compliance_job(),
            mf_governance.collect_compliance_export_data(uuid),
            mf_governance.complete_compliance_job(uuid, text, integer, integer, text, text, text),
            mf_platform.claim_next_webhook_delivery(),
            mf_platform.complete_webhook_delivery(uuid, text, integer, text, integer),
            mf_platform.collect_prometheus_metrics(),
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (57)
ON CONFLICT (version) DO NOTHING;

COMMIT;
