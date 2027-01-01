BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 70) THEN
        RAISE EXCEPTION 'Schema v70 required for 0071 J28 vault recheck policy';
    END IF;
END
$guard$;

-- ============================================================================
-- J28: Fail-closed deliberate recheck policy on mf_vault.studio_vault.
-- Fixes the 0066/0023 CHECK (23514 -> 503) defect when a deliberate recheck
-- (p_recheck = true) fails against an already-READY Studio Vault:
--   - READY + failing deliberate recheck  -> SUSPENDED (halts confidential
--     access; 0024 close_unready_grants trigger immediately revokes active
--     mf_vault.vault_grant rows), records FAIL ledger rows,
--     last_failure_reason, updated probe timestamps, and last_attempt_id.
--   - SUSPENDED + passing deliberate recheck (authorized owner + live
--     pg_catalog FORCE RLS verification) -> READY (previously revoked grants
--     stay revoked and must be explicitly re-issued).
--   - SUSPENDED + non-recheck replay (p_recheck = false) -> read-only replay,
--     stays SUSPENDED.
-- ============================================================================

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
    v_prev_status text := NULL;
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
        v_prev_status := v.status;
        -- Fail-closed transition policy:
        --   PROVISIONING + pass              -> READY
        --   READY + deliberate recheck fail  -> SUSPENDED (triggers close_unready_grants & revokes preview tokens)
        --   SUSPENDED + deliberate recheck pass -> READY (authorized owner + live RLS)
        -- Always sync probe timestamps & last_attempt_id on every distinct attempt.
        UPDATE mf_vault.studio_vault
        SET status = CASE
                WHEN studio_vault.status = 'PROVISIONING' AND next_status = 'READY' THEN 'READY'
                WHEN studio_vault.status = 'READY' AND v_is_recheck AND next_status <> 'READY' THEN 'SUSPENDED'
                WHEN studio_vault.status = 'SUSPENDED' AND v_is_recheck AND next_status = 'READY' THEN 'READY'
                ELSE studio_vault.status
            END,
            storage_policy_ok = CASE
                WHEN studio_vault.status IN ('PROVISIONING', 'SUSPENDED') AND next_status = 'READY' THEN true
                WHEN v_is_recheck THEN v_effective_storage_ok
                ELSE studio_vault.storage_policy_ok
            END,
            access_policy_ok = CASE
                WHEN studio_vault.status IN ('PROVISIONING', 'SUSPENDED') AND next_status = 'READY' THEN true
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
                WHEN (studio_vault.status IN ('PROVISIONING', 'SUSPENDED') AND next_status = 'READY')
                  OR (studio_vault.status = 'READY' AND v_is_recheck AND next_status <> 'READY')
                  OR studio_vault.last_failure_reason IS DISTINCT FROM v_failure_reason
                  OR v_is_recheck
                THEN studio_vault.version + 1
                ELSE studio_vault.version
            END,
            updated_at = v_probe_at
        WHERE id = v.id
        RETURNING * INTO v;
        -- Halt active document preview sessions immediately when transitioning READY -> SUSPENDED
        -- so old tokens cannot continue or silently resume after a later recheck restores READY.
        IF v_prev_status = 'READY' AND v.status = 'SUSPENDED' THEN
            UPDATE mf_engagements.preview_token
            SET revoked_at = v_probe_at
            WHERE project_id = v.project_id
              AND revoked_at IS NULL;
        END IF;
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

-- Enforce Vault readiness (status = 'READY') at document & encrypted blob access gates
-- so a SUSPENDED Vault halts confidential reads for both owners and crew members.
CREATE OR REPLACE FUNCTION mf_engagements.can_access_document_version(
  p_account uuid, p_version uuid, p_has_lockdown boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_doc mf_engagements.vault_document;
  v_folder mf_engagements.vault_folder;
  v_ver mf_engagements.document_version;
  v_role mf_engagements.project_member_role;
  v_vault_status text;
BEGIN
  SELECT * INTO v_ver FROM mf_engagements.document_version WHERE id = p_version;
  IF v_ver.id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'DOCUMENT_NOT_FOUND');
  END IF;
  SELECT * INTO v_doc FROM mf_engagements.vault_document WHERE id = v_ver.document_id;
  SELECT * INTO v_folder FROM mf_engagements.vault_folder WHERE id = v_doc.folder_id;

  SELECT status INTO v_vault_status
  FROM mf_vault.studio_vault
  WHERE project_id = v_doc.project_id;
  IF v_vault_status IS DISTINCT FROM 'READY' THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'VAULT_NOT_READY', 'projectId', v_doc.project_id);
  END IF;

  IF v_doc.owner_id = p_account THEN
    IF v_folder.requires_lockdown AND NOT coalesce(p_has_lockdown, false) THEN
      RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'LOCKDOWN_PROOF_REQUIRED', 'projectId', v_doc.project_id);
    END IF;
    RETURN pg_catalog.jsonb_build_object('allowed', true, 'isOwner', true, 'projectId', v_doc.project_id,
      'documentId', v_doc.id, 'title', v_doc.title, 'revisionLabel', v_ver.revision_label,
      'pageCount', v_ver.page_count, 'syntheticPages', v_ver.synthetic_pages, 'requiresLockdown', v_folder.requires_lockdown);
  END IF;

  IF v_folder.visibility = 'OWNER_ONLY' THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'FOLDER_OWNER_ONLY', 'projectId', v_doc.project_id);
  END IF;

  SELECT * INTO v_role FROM mf_engagements.project_member_role
  WHERE project_id = v_doc.project_id AND member_id = p_account AND status = 'ACTIVE' AND revoked_at IS NULL
  LIMIT 1;

  IF v_role.id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'MEMBERSHIP_NOT_ACTIVE', 'projectId', v_doc.project_id);
  END IF;
  IF v_folder.visibility = 'DEPARTMENT_ONLY' AND v_role.department <> v_folder.department THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'DEPARTMENT_FORBIDDEN', 'projectId', v_doc.project_id);
  END IF;
  IF v_folder.requires_lockdown AND (v_role.access_tier <> 'CONFIDENTIAL' OR NOT coalesce(p_has_lockdown, false)) THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'LOCKDOWN_PROOF_REQUIRED', 'projectId', v_doc.project_id);
  END IF;

  RETURN pg_catalog.jsonb_build_object('allowed', true, 'isOwner', false, 'projectId', v_doc.project_id,
    'documentId', v_doc.id, 'title', v_doc.title, 'revisionLabel', v_ver.revision_label,
    'pageCount', v_ver.page_count, 'syntheticPages', v_ver.synthetic_pages,
    'department', v_role.department, 'requiresLockdown', v_folder.requires_lockdown);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.can_access_document_version(uuid, uuid, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.get_vault_encrypted_blob(p_bearer bytea, p_blob_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_blob mf_engagements.vault_encrypted_blob%ROWTYPE;
    v_policy mf_engagements.vault_dlp_policy%ROWTYPE;
    v_consented boolean := false;
    v_is_owner boolean;
    v_is_member boolean;
BEGIN
    SELECT * INTO v_blob FROM mf_engagements.vault_encrypted_blob WHERE id = p_blob_id;
    IF v_blob.id IS NULL THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = v_blob.project_id AND p.owner_id = actor)
      INTO v_is_owner;
    SELECT EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = v_blob.project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
    ) INTO v_is_member;

    IF v_blob.bucket_kind = 'receipt_encrypted' AND NOT COALESCE(v_is_owner, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF NOT COALESCE(v_is_owner, false) AND NOT COALESCE(v_is_member, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    -- Fail closed for confidential Vault blobs when the project Vault is SUSPENDED or PROVISIONING.
    -- Preserves receipt_encrypted expense receipts for projects without a Studio Vault.
    IF v_blob.bucket_kind <> 'receipt_encrypted' AND EXISTS (
        SELECT 1 FROM mf_vault.studio_vault v
        WHERE v.project_id = v_blob.project_id AND v.status <> 'READY'
    ) THEN
        RAISE EXCEPTION 'PREVIEW_DENIED:VAULT_NOT_READY' USING ERRCODE = '42501';
    END IF;
    IF v_blob.nsfw_status IN ('QUARANTINED', 'CONFIRMED_EXPLICIT') OR v_blob.scan_status IN ('INFECTED', 'QUARANTINED') THEN
        IF NOT COALESCE(v_is_owner, false) THEN
            RAISE EXCEPTION 'PREVIEW_DENIED:CONTENT_QUARANTINED' USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT * INTO v_policy FROM mf_engagements.vault_dlp_policy WHERE project_id = v_blob.project_id;
    IF v_policy.project_id IS NULL THEN
        v_policy.strict_lockdown_required := true;
        v_policy.watermark_include_handle := true;
        v_policy.watermark_include_logo := true;
        v_policy.policy_version := '2026-12-sv1';
    END IF;
    SELECT EXISTS (
        SELECT 1 FROM mf_engagements.vault_policy_consent c
        WHERE c.project_id = v_blob.project_id AND c.account_id = actor AND c.policy_version = v_policy.policy_version
    ) INTO v_consented;

    RETURN pg_catalog.jsonb_build_object(
        'blobId', v_blob.id,
        'projectId', v_blob.project_id,
        'documentId', v_blob.document_id,
        'documentVersionId', v_blob.document_version_id,
        'bucketKind', v_blob.bucket_kind,
        'filenameSafe', v_blob.filename_safe,
        'contentType', v_blob.content_type,
        'byteLength', v_blob.byte_length,
        'originalSha256', v_blob.original_sha256,
        'ciphertextSha256', v_blob.ciphertext_sha256,
        'encryptionKeyId', v_blob.encryption_key_id,
        'ivHex', v_blob.iv_hex,
        'authTagHex', v_blob.auth_tag_hex,
        'ciphertextB64', pg_catalog.encode(v_blob.ciphertext, 'base64'),
        'exifStripped', v_blob.exif_stripped,
        'scanStatus', v_blob.scan_status,
        'nsfwStatus', v_blob.nsfw_status,
        'nsfwTopClass', v_blob.nsfw_top_class,
        'nsfwScore', v_blob.nsfw_score,
        'createdBy', v_blob.created_by,
        'isOwner', COALESCE(v_is_owner, false),
        'consented', COALESCE(v_consented, false),
        'strictLockdownRequired', v_policy.strict_lockdown_required,
        'watermarkIncludeHandle', v_policy.watermark_include_handle,
        'watermarkIncludeLogo', v_policy.watermark_include_logo,
        'viewerHandle', mf_engagements.get_safe_viewer_handle(actor)
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_vault_encrypted_blob(bytea, uuid) FROM PUBLIC;

DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT EXECUTE ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean, uuid, boolean) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_engagements.can_access_document_version(uuid, uuid, boolean) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_engagements.get_vault_encrypted_blob(bytea, uuid) TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (71)
ON CONFLICT (version) DO NOTHING;

COMMIT;
