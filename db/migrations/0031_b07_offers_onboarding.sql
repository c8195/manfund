BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 30) THEN
    RAISE EXCEPTION 'Synthetic schema v30 required for B07 offers/onboarding';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_engagements;
REVOKE ALL ON SCHEMA mf_engagements FROM PUBLIC;

-- MF-092: Separate vacancy headcount tracker so final slot locking is atomic
-- without mutating mf_opportunities.opportunity DDL.
CREATE TABLE IF NOT EXISTS mf_engagements.vacancy_capacity (
  opportunity_id uuid PRIMARY KEY REFERENCES mf_opportunities.opportunity(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  total_headcount integer NOT NULL DEFAULT 1 CHECK (total_headcount BETWEEN 1 AND 500),
  filled_count integer NOT NULL DEFAULT 0 CHECK (filled_count >= 0 AND filled_count <= total_headcount),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_engagements.vacancy_capacity FROM PUBLIC;

-- MF-092: Offer header outside Studio Vault, retaining snapshotted advertised range.
CREATE TABLE IF NOT EXISTS mf_engagements.offer (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  opportunity_id uuid NOT NULL REFERENCES mf_opportunities.opportunity(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  candidate_id uuid NOT NULL REFERENCES mf_identity.account(id),
  department text NOT NULL CHECK (length(btrim(department)) BETWEEN 1 AND 80),
  role_title text NOT NULL CHECK (length(btrim(role_title)) BETWEEN 1 AND 160),
  advertised_pay_status text NOT NULL CHECK (advertised_pay_status IN ('PAID', 'UNPAID')),
  advertised_currency text NULL CHECK (advertised_currency IS NULL OR advertised_currency ~ '^[A-Z]{3}$'),
  advertised_min numeric(12, 2) NULL,
  advertised_max numeric(12, 2) NULL,
  advertised_pay_basis text NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ISSUED', 'ACCEPTED', 'SUPERSEDED', 'CANCELLED')),
  active_version_id uuid NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  issued_at timestamptz NULL,
  accepted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (owner_id <> candidate_id)
);
REVOKE ALL ON TABLE mf_engagements.offer FROM PUBLIC;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_offer_per_application
  ON mf_engagements.offer (application_id)
  WHERE status IN ('DRAFT', 'ISSUED', 'ACCEPTED');

-- MF-092 / MF-093: Immutable append-only offer revisions with SHA-256 terms_hash.
CREATE TABLE IF NOT EXISTS mf_engagements.offer_version (
  id uuid PRIMARY KEY,
  offer_id uuid NOT NULL REFERENCES mf_engagements.offer(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number >= 1),
  engagement_type text NOT NULL CHECK (engagement_type IN ('EMPLOYEE', 'CONTRACT', 'FREELANCE', 'INTERNSHIP', 'VOLUNTEER')),
  negotiated_pay_status text NOT NULL CHECK (negotiated_pay_status IN ('PAID', 'UNPAID')),
  negotiated_currency text NULL CHECK (negotiated_currency IS NULL OR negotiated_currency ~ '^[A-Z]{3}$'),
  negotiated_amount numeric(12, 2) NULL CHECK (negotiated_amount IS NULL OR negotiated_amount >= 0),
  negotiated_pay_basis text NULL CHECK (negotiated_pay_basis IS NULL OR negotiated_pay_basis IN ('HOUR', 'DAY', 'WEEK', 'MONTH', 'PROJECT')),
  compensation_period text NULL,
  duties_summary text NOT NULL CHECK (length(btrim(duties_summary)) BETWEEN 1 AND 2000),
  terms_text text NOT NULL CHECK (length(btrim(terms_text)) BETWEEN 10 AND 8000),
  terms_hash text NOT NULL CHECK (terms_hash ~ '^[a-f0-9]{64}$'),
  local_deadline text NULL,
  deadline_timezone text NULL,
  deadline_utc timestamptz NULL,
  created_by uuid NOT NULL REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (offer_id, version_number),
  CHECK (negotiated_pay_status = 'UNPAID' OR (negotiated_currency IS NOT NULL AND negotiated_amount IS NOT NULL AND negotiated_pay_basis IS NOT NULL))
);
REVOKE ALL ON TABLE mf_engagements.offer_version FROM PUBLIC;

-- MF-093: Immutable legal acceptance record tied to exact offer_version_id + terms_hash.
CREATE TABLE IF NOT EXISTS mf_engagements.offer_acceptance (
  id uuid PRIMARY KEY,
  offer_id uuid NOT NULL REFERENCES mf_engagements.offer(id) ON DELETE CASCADE,
  offer_version_id uuid NOT NULL UNIQUE REFERENCES mf_engagements.offer_version(id) ON DELETE RESTRICT,
  candidate_id uuid NOT NULL REFERENCES mf_identity.account(id),
  terms_hash text NOT NULL CHECK (terms_hash ~ '^[a-f0-9]{64}$'),
  accepted_offer_version integer NOT NULL CHECK (accepted_offer_version >= 1),
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  auth_method text NOT NULL DEFAULT 'SESSION',
  signature_provider text NOT NULL DEFAULT 'MANFUND_INTERNAL',
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_engagements.offer_acceptance FROM PUBLIC;

-- MF-094: Engagement onboarding case created OUTSIDE protected Vault content.
CREATE TABLE IF NOT EXISTS mf_engagements.engagement (
  id uuid PRIMARY KEY,
  offer_acceptance_id uuid NOT NULL UNIQUE REFERENCES mf_engagements.offer_acceptance(id) ON DELETE RESTRICT,
  offer_id uuid NOT NULL REFERENCES mf_engagements.offer(id) ON DELETE RESTRICT,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE RESTRICT,
  opportunity_id uuid NOT NULL REFERENCES mf_opportunities.opportunity(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE RESTRICT,
  vault_id uuid NOT NULL REFERENCES mf_vault.studio_vault(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  candidate_id uuid NOT NULL REFERENCES mf_identity.account(id),
  department text NOT NULL,
  role_title text NOT NULL,
  state text NOT NULL DEFAULT 'PENDING_ONBOARDING' CHECK (state IN ('PENDING_ONBOARDING', 'DEADLINE_REVIEW', 'ONBOARDING_CLOSED', 'ESCALATED', 'MEMBER_READY')),
  current_step integer NOT NULL DEFAULT 0 CHECK (current_step BETWEEN 0 AND 8),
  confidential_required boolean NOT NULL DEFAULT false,
  confidential_capability text NOT NULL DEFAULT 'NOT_CHECKED' CHECK (confidential_capability IN ('NOT_CHECKED', 'ROUTINE_ONLY', 'CONFIDENTIAL_READY', 'GAP_PENDING')),
  deadline_local text NOT NULL,
  deadline_timezone text NOT NULL,
  deadline_utc timestamptz NOT NULL,
  owner_approved_step6_at timestamptz NULL,
  owner_approved_ready_at timestamptz NULL,
  member_ready_at timestamptz NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (owner_id <> candidate_id),
  CHECK (state <> 'MEMBER_READY' OR (current_step = 8 AND owner_approved_ready_at IS NOT NULL AND member_ready_at IS NOT NULL))
);
REVOKE ALL ON TABLE mf_engagements.engagement FROM PUBLIC;

-- MF-094 / MASTER.md:98: Unique completed step receipt per (engagement_id, step).
CREATE TABLE IF NOT EXISTS mf_engagements.onboarding_step_receipt (
  id uuid PRIMARY KEY,
  engagement_id uuid NOT NULL REFERENCES mf_engagements.engagement(id) ON DELETE CASCADE,
  step integer NOT NULL CHECK (step BETWEEN 1 AND 8),
  outcome text NOT NULL CHECK (outcome IN ('COMPLETED', 'GAP_RECORDED')),
  actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  evidence_digest text NULL CHECK (evidence_digest IS NULL OR evidence_digest ~ '^[a-f0-9]{64}$'),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (engagement_id, step)
);
REVOKE ALL ON TABLE mf_engagements.onboarding_step_receipt FROM PUBLIC;

-- Append-only history capturing Step 4 declines, retries, and browser capability checks.
CREATE TABLE IF NOT EXISTS mf_engagements.onboarding_step_event (
  id uuid PRIMARY KEY,
  engagement_id uuid NOT NULL REFERENCES mf_engagements.engagement(id) ON DELETE CASCADE,
  step integer NOT NULL CHECK (step BETWEEN 1 AND 8),
  outcome text NOT NULL CHECK (outcome IN ('COMPLETED', 'DECLINED_PENDING', 'GAP_RECORDED', 'DEADLINE_TRIGGERED')),
  actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_engagements.onboarding_step_event FROM PUBLIC;

-- MF-094 / MASTER.md:100: Owner deadline decisions (expiry never cancels accepted offer).
CREATE TABLE IF NOT EXISTS mf_engagements.deadline_decision (
  id uuid PRIMARY KEY,
  engagement_id uuid NOT NULL REFERENCES mf_engagements.engagement(id) ON DELETE CASCADE,
  decision text NOT NULL CHECK (decision IN ('EXTEND_DEADLINE', 'CLOSE_ONBOARDING', 'ESCALATE')),
  previous_deadline_utc timestamptz NOT NULL,
  new_deadline_local text NULL,
  new_deadline_timezone text NULL,
  new_deadline_utc timestamptz NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  decided_by uuid NOT NULL REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (decision <> 'EXTEND_DEADLINE' OR (new_deadline_utc IS NOT NULL AND new_deadline_utc > previous_deadline_utc))
);
REVOKE ALL ON TABLE mf_engagements.deadline_decision FROM PUBLIC;

-- Immutability trigger for append-only B07 ledger tables.
CREATE OR REPLACE FUNCTION mf_engagements.forbid_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_LEDGER_ROW' USING ERRCODE = '42501';
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.forbid_mutation() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_offer_version_immutable ON mf_engagements.offer_version;
CREATE TRIGGER trg_offer_version_immutable BEFORE UPDATE OR DELETE ON mf_engagements.offer_version
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

DROP TRIGGER IF EXISTS trg_offer_acceptance_immutable ON mf_engagements.offer_acceptance;
CREATE TRIGGER trg_offer_acceptance_immutable BEFORE UPDATE OR DELETE ON mf_engagements.offer_acceptance
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

DROP TRIGGER IF EXISTS trg_step_receipt_immutable ON mf_engagements.onboarding_step_receipt;
CREATE TRIGGER trg_step_receipt_immutable BEFORE UPDATE OR DELETE ON mf_engagements.onboarding_step_receipt
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

DROP TRIGGER IF EXISTS trg_step_event_immutable ON mf_engagements.onboarding_step_event;
CREATE TRIGGER trg_step_event_immutable BEFORE UPDATE OR DELETE ON mf_engagements.onboarding_step_event
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

DROP TRIGGER IF EXISTS trg_deadline_decision_immutable ON mf_engagements.deadline_decision;
CREATE TRIGGER trg_deadline_decision_immutable BEFORE UPDATE OR DELETE ON mf_engagements.deadline_decision
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

-- Enable + force RLS across every B07 offers/onboarding table.
DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'vacancy_capacity', 'offer', 'offer_version', 'offer_acceptance',
    'engagement', 'onboarding_step_receipt', 'onboarding_step_event', 'deadline_decision'
  ] LOOP
    EXECUTE format('ALTER TABLE mf_engagements.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_engagements.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS vc_owner_or_public ON mf_engagements.vacancy_capacity;
CREATE POLICY vc_owner_or_public ON mf_engagements.vacancy_capacity FOR SELECT USING (
  owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR EXISTS (SELECT FROM mf_engagements.offer o WHERE o.opportunity_id = vacancy_capacity.opportunity_id AND o.candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
);

DROP POLICY IF EXISTS offer_party_select ON mf_engagements.offer;
CREATE POLICY offer_party_select ON mf_engagements.offer FOR SELECT USING (
  owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR (candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid AND status <> 'DRAFT')
);

DROP POLICY IF EXISTS offer_version_party_select ON mf_engagements.offer_version;
CREATE POLICY offer_version_party_select ON mf_engagements.offer_version FOR SELECT USING (
  EXISTS (SELECT FROM mf_engagements.offer o WHERE o.id = offer_version.offer_id AND (
    o.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR (o.candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid AND o.status <> 'DRAFT')
  ))
);

DROP POLICY IF EXISTS offer_acceptance_party_select ON mf_engagements.offer_acceptance;
CREATE POLICY offer_acceptance_party_select ON mf_engagements.offer_acceptance FOR SELECT USING (
  candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR EXISTS (SELECT FROM mf_engagements.offer o WHERE o.id = offer_acceptance.offer_id AND o.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
);

DROP POLICY IF EXISTS engagement_party_select ON mf_engagements.engagement;
CREATE POLICY engagement_party_select ON mf_engagements.engagement FOR SELECT USING (
  owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
);

DROP POLICY IF EXISTS step_receipt_party_select ON mf_engagements.onboarding_step_receipt;
CREATE POLICY step_receipt_party_select ON mf_engagements.onboarding_step_receipt FOR SELECT USING (
  EXISTS (SELECT FROM mf_engagements.engagement e WHERE e.id = onboarding_step_receipt.engagement_id AND (
    e.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR e.candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  ))
);

DROP POLICY IF EXISTS step_event_party_select ON mf_engagements.onboarding_step_event;
CREATE POLICY step_event_party_select ON mf_engagements.onboarding_step_event FOR SELECT USING (
  EXISTS (SELECT FROM mf_engagements.engagement e WHERE e.id = onboarding_step_event.engagement_id AND (
    e.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR e.candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  ))
);

DROP POLICY IF EXISTS deadline_decision_party_select ON mf_engagements.deadline_decision;
CREATE POLICY deadline_decision_party_select ON mf_engagements.deadline_decision FOR SELECT USING (
  EXISTS (SELECT FROM mf_engagements.engagement e WHERE e.id = deadline_decision.engagement_id AND (
    e.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR e.candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  ))
);

-- Shared session guard for B07 RPCs (rejects revoked sessions, epoch mismatch, suspended accounts).
CREATE OR REPLACE FUNCTION mf_engagements.require_active_actor(p_bearer bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR p_bearer IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = p_bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.require_active_actor(bytea) FROM PUBLIC;

-- Fresh non-revoked MFA guard (Step 2 + confidential Vault ops).
CREATE OR REPLACE FUNCTION mf_engagements.require_fresh_mfa_actor(p_bearer bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid;
BEGIN
  actor := mf_engagements.require_active_actor(p_bearer);
  IF NOT EXISTS (
    SELECT FROM mf_identity.session s
    JOIN mf_identity.mfa_assertion m
      ON m.session_id = s.id AND m.account_id = s.account_id
     AND m.issuer = s.issuer AND m.subject = s.subject AND m.audience = s.audience
    WHERE s.token_sha256 = p_bearer
      AND s.account_id = actor
      AND m.revoked_at IS NULL
      AND m.verified_at BETWEEN clock_timestamp() - interval '5 minutes' AND clock_timestamp()
      AND m.expires_at > clock_timestamp()
      AND m.amr && ARRAY['totp', 'otp', 'mfa']
  ) THEN
    RAISE EXCEPTION 'MFA_STEP_UP_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.require_fresh_mfa_actor(bytea) FROM PUBLIC;

-- MF-133: Hash-chained append-only audit helper writing to mf_platform.audit_event.
-- Uses pg_advisory_xact_lock so concurrent writes maintain an unbroken chain.
CREATE OR REPLACE FUNCTION mf_engagements.append_audit(
  p_actor text, p_scope text, p_action text, p_result text, p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_id uuid := gen_random_uuid();
  v_prev text;
  v_hash text;
  v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM pg_advisory_xact_lock(99133001);
  SELECT entry_hash INTO v_prev FROM mf_platform.audit_event ORDER BY seq DESC LIMIT 1;
  v_prev := coalesce(v_prev, repeat('0', 64));
  v_hash := encode(sha256(convert_to(
    v_id::text || '|' || coalesce(p_actor, 'unknown') || '|' || coalesce(p_scope, '') || '|' ||
    coalesce(p_action, '') || '|' || coalesce(p_result, 'DENY') || '|' ||
    left(coalesce(p_reason, ''), 400) || '|' || v_prev, 'UTF8')), 'hex');
  INSERT INTO mf_platform.audit_event(id, actor_id, scope, action, result, reason, prev_hash, entry_hash, created_at)
  VALUES (v_id, coalesce(p_actor, 'unknown'), p_scope, p_action, p_result, left(coalesce(p_reason, ''), 400), v_prev, v_hash, v_now);
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.append_audit(text, text, text, text, text) FROM PUBLIC;

-- Set or update opportunity vacancy headcount (owner only; cannot shrink below filled_count).
CREATE OR REPLACE FUNCTION mf_engagements.set_vacancy_headcount(
  p_bearer bytea, p_opportunity uuid, p_total integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_owner uuid;
  v_row mf_engagements.vacancy_capacity;
BEGIN
  SELECT owner_id INTO v_owner FROM mf_opportunities.opportunity WHERE id = p_opportunity;
  IF v_owner IS NULL OR v_owner <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_total IS NULL OR p_total < 1 OR p_total > 500 THEN
    RAISE EXCEPTION 'INVALID_HEADCOUNT' USING ERRCODE = '22023';
  END IF;
  INSERT INTO mf_engagements.vacancy_capacity(opportunity_id, owner_id, total_headcount, filled_count)
  VALUES (p_opportunity, actor, p_total, 0)
  ON CONFLICT (opportunity_id) DO UPDATE
    SET total_headcount = EXCLUDED.total_headcount,
        version = mf_engagements.vacancy_capacity.version + 1,
        updated_at = clock_timestamp()
    WHERE mf_engagements.vacancy_capacity.filled_count <= EXCLUDED.total_headcount
  RETURNING * INTO v_row;
  IF v_row.opportunity_id IS NULL THEN
    RAISE EXCEPTION 'HEADCOUNT_BELOW_FILLED' USING ERRCODE = '23P01';
  END IF;
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.set_vacancy_headcount(bytea, uuid, integer) FROM PUBLIC;

-- MF-092: Draft or append a new revision of an offer outside Studio Vault.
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
BEGIN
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

  IF p_offer IS NULL THEN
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
    p_compensation_period, btrim(p_duties), btrim(p_terms_text), p_terms_hash,
    p_local_deadline, p_deadline_timezone, p_deadline_utc, actor
  ) RETURNING * INTO v_ver;

  -- Changing terms on an ISSUED offer moves it back to DRAFT / bumps version so old acceptance previews are invalidated.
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

-- MF-092: Issue offer only after verified gov ID + live match, ready Vault, and deadline.
CREATE OR REPLACE FUNCTION mf_engagements.issue_offer(
  p_bearer bytea, p_offer uuid, p_expected_version integer,
  p_local_deadline text, p_deadline_timezone text, p_deadline_utc timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_offer mf_engagements.offer;
  v_app mf_hiring.application;
  v_ver mf_engagements.offer_version;
  v_vault_status text;
  v_cap mf_engagements.vacancy_capacity;
  v_event_id text;
BEGIN
  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer;
  IF v_offer.id IS NULL OR v_offer.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Consistent lock ordering: vacancy_capacity -> offer -> application (MASTER.md:98).
  INSERT INTO mf_engagements.vacancy_capacity(opportunity_id, owner_id, total_headcount, filled_count)
  VALUES (v_offer.opportunity_id, v_offer.owner_id, 1, 0)
  ON CONFLICT (opportunity_id) DO NOTHING;
  SELECT * INTO v_cap FROM mf_engagements.vacancy_capacity WHERE opportunity_id = v_offer.opportunity_id FOR UPDATE;
  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer FOR UPDATE;
  SELECT * INTO v_app FROM mf_hiring.application WHERE id = v_offer.application_id FOR UPDATE;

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

  -- Reject unresolved provisional candidate even with a ready Studio Vault! (MASTER.md:91 / T08)
  IF v_app.qualifying_basis = 'PROVISIONAL_PENDING_REVIEW' THEN
    IF NOT EXISTS (
      SELECT FROM mf_hiring.qualification q
      WHERE q.account_id = v_offer.candidate_id
        AND q.kind = 'ASSESSMENT'
        AND q.status = 'VERIFIED'
        AND (q.valid_until IS NULL OR q.valid_until > clock_timestamp())
    ) THEN
      PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
        'offer.issue', 'DENY', 'PROVISIONAL_UNRESOLVED');
      RAISE EXCEPTION 'PROVISIONAL_CANDIDATE_UNRESOLVED' USING ERRCODE = '23P01';
    END IF;
  END IF;

  -- Require verified government identity qualification not expired.
  IF NOT EXISTS (
    SELECT FROM mf_hiring.qualification q
    WHERE q.account_id = v_offer.candidate_id
      AND q.kind = 'IDENTITY'
      AND q.status = 'VERIFIED'
      AND q.valid_until > clock_timestamp()
  ) THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
      'offer.issue', 'DENY', 'CANDIDATE_ID_NOT_VERIFIED');
    RAISE EXCEPTION 'CANDIDATE_ID_NOT_VERIFIED' USING ERRCODE = '23P01';
  END IF;

  -- Require ready Studio Vault on the project.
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

  -- Append an issued snapshot with authoritative deadline if the active version lacked it.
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

-- MF-093 / MASTER.md:92-94: Atomic offer acceptance + PENDING_ONBOARDING creation + zero file grant.
CREATE OR REPLACE FUNCTION mf_engagements.accept_offer(
  p_bearer bytea, p_offer uuid, p_expected_version integer,
  p_terms_hash text, p_idem_key text, p_request_digest text, p_auth_method text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_route text := 'POST /offers/' || p_offer::text || '/accept';
  v_idem mf_platform.idempotency_key;
  v_offer mf_engagements.offer;
  v_ver mf_engagements.offer_version;
  v_cap mf_engagements.vacancy_capacity;
  v_vault_id uuid;
  v_vault_status text;
  v_accept mf_engagements.offer_acceptance;
  v_eng mf_engagements.engagement;
  v_result jsonb;
  v_event_id text;
BEGIN
  IF nullif(btrim(p_idem_key), '') IS NULL THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED' USING ERRCODE = '22023';
  END IF;

  -- Check persisted idempotency replay FIRST (MF-015 / MF-093 / MASTER.md:94).
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text || '::' || v_route || '::' || p_idem_key, 99093));
  SELECT * INTO v_idem FROM mf_platform.idempotency_key
  WHERE actor_id = actor::text AND route = v_route AND idempotency_key = p_idem_key;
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

  -- Lock vacancy_capacity -> offer in deterministic order to prevent final-slot double consumption!
  SELECT * INTO v_cap FROM mf_engagements.vacancy_capacity WHERE opportunity_id = v_offer.opportunity_id FOR UPDATE;
  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer FOR UPDATE;

  IF v_offer.status <> 'ISSUED' THEN
    RAISE EXCEPTION 'OFFER_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  IF p_expected_version IS NULL OR v_offer.version <> p_expected_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
  END IF;
  SELECT * INTO v_ver FROM mf_engagements.offer_version WHERE id = v_offer.active_version_id;
  IF v_ver.id IS NULL OR v_ver.terms_hash <> p_terms_hash THEN
    RAISE EXCEPTION 'TERMS_HASH_MISMATCH' USING ERRCODE = '23P01';
  END IF;

  -- Recheck verified identity still valid at acceptance time (T08).
  IF NOT EXISTS (
    SELECT FROM mf_hiring.qualification q
    WHERE q.account_id = actor AND q.kind = 'IDENTITY' AND q.status = 'VERIFIED' AND q.valid_until > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'CANDIDATE_ID_REVOKED_OR_EXPIRED' USING ERRCODE = '23P01';
  END IF;

  SELECT id, status INTO v_vault_id, v_vault_status FROM mf_vault.studio_vault WHERE project_id = v_offer.project_id;
  IF v_vault_id IS NULL OR v_vault_status <> 'READY' THEN
    RAISE EXCEPTION 'VAULT_NOT_READY' USING ERRCODE = '23P01';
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
    v_offer.version, p_idem_key, coalesce(nullif(btrim(p_auth_method), ''), 'SESSION'), 'MANFUND_INTERNAL'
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
  VALUES (actor::text, v_route, p_idem_key, p_request_digest, 201, v_result);

  RETURN v_result;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.accept_offer(bytea, uuid, integer, text, text, text, text) FROM PUBLIC;

-- MF-094: Strict ordered 8-step onboarding progression with authoritative server deadline race check.
CREATE OR REPLACE FUNCTION mf_engagements.advance_onboarding_step(
  p_bearer bytea,
  p_engagement uuid,
  p_step integer,
  p_outcome text,
  p_expected_version integer,
  p_detail jsonb,
  p_evidence_digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_eng mf_engagements.engagement;
  v_event_id text;
  v_is_owner boolean;
  v_is_cand boolean;
  v_cap text;
  v_next_state text;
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

  -- Authoritative server-time deadline race check (MASTER.md:100 / T09).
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

  -- Strict sequential ordering.
  IF p_step <> v_eng.current_step + 1 THEN
    RAISE EXCEPTION 'OUT_OF_ORDER_STEP' USING ERRCODE = '23P01';
  END IF;

  -- Role separation per step.
  IF p_step IN (1, 2, 3, 4, 5, 7) AND NOT v_is_cand THEN
    RAISE EXCEPTION 'CANDIDATE_ACTION_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_step = 6 AND NOT v_is_owner THEN
    RAISE EXCEPTION 'OWNER_AUTHORIZATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  -- Step 2: Additional fresh MFA verification for Studio Vault.
  IF p_step = 2 THEN
    PERFORM mf_engagements.require_fresh_mfa_actor(p_bearer);
  END IF;

  -- Step 4: Declining consent keeps onboarding pending without cancelling the offer!
  IF p_step = 4 AND p_outcome = 'DECLINED_PENDING' THEN
    INSERT INTO mf_engagements.onboarding_step_event(id, engagement_id, step, outcome, actor_id, note)
    VALUES (gen_random_uuid(), v_eng.id, 4, 'DECLINED_PENDING', actor, left(coalesce(p_detail->>'note', 'Agreement declined; pending retry'), 500));
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
      'onboarding.step4_declined', 'HOLD', 'engagement=' || v_eng.id::text);
    RETURN jsonb_build_object('engagement', to_jsonb(v_eng), 'pendingReason', 'CONSENT_DECLINED');
  END IF;

  -- Step 5: Browser capability check (routine allowed on phone/desktop; confidential requires lockdown proof).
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
    -- Emit MemberReady.v1 ONLY on step 8 + owner approval (MASTER.md:93,99).
    IF NOT v_is_owner THEN
      RAISE EXCEPTION 'OWNER_APPROVAL_REQUIRED_FOR_READY' USING ERRCODE = '42501';
    END IF;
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

-- Owner deadline decisions (EXTEND_DEADLINE / CLOSE_ONBOARDING / ESCALATE).
CREATE OR REPLACE FUNCTION mf_engagements.decide_deadline(
  p_bearer bytea, p_engagement uuid, p_decision text,
  p_new_deadline_local text, p_timezone text, p_new_deadline_utc timestamptz,
  p_reason text, p_expected_version integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_eng mf_engagements.engagement;
  v_dec mf_engagements.deadline_decision;
BEGIN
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
  IF p_decision = 'EXTEND_DEADLINE' AND (p_new_deadline_utc IS NULL OR p_new_deadline_utc <= clock_timestamp() OR p_new_deadline_utc <= v_eng.deadline_utc) THEN
    RAISE EXCEPTION 'INVALID_EXTENSION_DEADLINE' USING ERRCODE = '22023';
  END IF;

  INSERT INTO mf_engagements.deadline_decision(
    id, engagement_id, decision, previous_deadline_utc,
    new_deadline_local, new_deadline_timezone, new_deadline_utc, reason, decided_by
  ) VALUES (
    gen_random_uuid(), v_eng.id, p_decision, v_eng.deadline_utc,
    CASE WHEN p_decision = 'EXTEND_DEADLINE' THEN btrim(p_new_deadline_local) ELSE NULL END,
    CASE WHEN p_decision = 'EXTEND_DEADLINE' THEN btrim(p_timezone) ELSE NULL END,
    CASE WHEN p_decision = 'EXTEND_DEADLINE' THEN p_new_deadline_utc ELSE NULL END,
    btrim(p_reason), actor
  ) RETURNING * INTO v_dec;

  UPDATE mf_engagements.engagement
  SET state = CASE p_decision
        WHEN 'EXTEND_DEADLINE' THEN 'PENDING_ONBOARDING'
        WHEN 'CLOSE_ONBOARDING' THEN 'ONBOARDING_CLOSED'
        ELSE 'ESCALATED' END,
      deadline_local = CASE WHEN p_decision = 'EXTEND_DEADLINE' THEN btrim(p_new_deadline_local) ELSE deadline_local END,
      deadline_timezone = CASE WHEN p_decision = 'EXTEND_DEADLINE' THEN btrim(p_timezone) ELSE deadline_timezone END,
      deadline_utc = CASE WHEN p_decision = 'EXTEND_DEADLINE' THEN p_new_deadline_utc ELSE deadline_utc END,
      version = version + 1,
      updated_at = clock_timestamp()
  WHERE id = v_eng.id
  RETURNING * INTO v_eng;

  IF p_decision = 'ESCALATE' THEN
    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
    VALUES ('onboarding.escalated:' || v_dec.id::text, 'OnboardingEscalated.v1',
      jsonb_build_object('engagementId', v_eng.id, 'projectId', v_eng.project_id, 'reason', left(p_reason, 200)))
    ON CONFLICT (event_id) DO NOTHING;
  END IF;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
    'onboarding.deadline_' || lower(p_decision), 'ALLOW', 'engagement=' || v_eng.id::text);

  RETURN jsonb_build_object('engagement', to_jsonb(v_eng), 'decision', to_jsonb(v_dec));
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.decide_deadline(bytea, uuid, text, text, text, timestamptz, text, integer) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_engagements TO mf_auth;
    GRANT SELECT ON mf_engagements.vacancy_capacity, mf_engagements.offer, mf_engagements.offer_version,
      mf_engagements.offer_acceptance, mf_engagements.engagement,
      mf_engagements.onboarding_step_receipt, mf_engagements.onboarding_step_event,
      mf_engagements.deadline_decision TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_engagements.require_active_actor(bytea),
      mf_engagements.set_vacancy_headcount(bytea, uuid, integer),
      mf_engagements.upsert_offer_draft(bytea, uuid, uuid, integer, text, text, text, numeric, text, text, text, text, text, text, text, timestamptz),
      mf_engagements.issue_offer(bytea, uuid, integer, text, text, timestamptz),
      mf_engagements.accept_offer(bytea, uuid, integer, text, text, text, text),
      mf_engagements.advance_onboarding_step(bytea, uuid, integer, text, integer, jsonb, text),
      mf_engagements.decide_deadline(bytea, uuid, text, text, text, timestamptz, text, integer)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (31) ON CONFLICT DO NOTHING;
COMMIT;
