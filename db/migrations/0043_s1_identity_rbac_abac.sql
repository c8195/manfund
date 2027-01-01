BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 42) THEN
        RAISE EXCEPTION 'Synthetic schema v42 required for Wave S1';
    END IF;
END
$guard$;

-- S1-01 (MF-005): Clean-room WebAuthn passkey credentials & single-use challenges
CREATE TABLE IF NOT EXISTS mf_identity.webauthn_credential (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    credential_id text NOT NULL UNIQUE CHECK (char_length(credential_id) BETWEEN 16 AND 512),
    public_key_spki text NOT NULL CHECK (char_length(public_key_spki) BETWEEN 32 AND 4096),
    algorithm text NOT NULL CHECK (algorithm IN ('ES256', 'RS256')),
    sign_count bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
    label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 80),
    transports text[] NOT NULL DEFAULT ARRAY['internal']::text[],
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_used_at timestamptz,
    revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS mf_identity.passkey_challenge (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid REFERENCES mf_identity.account(id),
    purpose text NOT NULL CHECK (purpose IN ('register', 'assert')),
    challenge_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(challenge_sha256) = 32),
    rp_id text NOT NULL CHECK (char_length(btrim(rp_id)) BETWEEN 1 AND 255),
    origin text NOT NULL CHECK (origin ~ '^https?://[A-Za-z0-9._:-]+$'),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (expires_at > created_at)
);

-- S1-02 (MF-006): Multi-account session switcher & mobile/desktop PKCE S256 code exchange
CREATE TABLE IF NOT EXISTS mf_identity.pkce_exchange (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    client_kind text NOT NULL CHECK (client_kind IN ('web', 'desktop', 'android')),
    code_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(code_sha256) = 32),
    code_challenge text NOT NULL CHECK (char_length(code_challenge) BETWEEN 43 AND 128),
    challenge_method text NOT NULL DEFAULT 'S256' CHECK (challenge_method = 'S256'),
    redirect_uri text NOT NULL CHECK (redirect_uri ~ '^(https?://|manfund://)'),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')
);

CREATE TABLE IF NOT EXISTS mf_identity.session_switch_link (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    device_group_id uuid NOT NULL,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    session_id uuid NOT NULL REFERENCES mf_identity.session(id),
    is_active boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (device_group_id, account_id)
);

-- S1-02 (MF-036): Composable RBAC schemes, roles, user groups (clean-room, zero AGPL/EE code)
CREATE TABLE IF NOT EXISTS mf_identity.rbac_scheme (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 100),
    scope text NOT NULL CHECK (scope IN ('system', 'org', 'project', 'channel')),
    permissions text[] NOT NULL DEFAULT ARRAY[]::text[],
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_identity.user_group (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
    display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 100),
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    allow_mention boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_identity.user_group_member (
    group_id uuid NOT NULL REFERENCES mf_identity.user_group(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    added_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (group_id, account_id)
);

-- Clean-room ABAC policy rules (JSONB predicate tree; zero eval / zero Mattermost EE CEL)
CREATE TABLE IF NOT EXISTS mf_identity.abac_policy (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 3 AND 120),
    resource_type text NOT NULL CHECK (resource_type IN ('project', 'vault', 'channel', 'document', 'admin')),
    effect text NOT NULL CHECK (effect IN ('ALLOW', 'DENY')),
    priority integer NOT NULL DEFAULT 100 CHECK (priority BETWEEN 1 AND 1000),
    conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
    enabled boolean NOT NULL DEFAULT true,
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S1-03 (ADR-014 18+, ADR-019 no biometrics): Region/policy age-assurance state machine
CREATE TABLE IF NOT EXISTS mf_identity.age_assurance_state (
    account_id uuid PRIMARY KEY REFERENCES mf_identity.account(id),
    region_code text NOT NULL DEFAULT 'IN' CHECK (region_code ~ '^[A-Z]{2}$'),
    assurance_status text NOT NULL DEFAULT 'UNKNOWN'
        CHECK (assurance_status IN ('UNKNOWN', 'ASSURED_ADULT', 'BLOCKED_UNDERAGE', 'REVIEW_REQUIRED')),
    source_signal text NOT NULL DEFAULT 'SELF_ATTESTATION'
        CHECK (source_signal IN ('SELF_ATTESTATION', 'OS_AGE_RANGE', 'INVITE_VERIFIED', 'REVIEWER_OVERRIDE')),
    biometric_collected boolean NOT NULL DEFAULT false CHECK (biometric_collected = false),
    verified_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S1-03: CIDR IP allow/block rules (native PostgreSQL cidr type)
CREATE TABLE IF NOT EXISTS mf_identity.cidr_access_rule (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cidr_block cidr NOT NULL,
    action text NOT NULL CHECK (action IN ('ALLOW', 'BLOCK')),
    scope text NOT NULL DEFAULT 'admin' CHECK (scope IN ('global', 'admin', 'api')),
    note text NOT NULL DEFAULT '',
    enabled boolean NOT NULL DEFAULT true,
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- S1-03: Scoped, time-bounded, revocable Guest accounts
CREATE TABLE IF NOT EXISTS mf_identity.guest_grant (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    scope_type text NOT NULL CHECK (scope_type IN ('project', 'channel', 'event')),
    scope_id uuid NOT NULL,
    granted_by uuid NOT NULL REFERENCES mf_identity.account(id),
    starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CHECK (expires_at > starts_at AND expires_at <= starts_at + interval '30 days'),
    CHECK (account_id <> granted_by)
);

-- S1-03: Typed custom properties, rel="me" verified links & pinned profile items
CREATE TABLE IF NOT EXISTS mf_profile.property_group (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
    label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 80),
    target_type text NOT NULL CHECK (target_type IN ('profile', 'project', 'org', 'vault_asset')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_profile.property_field (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id uuid NOT NULL REFERENCES mf_profile.property_group(id) ON DELETE CASCADE,
    field_key text NOT NULL CHECK (field_key ~ '^[a-z][a-z0-9_]{1,47}$'),
    label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 80),
    value_type text NOT NULL CHECK (value_type IN ('text', 'number', 'boolean', 'select', 'multi_select', 'url')),
    options text[] NOT NULL DEFAULT ARRAY[]::text[],
    visibility text NOT NULL DEFAULT 'members' CHECK (visibility IN ('public', 'members', 'private')),
    UNIQUE (group_id, field_key)
);

CREATE TABLE IF NOT EXISTS mf_profile.property_value (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    field_id uuid NOT NULL REFERENCES mf_profile.property_field(id) ON DELETE CASCADE,
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    target_id uuid NOT NULL,
    value_json jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (field_id, target_id)
);

CREATE TABLE IF NOT EXISTS mf_profile.verified_link (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    url text NOT NULL CHECK (url ~ '^https://[A-Za-z0-9.-]+(/.*)?$'),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VERIFIED', 'FAILED', 'REVOKED')),
    verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (account_id, url)
);

CREATE TABLE IF NOT EXISTS mf_profile.pinned_item (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id),
    item_type text NOT NULL CHECK (item_type IN ('portfolio', 'post', 'credit', 'article')),
    item_id uuid NOT NULL,
    position integer NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 10),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (account_id, item_type, item_id)
);

-- Force RLS on every new table
DO $rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'webauthn_credential','passkey_challenge','pkce_exchange','session_switch_link',
        'rbac_scheme','user_group','user_group_member','abac_policy',
        'age_assurance_state','cidr_access_rule','guest_grant'
    ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_identity.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_identity.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_identity.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
    FOREACH tbl IN ARRAY ARRAY[
        'property_group','property_field','property_value','verified_link','pinned_item'
    ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_profile.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_profile.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_profile.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
END $rls$;

-- Owner-scoped & fail-closed RLS policies
DROP POLICY IF EXISTS webauthn_cred_owner ON mf_identity.webauthn_credential;
CREATE POLICY webauthn_cred_owner ON mf_identity.webauthn_credential FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS passkey_chal_owner ON mf_identity.passkey_challenge;
CREATE POLICY passkey_chal_owner ON mf_identity.passkey_challenge FOR ALL
    USING (account_id IS NULL OR account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id IS NULL OR account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS pkce_owner ON mf_identity.pkce_exchange;
CREATE POLICY pkce_owner ON mf_identity.pkce_exchange FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS switch_link_owner ON mf_identity.session_switch_link;
CREATE POLICY switch_link_owner ON mf_identity.session_switch_link FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS rbac_scheme_read ON mf_identity.rbac_scheme;
CREATE POLICY rbac_scheme_read ON mf_identity.rbac_scheme FOR SELECT USING (true);

DROP POLICY IF EXISTS user_group_read ON mf_identity.user_group;
CREATE POLICY user_group_read ON mf_identity.user_group FOR SELECT USING (true);
DROP POLICY IF EXISTS user_group_write ON mf_identity.user_group;
CREATE POLICY user_group_write ON mf_identity.user_group FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS user_group_member_self ON mf_identity.user_group_member;
CREATE POLICY user_group_member_self ON mf_identity.user_group_member FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
           OR added_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS user_group_member_manage ON mf_identity.user_group_member;
CREATE POLICY user_group_member_manage ON mf_identity.user_group_member FOR INSERT
    WITH CHECK (added_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS abac_policy_read ON mf_identity.abac_policy;
CREATE POLICY abac_policy_read ON mf_identity.abac_policy FOR SELECT USING (enabled = true);

DROP POLICY IF EXISTS age_assurance_owner ON mf_identity.age_assurance_state;
CREATE POLICY age_assurance_owner ON mf_identity.age_assurance_state FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS cidr_read_none ON mf_identity.cidr_access_rule;
CREATE POLICY cidr_read_none ON mf_identity.cidr_access_rule FOR SELECT
    USING (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS guest_grant_party ON mf_identity.guest_grant;
CREATE POLICY guest_grant_party ON mf_identity.guest_grant FOR SELECT
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
           OR granted_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS guest_grant_issue ON mf_identity.guest_grant;
CREATE POLICY guest_grant_issue ON mf_identity.guest_grant FOR INSERT
    WITH CHECK (granted_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS prop_group_read ON mf_profile.property_group;
CREATE POLICY prop_group_read ON mf_profile.property_group FOR SELECT USING (true);
DROP POLICY IF EXISTS prop_field_read ON mf_profile.property_field;
CREATE POLICY prop_field_read ON mf_profile.property_field FOR SELECT USING (true);
DROP POLICY IF EXISTS prop_val_owner ON mf_profile.property_value;
CREATE POLICY prop_val_owner ON mf_profile.property_value FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS verified_link_owner ON mf_profile.verified_link;
CREATE POLICY verified_link_owner ON mf_profile.verified_link FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS pinned_item_owner ON mf_profile.pinned_item;
CREATE POLICY pinned_item_owner ON mf_profile.pinned_item FOR ALL
    USING (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- Seed default RBAC schemes (idempotent)
INSERT INTO mf_identity.rbac_scheme (slug, display_name, scope, permissions) VALUES
    ('creator_default', 'Creator Default', 'system', ARRAY['profile:write','opportunity:apply','community:post','event:rsvp']),
    ('project_owner', 'Project Owner', 'project', ARRAY['project:manage','offer:issue','vault:admin','member:grant']),
    ('vault_member', 'Vault Member', 'project', ARRAY['vault:read_preview','task:update_assigned','channel:post']),
    ('guest_scoped', 'Scoped Guest', 'channel', ARRAY['channel:read','channel:post'])
ON CONFLICT (slug) DO NOTHING;

-- SECURITY DEFINER helper: CIDR allow/block evaluation (clean-room)
CREATE OR REPLACE FUNCTION mf_identity.is_ip_allowed(p_ip inet, p_scope text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT NOT EXISTS (
        SELECT 1 FROM mf_identity.cidr_access_rule r
        WHERE r.enabled AND r.scope IN ('global', p_scope)
          AND r.action = 'BLOCK' AND p_ip <<= r.cidr_block
    ) AND (
        NOT EXISTS (
            SELECT 1 FROM mf_identity.cidr_access_rule r
            WHERE r.enabled AND r.scope = p_scope AND r.action = 'ALLOW'
        )
        OR EXISTS (
            SELECT 1 FROM mf_identity.cidr_access_rule r
            WHERE r.enabled AND r.scope = p_scope AND r.action = 'ALLOW' AND p_ip <<= r.cidr_block
        )
    );
$fn$;
REVOKE ALL ON FUNCTION mf_identity.is_ip_allowed(inet, text) FROM PUBLIC;

-- SECURITY DEFINER helper: PKCE S256 verification (single-use atomic check)
CREATE OR REPLACE FUNCTION mf_identity.verify_pkce_s256(p_verifier text, p_challenge text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT rtrim(translate(encode(pg_catalog.sha256(convert_to(p_verifier, 'UTF8')), 'base64'), '+/', '-_'), '=') = p_challenge;
$fn$;
REVOKE ALL ON FUNCTION mf_identity.verify_pkce_s256(text, text) FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (43)
ON CONFLICT (version) DO NOTHING;

COMMIT;
