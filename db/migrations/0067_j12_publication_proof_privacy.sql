BEGIN;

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
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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

COMMIT;
