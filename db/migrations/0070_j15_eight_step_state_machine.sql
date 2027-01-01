BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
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
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN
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

COMMIT;
