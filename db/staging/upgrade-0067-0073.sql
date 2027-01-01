-- ============================================================================
-- MAN-FUND Non-Synthetic Staging Upgrade Path: v66 -> v73 (Batch D)
-- ============================================================================
-- Generated from db/migrations/0067..0073 WITHOUT modifying any source migration
-- or db/staging/baseline-v66.sql.
-- Refuses execution on manfund_synthetic or without mf_meta.is_release_database().
-- Preserves session_user checks, SET search_path, RLS/FORCE RLS, and REVOKE FROM PUBLIC.
-- ============================================================================

DO $staging_upgrade_guard$
BEGIN
  IF pg_catalog.lower(pg_catalog.current_database()) LIKE '%manfund_synthetic%' THEN
    RAISE EXCEPTION 'STAGING_UPGRADE_REFUSED_ON_SYNTHETIC_DB' USING ERRCODE = '42501';
  END IF;
  IF NOT mf_meta.is_release_database() THEN
    RAISE EXCEPTION 'RELEASE_DATABASE_MARKER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM mf_meta.schema_version WHERE version = 66) THEN
    RAISE EXCEPTION 'Schema v66 required before applying upgrade-0067-0073.sql';
  END IF;
END
$staging_upgrade_guard$;

-- >>> BEGIN 0067_j12_publication_proof_privacy.sql (source SHA-256 prefix: ADE1F03A) <<<
-- [outer txn managed by upgrade runner] BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 66) THEN
    RAISE EXCEPTION 'Schema v66 required for 0067 J12 publication, proof, and privacy fixes';
  END IF;
END
$guard$;

-- ============================================================================
-- J12 Fix 1: Project verification lifecycle states (SUBMITTED, CORRECTION,
-- APPROVED, REJECTED, APPEAL) + evidence_note + owner-only submit/appeal RPC
-- (owner can NEVER independently approve their own submission).
-- ============================================================================
ALTER TABLE mf_opportunities.project
  ADD COLUMN IF NOT EXISTS evidence_note text NOT NULL DEFAULT '';

ALTER TABLE mf_opportunities.project
  DROP CONSTRAINT IF EXISTS project_evidence_status_check;

ALTER TABLE mf_opportunities.project
  ADD CONSTRAINT project_evidence_status_check
  CHECK (evidence_status IN (
    'PENDING', 'SUBMITTED', 'CORRECTION', 'APPROVED', 'WITHDRAWN', 'REJECTED', 'APPEAL'
  ));

CREATE OR REPLACE FUNCTION mf_opportunities.submit_project_verification(
  bearer bytea,
  p_project_id uuid,
  p_expected_version integer,
  p_action text,
  p_note text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
DECLARE
  actor uuid;
  proj mf_opportunities.project%ROWTYPE;
  v_action text := upper(btrim(coalesce(p_action, '')));
  v_note text := pg_catalog.left(btrim(coalesce(p_note, '')), 500);
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database()) OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;

  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();

  IF actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;

  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'EXPECTED_VERSION_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO proj
  FROM mf_opportunities.project
  WHERE id = p_project_id
  FOR UPDATE;

  IF proj.id IS NULL OR proj.owner_id <> actor THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;

  IF proj.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE = '40001';
  END IF;

  IF v_action = 'SUBMIT' THEN
    IF proj.evidence_status NOT IN ('PENDING', 'CORRECTION') THEN
      RAISE EXCEPTION 'INVALID_VERIFICATION_TRANSITION' USING ERRCODE = '23P01';
    END IF;
    UPDATE mf_opportunities.project
    SET evidence_status = 'SUBMITTED',
        evidence_note = v_note,
        version = version + 1,
        updated_at = clock_timestamp()
    WHERE id = proj.id
    RETURNING * INTO proj;
  ELSIF v_action = 'APPEAL' THEN
    IF proj.evidence_status <> 'REJECTED' THEN
      RAISE EXCEPTION 'INVALID_VERIFICATION_TRANSITION' USING ERRCODE = '23P01';
    END IF;
    IF length(v_note) < 5 THEN
      RAISE EXCEPTION 'APPEAL_REASON_REQUIRED' USING ERRCODE = '22023';
    END IF;
    UPDATE mf_opportunities.project
    SET evidence_status = 'APPEAL',
        evidence_note = v_note,
        version = version + 1,
        updated_at = clock_timestamp()
    WHERE id = proj.id
    RETURNING * INTO proj;
  ELSE
    RAISE EXCEPTION 'INVALID_VERIFICATION_ACTION' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'id', proj.id,
    'evidenceStatus', proj.evidence_status,
    'evidenceNote', proj.evidence_note,
    'publisherVerified', proj.publisher_verified,
    'photoIdLiveMatch', proj.photo_id_live_match,
    'version', proj.version
  );
END $body$;
REVOKE ALL ON FUNCTION mf_opportunities.submit_project_verification(bytea, uuid, integer, text, text) FROM PUBLIC;

-- Extend b05_admin with REQUEST_CORRECTION while preserving every existing guard
-- (opportunities capability, fresh unrevoked MFA, non-self check, expectedVersion, audit log).
CREATE OR REPLACE FUNCTION mf_opportunities.b05_admin(bearer bytea, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE
  actor uuid;
  proj mf_opportunities.project%ROWTYPE;
  task mf_assessments.assessment_task%ROWTYPE;
  action text := payload->>'action';
  expected_ver integer;
  v_note text := pg_catalog.left(btrim(coalesce(payload->>'note', '')), 500);
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database()) OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;

  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  JOIN mf_profile.admin_capability g ON g.account_id = s.account_id AND g.capability = 'opportunities'
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp()
    AND g.starts_at <= clock_timestamp()
    AND g.expires_at > clock_timestamp()
    AND EXISTS (
      SELECT FROM mf_identity.mfa_assertion m
      WHERE m.session_id = s.id
        AND m.account_id = s.account_id
        AND m.issuer = s.issuer
        AND m.subject = s.subject
        AND m.audience = s.audience
        AND m.revoked_at IS NULL
        AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp()
        AND m.amr && ARRAY['totp', 'mfa']
    )
  FOR UPDATE OF g;

  IF actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;

  IF action = 'LIST' THEN
    RETURN jsonb_build_object(
      'projects', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'ownerId', p.owner_id, 'title', p.title, 'format', p.format,
          'region', p.region, 'primaryLanguage', p.primary_language, 'version', p.version,
          'publisherVerified', p.publisher_verified, 'photoIdLiveMatch', p.photo_id_live_match,
          'evidenceStatus', p.evidence_status, 'evidenceRef', p.evidence_ref,
          'evidenceNote', p.evidence_note, 'createdAt', p.created_at
        ) ORDER BY p.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM mf_opportunities.project ORDER BY created_at DESC LIMIT 200) p
      ),
      'heldTasks', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', t.id, 'ownerId', t.owner_id, 'opportunityId', t.opportunity_id,
          'title', t.title, 'durationMinutes', t.duration_minutes,
          'paid', t.paid, 'status', t.status, 'holdReason', t.hold_reason
        ) ORDER BY t.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM mf_assessments.assessment_task WHERE status = 'HELD_FOR_REVIEW' ORDER BY created_at DESC LIMIT 200) t
      )
    );
  END IF;

  IF action IN ('APPROVE_PROJECT', 'REQUEST_CORRECTION', 'REJECT_PROJECT', 'WITHDRAW_PROJECT') THEN
    IF jsonb_typeof(payload->'expectedVersion') IS DISTINCT FROM 'number'
      OR (payload->>'expectedVersion') !~ '^[1-9][0-9]*$' THEN
      RAISE EXCEPTION 'EXPECTED_VERSION_REQUIRED' USING ERRCODE = '22023';
    END IF;
    expected_ver := (payload->>'expectedVersion')::integer;

    SELECT * INTO proj FROM mf_opportunities.project WHERE id = (payload->>'projectId')::uuid FOR UPDATE;
    IF proj.id IS NULL OR proj.owner_id = actor THEN
      RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF proj.version IS DISTINCT FROM expected_ver THEN
      RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE = '40001';
    END IF;

    IF action = 'APPROVE_PROJECT' THEN
      IF nullif(btrim(payload->>'evidenceRef'), '') IS NULL THEN
        RAISE EXCEPTION 'EVIDENCE_REF_REQUIRED' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_opportunities.project
      SET publisher_verified = true,
          photo_id_live_match = true,
          evidence_status = 'APPROVED',
          evidence_ref = btrim(payload->>'evidenceRef'),
          evidence_note = v_note,
          version = version + 1,
          updated_at = clock_timestamp()
      WHERE id = proj.id;
    ELSIF action = 'REQUEST_CORRECTION' THEN
      IF length(v_note) < 5 THEN
        RAISE EXCEPTION 'CORRECTION_NOTE_REQUIRED' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_opportunities.project
      SET publisher_verified = false,
          photo_id_live_match = false,
          evidence_status = 'CORRECTION',
          evidence_note = v_note,
          version = version + 1,
          updated_at = clock_timestamp()
      WHERE id = proj.id;
    ELSIF action = 'WITHDRAW_PROJECT' THEN
      UPDATE mf_opportunities.project
      SET evidence_status = 'WITHDRAWN',
          evidence_note = v_note,
          version = version + 1,
          updated_at = clock_timestamp()
      WHERE id = proj.id;
    ELSE
      UPDATE mf_opportunities.project
      SET evidence_status = 'REJECTED',
          evidence_note = v_note,
          version = version + 1,
          updated_at = clock_timestamp()
      WHERE id = proj.id;
    END IF;
    INSERT INTO mf_profile.admin_event(actor_id, capability, action, target)
    VALUES (actor, 'opportunities', action, proj.id::text);
    RETURN jsonb_build_object(
      'status', 'SAVED',
      'projectId', proj.id,
      'action', action,
      'evidenceStatus', CASE action
        WHEN 'APPROVE_PROJECT' THEN 'APPROVED'
        WHEN 'REQUEST_CORRECTION' THEN 'CORRECTION'
        WHEN 'WITHDRAW_PROJECT' THEN 'WITHDRAWN'
        ELSE 'REJECTED'
      END,
      'version', proj.version + 1
    );
  END IF;

  IF action IN ('RELEASE_TASK', 'CLOSE_TASK') THEN
    SELECT * INTO task FROM mf_assessments.assessment_task WHERE id = (payload->>'taskId')::uuid FOR UPDATE;
    IF task.id IS NULL OR task.owner_id = actor THEN
      RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_assessments.assessment_task
    SET status = CASE WHEN action = 'RELEASE_TASK' THEN 'OPEN' ELSE 'CLOSED' END,
        hold_reason = CASE WHEN action = 'RELEASE_TASK' THEN NULL ELSE task.hold_reason END
    WHERE id = task.id;
    INSERT INTO mf_profile.admin_event(actor_id, capability, action, target)
    VALUES (actor, 'opportunities', action, task.id::text);
    RETURN jsonb_build_object('status', 'SAVED', 'taskId', task.id, 'action', action);
  END IF;

  RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
END $body$;
REVOKE ALL ON FUNCTION mf_opportunities.b05_admin(bytea, jsonb) FROM PUBLIC;

-- ============================================================================
-- J12 Fix 2: Enforce live moderation visibility across published_role_calls,
-- public_card, public_card_by_handle, public_search_profiles, and
-- mv_creator_stats_src (rights_declared check).
-- ============================================================================
CREATE OR REPLACE VIEW mf_opportunities.published_role_calls WITH (security_barrier = true) AS
SELECT
  o.id,
  o.project_id,
  p.title AS project_title,
  p.format AS project_format,
  o.department,
  o.craft_id,
  t.label AS craft_label,
  o.title,
  o.duties,
  o.language,
  o.region,
  o.engagement_type,
  o.pay_status,
  o.currency,
  o.amount_min,
  o.amount_max,
  o.pay_basis,
  o.compensation_period,
  o.expenses_note,
  o.version,
  o.published_at,
  o.updated_at
FROM mf_opportunities.opportunity o
JOIN mf_opportunities.project p ON p.id = o.project_id
JOIN mf_identity.account a ON a.id = o.owner_id
JOIN mf_profile.taxonomy_node t ON t.id = o.craft_id
WHERE o.status = 'PUBLISHED'
  AND p.publisher_verified
  AND p.photo_id_live_match
  AND p.evidence_status = 'APPROVED'
  AND a.lifecycle_status = 'ACTIVE'
  AND NOT mf_governance.is_target_hidden('OPPORTUNITY', o.id)
  AND NOT EXISTS (
    SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id = o.owner_id AND b.blocked_id::text = current_setting('manfund.account_id', true))
       OR (b.blocked_id = o.owner_id AND b.blocker_id::text = current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_opportunities.published_role_calls FROM PUBLIC;

CREATE OR REPLACE VIEW mf_profile.public_card WITH (security_barrier = true) AS
SELECT p.account_id, p.stage_name, p.pronouns, p.links,
       CASE WHEN p.bio_public THEN p.bio END AS bio,
       h.handle_canonical,
       (SELECT count(*)::int FROM mf_profile.portfolio_item i WHERE i.account_id = p.account_id
          AND i.rights_declared AND i.scan_status = 'CLEAN' AND i.preview_allowed) AS eligible
FROM mf_profile.person_profile p
JOIN mf_identity.account a ON a.id = p.account_id
LEFT JOIN mf_profile.handle_reservation h ON h.account_id = p.account_id
WHERE a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND NOT mf_governance.is_target_hidden('PROFILE', p.account_id)
  AND p.account_id::text = current_setting('manfund.public_target', true)
  AND NOT EXISTS (
    SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id = p.account_id AND b.blocked_id::text = current_setting('manfund.account_id', true))
       OR (b.blocked_id = p.account_id AND b.blocker_id::text = current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_profile.public_card FROM PUBLIC;

CREATE OR REPLACE VIEW mf_profile.public_card_by_handle WITH (security_barrier = true) AS
SELECT
  p.account_id,
  p.stage_name,
  p.pronouns,
  p.links,
  p.active_persona,
  t.department AS active_department,
  t.label AS active_persona_label,
  CASE WHEN p.bio_public THEN p.bio END AS bio,
  h.handle_canonical,
  (SELECT count(*)::int FROM mf_profile.portfolio_item i
    WHERE i.account_id = p.account_id
      AND i.rights_declared
      AND i.scan_status = 'CLEAN'
      AND i.preview_allowed) AS eligible
FROM mf_profile.handle_reservation h
JOIN mf_profile.person_profile p ON p.account_id = h.account_id
JOIN mf_identity.account a ON a.id = p.account_id
LEFT JOIN mf_profile.taxonomy_node t ON t.id = p.active_persona
WHERE a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND NOT mf_governance.is_target_hidden('PROFILE', p.account_id)
  AND h.handle_canonical = lower(btrim(current_setting('manfund.public_handle', true)))
  AND NOT EXISTS (
    SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id = p.account_id AND b.blocked_id::text = current_setting('manfund.account_id', true))
       OR (b.blocked_id = p.account_id AND b.blocker_id::text = current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_profile.public_card_by_handle FROM PUBLIC;

CREATE OR REPLACE VIEW mf_profile.public_search_profiles WITH (security_barrier = true) AS
SELECT
  p.account_id,
  h.handle_canonical AS handle,
  p.stage_name,
  p.pronouns,
  CASE WHEN p.bio_public THEN p.bio ELSE NULL END AS bio,
  p.active_persona AS craft_id,
  t.department,
  t.label AS craft_label,
  t.aliases AS craft_aliases,
  av.city AS region,
  av.work_mode,
  (SELECT coalesce(array_agg(DISTINCT s.language), ARRAY[]::text[])
     FROM mf_profile.account_skill s WHERE s.account_id = p.account_id) AS languages,
  (SELECT count(*)::int FROM mf_profile.portfolio_item i
    WHERE i.account_id = p.account_id AND i.rights_declared AND i.scan_status = 'CLEAN' AND i.preview_allowed) AS cleared_portfolio_count
FROM mf_profile.person_profile p
JOIN mf_identity.account a ON a.id = p.account_id
JOIN mf_profile.handle_reservation h ON h.account_id = p.account_id
LEFT JOIN mf_profile.taxonomy_node t ON t.id = p.active_persona
LEFT JOIN mf_profile.availability av ON av.account_id = p.account_id
WHERE a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND NOT mf_governance.is_target_hidden('PROFILE', p.account_id)
  AND NOT EXISTS (
    SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id = p.account_id AND b.blocked_id::text = current_setting('manfund.account_id', true))
       OR (b.blocked_id = p.account_id AND b.blocker_id::text = current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_profile.public_search_profiles FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_profile.mv_creator_stats_src()
RETURNS TABLE (
    account_id uuid,
    follower_count bigint,
    public_post_count bigint,
    published_article_count bigint,
    verified_credit_count bigint,
    cleared_portfolio_count bigint,
    last_activity_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT
        a.id AS account_id,
        coalesce(fc.follower_count, 0)::bigint AS follower_count,
        coalesce(pc.public_post_count, 0)::bigint AS public_post_count,
        coalesce(ac.published_article_count, 0)::bigint AS published_article_count,
        coalesce(cc.verified_credit_count, 0)::bigint AS verified_credit_count,
        coalesce(pic.cleared_portfolio_count, 0)::bigint AS cleared_portfolio_count,
        greatest(
            coalesce(pc.last_post_at, a.created_at),
            coalesce(ac.last_article_at, a.created_at),
            a.created_at
        ) AS last_activity_at
    FROM mf_identity.account a
    LEFT JOIN (
        SELECT target_id AS account_id, count(*)::bigint AS follower_count
        FROM mf_community.follow_edge
        GROUP BY target_id
    ) fc ON fc.account_id = a.id
    LEFT JOIN (
        SELECT author_id AS account_id, count(*)::bigint AS public_post_count, max(created_at) AS last_post_at
        FROM mf_community.feed_post
        WHERE visibility = 'PUBLIC' AND moderation_state = 'VISIBLE' AND deleted_at IS NULL
        GROUP BY author_id
    ) pc ON pc.account_id = a.id
    LEFT JOIN (
        SELECT author_id AS account_id, count(*)::bigint AS published_article_count, max(published_at) AS last_article_at
        FROM mf_community.article
        WHERE status = 'PUBLISHED'
        GROUP BY author_id
    ) ac ON ac.account_id = a.id
    LEFT JOIN (
        SELECT account_id, count(*)::bigint AS verified_credit_count
        FROM mf_orgs.screen_credit
        WHERE status = 'VERIFIED'
        GROUP BY account_id
    ) cc ON cc.account_id = a.id
    LEFT JOIN (
        SELECT account_id, count(*)::bigint AS cleared_portfolio_count
        FROM mf_profile.portfolio_item
        WHERE rights_declared = true AND scan_status = 'CLEAN' AND preview_allowed = true
        GROUP BY account_id
    ) pic ON pic.account_id = a.id
    WHERE a.lifecycle_status = 'ACTIVE';
$fn$;
REVOKE ALL ON FUNCTION mf_profile.mv_creator_stats_src() FROM PUBLIC;

-- ============================================================================
-- J12 Fix 3: Re-evaluate candidate eligibility at offer issue across ALL
-- ordinary bases (cleared portfolio item OR craft-scoped verified assessment),
-- and scope PROVISIONAL_PENDING_REVIEW resolution to the opportunity craft.
-- ============================================================================
CREATE OR REPLACE FUNCTION mf_engagements.issue_offer(
  p_bearer bytea, p_offer uuid, p_expected_version integer,
  p_local_deadline text, p_deadline_timezone text, p_deadline_utc timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_offer mf_engagements.offer;
  v_app mf_hiring.application;
  v_ver mf_engagements.offer_version;
  v_opp_craft_id text;
  v_vault_status text;
  v_cap mf_engagements.vacancy_capacity;
  v_event_id text;
  v_has_valid_basis boolean := false;
  v_has_valid_identity boolean := false;
BEGIN
  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer;
  IF v_offer.id IS NULL OR v_offer.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  INSERT INTO mf_engagements.vacancy_capacity(opportunity_id, owner_id, total_headcount, filled_count)
  VALUES (v_offer.opportunity_id, v_offer.owner_id, 1, 0)
  ON CONFLICT (opportunity_id) DO NOTHING;
  SELECT * INTO v_cap FROM mf_engagements.vacancy_capacity WHERE opportunity_id = v_offer.opportunity_id FOR UPDATE;
  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer FOR UPDATE;
  SELECT * INTO v_app FROM mf_hiring.application WHERE id = v_offer.application_id FOR UPDATE;
  SELECT craft_id INTO v_opp_craft_id FROM mf_opportunities.opportunity WHERE id = v_offer.opportunity_id;

  IF p_expected_version IS NULL OR v_offer.version <> p_expected_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
  END IF;
  IF v_offer.status <> 'DRAFT' OR v_offer.active_version_id IS NULL THEN
    RAISE EXCEPTION 'OFFER_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  IF v_app.status NOT IN ('SHORTLISTED', 'INTERVIEWING') THEN
    RAISE EXCEPTION 'APPLICATION_NOT_SELECTED' USING ERRCODE = '23P01';
  END IF;
  IF v_cap.filled_count >= v_cap.total_headcount THEN
    RAISE EXCEPTION 'VACANCY_FILLED' USING ERRCODE = '23P01';
  END IF;

  -- Reject unresolved provisional candidate (craft-scoped assessment required!).
  IF v_app.qualifying_basis = 'PROVISIONAL_PENDING_REVIEW' THEN
    PERFORM 1 FROM mf_hiring.qualification q
    WHERE q.account_id = v_offer.candidate_id
      AND q.kind = 'ASSESSMENT'
      AND q.status = 'VERIFIED'
      AND (q.craft_id = v_opp_craft_id OR q.craft_id IS NULL)
      AND (q.valid_until IS NULL OR q.valid_until > clock_timestamp())
    ORDER BY q.id
    LIMIT 1
    FOR SHARE;
    IF NOT FOUND THEN
      PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
        'offer.issue', 'DENY', 'PROVISIONAL_UNRESOLVED');
      RAISE EXCEPTION 'PROVISIONAL_CANDIDATE_UNRESOLVED' USING ERRCODE = '23P01';
    END IF;
  ELSIF v_app.evidence_id IS NOT NULL THEN
    -- Re-evaluate ordinary eligibility (CLEARED_PORTFOLIO / ASSESSMENT_PASS) at issue time
    -- using FOR SHARE locks so concurrent flag/revoke serializes with offer issue.
    PERFORM 1 FROM mf_profile.portfolio_item pi
    WHERE pi.account_id = v_offer.candidate_id
      AND pi.rights_declared
      AND pi.preview_allowed
      AND pi.scan_status <> 'FLAGGED'
      AND (
        (pi.reel_url IS NULL AND pi.scan_status = 'CLEAN')
        OR (pi.reel_url IS NOT NULL AND pi.reference_status = 'APPROVED')
      )
    ORDER BY pi.id
    LIMIT 1
    FOR SHARE;
    IF FOUND THEN
      v_has_valid_basis := true;
    ELSE
      PERFORM 1 FROM mf_hiring.qualification q
      WHERE q.account_id = v_offer.candidate_id
        AND q.kind = 'ASSESSMENT'
        AND q.status = 'VERIFIED'
        AND (q.craft_id = v_opp_craft_id OR q.craft_id IS NULL)
        AND (q.valid_until IS NULL OR q.valid_until > clock_timestamp())
      ORDER BY q.id
      LIMIT 1
      FOR SHARE;
      IF FOUND THEN
        v_has_valid_basis := true;
      END IF;
    END IF;
    IF NOT v_has_valid_basis THEN
      PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
        'offer.issue', 'DENY', 'CANDIDATE_ELIGIBILITY_REVOKED');
      RAISE EXCEPTION 'CANDIDATE_ELIGIBILITY_REVOKED' USING ERRCODE = '23P01';
    END IF;
  END IF;

  -- Require verified government identity qualification not expired (locked FOR SHARE).
  PERFORM 1 FROM mf_hiring.qualification q
  WHERE q.account_id = v_offer.candidate_id
    AND q.kind = 'IDENTITY'
    AND q.status = 'VERIFIED'
    AND q.valid_until > clock_timestamp()
  ORDER BY q.id
  LIMIT 1
  FOR SHARE;
  v_has_valid_identity := FOUND;
  IF NOT v_has_valid_identity THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
      'offer.issue', 'DENY', 'CANDIDATE_ID_NOT_VERIFIED');
    RAISE EXCEPTION 'CANDIDATE_ID_NOT_VERIFIED' USING ERRCODE = '23P01';
  END IF;

  SELECT status INTO v_vault_status FROM mf_vault.studio_vault WHERE project_id = v_offer.project_id;
  IF v_vault_status IS DISTINCT FROM 'READY' THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
      'offer.issue', 'DENY', 'VAULT_NOT_READY');
    RAISE EXCEPTION 'VAULT_NOT_READY' USING ERRCODE = '23P01';
  END IF;

  IF p_deadline_utc IS NULL OR NOT isfinite(p_deadline_utc) OR p_deadline_utc <= clock_timestamp()
     OR nullif(btrim(p_local_deadline), '') IS NULL OR nullif(btrim(p_deadline_timezone), '') IS NULL THEN
    RAISE EXCEPTION 'ONBOARDING_DEADLINE_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ver FROM mf_engagements.offer_version WHERE id = v_offer.active_version_id;

  IF v_ver.deadline_utc IS DISTINCT FROM p_deadline_utc
     OR v_ver.local_deadline IS DISTINCT FROM p_local_deadline
     OR v_ver.deadline_timezone IS DISTINCT FROM p_deadline_timezone THEN
    INSERT INTO mf_engagements.offer_version(
      id, offer_id, version_number, engagement_type,
      negotiated_pay_status, negotiated_currency, negotiated_amount, negotiated_pay_basis,
      compensation_period, duties_summary, terms_text, terms_hash,
      local_deadline, deadline_timezone, deadline_utc, created_by
    ) VALUES (
      gen_random_uuid(), v_offer.id,
      (SELECT coalesce(max(version_number), 0) + 1 FROM mf_engagements.offer_version WHERE offer_id = v_offer.id),
      v_ver.engagement_type,
      v_ver.negotiated_pay_status, v_ver.negotiated_currency, v_ver.negotiated_amount, v_ver.negotiated_pay_basis,
      v_ver.compensation_period, v_ver.duties_summary, v_ver.terms_text, v_ver.terms_hash,
      btrim(p_local_deadline), btrim(p_deadline_timezone), p_deadline_utc, actor
    ) RETURNING * INTO v_ver;
  END IF;

  UPDATE mf_engagements.offer
  SET active_version_id = v_ver.id,
      status = 'ISSUED',
      issued_at = clock_timestamp(),
      version = version + 1,
      updated_at = clock_timestamp()
  WHERE id = v_offer.id
  RETURNING * INTO v_offer;

  v_event_id := 'offer.issued:' || v_offer.id::text || ':v' || v_offer.version::text;
  INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
  VALUES (v_event_id, 'OfferIssued.v1', jsonb_build_object(
    'offerId', v_offer.id, 'offerVersionId', v_ver.id, 'projectId', v_offer.project_id,
    'candidateId', v_offer.candidate_id, 'termsHash', v_ver.terms_hash, 'deadlineUtc', v_ver.deadline_utc
  )) ON CONFLICT (event_id) DO NOTHING;

  PERFORM mf_hiring.enqueue_notification(v_offer.candidate_id, 'INTERVIEW_SCHEDULED',
    'Offer issued for ' || left(v_offer.role_title, 80),
    'Review the offer terms and onboarding deadline before accepting.', v_offer.id::text, 'notif:' || v_event_id);
  PERFORM mf_hiring.enqueue_email_outbox('email:' || v_event_id, v_offer.candidate_id,
    'INTERVIEW_SCHEDULED', 'Offer issued for ' || left(v_offer.role_title, 80),
    'An offer is ready for your review inside MAN-FUND.', v_offer.id::text);

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
    'offer.issue', 'ALLOW', 'offer=' || v_offer.id::text || ' v=' || v_offer.version::text);

  RETURN jsonb_build_object('offer', to_jsonb(v_offer), 'activeVersion', to_jsonb(v_ver));
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.issue_offer(bytea, uuid, integer, text, text, timestamptz) FROM PUBLIC;

-- ============================================================================
-- J12 Fix 4: Minimal least-privilege offer participant helper for live
-- notification permission rechecks (notifications/open).
-- ============================================================================
CREATE OR REPLACE FUNCTION mf_hiring.can_view_offer(p_offer_id uuid, p_actor uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM mf_engagements.offer o
    WHERE o.id = p_offer_id
      AND (o.candidate_id = p_actor OR o.owner_id = p_actor)
  );
$fn$;
REVOKE ALL ON FUNCTION mf_hiring.can_view_offer(uuid, uuid) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT EXECUTE ON FUNCTION mf_opportunities.submit_project_verification(bytea, uuid, integer, text, text) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.can_view_offer(uuid, uuid) TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (67)
ON CONFLICT (version) DO NOTHING;
-- [outer txn managed by upgrade runner] COMMIT;
-- >>> END 0067_j12_publication_proof_privacy.sql <<<

-- >>> BEGIN 0068_j13_hiring_decisions_consent.sql (source SHA-256 prefix: 06737032) <<<
-- [outer txn managed by upgrade runner] BEGIN;
DO $guard$
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database())
    OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 67) THEN
    RAISE EXCEPTION 'Synthetic hiring schema v67 required';
  END IF;
END $guard$;

-- J13 (MF-086/088/096/098):
-- 1. Second permitted human reviewer delegation scope (DECISION_REVIEWER).
-- 2. Application reconsideration (WITHDRAWN/REJECTED -> UNDER_REVIEW) preserving application.id.
-- 3. Scoped, time-bounded, revocable data_sharing_consent bound to candidate, recipient, project, purpose, category.
-- 4. Decision reason + immutable application_decision_event ledger + notification_inbox.metadata persistence.
-- 5. Effective opening plan version & agreement revision recorded on interview_round.

-- 1. Extend project_delegate.scope to allow DECISION_REVIEWER (COORDINATOR/INBOX_RESPONDER remain unable to decide).
ALTER TABLE mf_hiring.project_delegate
  DROP CONSTRAINT IF EXISTS project_delegate_scope_check;
ALTER TABLE mf_hiring.project_delegate
  ADD CONSTRAINT project_delegate_scope_check
  CHECK (scope IN ('COORDINATOR', 'INBOX_RESPONDER', 'DECISION_REVIEWER'));

-- 2. Application decision_reason + interview_round effective plan tracking + notification metadata.
ALTER TABLE mf_hiring.application
  ADD COLUMN IF NOT EXISTS decision_reason text NOT NULL DEFAULT '';

ALTER TABLE mf_hiring.interview_round
  ADD COLUMN IF NOT EXISTS effective_plan_version integer NULL,
  ADD COLUMN IF NOT EXISTS plan_agreement_revision integer NULL;

ALTER TABLE mf_hiring.notification_inbox
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3. Helper: owner or active DECISION_REVIEWER delegate may decide an application.
CREATE OR REPLACE FUNCTION mf_hiring.can_decide_application(
  p_app_id uuid, p_actor uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_app_id IS NULL OR p_actor IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE a.id = p_app_id
      AND (a.owner_id = p_actor OR mf_hiring.is_active_delegate(a.project_id, p_actor, 'DECISION_REVIEWER'))
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.can_decide_application(uuid, uuid) FROM PUBLIC;

-- 4. Scoped, time-bounded, revocable data-sharing consent (MF-096 / J13).
CREATE TABLE IF NOT EXISTS mf_hiring.data_sharing_consent (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES mf_identity.account(id),
  recipient_id uuid NOT NULL REFERENCES mf_identity.account(id),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('HIRING_REVIEW', 'INTERVIEW_COORDINATION', 'OFFER_PREPARATION')),
  category text NOT NULL CHECK (category IN ('EMAIL', 'PHONE', 'PORTFOLIO_LINK', 'CONTACT_SUMMARY')),
  starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > starts_at),
  revoked_at timestamptz NULL,
  revoked_by uuid NULL REFERENCES mf_identity.account(id),
  revocation_reason text NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (candidate_id <> recipient_id)
);
REVOKE ALL ON TABLE mf_hiring.data_sharing_consent FROM PUBLIC;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_data_sharing_consent
  ON mf_hiring.data_sharing_consent (application_id, recipient_id, project_id, purpose, category)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_data_sharing_consent_lookup
  ON mf_hiring.data_sharing_consent (application_id, recipient_id, project_id, category)
  WHERE revoked_at IS NULL;

-- Backfill legacy boolean contact consents into scoped data_sharing_consent rows.
INSERT INTO mf_hiring.data_sharing_consent (
  id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at
)
SELECT
  gen_random_uuid(), a.id, a.applicant_id, a.owner_id, a.project_id,
  'INTERVIEW_COORDINATION', 'EMAIL',
  coalesce(a.consent_updated_at, a.created_at),
  greatest(coalesce(a.consent_updated_at, a.created_at), now()) + interval '30 days'
FROM mf_hiring.application a
WHERE a.contact_consent_email = true
  AND NOT EXISTS (
    SELECT FROM mf_hiring.data_sharing_consent c
    WHERE c.application_id = a.id
      AND c.recipient_id = a.owner_id
      AND c.project_id = a.project_id
      AND c.purpose = 'INTERVIEW_COORDINATION'
      AND c.category = 'EMAIL'
      AND c.revoked_at IS NULL
  );

INSERT INTO mf_hiring.data_sharing_consent (
  id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at
)
SELECT
  gen_random_uuid(), a.id, a.applicant_id, a.owner_id, a.project_id,
  'INTERVIEW_COORDINATION', 'PHONE',
  coalesce(a.consent_updated_at, a.created_at),
  greatest(coalesce(a.consent_updated_at, a.created_at), now()) + interval '30 days'
FROM mf_hiring.application a
WHERE a.contact_consent_phone = true
  AND NOT EXISTS (
    SELECT FROM mf_hiring.data_sharing_consent c
    WHERE c.application_id = a.id
      AND c.recipient_id = a.owner_id
      AND c.project_id = a.project_id
      AND c.purpose = 'INTERVIEW_COORDINATION'
      AND c.category = 'PHONE'
      AND c.revoked_at IS NULL
  );

-- Prevent mutating binding fields or un-revoking a revoked consent row.
CREATE OR REPLACE FUNCTION mf_hiring.guard_data_sharing_consent_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'CONSENT_ALREADY_REVOKED' USING ERRCODE = '23P01';
  END IF;
  IF NEW.id <> OLD.id
    OR NEW.application_id <> OLD.application_id
    OR NEW.candidate_id <> OLD.candidate_id
    OR NEW.recipient_id <> OLD.recipient_id
    OR NEW.project_id <> OLD.project_id
    OR NEW.purpose <> OLD.purpose
    OR NEW.category <> OLD.category
    OR NEW.starts_at <> OLD.starts_at
    OR NEW.expires_at <> OLD.expires_at THEN
    RAISE EXCEPTION 'CONSENT_BINDING_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_data_sharing_consent_update() FROM PUBLIC;

DROP TRIGGER IF EXISTS data_sharing_consent_update_guard ON mf_hiring.data_sharing_consent;
CREATE TRIGGER data_sharing_consent_update_guard
  BEFORE UPDATE ON mf_hiring.data_sharing_consent
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.guard_data_sharing_consent_update();

ALTER TABLE mf_hiring.data_sharing_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.data_sharing_consent FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS consent_select ON mf_hiring.data_sharing_consent;
DROP POLICY IF EXISTS consent_candidate_insert ON mf_hiring.data_sharing_consent;
DROP POLICY IF EXISTS consent_candidate_update ON mf_hiring.data_sharing_consent;
CREATE POLICY consent_select ON mf_hiring.data_sharing_consent FOR SELECT USING (
  candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR (
    recipient_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND (
      mf_hiring.is_project_owner(project_id, recipient_id)
      OR mf_hiring.is_active_delegate(project_id, recipient_id, NULL)
    )
  )
);
CREATE POLICY consent_candidate_insert ON mf_hiring.data_sharing_consent FOR INSERT WITH CHECK (
  candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  AND EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE a.id = data_sharing_consent.application_id
      AND a.applicant_id = data_sharing_consent.candidate_id
      AND a.project_id = data_sharing_consent.project_id
      AND (
        data_sharing_consent.recipient_id = a.owner_id
        OR mf_hiring.is_active_delegate(a.project_id, data_sharing_consent.recipient_id, NULL)
      )
  )
);
CREATE POLICY consent_candidate_update ON mf_hiring.data_sharing_consent FOR UPDATE
  USING (candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- Helper: strict scoped consent verification bound to candidate, recipient, project, purpose, category, time & revocation.
CREATE OR REPLACE FUNCTION mf_hiring.has_active_data_consent(
  p_app_id uuid,
  p_recipient_id uuid,
  p_project_id uuid,
  p_purpose text,
  p_category text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_app_id IS NULL OR p_recipient_id IS NULL OR p_project_id IS NULL OR p_category IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_hiring.data_sharing_consent c
    JOIN mf_hiring.application a ON a.id = c.application_id
    WHERE c.application_id = p_app_id
      AND c.candidate_id = a.applicant_id
      AND c.recipient_id = p_recipient_id
      AND c.project_id = p_project_id
      AND c.project_id = a.project_id
      AND (p_purpose IS NULL OR c.purpose = p_purpose)
      AND c.category = p_category
      AND c.revoked_at IS NULL
      AND c.starts_at <= clock_timestamp()
      AND c.expires_at > clock_timestamp()
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.has_active_data_consent(uuid, uuid, uuid, text, text) FROM PUBLIC;

-- 5. Immutable decision event audit ledger (MF-086 / MF-098 / J13).
CREATE TABLE IF NOT EXISTS mf_hiring.application_decision_event (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  previous_status text NOT NULL,
  decision_status text NOT NULL,
  reason text NOT NULL DEFAULT '',
  respectful_message text NOT NULL DEFAULT '',
  version integer NOT NULL CHECK (version >= 1),
  is_reconsideration boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (application_id, version)
);
REVOKE ALL ON TABLE mf_hiring.application_decision_event FROM PUBLIC;

DROP TRIGGER IF EXISTS application_decision_event_immutable ON mf_hiring.application_decision_event;
CREATE TRIGGER application_decision_event_immutable
  BEFORE UPDATE OR DELETE ON mf_hiring.application_decision_event
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.forbid_plan_revision_mutation();

ALTER TABLE mf_hiring.application_decision_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.application_decision_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS decision_event_select ON mf_hiring.application_decision_event;
CREATE POLICY decision_event_select ON mf_hiring.application_decision_event FOR SELECT USING (
  applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR mf_hiring.is_project_owner(project_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
  OR mf_hiring.is_active_delegate(project_id, nullif(current_setting('manfund.account_id', true), '')::uuid, 'DECISION_REVIEWER')
);

-- 6. Update guard_application_update to permit owner OR active DECISION_REVIEWER and explicit reconsideration.
CREATE OR REPLACE FUNCTION mf_hiring.guard_application_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  allowed text[];
  is_reviewer boolean := false;
BEGIN
  IF actor = OLD.applicant_id THEN
    allowed := ARRAY['version','updated_at','contact_consent_email','contact_consent_phone','consent_updated_at'];
    IF OLD.status NOT IN ('WITHDRAWN','REJECTED') AND NEW.status = 'WITHDRAWN' THEN
      allowed := allowed || ARRAY['status','decided_at'];
    END IF;
  ELSE
    is_reviewer := (actor = OLD.owner_id) OR mf_hiring.is_active_delegate(OLD.project_id, actor, 'DECISION_REVIEWER');
    IF is_reviewer AND NEW.human_actor_id = actor AND (
      (CASE OLD.status
        WHEN 'SUBMITTED' THEN NEW.status IN ('UNDER_REVIEW','SHORTLISTED','REJECTED')
        WHEN 'UNDER_REVIEW' THEN NEW.status IN ('SHORTLISTED','REJECTED')
        WHEN 'SHORTLISTED' THEN NEW.status IN ('INTERVIEWING','REJECTED')
        WHEN 'INTERVIEWING' THEN NEW.status = 'REJECTED'
        WHEN 'WITHDRAWN' THEN NEW.status = 'UNDER_REVIEW' AND length(btrim(coalesce(NEW.decision_reason, ''))) >= 3
        WHEN 'REJECTED' THEN NEW.status = 'UNDER_REVIEW' AND length(btrim(coalesce(NEW.decision_reason, ''))) >= 3
        ELSE false
      END)
    ) THEN
      allowed := ARRAY['version','updated_at','status','human_actor_id','respectful_message','decision_reason','decided_at'];
      IF actor = OLD.owner_id THEN
        allowed := allowed || ARRAY['internal_notes','advisory_suggestion'];
      END IF;
    END IF;
  END IF;
  IF allowed IS NULL OR NEW.version IS DISTINCT FROM OLD.version+1
    OR (to_jsonb(OLD) - allowed) IS DISTINCT FROM (to_jsonb(NEW) - allowed) THEN
    RAISE EXCEPTION 'APPLICATION_UPDATE_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_application_update() FROM PUBLIC;

-- 7. Summary helper returned on 409 VERSION_CONFLICT so losing reviewer immediately sees winning decision.
CREATE OR REPLACE FUNCTION mf_hiring.get_application_decision_summary(p_app_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  a mf_hiring.application%ROWTYPE;
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database()) OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM mf_hiring.application WHERE id = p_app_id;
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF a.owner_id <> actor AND NOT mf_hiring.is_active_delegate(a.project_id, actor, 'DECISION_REVIEWER') THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'applicationId', a.id,
    'status', a.status,
    'version', a.version,
    'reason', a.decision_reason,
    'actorId', a.human_actor_id,
    'respectfulMessage', a.respectful_message,
    'decidedAt', CASE WHEN a.decided_at IS NOT NULL THEN (extract(epoch from a.decided_at) * 1000)::bigint ELSE NULL END
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.get_application_decision_summary(uuid) FROM PUBLIC;

-- 8. Authoritative decide_application (8-arg + backwards-compatible 6-arg wrapper).
-- Atomically serializes competing reviewers FOR UPDATE, validates state/reconsideration, writes
-- immutable application_decision_event, and persists decision/reason/actor/version in notification_inbox.metadata
-- and mf_platform.outbox_event.payload.
CREATE OR REPLACE FUNCTION mf_hiring.decide_application(
  p_app_id uuid,
  p_next_status text,
  p_expected_version integer,
  p_respectful_message text,
  p_internal_notes text,
  p_advisory_suggestion text,
  p_reason text,
  p_reconsider boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  row_rec mf_hiring.application%ROWTYPE;
  upd_rec mf_hiring.application%ROWTYPE;
  v_reason text := left(btrim(coalesce(p_reason, '')), 240);
  v_msg text := left(btrim(coalesce(p_respectful_message, '')), 1000);
  v_is_reconsider boolean := coalesce(p_reconsider, false);
  v_allowed boolean := false;
  v_pref_in_app boolean;
  v_pref_email boolean;
  v_meta jsonb;
  v_eff_plan integer;
  v_plan_rev integer;
  v_title text;
  v_summary text;
  v_idem text;
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database()) OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO row_rec FROM mf_hiring.application WHERE id = p_app_id FOR UPDATE;
  IF row_rec.id IS NULL THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  IF row_rec.owner_id <> actor AND NOT mf_hiring.is_active_delegate(row_rec.project_id, actor, 'DECISION_REVIEWER') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF row_rec.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE = '23P01';
  END IF;

  IF v_is_reconsider THEN
    v_allowed := row_rec.status IN ('WITHDRAWN', 'REJECTED') AND p_next_status = 'UNDER_REVIEW';
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'INVALID_APPLICATION_TRANSITION' USING ERRCODE = '23P01';
    END IF;
    IF length(v_reason) < 3 THEN
      RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_allowed := CASE row_rec.status
      WHEN 'SUBMITTED' THEN p_next_status IN ('UNDER_REVIEW', 'SHORTLISTED', 'REJECTED')
      WHEN 'UNDER_REVIEW' THEN p_next_status IN ('SHORTLISTED', 'REJECTED')
      WHEN 'SHORTLISTED' THEN p_next_status IN ('INTERVIEWING', 'REJECTED')
      WHEN 'INTERVIEWING' THEN p_next_status = 'REJECTED'
      ELSE false
    END;
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'INVALID_APPLICATION_TRANSITION' USING ERRCODE = '23P01';
    END IF;
  END IF;

  IF p_next_status = 'REJECTED' AND length(v_msg) < 5 THEN
    RAISE EXCEPTION 'RESPECTFUL_MESSAGE_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF v_reason = '' THEN
    v_reason := CASE
      WHEN p_next_status = 'SHORTLISTED' THEN 'QUALIFIED_FOR_REVIEW'
      WHEN p_next_status = 'REJECTED' THEN 'NOT_SELECTED'
      WHEN p_next_status = 'INTERVIEWING' THEN 'INTERVIEW_STAGE'
      ELSE 'MANUAL_REVIEW'
    END;
  END IF;

  UPDATE mf_hiring.application
  SET status = p_next_status,
      respectful_message = v_msg,
      decision_reason = v_reason,
      internal_notes = CASE WHEN row_rec.owner_id = actor THEN coalesce(p_internal_notes, internal_notes) ELSE internal_notes END,
      advisory_suggestion = CASE WHEN row_rec.owner_id = actor THEN coalesce(p_advisory_suggestion, advisory_suggestion) ELSE advisory_suggestion END,
      human_actor_id = actor,
      decided_at = clock_timestamp(),
      version = version + 1,
      updated_at = clock_timestamp()
  WHERE id = p_app_id
  RETURNING * INTO upd_rec;

  INSERT INTO mf_hiring.application_decision_event (
    id, application_id, project_id, applicant_id, actor_id,
    previous_status, decision_status, reason, respectful_message,
    version, is_reconsideration, created_at
  ) VALUES (
    gen_random_uuid(), upd_rec.id, upd_rec.project_id, upd_rec.applicant_id, actor,
    row_rec.status, upd_rec.status, v_reason, v_msg,
    upd_rec.version, v_is_reconsider, clock_timestamp()
  );

  v_meta := jsonb_build_object(
    'applicationId', upd_rec.id,
    'previousStatus', row_rec.status,
    'decision', upd_rec.status,
    'reason', v_reason,
    'actorId', actor,
    'version', upd_rec.version,
    'respectfulMessage', v_msg,
    'reconsideration', v_is_reconsider
  );
  v_title := CASE
    WHEN v_is_reconsider THEN 'Application reopened for reconsideration'
    ELSE left('Application status: ' || upd_rec.status, 160)
  END;
  v_summary := left(coalesce(nullif(v_msg, ''), 'Your application moved to ' || upd_rec.status || '.'), 400);
  v_idem := 'app-decide:' || upd_rec.id::text || ':v' || upd_rec.version::text;

  SELECT in_app, email INTO v_pref_in_app, v_pref_email
  FROM mf_hiring.notification_preference
  WHERE account_id = upd_rec.applicant_id AND event_type = 'APPLICATION_STATUS';

  IF v_pref_in_app IS NOT FALSE THEN
    INSERT INTO mf_hiring.notification_inbox (
      id, recipient_id, event_type, title, summary, resource_ref, idempotency_key, metadata
    ) VALUES (
      gen_random_uuid(), upd_rec.applicant_id, 'APPLICATION_STATUS', v_title, v_summary,
      upd_rec.id::text, v_idem, v_meta
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  IF v_pref_email IS NOT FALSE THEN
    INSERT INTO mf_platform.outbox_event (event_id, event_type, payload, status, attempts)
    VALUES (
      'email:' || v_idem,
      'APPLICATION_STATUS',
      jsonb_build_object(
        'recipientId', upd_rec.applicant_id,
        'subject', v_title,
        'summary', v_summary,
        'resourceRef', upd_rec.id::text,
        'decisionMetadata', v_meta
      ),
      'PENDING',
      0
    ) ON CONFLICT (event_id) DO NOTHING;
  END IF;

  SELECT ap.plan_version, ap.revision INTO v_eff_plan, v_plan_rev
  FROM mf_hiring.application_plan ap
  WHERE ap.application_id = upd_rec.id
  ORDER BY ap.revision DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'id', upd_rec.id,
    'opportunity_id', upd_rec.opportunity_id,
    'project_id', upd_rec.project_id,
    'owner_id', upd_rec.owner_id,
    'applicant_id', upd_rec.applicant_id,
    'cover_note', upd_rec.cover_note,
    'qualifying_basis', upd_rec.qualifying_basis,
    'contact_consent_email', upd_rec.contact_consent_email,
    'contact_consent_phone', upd_rec.contact_consent_phone,
    'status', upd_rec.status,
    'respectful_message', upd_rec.respectful_message,
    'decision_reason', upd_rec.decision_reason,
    'human_actor_id', upd_rec.human_actor_id,
    'internal_notes', CASE WHEN upd_rec.owner_id = actor THEN upd_rec.internal_notes ELSE NULL END,
    'advisory_suggestion', CASE WHEN upd_rec.owner_id = actor THEN upd_rec.advisory_suggestion ELSE NULL END,
    'can_decide', true,
    'effective_plan_version', v_eff_plan,
    'plan_agreement_revision', v_plan_rev,
    'version', upd_rec.version,
    'submitted_at', upd_rec.submitted_at,
    'decided_at', upd_rec.decided_at,
    'updated_at', upd_rec.updated_at
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.decide_application(uuid, text, integer, text, text, text, text, boolean) FROM PUBLIC;

-- Backwards-compatible 6-arg wrapper delegating to 8-arg decide_application (preserves mf_processor denial check).
CREATE OR REPLACE FUNCTION mf_hiring.decide_application(
  p_app_id uuid,
  p_next_status text,
  p_expected_version integer,
  p_respectful_message text,
  p_internal_notes text,
  p_advisory_suggestion text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  RETURN mf_hiring.decide_application(
    p_app_id, p_next_status, p_expected_version,
    p_respectful_message, p_internal_notes, p_advisory_suggestion,
    NULL, false
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.decide_application(uuid, text, integer, text, text, text) FROM PUBLIC;

-- 9. Refresh list_my_applications to enforce scoped data_sharing_consent, DECISION_REVIEWER,
-- decision_reason, effective_plan_version, plan_agreement_revision, and viewer-scoped consent_grants.
CREATE OR REPLACE FUNCTION mf_hiring.list_my_applications(bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid;
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database()) OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN
    RAISE EXCEPTION 'SESSION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', app.id,
        'opportunity_id', app.opportunity_id,
        'opportunity_title', o.title,
        'project_id', app.project_id,
        'project_title', p.title,
        'owner_id', app.owner_id,
        'applicant_id', app.applicant_id,
        'applicant_stage_name', prof.stage_name,
        'applicant_email', CASE
          WHEN (
            (app.owner_id = actor AND app.contact_consent_email)
            OR mf_hiring.is_active_delegate(app.project_id, actor, NULL)
          ) AND (
            mf_hiring.has_active_data_consent(app.id, actor, app.project_id, 'HIRING_REVIEW', 'EMAIL')
            OR mf_hiring.has_active_data_consent(app.id, actor, app.project_id, 'INTERVIEW_COORDINATION', 'EMAIL')
            OR (
              mf_hiring.has_active_data_consent(app.id, actor, app.project_id, 'OFFER_PREPARATION', 'EMAIL')
              AND EXISTS (
                SELECT FROM mf_engagements.offer ofr
                WHERE ofr.application_id = app.id
                  AND ofr.status IN ('DRAFT', 'ISSUED', 'ACCEPTED')
              )
            )
          ) THEN acc.email_normalized
          ELSE NULL
        END,
        'has_active_offer', EXISTS (
          SELECT FROM mf_engagements.offer ofr
          WHERE ofr.application_id = app.id
            AND ofr.status IN ('DRAFT', 'ISSUED', 'ACCEPTED')
        ),
        'cover_note', app.cover_note,
        'qualifying_basis', app.qualifying_basis,
        'contact_consent_email', app.contact_consent_email,
        'contact_consent_phone', app.contact_consent_phone,
        'status', app.status,
        'respectful_message', app.respectful_message,
        'decision_reason', app.decision_reason,
        'human_actor_id', app.human_actor_id,
        'internal_notes', CASE WHEN app.owner_id = actor THEN app.internal_notes ELSE NULL END,
        'advisory_suggestion', CASE WHEN app.owner_id = actor THEN app.advisory_suggestion ELSE NULL END,
        'can_coordinate', app.owner_id = actor OR mf_hiring.is_active_delegate(app.project_id, actor, 'COORDINATOR'),
        'can_message_delegate', mf_hiring.is_active_delegate(app.project_id, actor, 'INBOX_RESPONDER'),
        'can_decide', app.owner_id = actor OR mf_hiring.is_active_delegate(app.project_id, actor, 'DECISION_REVIEWER'),
        'effective_plan_version', plan.plan_version,
        'plan_agreement_revision', plan.revision,
        'server_now_ms', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
        'consent_grants', coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', c.id,
              'recipientId', c.recipient_id,
              'projectId', c.project_id,
              'purpose', c.purpose,
              'category', c.category,
              'startsAt', floor(extract(epoch from c.starts_at) * 1000)::bigint,
              'expiresAt', floor(extract(epoch from c.expires_at) * 1000)::bigint,
              'revokedAt', CASE WHEN c.revoked_at IS NOT NULL THEN floor(extract(epoch from c.revoked_at) * 1000)::bigint ELSE NULL END,
              'revocationReason', c.revocation_reason
            )
            ORDER BY c.created_at DESC
          )
          FROM mf_hiring.data_sharing_consent c
          WHERE c.application_id = app.id
            AND (app.applicant_id = actor OR c.recipient_id = actor)
        ), '[]'::jsonb),
        'version', app.version,
        'submitted_at', app.submitted_at,
        'decided_at', app.decided_at,
        'updated_at', app.updated_at
      )
      ORDER BY app.updated_at DESC
    )
    FROM (
      SELECT * FROM mf_hiring.application a
      WHERE a.applicant_id = actor
         OR a.owner_id = actor
         OR mf_hiring.is_active_delegate(a.project_id, actor, NULL)
      ORDER BY a.updated_at DESC
      LIMIT 100
    ) app
    JOIN mf_opportunities.opportunity o ON o.id = app.opportunity_id
    JOIN mf_opportunities.project p ON p.id = app.project_id
    LEFT JOIN mf_profile.person_profile prof ON prof.account_id = app.applicant_id
    LEFT JOIN mf_identity.account acc ON acc.id = app.applicant_id
    LEFT JOIN LATERAL (
      SELECT ap.plan_version, ap.revision
      FROM mf_hiring.application_plan ap
      WHERE ap.application_id = app.id
      ORDER BY ap.revision DESC
      LIMIT 1
    ) plan ON true
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.list_my_applications(bytea) FROM PUBLIC;

-- 10. J13 interview overlap hardening: prevent overlapping interviews for BOTH the same interviewer
-- (coordinator_id) AND the same candidate (applicant_id) across applications/projects, with sorted
-- advisory lock ordering to prevent deadlocks.
CREATE OR REPLACE FUNCTION mf_hiring.guard_interview_overlap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_k1 text;
  v_k2 text;
BEGIN
  IF NEW.scheduled_at IS NOT NULL AND NEW.status IN ('PLANNED', 'SCHEDULED') THEN
    v_k1 := 'c:' || NEW.coordinator_id::text;
    v_k2 := 'a:' || NEW.applicant_id::text;
    IF v_k1 <= v_k2 THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k1, 88088));
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k2, 88088));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k2, 88088));
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k1, 88088));
    END IF;
    IF EXISTS (
      SELECT FROM mf_hiring.interview_round r
      WHERE (r.coordinator_id = NEW.coordinator_id OR r.applicant_id = NEW.applicant_id)
        AND r.id <> NEW.id
        AND r.scheduled_at IS NOT NULL
        AND r.status IN ('PLANNED', 'SCHEDULED')
        AND tstzrange(r.scheduled_at, r.scheduled_at + make_interval(mins => r.duration_minutes), '[)')
         && tstzrange(NEW.scheduled_at, NEW.scheduled_at + make_interval(mins => NEW.duration_minutes), '[)')
    ) THEN
      RAISE EXCEPTION 'INTERVIEW_SLOT_CONFLICT' USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_interview_overlap() FROM PUBLIC;

-- 11. J13 lifecycle hygiene: cancelling open PLANNED/SCHEDULED interview rounds automatically when an
-- application transitions to WITHDRAWN or REJECTED frees both interviewer and candidate slots and
-- preserves an immutable interview_plan_revision audit entry.
CREATE OR REPLACE FUNCTION mf_hiring.cancel_open_interviews_on_close()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  r mf_hiring.interview_round%ROWTYPE;
  v_next_ver integer;
BEGIN
  IF NEW.status IN ('WITHDRAWN', 'REJECTED') AND OLD.status IS DISTINCT FROM NEW.status THEN
    FOR r IN
      SELECT * FROM mf_hiring.interview_round
      WHERE application_id = NEW.id AND status IN ('PLANNED', 'SCHEDULED')
      ORDER BY round_number
      FOR UPDATE
    LOOP
      UPDATE mf_hiring.interview_round
      SET status = 'CANCELLED',
          plan_version = plan_version + 1,
          updated_at = clock_timestamp()
      WHERE id = r.id
      RETURNING plan_version INTO v_next_ver;

      INSERT INTO mf_hiring.interview_plan_revision (
        id, application_id, round_id, version, coordinator_id, snapshot
      ) VALUES (
        gen_random_uuid(), r.application_id, r.id, v_next_ver,
        coalesce(v_actor, r.coordinator_id),
        jsonb_build_object(
          'roundNumber', r.round_number,
          'title', r.title,
          'interviewerLabel', r.interviewer_label,
          'scheduledAt', r.scheduled_at,
          'durationMinutes', r.duration_minutes,
          'timezone', r.timezone,
          'meetingUrl', r.meeting_url,
          'status', 'CANCELLED',
          'actedBy', coalesce(v_actor, r.coordinator_id),
          'reason', 'APPLICATION_' || NEW.status,
          'effectivePlanVersion', r.effective_plan_version,
          'planAgreementRevision', r.plan_agreement_revision
        )
      );
    END LOOP;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.cancel_open_interviews_on_close() FROM PUBLIC;

DROP TRIGGER IF EXISTS application_close_cancel_interviews ON mf_hiring.application;
CREATE TRIGGER application_close_cancel_interviews
  AFTER UPDATE OF status ON mf_hiring.application
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.cancel_open_interviews_on_close();

-- 12. Least-privilege grants for mf_auth (mf_processor remains strictly excluded from hiring decisions!).
DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT SELECT (decision_reason) ON TABLE mf_hiring.application TO mf_auth;
    GRANT SELECT ON TABLE mf_hiring.application_decision_event TO mf_auth;
    GRANT SELECT, INSERT, UPDATE(revoked_at, revoked_by, revocation_reason) ON TABLE mf_hiring.data_sharing_consent TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_hiring.can_decide_application(uuid, uuid),
      mf_hiring.has_active_data_consent(uuid, uuid, uuid, text, text),
      mf_hiring.get_application_decision_summary(uuid),
      mf_hiring.decide_application(uuid, text, integer, text, text, text, text, boolean)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (68)
ON CONFLICT (version) DO NOTHING;
-- [outer txn managed by upgrade runner] COMMIT;
-- >>> END 0068_j13_hiring_decisions_consent.sql <<<

-- >>> BEGIN 0069_j14_offer_acceptance_capacity.sql (source SHA-256 prefix: 5093248B) <<<
-- [outer txn managed by upgrade runner] BEGIN;
DO $guard$
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database())
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 68) THEN
    RAISE EXCEPTION 'Synthetic schema v68 required for J14 offer acceptance/capacity fixes';
  END IF;
END
$guard$;

-- ============================================================================
-- J14 (MF-092 / MF-093 / MF-015):
-- 1. Align lock ordering in upsert_offer_draft (offer -> application) with
--    issue_offer and accept_offer, and validate/normalize terms_hash.
-- 2. Enforce current proof (application status, project verification,
--    provisional craft-scoped assessment, ordinary portfolio/assessment basis,
--    verified unexpired government ID), READY Studio Vault (FOR SHARE),
--    unexpired offer deadline, normalized/bounded idempotency key (<=128 chars),
--    exact termsHash + If-Match version, and atomic vacancy capacity inside
--    mf_engagements.accept_offer.
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_engagements.upsert_offer_draft(
  p_bearer bytea,
  p_application uuid,
  p_offer uuid,
  p_expected_version integer,
  p_engagement_type text,
  p_pay_status text,
  p_currency text,
  p_amount numeric,
  p_pay_basis text,
  p_compensation_period text,
  p_duties text,
  p_terms_text text,
  p_terms_hash text,
  p_local_deadline text,
  p_deadline_timezone text,
  p_deadline_utc timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_app mf_hiring.application;
  v_opp mf_opportunities.opportunity;
  v_offer mf_engagements.offer;
  v_ver mf_engagements.offer_version;
  v_offer_id uuid;
  v_next_ver integer;
  v_terms_hash text := lower(btrim(coalesce(p_terms_hash, '')));
BEGIN
  IF v_terms_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_TERMS_HASH' USING ERRCODE = '22023';
  END IF;

  IF p_offer IS NULL THEN
    SELECT * INTO v_app FROM mf_hiring.application WHERE id = p_application FOR UPDATE;
    IF v_app.id IS NULL THEN
      RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    IF v_app.owner_id <> actor THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_app.status NOT IN ('SHORTLISTED', 'INTERVIEWING') THEN
      RAISE EXCEPTION 'APPLICATION_NOT_SELECTED' USING ERRCODE = '23P01';
    END IF;
    SELECT * INTO v_opp FROM mf_opportunities.opportunity WHERE id = v_app.opportunity_id;
    SELECT * INTO v_offer FROM mf_engagements.offer
    WHERE application_id = p_application AND status IN ('DRAFT', 'ISSUED', 'ACCEPTED') LIMIT 1;
    IF v_offer.id IS NOT NULL THEN
      RAISE EXCEPTION 'OFFER_ALREADY_EXISTS' USING ERRCODE = '23P01';
    END IF;
    v_offer_id := gen_random_uuid();
    INSERT INTO mf_engagements.offer(
      id, application_id, opportunity_id, project_id, owner_id, candidate_id,
      department, role_title,
      advertised_pay_status, advertised_currency, advertised_min, advertised_max, advertised_pay_basis,
      status, version
    ) VALUES (
      v_offer_id, v_app.id, v_opp.id, v_opp.project_id, v_app.owner_id, v_app.applicant_id,
      v_opp.department, v_opp.title,
      v_opp.pay_status, v_opp.currency, v_opp.amount_min, v_opp.amount_max, v_opp.pay_basis,
      'DRAFT', 1
    ) RETURNING * INTO v_offer;
    v_next_ver := 1;
  ELSE
    -- Deterministic lock order matching issue_offer & accept_offer: offer -> application.
    SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer FOR UPDATE;
    IF v_offer.id IS NULL OR v_offer.owner_id <> actor OR v_offer.application_id <> p_application THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_offer.status IN ('ACCEPTED', 'CANCELLED', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'OFFER_STATE_CONFLICT' USING ERRCODE = '23P01';
    END IF;
    IF p_expected_version IS NULL OR v_offer.version <> p_expected_version THEN
      RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
    END IF;
    SELECT * INTO v_app FROM mf_hiring.application WHERE id = v_offer.application_id FOR SHARE;
    IF v_app.id IS NULL THEN
      RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    IF v_app.status NOT IN ('SHORTLISTED', 'INTERVIEWING') THEN
      RAISE EXCEPTION 'APPLICATION_NOT_SELECTED' USING ERRCODE = '23P01';
    END IF;
    v_offer_id := v_offer.id;
    SELECT coalesce(max(version_number), 0) + 1 INTO v_next_ver
    FROM mf_engagements.offer_version WHERE offer_id = v_offer_id;
  END IF;

  INSERT INTO mf_engagements.offer_version(
    id, offer_id, version_number, engagement_type,
    negotiated_pay_status, negotiated_currency, negotiated_amount, negotiated_pay_basis,
    compensation_period, duties_summary, terms_text, terms_hash,
    local_deadline, deadline_timezone, deadline_utc, created_by
  ) VALUES (
    gen_random_uuid(), v_offer_id, v_next_ver, p_engagement_type,
    p_pay_status, p_currency, p_amount, p_pay_basis,
    p_compensation_period, btrim(p_duties), btrim(p_terms_text), v_terms_hash,
    p_local_deadline, p_deadline_timezone, p_deadline_utc, actor
  ) RETURNING * INTO v_ver;

  UPDATE mf_engagements.offer
  SET active_version_id = v_ver.id,
      status = 'DRAFT',
      version = CASE WHEN p_offer IS NULL THEN 1 ELSE version + 1 END,
      updated_at = clock_timestamp()
  WHERE id = v_offer_id
  RETURNING * INTO v_offer;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
    'offer.draft_saved', 'ALLOW', 'offer=' || v_offer.id::text || ' v=' || v_offer.version::text);

  RETURN jsonb_build_object('offer', to_jsonb(v_offer), 'activeVersion', to_jsonb(v_ver));
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.upsert_offer_draft(bytea, uuid, uuid, integer, text, text, text, numeric, text, text, text, text, text, text, text, timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.accept_offer(
  p_bearer bytea, p_offer uuid, p_expected_version integer,
  p_terms_hash text, p_idem_key text, p_request_digest text, p_auth_method text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_route text := 'POST /offers/' || p_offer::text || '/accept';
  v_idem_key text := btrim(coalesce(p_idem_key, ''));
  v_terms_hash text := lower(btrim(coalesce(p_terms_hash, '')));
  v_auth_method text := upper(btrim(coalesce(p_auth_method, '')));
  v_idem mf_platform.idempotency_key;
  v_offer mf_engagements.offer;
  v_app mf_hiring.application;
  v_opp_craft_id text;
  v_proj mf_opportunities.project;
  v_ver mf_engagements.offer_version;
  v_cap mf_engagements.vacancy_capacity;
  v_vault_id uuid;
  v_vault_status text;
  v_accept mf_engagements.offer_acceptance;
  v_eng mf_engagements.engagement;
  v_result jsonb;
  v_event_id text;
  v_has_valid_basis boolean := false;
BEGIN
  IF v_idem_key = '' THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF length(v_idem_key) > 128 OR v_idem_key ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY' USING ERRCODE = '22023';
  END IF;
  IF v_auth_method NOT IN ('SESSION', 'MFA_TOTP', 'PASSKEY', 'OIDC_STEP_UP') THEN
    v_auth_method := 'SESSION';
  END IF;
  IF v_terms_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_TERMS_HASH' USING ERRCODE = '22023';
  END IF;

  -- Check persisted idempotency replay FIRST (MF-015 / MF-093 / MASTER.md:94).
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text || '::' || v_route || '::' || v_idem_key, 99093));
  SELECT * INTO v_idem FROM mf_platform.idempotency_key
  WHERE actor_id = actor::text AND route = v_route AND idempotency_key = v_idem_key;
  IF v_idem.idempotency_key IS NOT NULL THEN
    IF v_idem.request_digest <> p_request_digest THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY' USING ERRCODE = '23P01';
    END IF;
    RETURN v_idem.response_body || jsonb_build_object('replayed', true);
  END IF;

  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer;
  IF v_offer.id IS NULL OR v_offer.candidate_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Deterministic lock ordering matching issue_offer:
  -- vacancy_capacity -> offer -> application -> project/opportunity -> qualifications/portfolio -> studio_vault.
  SELECT * INTO v_cap FROM mf_engagements.vacancy_capacity WHERE opportunity_id = v_offer.opportunity_id FOR UPDATE;
  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer FOR UPDATE;
  SELECT * INTO v_app FROM mf_hiring.application WHERE id = v_offer.application_id FOR SHARE;
  SELECT craft_id INTO v_opp_craft_id FROM mf_opportunities.opportunity WHERE id = v_offer.opportunity_id FOR SHARE;
  SELECT * INTO v_proj FROM mf_opportunities.project WHERE id = v_offer.project_id FOR SHARE;

  IF v_offer.status <> 'ISSUED' THEN
    RAISE EXCEPTION 'OFFER_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  IF p_expected_version IS NULL OR v_offer.version <> p_expected_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
  END IF;
  SELECT * INTO v_ver FROM mf_engagements.offer_version WHERE id = v_offer.active_version_id;
  IF v_ver.id IS NULL OR v_ver.terms_hash <> v_terms_hash THEN
    RAISE EXCEPTION 'TERMS_HASH_MISMATCH' USING ERRCODE = '23P01';
  END IF;

  -- Recheck application was not rejected or withdrawn after offer issue.
  IF v_app.id IS NULL OR v_app.status NOT IN ('SHORTLISTED', 'INTERVIEWING') THEN
    RAISE EXCEPTION 'APPLICATION_NOT_SELECTED' USING ERRCODE = '23P01';
  END IF;

  -- Recheck project/publisher verification still current at acceptance time.
  IF v_proj.id IS NULL OR NOT (v_proj.publisher_verified AND v_proj.photo_id_live_match AND v_proj.evidence_status = 'APPROVED') THEN
    RAISE EXCEPTION 'PROJECT_VERIFICATION_REVOKED' USING ERRCODE = '23P01';
  END IF;

  -- Recheck provisional resolution / ordinary qualifying basis (FOR SHARE to serialize against revocation).
  IF v_app.qualifying_basis = 'PROVISIONAL_PENDING_REVIEW' THEN
    PERFORM 1 FROM mf_hiring.qualification q
    WHERE q.account_id = actor
      AND q.kind = 'ASSESSMENT'
      AND q.status = 'VERIFIED'
      AND (q.craft_id = v_opp_craft_id OR q.craft_id IS NULL)
      AND (q.valid_until IS NULL OR q.valid_until > clock_timestamp())
    ORDER BY q.id
    LIMIT 1
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PROVISIONAL_CANDIDATE_UNRESOLVED' USING ERRCODE = '23P01';
    END IF;
  ELSIF v_app.evidence_id IS NOT NULL THEN
    PERFORM 1 FROM mf_profile.portfolio_item pi
    WHERE pi.account_id = actor
      AND pi.rights_declared
      AND pi.preview_allowed
      AND pi.scan_status <> 'FLAGGED'
      AND (
        (pi.reel_url IS NULL AND pi.scan_status = 'CLEAN')
        OR (pi.reel_url IS NOT NULL AND pi.reference_status = 'APPROVED')
      )
    ORDER BY pi.id
    LIMIT 1
    FOR SHARE;
    IF FOUND THEN
      v_has_valid_basis := true;
    ELSE
      PERFORM 1 FROM mf_hiring.qualification q
      WHERE q.account_id = actor
        AND q.kind = 'ASSESSMENT'
        AND q.status = 'VERIFIED'
        AND (q.craft_id = v_opp_craft_id OR q.craft_id IS NULL)
        AND (q.valid_until IS NULL OR q.valid_until > clock_timestamp())
      ORDER BY q.id
      LIMIT 1
      FOR SHARE;
      IF FOUND THEN
        v_has_valid_basis := true;
      END IF;
    END IF;
    IF NOT v_has_valid_basis THEN
      RAISE EXCEPTION 'CANDIDATE_ELIGIBILITY_REVOKED' USING ERRCODE = '23P01';
    END IF;
  END IF;

  -- Recheck verified government identity still valid at acceptance time (FOR SHARE).
  PERFORM 1 FROM mf_hiring.qualification q
  WHERE q.account_id = actor
    AND q.kind = 'IDENTITY'
    AND q.status = 'VERIFIED'
    AND q.valid_until > clock_timestamp()
  ORDER BY q.id
  LIMIT 1
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CANDIDATE_ID_REVOKED_OR_EXPIRED' USING ERRCODE = '23P01';
  END IF;

  -- Lock Studio Vault FOR SHARE so concurrent suspend/demote serializes cleanly.
  SELECT id, status INTO v_vault_id, v_vault_status
  FROM mf_vault.studio_vault
  WHERE project_id = v_offer.project_id
  FOR SHARE;
  IF v_vault_id IS NULL OR v_vault_status <> 'READY' THEN
    RAISE EXCEPTION 'VAULT_NOT_READY' USING ERRCODE = '23P01';
  END IF;

  -- Refuse accepting an offer whose onboarding deadline is missing or already expired.
  IF v_ver.deadline_utc IS NULL OR NOT isfinite(v_ver.deadline_utc) OR v_ver.deadline_utc <= clock_timestamp() THEN
    RAISE EXCEPTION 'OFFER_DEADLINE_EXPIRED' USING ERRCODE = '23P01';
  END IF;

  IF v_cap.opportunity_id IS NULL OR v_cap.filled_count >= v_cap.total_headcount THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
      'offer.accept', 'DENY', 'VACANCY_FILLED');
    RAISE EXCEPTION 'VACANCY_FILLED' USING ERRCODE = '23P01';
  END IF;

  -- Consume exactly one slot atomically.
  UPDATE mf_engagements.vacancy_capacity
  SET filled_count = filled_count + 1, version = version + 1, updated_at = clock_timestamp()
  WHERE opportunity_id = v_offer.opportunity_id;

  INSERT INTO mf_engagements.offer_acceptance(
    id, offer_id, offer_version_id, candidate_id, terms_hash,
    accepted_offer_version, idempotency_key, auth_method, signature_provider
  ) VALUES (
    gen_random_uuid(), v_offer.id, v_ver.id, actor, v_ver.terms_hash,
    v_offer.version, v_idem_key, v_auth_method, 'MANFUND_INTERNAL'
  ) RETURNING * INTO v_accept;

  -- Creates PENDING_ONBOARDING outside Studio Vault — ZERO file/folder/vault grant occurs here!
  INSERT INTO mf_engagements.engagement(
    id, offer_acceptance_id, offer_id, application_id, opportunity_id, project_id, vault_id,
    owner_id, candidate_id, department, role_title,
    state, current_step, deadline_local, deadline_timezone, deadline_utc
  ) VALUES (
    gen_random_uuid(), v_accept.id, v_offer.id, v_offer.application_id, v_offer.opportunity_id, v_offer.project_id, v_vault_id,
    v_offer.owner_id, actor, v_offer.department, v_offer.role_title,
    'PENDING_ONBOARDING', 0, v_ver.local_deadline, v_ver.deadline_timezone, v_ver.deadline_utc
  ) RETURNING * INTO v_eng;

  UPDATE mf_engagements.offer
  SET status = 'ACCEPTED', accepted_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
  WHERE id = v_offer.id;

  v_event_id := 'offer.accepted:' || v_accept.id::text;
  INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
  VALUES (v_event_id, 'OfferAccepted.v1', jsonb_build_object(
    'offerId', v_offer.id, 'engagementId', v_eng.id, 'projectId', v_offer.project_id,
    'candidateId', actor, 'termsHash', v_ver.terms_hash
  )) ON CONFLICT (event_id) DO NOTHING;

  PERFORM mf_hiring.enqueue_notification(v_offer.owner_id, 'INTERVIEW_SCHEDULED',
    'Offer accepted for ' || left(v_offer.role_title, 80),
    'Onboarding is pending (Step 1 of 8). No Studio Vault file access has been granted yet.',
    v_eng.id::text, 'notif:' || v_event_id);

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
    'offer.accept', 'ALLOW', 'engagement=' || v_eng.id::text || ' zero_vault_grant=true');

  v_result := jsonb_build_object(
    'acceptanceId', v_accept.id,
    'engagementId', v_eng.id,
    'state', v_eng.state,
    'nextStep', 1,
    'termsHash', v_ver.terms_hash,
    'replayed', false
  );

  INSERT INTO mf_platform.idempotency_key(actor_id, route, idempotency_key, request_digest, response_status, response_body)
  VALUES (actor::text, v_route, v_idem_key, p_request_digest, 201, v_result);

  RETURN v_result;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.accept_offer(bytea, uuid, integer, text, text, text, text) FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (69)
ON CONFLICT (version) DO NOTHING;
-- [outer txn managed by upgrade runner] COMMIT;
-- >>> END 0069_j14_offer_acceptance_capacity.sql <<<

-- >>> BEGIN 0070_j15_eight_step_state_machine.sql (source SHA-256 prefix: D90A23E0) <<<
-- [outer txn managed by upgrade runner] BEGIN;
DO $guard$
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database())
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 69) THEN
    RAISE EXCEPTION 'Synthetic schema v69 required for J15 eight-step state machine fixes';
  END IF;
END
$guard$;

-- ============================================================================
-- J15 (P0 — Eight-step state machine):
-- 1. Block mf_hiring.decide_application from transitioning an application
--    after an offer has been ACCEPTED or an engagement case already exists.
-- 2. Harden mf_engagements.authorize_member_role: require active onboarding
--    state (PENDING_ONBOARDING|MEMBER_READY), reject blank scopes, and refuse
--    CONFIDENTIAL tier unless Step 5 recorded CONFIDENTIAL_READY proof.
-- 3. Harden mf_engagements.advance_onboarding_step: restrict DECLINED_PENDING
--    to Step 4 and GAP_RECORDED to Step 5; require lockdownVerified=true for
--    CONFIDENTIAL_READY; hold Step 5 on GAP_PENDING without faking completion;
--    require unrevoked project/member-matched role grant at Steps 6, 7 & 8;
--    require CONFIDENTIAL_READY + CONFIDENTIAL role grant when
--    confidential_required=true; verify Step 7 projectId shell matches
--    engagement.project_id; return allowedDecisions on deadline expiry.
-- 4. Harden mf_engagements.decide_deadline: validate decision enum, require
--    finite future deadline + non-empty local deadline + pg_timezone_names
--    entry on EXTEND_DEADLINE; revoke active member roles & preview tokens on
--    CLOSE_ONBOARDING while keeping accepted offer history intact (zero
--    automatic cancellation).
-- 5. Harden mf_engagements.get_role_dashboard: require an active unrevoked
--    project_member_role for non-owners (blocks pre-Step-6 & post-revocation).
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_hiring.decide_application(
  p_app_id uuid,
  p_next_status text,
  p_expected_version integer,
  p_respectful_message text,
  p_internal_notes text,
  p_advisory_suggestion text,
  p_reason text,
  p_reconsider boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  row_rec mf_hiring.application%ROWTYPE;
  upd_rec mf_hiring.application%ROWTYPE;
  v_reason text := left(btrim(coalesce(p_reason, '')), 240);
  v_msg text := left(btrim(coalesce(p_respectful_message, '')), 1000);
  v_is_reconsider boolean := coalesce(p_reconsider, false);
  v_allowed boolean := false;
  v_pref_in_app boolean;
  v_pref_email boolean;
  v_meta jsonb;
  v_eff_plan integer;
  v_plan_rev integer;
  v_title text;
  v_summary text;
  v_idem text;
BEGIN
  IF (pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database()) OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO row_rec FROM mf_hiring.application WHERE id = p_app_id FOR UPDATE;
  IF row_rec.id IS NULL THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  IF row_rec.owner_id <> actor AND NOT mf_hiring.is_active_delegate(row_rec.project_id, actor, 'DECISION_REVIEWER') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF row_rec.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE = '23P01';
  END IF;

  -- J15 cross-stage guard: once an offer is ACCEPTED or an engagement case exists,
  -- application decisions cannot retroactively reject/reopen the application.
  IF EXISTS (
    SELECT 1 FROM mf_engagements.offer o
    WHERE o.application_id = p_app_id AND o.status = 'ACCEPTED'
  ) OR EXISTS (
    SELECT 1 FROM mf_engagements.engagement e
    WHERE e.application_id = p_app_id
  ) THEN
    RAISE EXCEPTION 'APPLICATION_OFFER_ACCEPTED' USING ERRCODE = '23P01';
  END IF;

  IF v_is_reconsider THEN
    v_allowed := row_rec.status IN ('WITHDRAWN', 'REJECTED') AND p_next_status = 'UNDER_REVIEW';
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'INVALID_APPLICATION_TRANSITION' USING ERRCODE = '23P01';
    END IF;
    IF length(v_reason) < 3 THEN
      RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_allowed := CASE row_rec.status
      WHEN 'SUBMITTED' THEN p_next_status IN ('UNDER_REVIEW', 'SHORTLISTED', 'REJECTED')
      WHEN 'UNDER_REVIEW' THEN p_next_status IN ('SHORTLISTED', 'REJECTED')
      WHEN 'SHORTLISTED' THEN p_next_status IN ('INTERVIEWING', 'REJECTED')
      WHEN 'INTERVIEWING' THEN p_next_status = 'REJECTED'
      ELSE false
    END;
    IF NOT v_allowed THEN
      RAISE EXCEPTION 'INVALID_APPLICATION_TRANSITION' USING ERRCODE = '23P01';
    END IF;
  END IF;

  IF p_next_status = 'REJECTED' AND length(v_msg) < 5 THEN
    RAISE EXCEPTION 'RESPECTFUL_MESSAGE_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF v_reason = '' THEN
    v_reason := CASE
      WHEN p_next_status = 'SHORTLISTED' THEN 'QUALIFIED_FOR_REVIEW'
      WHEN p_next_status = 'REJECTED' THEN 'NOT_SELECTED'
      WHEN p_next_status = 'INTERVIEWING' THEN 'INTERVIEW_STAGE'
      ELSE 'MANUAL_REVIEW'
    END;
  END IF;

  UPDATE mf_hiring.application
  SET status = p_next_status,
      respectful_message = v_msg,
      decision_reason = v_reason,
      internal_notes = CASE WHEN row_rec.owner_id = actor THEN coalesce(p_internal_notes, internal_notes) ELSE internal_notes END,
      advisory_suggestion = CASE WHEN row_rec.owner_id = actor THEN coalesce(p_advisory_suggestion, advisory_suggestion) ELSE advisory_suggestion END,
      human_actor_id = actor,
      decided_at = clock_timestamp(),
      version = version + 1,
      updated_at = clock_timestamp()
  WHERE id = p_app_id
  RETURNING * INTO upd_rec;

  INSERT INTO mf_hiring.application_decision_event (
    id, application_id, project_id, applicant_id, actor_id,
    previous_status, decision_status, reason, respectful_message,
    version, is_reconsideration, created_at
  ) VALUES (
    gen_random_uuid(), upd_rec.id, upd_rec.project_id, upd_rec.applicant_id, actor,
    row_rec.status, upd_rec.status, v_reason, v_msg,
    upd_rec.version, v_is_reconsider, clock_timestamp()
  );

  v_meta := jsonb_build_object(
    'applicationId', upd_rec.id,
    'previousStatus', row_rec.status,
    'decision', upd_rec.status,
    'reason', v_reason,
    'actorId', actor,
    'version', upd_rec.version,
    'respectfulMessage', v_msg,
    'reconsideration', v_is_reconsider
  );
  v_title := CASE
    WHEN v_is_reconsider THEN 'Application reopened for reconsideration'
    ELSE left('Application status: ' || upd_rec.status, 160)
  END;
  v_summary := left(coalesce(nullif(v_msg, ''), 'Your application moved to ' || upd_rec.status || '.'), 400);
  v_idem := 'app-decide:' || upd_rec.id::text || ':v' || upd_rec.version::text;

  SELECT in_app, email INTO v_pref_in_app, v_pref_email
  FROM mf_hiring.notification_preference
  WHERE account_id = upd_rec.applicant_id AND event_type = 'APPLICATION_STATUS';

  IF v_pref_in_app IS NOT FALSE THEN
    INSERT INTO mf_hiring.notification_inbox (
      id, recipient_id, event_type, title, summary, resource_ref, idempotency_key, metadata
    ) VALUES (
      gen_random_uuid(), upd_rec.applicant_id, 'APPLICATION_STATUS', v_title, v_summary,
      upd_rec.id::text, v_idem, v_meta
    ) ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  IF v_pref_email IS NOT FALSE THEN
    INSERT INTO mf_platform.outbox_event (event_id, event_type, payload, status, attempts)
    VALUES (
      'email:' || v_idem,
      'APPLICATION_STATUS',
      jsonb_build_object(
        'recipientId', upd_rec.applicant_id,
        'subject', v_title,
        'summary', v_summary,
        'resourceRef', upd_rec.id::text,
        'decisionMetadata', v_meta
      ),
      'PENDING',
      0
    ) ON CONFLICT (event_id) DO NOTHING;
  END IF;

  SELECT ap.plan_version, ap.revision INTO v_eff_plan, v_plan_rev
  FROM mf_hiring.application_plan ap
  WHERE ap.application_id = upd_rec.id
  ORDER BY ap.revision DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'id', upd_rec.id,
    'opportunity_id', upd_rec.opportunity_id,
    'project_id', upd_rec.project_id,
    'owner_id', upd_rec.owner_id,
    'applicant_id', upd_rec.applicant_id,
    'cover_note', upd_rec.cover_note,
    'qualifying_basis', upd_rec.qualifying_basis,
    'contact_consent_email', upd_rec.contact_consent_email,
    'contact_consent_phone', upd_rec.contact_consent_phone,
    'status', upd_rec.status,
    'respectful_message', upd_rec.respectful_message,
    'decision_reason', upd_rec.decision_reason,
    'human_actor_id', upd_rec.human_actor_id,
    'internal_notes', CASE WHEN upd_rec.owner_id = actor THEN upd_rec.internal_notes ELSE NULL END,
    'advisory_suggestion', CASE WHEN upd_rec.owner_id = actor THEN upd_rec.advisory_suggestion ELSE NULL END,
    'can_decide', true,
    'effective_plan_version', v_eff_plan,
    'plan_agreement_revision', v_plan_rev,
    'version', upd_rec.version,
    'submitted_at', upd_rec.submitted_at,
    'decided_at', upd_rec.decided_at,
    'updated_at', upd_rec.updated_at
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.decide_application(uuid, text, integer, text, text, text, text, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.authorize_member_role(
  p_bearer bytea, p_engagement uuid, p_access_tier text, p_scopes text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_eng mf_engagements.engagement;
  v_role mf_engagements.project_member_role;
BEGIN
  SELECT * INTO v_eng FROM mf_engagements.engagement WHERE id = p_engagement FOR UPDATE;
  IF v_eng.id IS NULL OR v_eng.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_eng.state NOT IN ('PENDING_ONBOARDING', 'MEMBER_READY') THEN
    RAISE EXCEPTION 'ENGAGEMENT_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  IF v_eng.current_step < 5 THEN
    RAISE EXCEPTION 'STEP5_REQUIRED_BEFORE_ROLE_GRANT' USING ERRCODE = '23P01';
  END IF;
  IF p_access_tier NOT IN ('ROUTINE', 'CONFIDENTIAL')
     OR p_scopes IS NULL
     OR cardinality(p_scopes) = 0
     OR EXISTS (SELECT 1 FROM unnest(p_scopes) AS s WHERE nullif(btrim(s), '') IS NULL) THEN
    RAISE EXCEPTION 'INVALID_ROLE_SCOPE' USING ERRCODE = '22023';
  END IF;
  IF p_access_tier = 'CONFIDENTIAL' AND v_eng.confidential_capability <> 'CONFIDENTIAL_READY' THEN
    RAISE EXCEPTION 'LOCKDOWN_PROOF_REQUIRED' USING ERRCODE = '23P01';
  END IF;

  INSERT INTO mf_engagements.project_member_role(
    id, engagement_id, project_id, vault_id, owner_id, member_id,
    department, role_title, access_tier, proposed_scopes, active_scopes,
    status, authorized_by, authorized_at
  ) VALUES (
    gen_random_uuid(), v_eng.id, v_eng.project_id, v_eng.vault_id, actor, v_eng.candidate_id,
    v_eng.department, v_eng.role_title, p_access_tier, p_scopes, p_scopes,
    'ACTIVE', actor, clock_timestamp()
  )
  ON CONFLICT (engagement_id) DO UPDATE SET
    access_tier = EXCLUDED.access_tier,
    active_scopes = EXCLUDED.active_scopes,
    status = 'ACTIVE',
    authorized_by = actor,
    authorized_at = clock_timestamp(),
    revoked_at = NULL,
    version = mf_engagements.project_member_role.version + 1,
    updated_at = clock_timestamp()
  RETURNING * INTO v_role;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
    'member_role.grant', 'ALLOW', 'member=' || v_eng.candidate_id::text || ' dept=' || v_eng.department || ' tier=' || p_access_tier);
  RETURN to_jsonb(v_role);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.authorize_member_role(bytea, uuid, text, text[]) FROM PUBLIC;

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
    v_role_tier text;
    v_shell_project uuid;
    v_outcome text := coalesce(nullif(btrim(p_outcome), ''), 'COMPLETED');
BEGIN
    IF p_step IS NULL OR p_step < 1 OR p_step > 8 THEN
        RAISE EXCEPTION 'INVALID_STEP' USING ERRCODE = '22023';
    END IF;
    IF v_outcome NOT IN ('COMPLETED', 'DECLINED_PENDING', 'GAP_RECORDED') THEN
        RAISE EXCEPTION 'INVALID_OUTCOME' USING ERRCODE = '22023';
    END IF;
    IF v_outcome = 'DECLINED_PENDING' AND p_step <> 4 THEN
        RAISE EXCEPTION 'INVALID_OUTCOME' USING ERRCODE = '22023';
    END IF;
    IF v_outcome = 'GAP_RECORDED' AND p_step <> 5 THEN
        RAISE EXCEPTION 'INVALID_OUTCOME' USING ERRCODE = '22023';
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
        RETURN jsonb_build_object(
            'engagement', to_jsonb(v_eng),
            'deadlineExpired', true,
            'nextAction', 'OWNER_REVIEW_REQUIRED',
            'allowedDecisions', jsonb_build_array('EXTEND_DEADLINE', 'CLOSE_ONBOARDING', 'ESCALATE')
        );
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

    IF p_step = 4 AND v_outcome = 'DECLINED_PENDING' THEN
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
        IF v_cap = 'CONFIDENTIAL_READY'
           AND (jsonb_typeof(coalesce(p_detail, '{}'::jsonb)->'lockdownVerified') IS DISTINCT FROM 'boolean'
                OR (p_detail->>'lockdownVerified') <> 'true') THEN
            RAISE EXCEPTION 'LOCKDOWN_PROOF_REQUIRED' USING ERRCODE = '23P01';
        END IF;
        IF (v_eng.confidential_required AND v_cap <> 'CONFIDENTIAL_READY')
           OR v_outcome = 'GAP_RECORDED'
           OR v_cap = 'GAP_PENDING' THEN
            INSERT INTO mf_engagements.onboarding_step_event(id, engagement_id, step, outcome, actor_id, note)
            VALUES (gen_random_uuid(), v_eng.id, 5, 'GAP_RECORDED', actor,
                left(coalesce(nullif(btrim(p_detail->>'note'), ''), 'Confidential access requires approved lockdown proof'), 500));
            UPDATE mf_engagements.engagement
            SET confidential_capability = 'GAP_PENDING', version = version + 1, updated_at = clock_timestamp()
            WHERE id = v_eng.id RETURNING * INTO v_eng;
            RETURN jsonb_build_object('engagement', to_jsonb(v_eng), 'pendingReason', 'LOCKDOWN_PROOF_REQUIRED');
        END IF;
    END IF;

    -- Step 6: requires an active, unrevoked, project- and candidate-matched role grant.
    IF p_step = 6 THEN
        SELECT r.access_tier INTO v_role_tier
        FROM mf_engagements.project_member_role r
        WHERE r.engagement_id = v_eng.id
          AND r.project_id = v_eng.project_id
          AND r.member_id = v_eng.candidate_id
          AND r.status = 'ACTIVE'
          AND r.revoked_at IS NULL
        LIMIT 1;
        IF v_role_tier IS NULL THEN
            RAISE EXCEPTION 'MEMBER_ROLE_GRANT_REQUIRED' USING ERRCODE = '23P01';
        END IF;
        IF v_eng.confidential_required
           AND (v_eng.confidential_capability <> 'CONFIDENTIAL_READY' OR v_role_tier <> 'CONFIDENTIAL') THEN
            RAISE EXCEPTION 'LOCKDOWN_PROOF_REQUIRED' USING ERRCODE = '23P01';
        END IF;
    END IF;

    -- Step 7: requires active unrevoked role grant (CONFIDENTIAL when required) and matching project shell (when supplied).
    IF p_step = 7 THEN
        SELECT r.access_tier INTO v_role_tier
        FROM mf_engagements.project_member_role r
        WHERE r.engagement_id = v_eng.id
          AND r.project_id = v_eng.project_id
          AND r.member_id = v_eng.candidate_id
          AND r.status = 'ACTIVE'
          AND r.revoked_at IS NULL
        LIMIT 1;
        IF v_role_tier IS NULL THEN
            RAISE EXCEPTION 'MEMBER_ROLE_GRANT_REQUIRED' USING ERRCODE = '23P01';
        END IF;
        IF v_eng.confidential_required
           AND (v_eng.confidential_capability <> 'CONFIDENTIAL_READY' OR v_role_tier <> 'CONFIDENTIAL') THEN
            RAISE EXCEPTION 'LOCKDOWN_PROOF_REQUIRED' USING ERRCODE = '23P01';
        END IF;
        IF p_detail ? 'projectId' THEN
            IF jsonb_typeof(p_detail->'projectId') <> 'string'
               OR nullif(btrim(p_detail->>'projectId'), '') IS NULL THEN
                RAISE EXCEPTION 'PROJECT_SHELL_MISMATCH' USING ERRCODE = '23P01';
            END IF;
            BEGIN
                v_shell_project := btrim(p_detail->>'projectId')::uuid;
            EXCEPTION WHEN invalid_text_representation THEN
                RAISE EXCEPTION 'PROJECT_SHELL_MISMATCH' USING ERRCODE = '23P01';
            END;
            IF v_shell_project <> v_eng.project_id THEN
                RAISE EXCEPTION 'PROJECT_SHELL_MISMATCH' USING ERRCODE = '23P01';
            END IF;
        END IF;
    END IF;

    -- Step 8: owner approval, active unrevoked role (CONFIDENTIAL when required), confidential proof check, and first-responsibility task.
    IF p_step = 8 THEN
        IF NOT v_is_owner THEN
            RAISE EXCEPTION 'OWNER_APPROVAL_REQUIRED_FOR_READY' USING ERRCODE = '42501';
        END IF;
        SELECT r.access_tier INTO v_role_tier
        FROM mf_engagements.project_member_role r
        WHERE r.engagement_id = v_eng.id
          AND r.project_id = v_eng.project_id
          AND r.member_id = v_eng.candidate_id
          AND r.status = 'ACTIVE'
          AND r.revoked_at IS NULL
        LIMIT 1;
        IF v_role_tier IS NULL THEN
            RAISE EXCEPTION 'MEMBER_ROLE_GRANT_REQUIRED' USING ERRCODE = '23P01';
        END IF;
        IF v_eng.confidential_required
           AND (v_eng.confidential_capability <> 'CONFIDENTIAL_READY' OR v_role_tier <> 'CONFIDENTIAL') THEN
            RAISE EXCEPTION 'LOCKDOWN_PROOF_REQUIRED' USING ERRCODE = '23P01';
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
    VALUES (gen_random_uuid(), v_eng.id, p_step, 'COMPLETED', actor, p_evidence_digest, coalesce(p_detail, '{}'::jsonb));

    INSERT INTO mf_engagements.onboarding_step_event(id, engagement_id, step, outcome, actor_id, note)
    VALUES (gen_random_uuid(), v_eng.id, p_step, 'COMPLETED', actor, left(coalesce(p_detail->>'note', ''), 500));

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

CREATE OR REPLACE FUNCTION mf_engagements.decide_deadline(
  p_bearer bytea, p_engagement uuid, p_decision text,
  p_new_deadline_local text, p_timezone text, p_new_deadline_utc timestamptz,
  p_reason text, p_expected_version integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_eng mf_engagements.engagement;
  v_dec mf_engagements.deadline_decision;
  v_decision text := upper(btrim(coalesce(p_decision, '')));
  v_local text := nullif(btrim(coalesce(p_new_deadline_local, '')), '');
  v_tz text := nullif(btrim(coalesce(p_timezone, '')), '');
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF v_decision NOT IN ('EXTEND_DEADLINE', 'CLOSE_ONBOARDING', 'ESCALATE') THEN
    RAISE EXCEPTION 'INVALID_DEADLINE_DECISION' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'DEADLINE_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_eng FROM mf_engagements.engagement WHERE id = p_engagement FOR UPDATE;
  IF v_eng.id IS NULL OR v_eng.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_expected_version IS NOT NULL AND v_eng.version <> p_expected_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
  END IF;
  IF v_eng.state NOT IN ('DEADLINE_REVIEW', 'PENDING_ONBOARDING') THEN
    RAISE EXCEPTION 'ENGAGEMENT_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  IF v_decision = 'EXTEND_DEADLINE' THEN
    IF v_local IS NULL OR v_tz IS NULL THEN
      RAISE EXCEPTION 'ONBOARDING_DEADLINE_REQUIRED' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
      RAISE EXCEPTION 'INVALID_TIMEZONE' USING ERRCODE = '22023';
    END IF;
    IF p_new_deadline_utc IS NULL
       OR NOT isfinite(p_new_deadline_utc)
       OR p_new_deadline_utc <= clock_timestamp()
       OR p_new_deadline_utc <= v_eng.deadline_utc THEN
      RAISE EXCEPTION 'INVALID_EXTENSION_DEADLINE' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO mf_engagements.deadline_decision(
    id, engagement_id, decision, previous_deadline_utc,
    new_deadline_local, new_deadline_timezone, new_deadline_utc, reason, decided_by
  ) VALUES (
    gen_random_uuid(), v_eng.id, v_decision, v_eng.deadline_utc,
    CASE WHEN v_decision = 'EXTEND_DEADLINE' THEN v_local ELSE NULL END,
    CASE WHEN v_decision = 'EXTEND_DEADLINE' THEN v_tz ELSE NULL END,
    CASE WHEN v_decision = 'EXTEND_DEADLINE' THEN p_new_deadline_utc ELSE NULL END,
    v_reason, actor
  ) RETURNING * INTO v_dec;

  UPDATE mf_engagements.engagement
  SET state = CASE v_decision
        WHEN 'EXTEND_DEADLINE' THEN 'PENDING_ONBOARDING'
        WHEN 'CLOSE_ONBOARDING' THEN 'ONBOARDING_CLOSED'
        ELSE 'ESCALATED' END,
      deadline_local = CASE WHEN v_decision = 'EXTEND_DEADLINE' THEN v_local ELSE deadline_local END,
      deadline_timezone = CASE WHEN v_decision = 'EXTEND_DEADLINE' THEN v_tz ELSE deadline_timezone END,
      deadline_utc = CASE WHEN v_decision = 'EXTEND_DEADLINE' THEN p_new_deadline_utc ELSE deadline_utc END,
      version = version + 1,
      updated_at = clock_timestamp()
  WHERE id = v_eng.id
  RETURNING * INTO v_eng;

  -- Closing onboarding revokes any active role grant & preview tokens without cancelling the accepted offer.
  IF v_decision = 'CLOSE_ONBOARDING' THEN
    UPDATE mf_engagements.project_member_role
    SET status = 'REVOKED', active_scopes = ARRAY[]::text[], revoked_at = clock_timestamp(),
        version = version + 1, updated_at = clock_timestamp()
    WHERE engagement_id = v_eng.id AND status = 'ACTIVE' AND revoked_at IS NULL;

    UPDATE mf_engagements.preview_token
    SET revoked_at = clock_timestamp()
    WHERE project_id = v_eng.project_id AND viewer_id = v_eng.candidate_id AND revoked_at IS NULL;
  END IF;

  IF v_decision = 'ESCALATE' THEN
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
    VALUES ('onboarding.escalated:' || v_dec.id::text, 'OnboardingEscalated.v1',
      jsonb_build_object('engagementId', v_eng.id, 'projectId', v_eng.project_id, 'reason', left(p_reason, 200)))
    ON CONFLICT (event_id) DO NOTHING;
  END IF;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
    'onboarding.deadline_' || lower(v_decision), 'ALLOW', 'engagement=' || v_eng.id::text);

  RETURN jsonb_build_object(
    'engagement', to_jsonb(v_eng),
    'decision', to_jsonb(v_dec),
    'allowedDecisions', CASE
      WHEN v_eng.state IN ('DEADLINE_REVIEW', 'PENDING_ONBOARDING')
        THEN jsonb_build_array('EXTEND_DEADLINE', 'CLOSE_ONBOARDING', 'ESCALATE')
      ELSE '[]'::jsonb
    END
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.decide_deadline(bytea, uuid, text, text, text, timestamptz, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.get_role_dashboard(p_bearer bytea, p_project uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_proj mf_opportunities.project;
  v_eng mf_engagements.engagement;
  v_role mf_engagements.project_member_role;
  v_tasks jsonb;
  v_lead text;
BEGIN
  SELECT * INTO v_proj FROM mf_opportunities.project WHERE id = p_project;
  IF v_proj.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(stage_name, 'Project lead') INTO v_lead FROM mf_profile.person_profile WHERE account_id = v_proj.owner_id;
  IF actor = v_proj.owner_id THEN
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at), '[]'::jsonb) INTO v_tasks
    FROM mf_engagements.project_task t WHERE t.project_id = p_project;
    RETURN jsonb_build_object(
      'projectId', p_project, 'projectTitle', v_proj.title, 'view', 'OWNER',
      'leadName', v_lead, 'tasks', v_tasks,
      'memberCount', (SELECT count(*) FROM mf_engagements.project_member_role WHERE project_id = p_project AND status = 'ACTIVE' AND revoked_at IS NULL)
    );
  END IF;

  SELECT * INTO v_role FROM mf_engagements.project_member_role
  WHERE project_id = p_project AND member_id = actor AND status = 'ACTIVE' AND revoked_at IS NULL
  LIMIT 1;
  IF v_role.id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_eng FROM mf_engagements.engagement WHERE id = v_role.engagement_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'title', t.title, 'department', t.department, 'status', t.status,
    'dueDate', t.due_date, 'isFirstResponsibility', t.is_first_responsibility
  ) ORDER BY t.is_first_responsibility DESC, t.due_date NULLS LAST), '[]'::jsonb) INTO v_tasks
  FROM mf_engagements.project_task t WHERE t.project_id = p_project AND t.assignee_member_id = actor;
  RETURN jsonb_build_object(
    'projectId', p_project, 'projectTitle', v_proj.title, 'view', 'CREW',
    'leadName', v_lead,
    'onboardingState', v_eng.state,
    'currentStep', v_eng.current_step,
    'department', v_role.department,
    'roleTitle', v_role.role_title,
    'tasks', v_tasks
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_role_dashboard(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.get_project_title_for_party(p_project uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  v_title text;
BEGIN
  IF actor IS NULL OR p_project IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT p.title INTO v_title
  FROM mf_opportunities.project p
  WHERE p.id = p_project
    AND (
      p.owner_id = actor
      OR EXISTS (
        SELECT 1 FROM mf_engagements.offer o
        WHERE o.project_id = p.id AND o.candidate_id = actor AND o.status <> 'DRAFT'
      )
      OR EXISTS (
        SELECT 1 FROM mf_engagements.engagement e
        WHERE e.project_id = p.id AND e.candidate_id = actor
      )
      OR EXISTS (
        SELECT 1 FROM mf_engagements.project_member_role r
        WHERE r.project_id = p.id AND r.member_id = actor AND r.status = 'ACTIVE' AND r.revoked_at IS NULL
      )
    );
  RETURN v_title;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_project_title_for_party(uuid) FROM PUBLIC;

DO $j15_grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT EXECUTE ON FUNCTION mf_engagements.get_project_title_for_party(uuid) TO mf_auth;
  END IF;
END $j15_grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (70)
ON CONFLICT (version) DO NOTHING;
-- [outer txn managed by upgrade runner] COMMIT;
-- >>> END 0070_j15_eight_step_state_machine.sql <<<

-- >>> BEGIN 0071_j28_vault_recheck_policy.sql (source SHA-256 prefix: C232F7B5) <<<
-- [outer txn managed by upgrade runner] BEGIN;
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
-- [outer txn managed by upgrade runner] COMMIT;
-- >>> END 0071_j28_vault_recheck_policy.sql <<<

-- >>> BEGIN 0072_j22_j24_worker_health_and_outbox_fencing.sql (source SHA-256 prefix: 33D8899C) <<<
-- [outer txn managed by upgrade runner] BEGIN;
DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 71) THEN
        RAISE EXCEPTION 'Schema v71 required for 0072 J22/J24 worker health and outbox fencing';
    END IF;
END
$guard$;

-- ============================================================================
-- J22: Distinguish unknown queue_depth (NULL) from genuinely empty (0),
--      and allow STOPPED_TIMEOUT heartbeat status when drain times out.
-- ============================================================================

ALTER TABLE mf_platform.worker_heartbeat
    ALTER COLUMN queue_depth DROP NOT NULL;

ALTER TABLE mf_platform.worker_heartbeat
    DROP CONSTRAINT IF EXISTS worker_heartbeat_queue_depth_check;

ALTER TABLE mf_platform.worker_heartbeat
    ADD CONSTRAINT worker_heartbeat_queue_depth_check
    CHECK (queue_depth IS NULL OR queue_depth >= 0);

ALTER TABLE mf_platform.worker_heartbeat
    DROP CONSTRAINT IF EXISTS worker_heartbeat_status_check;

ALTER TABLE mf_platform.worker_heartbeat
    ADD CONSTRAINT worker_heartbeat_status_check
    CHECK (status IN ('STARTING', 'READY', 'DRAINING', 'STOPPED', 'STOPPED_TIMEOUT', 'DEGRADED'));

CREATE OR REPLACE FUNCTION mf_platform.upsert_worker_heartbeat(
    p_worker_id text,
    p_lane text,
    p_host text,
    p_pid integer,
    p_status text,
    p_in_flight integer DEFAULT 0,
    p_queue_depth integer DEFAULT NULL,
    p_last_error text DEFAULT NULL,
    p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_id text := pg_catalog.btrim(coalesce(p_worker_id, ''));
    v_lane text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_lane, 'all')));
    v_status text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_status, 'READY')));
    v_depth integer := CASE WHEN p_queue_depth IS NULL THEN NULL ELSE greatest(0, p_queue_depth) END;
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_row mf_platform.worker_heartbeat;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.char_length(v_id) NOT BETWEEN 1 AND 160 THEN
        RAISE EXCEPTION 'INVALID_WORKER_ID' USING ERRCODE = '22023';
    END IF;
    IF v_lane NOT IN ('critical', 'default', 'media', 'export', 'maintenance', 'all') THEN
        RAISE EXCEPTION 'INVALID_WORKER_LANE' USING ERRCODE = '22023';
    END IF;
    IF v_status NOT IN ('STARTING', 'READY', 'DRAINING', 'STOPPED', 'STOPPED_TIMEOUT', 'DEGRADED') THEN
        RAISE EXCEPTION 'INVALID_WORKER_STATUS' USING ERRCODE = '22023';
    END IF;

    INSERT INTO mf_platform.worker_heartbeat (
        worker_id, lane, host, pid, status, in_flight, queue_depth, last_error, metadata, started_at, last_beat_at
    ) VALUES (
        v_id, v_lane, pg_catalog.left(coalesce(p_host, ''), 255), greatest(0, coalesce(p_pid, 0)),
        v_status, greatest(0, coalesce(p_in_flight, 0)), v_depth,
        pg_catalog.left(p_last_error, 500), coalesce(p_metadata, '{}'::jsonb), v_now, v_now
    )
    ON CONFLICT (worker_id) DO UPDATE SET
        lane = EXCLUDED.lane,
        host = EXCLUDED.host,
        pid = EXCLUDED.pid,
        status = EXCLUDED.status,
        in_flight = EXCLUDED.in_flight,
        queue_depth = EXCLUDED.queue_depth,
        last_error = EXCLUDED.last_error,
        metadata = EXCLUDED.metadata,
        last_beat_at = v_now
    RETURNING * INTO v_row;

    RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.upsert_worker_heartbeat(text, text, text, integer, text, integer, integer, text, jsonb) FROM PUBLIC;

-- Live queue depth & oldest age metrics per lane across worker_job and email outbox.
CREATE OR REPLACE FUNCTION mf_platform.get_worker_queue_metrics()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_now timestamptz := pg_catalog.clock_timestamp();
    v_total integer := 0;
    v_by_lane jsonb := '{}'::jsonb;
    v_oldest_by_lane jsonb := '{}'::jsonb;
    v_outbox_pending integer := 0;
    v_outbox_processing integer := 0;
    v_outbox_unknown integer := 0;
    v_outbox_oldest float8 := 0;
    v_rec record;
BEGIN
    IF session_user NOT IN ('mf_processor', 'mf_auth', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT
        count(*) FILTER (WHERE o.status IN ('PENDING', 'UNKNOWN'))::int,
        count(*) FILTER (WHERE o.status = 'PROCESSING')::int,
        count(*) FILTER (WHERE o.status = 'UNKNOWN')::int,
        coalesce(
            EXTRACT(EPOCH FROM (v_now - pg_catalog.min(o.created_at) FILTER (WHERE o.status IN ('PENDING', 'UNKNOWN')))),
            0
        )::float8
    INTO v_outbox_pending, v_outbox_processing, v_outbox_unknown, v_outbox_oldest
    FROM mf_platform.outbox_event o
    WHERE o.status IN ('PENDING', 'PROCESSING', 'UNKNOWN')
      AND o.event_type IN (
          'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
          'VAULT_SECURITY', 'SECURITY_ALERT',
          'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
          'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT',
          'NOTIFICATION_EMAIL'
      )
      AND pg_catalog.jsonb_typeof(o.payload->'recipientId') = 'string'
      AND (o.payload->>'recipientId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

    FOR v_rec IN
        SELECT
            l.lane,
            coalesce(j.queued_count, 0)::int AS queued_count,
            coalesce(j.oldest_age_seconds, 0)::float8 AS oldest_age_seconds
        FROM (VALUES ('critical'), ('default'), ('media'), ('export'), ('maintenance')) AS l(lane)
        LEFT JOIN (
            SELECT
                wj.lane,
                count(*) FILTER (WHERE wj.status = 'QUEUED')::int AS queued_count,
                coalesce(
                    EXTRACT(EPOCH FROM (v_now - pg_catalog.min(wj.created_at) FILTER (WHERE wj.status = 'QUEUED'))),
                    0
                )::float8 AS oldest_age_seconds
            FROM mf_platform.worker_job wj
            GROUP BY wj.lane
        ) j ON j.lane = l.lane
    LOOP
        IF v_rec.lane = 'critical' THEN
            v_by_lane := v_by_lane || pg_catalog.jsonb_build_object(v_rec.lane, v_rec.queued_count + v_outbox_pending);
            v_oldest_by_lane := v_oldest_by_lane || pg_catalog.jsonb_build_object(
                v_rec.lane,
                greatest(0, pg_catalog.round(greatest(v_rec.oldest_age_seconds, v_outbox_oldest)::numeric, 2))::float8
            );
            v_total := v_total + v_rec.queued_count + v_outbox_pending;
        ELSE
            v_by_lane := v_by_lane || pg_catalog.jsonb_build_object(v_rec.lane, v_rec.queued_count);
            v_oldest_by_lane := v_oldest_by_lane || pg_catalog.jsonb_build_object(
                v_rec.lane,
                greatest(0, pg_catalog.round(v_rec.oldest_age_seconds::numeric, 2))::float8
            );
            v_total := v_total + v_rec.queued_count;
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'collectedAt', v_now,
        'total', v_total,
        'byLane', v_by_lane,
        'oldestPendingAgeSecondsByLane', v_oldest_by_lane,
        'outboxPending', v_outbox_pending,
        'outboxProcessing', v_outbox_processing,
        'outboxUnknown', v_outbox_unknown,
        'outboxOldestAgeSeconds', greatest(0, pg_catalog.round(v_outbox_oldest::numeric, 2))::float8
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.get_worker_queue_metrics() FROM PUBLIC;

-- ============================================================================
-- J24: Email outbox claim-generation fencing, stable delivery_ref,
--      UNKNOWN reconciliation state, SUPPRESSED preference/tombstone state,
--      backoff next_attempt_at, and poison replay helper.
-- ============================================================================

ALTER TABLE mf_platform.outbox_event
    ADD COLUMN IF NOT EXISTS claim_generation bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS claimed_by text NULL,
    ADD COLUMN IF NOT EXISTS claim_token uuid NULL,
    ADD COLUMN IF NOT EXISTS delivery_ref text NULL,
    ADD COLUMN IF NOT EXISTS smtp_message_id text NULL,
    ADD COLUMN IF NOT EXISTS reconciliation_note text NULL,
    ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS accepted_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp();

DO $oe_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_platform.outbox_event'::regclass
          AND conname = 'outbox_event_claim_generation_check'
    ) THEN
        ALTER TABLE mf_platform.outbox_event
            ADD CONSTRAINT outbox_event_claim_generation_check CHECK (claim_generation >= 0);
    END IF;
END $oe_chk$;

ALTER TABLE mf_platform.outbox_event
    DROP CONSTRAINT IF EXISTS outbox_event_status_check;

ALTER TABLE mf_platform.outbox_event
    ADD CONSTRAINT outbox_event_status_check
    CHECK (status IN ('PENDING', 'PROCESSING', 'UNKNOWN', 'SENT', 'SUPPRESSED', 'POISON'));

CREATE INDEX IF NOT EXISTS idx_outbox_event_claim
    ON mf_platform.outbox_event (status, next_attempt_at, lease_until, created_at);

CREATE INDEX IF NOT EXISTS idx_outbox_event_delivery_ref
    ON mf_platform.outbox_event (delivery_ref)
    WHERE delivery_ref IS NOT NULL;

ALTER TABLE mf_platform.event_delivery
    ADD COLUMN IF NOT EXISTS delivery_ref text NULL,
    ADD COLUMN IF NOT EXISTS smtp_message_id text NULL,
    ADD COLUMN IF NOT EXISTS claim_generation bigint NULL;

-- Returns suppression reason for an outbox event (or NULL when email delivery is permitted).
-- Enforces intended event allowlist, recipient UUID validity, deletion tombstones,
-- active account status, and current notification_preference (mandatory events locked ON).
CREATE OR REPLACE FUNCTION mf_platform.get_outbox_suppression_reason(p_event_id text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_event_type text;
    v_recipient_text text;
    v_recipient uuid;
    v_lifecycle text;
    v_email_enabled boolean;
    v_mandatory boolean;
    v_is_mandatory_type boolean;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;

    SELECT o.event_type, o.payload->>'recipientId'
    INTO v_event_type, v_recipient_text
    FROM mf_platform.outbox_event o
    WHERE o.event_id = p_event_id;

    IF NOT FOUND THEN
        RETURN 'EVENT_NOT_FOUND';
    END IF;

    IF v_event_type NOT IN (
        'APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE',
        'VAULT_SECURITY', 'SECURITY_ALERT',
        'SOCIAL_MENTION', 'SOCIAL_REPLY', 'SOCIAL_QUOTE', 'SOCIAL_FOLLOW', 'SOCIAL_LIKE', 'SOCIAL_REPOST',
        'ACCOUNT_WARNING', 'MODERATION_DECISION', 'COMPLIANCE_EXPORT',
        'NOTIFICATION_EMAIL'
    ) THEN
        RETURN 'UNINTENDED_EVENT';
    END IF;

    IF v_recipient_text IS NULL OR v_recipient_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN 'MISSING_RECIPIENT';
    END IF;
    v_recipient := v_recipient_text::uuid;

    IF EXISTS (
        SELECT 1 FROM mf_governance.deletion_tombstone dt
        WHERE dt.subject_type = 'ACCOUNT' AND dt.subject_id = v_recipient
    ) THEN
        RETURN 'ACCOUNT_DELETED_TOMBSTONE';
    END IF;

    SELECT a.lifecycle_status INTO v_lifecycle
    FROM mf_identity.account a
    WHERE a.id = v_recipient;

    IF NOT FOUND THEN
        RETURN 'ACCOUNT_NOT_FOUND';
    END IF;
    IF v_lifecycle <> 'ACTIVE' THEN
        RETURN 'ACCOUNT_INACTIVE';
    END IF;

    v_is_mandatory_type := v_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT', 'ACCOUNT_WARNING');
    IF NOT v_is_mandatory_type THEN
        SELECT np.email, np.mandatory
        INTO v_email_enabled, v_mandatory
        FROM mf_hiring.notification_preference np
        WHERE np.account_id = v_recipient AND np.event_type = v_event_type;

        IF FOUND AND NOT coalesce(v_mandatory, false) AND NOT coalesce(v_email_enabled, true) THEN
            RETURN 'PREFERENCE_OPTED_OUT';
        END IF;
    END IF;

    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.get_outbox_suppression_reason(text) FROM PUBLIC;

-- Worker-only email lookup now enforces suppression rules (allowlist, tombstones,
-- active account status, and current notification preferences) at delivery time.
CREATE OR REPLACE FUNCTION mf_platform.resolve_outbox_recipient_email(p_event_id text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_reason text;
    v_recipient uuid;
    v_email text;
BEGIN
    IF session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;

    v_reason := mf_platform.get_outbox_suppression_reason(p_event_id);
    IF v_reason IS NOT NULL THEN
        RETURN NULL;
    END IF;

    SELECT nullif(o.payload->>'recipientId', '')::uuid INTO v_recipient
    FROM mf_platform.outbox_event o
    WHERE o.event_id = p_event_id;

    SELECT a.email_normalized INTO v_email
    FROM mf_identity.account a
    WHERE a.id = v_recipient AND a.lifecycle_status = 'ACTIVE';

    RETURN v_email;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) FROM PUBLIC;

-- Safe poison-message recovery helper: refuses already-delivered or tombstoned events.
CREATE OR REPLACE FUNCTION mf_platform.replay_poison_outbox_event(
    p_event_id text,
    p_reason text DEFAULT 'manual replay'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_row mf_platform.outbox_event;
    v_suppression text;
BEGIN
    IF session_user NOT IN ('mf_processor', 'postgres', 'mf_bootstrap') THEN
        RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_row
    FROM mf_platform.outbox_event o
    WHERE o.event_id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'EVENT_NOT_FOUND');
    END IF;

    IF v_row.status <> 'POISON' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'NOT_POISON', 'status', v_row.status);
    END IF;

    IF EXISTS (
        SELECT 1 FROM mf_platform.event_delivery d
        WHERE d.consumer = 'mailpit-smtp' AND d.event_id = p_event_id
    ) THEN
        UPDATE mf_platform.outbox_event
        SET status = 'SENT',
            lease_until = NULL,
            claimed_by = NULL,
            claim_token = NULL,
            next_attempt_at = NULL,
            reconciliation_note = pg_catalog.left('already delivered on poison replay: ' || coalesce(p_reason, ''), 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE event_id = p_event_id;
        RETURN pg_catalog.jsonb_build_object('ok', true, 'status', 'SENT', 'deduplicated', true);
    END IF;

    v_suppression := mf_platform.get_outbox_suppression_reason(p_event_id);
    IF v_suppression IS NOT NULL THEN
        UPDATE mf_platform.outbox_event
        SET status = 'SUPPRESSED',
            lease_until = NULL,
            claimed_by = NULL,
            claim_token = NULL,
            next_attempt_at = NULL,
            last_error = v_suppression,
            reconciliation_note = pg_catalog.left('suppressed on poison replay: ' || v_suppression, 300),
            updated_at = pg_catalog.clock_timestamp()
        WHERE event_id = p_event_id;
        RETURN pg_catalog.jsonb_build_object('ok', true, 'status', 'SUPPRESSED', 'reason', v_suppression);
    END IF;

    UPDATE mf_platform.outbox_event
    SET status = 'PENDING',
        attempts = 0,
        lease_until = NULL,
        claimed_by = NULL,
        claim_token = NULL,
        next_attempt_at = NULL,
        last_error = NULL,
        reconciliation_note = pg_catalog.left('replayed from poison: ' || coalesce(p_reason, ''), 300),
        updated_at = pg_catalog.clock_timestamp()
    WHERE event_id = p_event_id;

    RETURN pg_catalog.jsonb_build_object('ok', true, 'status', 'PENDING', 'deliveryRef', v_row.delivery_ref);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.replay_poison_outbox_event(text, text) FROM PUBLIC;

-- Least-privilege grants for worker role on new columns & RPCs
DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT UPDATE (
            claim_generation, claimed_by, claim_token, delivery_ref,
            smtp_message_id, reconciliation_note, next_attempt_at, accepted_at, updated_at
        ) ON mf_platform.outbox_event TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.get_worker_queue_metrics() TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.get_outbox_suppression_reason(text) TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.replay_poison_outbox_event(text, text) TO mf_processor;
        GRANT EXECUTE ON FUNCTION mf_platform.upsert_worker_heartbeat(text, text, text, integer, text, integer, integer, text, jsonb) TO mf_processor;
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT EXECUTE ON FUNCTION mf_platform.get_worker_queue_metrics() TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (72)
ON CONFLICT (version) DO NOTHING;
-- [outer txn managed by upgrade runner] COMMIT;
-- >>> END 0072_j22_j24_worker_health_and_outbox_fencing.sql <<<

-- >>> BEGIN 0073_j30_governance_credits_hardening.sql (source SHA-256 prefix: 92013803) <<<
-- [outer txn managed by upgrade runner] BEGIN;
DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 72) THEN
        RAISE EXCEPTION 'Schema v72 required for 0073 J30 governance & credits hardening';
    END IF;
END
$guard$;

-- ============================================================================
-- J30 / Moderation: Exclude reporter and accused target (accused reviewer)
--                   from deciding their own content flag.
-- ============================================================================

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
    v_post_author uuid;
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

    IF v_flag.target_type = 'POST' THEN
        SELECT fp.author_id INTO v_post_author
        FROM mf_community.feed_post fp
        WHERE fp.id = v_flag.target_id;
    END IF;

    IF v_flag.reporter_id = v_actor
       OR (v_flag.target_type = 'PROFILE' AND v_flag.target_id = v_actor)
       OR (v_flag.target_type = 'POST' AND v_post_author = v_actor) THEN
        PERFORM mf_engagements.append_audit(
            v_actor::text,
            'governance',
            'content_flag.decide',
            'DENY',
            'FLAG_REQUIRES_INDEPENDENT_REVIEWER flag=' || p_flag_id::text
        );
        RAISE EXCEPTION 'FLAG_REQUIRES_INDEPENDENT_REVIEWER' USING ERRCODE = '42501';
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
-- J30 / Credits: Prevent verifying a credit that currently has an OPEN dispute.
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_orgs.corroborate_credit(
    p_bearer bytea,
    p_credit_id uuid,
    p_evidence_ref text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid;
    rec mf_orgs.screen_credit%ROWTYPE;
    proj_owner uuid;
BEGIN
    IF session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    actor := mf_engagements.require_active_actor(p_bearer);
    SELECT * INTO rec FROM mf_orgs.screen_credit WHERE id = p_credit_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CREDIT_NOT_FOUND'; END IF;
    IF rec.project_id IS NULL THEN RAISE EXCEPTION 'PROJECT_REQUIRED_FOR_VERIFICATION' USING ERRCODE = '22023'; END IF;
    IF rec.account_id = actor THEN RAISE EXCEPTION 'SELF_CONFIRMATION_DENIED' USING ERRCODE = '42501'; END IF;
    SELECT owner_id INTO proj_owner FROM mf_opportunities.project WHERE id = rec.project_id;
    IF proj_owner IS NULL OR proj_owner <> actor THEN
        RAISE EXCEPTION 'PROJECT_OWNER_REQUIRED' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
        SELECT 1 FROM mf_orgs.credit_dispute d
        WHERE d.credit_id = p_credit_id AND d.status = 'OPEN'
    ) THEN
        RAISE EXCEPTION 'CREDIT_HAS_OPEN_DISPUTE' USING ERRCODE = '23P01';
    END IF;
    UPDATE mf_orgs.screen_credit
    SET status = 'VERIFIED', corroborated_by = actor, corroborated_at = clock_timestamp(),
        evidence_ref = nullif(btrim(p_evidence_ref), ''), version = version + 1, updated_at = clock_timestamp()
    WHERE id = p_credit_id;
    INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id, details)
    VALUES (actor, 'CREDIT_VERIFIED', p_credit_id, jsonb_build_object('projectId', rec.project_id));
    RETURN jsonb_build_object('id', p_credit_id, 'status', 'VERIFIED', 'corroboratedBy', actor);
END $fn$;
REVOKE ALL ON FUNCTION mf_orgs.corroborate_credit(bytea, uuid, text) FROM PUBLIC;

-- ============================================================================
-- J09 / Community: RLS-safe follow target eligibility check (lifecycle + block)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_community.can_follow_account(
    p_follower_id uuid,
    p_target_id uuid
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_status text;
BEGIN
    IF p_follower_id IS NULL OR p_target_id IS NULL OR p_follower_id = p_target_id THEN
        RETURN 'INVALID_TARGET';
    END IF;
    SELECT a.lifecycle_status INTO v_status
    FROM mf_identity.account a
    WHERE a.id = p_target_id;
    IF v_status IS NULL OR v_status <> 'ACTIVE' THEN
        RETURN 'TARGET_NOT_FOUND';
    END IF;
    IF EXISTS (
        SELECT 1 FROM mf_profile.safety_block b
        WHERE (b.blocker_id = p_follower_id AND b.blocked_id = p_target_id)
           OR (b.blocked_id = p_follower_id AND b.blocker_id = p_target_id)
    ) THEN
        RETURN 'BLOCKED_USER';
    END IF;
    RETURN 'OK';
END $fn$;
REVOKE ALL ON FUNCTION mf_community.can_follow_account(uuid, uuid) FROM PUBLIC;

DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT EXECUTE ON FUNCTION mf_governance.decide_content_flag(bytea, uuid, text, text) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_orgs.corroborate_credit(bytea, uuid, text) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_community.can_follow_account(uuid, uuid) TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (73)
ON CONFLICT (version) DO NOTHING;
-- [outer txn managed by upgrade runner] COMMIT;
-- >>> END 0073_j30_governance_credits_hardening.sql <<<


DO $staging_post_upgrade$
BEGIN
  IF (SELECT max(version) FROM mf_meta.schema_version) <> 73 THEN
    RAISE EXCEPTION 'Expected schema_version 73 after upgrade-0067-0073.sql';
  END IF;
  IF pg_catalog.lower(pg_catalog.current_database()) LIKE '%manfund_synthetic%' THEN
    RAISE EXCEPTION 'STAGING_UPGRADE_REFUSED_ON_SYNTHETIC_DB' USING ERRCODE = '42501';
  END IF;
END
$staging_post_upgrade$;

