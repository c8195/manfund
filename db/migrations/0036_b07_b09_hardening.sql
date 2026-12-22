BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 35) THEN
    RAISE EXCEPTION 'Synthetic schema v35 required for B07-B09 hardening';
  END IF;
END
$guard$;

-- 1. MF-123 FIX: Extend real DB-backed admin_capability CHECK (zero spoofed headers!).
ALTER TABLE mf_profile.admin_capability
  DROP CONSTRAINT IF EXISTS admin_capability_capability_check;
ALTER TABLE mf_profile.admin_capability
  ADD CONSTRAINT admin_capability_capability_check
  CHECK (capability IN ('taxonomy', 'reels', 'opportunities', 'governance', 'pilot'));

-- Authoritative server-side privileged operator guard:
-- active session + epoch + ACTIVE account + unexpired identity + fresh MFA (<=5m) + active timed admin_capability row.
CREATE OR REPLACE FUNCTION mf_governance.require_privileged_operator(p_bearer bytea, p_capability text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid;
BEGIN
  actor := mf_engagements.require_fresh_mfa_actor(p_bearer);
  IF NOT EXISTS (
    SELECT 1 FROM mf_profile.admin_capability g
    WHERE g.account_id = actor
      AND g.capability = p_capability
      AND g.starts_at <= clock_timestamp()
      AND g.expires_at > clock_timestamp()
  ) THEN
    PERFORM mf_engagements.append_audit(actor::text, 'privileged:' || p_capability, 'operator.check', 'DENY', 'MISSING_CAPABILITY');
    RAISE EXCEPTION 'PRIVILEGED_CAPABILITY_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.require_privileged_operator(bytea, text) FROM PUBLIC;

-- Non-throwing capability probe so UI knows honestly which consoles are unlocked.
CREATE OR REPLACE FUNCTION mf_governance.my_capabilities(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_mfa boolean := false;
  v_caps text[] := ARRAY[]::text[];
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM mf_identity.session s
    JOIN mf_identity.mfa_assertion m ON m.session_id = s.id AND m.account_id = s.account_id
    WHERE s.token_sha256 = p_bearer AND s.revoked_at IS NULL AND m.revoked_at IS NULL
      AND m.verified_at BETWEEN clock_timestamp() - interval '5 minutes' AND clock_timestamp()
      AND m.expires_at > clock_timestamp() AND m.amr && ARRAY['totp', 'otp', 'mfa']
  ) INTO v_mfa;
  SELECT coalesce(array_agg(DISTINCT g.capability ORDER BY g.capability), ARRAY[]::text[]) INTO v_caps
  FROM mf_profile.admin_capability g
  WHERE g.account_id = actor AND g.starts_at <= clock_timestamp() AND g.expires_at > clock_timestamp();
  RETURN jsonb_build_object('accountId', actor, 'hasFreshMfa', v_mfa, 'capabilities', v_caps);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.my_capabilities(bytea) FROM PUBLIC;

-- 2. MF-056 FIX: Live moderation visibility helper wired directly into public_search_opportunities!
CREATE OR REPLACE FUNCTION mf_governance.is_target_hidden(p_target_type text, p_target_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  SELECT coalesce((
    SELECT (m.action = 'HIDE')
    FROM mf_governance.moderation_action m
    WHERE m.target_type = p_target_type AND m.target_id = p_target_id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ), false);
$fn$;
REVOKE ALL ON FUNCTION mf_governance.is_target_hidden(text, uuid) FROM PUBLIC;

CREATE OR REPLACE VIEW mf_opportunities.public_search_opportunities WITH (security_barrier = true) AS
SELECT
  o.id,
  o.project_id,
  p.title AS project_title,
  p.format AS project_format,
  o.department,
  o.craft_id,
  t.label AS craft_label,
  t.aliases AS craft_aliases,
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
  o.published_at,
  o.search_vector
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
REVOKE ALL ON mf_opportunities.public_search_opportunities FROM PUBLIC;

-- Upgrade privileged mf_governance RPCs to enforce REAL DB capability (never client header!).
CREATE OR REPLACE FUNCTION mf_governance.list_whistleblower_queue(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'category', category, 'status', status, 'summary', summary,
      'projectId', project_id, 'createdAt', created_at
    ) ORDER BY created_at DESC)
    FROM mf_governance.whistleblower_report
    WHERE NOT (actor = ANY(conflict_excluded_ids))
      AND (reporter_id IS NULL OR reporter_id <> actor)
  ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION mf_governance.create_moderation_action(
  p_bearer bytea, p_target_type text, p_target_id uuid, p_revision integer, p_reason text, p_suggestion text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_row mf_governance.moderation_action;
BEGIN
  INSERT INTO mf_governance.moderation_action(id, target_type, target_id, target_revision, action, reason, classifier_suggestion, actor_id)
  VALUES (gen_random_uuid(), p_target_type, p_target_id, p_revision, 'HIDE', btrim(p_reason), nullif(btrim(p_suggestion), ''), actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'moderation', 'action.hide', 'ALLOW', 'target=' || p_target_id::text || ' rev=' || p_revision::text);
  RETURN to_jsonb(v_row);
END $fn$;

CREATE OR REPLACE FUNCTION mf_governance.decide_moderation_appeal(
  p_bearer bytea, p_appeal_id uuid, p_decision text, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_app mf_governance.moderation_appeal;
  v_orig mf_governance.moderation_action;
  v_restore mf_governance.moderation_action;
BEGIN
  SELECT * INTO v_app FROM mf_governance.moderation_appeal WHERE id = p_appeal_id FOR UPDATE;
  IF v_app.id IS NULL OR v_app.status <> 'PENDING' THEN RAISE EXCEPTION 'APPEAL_STATE_CONFLICT' USING ERRCODE = '23P01'; END IF;
  IF v_app.original_actor_id = actor THEN
    PERFORM mf_engagements.append_audit(actor::text, 'moderation', 'appeal.decide', 'DENY', 'SAME_REVIEWER_FORBIDDEN');
    RETURN jsonb_build_object('denied', true, 'reason', 'APPEAL_REQUIRES_INDEPENDENT_REVIEWER');
  END IF;
  IF p_decision NOT IN ('UPHELD', 'REVERSED') THEN RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023'; END IF;
  UPDATE mf_governance.moderation_appeal
  SET status = p_decision, reviewer_id = actor, review_note = btrim(coalesce(p_note, '')), resolved_at = clock_timestamp()
  WHERE id = p_appeal_id RETURNING * INTO v_app;
  IF p_decision = 'REVERSED' THEN
    SELECT * INTO v_orig FROM mf_governance.moderation_action WHERE id = v_app.moderation_action_id;
    INSERT INTO mf_governance.moderation_action(id, target_type, target_id, target_revision, action, reason, actor_id, reverses_action_id)
    VALUES (gen_random_uuid(), v_orig.target_type, v_orig.target_id, v_orig.target_revision, 'RESTORE',
      'Appeal reversed: ' || left(btrim(coalesce(p_note, 'Authorized revision restored')), 500), actor, v_orig.id)
    RETURNING * INTO v_restore;
  END IF;
  PERFORM mf_engagements.append_audit(actor::text, 'moderation', 'appeal.' || lower(p_decision), 'ALLOW', 'appeal=' || p_appeal_id::text);
  RETURN jsonb_build_object('appeal', to_jsonb(v_app), 'restoreAction', to_jsonb(v_restore));
END $fn$;

CREATE OR REPLACE FUNCTION mf_governance.list_moderation_cases(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
BEGIN
  RETURN jsonb_build_object(
    'actions', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at DESC) FROM (SELECT * FROM mf_governance.moderation_action ORDER BY created_at DESC LIMIT 50) m), '[]'::jsonb),
    'appeals', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FROM (SELECT * FROM mf_governance.moderation_appeal ORDER BY created_at DESC LIMIT 50) a), '[]'::jsonb)
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.list_moderation_cases(bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.list_incidents(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.discovered_at DESC) FROM (SELECT * FROM mf_governance.security_incident ORDER BY discovered_at DESC LIMIT 50) i), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.list_incidents(bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.resolve_incident(
  p_bearer bytea, p_incident uuid, p_status text, p_attribution text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_inc mf_governance.security_incident;
BEGIN
  IF p_status NOT IN ('CONTAINED', 'LEGAL_REVIEW', 'CLOSED') THEN RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = '22023'; END IF;
  IF p_attribution NOT IN ('PENDING_HUMAN_REVIEW', 'REVIEWED_NO_BAN', 'REVIEWED_ACTION_LOGGED') THEN RAISE EXCEPTION 'INVALID_ATTRIBUTION' USING ERRCODE = '22023'; END IF;
  UPDATE mf_governance.security_incident
  SET status = p_status, attribution_status = p_attribution,
      contained_at = coalesce(contained_at, CASE WHEN p_status IN ('CONTAINED', 'CLOSED') THEN clock_timestamp() ELSE NULL END)
  WHERE id = p_incident RETURNING * INTO v_inc;
  IF v_inc.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  PERFORM mf_engagements.append_audit(actor::text, 'incident', 'incident.resolve', 'ALLOW', 'inc=' || p_incident::text || ' status=' || p_status);
  RETURN to_jsonb(v_inc);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.resolve_incident(bytea, uuid, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.open_leak_incident(
  p_bearer bytea, p_severity text, p_data_category text,
  p_watermark_alias text, p_project uuid, p_summary text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_revoked integer := 0;
  v_inc mf_governance.security_incident;
BEGIN
  IF p_project IS NOT NULL THEN
    WITH rev AS (
      UPDATE mf_engagements.preview_token
      SET revoked_at = clock_timestamp()
      WHERE project_id = p_project AND revoked_at IS NULL
      RETURNING token_sha256
    )
    SELECT count(*)::int INTO v_revoked FROM rev;
  END IF;
  INSERT INTO mf_governance.security_incident(
    id, severity, data_category, suspected_watermark_alias, project_id,
    summary, status, contained_at, revoked_token_count,
    notification_decision, attribution_status, opened_by
  ) VALUES (
    gen_random_uuid(), p_severity, btrim(p_data_category), nullif(btrim(p_watermark_alias), ''), p_project,
    btrim(p_summary), CASE WHEN v_revoked > 0 THEN 'CONTAINED' ELSE 'OPEN' END,
    CASE WHEN v_revoked > 0 THEN clock_timestamp() ELSE NULL END, v_revoked,
    'LEGAL_CLOCK_RECORDED', 'PENDING_HUMAN_REVIEW', actor
  ) RETURNING * INTO v_inc;
  PERFORM mf_engagements.append_audit(actor::text, 'incident', 'incident.open_leak', 'ALLOW',
    'inc=' || v_inc.id::text || ' revoked=' || v_revoked::text || ' auto_ban=false');
  RETURN to_jsonb(v_inc);
END $fn$;

CREATE OR REPLACE FUNCTION mf_governance.update_cohort_budget(
  p_bearer bytea, p_invitations integer, p_sessions integer,
  p_storage_bytes bigint, p_backlog integer, p_remaining_inr numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_row mf_governance.cohort_budget_state;
  v_paused boolean;
BEGIN
  UPDATE mf_governance.cohort_budget_state SET
    current_invitations = coalesce(p_invitations, current_invitations),
    current_sessions = coalesce(p_sessions, current_sessions),
    current_storage_bytes = coalesce(p_storage_bytes, current_storage_bytes),
    current_reviewer_backlog = coalesce(p_backlog, current_reviewer_backlog),
    remaining_budget_inr = coalesce(p_remaining_inr, remaining_budget_inr),
    updated_at = clock_timestamp()
  WHERE id = 1 RETURNING * INTO v_row;
  v_paused := (
    v_row.current_invitations >= v_row.max_invitations OR
    v_row.current_sessions >= v_row.max_sessions OR
    v_row.current_storage_bytes >= v_row.max_storage_bytes OR
    v_row.current_reviewer_backlog >= v_row.max_reviewer_backlog OR
    v_row.remaining_budget_inr <= v_row.min_budget_reserve_inr
  );
  UPDATE mf_governance.cohort_budget_state SET high_watermark_paused = v_paused WHERE id = 1 RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'budget', 'cohort.update', 'ALLOW', 'paused=' || v_paused::text);
  RETURN jsonb_build_object(
    'budget', to_jsonb(v_row),
    'pausedOperations', CASE WHEN v_paused THEN ARRAY['OPTIONAL_MEDIA', 'NEW_INVITATIONS'] ELSE ARRAY[]::text[] END,
    'preservedOperations', ARRAY['SAFETY_REPORTS', 'WITHDRAWALS', 'ACCOUNT_RECOVERY']
  );
END $fn$;

CREATE OR REPLACE FUNCTION mf_governance.configure_release_gate(
  p_bearer bytea, p_build_sha text, p_enrollment_enabled boolean, p_rollback_owner text, p_notes text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_row mf_governance.release_gate;
BEGIN
  INSERT INTO mf_governance.release_gate(build_sha, enrollment_enabled, rollback_owner, notes, updated_at)
  VALUES (btrim(p_build_sha), coalesce(p_enrollment_enabled, false), coalesce(nullif(btrim(p_rollback_owner), ''), 'Founder'), coalesce(p_notes, ''), clock_timestamp())
  ON CONFLICT (build_sha) DO UPDATE SET
    enrollment_enabled = EXCLUDED.enrollment_enabled,
    rollback_owner = EXCLUDED.rollback_owner,
    notes = EXCLUDED.notes,
    updated_at = clock_timestamp()
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'release', 'gate.configure', 'ALLOW', 'sha=' || p_build_sha || ' enabled=' || v_row.enrollment_enabled::text);
  RETURN to_jsonb(v_row);
END $fn$;

CREATE OR REPLACE FUNCTION mf_governance.approve_release(p_bearer bytea, p_build_sha text, p_role_label text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_cnt integer;
BEGIN
  -- Ensure a default-CLOSED release_gate row exists so approving before enabling never throws FK 23503.
  INSERT INTO mf_governance.release_gate(build_sha, enrollment_enabled, rollback_owner, notes, updated_at)
  VALUES (btrim(p_build_sha), false, 'Founder', 'Created on first named approval (default CLOSED)', clock_timestamp())
  ON CONFLICT (build_sha) DO NOTHING;
  INSERT INTO mf_governance.release_approval(build_sha, reviewer_id, role_label)
  VALUES (btrim(p_build_sha), actor, btrim(p_role_label))
  ON CONFLICT (build_sha, reviewer_id) DO UPDATE SET role_label = EXCLUDED.role_label, approved_at = clock_timestamp();
  SELECT count(*)::int INTO v_cnt FROM mf_governance.release_approval WHERE build_sha = btrim(p_build_sha);
  PERFORM mf_engagements.append_audit(actor::text, 'release', 'gate.approve', 'ALLOW', 'sha=' || p_build_sha || ' approvals=' || v_cnt::text);
  RETURN jsonb_build_object('buildSha', btrim(p_build_sha), 'approvals', v_cnt);
END $fn$;

CREATE OR REPLACE FUNCTION mf_governance.revoke_release_approval(p_bearer bytea, p_build_sha text, p_reviewer uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
  v_cnt integer;
BEGIN
  DELETE FROM mf_governance.release_approval WHERE build_sha = btrim(p_build_sha) AND reviewer_id = p_reviewer;
  SELECT count(*)::int INTO v_cnt FROM mf_governance.release_approval WHERE build_sha = btrim(p_build_sha);
  PERFORM mf_engagements.append_audit(actor::text, 'release', 'gate.revoke', 'ALLOW', 'sha=' || p_build_sha || ' approvals=' || v_cnt::text);
  RETURN jsonb_build_object('buildSha', btrim(p_build_sha), 'approvals', v_cnt);
END $fn$;

-- Upgrade mf_pilot mutating RPCs to enforce REAL DB capability 'pilot'.
CREATE OR REPLACE FUNCTION mf_pilot.create_cohort(p_bearer bytea, p_name text, p_build_sha text, p_obs_start timestamptz, p_obs_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'pilot');
  v_row mf_pilot.pilot_cohort;
BEGIN
  INSERT INTO mf_pilot.pilot_cohort(id, name, build_sha, observation_start_utc, observation_end_utc, created_by)
  VALUES (gen_random_uuid(), btrim(p_name), btrim(p_build_sha), p_obs_start, p_obs_end, actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.create', 'ALLOW', 'cohort=' || v_row.id::text);
  RETURN to_jsonb(v_row);
END $fn$;

CREATE OR REPLACE FUNCTION mf_pilot.enroll_production(p_bearer bytea, p_cohort uuid, p_project uuid, p_is_synthetic boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'pilot');
  v_cohort mf_pilot.pilot_cohort;
  v_gate jsonb;
BEGIN
  SELECT * INTO v_cohort FROM mf_pilot.pilot_cohort WHERE id = p_cohort FOR UPDATE;
  IF v_cohort.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  IF v_cohort.status IN ('CLOSED', 'STOPPED') THEN RAISE EXCEPTION 'COHORT_CLOSED' USING ERRCODE = '23P01'; END IF;
  IF NOT coalesce(p_is_synthetic, false) THEN
    v_gate := mf_pilot.evaluate_pilot_kill_switch(v_cohort.build_sha);
    IF NOT coalesce((v_gate->>'enrollmentPermitted')::boolean, false) THEN
      PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.enroll_production', 'DENY',
        'cohort=' || p_cohort::text || ' reasons=' || (v_gate->'stopReasons')::text);
      RETURN jsonb_build_object('denied', true, 'error', 'PILOT_ENROLLMENT_STOPPED', 'stopReasons', v_gate->'stopReasons');
    END IF;
  END IF;
  IF v_cohort.status = 'ACTIVE' AND coalesce(p_is_synthetic, false) THEN
    RAISE EXCEPTION 'SYNTHETIC_EXCLUDED_FROM_LIVE_PILOT' USING ERRCODE = '23514';
  END IF;
  INSERT INTO mf_pilot.pilot_cohort_production(cohort_id, project_id, is_synthetic, enrolled_by)
  VALUES (p_cohort, p_project, coalesce(p_is_synthetic, false), actor)
  ON CONFLICT (cohort_id, project_id) DO NOTHING;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.enroll_production', 'ALLOW', 'cohort=' || p_cohort::text || ' project=' || p_project::text);
  RETURN jsonb_build_object('cohortId', p_cohort, 'projectId', p_project, 'isSynthetic', coalesce(p_is_synthetic, false));
END $fn$;

CREATE OR REPLACE FUNCTION mf_pilot.freeze_cohort(p_bearer bytea, p_cohort uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'pilot');
  v_row mf_pilot.pilot_cohort;
BEGIN
  UPDATE mf_pilot.pilot_cohort SET status = 'FROZEN', frozen_at = coalesce(frozen_at, clock_timestamp())
  WHERE id = p_cohort RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.freeze', 'ALLOW', 'cohort=' || p_cohort::text);
  RETURN to_jsonb(v_row);
END $fn$;

CREATE OR REPLACE FUNCTION mf_pilot.record_adjudication_reversal(p_bearer bytea, p_cohort uuid, p_engagement uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'pilot');
  v_row mf_pilot.pilot_adjudication_reversal;
BEGIN
  INSERT INTO mf_pilot.pilot_adjudication_reversal(id, cohort_id, engagement_id, reason, decided_by)
  VALUES (gen_random_uuid(), p_cohort, p_engagement, btrim(p_reason), actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.reversal', 'ALLOW', 'eng=' || p_engagement::text);
  RETURN to_jsonb(v_row);
END $fn$;

CREATE OR REPLACE FUNCTION mf_pilot.compute_pilot_score(p_bearer bytea, p_cohort uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'pilot');
  v_cohort mf_pilot.pilot_cohort;
  v_denom integer;
  v_num integer;
  v_syn integer;
  v_rev integer;
  v_ratio numeric(6, 2);
  v_passed boolean;
  v_ver integer;
  v_snap mf_pilot.pilot_score_snapshot;
BEGIN
  SELECT * INTO v_cohort FROM mf_pilot.pilot_cohort WHERE id = p_cohort;
  IF v_cohort.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  SELECT count(DISTINCT project_id)::int INTO v_denom FROM mf_pilot.pilot_cohort_production WHERE cohort_id = p_cohort AND NOT is_synthetic;
  SELECT count(DISTINCT project_id)::int INTO v_syn FROM mf_pilot.pilot_cohort_production WHERE cohort_id = p_cohort AND is_synthetic;
  SELECT count(*)::int INTO v_rev FROM mf_pilot.pilot_adjudication_reversal WHERE cohort_id = p_cohort;
  SELECT count(DISTINCT p.project_id)::int INTO v_num
  FROM mf_pilot.pilot_cohort_production p
  WHERE p.cohort_id = p_cohort AND NOT p.is_synthetic
    AND EXISTS (
      SELECT 1 FROM mf_engagements.engagement e
      JOIN mf_platform.outbox_event o ON o.event_type = 'MemberReady.v1' AND (o.payload->>'engagementId') = e.id::text
      WHERE e.project_id = p.project_id AND e.state = 'MEMBER_READY'
        AND e.member_ready_at BETWEEN v_cohort.observation_start_utc AND v_cohort.observation_end_utc
        AND NOT EXISTS (SELECT 1 FROM mf_pilot.pilot_adjudication_reversal r WHERE r.cohort_id = p_cohort AND r.engagement_id = e.id)
    );
  IF v_denom = 0 THEN v_ratio := NULL; v_passed := NULL;
  ELSE v_ratio := round((v_num::numeric * 100.0) / v_denom::numeric, 2); v_passed := (v_num::numeric / v_denom::numeric) >= 0.60;
  END IF;
  SELECT coalesce(max(version_number), 0) + 1 INTO v_ver FROM mf_pilot.pilot_score_snapshot WHERE cohort_id = p_cohort;
  INSERT INTO mf_pilot.pilot_score_snapshot(id, cohort_id, version_number, numerator, denominator, ratio_pct, passed_60pct, excluded_synthetic_count, excluded_reversal_count)
  VALUES (gen_random_uuid(), p_cohort, v_ver, v_num, v_denom, v_ratio, v_passed, v_syn, v_rev)
  RETURNING * INTO v_snap;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.score_computed', 'ALLOW', 'cohort=' || p_cohort::text || ' v=' || v_ver::text || ' score=' || v_num::text || '/' || v_denom::text);
  RETURN jsonb_build_object('snapshot', to_jsonb(v_snap), 'label', CASE WHEN v_denom = 0 THEN 'UNDEFINED' ELSE v_num::text || '/' || v_denom::text || ' (' || v_ratio::text || '%)' END);
END $fn$;

CREATE OR REPLACE FUNCTION mf_pilot.record_recovery_check(p_bearer bytea, p_rto_ms integer, p_tombstones_verified boolean, p_notes text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'pilot');
  v_row mf_pilot.pilot_recovery_check;
BEGIN
  INSERT INTO mf_pilot.pilot_recovery_check(id, measured_rto_ms, tombstones_verified, verified_by, notes)
  VALUES (gen_random_uuid(), p_rto_ms, coalesce(p_tombstones_verified, false), actor, left(coalesce(p_notes, ''), 400))
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'recovery.checked', 'ALLOW', 'rto_ms=' || p_rto_ms::text);
  RETURN to_jsonb(v_row);
END $fn$;

CREATE OR REPLACE FUNCTION mf_pilot.record_cost_entry(p_bearer bytea, p_service text, p_tier text, p_monthly_inr numeric, p_limit_note text, p_expiry date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_governance.require_privileged_operator(p_bearer, 'pilot');
  v_row mf_pilot.pilot_cost_entry;
BEGIN
  INSERT INTO mf_pilot.pilot_cost_entry(id, service_name, tier, monthly_cost_inr, free_limit_note, expiry_date, recorded_by)
  VALUES (gen_random_uuid(), btrim(p_service), btrim(p_tier), p_monthly_inr, left(coalesce(p_limit_note, ''), 300), p_expiry, actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cost.recorded', 'ALLOW', p_service || ' INR=' || p_monthly_inr::text);
  RETURN to_jsonb(v_row);
END $fn$;

-- 3. B07 COMPLETION RPCs: Document revisions v2+, Task status transitions, Dependencies list, Member list & Vacancy read.
CREATE OR REPLACE FUNCTION mf_engagements.add_document_version(
  p_bearer bytea, p_document uuid, p_revision_label text, p_sha256 text, p_pages jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_doc mf_engagements.vault_document;
  v_ver mf_engagements.document_version;
  v_next_ver integer;
BEGIN
  SELECT * INTO v_doc FROM mf_engagements.vault_document WHERE id = p_document FOR UPDATE;
  IF v_doc.id IS NULL OR v_doc.owner_id <> actor THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(max(version_number), 0) + 1 INTO v_next_ver FROM mf_engagements.document_version WHERE document_id = p_document;
  INSERT INTO mf_engagements.document_version(id, document_id, project_id, version_number, revision_label, sha256_digest, page_count, synthetic_pages, created_by)
  VALUES (gen_random_uuid(), p_document, v_doc.project_id, v_next_ver, btrim(p_revision_label), p_sha256, greatest(1, jsonb_array_length(coalesce(p_pages, '[]'::jsonb))), coalesce(p_pages, '[]'::jsonb), actor)
  RETURNING * INTO v_ver;
  UPDATE mf_engagements.vault_document SET current_version_id = v_ver.id, version = version + 1, updated_at = clock_timestamp()
  WHERE id = p_document RETURNING * INTO v_doc;
  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_doc.project_id::text, 'vault.document.new_version', 'ALLOW', 'doc=' || p_document::text || ' ver=' || v_next_ver::text);
  RETURN jsonb_build_object('document', to_jsonb(v_doc), 'version', to_jsonb(v_ver));
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.add_document_version(bytea, uuid, text, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.list_document_versions(p_bearer bytea, p_document uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_doc mf_engagements.vault_document;
  v_check jsonb;
BEGIN
  SELECT * INTO v_doc FROM mf_engagements.vault_document WHERE id = p_document;
  IF v_doc.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  v_check := mf_engagements.can_access_document_version(actor, v_doc.current_version_id, true);
  IF v_doc.owner_id <> actor AND NOT coalesce((v_check->>'allowed')::boolean, false) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'versionNumber', version_number, 'revisionLabel', revision_label,
    'sha256Digest', sha256_digest, 'pageCount', page_count, 'createdAt', created_at
  ) ORDER BY version_number DESC) FROM mf_engagements.document_version WHERE document_id = p_document), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_document_versions(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.update_task_status(p_bearer bytea, p_task uuid, p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_t mf_engagements.project_task;
BEGIN
  IF p_status NOT IN ('TODO', 'IN_PROGRESS', 'DONE', 'BLOCKED') THEN RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_t FROM mf_engagements.project_task WHERE id = p_task FOR UPDATE;
  IF v_t.id IS NULL OR (v_t.owner_id <> actor AND v_t.assignee_member_id IS DISTINCT FROM actor) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_t.owner_id <> actor AND NOT EXISTS (
    SELECT 1 FROM mf_engagements.project_member_role m
    WHERE m.project_id = v_t.project_id AND m.member_id = actor
      AND m.status = 'ACTIVE' AND m.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_engagements.project_task SET status = p_status, version = version + 1, updated_at = clock_timestamp()
  WHERE id = p_task RETURNING * INTO v_t;
  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_t.project_id::text, 'task.status', 'ALLOW', 'task=' || p_task::text || ' status=' || p_status);
  RETURN to_jsonb(v_t);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.update_task_status(bytea, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.list_project_tasks_with_deps(p_bearer bytea, p_project uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_owner uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  IF actor <> v_owner AND NOT EXISTS (
    SELECT 1 FROM mf_engagements.project_member_role m
    WHERE m.project_id = p_project AND m.member_id = actor AND m.status = 'ACTIVE' AND m.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'tasks', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.is_first_responsibility DESC, t.created_at) FROM mf_engagements.project_task t WHERE t.project_id = p_project AND (actor = v_owner OR t.assignee_member_id = actor)), '[]'::jsonb),
    'dependencies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('taskId', d.task_id, 'dependsOnTaskId', d.depends_on_task_id))
      FROM mf_engagements.task_dependency d
      JOIN mf_engagements.project_task source_task ON source_task.id = d.task_id
      JOIN mf_engagements.project_task target_task ON target_task.id = d.depends_on_task_id
      WHERE d.project_id = p_project
        AND (actor = v_owner OR (source_task.assignee_member_id = actor AND target_task.assignee_member_id = actor))
    ), '[]'::jsonb)
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_project_tasks_with_deps(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.list_project_members(p_bearer bytea, p_project uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_owner uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project;
  IF v_owner IS NULL OR v_owner <> actor THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'roleId', m.id, 'memberId', m.member_id, 'displayName', coalesce(p.stage_name, 'Crew member'),
      'department', m.department, 'roleTitle', m.role_title, 'status', m.status, 'accessTier', m.access_tier
    ) ORDER BY m.created_at DESC)
    FROM mf_engagements.project_member_role m
    LEFT JOIN mf_profile.person_profile p ON p.account_id = m.member_id
    WHERE m.project_id = p_project
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_project_members(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.get_vacancy_capacity(p_bearer bytea, p_opportunity uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_row mf_engagements.vacancy_capacity;
  v_owner uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM mf_opportunities.opportunity WHERE id = p_opportunity;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  IF v_owner <> actor AND NOT EXISTS (
    SELECT 1 FROM mf_engagements.offer o WHERE o.opportunity_id = p_opportunity AND o.candidate_id = actor
  ) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_row FROM mf_engagements.vacancy_capacity WHERE opportunity_id = p_opportunity;
  RETURN jsonb_build_object(
    'opportunityId', p_opportunity,
    'totalHeadcount', coalesce(v_row.total_headcount, 1),
    'filledCount', coalesce(v_row.filled_count, 0),
    'remaining', greatest(0, coalesce(v_row.total_headcount, 1) - coalesce(v_row.filled_count, 0))
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_vacancy_capacity(bytea, uuid) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT EXECUTE ON FUNCTION
      mf_governance.my_capabilities(bytea),
      mf_governance.is_target_hidden(text, uuid),
      mf_governance.list_moderation_cases(bytea),
      mf_governance.list_incidents(bytea),
      mf_governance.resolve_incident(bytea, uuid, text, text),
      mf_engagements.add_document_version(bytea, uuid, text, text, jsonb),
      mf_engagements.list_document_versions(bytea, uuid),
      mf_engagements.update_task_status(bytea, uuid, text),
      mf_engagements.list_project_tasks_with_deps(bytea, uuid),
      mf_engagements.list_project_members(bytea, uuid),
      mf_engagements.get_vacancy_capacity(bytea, uuid)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (36) ON CONFLICT DO NOTHING;
COMMIT;
