BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 65) THEN
        RAISE EXCEPTION 'Schema v65 required for 0066 reassessment fixes';
    END IF;
END
$guard$;

-- ============================================================================
-- Findings #05 & #06: Durable attempt_id deduplication + consistent probe
-- timestamps between mf_vault.studio_vault and mf_vault.vault_provisioning_check
-- ============================================================================

ALTER TABLE mf_vault.vault_provisioning_check
    ADD COLUMN IF NOT EXISTS attempt_id uuid NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_vault_provisioning_attempt_kind
    ON mf_vault.vault_provisioning_check (attempt_id, check_kind)
    WHERE attempt_id IS NOT NULL;

ALTER TABLE mf_vault.studio_vault
    ADD COLUMN IF NOT EXISTS last_attempt_id uuid NULL;

-- Authoritative 6-arg create_vault with durable attempt_id & explicit recheck flag.
-- Guarantees:
--   1. One logical attempt_id produces at most one pair of ledger rows (even on
--      immediate replay, >2s replay, or concurrent duplicate requests).
--   2. Every distinct provisioning attempt (including repeated identical failures)
--      updates studio_vault.last_storage_probe_at / last_access_probe_at to the
--      exact same clock_timestamp() written to mf_vault.vault_provisioning_check.
--   3. Replaying an already-READY Vault without p_recheck=true is read-only.
CREATE OR REPLACE FUNCTION mf_vault.create_vault(
    bearer bytea,
    p_project_id uuid,
    p_storage_ok boolean,
    p_access_ok boolean,
    p_attempt_id uuid,
    p_recheck boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid;
    proj mf_opportunities.project%ROWTYPE;
    v mf_vault.studio_vault%ROWTYPE;
    v_existing_proj_id uuid;
    v_attempt_id uuid := COALESCE(p_attempt_id, pg_catalog.gen_random_uuid());
    v_is_recheck boolean := COALESCE(p_recheck, false);
    v_probe_at timestamptz;
    v_rls_active boolean := false;
    v_effective_storage_ok boolean := COALESCE(p_storage_ok, false);
    v_effective_access_ok boolean := false;
    next_status text;
    v_failure_reason text := NULL;
    v_record_audit boolean := false;
    v_replayed boolean := false;
    v_inserted_count integer := 0;
BEGIN
    actor := mf_vault.require_mfa_actor(bearer);
    SELECT * INTO proj FROM mf_opportunities.project WHERE id = p_project_id FOR UPDATE;
    IF proj.id IS NULL OR proj.owner_id <> actor THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF NOT (proj.publisher_verified AND proj.photo_id_live_match AND proj.evidence_status = 'APPROVED') THEN
        RAISE EXCEPTION 'VERIFIED_PROJECT_REQUIRED' USING ERRCODE = '42501';
    END IF;

    -- Check if caller replayed an existing logical attempt_id (serialized by project row lock).
    IF p_attempt_id IS NOT NULL THEN
        SELECT project_id INTO v_existing_proj_id
        FROM mf_vault.vault_provisioning_check
        WHERE attempt_id = p_attempt_id
        LIMIT 1;
        IF FOUND THEN
            IF v_existing_proj_id <> p_project_id THEN
                RAISE EXCEPTION 'ATTEMPT_ID_CONFLICT' USING ERRCODE = '22023';
            END IF;
            SELECT * INTO v FROM mf_vault.studio_vault WHERE project_id = p_project_id AND owner_id = actor;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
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
                'lastAttemptId', v.last_attempt_id,
                'attemptId', p_attempt_id,
                'replayed', true,
                'recheck', v_is_recheck,
                'candidateMemberCount', 0,
                'version', v.version
            );
        END IF;
    END IF;

    -- Independent server-side PostgreSQL RLS verification inside pg_catalog.
    SELECT (pg_catalog.count(*) = 5 AND pg_catalog.bool_and(c.relrowsecurity AND c.relforcerowsecurity))
      INTO v_rls_active
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE (n.nspname = 'mf_vault' AND c.relname IN ('studio_vault', 'vault_grant', 'vault_provisioning_check'))
       OR (n.nspname = 'mf_engagements' AND c.relname IN ('vault_folder', 'vault_document'));

    v_effective_access_ok := COALESCE(p_access_ok, false) AND COALESCE(v_rls_active, false);

    IF NOT v_effective_storage_ok AND NOT v_effective_access_ok THEN
        v_failure_reason := 'STORAGE_AND_ACCESS_PROBES_FAILED';
    ELSIF NOT v_effective_storage_ok THEN
        v_failure_reason := 'STORAGE_PROBE_FAILED';
    ELSIF NOT COALESCE(v_rls_active, false) THEN
        v_failure_reason := 'RLS_POLICY_CHECK_FAILED';
    ELSIF NOT v_effective_access_ok THEN
        v_failure_reason := 'ACCESS_POLICY_PROBE_FAILED';
    END IF;

    next_status := CASE WHEN v_effective_storage_ok AND v_effective_access_ok THEN 'READY' ELSE 'PROVISIONING' END;

    SELECT * INTO v FROM mf_vault.studio_vault WHERE project_id = p_project_id FOR UPDATE;
    -- Capture probe timestamp AFTER acquiring row locks so timestamps stay monotonic under contention.
    v_probe_at := pg_catalog.clock_timestamp();
    IF NOT FOUND THEN
        INSERT INTO mf_vault.studio_vault(
            id, project_id, owner_id, status, storage_policy_ok, access_policy_ok,
            last_storage_probe_at, last_access_probe_at, last_failure_reason, last_attempt_id,
            updated_at
        )
        VALUES (
            pg_catalog.gen_random_uuid(), p_project_id, actor, next_status,
            v_effective_storage_ok, v_effective_access_ok,
            v_probe_at, v_probe_at, v_failure_reason, v_attempt_id,
            v_probe_at
        )
        RETURNING * INTO v;
        v_record_audit := true;
    ELSIF v.owner_id <> actor THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    ELSIF v.status = 'PROVISIONING' OR v_is_recheck THEN
        -- Always sync probe timestamps & last_attempt_id on every distinct attempt
        -- (even when failing repeatedly for the same reason).
        UPDATE mf_vault.studio_vault
        SET status = CASE
                WHEN studio_vault.status = 'PROVISIONING' AND next_status = 'READY' THEN 'READY'
                ELSE studio_vault.status
            END,
            storage_policy_ok = CASE
                WHEN studio_vault.status = 'PROVISIONING' AND next_status = 'READY' THEN true
                WHEN v_is_recheck THEN v_effective_storage_ok
                ELSE studio_vault.storage_policy_ok
            END,
            access_policy_ok = CASE
                WHEN studio_vault.status = 'PROVISIONING' AND next_status = 'READY' THEN true
                WHEN v_is_recheck THEN v_effective_access_ok
                ELSE studio_vault.access_policy_ok
            END,
            last_storage_probe_at = v_probe_at,
            last_access_probe_at = v_probe_at,
            last_failure_reason = CASE
                WHEN next_status = 'READY' THEN NULL
                ELSE v_failure_reason
            END,
            last_attempt_id = v_attempt_id,
            version = CASE
                WHEN (studio_vault.status = 'PROVISIONING' AND next_status = 'READY')
                  OR studio_vault.last_failure_reason IS DISTINCT FROM v_failure_reason
                  OR v_is_recheck
                THEN studio_vault.version + 1
                ELSE studio_vault.version
            END,
            updated_at = v_probe_at
        WHERE id = v.id
        RETURNING * INTO v;
        v_record_audit := true;
    ELSE
        -- Already READY (or SUSPENDED) and not a deliberate recheck: read-only replay.
        v_replayed := true;
    END IF;

    IF v_record_audit THEN
        INSERT INTO mf_vault.vault_provisioning_check (
            vault_id, project_id, check_kind, status, evidence_detail, probed_by, probed_at, attempt_id
        ) VALUES
            (v.id, v.project_id, 'STORAGE_PRIVATE_BOUNDARY',
             CASE WHEN v_effective_storage_ok THEN 'PASS' ELSE 'FAIL' END,
             CASE WHEN v_effective_storage_ok THEN 'Server storage boundary probe passed' ELSE 'Server storage boundary probe failed' END,
             actor, v_probe_at, v_attempt_id),
            (v.id, v.project_id, 'ACCESS_POLICY_RLS',
             CASE WHEN v_effective_access_ok THEN 'PASS' ELSE 'FAIL' END,
             CASE WHEN COALESCE(v_rls_active, false) AND v_effective_access_ok
                  THEN 'FORCE RLS active on studio_vault, vault_grant, vault_provisioning_check, vault_folder, vault_document'
                  ELSE COALESCE(v_failure_reason, 'ACCESS_POLICY_PROBE_FAILED') END,
             actor, v_probe_at, v_attempt_id)
        ON CONFLICT (attempt_id, check_kind) WHERE attempt_id IS NOT NULL DO NOTHING;
        GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
        IF v_inserted_count = 0 THEN
            SELECT project_id INTO v_existing_proj_id
            FROM mf_vault.vault_provisioning_check
            WHERE attempt_id = v_attempt_id
            LIMIT 1;
            IF FOUND AND v_existing_proj_id <> p_project_id THEN
                RAISE EXCEPTION 'ATTEMPT_ID_CONFLICT' USING ERRCODE = '22023';
            END IF;
            v_replayed := true;
        END IF;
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
        'lastAttemptId', v.last_attempt_id,
        'attemptId', CASE WHEN v_record_audit THEN v_attempt_id ELSE COALESCE(p_attempt_id, v.last_attempt_id) END,
        'replayed', v_replayed,
        'recheck', v_is_recheck,
        'candidateMemberCount', 0,
        'version', v.version
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean, uuid, boolean) FROM PUBLIC;

-- Backward-compatible 4-arg wrapper delegates to the 6-arg implementation.
CREATE OR REPLACE FUNCTION mf_vault.create_vault(
    bearer bytea, p_project_id uuid, p_storage_ok boolean, p_access_ok boolean
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT mf_vault.create_vault(bearer, p_project_id, p_storage_ok, p_access_ok, NULL::uuid, false);
$fn$;
REVOKE ALL ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean) FROM PUBLIC;

-- Return attemptId alongside provisioning check evidence, deterministically ordered.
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
            'attemptId', c.attempt_id,
            'checkKind', c.check_kind,
            'status', c.status,
            'evidenceDetail', c.evidence_detail,
            'probedAt', c.probed_at
        ) ORDER BY c.probed_at DESC, c.check_kind ASC)
        FROM (
            SELECT * FROM mf_vault.vault_provisioning_check
            WHERE vault_id = p_vault_id
            ORDER BY probed_at DESC, check_kind ASC
            LIMIT 20
        ) c
    ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.get_vault_provisioning_checks(bytea, uuid) FROM PUBLIC;

DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT EXECUTE ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean, uuid, boolean) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_vault.get_vault_provisioning_checks(bytea, uuid) TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (66)
ON CONFLICT (version) DO NOTHING;

COMMIT;
