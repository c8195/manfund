BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 48) THEN
        RAISE EXCEPTION 'Synthetic schema v48 required for Milestone M1';
    END IF;
END
$guard$;

-- 1. Extend WebAuthn credentials for EdDSA & authenticator metadata (MF-005)
ALTER TABLE mf_identity.webauthn_credential
    DROP CONSTRAINT IF EXISTS webauthn_credential_algorithm_check;
ALTER TABLE mf_identity.webauthn_credential
    ADD CONSTRAINT webauthn_credential_algorithm_check
    CHECK (algorithm IN ('ES256', 'RS256', 'EdDSA'));

ALTER TABLE mf_identity.webauthn_credential
    ADD COLUMN IF NOT EXISTS aaguid text,
    ADD COLUMN IF NOT EXISTS device_type text NOT NULL DEFAULT 'singleDevice',
    ADD COLUMN IF NOT EXISTS backed_up boolean NOT NULL DEFAULT false;

ALTER TABLE mf_identity.webauthn_credential
    DROP CONSTRAINT IF EXISTS webauthn_credential_device_type_check;
ALTER TABLE mf_identity.webauthn_credential
    ADD CONSTRAINT webauthn_credential_device_type_check
    CHECK (device_type IN ('singleDevice', 'multiDevice'));

-- 2. Extend RBAC schemes with 23-bit permission mask, hierarchy position, 2FA gate & system flag
ALTER TABLE mf_identity.rbac_scheme
    ADD COLUMN IF NOT EXISTS permission_mask bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS require_2fa boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_system boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

ALTER TABLE mf_identity.rbac_scheme
    DROP CONSTRAINT IF EXISTS rbac_scheme_permission_mask_check;
ALTER TABLE mf_identity.rbac_scheme
    ADD CONSTRAINT rbac_scheme_permission_mask_check CHECK (permission_mask >= 0);

UPDATE mf_identity.rbac_scheme
SET permission_mask = CASE slug
        WHEN 'creator_default' THEN 1048576
        WHEN 'project_owner' THEN 1376256
        WHEN 'vault_member' THEN 1048576
        WHEN 'guest_scoped' THEN 1048576
        ELSE permission_mask
    END,
    position = CASE slug
        WHEN 'creator_default' THEN 10
        WHEN 'project_owner' THEN 50
        WHEN 'vault_member' THEN 20
        WHEN 'guest_scoped' THEN 5
        ELSE position
    END,
    is_system = true,
    updated_at = clock_timestamp()
WHERE slug IN ('creator_default', 'project_owner', 'vault_member', 'guest_scoped')
  AND is_system = false;

-- 3. RBAC assignments (account or user_group bound to a scheme & scope)
CREATE TABLE IF NOT EXISTS mf_identity.rbac_assignment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id uuid NOT NULL REFERENCES mf_identity.rbac_scheme(id) ON DELETE CASCADE,
    subject_type text NOT NULL CHECK (subject_type IN ('account', 'group')),
    subject_id uuid NOT NULL,
    scope_type text NOT NULL CHECK (scope_type IN ('system', 'org', 'project', 'channel')),
    scope_id uuid,
    assigned_by uuid NOT NULL REFERENCES mf_identity.account(id),
    expires_at timestamptz,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE NULLS NOT DISTINCT (scheme_id, subject_type, subject_id, scope_type, scope_id)
);
CREATE INDEX IF NOT EXISTS idx_rbac_assignment_subject
    ON mf_identity.rbac_assignment (subject_type, subject_id)
    WHERE revoked_at IS NULL;

-- 4. Extend ABAC policies & add resource assignments
ALTER TABLE mf_identity.abac_policy
    ADD COLUMN IF NOT EXISTS policy_type text NOT NULL DEFAULT 'permission',
    ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS scope_id uuid,
    ADD COLUMN IF NOT EXISTS imports uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
    ADD COLUMN IF NOT EXISTS actions text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

ALTER TABLE mf_identity.abac_policy
    DROP CONSTRAINT IF EXISTS abac_policy_policy_type_check;
ALTER TABLE mf_identity.abac_policy
    ADD CONSTRAINT abac_policy_policy_type_check
    CHECK (policy_type IN ('parent', 'permission', 'channel', 'project'));

CREATE TABLE IF NOT EXISTS mf_identity.abac_policy_assignment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_id uuid NOT NULL REFERENCES mf_identity.abac_policy(id) ON DELETE CASCADE,
    resource_type text NOT NULL CHECK (resource_type IN ('project', 'vault', 'channel', 'document', 'admin')),
    resource_id uuid NOT NULL,
    assigned_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (policy_id, resource_type, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_abac_assign_resource
    ON mf_identity.abac_policy_assignment (resource_type, resource_id);

-- 5. Server-authoritative Age Assurance region policy configuration (ADR-014 18+, ADR-019 no biometrics)
CREATE TABLE IF NOT EXISTS mf_identity.age_assurance_region_config (
    region_code text PRIMARY KEY CHECK (region_code ~ '^([A-Z]{2}|[*])$'),
    min_age integer NOT NULL DEFAULT 18 CHECK (min_age >= 18),
    aa_required boolean NOT NULL DEFAULT true,
    allows_os_age_range boolean NOT NULL DEFAULT false,
    allows_invite_verified boolean NOT NULL DEFAULT true,
    updated_by uuid REFERENCES mf_identity.account(id),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO mf_identity.age_assurance_region_config (region_code, min_age, aa_required, allows_os_age_range, allows_invite_verified)
VALUES
    ('*', 18, true, false, true),
    ('IN', 18, true, false, true),
    ('US', 18, true, true, true),
    ('GB', 18, true, true, true)
ON CONFLICT (region_code) DO NOTHING;

-- 6. Profile property group ownership & default creator_specs catalog
ALTER TABLE mf_profile.property_group
    ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES mf_identity.account(id);

INSERT INTO mf_profile.property_group (slug, label, target_type)
VALUES ('creator_specs', 'Creator Specs', 'profile')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO mf_profile.property_field (group_id, field_key, label, value_type, options, visibility)
SELECT pg.id, v.field_key, v.label, v.value_type, v.options, v.visibility
FROM mf_profile.property_group pg
CROSS JOIN (
    VALUES
        ('union_affiliation', 'Union Affiliation', 'text', ARRAY[]::text[], 'public'),
        ('camera_package', 'Camera / Gear Package', 'text', ARRAY[]::text[], 'public'),
        ('portfolio_website', 'Portfolio Website', 'url', ARRAY[]::text[], 'public'),
        ('travel_ready', 'Available to Travel', 'boolean', ARRAY[]::text[], 'public')
) AS v(field_key, label, value_type, options, visibility)
WHERE pg.slug = 'creator_specs'
ON CONFLICT (group_id, field_key) DO NOTHING;

-- 7. Verified link worker tracking columns (rel="me")
ALTER TABLE mf_profile.verified_link
    ADD COLUMN IF NOT EXISTS last_checked_at timestamptz,
    ADD COLUMN IF NOT EXISTS failure_reason text,
    ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
    ADD COLUMN IF NOT EXISTS matched_rel_me_href text;

ALTER TABLE mf_profile.verified_link
    DROP CONSTRAINT IF EXISTS verified_link_attempts_check;
ALTER TABLE mf_profile.verified_link
    ADD CONSTRAINT verified_link_attempts_check CHECK (attempts >= 0);

-- 8. Force RLS on all new M1 tables & helper for governance visibility
DO $rls$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['rbac_assignment', 'abac_policy_assignment', 'age_assurance_region_config'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE mf_identity.%I FROM PUBLIC', tbl);
        EXECUTE format('ALTER TABLE mf_identity.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE mf_identity.%I FORCE ROW LEVEL SECURITY', tbl);
    END LOOP;
END $rls$;

CREATE OR REPLACE FUNCTION mf_identity.is_governance_operator(p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT p_account_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM mf_profile.admin_capability g
        WHERE g.account_id = p_account_id
          AND g.capability = 'governance'
          AND g.starts_at <= pg_catalog.clock_timestamp()
          AND g.expires_at > pg_catalog.clock_timestamp()
    );
$fn$;
REVOKE ALL ON FUNCTION mf_identity.is_governance_operator(uuid) FROM PUBLIC;

-- Updated RLS policies
DROP POLICY IF EXISTS user_group_member_self ON mf_identity.user_group_member;
CREATE POLICY user_group_member_self ON mf_identity.user_group_member FOR SELECT
    USING (
        account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR added_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_identity.user_group g
            WHERE g.id = group_id
              AND g.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS user_group_member_manage ON mf_identity.user_group_member;
CREATE POLICY user_group_member_manage ON mf_identity.user_group_member FOR INSERT
    WITH CHECK (
        added_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM mf_identity.user_group g
            WHERE g.id = group_id
              AND g.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS user_group_member_delete ON mf_identity.user_group_member;
CREATE POLICY user_group_member_delete ON mf_identity.user_group_member FOR DELETE
    USING (
        added_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_identity.user_group g
            WHERE g.id = group_id
              AND g.owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

DROP POLICY IF EXISTS guest_grant_revoke ON mf_identity.guest_grant;
CREATE POLICY guest_grant_revoke ON mf_identity.guest_grant FOR UPDATE
    USING (granted_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (granted_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS rbac_assignment_read ON mf_identity.rbac_assignment;
CREATE POLICY rbac_assignment_read ON mf_identity.rbac_assignment FOR SELECT
    USING (
        (subject_type = 'account' AND subject_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
        OR (subject_type = 'group' AND EXISTS (
            SELECT 1 FROM mf_identity.user_group_member m
            WHERE m.group_id = subject_id
              AND m.account_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        ))
        OR assigned_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS abac_policy_read ON mf_identity.abac_policy;
CREATE POLICY abac_policy_read ON mf_identity.abac_policy FOR SELECT
    USING (
        enabled = true
        OR created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS abac_assign_read ON mf_identity.abac_policy_assignment;
CREATE POLICY abac_assign_read ON mf_identity.abac_policy_assignment FOR SELECT
    USING (
        NULLIF(pg_catalog.current_setting('manfund.account_id', true), '') IS NOT NULL
    );

DROP POLICY IF EXISTS age_region_read ON mf_identity.age_assurance_region_config;
CREATE POLICY age_region_read ON mf_identity.age_assurance_region_config FOR SELECT
    USING (true);

DROP POLICY IF EXISTS cidr_read_none ON mf_identity.cidr_access_rule;
CREATE POLICY cidr_read_none ON mf_identity.cidr_access_rule FOR SELECT
    USING (
        created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR mf_identity.is_governance_operator(NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    );

DROP POLICY IF EXISTS prop_group_write ON mf_profile.property_group;
CREATE POLICY prop_group_write ON mf_profile.property_group FOR ALL
    USING (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS prop_field_write ON mf_profile.property_field;
CREATE POLICY prop_field_write ON mf_profile.property_field FOR ALL
    USING (EXISTS (
        SELECT 1 FROM mf_profile.property_group pg
        WHERE pg.id = group_id
          AND pg.created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM mf_profile.property_group pg
        WHERE pg.id = group_id
          AND pg.created_by = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

-- 9. Public security_barrier views for /u/[handle] (strictly matching 0009/0012 guards)
CREATE OR REPLACE VIEW mf_profile.public_property_values WITH (security_barrier = true) AS
SELECT
    pv.owner_id,
    pv.target_id,
    pg.slug AS group_slug,
    pg.label AS group_label,
    pf.field_key,
    pf.label AS field_label,
    pf.value_type,
    pv.value_json
FROM mf_profile.property_value pv
JOIN mf_profile.property_field pf ON pf.id = pv.field_id
JOIN mf_profile.property_group pg ON pg.id = pf.group_id
JOIN mf_identity.account a ON a.id = pv.owner_id
WHERE pf.visibility = 'public'
  AND pg.target_type = 'profile'
  AND a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND pv.owner_id::text = pg_catalog.current_setting('manfund.public_target', true)
  AND NOT EXISTS (
      SELECT FROM mf_profile.safety_block b
      WHERE (b.blocker_id = pv.owner_id AND b.blocked_id::text = pg_catalog.current_setting('manfund.account_id', true))
         OR (b.blocked_id = pv.owner_id AND b.blocker_id::text = pg_catalog.current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_profile.public_property_values FROM PUBLIC;

CREATE OR REPLACE VIEW mf_profile.public_verified_links WITH (security_barrier = true) AS
SELECT
    vl.id,
    vl.account_id,
    vl.url,
    vl.verified_at
FROM mf_profile.verified_link vl
JOIN mf_identity.account a ON a.id = vl.account_id
WHERE vl.status = 'VERIFIED'
  AND a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND vl.account_id::text = pg_catalog.current_setting('manfund.public_target', true)
  AND NOT EXISTS (
      SELECT FROM mf_profile.safety_block b
      WHERE (b.blocker_id = vl.account_id AND b.blocked_id::text = pg_catalog.current_setting('manfund.account_id', true))
         OR (b.blocked_id = vl.account_id AND b.blocker_id::text = pg_catalog.current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_profile.public_verified_links FROM PUBLIC;

CREATE OR REPLACE VIEW mf_profile.public_pinned_items WITH (security_barrier = true) AS
SELECT
    pi.id,
    pi.account_id,
    pi.item_type,
    pi.item_id,
    pi.position,
    CASE pi.item_type
        WHEN 'portfolio' THEN (
            SELECT p.title FROM mf_profile.portfolio_item p
            WHERE p.id = pi.item_id AND p.account_id = pi.account_id
              AND p.scan_status = 'CLEAN' AND p.rights_declared AND p.preview_allowed
        )
        WHEN 'credit' THEN (
            SELECT sc.role_title || ' — ' || sc.project_title FROM mf_orgs.screen_credit sc
            WHERE sc.id = pi.item_id AND sc.account_id = pi.account_id
              AND sc.status = 'VERIFIED'
        )
        WHEN 'article' THEN (
            SELECT ar.title FROM mf_community.article ar
            WHERE ar.id = pi.item_id AND ar.author_id = pi.account_id
              AND ar.status = 'PUBLISHED'
        )
        WHEN 'post' THEN (
            SELECT COALESCE(NULLIF(btrim(fp.title), ''), NULLIF(btrim(left(fp.body, 80)), ''), 'Public post')
            FROM mf_community.feed_post fp
            WHERE fp.id = pi.item_id AND fp.author_id = pi.account_id
              AND fp.visibility = 'PUBLIC' AND fp.moderation_state = 'VISIBLE'
        )
    END AS title
FROM mf_profile.pinned_item pi
JOIN mf_identity.account a ON a.id = pi.account_id
WHERE a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND pi.account_id::text = pg_catalog.current_setting('manfund.public_target', true)
  AND NOT EXISTS (
      SELECT FROM mf_profile.safety_block b
      WHERE (b.blocker_id = pi.account_id AND b.blocked_id::text = pg_catalog.current_setting('manfund.account_id', true))
         OR (b.blocked_id = pi.account_id AND b.blocker_id::text = pg_catalog.current_setting('manfund.account_id', true))
  )
  AND (
      (pi.item_type = 'portfolio' AND EXISTS (
          SELECT 1 FROM mf_profile.portfolio_item p
          WHERE p.id = pi.item_id AND p.account_id = pi.account_id
            AND p.scan_status = 'CLEAN' AND p.rights_declared AND p.preview_allowed
      ))
      OR (pi.item_type = 'credit' AND EXISTS (
          SELECT 1 FROM mf_orgs.screen_credit sc
          WHERE sc.id = pi.item_id AND sc.account_id = pi.account_id
            AND sc.status = 'VERIFIED'
      ))
      OR (pi.item_type = 'article' AND EXISTS (
          SELECT 1 FROM mf_community.article ar
          WHERE ar.id = pi.item_id AND ar.author_id = pi.account_id
            AND ar.status = 'PUBLISHED'
      ))
      OR (pi.item_type = 'post' AND EXISTS (
          SELECT 1 FROM mf_community.feed_post fp
          WHERE fp.id = pi.item_id AND fp.author_id = pi.account_id
            AND fp.visibility = 'PUBLIC' AND fp.moderation_state = 'VISIBLE'
      ))
  );
REVOKE ALL ON mf_profile.public_pinned_items FROM PUBLIC;

-- 10. SECURITY DEFINER RPCs (all SET search_path = pg_catalog, REVOKE ALL FROM PUBLIC)

-- 10.1 Issue unauthenticated passkey login challenge (account_id = NULL, purpose = 'assert')
CREATE OR REPLACE FUNCTION mf_identity.issue_passkey_login_challenge(
    p_challenge_sha256 bytea, p_rp_id text, p_origin text, p_expires_at timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_id uuid;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_challenge_sha256 IS NULL OR octet_length(p_challenge_sha256) <> 32
       OR p_expires_at IS NULL OR p_expires_at <= pg_catalog.clock_timestamp()
       OR p_expires_at > pg_catalog.clock_timestamp() + interval '15 minutes' THEN
        RAISE EXCEPTION 'INVALID_CHALLENGE' USING ERRCODE = '22023';
    END IF;
    INSERT INTO mf_identity.passkey_challenge (account_id, purpose, challenge_sha256, rp_id, origin, expires_at)
    VALUES (NULL, 'assert', p_challenge_sha256, p_rp_id, p_origin, p_expires_at)
    RETURNING id INTO v_id;
    RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.issue_passkey_login_challenge(bytea, text, text, timestamptz) FROM PUBLIC;

-- 10.2 Atomically consume unauthenticated login challenge and look up passkey without exposing table
CREATE OR REPLACE FUNCTION mf_identity.lookup_passkey_for_login(
    p_credential_id text, p_challenge_sha256 bytea
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_chal mf_identity.passkey_challenge;
    v_cred mf_identity.webauthn_credential;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_identity.passkey_challenge
    SET consumed_at = pg_catalog.clock_timestamp()
    WHERE challenge_sha256 = p_challenge_sha256
      AND account_id IS NULL
      AND purpose = 'assert'
      AND consumed_at IS NULL
      AND expires_at > pg_catalog.clock_timestamp()
    RETURNING * INTO v_chal;

    IF v_chal.id IS NULL THEN
        RETURN jsonb_build_object('found', false, 'reason', 'CHALLENGE_INVALID_OR_EXPIRED');
    END IF;

    SELECT c.* INTO v_cred
    FROM mf_identity.webauthn_credential c
    JOIN mf_identity.account a ON a.id = c.account_id
    WHERE c.credential_id = p_credential_id
      AND c.revoked_at IS NULL
      AND a.lifecycle_status = 'ACTIVE';

    IF v_cred.id IS NULL THEN
        RETURN jsonb_build_object('found', false, 'reason', 'CREDENTIAL_NOT_FOUND', 'rpId', v_chal.rp_id, 'origin', v_chal.origin);
    END IF;

    RETURN jsonb_build_object(
        'found', true,
        'credentialUuid', v_cred.id,
        'accountId', v_cred.account_id,
        'publicKeySpki', v_cred.public_key_spki,
        'algorithm', v_cred.algorithm,
        'signCount', v_cred.sign_count,
        'rpId', v_chal.rp_id,
        'origin', v_chal.origin
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.lookup_passkey_for_login(text, bytea) FROM PUBLIC;

-- 10.3 Complete passkey login: lock credential, enforce signCount monotonicity, create session
CREATE OR REPLACE FUNCTION mf_identity.complete_passkey_login(
    p_credential_uuid uuid, p_next_sign_count bigint, p_device_id text, p_new_token_sha256 bytea
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_cred mf_identity.webauthn_credential;
    v_acct mf_identity.account;
    v_ext mf_identity.external_identity;
    v_session_id uuid;
    v_expires timestamptz;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_new_token_sha256 IS NULL OR octet_length(p_new_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_TOKEN' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_cred
    FROM mf_identity.webauthn_credential
    WHERE id = p_credential_uuid AND revoked_at IS NULL
    FOR UPDATE;
    IF v_cred.id IS NULL THEN
        RAISE EXCEPTION 'CREDENTIAL_NOT_FOUND' USING ERRCODE = '42501';
    END IF;

    IF NOT ((v_cred.sign_count = 0 AND p_next_sign_count >= 0) OR (v_cred.sign_count > 0 AND p_next_sign_count > v_cred.sign_count)) THEN
        RAISE EXCEPTION 'SIGN_COUNT_REGRESSION' USING ERRCODE = '23514';
    END IF;

    UPDATE mf_identity.webauthn_credential
    SET sign_count = p_next_sign_count, last_used_at = pg_catalog.clock_timestamp()
    WHERE id = v_cred.id;

    SELECT * INTO v_acct FROM mf_identity.account WHERE id = v_cred.account_id FOR UPDATE;
    IF v_acct.id IS NULL OR v_acct.lifecycle_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_ext
    FROM mf_identity.external_identity
    WHERE account_id = v_acct.id AND subject_expires_at > pg_catalog.clock_timestamp()
    ORDER BY subject_expires_at DESC, issuer ASC, subject ASC
    LIMIT 1;
    IF v_ext.account_id IS NULL THEN
        RAISE EXCEPTION 'EXTERNAL_IDENTITY_EXPIRED' USING ERRCODE = '42501';
    END IF;

    v_session_id := pg_catalog.gen_random_uuid();
    v_expires := LEAST(pg_catalog.clock_timestamp() + interval '1 hour', v_ext.subject_expires_at);
    INSERT INTO mf_identity.session (
        id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch
    ) VALUES (
        v_session_id, v_acct.id, v_ext.issuer, v_ext.subject, v_ext.audience,
        v_expires, p_new_token_sha256, nullif(btrim(p_device_id), ''), v_acct.revocation_epoch
    );

    INSERT INTO mf_identity.security_event (account_id, event_type, summary, metadata)
    VALUES (
        v_acct.id, 'passkey.login', 'Signed in with WebAuthn passkey',
        jsonb_build_object('credentialId', v_cred.id, 'sessionId', v_session_id)
    );

    RETURN jsonb_build_object(
        'accountId', v_acct.id,
        'sessionId', v_session_id,
        'expiresAt', v_expires,
        'epoch', v_acct.revocation_epoch
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.complete_passkey_login(uuid, bigint, text, bytea) FROM PUBLIC;

-- 10.4 Atomic PKCE S256 authorization code exchange
CREATE OR REPLACE FUNCTION mf_identity.exchange_pkce_code(
    p_code_sha256 bytea, p_code_verifier text, p_redirect_uri text, p_device_id text, p_new_token_sha256 bytea
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_pkce mf_identity.pkce_exchange;
    v_acct mf_identity.account;
    v_ext mf_identity.external_identity;
    v_session_id uuid;
    v_expires timestamptz;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;
    IF p_new_token_sha256 IS NULL OR octet_length(p_new_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_TOKEN' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_pkce
    FROM mf_identity.pkce_exchange
    WHERE code_sha256 = p_code_sha256
    FOR UPDATE;

    IF v_pkce.id IS NULL
       OR v_pkce.consumed_at IS NOT NULL
       OR v_pkce.expires_at <= pg_catalog.clock_timestamp()
       OR v_pkce.redirect_uri IS DISTINCT FROM p_redirect_uri
       OR p_code_verifier IS NULL
       OR char_length(p_code_verifier) < 43
       OR char_length(p_code_verifier) > 128
       OR NOT mf_identity.verify_pkce_s256(p_code_verifier, v_pkce.code_challenge) THEN
        RAISE EXCEPTION 'PKCE_INVALID' USING ERRCODE = '28P01';
    END IF;

    SELECT * INTO v_acct FROM mf_identity.account WHERE id = v_pkce.account_id FOR UPDATE;
    IF v_acct.id IS NULL OR v_acct.lifecycle_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_ext
    FROM mf_identity.external_identity
    WHERE account_id = v_acct.id AND subject_expires_at > pg_catalog.clock_timestamp()
    ORDER BY subject_expires_at DESC, issuer ASC, subject ASC
    LIMIT 1;
    IF v_ext.account_id IS NULL THEN
        RAISE EXCEPTION 'EXTERNAL_IDENTITY_EXPIRED' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_identity.pkce_exchange
    SET consumed_at = pg_catalog.clock_timestamp()
    WHERE id = v_pkce.id;

    v_session_id := pg_catalog.gen_random_uuid();
    v_expires := LEAST(pg_catalog.clock_timestamp() + interval '1 hour', v_ext.subject_expires_at);
    INSERT INTO mf_identity.session (
        id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch
    ) VALUES (
        v_session_id, v_acct.id, v_ext.issuer, v_ext.subject, v_ext.audience,
        v_expires, p_new_token_sha256, nullif(btrim(p_device_id), ''), v_acct.revocation_epoch
    );

    INSERT INTO mf_identity.security_event (account_id, event_type, summary, metadata)
    VALUES (
        v_acct.id, 'pkce.exchanged', 'Exchanged PKCE S256 authorization code for session',
        jsonb_build_object('clientKind', v_pkce.client_kind, 'sessionId', v_session_id)
    );

    RETURN jsonb_build_object(
        'accountId', v_acct.id,
        'sessionId', v_session_id,
        'expiresAt', v_expires,
        'epoch', v_acct.revocation_epoch,
        'clientKind', v_pkce.client_kind
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.exchange_pkce_code(bytea, text, text, text, bytea) FROM PUBLIC;

-- 10.5 Multi-account switcher: link / list / switch / unlink
CREATE OR REPLACE FUNCTION mf_identity.list_switchable_accounts(
    p_bearer bytea, p_device_group_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
BEGIN
    IF p_device_group_id IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM mf_identity.session_switch_link l
        JOIN mf_identity.session s ON s.id = l.session_id
        JOIN mf_identity.account a ON a.id = s.account_id
        JOIN mf_identity.external_identity e ON e.account_id = s.account_id AND e.issuer = s.issuer AND e.subject = s.subject AND e.audience = s.audience
        WHERE l.device_group_id = p_device_group_id
          AND l.account_id = actor
          AND s.revoked_at IS NULL
          AND s.expires_at > pg_catalog.clock_timestamp()
          AND s.epoch = a.revocation_epoch
          AND a.lifecycle_status = 'ACTIVE'
          AND e.subject_expires_at > pg_catalog.clock_timestamp()
    ) THEN
        RETURN '[]'::jsonb;
    END IF;

    RETURN coalesce((
        SELECT jsonb_agg(
            jsonb_build_object(
                'accountId', l.account_id,
                'handle', h.handle_canonical,
                'stageName', coalesce(p.stage_name, h.handle_canonical, 'Creator'),
                'isActive', l.is_active,
                'sessionExpiresAt', s.expires_at
            )
            ORDER BY l.is_active DESC, l.created_at ASC
        )
        FROM mf_identity.session_switch_link l
        JOIN mf_identity.session s ON s.id = l.session_id
        JOIN mf_identity.account a ON a.id = s.account_id
        JOIN mf_identity.external_identity e ON e.account_id = s.account_id AND e.issuer = s.issuer AND e.subject = s.subject AND e.audience = s.audience
        LEFT JOIN mf_profile.person_profile p ON p.account_id = l.account_id
        LEFT JOIN mf_profile.handle_reservation h ON h.account_id = l.account_id
        WHERE l.device_group_id = p_device_group_id
          AND s.revoked_at IS NULL
          AND s.expires_at > pg_catalog.clock_timestamp()
          AND s.epoch = a.revocation_epoch
          AND a.lifecycle_status = 'ACTIVE'
          AND e.subject_expires_at > pg_catalog.clock_timestamp()
    ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.list_switchable_accounts(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.link_session_to_device_group(
    p_bearer bytea, p_device_group_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_session_id uuid;
    v_group_id uuid := coalesce(p_device_group_id, pg_catalog.gen_random_uuid());
    v_accounts jsonb;
BEGIN
    SELECT id INTO v_session_id
    FROM mf_identity.session
    WHERE token_sha256 = p_bearer AND revoked_at IS NULL
    LIMIT 1;
    IF v_session_id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    INSERT INTO mf_identity.session_switch_link (device_group_id, account_id, session_id, is_active)
    VALUES (v_group_id, actor, v_session_id, true)
    ON CONFLICT (device_group_id, account_id) DO UPDATE
    SET session_id = EXCLUDED.session_id,
        is_active = true;

    UPDATE mf_identity.session_switch_link
    SET is_active = (account_id = actor)
    WHERE device_group_id = v_group_id;

    v_accounts := mf_identity.list_switchable_accounts(p_bearer, v_group_id);
    RETURN jsonb_build_object('deviceGroupId', v_group_id, 'accounts', v_accounts);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.link_session_to_device_group(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.switch_device_account(
    p_bearer bytea, p_device_group_id uuid, p_target_account_id uuid, p_new_token_sha256 bytea
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_target_link mf_identity.session_switch_link;
    v_target_sess mf_identity.session;
    v_target_acct mf_identity.account;
    v_ext mf_identity.external_identity;
    v_new_session_id uuid;
    v_expires timestamptz;
    v_handle text;
    v_stage text;
BEGIN
    IF p_device_group_id IS NULL OR p_target_account_id IS NULL
       OR p_new_token_sha256 IS NULL OR octet_length(p_new_token_sha256) <> 32 THEN
        RAISE EXCEPTION 'INVALID_SWITCH_REQUEST' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM mf_identity.session_switch_link l
        JOIN mf_identity.session s ON s.id = l.session_id
        JOIN mf_identity.account a ON a.id = s.account_id
        WHERE l.device_group_id = p_device_group_id
          AND l.account_id = actor
          AND s.revoked_at IS NULL
          AND s.expires_at > pg_catalog.clock_timestamp()
          AND s.epoch = a.revocation_epoch
          AND a.lifecycle_status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'DEVICE_GROUP_FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_target_link
    FROM mf_identity.session_switch_link
    WHERE device_group_id = p_device_group_id AND account_id = p_target_account_id
    FOR UPDATE;
    IF v_target_link.id IS NULL THEN
        RAISE EXCEPTION 'TARGET_NOT_LINKED' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_target_sess FROM mf_identity.session WHERE id = v_target_link.session_id;
    SELECT * INTO v_target_acct FROM mf_identity.account WHERE id = p_target_account_id FOR UPDATE;
    IF v_target_sess.id IS NULL
       OR v_target_sess.revoked_at IS NOT NULL
       OR v_target_sess.expires_at <= pg_catalog.clock_timestamp()
       OR v_target_acct.id IS NULL
       OR v_target_acct.lifecycle_status <> 'ACTIVE'
       OR v_target_sess.epoch IS DISTINCT FROM v_target_acct.revocation_epoch THEN
        RAISE EXCEPTION 'TARGET_SESSION_EXPIRED' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_ext
    FROM mf_identity.external_identity
    WHERE account_id = v_target_acct.id
      AND issuer = v_target_sess.issuer
      AND subject = v_target_sess.subject
      AND audience = v_target_sess.audience
      AND subject_expires_at > pg_catalog.clock_timestamp();
    IF v_ext.account_id IS NULL THEN
        RAISE EXCEPTION 'EXTERNAL_IDENTITY_EXPIRED' USING ERRCODE = '42501';
    END IF;

    v_new_session_id := pg_catalog.gen_random_uuid();
    v_expires := LEAST(pg_catalog.clock_timestamp() + interval '1 hour', v_ext.subject_expires_at);

    INSERT INTO mf_identity.session (
        id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch
    ) VALUES (
        v_new_session_id, v_target_acct.id, v_ext.issuer, v_ext.subject, v_ext.audience,
        v_expires, p_new_token_sha256, v_target_sess.device_id, v_target_acct.revocation_epoch
    );

    UPDATE mf_identity.session_switch_link
    SET session_id = CASE WHEN account_id = p_target_account_id THEN v_new_session_id ELSE session_id END,
        is_active = (account_id = p_target_account_id)
    WHERE device_group_id = p_device_group_id;

    INSERT INTO mf_identity.security_event (account_id, event_type, summary, metadata)
    VALUES (
        v_target_acct.id, 'session.switched', 'Switched active device-group account',
        jsonb_build_object('deviceGroupId', p_device_group_id, 'fromAccountId', actor, 'sessionId', v_new_session_id)
    );

    SELECT h.handle_canonical, p.stage_name INTO v_handle, v_stage
    FROM mf_identity.account a
    LEFT JOIN mf_profile.handle_reservation h ON h.account_id = a.id
    LEFT JOIN mf_profile.person_profile p ON p.account_id = a.id
    WHERE a.id = v_target_acct.id;

    RETURN jsonb_build_object(
        'accountId', v_target_acct.id,
        'sessionId', v_new_session_id,
        'expiresAt', v_expires,
        'epoch', v_target_acct.revocation_epoch,
        'handle', v_handle,
        'stageName', coalesce(v_stage, v_handle, 'Creator')
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.switch_device_account(bytea, uuid, uuid, bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.unlink_device_account(
    p_bearer bytea, p_device_group_id uuid, p_target_account_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_target uuid := coalesce(p_target_account_id, actor);
    v_remaining integer;
BEGIN
    IF p_device_group_id IS NULL THEN
        RETURN jsonb_build_object('remainingCount', 0);
    END IF;
    IF v_target <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    DELETE FROM mf_identity.session_switch_link
    WHERE device_group_id = p_device_group_id AND account_id = actor;

    SELECT count(*)::int INTO v_remaining
    FROM mf_identity.session_switch_link l
    JOIN mf_identity.session s ON s.id = l.session_id
    JOIN mf_identity.account a ON a.id = s.account_id
    WHERE l.device_group_id = p_device_group_id
      AND s.revoked_at IS NULL
      AND s.expires_at > pg_catalog.clock_timestamp()
      AND s.epoch = a.revocation_epoch
      AND a.lifecycle_status = 'ACTIVE';

    RETURN jsonb_build_object('remainingCount', coalesce(v_remaining, 0));
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.unlink_device_account(bytea, uuid, uuid) FROM PUBLIC;

-- 10.6 Active guest grant predicate
CREATE OR REPLACE FUNCTION mf_identity.has_active_guest_grant(
    p_account_id uuid, p_scope_type text, p_scope_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT EXISTS (
        SELECT 1 FROM mf_identity.guest_grant g
        WHERE g.account_id = p_account_id
          AND g.scope_type = p_scope_type
          AND g.scope_id = p_scope_id
          AND g.revoked_at IS NULL
          AND g.starts_at <= pg_catalog.clock_timestamp()
          AND g.expires_at > pg_catalog.clock_timestamp()
    );
$fn$;
REVOKE ALL ON FUNCTION mf_identity.has_active_guest_grant(uuid, text, uuid) FROM PUBLIC;

-- 10.7 Governance RBAC scheme & assignment management RPCs
CREATE OR REPLACE FUNCTION mf_identity.manage_rbac_scheme(
    p_bearer bytea, p_op text, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_op text := upper(coalesce(p_op, ''));
    v_row mf_identity.rbac_scheme;
    v_perms text[];
BEGIN
    v_perms := coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_payload->'permissions', '[]'::jsonb))), ARRAY[]::text[]);
    IF v_op = 'CREATE' THEN
        INSERT INTO mf_identity.rbac_scheme (
            slug, display_name, scope, permissions, permission_mask, position, require_2fa, is_system
        ) VALUES (
            p_payload->>'slug',
            btrim(coalesce(p_payload->>'displayName', '')),
            coalesce(p_payload->>'scope', 'project'),
            v_perms,
            coalesce((p_payload->>'permissionMask')::bigint, 0),
            coalesce((p_payload->>'position')::integer, 0),
            coalesce((p_payload->>'require2fa')::boolean, false),
            false
        ) RETURNING * INTO v_row;
    ELSIF v_op = 'UPDATE' THEN
        SELECT * INTO v_row FROM mf_identity.rbac_scheme WHERE id = (p_payload->>'id')::uuid FOR UPDATE;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'SCHEME_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        UPDATE mf_identity.rbac_scheme
        SET display_name = coalesce(nullif(btrim(p_payload->>'displayName'), ''), display_name),
            scope = CASE WHEN v_row.is_system THEN scope ELSE coalesce(p_payload->>'scope', scope) END,
            permissions = CASE WHEN p_payload ? 'permissions' THEN v_perms ELSE permissions END,
            permission_mask = coalesce((p_payload->>'permissionMask')::bigint, permission_mask),
            position = coalesce((p_payload->>'position')::integer, position),
            require_2fa = coalesce((p_payload->>'require2fa')::boolean, require_2fa),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_row.id
        RETURNING * INTO v_row;
    ELSIF v_op = 'DELETE' THEN
        SELECT * INTO v_row FROM mf_identity.rbac_scheme WHERE id = (p_payload->>'id')::uuid FOR UPDATE;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'SCHEME_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        IF v_row.is_system THEN
            RAISE EXCEPTION 'SYSTEM_SCHEME_PROTECTED' USING ERRCODE = '42501';
        END IF;
        DELETE FROM mf_identity.rbac_scheme WHERE id = v_row.id;
        PERFORM mf_engagements.append_audit(actor::text, 'rbac:scheme', 'rbac.scheme.delete', 'ALLOW', 'scheme=' || v_row.id::text);
        RETURN jsonb_build_object('deleted', true, 'id', v_row.id);
    ELSE
        RAISE EXCEPTION 'INVALID_OP' USING ERRCODE = '22023';
    END IF;

    PERFORM mf_engagements.append_audit(actor::text, 'rbac:scheme', 'rbac.scheme.' || lower(v_op), 'ALLOW', 'scheme=' || v_row.id::text);
    RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.manage_rbac_scheme(bytea, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.manage_rbac_assignment(
    p_bearer bytea, p_op text, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_op text := upper(coalesce(p_op, ''));
    v_row mf_identity.rbac_assignment;
    v_scheme_id uuid;
    v_subject_type text;
    v_subject_id uuid;
    v_scope_type text;
    v_scope_id uuid;
BEGIN
    IF v_op = 'ASSIGN' THEN
        v_scheme_id := (p_payload->>'schemeId')::uuid;
        v_subject_type := p_payload->>'subjectType';
        v_subject_id := (p_payload->>'subjectId')::uuid;
        v_scope_type := coalesce(p_payload->>'scopeType', 'system');
        v_scope_id := nullif(p_payload->>'scopeId', '')::uuid;

        INSERT INTO mf_identity.rbac_assignment (
            scheme_id, subject_type, subject_id, scope_type, scope_id, assigned_by, expires_at, revoked_at
        ) VALUES (
            v_scheme_id, v_subject_type, v_subject_id, v_scope_type, v_scope_id, actor,
            nullif(p_payload->>'expiresAt', '')::timestamptz, NULL
        )
        ON CONFLICT (scheme_id, subject_type, subject_id, scope_type, scope_id) DO UPDATE
        SET assigned_by = actor,
            expires_at = EXCLUDED.expires_at,
            revoked_at = NULL
        RETURNING * INTO v_row;

        PERFORM mf_engagements.append_audit(actor::text, 'rbac:assign', 'rbac.assignment.assign', 'ALLOW', 'id=' || v_row.id::text);
        RETURN to_jsonb(v_row);
    ELSIF v_op = 'REVOKE' THEN
        UPDATE mf_identity.rbac_assignment
        SET revoked_at = pg_catalog.clock_timestamp()
        WHERE id = (p_payload->>'id')::uuid AND revoked_at IS NULL
        RETURNING * INTO v_row;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'ASSIGNMENT_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        PERFORM mf_engagements.append_audit(actor::text, 'rbac:assign', 'rbac.assignment.revoke', 'ALLOW', 'id=' || v_row.id::text);
        RETURN to_jsonb(v_row);
    ELSE
        RAISE EXCEPTION 'INVALID_OP' USING ERRCODE = '22023';
    END IF;
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.manage_rbac_assignment(bytea, text, jsonb) FROM PUBLIC;

-- 10.8 ABAC policy CRUD + assignment with scope-escalation guard & preserveSystemManagedFields
CREATE OR REPLACE FUNCTION mf_identity.manage_abac_policy(
    p_bearer bytea, p_op text, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_gov boolean := false;
    v_op text := upper(coalesce(p_op, ''));
    v_row mf_identity.abac_policy;
    v_assign mf_identity.abac_policy_assignment;
    v_policy_type text;
    v_resource_type text;
    v_scope text;
    v_scope_id uuid;
    v_res_id uuid;
    v_actions text[];
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM mf_identity.session s
        JOIN mf_identity.mfa_assertion m
          ON m.session_id = s.id AND m.account_id = s.account_id
         AND m.issuer = s.issuer AND m.subject = s.subject AND m.audience = s.audience
        JOIN mf_profile.admin_capability g
          ON g.account_id = s.account_id AND g.capability = 'governance'
        WHERE s.token_sha256 = p_bearer
          AND m.revoked_at IS NULL
          AND m.verified_at BETWEEN pg_catalog.clock_timestamp() - interval '5 minutes' AND pg_catalog.clock_timestamp()
          AND m.expires_at > pg_catalog.clock_timestamp()
          AND m.amr && ARRAY['totp', 'otp', 'mfa']
          AND g.starts_at <= pg_catalog.clock_timestamp()
          AND g.expires_at > pg_catalog.clock_timestamp()
    ) INTO v_is_gov;

    IF v_op = 'CREATE' THEN
        v_policy_type := coalesce(p_payload->>'policyType', 'permission');
        v_resource_type := coalesce(p_payload->>'resourceType', 'project');
        v_scope := coalesce(p_payload->>'scope', '');
        v_scope_id := nullif(p_payload->>'scopeId', '')::uuid;
        v_actions := coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_payload->'actions', '[]'::jsonb))), ARRAY[]::text[]);

        IF NOT v_is_gov THEN
            IF v_policy_type NOT IN ('project', 'channel')
               OR v_resource_type NOT IN ('project', 'channel')
               OR v_scope <> v_policy_type
               OR v_scope_id IS NULL THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
            IF v_policy_type = 'project' AND NOT EXISTS (
                SELECT 1 FROM mf_opportunities.project pr WHERE pr.id = v_scope_id AND pr.owner_id = actor
            ) THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
            IF v_policy_type = 'channel' AND NOT mf_community.is_channel_admin(v_scope_id, actor) THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
        END IF;

        -- System-managed parent imports start empty on create (assigned strictly via ASSIGN/ADD_IMPORT)
        INSERT INTO mf_identity.abac_policy (
            name, resource_type, effect, priority, conditions, enabled, created_by,
            policy_type, scope, scope_id, imports, actions
        ) VALUES (
            btrim(coalesce(p_payload->>'name', '')),
            v_resource_type,
            coalesce(p_payload->>'effect', 'DENY'),
            coalesce((p_payload->>'priority')::integer, 100),
            coalesce(p_payload->'conditions', '{}'::jsonb),
            coalesce((p_payload->>'enabled')::boolean, true),
            actor,
            v_policy_type,
            v_scope,
            v_scope_id,
            ARRAY[]::uuid[],
            v_actions
        ) RETURNING * INTO v_row;

        PERFORM mf_engagements.append_audit(actor::text, 'abac:policy', 'abac.policy.create', 'ALLOW', 'policy=' || v_row.id::text);
        RETURN to_jsonb(v_row);

    ELSIF v_op = 'UPDATE' THEN
        SELECT * INTO v_row FROM mf_identity.abac_policy WHERE id = (p_payload->>'id')::uuid FOR UPDATE;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'POLICY_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        IF NOT v_is_gov THEN
            IF v_row.created_by <> actor OR v_row.policy_type NOT IN ('project', 'channel') THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
            IF (p_payload ? 'resourceType' AND p_payload->>'resourceType' NOT IN ('project', 'channel')) THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
        END IF;

        -- Authoritative preserveSystemManagedFields: imports, scope, scope_id stay pinned to stored values
        v_actions := coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_payload->'actions', '[]'::jsonb))), v_row.actions);
        UPDATE mf_identity.abac_policy
        SET name = coalesce(nullif(btrim(p_payload->>'name'), ''), name),
            resource_type = coalesce(p_payload->>'resourceType', resource_type),
            effect = coalesce(p_payload->>'effect', effect),
            priority = coalesce((p_payload->>'priority')::integer, priority),
            conditions = coalesce(p_payload->'conditions', conditions),
            enabled = coalesce((p_payload->>'enabled')::boolean, enabled),
            actions = CASE WHEN p_payload ? 'actions' THEN v_actions ELSE actions END,
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_row.id
        RETURNING * INTO v_row;

        PERFORM mf_engagements.append_audit(actor::text, 'abac:policy', 'abac.policy.update', 'ALLOW', 'policy=' || v_row.id::text);
        RETURN to_jsonb(v_row);

    ELSIF v_op = 'DELETE' THEN
        SELECT * INTO v_row FROM mf_identity.abac_policy WHERE id = (p_payload->>'id')::uuid FOR UPDATE;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'POLICY_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        IF NOT v_is_gov AND (v_row.created_by <> actor OR v_row.policy_type NOT IN ('project', 'channel')) THEN
            RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
        END IF;
        IF EXISTS (SELECT 1 FROM mf_identity.abac_policy_assignment a WHERE a.policy_id = v_row.id)
           OR EXISTS (SELECT 1 FROM mf_identity.abac_policy p2 WHERE v_row.id = ANY(p2.imports)) THEN
            RAISE EXCEPTION 'POLICY_IN_USE' USING ERRCODE = '23P01';
        END IF;
        DELETE FROM mf_identity.abac_policy WHERE id = v_row.id;
        PERFORM mf_engagements.append_audit(actor::text, 'abac:policy', 'abac.policy.delete', 'ALLOW', 'policy=' || v_row.id::text);
        RETURN jsonb_build_object('deleted', true, 'id', v_row.id);

    ELSIF v_op = 'ASSIGN' THEN
        SELECT * INTO v_row FROM mf_identity.abac_policy WHERE id = (p_payload->>'policyId')::uuid;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'POLICY_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        v_resource_type := p_payload->>'resourceType';
        v_res_id := (p_payload->>'resourceId')::uuid;

        IF NOT v_is_gov THEN
            IF v_resource_type NOT IN ('project', 'channel')
               OR v_row.policy_type NOT IN ('project', 'channel')
               OR v_row.created_by <> actor THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
            IF v_resource_type = 'project' AND NOT EXISTS (
                SELECT 1 FROM mf_opportunities.project pr WHERE pr.id = v_res_id AND pr.owner_id = actor
            ) THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
            IF v_resource_type = 'channel' AND NOT mf_community.is_channel_admin(v_res_id, actor) THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
        END IF;

        INSERT INTO mf_identity.abac_policy_assignment (policy_id, resource_type, resource_id, assigned_by)
        VALUES (v_row.id, v_resource_type, v_res_id, actor)
        ON CONFLICT (policy_id, resource_type, resource_id) DO NOTHING
        RETURNING * INTO v_assign;

        IF v_assign.id IS NULL THEN
            SELECT * INTO v_assign FROM mf_identity.abac_policy_assignment
            WHERE policy_id = v_row.id AND resource_type = v_resource_type AND resource_id = v_res_id;
        END IF;
        PERFORM mf_engagements.append_audit(actor::text, 'abac:assign', 'abac.policy.assign', 'ALLOW', 'policy=' || v_row.id::text || ' res=' || v_res_id::text);
        RETURN to_jsonb(v_assign);

    ELSIF v_op = 'UNASSIGN' THEN
        SELECT * INTO v_row FROM mf_identity.abac_policy WHERE id = (p_payload->>'policyId')::uuid;
        v_resource_type := p_payload->>'resourceType';
        v_res_id := (p_payload->>'resourceId')::uuid;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'POLICY_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        IF NOT v_is_gov THEN
            IF v_resource_type NOT IN ('project', 'channel') OR v_row.created_by <> actor THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
            IF v_resource_type = 'project' AND NOT EXISTS (
                SELECT 1 FROM mf_opportunities.project pr WHERE pr.id = v_res_id AND pr.owner_id = actor
            ) THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
            IF v_resource_type = 'channel' AND NOT mf_community.is_channel_admin(v_res_id, actor) THEN
                RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
            END IF;
        END IF;
        DELETE FROM mf_identity.abac_policy_assignment
        WHERE policy_id = v_row.id AND resource_type = v_resource_type AND resource_id = v_res_id;
        PERFORM mf_engagements.append_audit(actor::text, 'abac:assign', 'abac.policy.unassign', 'ALLOW', 'policy=' || v_row.id::text || ' res=' || v_res_id::text);
        RETURN jsonb_build_object('unassigned', true, 'policyId', v_row.id, 'resourceType', v_resource_type, 'resourceId', v_res_id);

    ELSIF v_op = 'SET_IMPORTS' THEN
        IF NOT v_is_gov THEN
            RAISE EXCEPTION 'SCOPE_ESCALATION_DENIED' USING ERRCODE = '42501';
        END IF;
        SELECT * INTO v_row FROM mf_identity.abac_policy WHERE id = (p_payload->>'policyId')::uuid FOR UPDATE;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'POLICY_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        UPDATE mf_identity.abac_policy
        SET imports = coalesce(ARRAY(SELECT (jsonb_array_elements_text(coalesce(p_payload->'imports', '[]'::jsonb)))::uuid), ARRAY[]::uuid[]),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_row.id
        RETURNING * INTO v_row;
        PERFORM mf_engagements.append_audit(actor::text, 'abac:policy', 'abac.policy.set_imports', 'ALLOW', 'policy=' || v_row.id::text);
        RETURN to_jsonb(v_row);

    ELSE
        RAISE EXCEPTION 'INVALID_OP' USING ERRCODE = '22023';
    END IF;
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.manage_abac_policy(bytea, text, jsonb) FROM PUBLIC;

-- 10.9 CIDR access rule management RPC (governance + fresh MFA)
CREATE OR REPLACE FUNCTION mf_identity.manage_cidr_rule(
    p_bearer bytea, p_op text, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_op text := upper(coalesce(p_op, ''));
    v_row mf_identity.cidr_access_rule;
BEGIN
    IF v_op = 'CREATE' THEN
        INSERT INTO mf_identity.cidr_access_rule (cidr_block, action, scope, note, enabled, created_by)
        VALUES (
            (p_payload->>'cidrBlock')::cidr,
            coalesce(p_payload->>'action', 'ALLOW'),
            coalesce(p_payload->>'scope', 'admin'),
            left(coalesce(p_payload->>'note', ''), 300),
            coalesce((p_payload->>'enabled')::boolean, true),
            actor
        ) RETURNING * INTO v_row;
    ELSIF v_op = 'UPDATE' THEN
        UPDATE mf_identity.cidr_access_rule
        SET enabled = coalesce((p_payload->>'enabled')::boolean, enabled),
            note = CASE WHEN p_payload ? 'note' THEN left(coalesce(p_payload->>'note', ''), 300) ELSE note END,
            action = coalesce(p_payload->>'action', action),
            scope = coalesce(p_payload->>'scope', scope)
        WHERE id = (p_payload->>'id')::uuid
        RETURNING * INTO v_row;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'RULE_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
    ELSIF v_op = 'DELETE' THEN
        DELETE FROM mf_identity.cidr_access_rule WHERE id = (p_payload->>'id')::uuid RETURNING * INTO v_row;
        IF v_row.id IS NULL THEN
            RAISE EXCEPTION 'RULE_NOT_FOUND' USING ERRCODE = '22023';
        END IF;
        PERFORM mf_engagements.append_audit(actor::text, 'cidr:rule', 'cidr.rule.delete', 'ALLOW', 'rule=' || v_row.id::text);
        RETURN jsonb_build_object('deleted', true, 'id', v_row.id);
    ELSE
        RAISE EXCEPTION 'INVALID_OP' USING ERRCODE = '22023';
    END IF;

    PERFORM mf_engagements.append_audit(actor::text, 'cidr:rule', 'cidr.rule.' || lower(v_op), 'ALLOW', 'rule=' || v_row.id::text);
    RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.manage_cidr_rule(bytea, text, jsonb) FROM PUBLIC;

-- 10.10 Age assurance region config & reviewer override RPC (governance + fresh MFA, ADR-014/019)
CREATE OR REPLACE FUNCTION mf_identity.manage_age_assurance(
    p_bearer bytea, p_op text, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_op text := upper(coalesce(p_op, ''));
    v_region mf_identity.age_assurance_region_config;
    v_state mf_identity.age_assurance_state;
    v_target uuid;
    v_status text;
    v_signal text;
    v_rc text;
BEGIN
    IF v_op = 'UPSERT_REGION' THEN
        INSERT INTO mf_identity.age_assurance_region_config (
            region_code, min_age, aa_required, allows_os_age_range, allows_invite_verified, updated_by, updated_at
        ) VALUES (
            upper(btrim(coalesce(p_payload->>'regionCode', ''))),
            coalesce((p_payload->>'minAge')::integer, 18),
            coalesce((p_payload->>'aaRequired')::boolean, true),
            coalesce((p_payload->>'allowsOsAgeRange')::boolean, false),
            coalesce((p_payload->>'allowsInviteVerified')::boolean, true),
            actor,
            pg_catalog.clock_timestamp()
        )
        ON CONFLICT (region_code) DO UPDATE
        SET min_age = EXCLUDED.min_age,
            aa_required = EXCLUDED.aa_required,
            allows_os_age_range = EXCLUDED.allows_os_age_range,
            allows_invite_verified = EXCLUDED.allows_invite_verified,
            updated_by = actor,
            updated_at = pg_catalog.clock_timestamp()
        RETURNING * INTO v_region;

        PERFORM mf_engagements.append_audit(actor::text, 'age_assurance:region', 'age.region.upsert', 'ALLOW', 'region=' || v_region.region_code);
        RETURN to_jsonb(v_region);

    ELSIF v_op = 'OVERRIDE' THEN
        v_target := (p_payload->>'accountId')::uuid;
        IF v_target = actor THEN
            RAISE EXCEPTION 'SELF_OVERRIDE_FORBIDDEN' USING ERRCODE = '42501';
        END IF;
        v_status := p_payload->>'status';
        v_signal := coalesce(p_payload->>'sourceSignal', 'REVIEWER_OVERRIDE');
        v_rc := coalesce(nullif(upper(btrim(p_payload->>'regionCode')), ''), 'IN');

        IF v_status NOT IN ('ASSURED_ADULT', 'BLOCKED_UNDERAGE', 'REVIEW_REQUIRED')
           OR v_signal NOT IN ('REVIEWER_OVERRIDE', 'INVITE_VERIFIED') THEN
            RAISE EXCEPTION 'INVALID_AGE_OVERRIDE' USING ERRCODE = '22023';
        END IF;

        INSERT INTO mf_identity.age_assurance_state (
            account_id, region_code, assurance_status, source_signal, biometric_collected, verified_at, updated_at
        ) VALUES (
            v_target, v_rc, v_status, v_signal, false,
            CASE WHEN v_status = 'ASSURED_ADULT' THEN pg_catalog.clock_timestamp() ELSE NULL END,
            pg_catalog.clock_timestamp()
        )
        ON CONFLICT (account_id) DO UPDATE
        SET region_code = coalesce(nullif(upper(btrim(p_payload->>'regionCode')), ''), mf_identity.age_assurance_state.region_code),
            assurance_status = v_status,
            source_signal = v_signal,
            biometric_collected = false,
            verified_at = CASE WHEN v_status = 'ASSURED_ADULT' THEN pg_catalog.clock_timestamp() ELSE NULL END,
            updated_at = pg_catalog.clock_timestamp()
        RETURNING * INTO v_state;

        PERFORM mf_engagements.append_audit(actor::text, 'age_assurance:' || v_target::text, 'age.reviewer.override', 'ALLOW', 'status=' || v_status);
        RETURN to_jsonb(v_state);
    ELSE
        RAISE EXCEPTION 'INVALID_OP' USING ERRCODE = '22023';
    END IF;
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.manage_age_assurance(bytea, text, jsonb) FROM PUBLIC;

-- 10.11 Verified link worker RPCs (strictly mf_processor ONLY)
CREATE OR REPLACE FUNCTION mf_profile.claim_next_verified_link()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_id uuid;
    v_account_id uuid;
    v_url text;
    v_attempts integer;
    v_handle text;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT vl.id, vl.account_id, vl.url, vl.attempts, h.handle_canonical
    INTO v_id, v_account_id, v_url, v_attempts, v_handle
    FROM mf_profile.verified_link vl
    JOIN mf_identity.account a ON a.id = vl.account_id
    LEFT JOIN mf_profile.handle_reservation h ON h.account_id = vl.account_id
    WHERE vl.status = 'PENDING'
      AND a.lifecycle_status = 'ACTIVE'
      AND vl.attempts < 5
      AND (vl.next_retry_at IS NULL OR vl.next_retry_at <= pg_catalog.clock_timestamp())
    ORDER BY vl.created_at ASC
    LIMIT 1
    FOR UPDATE OF vl SKIP LOCKED;

    IF v_id IS NULL THEN
        RETURN NULL;
    END IF;

    UPDATE mf_profile.verified_link
    SET next_retry_at = pg_catalog.clock_timestamp() + interval '30 seconds',
        last_checked_at = pg_catalog.clock_timestamp()
    WHERE id = v_id;

    RETURN jsonb_build_object(
        'id', v_id,
        'accountId', v_account_id,
        'url', v_url,
        'attempts', v_attempts,
        'handle', v_handle
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_profile.claim_next_verified_link() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_profile.complete_verified_link(
    p_link_id uuid, p_status text, p_reason text, p_matched_href text, p_retry_after_seconds integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_row mf_profile.verified_link;
    v_attempts integer;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_row FROM mf_profile.verified_link WHERE id = p_link_id FOR UPDATE;
    IF v_row.id IS NULL OR v_row.status = 'REVOKED' THEN
        RETURN false;
    END IF;

    v_attempts := v_row.attempts + 1;
    IF upper(coalesce(p_status, '')) = 'VERIFIED' THEN
        UPDATE mf_profile.verified_link
        SET status = 'VERIFIED',
            verified_at = pg_catalog.clock_timestamp(),
            last_checked_at = pg_catalog.clock_timestamp(),
            failure_reason = NULL,
            attempts = v_attempts,
            next_retry_at = NULL,
            matched_rel_me_href = left(nullif(btrim(p_matched_href), ''), 500)
        WHERE id = p_link_id;
    ELSIF upper(coalesce(p_status, '')) = 'RETRY' AND v_attempts < 5 THEN
        UPDATE mf_profile.verified_link
        SET status = 'PENDING',
            last_checked_at = pg_catalog.clock_timestamp(),
            failure_reason = left(coalesce(nullif(btrim(p_reason), ''), 'TRANSIENT_ERROR'), 300),
            attempts = v_attempts,
            next_retry_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => greatest(1, least(coalesce(p_retry_after_seconds, 60), 3600)))
        WHERE id = p_link_id;
    ELSE
        UPDATE mf_profile.verified_link
        SET status = 'FAILED',
            last_checked_at = pg_catalog.clock_timestamp(),
            failure_reason = left(coalesce(nullif(btrim(p_reason), ''), 'VERIFICATION_FAILED'), 300),
            attempts = v_attempts,
            next_retry_at = NULL
        WHERE id = p_link_id;
    END IF;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_profile.complete_verified_link(uuid, text, text, text, integer) FROM PUBLIC;

-- 11. Explicit least-privilege SQL GRANTs inside migration
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_identity, mf_profile TO mf_auth;
        -- SELECT-only on governance/policy tables (writes go strictly through SECURITY DEFINER RPCs)
        GRANT SELECT ON
            mf_identity.rbac_scheme,
            mf_identity.rbac_assignment,
            mf_identity.abac_policy,
            mf_identity.abac_policy_assignment,
            mf_identity.cidr_access_rule,
            mf_identity.age_assurance_region_config
        TO mf_auth;

        -- RLS-enforced CRUD on user/owner tables
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            mf_identity.user_group,
            mf_identity.user_group_member,
            mf_identity.guest_grant,
            mf_profile.property_group,
            mf_profile.property_field,
            mf_profile.property_value,
            mf_profile.pinned_item
        TO mf_auth;

        GRANT SELECT, INSERT, UPDATE ON
            mf_identity.pkce_exchange,
            mf_identity.session_switch_link
        TO mf_auth;

        -- Security-barrier public profile views
        GRANT SELECT ON
            mf_profile.public_property_values,
            mf_profile.public_verified_links,
            mf_profile.public_pinned_items
        TO mf_auth;

        -- M1 SECURITY DEFINER RPCs
        GRANT EXECUTE ON FUNCTION
            mf_identity.is_governance_operator(uuid),
            mf_identity.issue_passkey_login_challenge(bytea, text, text, timestamptz),
            mf_identity.lookup_passkey_for_login(text, bytea),
            mf_identity.complete_passkey_login(uuid, bigint, text, bytea),
            mf_identity.exchange_pkce_code(bytea, text, text, text, bytea),
            mf_identity.link_session_to_device_group(bytea, uuid),
            mf_identity.list_switchable_accounts(bytea, uuid),
            mf_identity.switch_device_account(bytea, uuid, uuid, bytea),
            mf_identity.unlink_device_account(bytea, uuid, uuid),
            mf_identity.has_active_guest_grant(uuid, text, uuid),
            mf_identity.manage_rbac_scheme(bytea, text, jsonb),
            mf_identity.manage_rbac_assignment(bytea, text, jsonb),
            mf_identity.manage_abac_policy(bytea, text, jsonb),
            mf_identity.manage_cidr_rule(bytea, text, jsonb),
            mf_identity.manage_age_assurance(bytea, text, jsonb)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_profile TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_profile.claim_next_verified_link(),
            mf_profile.complete_verified_link(uuid, text, text, text, integer)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (49)
ON CONFLICT (version) DO NOTHING;

COMMIT;
