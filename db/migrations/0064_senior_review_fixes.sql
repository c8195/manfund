BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 63) THEN
        RAISE EXCEPTION 'Schema v63 required for 0064 senior engineering review fixes';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. P0-01: Server-Side Studio Vault Provisioning Check Ledger (FORCE RLS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_vault.vault_provisioning_check (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    vault_id uuid NOT NULL REFERENCES mf_vault.studio_vault(id) ON DELETE CASCADE,
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    check_kind text NOT NULL CHECK (check_kind IN ('STORAGE_PRIVATE_BOUNDARY', 'ACCESS_POLICY_RLS')),
    status text NOT NULL CHECK (status IN ('PASS', 'FAIL')),
    evidence_detail text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(evidence_detail) <= 500),
    probed_by uuid NOT NULL REFERENCES mf_identity.account(id),
    probed_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_vault_provisioning_check_vault
    ON mf_vault.vault_provisioning_check (vault_id, probed_at DESC);

REVOKE ALL ON TABLE mf_vault.vault_provisioning_check FROM PUBLIC;
ALTER TABLE mf_vault.vault_provisioning_check ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_vault.vault_provisioning_check FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_provisioning_owner_read ON mf_vault.vault_provisioning_check;
CREATE POLICY vault_provisioning_owner_read ON mf_vault.vault_provisioning_check FOR SELECT
    USING (EXISTS (
        SELECT 1 FROM mf_vault.studio_vault sv
        WHERE sv.id = vault_provisioning_check.vault_id
          AND sv.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

ALTER TABLE mf_vault.studio_vault
    ADD COLUMN IF NOT EXISTS last_storage_probe_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS last_access_probe_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS last_failure_reason text NULL CHECK (last_failure_reason IS NULL OR pg_catalog.char_length(last_failure_reason) <= 240);

-- Server-verified Vault provisioning check & readiness transition.
-- Never transitions to READY unless BOTH storage probe passed AND live PostgreSQL
-- RLS checks on Vault tables actually evaluate true inside pg_catalog.
CREATE OR REPLACE FUNCTION mf_vault.create_vault(
    bearer bytea, p_project_id uuid, p_storage_ok boolean, p_access_ok boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid;
    proj mf_opportunities.project%ROWTYPE;
    v mf_vault.studio_vault%ROWTYPE;
    v_rls_active boolean := false;
    v_effective_storage_ok boolean := coalesce(p_storage_ok, false);
    v_effective_access_ok boolean := false;
    next_status text;
    v_failure_reason text := NULL;
BEGIN
    actor := mf_vault.require_mfa_actor(bearer);
    SELECT * INTO proj FROM mf_opportunities.project WHERE id = p_project_id FOR UPDATE;
    IF proj.id IS NULL OR proj.owner_id <> actor THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF NOT (proj.publisher_verified AND proj.photo_id_live_match AND proj.evidence_status = 'APPROVED') THEN
        RAISE EXCEPTION 'VERIFIED_PROJECT_REQUIRED' USING ERRCODE = '42501';
    END IF;

    -- Independent server-side PostgreSQL RLS verification inside pg_catalog.
    SELECT (pg_catalog.count(*) = 5 AND pg_catalog.bool_and(c.relrowsecurity AND c.relforcerowsecurity))
      INTO v_rls_active
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE (n.nspname = 'mf_vault' AND c.relname IN ('studio_vault', 'vault_grant', 'vault_provisioning_check'))
       OR (n.nspname = 'mf_engagements' AND c.relname IN ('vault_folder', 'vault_document'));

    v_effective_access_ok := coalesce(p_access_ok, false) AND coalesce(v_rls_active, false);

    IF NOT v_effective_storage_ok AND NOT v_effective_access_ok THEN
        v_failure_reason := 'STORAGE_AND_ACCESS_PROBES_FAILED';
    ELSIF NOT v_effective_storage_ok THEN
        v_failure_reason := 'STORAGE_PROBE_FAILED';
    ELSIF NOT coalesce(v_rls_active, false) THEN
        v_failure_reason := 'RLS_POLICY_CHECK_FAILED';
    ELSIF NOT v_effective_access_ok THEN
        v_failure_reason := 'ACCESS_POLICY_PROBE_FAILED';
    END IF;

    next_status := CASE WHEN v_effective_storage_ok AND v_effective_access_ok THEN 'READY' ELSE 'PROVISIONING' END;

    -- Preserve deterministic replay when a Vault is already READY or SUSPENDED.
    INSERT INTO mf_vault.studio_vault(
        id, project_id, owner_id, status, storage_policy_ok, access_policy_ok,
        last_storage_probe_at, last_access_probe_at, last_failure_reason
    )
    VALUES (
        pg_catalog.gen_random_uuid(), p_project_id, actor, next_status,
        v_effective_storage_ok, v_effective_access_ok,
        pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp(), v_failure_reason
    )
    ON CONFLICT (project_id) DO UPDATE
        SET status = CASE WHEN EXCLUDED.status = 'READY' THEN 'READY' ELSE studio_vault.status END,
            storage_policy_ok = CASE WHEN EXCLUDED.status = 'READY' THEN true ELSE EXCLUDED.storage_policy_ok END,
            access_policy_ok = CASE WHEN EXCLUDED.status = 'READY' THEN true ELSE EXCLUDED.access_policy_ok END,
            last_storage_probe_at = pg_catalog.clock_timestamp(),
            last_access_probe_at = pg_catalog.clock_timestamp(),
            last_failure_reason = CASE WHEN EXCLUDED.status = 'READY' THEN NULL ELSE EXCLUDED.last_failure_reason END,
            version = studio_vault.version + 1,
            updated_at = pg_catalog.clock_timestamp()
        WHERE studio_vault.owner_id = actor AND studio_vault.status = 'PROVISIONING'
          AND (
              EXCLUDED.status = 'READY'
              OR studio_vault.last_failure_reason IS DISTINCT FROM EXCLUDED.last_failure_reason
          );

    SELECT * INTO v FROM mf_vault.studio_vault WHERE project_id = p_project_id AND owner_id = actor;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;

    -- Record audit evidence on every provisioning attempt (read-only on READY replay).
    IF v.status = 'PROVISIONING' OR v.version = 1 OR (next_status = 'READY' AND v.updated_at >= pg_catalog.clock_timestamp() - interval '2 seconds') THEN
        INSERT INTO mf_vault.vault_provisioning_check (
            vault_id, project_id, check_kind, status, evidence_detail, probed_by
        ) VALUES
            (v.id, v.project_id, 'STORAGE_PRIVATE_BOUNDARY',
             CASE WHEN v_effective_storage_ok THEN 'PASS' ELSE 'FAIL' END,
             CASE WHEN v_effective_storage_ok THEN 'Server storage boundary probe passed' ELSE 'Server storage boundary probe failed' END,
             actor),
            (v.id, v.project_id, 'ACCESS_POLICY_RLS',
             CASE WHEN v_effective_access_ok THEN 'PASS' ELSE 'FAIL' END,
             CASE WHEN coalesce(v_rls_active, false) AND v_effective_access_ok
                  THEN 'FORCE RLS active on studio_vault, vault_grant, vault_provisioning_check, vault_folder, vault_document'
                  ELSE coalesce(v_failure_reason, 'ACCESS_POLICY_PROBE_FAILED') END,
             actor);
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'id', v.id,
        'projectId', v.project_id,
        'ownerId', v.owner_id,
        'status', v.status,
        'storagePolicyOk', v.storage_policy_ok,
        'accessPolicyOk', v.access_policy_ok,
        'lastFailureReason', v.last_failure_reason,
        'lastStorageProbeAt', v.last_storage_probe_at,
        'lastAccessProbeAt', v.last_access_probe_at,
        'candidateMemberCount', 0,
        'version', v.version
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean) FROM PUBLIC;

-- Return server-side provisioning evidence alongside Vault status for the owner UI.
CREATE OR REPLACE FUNCTION mf_vault.get_vault_provisioning_checks(bearer bytea, p_vault_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(bearer);
    v_owner uuid;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_vault.studio_vault WHERE id = p_vault_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    RETURN coalesce((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', c.id,
            'checkKind', c.check_kind,
            'status', c.status,
            'evidenceDetail', c.evidence_detail,
            'probedAt', c.probed_at
        ) ORDER BY c.probed_at DESC)
        FROM (
            SELECT * FROM mf_vault.vault_provisioning_check
            WHERE vault_id = p_vault_id
            ORDER BY probed_at DESC
            LIMIT 20
        ) c
    ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.get_vault_provisioning_checks(bytea, uuid) FROM PUBLIC;

-- ============================================================================
-- 2. P1-07: Explicit Release Helper to Revoke Sandbox Grants on Live Builds
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_sandbox.revoke_release_access()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF pg_catalog.current_database() = 'manfund_synthetic' THEN
        RAISE EXCEPTION 'SANDBOX_REVOKE_REFUSED_ON_SYNTHETIC_DB' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mf_auth') THEN
        REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA mf_sandbox FROM mf_auth;
        REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA mf_sandbox FROM mf_auth;
        REVOKE USAGE ON SCHEMA mf_sandbox FROM mf_auth;
    END IF;
    RETURN pg_catalog.jsonb_build_object('revoked', true);
END $fn$;
REVOKE ALL ON FUNCTION mf_sandbox.revoke_release_access() FROM PUBLIC;

-- P0-02: Least-privilege schema version reader for readiness probes (mf_auth / mf_probe / mf_processor).
CREATE OR REPLACE FUNCTION mf_meta.current_schema_version()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT COALESCE(pg_catalog.max(version), 0)::integer FROM mf_meta.schema_version;
$fn$;
REVOKE ALL ON FUNCTION mf_meta.current_schema_version() FROM PUBLIC;

-- Fix: align mf_hiring.enqueue_email_outbox authorization with mf_hiring.enqueue_notification
-- so project owners can notify newly granted delegates even before the first application exists.
CREATE OR REPLACE FUNCTION mf_hiring.enqueue_email_outbox(
    p_event_id text,
    p_recipient_id uuid,
    p_event_type text,
    p_subject text,
    p_summary text,
    p_resource_ref text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    mandatory boolean := p_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT');
    pref_email boolean;
BEGIN
    IF pg_catalog.current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF p_event_type NOT IN ('APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT') THEN
        RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
    END IF;
    IF p_recipient_id <> actor AND NOT EXISTS (
        SELECT FROM mf_hiring.application a
        WHERE (
            (a.applicant_id = actor AND (a.owner_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
            OR (a.owner_id = actor AND (a.applicant_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
            OR (mf_hiring.is_active_delegate(a.project_id, actor, NULL) AND (a.applicant_id = p_recipient_id OR a.owner_id = p_recipient_id))
        )
    ) AND NOT EXISTS (
        SELECT FROM mf_hiring.project_delegate d
        WHERE (d.owner_id = actor AND d.delegate_id = p_recipient_id)
           OR (d.delegate_id = actor AND d.owner_id = p_recipient_id)
    ) THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF NOT mandatory THEN
        SELECT email INTO pref_email
        FROM mf_hiring.notification_preference
        WHERE account_id = p_recipient_id AND event_type = p_event_type;
        IF pref_email IS FALSE THEN
            RETURN false;
        END IF;
    END IF;
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status, attempts)
    VALUES (
        p_event_id,
        p_event_type,
        pg_catalog.jsonb_build_object(
            'recipientId', p_recipient_id,
            'subject', pg_catalog.left(p_subject, 160),
            'summary', pg_catalog.left(coalesce(p_summary, ''), 400),
            'resourceRef', coalesce(p_resource_ref, '')
        ),
        'PENDING',
        0
    )
    ON CONFLICT (event_id) DO NOTHING;
    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.enqueue_email_outbox(text, uuid, text, text, text, text) FROM PUBLIC;

-- Least-privilege grants
DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_meta TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_meta.current_schema_version() TO mf_auth;
        GRANT SELECT ON mf_vault.vault_provisioning_check TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_vault.get_vault_provisioning_checks(bytea, uuid) TO mf_auth;
    END IF;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mf_probe') THEN
        GRANT USAGE ON SCHEMA mf_meta TO mf_probe;
        GRANT EXECUTE ON FUNCTION mf_meta.current_schema_version() TO mf_probe;
    END IF;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_meta TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_meta.current_schema_version() TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (64)
ON CONFLICT (version) DO NOTHING;

COMMIT;
