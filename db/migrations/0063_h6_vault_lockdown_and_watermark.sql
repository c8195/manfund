BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 62) THEN
        RAISE EXCEPTION 'Schema v62 required for H6 Studio Vault lockdown & watermark pipeline';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Single-Use SEB Handoff Tokens (R33, MF-147 / MF-148)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.seb_handoff_token (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash bytea NOT NULL UNIQUE CHECK (pg_catalog.octet_length(token_hash) = 32),
    account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    session_hint text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(session_hint) <= 128),
    config_key_hash text NOT NULL CHECK (config_key_hash ~ '^[a-f0-9]{64}$'),
    nonce text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(nonce)) BETWEEN 8 AND 128),
    purpose text NOT NULL DEFAULT 'VAULT_PREVIEW'
        CHECK (purpose IN ('VAULT_PREVIEW', 'ASSESSMENT_ROOM', 'VAULT_ADMIN')),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_seb_handoff_account_project
    ON mf_engagements.seb_handoff_token (account_id, project_id, expires_at DESC)
    WHERE consumed_at IS NULL;

REVOKE ALL ON TABLE mf_engagements.seb_handoff_token FROM PUBLIC;
ALTER TABLE mf_engagements.seb_handoff_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.seb_handoff_token FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS seb_handoff_owner_read ON mf_engagements.seb_handoff_token;
CREATE POLICY seb_handoff_owner_read ON mf_engagements.seb_handoff_token FOR SELECT
    USING (account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- ============================================================================
-- 2. Encrypted Private Vault Blob Metadata & Leak-Response Trace Ledger (MF-125..133)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_engagements.vault_blob_ref (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_version_id uuid NOT NULL UNIQUE REFERENCES mf_engagements.document_version(id) ON DELETE CASCADE,
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    bucket_kind text NOT NULL DEFAULT 'quarantine'
        CHECK (bucket_kind IN ('quarantine', 'protected_encrypted', 'watermarked_derivative')),
    object_key text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(object_key)) BETWEEN 1 AND 512),
    content_type text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(content_type)) BETWEEN 3 AND 120),
    byte_length bigint NOT NULL CHECK (byte_length > 0),
    original_sha256 text NOT NULL CHECK (original_sha256 ~ '^[a-f0-9]{64}$'),
    ciphertext_sha256 text NOT NULL CHECK (ciphertext_sha256 ~ '^[a-f0-9]{64}$'),
    encryption_key_id text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(encryption_key_id)) BETWEEN 1 AND 80),
    iv_hex text NOT NULL CHECK (iv_hex ~ '^[a-f0-9]{24}$'),
    auth_tag_hex text NOT NULL CHECK (auth_tag_hex ~ '^[a-f0-9]{32}$'),
    scan_status text NOT NULL DEFAULT 'QUARANTINED'
        CHECK (scan_status IN ('QUARANTINED', 'CLEARED', 'REJECTED')),
    created_by uuid NOT NULL REFERENCES mf_identity.account(id),
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

REVOKE ALL ON TABLE mf_engagements.vault_blob_ref FROM PUBLIC;
ALTER TABLE mf_engagements.vault_blob_ref ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.vault_blob_ref FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vault_blob_owner_only ON mf_engagements.vault_blob_ref;
CREATE POLICY vault_blob_owner_only ON mf_engagements.vault_blob_ref FOR SELECT
    USING (EXISTS (
        SELECT 1 FROM mf_opportunities.project p
        WHERE p.id = vault_blob_ref.project_id
          AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

-- Opaque trace alias -> viewer attribution ledger (zero PII printed in watermarks!)
CREATE TABLE IF NOT EXISTS mf_engagements.watermark_trace_ledger (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trace_alias text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(trace_alias)) BETWEEN 6 AND 64),
    project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
    document_version_id uuid NOT NULL REFERENCES mf_engagements.document_version(id) ON DELETE CASCADE,
    viewer_id uuid NOT NULL REFERENCES mf_identity.account(id),
    derivative_format text NOT NULL DEFAULT 'image/png'
        CHECK (derivative_format IN ('image/png', 'application/pdf', 'video/mp4')),
    derivative_sha256 text NOT NULL CHECK (derivative_sha256 ~ '^[a-f0-9]{64}$'),
    original_sha256 text NULL CHECK (original_sha256 IS NULL OR original_sha256 ~ '^[a-f0-9]{64}$'),
    page_number integer NOT NULL DEFAULT 1 CHECK (page_number >= 1),
    lockdown_verified boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_watermark_trace_lookup
    ON mf_engagements.watermark_trace_ledger (project_id, trace_alias);

REVOKE ALL ON TABLE mf_engagements.watermark_trace_ledger FROM PUBLIC;
ALTER TABLE mf_engagements.watermark_trace_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_engagements.watermark_trace_ledger FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS watermark_trace_owner_read ON mf_engagements.watermark_trace_ledger;
CREATE POLICY watermark_trace_owner_read ON mf_engagements.watermark_trace_ledger FOR SELECT
    USING (EXISTS (
        SELECT 1 FROM mf_opportunities.project p
        WHERE p.id = watermark_trace_ledger.project_id
          AND p.owner_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid
    ));

-- ============================================================================
-- 3. Assessments Appeal Resolution Columns (B-12, MF-089)
-- ============================================================================

ALTER TABLE mf_assessments.evaluation_appeal
    ADD COLUMN IF NOT EXISTS decision text NULL CHECK (decision IN ('UPHELD', 'OVERTURNED', 'REMANDED')),
    ADD COLUMN IF NOT EXISTS decision_note text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(decision_note) <= 1000),
    ADD COLUMN IF NOT EXISTS decided_at timestamptz NULL;

-- ============================================================================
-- 4. SECURITY DEFINER RPCs (All SET search_path = pg_catalog + REVOKE PUBLIC)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_engagements.issue_seb_handoff_token(
    p_bearer bytea,
    p_project_id uuid,
    p_token_hash bytea,
    p_config_key_hash text,
    p_nonce text,
    p_purpose text DEFAULT 'VAULT_PREVIEW',
    p_ttl_seconds integer DEFAULT 180
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_is_allowed boolean;
    v_ttl integer := GREATEST(30, LEAST(600, COALESCE(p_ttl_seconds, 180)));
    v_id uuid;
    v_exp timestamptz;
BEGIN
    IF p_token_hash IS NULL OR pg_catalog.octet_length(p_token_hash) <> 32 THEN
        RAISE EXCEPTION 'INVALID_HANDOFF_TOKEN' USING ERRCODE = '22023';
    END IF;
    IF p_config_key_hash IS NULL OR p_config_key_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'INVALID_CONFIG_KEY_HASH' USING ERRCODE = '22023';
    END IF;
    IF p_purpose NOT IN ('VAULT_PREVIEW', 'ASSESSMENT_ROOM', 'VAULT_ADMIN') THEN
        RAISE EXCEPTION 'INVALID_HANDOFF_PURPOSE' USING ERRCODE = '22023';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM mf_opportunities.project p
        WHERE p.id = p_project_id AND p.owner_id = actor
    ) OR EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p_project_id AND r.member_id = actor AND r.status = 'ACTIVE'
    ) OR (
        p_purpose = 'ASSESSMENT_ROOM' AND EXISTS (
            SELECT 1 FROM mf_assessments.room_invite ri
            JOIN mf_assessments.assessment_task t ON t.id = ri.task_id
            JOIN mf_opportunities.opportunity o ON o.id = t.opportunity_id
            WHERE o.project_id = p_project_id
              AND (ri.applicant_id = actor OR ri.owner_id = actor)
              AND ri.expires_at > pg_catalog.clock_timestamp()
        )
    ) INTO v_is_allowed;

    IF NOT COALESCE(v_is_allowed, false) THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    v_exp := pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => v_ttl);
    INSERT INTO mf_engagements.seb_handoff_token (
        token_hash, account_id, project_id, config_key_hash, nonce, purpose, expires_at
    ) VALUES (
        p_token_hash, actor, p_project_id, pg_catalog.lower(p_config_key_hash), p_nonce, p_purpose, v_exp
    )
    RETURNING id INTO v_id;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
        'seb.handoff.issue', 'ALLOW', 'handoff=' || v_id::text || ' purpose=' || p_purpose);

    RETURN pg_catalog.jsonb_build_object(
        'handoffId', v_id,
        'projectId', p_project_id,
        'purpose', p_purpose,
        'expiresAt', v_exp
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.issue_seb_handoff_token(bytea, uuid, bytea, text, text, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.consume_seb_handoff_token(
    p_bearer bytea,
    p_token_hash bytea,
    p_project_id uuid,
    p_config_key_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_tok mf_engagements.seb_handoff_token%ROWTYPE;
BEGIN
    SELECT * INTO v_tok
    FROM mf_engagements.seb_handoff_token
    WHERE token_hash = p_token_hash
    FOR UPDATE;

    IF v_tok.id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'HANDOFF_NOT_FOUND');
    END IF;
    IF v_tok.consumed_at IS NOT NULL THEN
        PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_tok.project_id::text,
            'seb.handoff.replay', 'DENY', 'handoff=' || v_tok.id::text);
        RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'HANDOFF_REPLAYED');
    END IF;
    IF v_tok.expires_at <= pg_catalog.clock_timestamp() THEN
        RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'HANDOFF_EXPIRED');
    END IF;
    IF v_tok.account_id <> actor OR v_tok.project_id <> p_project_id THEN
        PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_tok.project_id::text,
            'seb.handoff.mismatch', 'DENY', 'handoff=' || v_tok.id::text);
        RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'HANDOFF_BINDING_MISMATCH');
    END IF;
    IF v_tok.config_key_hash <> pg_catalog.lower(COALESCE(p_config_key_hash, '')) THEN
        RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'CONFIG_KEY_MISMATCH');
    END IF;

    UPDATE mf_engagements.seb_handoff_token
    SET consumed_at = pg_catalog.clock_timestamp()
    WHERE id = v_tok.id;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_tok.project_id::text,
        'seb.handoff.consume', 'ALLOW', 'handoff=' || v_tok.id::text || ' purpose=' || v_tok.purpose);

    RETURN pg_catalog.jsonb_build_object(
        'valid', true,
        'handoffId', v_tok.id,
        'purpose', v_tok.purpose,
        'projectId', v_tok.project_id
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.consume_seb_handoff_token(bytea, bytea, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.record_watermark_trace(
    p_bearer bytea,
    p_trace_alias text,
    p_project_id uuid,
    p_document_version_id uuid,
    p_derivative_format text,
    p_derivative_sha256 text,
    p_original_sha256 text DEFAULT NULL,
    p_page_number integer DEFAULT 1,
    p_lockdown_verified boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_id uuid;
BEGIN
    IF p_derivative_format NOT IN ('image/png', 'application/pdf', 'video/mp4') THEN
        RAISE EXCEPTION 'INVALID_DERIVATIVE_FORMAT' USING ERRCODE = '22023';
    END IF;
    INSERT INTO mf_engagements.watermark_trace_ledger (
        trace_alias, project_id, document_version_id, viewer_id,
        derivative_format, derivative_sha256, original_sha256, page_number, lockdown_verified
    ) VALUES (
        pg_catalog.btrim(p_trace_alias), p_project_id, p_document_version_id, actor,
        p_derivative_format, pg_catalog.lower(p_derivative_sha256),
        CASE WHEN p_original_sha256 IS NOT NULL THEN pg_catalog.lower(p_original_sha256) ELSE NULL END,
        GREATEST(1, COALESCE(p_page_number, 1)), COALESCE(p_lockdown_verified, false)
    )
    RETURNING id INTO v_id;

    RETURN v_id;
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.record_watermark_trace(bytea, text, uuid, uuid, text, text, text, integer, boolean) FROM PUBLIC;

-- Leak-response drill: owner-only audited trace attribution reveal (never leaks PII to non-owners).
CREATE OR REPLACE FUNCTION mf_engagements.reveal_watermark_trace(
    p_bearer bytea,
    p_project_id uuid,
    p_trace_alias text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
    v_owner uuid;
    v_matches jsonb;
BEGIN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project_id;
    IF v_owner IS NULL OR v_owner <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'traceAlias', l.trace_alias,
        'viewerId', l.viewer_id,
        'documentVersionId', l.document_version_id,
        'derivativeFormat', l.derivative_format,
        'derivativeSha256', l.derivative_sha256,
        'originalSha256', l.original_sha256,
        'pageNumber', l.page_number,
        'lockdownVerified', l.lockdown_verified,
        'createdAt', l.created_at
    ) ORDER BY l.created_at DESC), '[]'::jsonb)
    INTO v_matches
    FROM mf_engagements.watermark_trace_ledger l
    WHERE l.project_id = p_project_id
      AND pg_catalog.upper(l.trace_alias) = pg_catalog.upper(pg_catalog.btrim(p_trace_alias));

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project_id::text,
        'vault.watermark_trace.reveal', 'ALLOW', 'alias=' || pg_catalog.left(pg_catalog.btrim(p_trace_alias), 64));

    RETURN pg_catalog.jsonb_build_object(
        'projectId', p_project_id,
        'traceAlias', pg_catalog.btrim(p_trace_alias),
        'matches', v_matches
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_engagements.reveal_watermark_trace(bytea, uuid, text) FROM PUBLIC;

-- B-12: Independent appeal decision RPC (rejects applicant, original evaluator, and recused evaluators).
CREATE OR REPLACE FUNCTION mf_assessments.decide_appeal(
    p_bearer bytea,
    p_appeal_id uuid,
    p_decision text,
    p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_app mf_assessments.evaluation_appeal%ROWTYPE;
    v_att mf_assessments.attempt%ROWTYPE;
BEGIN
    IF p_decision NOT IN ('UPHELD', 'OVERTURNED', 'REMANDED') THEN
        RAISE EXCEPTION 'INVALID_APPEAL_DECISION' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_app FROM mf_assessments.evaluation_appeal WHERE id = p_appeal_id FOR UPDATE;
    IF v_app.id IS NULL THEN
        RAISE EXCEPTION 'APPEAL_NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_att FROM mf_assessments.attempt WHERE id = v_app.attempt_id;
    IF v_app.applicant_id = actor
       OR v_att.original_evaluator_id = actor
       OR actor = ANY(COALESCE(v_att.recused_evaluator_ids, ARRAY[]::uuid[])) THEN
        RAISE EXCEPTION 'APPEAL_REQUIRES_INDEPENDENT_REVIEWER' USING ERRCODE = '42501';
    END IF;
    IF v_app.status = 'DECIDED' THEN
        RAISE EXCEPTION 'APPEAL_ALREADY_DECIDED' USING ERRCODE = '23P01';
    END IF;

    UPDATE mf_assessments.evaluation_appeal
    SET reviewer_id = actor,
        status = 'DECIDED',
        decision = p_decision,
        decision_note = pg_catalog.left(COALESCE(p_note, ''), 1000),
        decided_at = pg_catalog.clock_timestamp()
    WHERE id = p_appeal_id
    RETURNING * INTO v_app;

    RETURN pg_catalog.jsonb_build_object(
        'id', v_app.id,
        'attemptId', v_app.attempt_id,
        'status', v_app.status,
        'decision', v_app.decision,
        'reviewerId', v_app.reviewer_id,
        'decidedAt', v_app.decided_at
    );
END
$fn$;
REVOKE ALL ON FUNCTION mf_assessments.decide_appeal(bytea, uuid, text, text) FROM PUBLIC;

-- ============================================================================
-- 5. Hardened Folder Readiness & 8-Step Server-Side Preconditions (B-03, B-24)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_engagements.create_folder(
    p_bearer bytea, p_vault uuid, p_name text, p_visibility text,
    p_department text, p_requires_lockdown boolean, p_parent uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_vault mf_vault.studio_vault;
    v_folder mf_engagements.vault_folder;
BEGIN
    SELECT * INTO v_vault FROM mf_vault.studio_vault WHERE id = p_vault;
    IF v_vault.id IS NULL OR v_vault.owner_id <> actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_vault.status <> 'READY' THEN
        RAISE EXCEPTION 'VAULT_NOT_READY' USING ERRCODE = '23P01';
    END IF;
    INSERT INTO mf_engagements.vault_folder(
        id, vault_id, project_id, parent_folder_id, owner_id, name, visibility, department, requires_lockdown
    ) VALUES (
        gen_random_uuid(), v_vault.id, v_vault.project_id, p_parent, actor, btrim(p_name),
        p_visibility, nullif(btrim(p_department), ''), coalesce(p_requires_lockdown, false)
    ) RETURNING * INTO v_folder;
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_vault.project_id::text,
        'vault.folder.create', 'ALLOW', 'folder=' || v_folder.id::text || ' vis=' || p_visibility);
    RETURN to_jsonb(v_folder);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.create_folder(bytea, uuid, text, text, text, boolean, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.advance_onboarding_step(
    p_bearer bytea, p_engagement uuid, p_step integer,
    p_outcome text, p_expected_version integer, p_detail jsonb, p_evidence_digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid := mf_engagements.require_active_actor(p_bearer);
    v_eng mf_engagements.engagement;
    v_is_owner boolean;
    v_is_cand boolean;
    v_next_state text;
    v_cap text;
    v_event_id text;
BEGIN
    IF p_step IS NULL OR p_step < 1 OR p_step > 8 THEN
        RAISE EXCEPTION 'INVALID_STEP' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_eng FROM mf_engagements.engagement WHERE id = p_engagement FOR UPDATE;
    IF v_eng.id IS NULL THEN
        RAISE EXCEPTION 'ENGAGEMENT_NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    v_is_owner := (actor = v_eng.owner_id);
    v_is_cand := (actor = v_eng.candidate_id);
    IF NOT v_is_owner AND NOT v_is_cand THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_expected_version IS NOT NULL AND v_eng.version <> p_expected_version THEN
        RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
    END IF;
    IF v_eng.state IN ('ONBOARDING_CLOSED', 'ESCALATED', 'MEMBER_READY') THEN
        RAISE EXCEPTION 'ENGAGEMENT_STATE_CONFLICT' USING ERRCODE = '23P01';
    END IF;

    IF v_eng.state = 'PENDING_ONBOARDING' AND clock_timestamp() >= v_eng.deadline_utc THEN
        UPDATE mf_engagements.engagement
        SET state = 'DEADLINE_REVIEW', version = version + 1, updated_at = clock_timestamp()
        WHERE id = v_eng.id RETURNING * INTO v_eng;
        INSERT INTO mf_engagements.onboarding_step_event(id, engagement_id, step, outcome, actor_id, note)
        VALUES (gen_random_uuid(), v_eng.id, p_step, 'DEADLINE_TRIGGERED', actor, 'Authoritative server clock passed deadline_utc');
        INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
        VALUES ('onboarding.deadline:' || v_eng.id::text || ':v' || v_eng.version::text, 'OnboardingDeadlineReview.v1',
            jsonb_build_object('engagementId', v_eng.id, 'projectId', v_eng.project_id, 'currentStep', v_eng.current_step))
        ON CONFLICT (event_id) DO NOTHING;
        PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
            'onboarding.deadline_review', 'HOLD', 'engagement=' || v_eng.id::text || ' step=' || p_step::text);
        RETURN jsonb_build_object('engagement', to_jsonb(v_eng), 'deadlineExpired', true, 'nextAction', 'OWNER_REVIEW_REQUIRED');
    END IF;

    IF v_eng.state = 'DEADLINE_REVIEW' THEN
        RAISE EXCEPTION 'DEADLINE_EXPIRED_OWNER_REVIEW' USING ERRCODE = '23P01';
    END IF;

    IF p_step <> v_eng.current_step + 1 THEN
        RAISE EXCEPTION 'OUT_OF_ORDER_STEP' USING ERRCODE = '23P01';
    END IF;

    IF p_step IN (1, 2, 3, 4, 5, 7) AND NOT v_is_cand THEN
        RAISE EXCEPTION 'CANDIDATE_ACTION_REQUIRED' USING ERRCODE = '42501';
    END IF;
    IF p_step = 6 AND NOT v_is_owner THEN
        RAISE EXCEPTION 'OWNER_AUTHORIZATION_REQUIRED' USING ERRCODE = '42501';
    END IF;

    IF p_step = 2 THEN
        PERFORM mf_engagements.require_fresh_mfa_actor(p_bearer);
    END IF;

    IF p_step = 4 AND p_outcome = 'DECLINED_PENDING' THEN
        INSERT INTO mf_engagements.onboarding_step_event(id, engagement_id, step, outcome, actor_id, note)
        VALUES (gen_random_uuid(), v_eng.id, 4, 'DECLINED_PENDING', actor, left(coalesce(p_detail->>'note', 'Agreement declined; pending retry'), 500));
        PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
            'onboarding.step4_declined', 'HOLD', 'engagement=' || v_eng.id::text);
        RETURN jsonb_build_object('engagement', to_jsonb(v_eng), 'pendingReason', 'CONSENT_DECLINED');
    END IF;

    IF p_step = 5 THEN
        v_cap := coalesce(p_detail->>'capability', 'ROUTINE_ONLY');
        IF v_cap NOT IN ('ROUTINE_ONLY', 'CONFIDENTIAL_READY', 'GAP_PENDING') THEN
            RAISE EXCEPTION 'INVALID_CAPABILITY' USING ERRCODE = '22023';
        END IF;
        IF v_eng.confidential_required AND v_cap <> 'CONFIDENTIAL_READY' THEN
            INSERT INTO mf_engagements.onboarding_step_event(id, engagement_id, step, outcome, actor_id, note)
            VALUES (gen_random_uuid(), v_eng.id, 5, 'GAP_RECORDED', actor, 'Confidential access requires approved lockdown proof');
            UPDATE mf_engagements.engagement
            SET confidential_capability = 'GAP_PENDING', version = version + 1, updated_at = clock_timestamp()
            WHERE id = v_eng.id RETURNING * INTO v_eng;
            RETURN jsonb_build_object('engagement', to_jsonb(v_eng), 'pendingReason', 'LOCKDOWN_PROOF_REQUIRED');
        END IF;
    END IF;

    -- B-03: Step 6 requires an ACTIVE project_member_role grant created first.
    IF p_step = 6 AND NOT EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.engagement_id = v_eng.id AND r.status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'MEMBER_ROLE_GRANT_REQUIRED' USING ERRCODE = '23P01';
    END IF;

    -- B-03: Step 8 requires an assigned first-responsibility project_task before MemberReady.v1.
    IF p_step = 8 THEN
        IF NOT v_is_owner THEN
            RAISE EXCEPTION 'OWNER_APPROVAL_REQUIRED_FOR_READY' USING ERRCODE = '42501';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM mf_engagements.project_task t
            WHERE t.project_id = v_eng.project_id
              AND t.assignee_member_id = v_eng.candidate_id
              AND t.is_first_responsibility = true
        ) THEN
            RAISE EXCEPTION 'FIRST_TASK_REQUIRED' USING ERRCODE = '23P01';
        END IF;
    END IF;

    INSERT INTO mf_engagements.onboarding_step_receipt(id, engagement_id, step, outcome, actor_id, evidence_digest, detail)
    VALUES (gen_random_uuid(), v_eng.id, p_step,
        CASE WHEN p_outcome = 'GAP_RECORDED' THEN 'GAP_RECORDED' ELSE 'COMPLETED' END,
        actor, p_evidence_digest, coalesce(p_detail, '{}'::jsonb));

    INSERT INTO mf_engagements.onboarding_step_event(id, engagement_id, step, outcome, actor_id, note)
    VALUES (gen_random_uuid(), v_eng.id, p_step,
        CASE WHEN p_outcome = 'GAP_RECORDED' THEN 'GAP_RECORDED' ELSE 'COMPLETED' END,
        actor, left(coalesce(p_detail->>'note', ''), 500));

    v_next_state := CASE WHEN p_step = 8 THEN 'MEMBER_READY' ELSE 'PENDING_ONBOARDING' END;

    UPDATE mf_engagements.engagement
    SET current_step = p_step,
        state = v_next_state,
        confidential_capability = CASE WHEN p_step = 5 THEN coalesce(v_cap, confidential_capability) ELSE confidential_capability END,
        owner_approved_step6_at = CASE WHEN p_step = 6 THEN clock_timestamp() ELSE owner_approved_step6_at END,
        owner_approved_ready_at = CASE WHEN p_step = 8 THEN clock_timestamp() ELSE owner_approved_ready_at END,
        member_ready_at = CASE WHEN p_step = 8 THEN clock_timestamp() ELSE member_ready_at END,
        version = version + 1,
        updated_at = clock_timestamp()
    WHERE id = v_eng.id
    RETURNING * INTO v_eng;

    IF p_step = 8 THEN
        v_event_id := 'member.ready:' || v_eng.id::text;
        INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
        VALUES (v_event_id, 'MemberReady.v1', jsonb_build_object(
            'engagementId', v_eng.id, 'projectId', v_eng.project_id,
            'candidateId', v_eng.candidate_id, 'department', v_eng.department,
            'roleTitle', v_eng.role_title, 'readyAt', v_eng.member_ready_at
        )) ON CONFLICT (event_id) DO NOTHING;

        PERFORM mf_hiring.enqueue_notification(v_eng.candidate_id, 'INTERVIEW_SCHEDULED',
            'Welcome to ' || left(v_eng.role_title, 70),
            'Onboarding complete. Your role-scoped dashboard and first responsibility are ready.',
            v_eng.id::text, 'notif:' || v_event_id);
    END IF;

    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
        'onboarding.step' || p_step::text, 'ALLOW', 'engagement=' || v_eng.id::text || ' state=' || v_eng.state);

    RETURN jsonb_build_object(
        'engagement', to_jsonb(v_eng),
        'nextStep', CASE WHEN p_step < 8 THEN p_step + 1 ELSE NULL END,
        'memberReadyEmitted', (p_step = 8)
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.advance_onboarding_step(bytea, uuid, integer, text, integer, jsonb, text) FROM PUBLIC;

-- B-24: Do not hardcode lockdownVerified = true when listing document version metadata.
CREATE OR REPLACE FUNCTION mf_engagements.list_document_versions(p_bearer bytea, p_document uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_doc mf_engagements.vault_document;
  v_check jsonb;
BEGIN
  SELECT * INTO v_doc FROM mf_engagements.vault_document WHERE id = p_document;
  IF v_doc.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  v_check := mf_engagements.can_access_document_version(actor, v_doc.current_version_id, false);
  IF v_doc.owner_id <> actor AND NOT coalesce((v_check->>'allowed')::boolean, false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'versionNumber', version_number, 'revisionLabel', revision_label,
    'sha256Digest', sha256_digest, 'pageCount', page_count, 'createdAt', created_at
  ) ORDER BY version_number DESC) FROM mf_engagements.document_version WHERE document_id = p_document), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_document_versions(bytea, uuid) FROM PUBLIC;

-- Least-privilege role grants
DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT SELECT ON mf_engagements.seb_handoff_token TO mf_auth;
        GRANT SELECT ON mf_engagements.vault_blob_ref TO mf_auth;
        GRANT SELECT ON mf_engagements.watermark_trace_ledger TO mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_engagements.issue_seb_handoff_token(bytea, uuid, bytea, text, text, text, integer),
            mf_engagements.consume_seb_handoff_token(bytea, bytea, uuid, text),
            mf_engagements.record_watermark_trace(bytea, text, uuid, uuid, text, text, text, integer, boolean),
            mf_engagements.reveal_watermark_trace(bytea, uuid, text),
            mf_assessments.decide_appeal(bytea, uuid, text, text)
        TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (63)
ON CONFLICT (version) DO NOTHING;

COMMIT;
