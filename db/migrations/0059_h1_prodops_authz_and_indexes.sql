BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 58) THEN
    RAISE EXCEPTION 'Synthetic schema v58 required for H1 prodops authz, media storage & indexes';
  END IF;
END
$guard$;

-- ============================================================================
-- 1. mf_prodops Authorization Helpers, RPC Fixes & RLS Hardening (B-02, B-25, MF-134)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_prodops.is_project_participant(p_project_id uuid, p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  SELECT p_project_id IS NOT NULL
     AND p_actor_id IS NOT NULL
     AND (
       EXISTS (
         SELECT 1 FROM mf_opportunities.project p
         WHERE p.id = p_project_id AND p.owner_id = p_actor_id
       )
       OR EXISTS (
         SELECT 1 FROM mf_engagements.project_member_role m
         WHERE m.project_id = p_project_id
           AND m.member_id = p_actor_id
           AND m.status = 'ACTIVE'
           AND m.revoked_at IS NULL
       )
       OR EXISTS (
         SELECT 1 FROM mf_hiring.project_delegate d
         WHERE d.project_id = p_project_id
           AND d.delegate_id = p_actor_id
           AND d.revoked_at IS NULL
           AND d.starts_at <= pg_catalog.clock_timestamp()
           AND d.expires_at > pg_catalog.clock_timestamp()
       )
       OR EXISTS (
         SELECT 1
         FROM mf_vault.vault_grant g
         JOIN mf_vault.studio_vault v ON v.id = g.vault_id
         WHERE v.project_id = p_project_id
           AND g.grantee_id = p_actor_id
           AND g.scope IN ('REVIEW_ASSETS', 'MANAGE_CREW')
           AND g.revoked_at IS NULL
           AND g.starts_at <= pg_catalog.clock_timestamp()
           AND g.expires_at > pg_catalog.clock_timestamp()
       )
     );
$fn$;
REVOKE ALL ON FUNCTION mf_prodops.is_project_participant(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_prodops.document_belongs_to_project(p_document_id uuid, p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  SELECT p_document_id IS NOT NULL
     AND p_project_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM mf_engagements.vault_document vd
       WHERE vd.id = p_document_id AND vd.project_id = p_project_id
     );
$fn$;
REVOKE ALL ON FUNCTION mf_prodops.document_belongs_to_project(uuid, uuid) FROM PUBLIC;

-- B-02: Verify project participation before two-person expense approval (zero payout preserved)
CREATE OR REPLACE FUNCTION mf_prodops.approve_expense_claim(p_bearer bytea, p_claim_id uuid, p_stage integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid;
  c mf_prodops.expense_claim%ROWTYPE;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  actor := mf_engagements.require_active_actor(p_bearer);
  SELECT * INTO c FROM mf_prodops.expense_claim WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLAIM_NOT_FOUND'; END IF;
  IF NOT mf_prodops.is_project_participant(c.project_id, actor) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF c.claimant_id = actor THEN RAISE EXCEPTION 'SELF_APPROVAL_DENIED' USING ERRCODE = '42501'; END IF;
  IF p_stage = 1 AND c.status = 'SUBMITTED' THEN
    UPDATE mf_prodops.expense_claim SET first_approver_id = actor, status = 'FIRST_APPROVED', updated_at = pg_catalog.clock_timestamp() WHERE id = p_claim_id;
    RETURN pg_catalog.jsonb_build_object('id', p_claim_id, 'status', 'FIRST_APPROVED', 'paymentExecuted', false);
  ELSIF p_stage = 2 AND c.status = 'FIRST_APPROVED' THEN
    IF c.first_approver_id = actor THEN RAISE EXCEPTION 'DISTINCT_SECOND_APPROVER_REQUIRED' USING ERRCODE = '42501'; END IF;
    UPDATE mf_prodops.expense_claim SET second_approver_id = actor, status = 'APPROVED_NO_PAYOUT', updated_at = pg_catalog.clock_timestamp() WHERE id = p_claim_id;
    RETURN pg_catalog.jsonb_build_object('id', p_claim_id, 'status', 'APPROVED_NO_PAYOUT', 'paymentExecuted', false);
  END IF;
  RAISE EXCEPTION 'INVALID_APPROVAL_STAGE' USING ERRCODE = '22023';
END $fn$;
REVOKE ALL ON FUNCTION mf_prodops.approve_expense_claim(bytea, uuid, integer) FROM PUBLIC;

-- MF-134: Decide document version change approval (owner or MANAGE_CREW/COORDINATOR, zero self-approval)
CREATE OR REPLACE FUNCTION mf_prodops.decide_doc_change_approval(p_bearer bytea, p_approval_id uuid, p_decision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid;
  v_decision text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_decision, '')));
  v_row mf_prodops.doc_change_approval%ROWTYPE;
  v_authorized boolean := false;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023';
  END IF;
  actor := mf_engagements.require_active_actor(p_bearer);
  SELECT * INTO v_row FROM mf_prodops.doc_change_approval WHERE id = p_approval_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_NOT_FOUND';
  END IF;
  IF v_row.status <> 'PENDING' THEN
    RAISE EXCEPTION 'APPROVAL_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;

  v_authorized := EXISTS (
    SELECT 1 FROM mf_opportunities.project p
    WHERE p.id = v_row.project_id AND p.owner_id = actor
  ) OR EXISTS (
    SELECT 1 FROM mf_hiring.project_delegate d
    WHERE d.project_id = v_row.project_id
      AND d.delegate_id = actor
      AND d.scope = 'COORDINATOR'
      AND d.revoked_at IS NULL
      AND d.starts_at <= pg_catalog.clock_timestamp()
      AND d.expires_at > pg_catalog.clock_timestamp()
  ) OR EXISTS (
    SELECT 1
    FROM mf_vault.vault_grant g
    JOIN mf_vault.studio_vault v ON v.id = g.vault_id
    WHERE v.project_id = v_row.project_id
      AND g.grantee_id = actor
      AND g.scope = 'MANAGE_CREW'
      AND g.revoked_at IS NULL
      AND g.starts_at <= pg_catalog.clock_timestamp()
      AND g.expires_at > pg_catalog.clock_timestamp()
  );

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF actor = v_row.requested_by THEN
    RAISE EXCEPTION 'SELF_APPROVAL_DENIED' USING ERRCODE = '42501';
  END IF;

  UPDATE mf_prodops.doc_change_approval
  SET status = v_decision,
      approver_id = actor,
      decided_at = pg_catalog.clock_timestamp()
  WHERE id = p_approval_id
  RETURNING * INTO v_row;

  INSERT INTO mf_prodops.activity_event(project_id, actor_id, event_type, summary)
  VALUES (
    v_row.project_id,
    actor,
    'DOC_CHANGE_' || v_decision,
    'Doc change ' || v_decision || ' for ' || v_row.document_id::text
  );

  RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_prodops.decide_doc_change_approval(bytea, uuid, text) FROM PUBLIC;

-- Tighten RLS policies on all mf_prodops tables
DROP POLICY IF EXISTS baseline_proj ON mf_prodops.production_baseline;
CREATE POLICY baseline_proj ON mf_prodops.production_baseline FOR ALL
  USING (
    owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  )
  WITH CHECK (
    owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM mf_opportunities.project p
      WHERE p.id = production_baseline.project_id
        AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    )
  );

DROP POLICY IF EXISTS budget_owner ON mf_prodops.budget_line;
CREATE POLICY budget_owner ON mf_prodops.budget_line FOR ALL
  USING (
    owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  )
  WITH CHECK (
    owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM mf_opportunities.project p
      WHERE p.id = budget_line.project_id
        AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    )
  );

DROP POLICY IF EXISTS expense_rw ON mf_prodops.expense_claim;
CREATE POLICY expense_rw ON mf_prodops.expense_claim FOR ALL
  USING (
    claimant_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR first_approver_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR second_approver_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  )
  WITH CHECK (
    claimant_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    AND mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    AND (
      budget_line_id IS NULL
      OR EXISTS (
        SELECT 1 FROM mf_prodops.budget_line bl
        WHERE bl.id = expense_claim.budget_line_id
          AND bl.project_id = expense_claim.project_id
      )
    )
  );

DROP POLICY IF EXISTS attendance_own ON mf_prodops.attendance_checkin;
CREATE POLICY attendance_own ON mf_prodops.attendance_checkin FOR ALL
  USING (
    account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (
      SELECT 1 FROM mf_opportunities.project p
      WHERE p.id = attendance_checkin.project_id
        AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    )
  )
  WITH CHECK (
    account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    AND mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  );

DROP POLICY IF EXISTS lookbook_rw ON mf_prodops.lookbook_item;
CREATE POLICY lookbook_rw ON mf_prodops.lookbook_item FOR ALL
  USING (
    owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  )
  WITH CHECK (
    owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM mf_opportunities.project p
      WHERE p.id = lookbook_item.project_id
        AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    )
  );

DROP POLICY IF EXISTS activity_rw ON mf_prodops.activity_event;
CREATE POLICY activity_rw ON mf_prodops.activity_event FOR ALL
  USING (
    actor_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (
      SELECT 1 FROM mf_opportunities.project p
      WHERE p.id = activity_event.project_id
        AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    )
    OR mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  )
  WITH CHECK (
    actor_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    AND mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  );

DROP POLICY IF EXISTS doc_appr_rw ON mf_prodops.doc_change_approval;
CREATE POLICY doc_appr_rw ON mf_prodops.doc_change_approval FOR ALL
  USING (
    requested_by = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR approver_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    OR mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
  )
  WITH CHECK (
    requested_by = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    AND mf_prodops.is_project_participant(project_id, nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    AND mf_prodops.document_belongs_to_project(document_id, project_id)
  );

-- ============================================================================
-- 2. Bounded Burn-on-Read Sweep (B-05 / R3)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_community.sweep_expired_burn_posts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_post mf_community.channel_post;
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_count integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    FOR v_post IN
        SELECT *
        FROM mf_community.channel_post
        WHERE (burn_on_read = true OR is_ephemeral = true)
          AND burned_at IS NULL
          AND burn_expires_at IS NOT NULL
          AND burn_expires_at <= v_now
        ORDER BY burn_expires_at ASC
        LIMIT 200
        FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE mf_community.channel_post
        SET body = '[BURNED]',
            burned_at = v_now,
            updated_at = v_now
        WHERE id = v_post.id;

        INSERT INTO mf_community.burn_audit_event (post_id, actor_id, action, occurred_at)
        VALUES (v_post.id, coalesce(v_post.revealed_by, v_post.author_id), 'BURNED', v_now);

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.sweep_expired_burn_posts() FROM PUBLIC;

-- ============================================================================
-- 3. Rich Media S3/floci & WebP Variants DDL + RPCs (B-08 / B-14 / R4)
-- ============================================================================

ALTER TABLE mf_uploads.media_object
    ADD COLUMN IF NOT EXISTS storage_backend text NOT NULL DEFAULT 'pg',
    ADD COLUMN IF NOT EXISTS quarantine_key text,
    ADD COLUMN IF NOT EXISTS derivative_key text,
    ADD COLUMN IF NOT EXISTS webp_derivative_bytes bytea,
    ADD COLUMN IF NOT EXISTS webp_derivative_key text,
    ADD COLUMN IF NOT EXISTS webp_sha256 text,
    ADD COLUMN IF NOT EXISTS variants_json jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $mo_h1_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_object'::regclass
          AND conname = 'media_object_storage_backend_check'
    ) THEN
        ALTER TABLE mf_uploads.media_object
            ADD CONSTRAINT media_object_storage_backend_check
            CHECK (storage_backend IN ('pg', 's3'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_object'::regclass
          AND conname = 'media_object_webp_derivative_bytes_check'
    ) THEN
        ALTER TABLE mf_uploads.media_object
            ADD CONSTRAINT media_object_webp_derivative_bytes_check
            CHECK (webp_derivative_bytes IS NULL OR octet_length(webp_derivative_bytes) <= 16777216);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_object'::regclass
          AND conname = 'media_object_webp_sha256_check'
    ) THEN
        ALTER TABLE mf_uploads.media_object
            ADD CONSTRAINT media_object_webp_sha256_check
            CHECK (webp_sha256 IS NULL OR webp_sha256 ~ '^[0-9a-f]{64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_object'::regclass
          AND conname = 'media_object_variants_json_check'
    ) THEN
        ALTER TABLE mf_uploads.media_object
            ADD CONSTRAINT media_object_variants_json_check
            CHECK (jsonb_typeof(variants_json) = 'array');
    END IF;
END $mo_h1_chk$;

CREATE OR REPLACE FUNCTION mf_uploads.release_rich_media_claim(p_media_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;

    UPDATE mf_uploads.media_metadata mm
    SET processing_status = 'QUEUED',
        updated_at = pg_catalog.clock_timestamp()
    FROM mf_uploads.media_object mo
    WHERE mo.id = mm.media_id
      AND mm.media_id = p_media_id
      AND mm.processing_status = 'PROCESSING'
      AND mo.scan_status = 'PENDING_SCAN';

    RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.release_rich_media_claim(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_uploads.set_rich_media_variants(
    p_media_id uuid,
    p_storage_backend text,
    p_derivative_key text,
    p_webp_bytes bytea,
    p_webp_key text,
    p_webp_sha256 text,
    p_variants jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_variants jsonb := coalesce(p_variants, '[]'::jsonb);
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;
    IF p_storage_backend NOT IN ('pg', 's3') THEN
        RAISE EXCEPTION 'INVALID_STORAGE_BACKEND' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_typeof(v_variants) <> 'array' THEN
        RAISE EXCEPTION 'INVALID_VARIANTS' USING ERRCODE = '22023';
    END IF;

    UPDATE mf_uploads.media_object
    SET storage_backend = p_storage_backend,
        derivative_key = p_derivative_key,
        webp_derivative_bytes = p_webp_bytes,
        webp_derivative_key = p_webp_key,
        webp_sha256 = p_webp_sha256,
        variants_json = v_variants,
        metadata_stripped = CASE
            WHEN scan_status = 'CLEARED'
             AND (
                 derivative_bytes IS NOT NULL
                 OR p_webp_bytes IS NOT NULL
                 OR (p_storage_backend = 's3' AND (p_derivative_key IS NOT NULL OR p_webp_key IS NOT NULL))
             )
            THEN true
            ELSE metadata_stripped
        END
    WHERE id = p_media_id;

    RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.set_rich_media_variants(uuid, text, text, bytea, text, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_uploads.claim_next_rich_media()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_mo mf_uploads.media_object;
    v_mm mf_uploads.media_metadata;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT mo.* INTO v_mo
    FROM mf_uploads.media_object mo
    JOIN mf_uploads.media_metadata mm ON mm.media_id = mo.id
    WHERE mo.scan_status = 'PENDING_SCAN'
      AND mo.upload_session_id IS NOT NULL
      AND (
          mo.quarantine_bytes IS NOT NULL
          OR (mo.storage_backend = 's3' AND mo.quarantine_key IS NOT NULL)
      )
      AND mm.processing_status = 'QUEUED'
    ORDER BY mo.created_at ASC, mo.id ASC
    FOR UPDATE OF mo, mm SKIP LOCKED
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE mf_uploads.media_metadata
    SET processing_status = 'PROCESSING',
        updated_at = pg_catalog.clock_timestamp()
    WHERE media_id = v_mo.id
    RETURNING * INTO v_mm;

    RETURN pg_catalog.jsonb_build_object(
        'mediaId', v_mo.id,
        'ownerId', v_mo.owner_id,
        'filename', v_mm.filename,
        'mimeType', coalesce(v_mm.mime_type, v_mo.mime_type),
        'mediaKind', coalesce(v_mm.media_kind, v_mo.media_kind),
        'originalSha256', v_mo.original_sha256,
        'byteSize', v_mo.byte_size,
        'storageBackend', v_mo.storage_backend,
        'quarantineKey', v_mo.quarantine_key,
        'objectKey', v_mo.object_key,
        'quarantineBytesBase64', CASE
            WHEN v_mo.quarantine_bytes IS NOT NULL
            THEN pg_catalog.replace(pg_catalog.encode(v_mo.quarantine_bytes, 'base64'), E'\n', '')
            ELSE NULL
        END
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.claim_next_rich_media() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_uploads.complete_rich_media(
    p_media_id uuid,
    p_scan_status text,
    p_processing_status text,
    p_derivative_bytes bytea,
    p_derivative_sha256 text,
    p_blurhash text,
    p_dominant_color text,
    p_width integer,
    p_height integer,
    p_aspect_ratio real,
    p_duration_ms integer,
    p_video_codec text,
    p_audio_codec text,
    p_frame_rate real,
    p_extracted_text text,
    p_extraction_status text,
    p_page_count integer,
    p_processing_error text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_mo mf_uploads.media_object;
    v_cleared boolean := (p_scan_status = 'CLEARED');
    v_has_deriv boolean;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;

    IF p_scan_status NOT IN (
        'CLEARED',
        'REJECTED_TYPE_MISMATCH',
        'QUARANTINED_MALWARE',
        'INTEGRITY_MISMATCH',
        'REJECTED_UNSUPPORTED_FORMAT',
        'REJECTED_DECODE',
        'REJECTED_VIDEO_BOUNDS'
    ) THEN
        RAISE EXCEPTION 'INVALID_SCAN_STATUS' USING ERRCODE = '22023';
    END IF;

    IF p_processing_status NOT IN ('COMPLETE', 'FAILED', 'BLOCKED_MALWARE') THEN
        RAISE EXCEPTION 'INVALID_PROCESSING_STATUS' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = p_media_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    v_has_deriv := (
        p_scan_status = 'CLEARED'
        AND (
            p_derivative_bytes IS NOT NULL
            OR (v_mo.storage_backend = 's3' AND p_derivative_sha256 IS NOT NULL)
        )
    );

    UPDATE mf_uploads.media_object
    SET scan_status = p_scan_status,
        bucket = CASE WHEN v_cleared THEN 'CLEARED' ELSE 'QUARANTINE' END,
        derivative_bytes = CASE WHEN v_cleared AND p_derivative_bytes IS NOT NULL THEN p_derivative_bytes ELSE NULL END,
        derivative_sha256 = CASE WHEN v_cleared AND (p_derivative_bytes IS NOT NULL OR p_derivative_sha256 IS NOT NULL) THEN p_derivative_sha256 ELSE NULL END,
        metadata_stripped = v_has_deriv,
        quarantine_bytes = CASE
            WHEN p_scan_status IN (
                'CLEARED',
                'REJECTED_TYPE_MISMATCH',
                'REJECTED_UNSUPPORTED_FORMAT',
                'REJECTED_DECODE',
                'REJECTED_VIDEO_BOUNDS'
            ) THEN NULL
            ELSE quarantine_bytes
        END
    WHERE id = p_media_id;

    UPDATE mf_uploads.media_metadata
    SET scan_status = p_scan_status,
        processing_status = p_processing_status,
        processing_error = p_processing_error,
        blurhash = CASE WHEN v_cleared THEN p_blurhash ELSE NULL END,
        dominant_color = CASE WHEN v_cleared THEN p_dominant_color ELSE NULL END,
        width = CASE WHEN v_cleared THEN p_width ELSE NULL END,
        height = CASE WHEN v_cleared THEN p_height ELSE NULL END,
        aspect_ratio = CASE WHEN v_cleared THEN p_aspect_ratio ELSE NULL END,
        duration_ms = CASE WHEN v_cleared THEN p_duration_ms ELSE NULL END,
        video_codec = CASE WHEN v_cleared THEN p_video_codec ELSE NULL END,
        audio_codec = CASE WHEN v_cleared THEN p_audio_codec ELSE NULL END,
        frame_rate = CASE WHEN v_cleared THEN p_frame_rate ELSE NULL END,
        extracted_text = CASE WHEN v_cleared THEN coalesce(p_extracted_text, '') ELSE '' END,
        extraction_status = CASE
            WHEN v_cleared THEN coalesce(p_extraction_status, 'NONE')
            WHEN p_extraction_status = 'FAILED' THEN 'FAILED'
            ELSE 'NONE'
        END,
        page_count = CASE WHEN v_cleared THEN p_page_count ELSE NULL END,
        processed_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    WHERE media_id = p_media_id;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.complete_rich_media(uuid, text, text, bytea, text, text, text, integer, integer, real, integer, text, text, real, text, text, integer, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_uploads.requeue_stale_rich_media()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_count integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    WITH stale AS (
        SELECT mm.media_id
        FROM mf_uploads.media_metadata mm
        JOIN mf_uploads.media_object mo ON mo.id = mm.media_id
        WHERE mm.processing_status = 'PROCESSING'
          AND mm.updated_at <= pg_catalog.clock_timestamp() - interval '5 minutes'
          AND mo.scan_status = 'PENDING_SCAN'
          AND (
              mo.quarantine_bytes IS NOT NULL
              OR (mo.storage_backend = 's3' AND mo.quarantine_key IS NOT NULL)
          )
        FOR UPDATE OF mm SKIP LOCKED
    )
    UPDATE mf_uploads.media_metadata mm
    SET processing_status = 'QUEUED',
        updated_at = pg_catalog.clock_timestamp()
    FROM stale
    WHERE mm.media_id = stale.media_id;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.requeue_stale_rich_media() FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_uploads.get_cleared_media_preview(p_media_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_mo mf_uploads.media_object;
    v_visible boolean := false;
BEGIN
    IF p_media_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = p_media_id
      AND mo.scan_status = 'CLEARED'
      AND mo.metadata_stripped = true
      AND (
          mo.derivative_bytes IS NOT NULL
          OR mo.webp_derivative_bytes IS NOT NULL
          OR (
              mo.storage_backend = 's3'
              AND (mo.derivative_key IS NOT NULL OR mo.webp_derivative_key IS NOT NULL)
          )
      );

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF v_viewer IS NOT NULL AND v_mo.owner_id = v_viewer THEN
        v_visible := true;
    ELSE
        v_visible := EXISTS (
            SELECT 1
            FROM mf_community.feed_post_attachment fpa
            WHERE fpa.media_id = p_media_id
              AND mf_community.is_feed_post_visible(fpa.post_id, v_viewer)
        ) OR EXISTS (
            SELECT 1
            FROM mf_community.article a
            WHERE a.cover_media_id = p_media_id
              AND (
                  (
                      a.status IN ('PUBLISHED', 'UNLISTED')
                      AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, v_viewer))
                  )
                  OR (
                      v_viewer IS NOT NULL
                      AND (a.author_id = v_viewer OR mf_community.is_accepted_coauthor(a.id, v_viewer))
                  )
              )
        );
    END IF;

    IF NOT v_visible THEN
        RETURN NULL;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'mediaId', v_mo.id,
        'mimeType', 'image/png',
        'derivativeBase64', CASE
            WHEN v_mo.derivative_bytes IS NOT NULL
            THEN pg_catalog.replace(pg_catalog.encode(v_mo.derivative_bytes, 'base64'), E'\n', '')
            ELSE NULL
        END,
        'storageBackend', v_mo.storage_backend,
        'derivativeKey', v_mo.derivative_key,
        'webpDerivativeKey', v_mo.webp_derivative_key,
        'webpBase64', CASE
            WHEN v_mo.webp_derivative_bytes IS NOT NULL
            THEN pg_catalog.replace(pg_catalog.encode(v_mo.webp_derivative_bytes, 'base64'), E'\n', '')
            ELSE NULL
        END,
        'variants', v_mo.variants_json
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.get_cleared_media_preview(uuid) FROM PUBLIC;

-- ============================================================================
-- 4. Justified FK & Composite Indexes (R3)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_prodops_baseline_proj
    ON mf_prodops.production_baseline(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_prodops_doc_appr_proj
    ON mf_prodops.doc_change_approval(project_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_prodops_doc_appr_doc
    ON mf_prodops.doc_change_approval(document_id);

CREATE INDEX IF NOT EXISTS idx_prodops_budget_proj
    ON mf_prodops.budget_line(project_id, department, category);

CREATE INDEX IF NOT EXISTS idx_prodops_expense_budget_line
    ON mf_prodops.expense_claim(budget_line_id)
    WHERE budget_line_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_prodops_lookbook_proj
    ON mf_prodops.lookbook_item(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_channel_post_active_seq
    ON mf_community.channel_post(channel_id, seq DESC)
    WHERE burned_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_channel_post_burn_due
    ON mf_community.channel_post(burn_expires_at)
    WHERE (burn_on_read = true OR is_ephemeral = true)
      AND burned_at IS NULL
      AND burn_expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_feed_post_visible_created
    ON mf_community.feed_post(created_at DESC, id DESC)
    WHERE deleted_at IS NULL AND moderation_state = 'VISIBLE';

CREATE INDEX IF NOT EXISTS idx_listing_pub_created
    ON mf_marketplace.resource_listing(created_at DESC, id DESC)
    WHERE status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_eng_vault_doc_proj
    ON mf_engagements.vault_document(project_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_eng_member_role_active
    ON mf_engagements.project_member_role(project_id, member_id)
    WHERE status = 'ACTIVE' AND revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_delegate_active
    ON mf_hiring.project_delegate(project_id, delegate_id)
    WHERE revoked_at IS NULL;

-- ============================================================================
-- 5. Explicit Least-Privilege SQL GRANTs
-- ============================================================================

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_prodops, mf_uploads TO mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_prodops.is_project_participant(uuid, uuid),
            mf_prodops.document_belongs_to_project(uuid, uuid),
            mf_prodops.approve_expense_claim(bytea, uuid, integer),
            mf_prodops.decide_doc_change_approval(bytea, uuid, text),
            mf_uploads.get_cleared_media_preview(uuid)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_community, mf_uploads TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_community.sweep_expired_burn_posts(),
            mf_uploads.release_rich_media_claim(uuid),
            mf_uploads.set_rich_media_variants(uuid, text, text, bytea, text, text, jsonb),
            mf_uploads.claim_next_rich_media(),
            mf_uploads.complete_rich_media(uuid, text, text, bytea, text, text, text, integer, integer, real, integer, text, text, real, text, text, integer, text),
            mf_uploads.requeue_stale_rich_media()
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (59)
ON CONFLICT (version) DO NOTHING;

COMMIT;
