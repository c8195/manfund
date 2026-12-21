BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 33) THEN
    RAISE EXCEPTION 'Synthetic schema v33 required for B08 incidents/budgets/release';
  END IF;
END
$guard$;

-- MF-149 / MF-174: Private Vault leak & security incident triage (NO automatic ban!).
CREATE TABLE IF NOT EXISTS mf_governance.security_incident (
  id uuid PRIMARY KEY,
  severity text NOT NULL CHECK (severity IN ('LOW', 'MED', 'HIGH', 'CRITICAL')),
  data_category text NOT NULL CHECK (length(btrim(data_category)) BETWEEN 1 AND 80),
  suspected_watermark_alias text NULL,
  project_id uuid NULL REFERENCES mf_opportunities.project(id),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 5 AND 1000),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CONTAINED', 'LEGAL_REVIEW', 'CLOSED')),
  discovered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  contained_at timestamptz NULL,
  revoked_token_count integer NOT NULL DEFAULT 0 CHECK (revoked_token_count >= 0),
  notification_decision text NOT NULL DEFAULT 'PENDING_ASSESSMENT',
  attribution_status text NOT NULL DEFAULT 'PENDING_HUMAN_REVIEW' CHECK (attribution_status IN ('PENDING_HUMAN_REVIEW', 'REVIEWED_NO_BAN', 'REVIEWED_ACTION_LOGGED')),
  opened_by uuid NOT NULL REFERENCES mf_identity.account(id)
);
REVOKE ALL ON TABLE mf_governance.security_incident FROM PUBLIC;

-- MF-178: Singleton cohort & hosting budget circuit-breaker.
CREATE TABLE IF NOT EXISTS mf_governance.cohort_budget_state (
  id integer PRIMARY KEY CHECK (id = 1),
  max_invitations integer NOT NULL DEFAULT 100 CHECK (max_invitations >= 1),
  current_invitations integer NOT NULL DEFAULT 0 CHECK (current_invitations >= 0),
  max_sessions integer NOT NULL DEFAULT 50 CHECK (max_sessions >= 1),
  current_sessions integer NOT NULL DEFAULT 0 CHECK (current_sessions >= 0),
  max_storage_bytes bigint NOT NULL DEFAULT 1073741824 CHECK (max_storage_bytes >= 1),
  current_storage_bytes bigint NOT NULL DEFAULT 0 CHECK (current_storage_bytes >= 0),
  max_reviewer_backlog integer NOT NULL DEFAULT 25 CHECK (max_reviewer_backlog >= 1),
  current_reviewer_backlog integer NOT NULL DEFAULT 0 CHECK (current_reviewer_backlog >= 0),
  remaining_budget_inr numeric(12, 2) NOT NULL DEFAULT 50000 CHECK (remaining_budget_inr >= 0),
  min_budget_reserve_inr numeric(12, 2) NOT NULL DEFAULT 10000 CHECK (min_budget_reserve_inr >= 0),
  high_watermark_paused boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_governance.cohort_budget_state FROM PUBLIC;
INSERT INTO mf_governance.cohort_budget_state(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- MF-182: Default-closed beta release gate tied to EXACT build_sha + distinct approvals.
CREATE TABLE IF NOT EXISTS mf_governance.release_gate (
  build_sha text PRIMARY KEY CHECK (length(btrim(build_sha)) BETWEEN 7 AND 64),
  enrollment_enabled boolean NOT NULL DEFAULT false,
  required_approvals integer NOT NULL DEFAULT 2 CHECK (required_approvals >= 1),
  rollback_owner text NOT NULL DEFAULT 'Founder',
  notes text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_governance.release_gate FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_governance.release_approval (
  build_sha text NOT NULL REFERENCES mf_governance.release_gate(build_sha) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES mf_identity.account(id),
  role_label text NOT NULL CHECK (length(btrim(role_label)) BETWEEN 2 AND 60),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (build_sha, reviewer_id)
);
REVOKE ALL ON TABLE mf_governance.release_approval FROM PUBLIC;

-- MF-183: Versioned public transparency, reporting, appeal, badge & privacy policy.
CREATE TABLE IF NOT EXISTS mf_governance.transparency_policy (
  policy_key text NOT NULL,
  version text NOT NULL,
  title text NOT NULL,
  body_md text NOT NULL,
  contact_route text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (policy_key, version)
);
REVOKE ALL ON TABLE mf_governance.transparency_policy FROM PUBLIC;

INSERT INTO mf_governance.transparency_policy(policy_key, version, title, body_md, contact_route)
VALUES
  ('reporting', '1.0', 'Confidential Reporting & Whistleblowing',
   'Anyone may report misleading roles, abuse, leaks, or safety risks privately. Accused project owners and delegates are automatically excluded from viewing the reporter, case list, or evidence.',
   '/safety'),
  ('appeals', '1.0', 'Moderation Decisions & Independent Appeals',
   'Temporary hides record a plain-language reason and notify the affected creator. Appeals are decided by a different reviewer than the original actor and preserve both decision and reversal.',
   '/transparency'),
  ('badges', '1.0', 'Verification Badges & Automated Signals',
   'Verification badges reflect independently reviewed evidence and expire automatically. Classifier suggestions never cause automatic bans or hiring decisions.',
   '/help'),
  ('privacy', '1.0', 'Privacy Export, Withdrawal & Retention',
   'Export your data, withdraw optional sharing, or request deletion at any time in Security settings. Failed verification items carry a 7-day appeal hold before purge; erased items stay blocked via deletion tombstones after restore.',
   '/settings/security')
ON CONFLICT (policy_key, version) DO NOTHING;

DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'security_incident', 'cohort_budget_state', 'release_gate',
    'release_approval', 'transparency_policy'
  ] LOOP
    EXECUTE format('ALTER TABLE mf_governance.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_governance.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS transparency_public_read ON mf_governance.transparency_policy;
CREATE POLICY transparency_public_read ON mf_governance.transparency_policy FOR SELECT USING (true);

DROP POLICY IF EXISTS budget_read_auth ON mf_governance.cohort_budget_state;
CREATE POLICY budget_read_auth ON mf_governance.cohort_budget_state FOR SELECT USING (
  nullif(current_setting('manfund.account_id', true), '') IS NOT NULL
);

-- MF-149 / MF-174: Open leak/security incident and immediately revoke project preview tokens (no automatic ban!).
CREATE OR REPLACE FUNCTION mf_governance.open_leak_incident(
  p_bearer bytea, p_severity text, p_data_category text,
  p_watermark_alias text, p_project uuid, p_summary text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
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
REVOKE ALL ON FUNCTION mf_governance.open_leak_incident(bytea, text, text, text, uuid, text) FROM PUBLIC;

-- MF-178: Update cohort usage and enforce high-watermark circuit breaker.
CREATE OR REPLACE FUNCTION mf_governance.update_cohort_budget(
  p_bearer bytea, p_invitations integer, p_sessions integer,
  p_storage_bytes bigint, p_backlog integer, p_remaining_inr numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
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
  WHERE id = 1
  RETURNING * INTO v_row;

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
REVOKE ALL ON FUNCTION mf_governance.update_cohort_budget(bytea, integer, integer, bigint, integer, numeric) FROM PUBLIC;

-- MF-182: Release gate tied to exact build_sha + distinct approvals (default CLOSED!).
CREATE OR REPLACE FUNCTION mf_governance.configure_release_gate(
  p_bearer bytea, p_build_sha text, p_enrollment_enabled boolean, p_rollback_owner text, p_notes text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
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
REVOKE ALL ON FUNCTION mf_governance.configure_release_gate(bytea, text, boolean, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.approve_release(
  p_bearer bytea, p_build_sha text, p_role_label text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_cnt integer;
BEGIN
  INSERT INTO mf_governance.release_approval(build_sha, reviewer_id, role_label)
  VALUES (btrim(p_build_sha), actor, btrim(p_role_label))
  ON CONFLICT (build_sha, reviewer_id) DO UPDATE SET role_label = EXCLUDED.role_label, approved_at = clock_timestamp();
  SELECT count(*)::int INTO v_cnt FROM mf_governance.release_approval WHERE build_sha = btrim(p_build_sha);
  PERFORM mf_engagements.append_audit(actor::text, 'release', 'gate.approve', 'ALLOW', 'sha=' || p_build_sha || ' approvals=' || v_cnt::text);
  RETURN jsonb_build_object('buildSha', btrim(p_build_sha), 'approvals', v_cnt);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.approve_release(bytea, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.revoke_release_approval(
  p_bearer bytea, p_build_sha text, p_reviewer uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_cnt integer;
BEGIN
  DELETE FROM mf_governance.release_approval WHERE build_sha = btrim(p_build_sha) AND reviewer_id = p_reviewer;
  SELECT count(*)::int INTO v_cnt FROM mf_governance.release_approval WHERE build_sha = btrim(p_build_sha);
  PERFORM mf_engagements.append_audit(actor::text, 'release', 'gate.revoke', 'ALLOW', 'sha=' || p_build_sha || ' approvals=' || v_cnt::text);
  RETURN jsonb_build_object('buildSha', btrim(p_build_sha), 'approvals', v_cnt);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.revoke_release_approval(bytea, text, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.check_beta_gate(p_build_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_gate mf_governance.release_gate;
  v_cnt integer := 0;
  v_open boolean := false;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_gate FROM mf_governance.release_gate WHERE build_sha = btrim(p_build_sha);
  IF v_gate.build_sha IS NOT NULL THEN
    SELECT count(*)::int INTO v_cnt FROM mf_governance.release_approval WHERE build_sha = v_gate.build_sha;
    v_open := v_gate.enrollment_enabled AND v_cnt >= v_gate.required_approvals;
  END IF;
  RETURN jsonb_build_object(
    'buildSha', btrim(p_build_sha),
    'enrollmentOpen', v_open,
    'approvals', v_cnt,
    'requiredApprovals', coalesce(v_gate.required_approvals, 2),
    'reason', CASE WHEN v_open THEN 'APPROVED' ELSE 'BETA_GATE_CLOSED' END
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.check_beta_gate(text) FROM PUBLIC;

-- MF-123: Durable DENY audit helper for spoofed web-only privileged requests.
CREATE OR REPLACE FUNCTION mf_governance.log_privileged_deny(p_actor text, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN mf_engagements.append_audit(p_actor, 'privileged_web', 'admin.access', 'DENY', left(p_reason, 200));
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.log_privileged_deny(text, text) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT SELECT ON mf_governance.transparency_policy, mf_governance.cohort_budget_state TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_governance.open_leak_incident(bytea, text, text, text, uuid, text),
      mf_governance.update_cohort_budget(bytea, integer, integer, bigint, integer, numeric),
      mf_governance.configure_release_gate(bytea, text, boolean, text, text),
      mf_governance.approve_release(bytea, text, text),
      mf_governance.revoke_release_approval(bytea, text, uuid),
      mf_governance.check_beta_gate(text),
      mf_governance.log_privileged_deny(text, text)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (34) ON CONFLICT DO NOTHING;
COMMIT;
