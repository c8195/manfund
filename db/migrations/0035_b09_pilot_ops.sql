BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 34) THEN
    RAISE EXCEPTION 'Synthetic schema v34 required for B09 pilot ops';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_pilot;
REVOKE ALL ON SCHEMA mf_pilot FROM PUBLIC;

-- B09 / MASTER.md:47,101,262: Pilot cohorts with explicit observation window.
CREATE TABLE IF NOT EXISTS mf_pilot.pilot_cohort (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  build_sha text NOT NULL CHECK (length(btrim(build_sha)) BETWEEN 7 AND 64),
  target_min_users integer NOT NULL DEFAULT 50 CHECK (target_min_users >= 1),
  target_max_users integer NOT NULL DEFAULT 100 CHECK (target_max_users >= target_min_users),
  target_min_productions integer NOT NULL DEFAULT 5 CHECK (target_min_productions >= 1),
  target_max_productions integer NOT NULL DEFAULT 10 CHECK (target_max_productions >= target_min_productions),
  observation_start_utc timestamptz NOT NULL,
  observation_end_utc timestamptz NOT NULL,
  frozen_at timestamptz NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'FROZEN', 'ACTIVE', 'STOPPED', 'CLOSED')),
  created_by uuid NOT NULL REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (observation_end_utc > observation_start_utc)
);
REVOKE ALL ON TABLE mf_pilot.pilot_cohort FROM PUBLIC;

-- Participating production IDs frozen before measurement (MASTER.md:101).
CREATE TABLE IF NOT EXISTS mf_pilot.pilot_cohort_production (
  cohort_id uuid NOT NULL REFERENCES mf_pilot.pilot_cohort(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE RESTRICT,
  is_synthetic boolean NOT NULL DEFAULT false,
  enrolled_by uuid NOT NULL REFERENCES mf_identity.account(id),
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (cohort_id, project_id)
);
REVOKE ALL ON TABLE mf_pilot.pilot_cohort_production FROM PUBLIC;

-- Append-only adjudication reversals (never silently remove unsuccessful teams!).
CREATE TABLE IF NOT EXISTS mf_pilot.pilot_adjudication_reversal (
  id uuid PRIMARY KEY,
  cohort_id uuid NOT NULL REFERENCES mf_pilot.pilot_cohort(id) ON DELETE CASCADE,
  engagement_id uuid NOT NULL REFERENCES mf_engagements.engagement(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  decided_by uuid NOT NULL REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (cohort_id, engagement_id)
);
REVOKE ALL ON TABLE mf_pilot.pilot_adjudication_reversal FROM PUBLIC;

-- Versioned T14 recomputation snapshots (zero denominator stored as NULL ratio_pct).
CREATE TABLE IF NOT EXISTS mf_pilot.pilot_score_snapshot (
  id uuid PRIMARY KEY,
  cohort_id uuid NOT NULL REFERENCES mf_pilot.pilot_cohort(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number >= 1),
  numerator integer NOT NULL CHECK (numerator >= 0),
  denominator integer NOT NULL CHECK (denominator >= 0),
  ratio_pct numeric(6, 2) NULL,
  passed_60pct boolean NULL,
  excluded_synthetic_count integer NOT NULL DEFAULT 0,
  excluded_reversal_count integer NOT NULL DEFAULT 0,
  computed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (cohort_id, version_number),
  CHECK (denominator = 0 OR ratio_pct IS NOT NULL)
);
REVOKE ALL ON TABLE mf_pilot.pilot_score_snapshot FROM PUBLIC;

-- Append-only backup/restore drill receipts checked by the auto-stop kill-switch.
CREATE TABLE IF NOT EXISTS mf_pilot.pilot_recovery_check (
  id uuid PRIMARY KEY,
  measured_rto_ms integer NOT NULL CHECK (measured_rto_ms >= 0),
  tombstones_verified boolean NOT NULL,
  verified_by uuid NOT NULL REFERENCES mf_identity.account(id),
  notes text NOT NULL DEFAULT '',
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_pilot.pilot_recovery_check FROM PUBLIC;

-- Actual cost ledger vs ₹0/month free-tier target (MASTER.md:276).
CREATE TABLE IF NOT EXISTS mf_pilot.pilot_cost_entry (
  id uuid PRIMARY KEY,
  service_name text NOT NULL CHECK (length(btrim(service_name)) BETWEEN 2 AND 80),
  tier text NOT NULL CHECK (length(btrim(tier)) BETWEEN 1 AND 60),
  monthly_cost_inr numeric(12, 2) NOT NULL CHECK (monthly_cost_inr >= 0),
  free_limit_note text NOT NULL DEFAULT '',
  expiry_date date NULL,
  recorded_by uuid NOT NULL REFERENCES mf_identity.account(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_pilot.pilot_cost_entry FROM PUBLIC;

-- Immutability triggers on append-only pilot ledgers.
DROP TRIGGER IF EXISTS trg_pilot_rev_immutable ON mf_pilot.pilot_adjudication_reversal;
CREATE TRIGGER trg_pilot_rev_immutable BEFORE UPDATE OR DELETE ON mf_pilot.pilot_adjudication_reversal
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

DROP TRIGGER IF EXISTS trg_pilot_snap_immutable ON mf_pilot.pilot_score_snapshot;
CREATE TRIGGER trg_pilot_snap_immutable BEFORE UPDATE OR DELETE ON mf_pilot.pilot_score_snapshot
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

DROP TRIGGER IF EXISTS trg_pilot_rec_immutable ON mf_pilot.pilot_recovery_check;
CREATE TRIGGER trg_pilot_rec_immutable BEFORE UPDATE OR DELETE ON mf_pilot.pilot_recovery_check
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'pilot_cohort', 'pilot_cohort_production', 'pilot_adjudication_reversal',
    'pilot_score_snapshot', 'pilot_recovery_check', 'pilot_cost_entry'
  ] LOOP
    EXECUTE format('ALTER TABLE mf_pilot.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_pilot.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS pilot_cohort_auth ON mf_pilot.pilot_cohort;
CREATE POLICY pilot_cohort_auth ON mf_pilot.pilot_cohort FOR SELECT USING (
  nullif(current_setting('manfund.account_id', true), '') IS NOT NULL
);

DROP POLICY IF EXISTS pilot_snap_auth ON mf_pilot.pilot_score_snapshot;
CREATE POLICY pilot_snap_auth ON mf_pilot.pilot_score_snapshot FOR SELECT USING (
  nullif(current_setting('manfund.account_id', true), '') IS NOT NULL
);

DROP POLICY IF EXISTS pilot_cost_auth ON mf_pilot.pilot_cost_entry;
CREATE POLICY pilot_cost_auth ON mf_pilot.pilot_cost_entry FOR SELECT USING (
  nullif(current_setting('manfund.account_id', true), '') IS NOT NULL
);

DROP POLICY IF EXISTS pilot_rec_auth ON mf_pilot.pilot_recovery_check;
CREATE POLICY pilot_rec_auth ON mf_pilot.pilot_recovery_check FOR SELECT USING (
  nullif(current_setting('manfund.account_id', true), '') IS NOT NULL
);

-- Create cohort (privileged + fresh MFA).
CREATE OR REPLACE FUNCTION mf_pilot.create_cohort(
  p_bearer bytea, p_name text, p_build_sha text,
  p_obs_start timestamptz, p_obs_end timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_row mf_pilot.pilot_cohort;
BEGIN
  INSERT INTO mf_pilot.pilot_cohort(id, name, build_sha, observation_start_utc, observation_end_utc, created_by)
  VALUES (gen_random_uuid(), btrim(p_name), btrim(p_build_sha), p_obs_start, p_obs_end, actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.create', 'ALLOW', 'cohort=' || v_row.id::text);
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.create_cohort(bytea, text, text, timestamptz, timestamptz) FROM PUBLIC;

-- Enroll a production into a cohort (rejects synthetic rows if cohort is ACTIVE).
CREATE OR REPLACE FUNCTION mf_pilot.enroll_production(
  p_bearer bytea, p_cohort uuid, p_project uuid, p_is_synthetic boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_cohort mf_pilot.pilot_cohort;
BEGIN
  SELECT * INTO v_cohort FROM mf_pilot.pilot_cohort WHERE id = p_cohort FOR UPDATE;
  IF v_cohort.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  IF v_cohort.status = 'CLOSED' OR v_cohort.status = 'STOPPED' THEN
    RAISE EXCEPTION 'COHORT_CLOSED' USING ERRCODE = '23P01';
  END IF;
  IF v_cohort.status = 'ACTIVE' AND coalesce(p_is_synthetic, false) THEN
    RAISE EXCEPTION 'SYNTHETIC_EXCLUDED_FROM_LIVE_PILOT' USING ERRCODE = '23514';
  END IF;
  INSERT INTO mf_pilot.pilot_cohort_production(cohort_id, project_id, is_synthetic, enrolled_by)
  VALUES (p_cohort, p_project, coalesce(p_is_synthetic, false), actor)
  ON CONFLICT (cohort_id, project_id) DO NOTHING;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.enroll_production', 'ALLOW',
    'cohort=' || p_cohort::text || ' project=' || p_project::text || ' synthetic=' || coalesce(p_is_synthetic, false)::text);
  RETURN jsonb_build_object('cohortId', p_cohort, 'projectId', p_project, 'isSynthetic', coalesce(p_is_synthetic, false));
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.enroll_production(bytea, uuid, uuid, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_pilot.freeze_cohort(p_bearer bytea, p_cohort uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_row mf_pilot.pilot_cohort;
BEGIN
  UPDATE mf_pilot.pilot_cohort
  SET status = 'FROZEN', frozen_at = coalesce(frozen_at, clock_timestamp())
  WHERE id = p_cohort
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.freeze', 'ALLOW', 'cohort=' || p_cohort::text);
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.freeze_cohort(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_pilot.record_adjudication_reversal(
  p_bearer bytea, p_cohort uuid, p_engagement uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_row mf_pilot.pilot_adjudication_reversal;
BEGIN
  INSERT INTO mf_pilot.pilot_adjudication_reversal(id, cohort_id, engagement_id, reason, decided_by)
  VALUES (gen_random_uuid(), p_cohort, p_engagement, btrim(p_reason), actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.reversal', 'ALLOW', 'eng=' || p_engagement::text);
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.record_adjudication_reversal(bytea, uuid, uuid, text) FROM PUBLIC;

-- T14 / MASTER.md:101,262: Versioned distinct-production 60% pilot success counter.
CREATE OR REPLACE FUNCTION mf_pilot.compute_pilot_score(p_bearer bytea, p_cohort uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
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

  -- Denominator: distinct enrolled non-synthetic productions (never remove unsuccessful teams!).
  SELECT count(DISTINCT project_id)::int INTO v_denom
  FROM mf_pilot.pilot_cohort_production WHERE cohort_id = p_cohort AND NOT is_synthetic;

  SELECT count(DISTINCT project_id)::int INTO v_syn
  FROM mf_pilot.pilot_cohort_production WHERE cohort_id = p_cohort AND is_synthetic;

  SELECT count(*)::int INTO v_rev
  FROM mf_pilot.pilot_adjudication_reversal WHERE cohort_id = p_cohort;

  -- Numerator: distinct non-synthetic enrolled productions with >= 1 MemberReady.v1 inside observation window and not reversed.
  SELECT count(DISTINCT p.project_id)::int INTO v_num
  FROM mf_pilot.pilot_cohort_production p
  WHERE p.cohort_id = p_cohort
    AND NOT p.is_synthetic
    AND EXISTS (
      SELECT 1
      FROM mf_engagements.engagement e
      JOIN mf_platform.outbox_event o
        ON o.event_type = 'MemberReady.v1'
       AND (o.payload->>'engagementId') = e.id::text
      WHERE e.project_id = p.project_id
        AND e.state = 'MEMBER_READY'
        AND e.member_ready_at BETWEEN v_cohort.observation_start_utc AND v_cohort.observation_end_utc
        AND NOT EXISTS (
          SELECT 1 FROM mf_pilot.pilot_adjudication_reversal r
          WHERE r.cohort_id = p_cohort AND r.engagement_id = e.id
        )
    );

  IF v_denom = 0 THEN
    v_ratio := NULL;
    v_passed := NULL;
  ELSE
    v_ratio := round((v_num::numeric * 100.0) / v_denom::numeric, 2);
    v_passed := (v_num::numeric / v_denom::numeric) >= 0.60;
  END IF;

  SELECT coalesce(max(version_number), 0) + 1 INTO v_ver
  FROM mf_pilot.pilot_score_snapshot WHERE cohort_id = p_cohort;

  INSERT INTO mf_pilot.pilot_score_snapshot(
    id, cohort_id, version_number, numerator, denominator, ratio_pct, passed_60pct,
    excluded_synthetic_count, excluded_reversal_count
  ) VALUES (
    gen_random_uuid(), p_cohort, v_ver, v_num, v_denom, v_ratio, v_passed, v_syn, v_rev
  ) RETURNING * INTO v_snap;

  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cohort.score_computed', 'ALLOW',
    'cohort=' || p_cohort::text || ' v=' || v_ver::text || ' score=' || v_num::text || '/' || v_denom::text);

  RETURN jsonb_build_object(
    'snapshot', to_jsonb(v_snap),
    'label', CASE WHEN v_denom = 0 THEN 'UNDEFINED' ELSE v_num::text || '/' || v_denom::text || ' (' || v_ratio::text || '%)' END
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.compute_pilot_score(bytea, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_pilot.record_recovery_check(
  p_bearer bytea, p_rto_ms integer, p_tombstones_verified boolean, p_notes text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_row mf_pilot.pilot_recovery_check;
BEGIN
  INSERT INTO mf_pilot.pilot_recovery_check(id, measured_rto_ms, tombstones_verified, verified_by, notes)
  VALUES (gen_random_uuid(), p_rto_ms, coalesce(p_tombstones_verified, false), actor, left(coalesce(p_notes, ''), 400))
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'recovery.checked', 'ALLOW',
    'rto_ms=' || p_rto_ms::text || ' tombstones=' || coalesce(p_tombstones_verified, false)::text);
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.record_recovery_check(bytea, integer, boolean, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_pilot.record_cost_entry(
  p_bearer bytea, p_service text, p_tier text, p_monthly_inr numeric, p_limit_note text, p_expiry date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_row mf_pilot.pilot_cost_entry;
BEGIN
  INSERT INTO mf_pilot.pilot_cost_entry(id, service_name, tier, monthly_cost_inr, free_limit_note, expiry_date, recorded_by)
  VALUES (gen_random_uuid(), btrim(p_service), btrim(p_tier), p_monthly_inr, left(coalesce(p_limit_note, ''), 300), p_expiry, actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'pilot', 'cost.recorded', 'ALLOW',
    p_service || ' INR=' || p_monthly_inr::text);
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.record_cost_entry(bytea, text, text, numeric, text, date) FROM PUBLIC;

-- MASTER.md:116: Auto-stop kill-switch checking leakage, broken proof, lost recovery, and budget watermark.
CREATE OR REPLACE FUNCTION mf_pilot.evaluate_pilot_kill_switch(p_build_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_open_leaks integer := 0;
  v_gate jsonb;
  v_gate_ok boolean := false;
  v_recovery_ok boolean := false;
  v_budget_paused boolean := false;
  v_reasons text[] := ARRAY[]::text[];
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::int INTO v_open_leaks
  FROM mf_governance.security_incident
  WHERE status = 'OPEN' AND severity IN ('HIGH', 'CRITICAL');
  IF v_open_leaks > 0 THEN v_reasons := array_append(v_reasons, 'OPEN_LEAK_INCIDENT'); END IF;

  v_gate := mf_governance.check_beta_gate(p_build_sha);
  v_gate_ok := coalesce((v_gate->>'enrollmentOpen')::boolean, false);
  IF NOT v_gate_ok THEN v_reasons := array_append(v_reasons, 'BROKEN_OR_MISSING_RELEASE_PROOF'); END IF;

  SELECT EXISTS (
    SELECT 1 FROM mf_pilot.pilot_recovery_check
    WHERE tombstones_verified = true AND checked_at >= clock_timestamp() - interval '7 days'
  ) INTO v_recovery_ok;
  IF NOT v_recovery_ok THEN v_reasons := array_append(v_reasons, 'RECOVERY_CHECK_STALE_OR_MISSING'); END IF;

  SELECT high_watermark_paused INTO v_budget_paused
  FROM mf_governance.cohort_budget_state WHERE id = 1;
  IF coalesce(v_budget_paused, false) THEN v_reasons := array_append(v_reasons, 'COHORT_HIGH_WATERMARK_PAUSED'); END IF;

  RETURN jsonb_build_object(
    'buildSha', btrim(p_build_sha),
    'enrollmentPermitted', (cardinality(v_reasons) = 0),
    'stopReasons', v_reasons,
    'checks', jsonb_build_object(
      'openLeakIncidents', v_open_leaks,
      'releaseGateOpen', v_gate_ok,
      'recoveryFresh', v_recovery_ok,
      'budgetPaused', coalesce(v_budget_paused, false)
    )
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_pilot.evaluate_pilot_kill_switch(text) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_pilot TO mf_auth;
    GRANT SELECT ON mf_pilot.pilot_cohort, mf_pilot.pilot_score_snapshot,
      mf_pilot.pilot_cost_entry, mf_pilot.pilot_recovery_check TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_pilot.create_cohort(bytea, text, text, timestamptz, timestamptz),
      mf_pilot.enroll_production(bytea, uuid, uuid, boolean),
      mf_pilot.freeze_cohort(bytea, uuid),
      mf_pilot.record_adjudication_reversal(bytea, uuid, uuid, text),
      mf_pilot.compute_pilot_score(bytea, uuid),
      mf_pilot.record_recovery_check(bytea, integer, boolean, text),
      mf_pilot.record_cost_entry(bytea, text, text, numeric, text, date),
      mf_pilot.evaluate_pilot_kill_switch(text)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (35) ON CONFLICT DO NOTHING;
COMMIT;
