BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 64) THEN
        RAISE EXCEPTION 'Schema v64 required for 0065 complete Studio Vault';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Studio Vault Pre-Entry Consent Gate & DLP Policy (Choice 1: A+B)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.vault_dlp_policy (
    project_id uuid PRIMARY KEY REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    strict_lockdown_required boolean NOT NULL DEFAULT true,
    allow_downloads boolean NOT NULL DEFAULT false CHECK (allow_downloads = false),
    allow_print boolean NOT NULL DEFAULT false CHECK (allow_print = false),
    allow_clipboard boolean NOT NULL DEFAULT false CHECK (allow_clipboard = false),
    watermark_include_handle boolean NOT NULL DEFAULT true,
    watermark_include_logo boolean NOT NULL DEFAULT true,
    max_session_minutes integer NOT NULL DEFAULT 120 CHECK (max_session_minutes BETWEEN 15 AND 480),
    nsfw_auto_freeze boolean NOT NULL DEFAULT true,
    policy_version text NOT NULL DEFAULT '2026-12-sv1' CHECK (pg_catalog.char_length(pg_catalog.btrim(policy_version)) BETWEEN 3 AND 40),
    updated_by uuid NULL REFERENCES mf_identity.account(id),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

REVOKE ALL ON TABLE mf_engagements.vault_dlp_policy FROM PUBLIC;
ALTER TABLE mf_engagements.vault_dlp_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_dlp_policy FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_dlp_policy_participant_read ON mf_engagements.vault_dlp_policy;
CREATE POLICY vault_dlp_policy_participant_read ON mf_engagements.vault_dlp_policy FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_dlp_policy.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = vault_dlp_policy.project_id
              AND r.member_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND r.status = 'ACTIVE'
              AND r.revoked_at IS NULL
        )
    );

CREATE TABLE IF NOT EXISTS mf_engagements.vault_policy_consent (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    policy_version text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(policy_version)) BETWEEN 3 AND 40),
    dos_and_donts_accepted boolean NOT NULL CHECK (dos_and_donts_accepted = true),
    watermark_notice_accepted boolean NOT NULL CHECK (watermark_notice_accepted = true),
    no_capture_pledge boolean NOT NULL CHECK (no_capture_pledge = true),
    accepted_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    UNIQUE (project_id, account_id, policy_version)
);

REVOKE ALL ON TABLE mf_engagements.vault_policy_consent FROM PUBLIC;
ALTER TABLE mf_engagements.vault_policy_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_policy_consent FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_policy_consent_own_or_owner ON mf_engagements.vault_policy_consent;
CREATE POLICY vault_policy_consent_own_or_owner ON mf_engagements.vault_policy_consent FOR SELECT
    USING (
        account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_policy_consent.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

-- ============================================================================
-- 2. Active Lockdown Session Management (Continuous Sync + Revocation)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.vault_lockdown_session (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    session_mode text NOT NULL CHECK (session_mode IN ('SEB_LOCKDOWN', 'SYNTHETIC_PREVIEW', 'ROUTINE_WEB')),
    seb_verified boolean NOT NULL DEFAULT false,
    config_key_hash text NULL CHECK (config_key_hash IS NULL OR config_key_hash ~ '^[a-f0-9]{64}$'),
    device_platform text NOT NULL DEFAULT 'unknown' CHECK (pg_catalog.char_length(device_platform) <= 32),
    started_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    last_heartbeat_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz NULL,
    revoked_by uuid NULL REFERENCES mf_identity.account(id),
    revoke_reason text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(revoke_reason) <= 200)
);

CREATE INDEX IF NOT EXISTS idx_vault_lockdown_session_proj_active
    ON mf_engagements.vault_lockdown_session (project_id, expires_at DESC)
    WHERE revoked_at IS NULL;

REVOKE ALL ON TABLE mf_engagements.vault_lockdown_session FROM PUBLIC;
ALTER TABLE mf_engagements.vault_lockdown_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_lockdown_session FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_lockdown_session_read ON mf_engagements.vault_lockdown_session;
CREATE POLICY vault_lockdown_session_read ON mf_engagements.vault_lockdown_session FOR SELECT
    USING (
        account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_lockdown_session.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

-- ============================================================================
-- 3. Encrypted Private Binary Blob Storage + NSFW Quarantine & Upload Freeze
--    (Choices 2 & 4; ADR-018 reversible holds, zero automatic permanent bans)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.vault_encrypted_blob (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    document_id uuid NULL REFERENCES mf_engagements.vault_document(id) ON DELETE CASCADE,
    document_version_id uuid NULL REFERENCES mf_engagements.document_version(id) ON DELETE CASCADE,
    bucket_kind text NOT NULL DEFAULT 'quarantine'
        CHECK (bucket_kind IN ('quarantine', 'protected_encrypted', 'receipt_encrypted')),
    filename_safe text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(filename_safe)) BETWEEN 1 AND 160),
    content_type text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'video/mp4')),
    byte_length bigint NOT NULL CHECK (byte_length > 0 AND byte_length <= 20971520),
    original_sha256 text NOT NULL CHECK (original_sha256 ~ '^[a-f0-9]{64}$'),
    ciphertext_sha256 text NOT NULL CHECK (ciphertext_sha256 ~ '^[a-f0-9]{64}$'),
    encryption_key_id text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(encryption_key_id)) BETWEEN 1 AND 80),
    iv_hex text NOT NULL CHECK (iv_hex ~ '^[a-f0-9]{24}$'),
    auth_tag_hex text NOT NULL CHECK (auth_tag_hex ~ '^[a-f0-9]{32}$'),
    ciphertext bytea NOT NULL,
    exif_stripped boolean NOT NULL DEFAULT false,
    scan_status text NOT NULL DEFAULT 'PENDING_SCAN'
        CHECK (scan_status IN ('PENDING_SCAN', 'CLEAN', 'INFECTED', 'QUARANTINED')),
    nsfw_status text NOT NULL DEFAULT 'PENDING'
        CHECK (nsfw_status IN ('PENDING', 'CLEAR', 'QUARANTINED', 'RELEASED', 'CONFIRMED_EXPLICIT')),
    nsfw_top_class text NOT NULL DEFAULT 'Neutral'
        CHECK (nsfw_top_class IN ('Drawing', 'Hentai', 'Neutral', 'Porn', 'Sexy')),
    nsfw_score numeric(5,4) NOT NULL DEFAULT 0 CHECK (nsfw_score >= 0 AND nsfw_score <= 1),
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_vault_encrypted_blob_doc
    ON mf_engagements.vault_encrypted_blob (project_id, document_id, created_at DESC);

REVOKE ALL ON TABLE mf_engagements.vault_encrypted_blob FROM PUBLIC;
ALTER TABLE mf_engagements.vault_encrypted_blob ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_encrypted_blob FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_encrypted_blob_owner_only ON mf_engagements.vault_encrypted_blob;
CREATE POLICY vault_encrypted_blob_owner_only ON mf_engagements.vault_encrypted_blob FOR SELECT
    USING (EXISTS (
        SELECT 1 FROM mf_opportunities.project p
        WHERE p.id = vault_encrypted_blob.project_id
          AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

CREATE TABLE IF NOT EXISTS mf_engagements.vault_nsfw_incident (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    blob_id uuid NOT NULL REFERENCES mf_engagements.vault_encrypted_blob(id) ON DELETE CASCADE,
    document_id uuid NULL REFERENCES mf_engagements.vault_document(id) ON DELETE SET NULL,
    uploader_id uuid NOT NULL REFERENCES mf_identity.account(id),
    detected_class text NOT NULL CHECK (detected_class IN ('Hentai', 'Porn', 'Sexy', 'Drawing', 'Neutral')),
    score numeric(5,4) NOT NULL CHECK (score >= 0 AND score <= 1),
    detector_kind text NOT NULL DEFAULT 'LOCAL_HEURISTIC_V1' CHECK (pg_catalog.char_length(detector_kind) <= 64),
    reasons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (pg_catalog.jsonb_typeof(reasons) = 'array'),
    status text NOT NULL DEFAULT 'QUARANTINED_PENDING_REVIEW'
        CHECK (status IN ('QUARANTINED_PENDING_REVIEW', 'RELEASED', 'CONFIRMED_EXPLICIT', 'SUSPENSION_RECOMMENDED')),
    auto_suspended boolean NOT NULL DEFAULT false CHECK (auto_suspended = false),
    reviewer_id uuid NULL REFERENCES mf_identity.account(id),
    review_note text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(review_note) <= 1000),
    decided_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_vault_nsfw_incident_proj
    ON mf_engagements.vault_nsfw_incident (project_id, status, created_at DESC);

REVOKE ALL ON TABLE mf_engagements.vault_nsfw_incident FROM PUBLIC;
ALTER TABLE mf_engagements.vault_nsfw_incident ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_nsfw_incident FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_nsfw_incident_owner_only ON mf_engagements.vault_nsfw_incident;
CREATE POLICY vault_nsfw_incident_owner_only ON mf_engagements.vault_nsfw_incident FOR SELECT
    USING (EXISTS (
        SELECT 1 FROM mf_opportunities.project p
        WHERE p.id = vault_nsfw_incident.project_id
          AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

CREATE TABLE IF NOT EXISTS mf_engagements.vault_upload_freeze (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    incident_id uuid NULL REFERENCES mf_engagements.vault_nsfw_incident(id) ON DELETE SET NULL,
    reason text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(reason)) BETWEEN 3 AND 240),
    frozen_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    lifted_at timestamptz NULL,
    lifted_by uuid NULL REFERENCES mf_identity.account(id)
);

CREATE INDEX IF NOT EXISTS idx_vault_upload_freeze_active
    ON mf_engagements.vault_upload_freeze (project_id, account_id)
    WHERE lifted_at IS NULL;

REVOKE ALL ON TABLE mf_engagements.vault_upload_freeze FROM PUBLIC;
ALTER TABLE mf_engagements.vault_upload_freeze ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_upload_freeze FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_upload_freeze_read ON mf_engagements.vault_upload_freeze;
CREATE POLICY vault_upload_freeze_read ON mf_engagements.vault_upload_freeze FOR SELECT
    USING (
        account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_upload_freeze.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

-- ============================================================================
-- 4. Visual Node Board (Choice 5: Entity Graph + Freeform Storyboard)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.vault_board_node (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    board_mode text NOT NULL DEFAULT 'STORYBOARD' CHECK (board_mode IN ('ENTITY_GRAPH', 'STORYBOARD')),
    node_type text NOT NULL CHECK (node_type IN ('PROJECT', 'CREW', 'TASK', 'DOC', 'BUDGET', 'STICKY', 'SCENE')),
    entity_ref_id text NULL CHECK (entity_ref_id IS NULL OR pg_catalog.char_length(entity_ref_id) <= 120),
    label text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(label)) BETWEEN 1 AND 120),
    summary text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(summary) <= 800),
    status_badge text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(status_badge) <= 40),
    color_token text NOT NULL DEFAULT 'neutral' CHECK (color_token IN ('neutral', 'accent', 'success', 'warning', 'danger', 'info')),
    pos_x integer NOT NULL DEFAULT 100 CHECK (pos_x BETWEEN -2000 AND 5000),
    pos_y integer NOT NULL DEFAULT 100 CHECK (pos_y BETWEEN -2000 AND 5000),
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_vault_board_node_proj
    ON mf_engagements.vault_board_node (project_id, board_mode);

REVOKE ALL ON TABLE mf_engagements.vault_board_node FROM PUBLIC;
ALTER TABLE mf_engagements.vault_board_node ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_board_node FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_board_node_read ON mf_engagements.vault_board_node;
CREATE POLICY vault_board_node_read ON mf_engagements.vault_board_node FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_board_node.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = vault_board_node.project_id
              AND r.member_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND r.status = 'ACTIVE'
              AND r.revoked_at IS NULL
        )
    );

CREATE TABLE IF NOT EXISTS mf_engagements.vault_board_edge (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    board_mode text NOT NULL DEFAULT 'STORYBOARD' CHECK (board_mode IN ('ENTITY_GRAPH', 'STORYBOARD')),
    source_node_id uuid NOT NULL REFERENCES mf_engagements.vault_board_node(id) ON DELETE CASCADE,
    target_node_id uuid NOT NULL REFERENCES mf_engagements.vault_board_node(id) ON DELETE CASCADE,
    label text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(label) <= 60),
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    CHECK (source_node_id <> target_node_id),
    UNIQUE (project_id, board_mode, source_node_id, target_node_id)
);

REVOKE ALL ON TABLE mf_engagements.vault_board_edge FROM PUBLIC;
ALTER TABLE mf_engagements.vault_board_edge ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_board_edge FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_board_edge_read ON mf_engagements.vault_board_edge;
CREATE POLICY vault_board_edge_read ON mf_engagements.vault_board_edge FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_board_edge.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = vault_board_edge.project_id
              AND r.member_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND r.status = 'ACTIVE'
              AND r.revoked_at IS NULL
        )
    );

-- ============================================================================
-- 5. Project-Type Workflow Templates with Loop-Back Checklists
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.vault_workflow_instance (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL UNIQUE REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    template_type text NOT NULL CHECK (template_type IN ('FEATURE_FILM', 'SHORT_FILM', 'MUSIC_SCORE', 'REELS')),
    current_step_key text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(current_step_key)) BETWEEN 1 AND 60),
    total_loops integer NOT NULL DEFAULT 0 CHECK (total_loops >= 0),
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

REVOKE ALL ON TABLE mf_engagements.vault_workflow_instance FROM PUBLIC;
ALTER TABLE mf_engagements.vault_workflow_instance ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_workflow_instance FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_workflow_inst_read ON mf_engagements.vault_workflow_instance;
CREATE POLICY vault_workflow_inst_read ON mf_engagements.vault_workflow_instance FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_workflow_instance.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = vault_workflow_instance.project_id
              AND r.member_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND r.status = 'ACTIVE'
              AND r.revoked_at IS NULL
        )
    );

CREATE TABLE IF NOT EXISTS mf_engagements.vault_workflow_step (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_id uuid NOT NULL REFERENCES mf_engagements.vault_workflow_instance(id) ON DELETE CASCADE,
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    step_order integer NOT NULL CHECK (step_order >= 1),
    step_key text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(step_key)) BETWEEN 1 AND 60),
    title text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(title)) BETWEEN 1 AND 120),
    phase_group text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(phase_group)) BETWEEN 1 AND 60),
    checklist_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (pg_catalog.jsonb_typeof(checklist_items) = 'array'),
    loop_target_step_key text NULL CHECK (loop_target_step_key IS NULL OR pg_catalog.char_length(loop_target_step_key) <= 60),
    status text NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'IN_PROGRESS', 'APPROVED', 'INCOMPLETE', 'REJECTED')),
    loop_count integer NOT NULL DEFAULT 0 CHECK (loop_count >= 0),
    last_note text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(last_note) <= 500),
    updated_by uuid NULL REFERENCES mf_identity.account(id),
    updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    UNIQUE (workflow_id, step_key)
);

REVOKE ALL ON TABLE mf_engagements.vault_workflow_step FROM PUBLIC;
ALTER TABLE mf_engagements.vault_workflow_step ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_workflow_step FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_workflow_step_read ON mf_engagements.vault_workflow_step;
CREATE POLICY vault_workflow_step_read ON mf_engagements.vault_workflow_step FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_workflow_step.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = vault_workflow_step.project_id
              AND r.member_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
              AND r.status = 'ACTIVE'
              AND r.revoked_at IS NULL
        )
    );

-- ============================================================================
-- 6. Daily Progress Email Digest Deduplication Log
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.vault_daily_digest_log (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    recipient_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    report_date date NOT NULL,
    event_id text NOT NULL,
    summary_sha256 text NOT NULL CHECK (summary_sha256 ~ '^[a-f0-9]{64}$'),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    UNIQUE (project_id, recipient_id, report_date)
);

REVOKE ALL ON TABLE mf_engagements.vault_daily_digest_log FROM PUBLIC;
ALTER TABLE mf_engagements.vault_daily_digest_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_daily_digest_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_daily_digest_owner_read ON mf_engagements.vault_daily_digest_log;
CREATE POLICY vault_daily_digest_owner_read ON mf_engagements.vault_daily_digest_log FOR SELECT
    USING (
        recipient_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        OR EXISTS (
            SELECT 1 FROM mf_opportunities.project p
            WHERE p.id = vault_daily_digest_log.project_id
              AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
        )
    );

-- ============================================================================
-- 7. Additive Columns on mf_prodops Attendance & Expense Claims (Choice 3)
--    ADR-019 biometric_collected=false & ADR-012 payment_execution_enabled=false
--    CHECK constraints remain strictly UNTOUCHED.
-- ============================================================================

ALTER TABLE mf_prodops.attendance_checkin
    ADD COLUMN IF NOT EXISTS shift_label text NOT NULL DEFAULT 'GENERAL' CHECK (pg_catalog.char_length(shift_label) <= 40),
    ADD COLUMN IF NOT EXISTS location_note text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(location_note) <= 120),
    ADD COLUMN IF NOT EXISTS webauthn_verified boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS webauthn_credential_id text NULL CHECK (webauthn_credential_id IS NULL OR pg_catalog.char_length(webauthn_credential_id) <= 160),
    ADD COLUMN IF NOT EXISTS selfie_opt_in boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS selfie_sha256 text NULL CHECK (selfie_sha256 IS NULL OR selfie_sha256 ~ '^[a-f0-9]{64}$'),
    ADD COLUMN IF NOT EXISTS verification_mode text NOT NULL DEFAULT 'MANUAL'
        CHECK (verification_mode IN ('MANUAL', 'WEBAUTHN', 'OPT_IN_SELFIE_RECEIPT'));

ALTER TABLE mf_prodops.expense_claim
    ADD COLUMN IF NOT EXISTS receipt_blob_id uuid NULL REFERENCES mf_engagements.vault_encrypted_blob(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS receipt_content_type text NULL CHECK (receipt_content_type IS NULL OR receipt_content_type IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
    ADD COLUMN IF NOT EXISTS receipt_watermarked_sha256 text NULL CHECK (receipt_watermarked_sha256 IS NULL OR receipt_watermarked_sha256 ~ '^[a-f0-9]{64}$'),
    ADD COLUMN IF NOT EXISTS receipt_uploaded_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS claimant_handle text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(claimant_handle) <= 40);

-- ============================================================================
-- 8. SECURITY DEFINER RPCs (All SET search_path = pg_catalog + REVOKE PUBLIC)
-- ============================================================================

-- Helper: returns sanitized @handle or fallback opaque label (zero email/phone/IP/govt ID).
CREATE OR REPLACE FUNCTION mf_engagements.get_safe_viewer_handle(p_account_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
    SELECT COALESCE(
        (SELECT '@' || hr.handle_canonical FROM mf_profile.handle_reservation hr WHERE hr.account_id = p_account_id),
        'crew-' || pg_catalog.left(pg_catalog.replace(p_account_id::text, '-', ''), 8)
    );
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_safe_viewer_handle(uuid) FROM PUBLIC;

-- Policy & Consent RPCs
CREATE OR REPLACE FUNCTION mf_engagements.get_vault_policy_status(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_owner boolean;
    v_is_participant boolean;
    v_policy mf_engagements.vault_dlp_policy%ROWTYPE;
    v_consent mf_engagements.vault_policy_consent%ROWTYPE;
    v_freeze mf_engagements.vault_upload_freeze%ROWTYPE;
BEGIN
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
      INTO v_is_owner;
    SELECT (v_is_owner OR EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
    )) INTO v_is_participant;

    IF NOT COALESCE(v_is_participant, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_policy FROM mf_engagements.vault_dlp_policy WHERE project_id = p_project_id;
    IF v_policy.project_id IS NULL THEN
        v_policy.project_id := p_project_id;
        v_policy.strict_lockdown_required := true;
        v_policy.allow_downloads := false;
        v_policy.allow_print := false;
        v_policy.allow_clipboard := false;
        v_policy.watermark_include_handle := true;
        v_policy.watermark_include_logo := true;
        v_policy.max_session_minutes := 120;
        v_policy.nsfw_auto_freeze := true;
        v_policy.policy_version := '2026-12-sv1';
    END IF;

    SELECT * INTO v_consent
    FROM mf_engagements.vault_policy_consent
    WHERE project_id = p_project_id AND account_id = actor AND policy_version = v_policy.policy_version;

    SELECT * INTO v_freeze
    FROM mf_engagements.vault_upload_freeze
    WHERE project_id = p_project_id AND account_id = actor AND lifted_at IS NULL
    ORDER BY frozen_at DESC LIMIT 1;

    RETURN pg_catalog.jsonb_build_object(
        'projectId', p_project_id,
        'isOwner', v_is_owner,
        'viewerHandle', mf_engagements.get_safe_viewer_handle(actor),
        'policy', pg_catalog.jsonb_build_object(
            'strictLockdownRequired', v_policy.strict_lockdown_required,
            'allowDownloads', false,
            'allowPrint', false,
            'allowClipboard', false,
            'watermarkIncludeHandle', v_policy.watermark_include_handle,
            'watermarkIncludeLogo', v_policy.watermark_include_logo,
            'maxSessionMinutes', v_policy.max_session_minutes,
            'nsfwAutoFreeze', v_policy.nsfw_auto_freeze,
            'policyVersion', v_policy.policy_version
        ),
        'consented', (v_consent.id IS NOT NULL),
        'consentedAt', v_consent.accepted_at,
        'uploadFrozen', (v_freeze.id IS NOT NULL),
        'uploadFreezeReason', v_freeze.reason
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_vault_policy_status(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.record_vault_policy_consent(
    p_bearer bytea,
    p_project_id uuid,
    p_policy_version text,
    p_dos_and_donts boolean,
    p_watermark_notice boolean,
    p_no_capture_pledge boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_allowed boolean;
    v_row mf_engagements.vault_policy_consent%ROWTYPE;
BEGIN
    IF NOT (COALESCE(p_dos_and_donts, false) AND COALESCE(p_watermark_notice, false) AND COALESCE(p_no_capture_pledge, false)) THEN
        RAISE EXCEPTION 'VAULT_CONSENT_REQUIRED' USING ERRCODE = '22023';
    END IF;
    SELECT (
        EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
        )
    ) INTO v_allowed;
    IF NOT COALESCE(v_allowed, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    INSERT INTO mf_engagements.vault_policy_consent (
        project_id, account_id, policy_version, dos_and_donts_accepted, watermark_notice_accepted, no_capture_pledge
    ) VALUES (
        p_project_id, actor, pg_catalog.btrim(p_policy_version), true, true, true
    )
    ON CONFLICT (project_id, account_id, policy_version) DO UPDATE
        SET accepted_at = pg_catalog.clock_timestamp()
    RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
        'vault.policy.consent', 'ALLOW', 'version=' || v_row.policy_version);

    RETURN pg_catalog.jsonb_build_object(
        'consented', true,
        'policyVersion', v_row.policy_version,
        'acceptedAt', v_row.accepted_at
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.record_vault_policy_consent(bytea, uuid, text, boolean, boolean, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.update_vault_dlp_policy(
    p_bearer bytea,
    p_project_id uuid,
    p_strict_lockdown boolean,
    p_max_session_minutes integer,
    p_nsfw_auto_freeze boolean,
    p_watermark_include_handle boolean,
    p_watermark_include_logo boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_row mf_engagements.vault_dlp_policy%ROWTYPE;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    INSERT INTO mf_engagements.vault_dlp_policy (
        project_id, strict_lockdown_required, max_session_minutes, nsfw_auto_freeze,
        watermark_include_handle, watermark_include_logo, updated_by, updated_at
    ) VALUES (
        p_project_id, COALESCE(p_strict_lockdown, true),
        GREATEST(15, LEAST(480, COALESCE(p_max_session_minutes, 120))),
        COALESCE(p_nsfw_auto_freeze, true),
        COALESCE(p_watermark_include_handle, true),
        COALESCE(p_watermark_include_logo, true),
        actor, pg_catalog.clock_timestamp()
    )
    ON CONFLICT (project_id) DO UPDATE SET
        strict_lockdown_required = EXCLUDED.strict_lockdown_required,
        max_session_minutes = EXCLUDED.max_session_minutes,
        nsfw_auto_freeze = EXCLUDED.nsfw_auto_freeze,
        watermark_include_handle = EXCLUDED.watermark_include_handle,
        watermark_include_logo = EXCLUDED.watermark_include_logo,
        updated_by = actor,
        updated_at = pg_catalog.clock_timestamp()
    RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
        'vault.dlp_policy.update', 'ALLOW', 'strict=' || v_row.strict_lockdown_required::text);

    RETURN pg_catalog.jsonb_build_object(
        'strictLockdownRequired', v_row.strict_lockdown_required,
        'allowDownloads', false,
        'allowPrint', false,
        'allowClipboard', false,
        'maxSessionMinutes', v_row.max_session_minutes,
        'nsfwAutoFreeze', v_row.nsfw_auto_freeze,
        'watermarkIncludeHandle', v_row.watermark_include_handle,
        'watermarkIncludeLogo', v_row.watermark_include_logo,
        'policyVersion', v_row.policy_version
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.update_vault_dlp_policy(bytea, uuid, boolean, integer, boolean, boolean, boolean) FROM PUBLIC;

-- Lockdown session RPCs
CREATE OR REPLACE FUNCTION mf_engagements.start_vault_lockdown_session(
    p_bearer bytea,
    p_project_id uuid,
    p_session_mode text,
    p_seb_verified boolean,
    p_config_key_hash text,
    p_device_platform text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_allowed boolean;
    v_max_mins integer := 120;
    v_row mf_engagements.vault_lockdown_session%ROWTYPE;
BEGIN
    IF p_session_mode NOT IN ('SEB_LOCKDOWN', 'SYNTHETIC_PREVIEW', 'ROUTINE_WEB') THEN
        RAISE EXCEPTION 'INVALID_SESSION_MODE' USING ERRCODE = '22023';
    END IF;
    SELECT (
        EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
        )
    ) INTO v_allowed;
    IF NOT COALESCE(v_allowed, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(max_session_minutes, 120) INTO v_max_mins
    FROM mf_engagements.vault_dlp_policy WHERE project_id = p_project_id;
    v_max_mins := COALESCE(v_max_mins, 120);

    INSERT INTO mf_engagements.vault_lockdown_session (
        project_id, account_id, session_mode, seb_verified, config_key_hash, device_platform, expires_at
    ) VALUES (
        p_project_id, actor, p_session_mode, COALESCE(p_seb_verified, false),
        CASE WHEN p_config_key_hash ~ '^[a-f0-9]{64}$' THEN p_config_key_hash ELSE NULL END,
        pg_catalog.left(COALESCE(p_device_platform, 'unknown'), 32),
        pg_catalog.clock_timestamp() + pg_catalog.make_interval(mins => v_max_mins)
    )
    RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
        'vault.lockdown_session.start', 'ALLOW', 'session=' || v_row.id::text || ' mode=' || v_row.session_mode);

    RETURN pg_catalog.jsonb_build_object(
        'id', v_row.id,
        'projectId', v_row.project_id,
        'sessionMode', v_row.session_mode,
        'sebVerified', v_row.seb_verified,
        'devicePlatform', v_row.device_platform,
        'startedAt', v_row.started_at,
        'expiresAt', v_row.expires_at
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.start_vault_lockdown_session(bytea, uuid, text, boolean, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.heartbeat_vault_lockdown_session(p_bearer bytea, p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_row mf_engagements.vault_lockdown_session%ROWTYPE;
BEGIN
    SELECT * INTO v_row FROM mf_engagements.vault_lockdown_session WHERE id = p_session_id FOR UPDATE;
    IF v_row.id IS NULL OR v_row.account_id <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_row.revoked_at IS NOT NULL OR v_row.expires_at <= pg_catalog.clock_timestamp() THEN
        RETURN pg_catalog.jsonb_build_object('active', false, 'reason', 'SESSION_ENDED');
    END IF;
    UPDATE mf_engagements.vault_lockdown_session
    SET last_heartbeat_at = pg_catalog.clock_timestamp()
    WHERE id = p_session_id RETURNING * INTO v_row;
    RETURN pg_catalog.jsonb_build_object('active', true, 'lastHeartbeatAt', v_row.last_heartbeat_at, 'expiresAt', v_row.expires_at);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.heartbeat_vault_lockdown_session(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.revoke_vault_lockdown_session(
    p_bearer bytea, p_session_id uuid, p_reason text DEFAULT 'Revoked by owner'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_row mf_engagements.vault_lockdown_session%ROWTYPE;
    v_is_owner boolean;
BEGIN
    SELECT * INTO v_row FROM mf_engagements.vault_lockdown_session WHERE id = p_session_id FOR UPDATE;
    IF v_row.id IS NULL THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = v_row.project_id AND p.owner_id = actor)
      INTO v_is_owner;
    IF v_row.account_id <> actor AND NOT COALESCE(v_is_owner, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_engagements.vault_lockdown_session
    SET revoked_at = pg_catalog.clock_timestamp(),
        revoked_by = actor,
        revoke_reason = pg_catalog.left(COALESCE(p_reason, 'Revoked'), 200)
    WHERE id = p_session_id RETURNING * INTO v_row;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_row.project_id::text,
        'vault.lockdown_session.revoke', 'ALLOW', 'session=' || v_row.id::text);

    RETURN pg_catalog.jsonb_build_object('id', v_row.id, 'revokedAt', v_row.revoked_at);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.revoke_vault_lockdown_session(bytea, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.list_vault_lockdown_sessions(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_owner boolean;
BEGIN
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
      INTO v_is_owner;
    IF NOT COALESCE(v_is_owner, false) AND NOT EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    RETURN COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', s.id,
            'accountId', s.account_id,
            'viewerHandle', mf_engagements.get_safe_viewer_handle(s.account_id),
            'sessionMode', s.session_mode,
            'sebVerified', s.seb_verified,
            'devicePlatform', s.device_platform,
            'startedAt', s.started_at,
            'lastHeartbeatAt', s.last_heartbeat_at,
            'expiresAt', s.expires_at,
            'revokedAt', s.revoked_at,
            'revokeReason', s.revoke_reason
        ) ORDER BY s.started_at DESC)
        FROM mf_engagements.vault_lockdown_session s
        WHERE s.project_id = p_project_id
          AND (v_is_owner OR s.account_id = actor)
        LIMIT 100
    ), '[]'::jsonb);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_vault_lockdown_sessions(bytea, uuid) FROM PUBLIC;

-- Encrypted blob store + NSFW quarantine/freeze RPCs
CREATE OR REPLACE FUNCTION mf_engagements.check_upload_freeze(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_freeze mf_engagements.vault_upload_freeze%ROWTYPE;
BEGIN
    SELECT * INTO v_freeze
    FROM mf_engagements.vault_upload_freeze
    WHERE project_id = p_project_id AND account_id = actor AND lifted_at IS NULL
    ORDER BY frozen_at DESC LIMIT 1;
    IF v_freeze.id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('frozen', false);
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'frozen', true,
        'freezeId', v_freeze.id,
        'reason', v_freeze.reason,
        'frozenAt', v_freeze.frozen_at,
        'incidentId', v_freeze.incident_id
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.check_upload_freeze(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.store_vault_encrypted_blob(
    p_bearer bytea,
    p_project_id uuid,
    p_document_id uuid,
    p_document_version_id uuid,
    p_bucket_kind text,
    p_filename_safe text,
    p_content_type text,
    p_byte_length bigint,
    p_original_sha256 text,
    p_ciphertext_sha256 text,
    p_encryption_key_id text,
    p_iv_hex text,
    p_auth_tag_hex text,
    p_ciphertext bytea,
    p_exif_stripped boolean,
    p_scan_status text,
    p_nsfw_flagged boolean,
    p_nsfw_top_class text,
    p_nsfw_score numeric,
    p_nsfw_reasons jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_is_allowed boolean;
    v_blob_id uuid;
    v_incident_id uuid := NULL;
    v_auto_freeze boolean := true;
    v_effective_bucket text := p_bucket_kind;
    v_effective_nsfw text := 'CLEAR';
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    SELECT (v_owner = actor OR EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
    )) INTO v_is_allowed;
    IF NOT COALESCE(v_is_allowed, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_bucket_kind NOT IN ('quarantine', 'protected_encrypted', 'receipt_encrypted') THEN
        RAISE EXCEPTION 'INVALID_BUCKET_KIND' USING ERRCODE = '22023';
    END IF;
    IF p_document_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM mf_engagements.vault_document d
        WHERE d.id = p_document_id AND d.project_id = p_project_id
    ) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_document_version_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM mf_engagements.document_version dv
        WHERE dv.id = p_document_version_id
          AND dv.project_id = p_project_id
          AND (p_document_id IS NULL OR dv.document_id = p_document_id)
    ) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_nsfw_flagged OR p_scan_status IN ('INFECTED', 'QUARANTINED') THEN
        v_effective_bucket := 'quarantine';
        v_effective_nsfw := CASE WHEN p_nsfw_flagged THEN 'QUARANTINED' ELSE 'PENDING' END;
    END IF;

    INSERT INTO mf_engagements.vault_encrypted_blob (
        project_id, document_id, document_version_id, bucket_kind, filename_safe,
        content_type, byte_length, original_sha256, ciphertext_sha256, encryption_key_id,
        iv_hex, auth_tag_hex, ciphertext, exif_stripped, scan_status, nsfw_status, nsfw_top_class, nsfw_score, created_by
    ) VALUES (
        p_project_id, p_document_id, p_document_version_id, v_effective_bucket,
        pg_catalog.left(pg_catalog.btrim(p_filename_safe), 160), p_content_type, p_byte_length,
        pg_catalog.lower(p_original_sha256), pg_catalog.lower(p_ciphertext_sha256),
        p_encryption_key_id, pg_catalog.lower(p_iv_hex), pg_catalog.lower(p_auth_tag_hex),
        p_ciphertext, COALESCE(p_exif_stripped, false), p_scan_status, v_effective_nsfw,
        p_nsfw_top_class, GREATEST(0, LEAST(1, COALESCE(p_nsfw_score, 0))), actor
    )
    RETURNING id INTO v_blob_id;

    IF p_nsfw_flagged THEN
        INSERT INTO mf_engagements.vault_nsfw_incident (
            project_id, blob_id, document_id, uploader_id, detected_class, score, reasons
        ) VALUES (
            p_project_id, v_blob_id, p_document_id, actor,
            p_nsfw_top_class, GREATEST(0, LEAST(1, COALESCE(p_nsfw_score, 0))),
            COALESCE(p_nsfw_reasons, '[]'::jsonb)
        )
        RETURNING id INTO v_incident_id;

        SELECT COALESCE(nsfw_auto_freeze, true) INTO v_auto_freeze
        FROM mf_engagements.vault_dlp_policy WHERE project_id = p_project_id;
        v_auto_freeze := COALESCE(v_auto_freeze, true);

        IF v_auto_freeze AND actor <> v_owner THEN
            INSERT INTO mf_engagements.vault_upload_freeze (project_id, account_id, incident_id, reason)
            VALUES (p_project_id, actor, v_incident_id, 'Automatic temporary upload freeze pending human review of quarantined explicit upload');
        END IF;

        IF v_owner IS NOT NULL THEN
            PERFORM mf_hiring.enqueue_notification(
                v_owner,
                'VAULT_SECURITY',
                'Explicit upload quarantined for review',
                'An uploaded Studio Vault file was quarantined automatically (' || p_nsfw_top_class || '). Human review required.',
                p_project_id::text,
                'nsfw:' || v_incident_id::text
            );
            INSERT INTO mf_platform.outbox_event (event_id, event_type, payload)
            VALUES (
                'vault.nsfw:' || v_incident_id::text,
                'VAULT_SECURITY',
                pg_catalog.jsonb_build_object(
                    'recipientId', v_owner,
                    'projectId', p_project_id,
                    'incidentId', v_incident_id,
                    'detectedClass', p_nsfw_top_class,
                    'autoSuspended', false,
                    'subject', '[MAN-FUND Vault] Explicit upload quarantined for human review',
                    'summary', 'An uploaded Studio Vault file was automatically quarantined (' || p_nsfw_top_class || '). Uploader temporary freeze applied where enabled; zero automated permanent bans. Open Studio Vault to review.'
                )
            ) ON CONFLICT (event_id) DO NOTHING;
        END IF;

        PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
            'vault.upload.nsfw_quarantine', 'HOLD', 'blob=' || v_blob_id::text || ' class=' || p_nsfw_top_class);
    ELSIF p_scan_status IN ('INFECTED', 'QUARANTINED') THEN
        IF v_owner IS NOT NULL THEN
            PERFORM mf_hiring.enqueue_notification(
                v_owner,
                'VAULT_SECURITY',
                'Quarantined upload flagged by malware scan',
                'An uploaded Studio Vault file was quarantined due to scan status ' || p_scan_status || '. File is withheld from crew previews.',
                p_project_id::text,
                'scan:' || v_blob_id::text
            );
            INSERT INTO mf_platform.outbox_event (event_id, event_type, payload)
            VALUES (
                'vault.scan:' || v_blob_id::text,
                'VAULT_SECURITY',
                pg_catalog.jsonb_build_object(
                    'recipientId', v_owner,
                    'projectId', p_project_id,
                    'blobId', v_blob_id,
                    'scanStatus', p_scan_status,
                    'subject', '[MAN-FUND Vault] File quarantined by malware scanner',
                    'summary', 'An uploaded Studio Vault file was quarantined due to malware scan status ' || p_scan_status || '. It is blocked from crew access.'
                )
            ) ON CONFLICT (event_id) DO NOTHING;
        END IF;
        PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
            'vault.upload.scan_quarantine', 'HOLD', 'blob=' || v_blob_id::text || ' scan=' || p_scan_status);
    ELSE
        PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
            'vault.blob.store', 'ALLOW', 'blob=' || v_blob_id::text || ' scan=' || p_scan_status);
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'blobId', v_blob_id,
        'bucketKind', v_effective_bucket,
        'scanStatus', p_scan_status,
        'nsfwStatus', v_effective_nsfw,
        'nsfwTopClass', p_nsfw_top_class,
        'incidentId', v_incident_id,
        'quarantined', (v_effective_bucket = 'quarantine'),
        'autoSuspended', false
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.store_vault_encrypted_blob(bytea, uuid, uuid, uuid, text, text, text, bigint, text, text, text, text, text, bytea, boolean, text, boolean, text, numeric, jsonb) FROM PUBLIC;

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

CREATE OR REPLACE FUNCTION mf_engagements.list_vault_assets(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_owner boolean;
    v_is_member boolean;
BEGIN
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
      INTO v_is_owner;
    SELECT EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
    ) INTO v_is_member;
    IF NOT COALESCE(v_is_owner, false) AND NOT COALESCE(v_is_member, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    RETURN COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'blobId', b.id,
            'documentId', b.document_id,
            'filenameSafe', b.filename_safe,
            'contentType', b.content_type,
            'byteLength', b.byte_length,
            'originalSha256', b.original_sha256,
            'exifStripped', b.exif_stripped,
            'scanStatus', b.scan_status,
            'nsfwStatus', b.nsfw_status,
            'nsfwTopClass', b.nsfw_top_class,
            'nsfwScore', b.nsfw_score,
            'bucketKind', b.bucket_kind,
            'createdAt', b.created_at
        ) ORDER BY b.created_at DESC)
        FROM mf_engagements.vault_encrypted_blob b
        WHERE b.project_id = p_project_id
          AND b.bucket_kind <> 'receipt_encrypted'
          AND (v_is_owner OR (b.nsfw_status IN ('CLEAR', 'RELEASED') AND b.scan_status = 'CLEAN'))
        LIMIT 100
    ), '[]'::jsonb);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_vault_assets(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.list_vault_nsfw_incidents(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    RETURN COALESCE((
        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', i.id,
            'blobId', i.blob_id,
            'uploaderId', i.uploader_id,
            'uploaderHandle', mf_engagements.get_safe_viewer_handle(i.uploader_id),
            'detectedClass', i.detected_class,
            'score', i.score,
            'detectorKind', i.detector_kind,
            'reasons', i.reasons,
            'status', i.status,
            'autoSuspended', i.auto_suspended,
            'reviewNote', i.review_note,
            'decidedAt', i.decided_at,
            'createdAt', i.created_at
        ) ORDER BY i.created_at DESC)
        FROM mf_engagements.vault_nsfw_incident i
        WHERE i.project_id = p_project_id
        LIMIT 100
    ), '[]'::jsonb);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_vault_nsfw_incidents(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.decide_vault_nsfw_incident(
    p_bearer bytea, p_incident_id uuid, p_decision text, p_note text DEFAULT '', p_lift_freeze boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_inc mf_engagements.vault_nsfw_incident%ROWTYPE;
    v_owner uuid;
    v_freeze_lifted boolean := false;
BEGIN
    IF p_decision NOT IN ('RELEASED', 'CONFIRMED_EXPLICIT', 'SUSPENSION_RECOMMENDED') THEN
        RAISE EXCEPTION 'INVALID_INCIDENT_DECISION' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_inc FROM mf_engagements.vault_nsfw_incident WHERE id = p_incident_id FOR UPDATE;
    IF v_inc.id IS NULL THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = v_inc.project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_engagements.vault_nsfw_incident
    SET status = p_decision,
        reviewer_id = actor,
        review_note = pg_catalog.left(COALESCE(p_note, ''), 1000),
        decided_at = pg_catalog.clock_timestamp()
    WHERE id = p_incident_id
    RETURNING * INTO v_inc;

    IF p_decision = 'RELEASED' THEN
        UPDATE mf_engagements.vault_encrypted_blob
        SET bucket_kind = 'protected_encrypted', nsfw_status = 'RELEASED'
        WHERE id = v_inc.blob_id;
        UPDATE mf_engagements.vault_upload_freeze
        SET lifted_at = pg_catalog.clock_timestamp(), lifted_by = actor
        WHERE incident_id = v_inc.id AND lifted_at IS NULL;
        v_freeze_lifted := FOUND;
    ELSIF p_decision = 'CONFIRMED_EXPLICIT' THEN
        UPDATE mf_engagements.vault_encrypted_blob
        SET bucket_kind = 'quarantine', nsfw_status = 'CONFIRMED_EXPLICIT'
        WHERE id = v_inc.blob_id;
        IF COALESCE(p_lift_freeze, false) THEN
            UPDATE mf_engagements.vault_upload_freeze
            SET lifted_at = pg_catalog.clock_timestamp(), lifted_by = actor
            WHERE incident_id = v_inc.id AND lifted_at IS NULL;
            v_freeze_lifted := FOUND;
        END IF;
    END IF;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_inc.project_id::text,
        'vault.nsfw.decide', 'ALLOW', 'incident=' || v_inc.id::text || ' decision=' || p_decision || ' lift_freeze=' || v_freeze_lifted::text);

    RETURN pg_catalog.jsonb_build_object(
        'id', v_inc.id,
        'status', v_inc.status,
        'autoSuspended', false,
        'freezeLifted', v_freeze_lifted,
        'requiresHumanSuspensionConfirm', (p_decision = 'SUSPENSION_RECOMMENDED'),
        'decidedAt', v_inc.decided_at
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.decide_vault_nsfw_incident(bytea, uuid, text, text, boolean) FROM PUBLIC;

-- Visual Board RPCs (Structured Entity Graph + Freeform Storyboard)
CREATE OR REPLACE FUNCTION mf_engagements.get_vault_board(
    p_bearer bytea, p_project_id uuid, p_board_mode text DEFAULT 'ENTITY_GRAPH'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_owner boolean;
    v_is_member boolean;
    v_nodes jsonb;
    v_edges jsonb;
BEGIN
    IF p_board_mode NOT IN ('ENTITY_GRAPH', 'STORYBOARD') THEN
        RAISE EXCEPTION 'INVALID_BOARD_MODE' USING ERRCODE = '22023';
    END IF;
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
      INTO v_is_owner;
    SELECT EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
    ) INTO v_is_member;
    IF NOT COALESCE(v_is_owner, false) AND NOT COALESCE(v_is_member, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', n.id,
        'boardMode', n.board_mode,
        'nodeType', n.node_type,
        'entityRefId', n.entity_ref_id,
        'label', n.label,
        'summary', n.summary,
        'statusBadge', n.status_badge,
        'colorToken', n.color_token,
        'x', n.pos_x,
        'y', n.pos_y
    ) ORDER BY n.updated_at ASC), '[]'::jsonb)
    INTO v_nodes
    FROM mf_engagements.vault_board_node n
    WHERE n.project_id = p_project_id
      AND n.board_mode = p_board_mode
      AND (v_is_owner OR n.node_type <> 'BUDGET');

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', e.id,
        'boardMode', e.board_mode,
        'sourceNodeId', e.source_node_id,
        'targetNodeId', e.target_node_id,
        'label', e.label
    ) ORDER BY e.created_at ASC), '[]'::jsonb)
    INTO v_edges
    FROM mf_engagements.vault_board_edge e
    JOIN mf_engagements.vault_board_node sn ON sn.id = e.source_node_id
    JOIN mf_engagements.vault_board_node tn ON tn.id = e.target_node_id
    WHERE e.project_id = p_project_id
      AND e.board_mode = p_board_mode
      AND (v_is_owner OR (sn.node_type <> 'BUDGET' AND tn.node_type <> 'BUDGET'));

    RETURN pg_catalog.jsonb_build_object('projectId', p_project_id, 'boardMode', p_board_mode, 'nodes', v_nodes, 'edges', v_edges);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_vault_board(bytea, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.upsert_vault_board_node(
    p_bearer bytea,
    p_project_id uuid,
    p_node_id uuid,
    p_board_mode text,
    p_node_type text,
    p_entity_ref_id text,
    p_label text,
    p_summary text,
    p_status_badge text,
    p_color_token text,
    p_pos_x integer,
    p_pos_y integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_owner boolean;
    v_is_allowed boolean;
    v_row mf_engagements.vault_board_node%ROWTYPE;
BEGIN
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
      INTO v_is_owner;
    SELECT (
        COALESCE(v_is_owner, false)
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
        )
    ) INTO v_is_allowed;
    IF NOT COALESCE(v_is_allowed, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_node_type = 'BUDGET' AND NOT COALESCE(v_is_owner, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_node_id IS NOT NULL THEN
        UPDATE mf_engagements.vault_board_node
        SET label = pg_catalog.left(pg_catalog.btrim(p_label), 120),
            summary = pg_catalog.left(COALESCE(p_summary, ''), 800),
            status_badge = pg_catalog.left(COALESCE(p_status_badge, ''), 40),
            color_token = COALESCE(NULLIF(p_color_token, ''), 'neutral'),
            pos_x = GREATEST(-2000, LEAST(5000, COALESCE(p_pos_x, pos_x))),
            pos_y = GREATEST(-2000, LEAST(5000, COALESCE(p_pos_y, pos_y))),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = p_node_id
          AND project_id = p_project_id
          AND (COALESCE(v_is_owner, false) OR node_type <> 'BUDGET')
        RETURNING * INTO v_row;
        IF v_row.id IS NULL AND EXISTS (SELECT 1 FROM mf_engagements.vault_board_node WHERE id = p_node_id) THEN
            RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF v_row.id IS NULL THEN
        INSERT INTO mf_engagements.vault_board_node (
            id, project_id, board_mode, node_type, entity_ref_id, label, summary, status_badge, color_token, pos_x, pos_y, created_by
        ) VALUES (
            COALESCE(p_node_id, pg_catalog.gen_random_uuid()), p_project_id, p_board_mode, p_node_type,
            NULLIF(pg_catalog.btrim(COALESCE(p_entity_ref_id, '')), ''),
            pg_catalog.left(pg_catalog.btrim(p_label), 120),
            pg_catalog.left(COALESCE(p_summary, ''), 800),
            pg_catalog.left(COALESCE(p_status_badge, ''), 40),
            COALESCE(NULLIF(p_color_token, ''), 'neutral'),
            GREATEST(-2000, LEAST(5000, COALESCE(p_pos_x, 120))),
            GREATEST(-2000, LEAST(5000, COALESCE(p_pos_y, 120))),
            actor
        ) RETURNING * INTO v_row;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'id', v_row.id,
        'boardMode', v_row.board_mode,
        'nodeType', v_row.node_type,
        'entityRefId', v_row.entity_ref_id,
        'label', v_row.label,
        'summary', v_row.summary,
        'statusBadge', v_row.status_badge,
        'colorToken', v_row.color_token,
        'x', v_row.pos_x,
        'y', v_row.pos_y
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.upsert_vault_board_node(bytea, uuid, uuid, text, text, text, text, text, text, text, integer, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.delete_vault_board_node(p_bearer bytea, p_node_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_proj uuid;
    v_owner uuid;
BEGIN
    SELECT project_id INTO v_proj FROM mf_engagements.vault_board_node WHERE id = p_node_id;
    IF v_proj IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = v_proj;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    DELETE FROM mf_engagements.vault_board_node WHERE id = p_node_id;
    RETURN pg_catalog.jsonb_build_object('deleted', true, 'id', p_node_id);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.delete_vault_board_node(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.upsert_vault_board_edge(
    p_bearer bytea, p_project_id uuid, p_board_mode text, p_source uuid, p_target uuid, p_label text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_owner boolean;
    v_is_allowed boolean;
    v_row mf_engagements.vault_board_edge%ROWTYPE;
    v_src_type text;
    v_tgt_type text;
BEGIN
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
      INTO v_is_owner;
    SELECT (
        COALESCE(v_is_owner, false)
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
        )
    ) INTO v_is_allowed;
    IF NOT COALESCE(v_is_allowed, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_source = p_target THEN
        RAISE EXCEPTION 'SELF_EDGE_DENIED' USING ERRCODE = '22023';
    END IF;
    SELECT node_type INTO v_src_type
    FROM mf_engagements.vault_board_node
    WHERE id = p_source AND project_id = p_project_id AND board_mode = p_board_mode;
    SELECT node_type INTO v_tgt_type
    FROM mf_engagements.vault_board_node
    WHERE id = p_target AND project_id = p_project_id AND board_mode = p_board_mode;
    IF v_src_type IS NULL OR v_tgt_type IS NULL THEN
        RAISE EXCEPTION 'CROSS_PROJECT_EDGE_DENIED' USING ERRCODE = '42501';
    END IF;
    IF NOT COALESCE(v_is_owner, false) AND (v_src_type = 'BUDGET' OR v_tgt_type = 'BUDGET') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    INSERT INTO mf_engagements.vault_board_edge (project_id, board_mode, source_node_id, target_node_id, label, created_by)
    VALUES (p_project_id, p_board_mode, p_source, p_target, pg_catalog.left(COALESCE(p_label, ''), 60), actor)
    ON CONFLICT (project_id, board_mode, source_node_id, target_node_id) DO UPDATE
        SET label = EXCLUDED.label
    RETURNING * INTO v_row;
    RETURN pg_catalog.jsonb_build_object(
        'id', v_row.id, 'boardMode', v_row.board_mode,
        'sourceNodeId', v_row.source_node_id, 'targetNodeId', v_row.target_node_id, 'label', v_row.label
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.upsert_vault_board_edge(bytea, uuid, text, uuid, uuid, text) FROM PUBLIC;

-- Workflow Template RPCs
CREATE OR REPLACE FUNCTION mf_engagements.init_vault_workflow(
    p_bearer bytea, p_project_id uuid, p_template_type text, p_steps jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_wf_id uuid;
    v_step jsonb;
    v_first_key text;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_template_type NOT IN ('FEATURE_FILM', 'SHORT_FILM', 'MUSIC_SCORE', 'REELS') THEN
        RAISE EXCEPTION 'INVALID_TEMPLATE_TYPE' USING ERRCODE = '22023';
    END IF;
    v_first_key := COALESCE(p_steps->0->>'stepKey', 'STEP_1');

    DELETE FROM mf_engagements.vault_workflow_instance WHERE project_id = p_project_id;

    INSERT INTO mf_engagements.vault_workflow_instance (project_id, template_type, current_step_key, created_by)
    VALUES (p_project_id, p_template_type, v_first_key, actor)
    RETURNING id INTO v_wf_id;

    FOR v_step IN SELECT * FROM pg_catalog.jsonb_array_elements(p_steps) LOOP
        INSERT INTO mf_engagements.vault_workflow_step (
            workflow_id, project_id, step_order, step_key, title, phase_group,
            checklist_items, loop_target_step_key, status
        ) VALUES (
            v_wf_id, p_project_id,
            (v_step->>'stepOrder')::int,
            v_step->>'stepKey',
            v_step->>'title',
            v_step->>'phaseGroup',
            COALESCE(v_step->'checklistItems', '[]'::jsonb),
            NULLIF(v_step->>'loopTargetStepKey', ''),
            CASE WHEN (v_step->>'stepOrder')::int = 1 THEN 'IN_PROGRESS' ELSE 'PENDING' END
        );
    END LOOP;

    RETURN mf_engagements.get_vault_workflow(p_bearer, p_project_id);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.init_vault_workflow(bytea, uuid, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.get_vault_workflow(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_allowed boolean;
    v_wf mf_engagements.vault_workflow_instance%ROWTYPE;
    v_steps jsonb;
BEGIN
    SELECT (
        EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
        OR EXISTS (
            SELECT 1 FROM mf_engagements.project_member_role r
            WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
        )
    ) INTO v_allowed;
    IF NOT COALESCE(v_allowed, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_wf FROM mf_engagements.vault_workflow_instance WHERE project_id = p_project_id;
    IF v_wf.id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('initialized', false, 'projectId', p_project_id, 'steps', '[]'::jsonb);
    END IF;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'stepOrder', s.step_order,
        'stepKey', s.step_key,
        'title', s.title,
        'phaseGroup', s.phase_group,
        'checklistItems', s.checklist_items,
        'loopTargetStepKey', s.loop_target_step_key,
        'status', s.status,
        'loopCount', s.loop_count,
        'lastNote', s.last_note,
        'updatedAt', s.updated_at
    ) ORDER BY s.step_order ASC), '[]'::jsonb)
    INTO v_steps
    FROM mf_engagements.vault_workflow_step s
    WHERE s.workflow_id = v_wf.id;

    RETURN pg_catalog.jsonb_build_object(
        'initialized', true,
        'workflowId', v_wf.id,
        'projectId', v_wf.project_id,
        'templateType', v_wf.template_type,
        'currentStepKey', v_wf.current_step_key,
        'totalLoops', v_wf.total_loops,
        'steps', v_steps
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_vault_workflow(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.advance_vault_workflow_step(
    p_bearer bytea, p_project_id uuid, p_step_key text, p_status text, p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_wf mf_engagements.vault_workflow_instance%ROWTYPE;
    v_step mf_engagements.vault_workflow_step%ROWTYPE;
    v_next_key text;
BEGIN
    IF p_status NOT IN ('IN_PROGRESS', 'APPROVED', 'INCOMPLETE', 'REJECTED') THEN
        RAISE EXCEPTION 'INVALID_STEP_STATUS' USING ERRCODE = '22023';
    END IF;
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_wf FROM mf_engagements.vault_workflow_instance WHERE project_id = p_project_id FOR UPDATE;
    IF v_wf.id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_NOT_INITIALIZED' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v_step FROM mf_engagements.vault_workflow_step WHERE workflow_id = v_wf.id AND step_key = p_step_key FOR UPDATE;
    IF v_step.id IS NULL THEN RAISE EXCEPTION 'STEP_NOT_FOUND' USING ERRCODE = '22023'; END IF;

    IF p_status IN ('REJECTED', 'INCOMPLETE') THEN
        UPDATE mf_engagements.vault_workflow_step
        SET status = p_status,
            loop_count = loop_count + 1,
            last_note = pg_catalog.left(COALESCE(p_note, ''), 500),
            updated_by = actor,
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_step.id;

        v_next_key := COALESCE(v_step.loop_target_step_key, v_step.step_key);
        UPDATE mf_engagements.vault_workflow_step
        SET status = 'IN_PROGRESS', updated_by = actor, updated_at = pg_catalog.clock_timestamp()
        WHERE workflow_id = v_wf.id AND step_key = v_next_key AND step_key <> v_step.step_key;

        UPDATE mf_engagements.vault_workflow_instance
        SET current_step_key = v_next_key, total_loops = total_loops + 1, updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_wf.id;
    ELSIF p_status = 'APPROVED' THEN
        UPDATE mf_engagements.vault_workflow_step
        SET status = 'APPROVED',
            last_note = pg_catalog.left(COALESCE(p_note, ''), 500),
            updated_by = actor,
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_step.id;

        SELECT step_key INTO v_next_key
        FROM mf_engagements.vault_workflow_step
        WHERE workflow_id = v_wf.id AND step_order > v_step.step_order
        ORDER BY step_order ASC LIMIT 1;

        IF v_next_key IS NOT NULL THEN
            UPDATE mf_engagements.vault_workflow_step
            SET status = CASE WHEN status = 'PENDING' THEN 'IN_PROGRESS' ELSE status END,
                updated_at = pg_catalog.clock_timestamp()
            WHERE workflow_id = v_wf.id AND step_key = v_next_key;
            UPDATE mf_engagements.vault_workflow_instance
            SET current_step_key = v_next_key, updated_at = pg_catalog.clock_timestamp()
            WHERE id = v_wf.id;
        END IF;
    ELSE
        UPDATE mf_engagements.vault_workflow_step
        SET status = p_status, last_note = pg_catalog.left(COALESCE(p_note, ''), 500), updated_by = actor, updated_at = pg_catalog.clock_timestamp()
        WHERE id = v_step.id;
    END IF;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
        'vault.workflow.step', 'ALLOW', 'step=' || p_step_key || ' status=' || p_status);

    RETURN mf_engagements.get_vault_workflow(p_bearer, p_project_id);
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.advance_vault_workflow_step(bytea, uuid, text, text, text) FROM PUBLIC;

-- Universal Project-Scoped Studio Vault Search
CREATE OR REPLACE FUNCTION mf_engagements.vault_scoped_search(
    p_bearer bytea, p_project_id uuid, p_query text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_owner boolean;
    v_role mf_engagements.project_member_role%ROWTYPE;
    v_q text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_query, '')));
    v_like text := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_docs jsonb;
    v_tasks jsonb;
    v_roster jsonb;
    v_wf jsonb;
    v_expenses jsonb := '[]'::jsonb;
BEGIN
    SELECT EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = p_project_id AND p.owner_id = actor)
      INTO v_is_owner;
    SELECT * INTO v_role FROM mf_engagements.project_member_role
    WHERE project_id = p_project_id AND member_id = actor AND status = 'ACTIVE' AND revoked_at IS NULL
    LIMIT 1;

    IF NOT COALESCE(v_is_owner, false) AND v_role.id IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', d.id, 'title', d.title, 'docKind', d.doc_kind, 'folderName', f.name
    )), '[]'::jsonb)
    INTO v_docs
    FROM mf_engagements.vault_document d
    JOIN mf_engagements.vault_folder f ON f.id = d.folder_id
    WHERE d.project_id = p_project_id
      AND (
          v_is_owner
          OR f.visibility = 'ALL_ACTIVE_MEMBERS'
          OR (f.visibility = 'DEPARTMENT_ONLY' AND pg_catalog.lower(COALESCE(f.department, '')) = pg_catalog.lower(COALESCE(v_role.department, '')))
      )
      AND NOT EXISTS (
          SELECT 1 FROM mf_engagements.vault_encrypted_blob b
          WHERE b.project_id = d.project_id
            AND b.document_id = d.id
            AND (b.nsfw_status IN ('QUARANTINED', 'CONFIRMED_EXPLICIT') OR b.scan_status IN ('INFECTED', 'QUARANTINED'))
      )
      AND (v_q = '' OR pg_catalog.lower(d.title) LIKE v_like ESCAPE '\' OR pg_catalog.lower(d.doc_kind) LIKE v_like ESCAPE '\');

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', t.id, 'title', t.title, 'department', t.department, 'status', t.status
    )), '[]'::jsonb)
    INTO v_tasks
    FROM mf_engagements.project_task t
    WHERE t.project_id = p_project_id
      AND (v_is_owner OR t.assignee_member_id = actor)
      AND (v_q = '' OR pg_catalog.lower(t.title) LIKE v_like ESCAPE '\' OR pg_catalog.lower(t.department) LIKE v_like ESCAPE '\');

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'memberId', r.member_id, 'handle', mf_engagements.get_safe_viewer_handle(r.member_id),
        'department', r.department, 'roleTitle', r.role_title
    )), '[]'::jsonb)
    INTO v_roster
    FROM mf_engagements.project_member_role r
    WHERE r.project_id = p_project_id AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
      AND (v_is_owner OR pg_catalog.lower(r.department) = pg_catalog.lower(COALESCE(v_role.department, '')))
      AND (v_q = '' OR pg_catalog.lower(r.role_title) LIKE v_like ESCAPE '\' OR pg_catalog.lower(r.department) LIKE v_like ESCAPE '\');

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'stepKey', s.step_key, 'title', s.title, 'phaseGroup', s.phase_group, 'status', s.status
    )), '[]'::jsonb)
    INTO v_wf
    FROM mf_engagements.vault_workflow_step s
    WHERE s.project_id = p_project_id
      AND (v_q = '' OR pg_catalog.lower(s.title) LIKE v_like ESCAPE '\' OR pg_catalog.lower(s.phase_group) LIKE v_like ESCAPE '\');

    IF v_is_owner THEN
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', e.id, 'description', e.description, 'amount', e.amount, 'status', e.status
        )), '[]'::jsonb)
        INTO v_expenses
        FROM mf_prodops.expense_claim e
        WHERE e.project_id = p_project_id
          AND (v_q = '' OR pg_catalog.lower(e.description) LIKE v_like ESCAPE '\');
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'projectId', p_project_id,
        'query', v_q,
        'docs', v_docs,
        'tasks', v_tasks,
        'roster', v_roster,
        'workflowSteps', v_wf,
        'expenses', v_expenses
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.vault_scoped_search(bytea, uuid, text) FROM PUBLIC;

-- Owner Dashboard Analytics
CREATE OR REPLACE FUNCTION mf_engagements.get_vault_owner_analytics(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_tasks_total integer;
    v_tasks_done integer;
    v_wf_total integer;
    v_wf_done integer;
    v_budget_planned numeric(14,2);
    v_expense_approved numeric(14,2);
    v_expense_pending numeric(14,2);
    v_pending_doc_approvals integer;
    v_pending_expenses integer;
    v_pending_nsfw integer;
    v_active_grants integer;
    v_revoked_grants integer;
    v_active_freezes integer;
    v_active_sessions integer;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT count(*)::int, count(*) FILTER (WHERE status = 'DONE')::int
      INTO v_tasks_total, v_tasks_done
    FROM mf_engagements.project_task WHERE project_id = p_project_id;

    SELECT count(*)::int, count(*) FILTER (WHERE status = 'APPROVED')::int
      INTO v_wf_total, v_wf_done
    FROM mf_engagements.vault_workflow_step WHERE project_id = p_project_id;

    SELECT COALESCE(sum(planned_amount), 0) INTO v_budget_planned
    FROM mf_prodops.budget_line WHERE project_id = p_project_id;

    SELECT COALESCE(sum(amount) FILTER (WHERE status = 'APPROVED_NO_PAYOUT'), 0),
           COALESCE(sum(amount) FILTER (WHERE status IN ('SUBMITTED', 'FIRST_APPROVED')), 0),
           count(*) FILTER (WHERE status IN ('SUBMITTED', 'FIRST_APPROVED'))::int
      INTO v_expense_approved, v_expense_pending, v_pending_expenses
    FROM mf_prodops.expense_claim WHERE project_id = p_project_id;

    SELECT count(*)::int INTO v_pending_doc_approvals
    FROM mf_prodops.doc_change_approval WHERE project_id = p_project_id AND status = 'PENDING';

    SELECT count(*)::int INTO v_pending_nsfw
    FROM mf_engagements.vault_nsfw_incident WHERE project_id = p_project_id AND status = 'QUARANTINED_PENDING_REVIEW';

    SELECT count(*) FILTER (WHERE revoked_at IS NULL AND expires_at > pg_catalog.clock_timestamp())::int,
           count(*) FILTER (WHERE revoked_at IS NOT NULL)::int
      INTO v_active_grants, v_revoked_grants
    FROM mf_vault.vault_grant g
    JOIN mf_vault.studio_vault v ON v.id = g.vault_id
    WHERE v.project_id = p_project_id;

    SELECT count(*)::int INTO v_active_freezes
    FROM mf_engagements.vault_upload_freeze WHERE project_id = p_project_id AND lifted_at IS NULL;

    SELECT count(*)::int INTO v_active_sessions
    FROM mf_engagements.vault_lockdown_session
    WHERE project_id = p_project_id AND revoked_at IS NULL AND expires_at > pg_catalog.clock_timestamp();

    RETURN pg_catalog.jsonb_build_object(
        'projectId', p_project_id,
        'taskProgress', pg_catalog.jsonb_build_object(
            'total', v_tasks_total, 'done', v_tasks_done,
            'percent', CASE WHEN v_tasks_total > 0 THEN pg_catalog.round((v_tasks_done::numeric / v_tasks_total) * 100, 1) ELSE 0 END
        ),
        'workflowProgress', pg_catalog.jsonb_build_object(
            'total', v_wf_total, 'approved', v_wf_done,
            'percent', CASE WHEN v_wf_total > 0 THEN pg_catalog.round((v_wf_done::numeric / v_wf_total) * 100, 1) ELSE 0 END
        ),
        'budget', pg_catalog.jsonb_build_object(
            'planned', v_budget_planned,
            'approvedNoPayout', v_expense_approved,
            'pending', v_expense_pending,
            'burnPercent', CASE WHEN v_budget_planned > 0 THEN pg_catalog.round((v_expense_approved / v_budget_planned) * 100, 1) ELSE 0 END,
            'paymentExecutionEnabled', false
        ),
        'pendingApprovals', pg_catalog.jsonb_build_object(
            'docChanges', v_pending_doc_approvals,
            'expenses', v_pending_expenses,
            'nsfwIncidents', v_pending_nsfw,
            'total', v_pending_doc_approvals + v_pending_expenses + v_pending_nsfw
        ),
        'grants', pg_catalog.jsonb_build_object('active', v_active_grants, 'revoked', v_revoked_grants),
        'activeUploadFreezes', v_active_freezes,
        'activeLockdownSessions', v_active_sessions
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_vault_owner_analytics(bytea, uuid) FROM PUBLIC;

-- MF-098: Advisory Human-Reviewed Hiring / Assessment Summary Report (never auto-rejects!)
CREATE OR REPLACE FUNCTION mf_engagements.get_hiring_advisory_summary(p_bearer bytea, p_project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_apps jsonb;
    v_interviews integer;
    v_evals integer;
    v_open_appeals integer;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(pg_catalog.jsonb_object_agg(status, cnt), '{}'::jsonb)
      INTO v_apps
    FROM (
        SELECT status, count(*)::int AS cnt
        FROM mf_hiring.application
        WHERE project_id = p_project_id
        GROUP BY status
    ) sub;

    SELECT count(*)::int INTO v_interviews
    FROM mf_hiring.interview_round ir
    JOIN mf_hiring.application a ON a.id = ir.application_id
    WHERE a.project_id = p_project_id;

    SELECT count(*)::int INTO v_evals
    FROM mf_assessments.attempt att
    JOIN mf_assessments.assessment_task t ON t.id = att.task_id
    JOIN mf_opportunities.opportunity o ON o.id = t.opportunity_id
    WHERE o.project_id = p_project_id AND att.status IN ('EVALUATED', 'APPEALED');

    SELECT count(*)::int INTO v_open_appeals
    FROM mf_assessments.evaluation_appeal ap
    JOIN mf_assessments.attempt att ON att.id = ap.attempt_id
    JOIN mf_assessments.assessment_task t ON t.id = att.task_id
    JOIN mf_opportunities.opportunity o ON o.id = t.opportunity_id
    WHERE o.project_id = p_project_id AND ap.status IN ('OPEN', 'IN_REVIEW');

    RETURN pg_catalog.jsonb_build_object(
        'projectId', p_project_id,
        'advisoryOnly', true,
        'automatedRejectionAllowed', false,
        'requiresHumanReview', true,
        'applicationStatusCounts', v_apps,
        'interviewRoundCount', v_interviews,
        'humanEvaluatedAttempts', v_evals,
        'openAppealsCount', v_open_appeals,
        'policyNote', 'MF-098: All hiring and assessment decisions require independent human review. No automated scoring or rejection is performed.'
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_hiring_advisory_summary(bytea, uuid) FROM PUBLIC;

-- Daily Progress Email Digest helper (excludes revoked members & private/owner-only notes)
CREATE OR REPLACE FUNCTION mf_engagements.prepare_daily_digest(
    p_bearer bytea, p_project_id uuid, p_report_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_title text;
    v_recipients jsonb;
    v_tasks_done integer;
    v_tasks_todo integer;
    v_wf_phase text;
BEGIN
    SELECT owner_id, title INTO v_owner, v_title FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT pg_catalog.jsonb_build_object(
        'accountId', uid,
        'handle', mf_engagements.get_safe_viewer_handle(uid)
    )), '[]'::jsonb)
    INTO v_recipients
    FROM (
        SELECT v_owner AS uid
        UNION
        SELECT r.member_id AS uid
        FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id
          AND r.status = 'ACTIVE'
          AND r.revoked_at IS NULL
    ) active_users
    WHERE NOT EXISTS (
        SELECT 1 FROM mf_engagements.vault_daily_digest_log l
        WHERE l.project_id = p_project_id AND l.recipient_id = active_users.uid AND l.report_date = p_report_date
    );

    SELECT count(*) FILTER (WHERE status = 'DONE')::int,
           count(*) FILTER (WHERE status IN ('TODO', 'IN_PROGRESS', 'BLOCKED'))::int
      INTO v_tasks_done, v_tasks_todo
    FROM mf_engagements.project_task WHERE project_id = p_project_id;

    SELECT current_step_key INTO v_wf_phase
    FROM mf_engagements.vault_workflow_instance WHERE project_id = p_project_id;

    RETURN pg_catalog.jsonb_build_object(
        'projectId', p_project_id,
        'projectTitle', v_title,
        'reportDate', p_report_date,
        'tasksDone', v_tasks_done,
        'tasksOpen', v_tasks_todo,
        'workflowCurrentStep', COALESCE(v_wf_phase, 'UNINITIALIZED'),
        'privateNotesIncluded', false,
        'revokedMembersExcluded', true,
        'recipients', v_recipients
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.prepare_daily_digest(bytea, uuid, date) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.enqueue_daily_digest_record(
    p_bearer bytea, p_project_id uuid, p_recipient_id uuid, p_report_date date, p_summary_sha256 text, p_payload jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_owner uuid;
    v_event_id text;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    -- Never enqueue for a revoked member.
    IF p_recipient_id <> v_owner AND NOT EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id AND r.member_id = p_recipient_id AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
    ) THEN
        RETURN false;
    END IF;

    v_event_id := 'vault.daily_digest:' || p_project_id::text || ':' || p_recipient_id::text || ':' || p_report_date::text;

    INSERT INTO mf_engagements.vault_daily_digest_log (project_id, recipient_id, report_date, event_id, summary_sha256)
    VALUES (p_project_id, p_recipient_id, p_report_date, v_event_id, pg_catalog.lower(p_summary_sha256))
    ON CONFLICT (project_id, recipient_id, report_date) DO NOTHING;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    INSERT INTO mf_platform.outbox_event (event_id, event_type, payload)
    VALUES (v_event_id, 'VaultDailyDigest.v1', p_payload || pg_catalog.jsonb_build_object('recipientId', p_recipient_id))
    ON CONFLICT (event_id) DO NOTHING;

    RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.enqueue_daily_digest_record(bytea, uuid, uuid, date, text, jsonb) FROM PUBLIC;

-- Least-privilege grants to mf_auth
DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT SELECT ON
            mf_engagements.vault_dlp_policy,
            mf_engagements.vault_policy_consent,
            mf_engagements.vault_lockdown_session,
            mf_engagements.vault_encrypted_blob,
            mf_engagements.vault_nsfw_incident,
            mf_engagements.vault_upload_freeze,
            mf_engagements.vault_board_node,
            mf_engagements.vault_board_edge,
            mf_engagements.vault_workflow_instance,
            mf_engagements.vault_workflow_step,
            mf_engagements.vault_daily_digest_log
        TO mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_engagements.get_safe_viewer_handle(uuid),
            mf_engagements.get_vault_policy_status(bytea, uuid),
            mf_engagements.record_vault_policy_consent(bytea, uuid, text, boolean, boolean, boolean),
            mf_engagements.update_vault_dlp_policy(bytea, uuid, boolean, integer, boolean, boolean, boolean),
            mf_engagements.start_vault_lockdown_session(bytea, uuid, text, boolean, text, text),
            mf_engagements.heartbeat_vault_lockdown_session(bytea, uuid),
            mf_engagements.revoke_vault_lockdown_session(bytea, uuid, text),
            mf_engagements.list_vault_lockdown_sessions(bytea, uuid),
            mf_engagements.check_upload_freeze(bytea, uuid),
            mf_engagements.store_vault_encrypted_blob(bytea, uuid, uuid, uuid, text, text, text, bigint, text, text, text, text, text, bytea, boolean, text, boolean, text, numeric, jsonb),
            mf_engagements.get_vault_encrypted_blob(bytea, uuid),
            mf_engagements.list_vault_assets(bytea, uuid),
            mf_engagements.list_vault_nsfw_incidents(bytea, uuid),
            mf_engagements.decide_vault_nsfw_incident(bytea, uuid, text, text, boolean),
            mf_engagements.get_vault_board(bytea, uuid, text),
            mf_engagements.upsert_vault_board_node(bytea, uuid, uuid, text, text, text, text, text, text, text, integer, integer),
            mf_engagements.delete_vault_board_node(bytea, uuid),
            mf_engagements.upsert_vault_board_edge(bytea, uuid, text, uuid, uuid, text),
            mf_engagements.init_vault_workflow(bytea, uuid, text, jsonb),
            mf_engagements.get_vault_workflow(bytea, uuid),
            mf_engagements.advance_vault_workflow_step(bytea, uuid, text, text, text),
            mf_engagements.vault_scoped_search(bytea, uuid, text),
            mf_engagements.get_vault_owner_analytics(bytea, uuid),
            mf_engagements.get_hiring_advisory_summary(bytea, uuid),
            mf_engagements.prepare_daily_digest(bytea, uuid, date),
            mf_engagements.enqueue_daily_digest_record(bytea, uuid, uuid, date, text, jsonb)
        TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (65)
ON CONFLICT (version) DO NOTHING;

COMMIT;
