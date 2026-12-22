BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 38) THEN
    RAISE EXCEPTION 'Synthetic schema v38 required for Phase L3 Vault ops';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_prodops;
REVOKE ALL ON SCHEMA mf_prodops FROM PUBLIC;

-- MF-135: Project lifecycle & production lock baseline
CREATE TABLE IF NOT EXISTS mf_prodops.production_baseline (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  phase text NOT NULL DEFAULT 'PRE_PRODUCTION' CHECK (phase IN ('DEVELOPMENT', 'PRE_PRODUCTION', 'PRODUCTION_LOCKED', 'POST_PRODUCTION', 'WRAPPED')),
  baseline_label text NOT NULL CHECK (char_length(btrim(baseline_label)) BETWEEN 2 AND 80),
  locked_at timestamptz,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-134: Document version change approval
CREATE TABLE IF NOT EXISTS mf_prodops.doc_change_approval (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  document_id uuid NOT NULL,
  requested_by uuid NOT NULL REFERENCES mf_identity.account(id),
  approver_id uuid REFERENCES mf_identity.account(id),
  change_summary text NOT NULL CHECK (char_length(btrim(change_summary)) >= 5),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_at timestamptz,
  CHECK (approver_id IS NULL OR approver_id <> requested_by)
);

-- MF-138: Autosave conflict resolution & recoverable draft buffer
CREATE TABLE IF NOT EXISTS mf_prodops.draft_autosave (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  resource_key text NOT NULL CHECK (char_length(btrim(resource_key)) BETWEEN 2 AND 120),
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (account_id, resource_key)
);

-- MF-141 / MF-142 / MF-154: Non-transactional budgets & expense claims (NO payment execution, two-person approval, zero self-approval!)
CREATE TABLE IF NOT EXISTS mf_prodops.budget_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  department text NOT NULL,
  category text NOT NULL,
  planned_amount numeric(14,2) NOT NULL CHECK (planned_amount >= 0),
  currency text NOT NULL DEFAULT 'INR',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_prodops.expense_claim (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  budget_line_id uuid REFERENCES mf_prodops.budget_line(id),
  claimant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  description text NOT NULL CHECK (char_length(btrim(description)) >= 5),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR',
  receipt_sha256 text NOT NULL CHECK (char_length(receipt_sha256) = 64),
  anomaly_review_flag text NOT NULL DEFAULT 'NONE' CHECK (anomaly_review_flag IN ('NONE', 'REVIEW_REQUIRED_NOT_FRAUD_VERDICT')),
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'FIRST_APPROVED', 'APPROVED_NO_PAYOUT', 'REJECTED')),
  first_approver_id uuid REFERENCES mf_identity.account(id),
  second_approver_id uuid REFERENCES mf_identity.account(id),
  payment_execution_enabled boolean NOT NULL DEFAULT false CHECK (payment_execution_enabled = false),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (first_approver_id IS NULL OR first_approver_id <> claimant_id),
  CHECK (second_approver_id IS NULL OR (second_approver_id <> claimant_id AND second_approver_id <> first_approver_id))
);

-- MF-146: Consent-first opt-in attendance (ADR-019: NO biometrics or selfies!)
CREATE TABLE IF NOT EXISTS mf_prodops.attendance_checkin (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  shoot_date date NOT NULL,
  consent_opt_in boolean NOT NULL CHECK (consent_opt_in = true),
  biometric_collected boolean NOT NULL DEFAULT false CHECK (biometric_collected = false),
  check_in_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (project_id, account_id, shoot_date)
);

-- MF-152: Visual lookbook / short mood reel embed metadata
CREATE TABLE IF NOT EXISTS mf_prodops.lookbook_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 100),
  embed_url text NOT NULL CHECK (embed_url ~ '^https://(www\.)?(youtube\.com|youtu\.be|vimeo\.com)/[^@\s]+$'),
  rights_note text NOT NULL DEFAULT 'Reference embed only',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-139: Activity timeline events (non-financial)
CREATE TABLE IF NOT EXISTS mf_prodops.activity_event (
  id bigserial PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  event_type text NOT NULL,
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_expense_project ON mf_prodops.expense_claim(project_id, status);
CREATE INDEX IF NOT EXISTS idx_attendance_proj_date ON mf_prodops.attendance_checkin(project_id, shoot_date);
CREATE INDEX IF NOT EXISTS idx_activity_proj ON mf_prodops.activity_event(project_id, created_at DESC);

DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'production_baseline','doc_change_approval','draft_autosave',
    'budget_line','expense_claim','attendance_checkin','lookbook_item','activity_event'
  ] LOOP
    EXECUTE format('REVOKE ALL ON TABLE mf_prodops.%I FROM PUBLIC', tbl);
    EXECUTE format('ALTER TABLE mf_prodops.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_prodops.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS baseline_proj ON mf_prodops.production_baseline;
CREATE POLICY baseline_proj ON mf_prodops.production_baseline FOR ALL
  USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS doc_appr_rw ON mf_prodops.doc_change_approval;
CREATE POLICY doc_appr_rw ON mf_prodops.doc_change_approval FOR ALL
  USING (requested_by = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = doc_change_approval.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (requested_by = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = doc_change_approval.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS autosave_own ON mf_prodops.draft_autosave;
CREATE POLICY autosave_own ON mf_prodops.draft_autosave FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS budget_owner ON mf_prodops.budget_line;
CREATE POLICY budget_owner ON mf_prodops.budget_line FOR ALL
  USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS expense_rw ON mf_prodops.expense_claim;
CREATE POLICY expense_rw ON mf_prodops.expense_claim FOR ALL
  USING (claimant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR first_approver_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR second_approver_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = expense_claim.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (claimant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = expense_claim.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS attendance_own ON mf_prodops.attendance_checkin;
CREATE POLICY attendance_own ON mf_prodops.attendance_checkin FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = attendance_checkin.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS lookbook_rw ON mf_prodops.lookbook_item;
CREATE POLICY lookbook_rw ON mf_prodops.lookbook_item FOR ALL
  USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS activity_rw ON mf_prodops.activity_event;
CREATE POLICY activity_rw ON mf_prodops.activity_event FOR ALL
  USING (actor_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = activity_event.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (actor_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- MF-142: Two-person expense approval RPC (zero self-approval, never executes payments!)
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
  IF c.claimant_id = actor THEN RAISE EXCEPTION 'SELF_APPROVAL_DENIED' USING ERRCODE = '42501'; END IF;
  IF p_stage = 1 AND c.status = 'SUBMITTED' THEN
    UPDATE mf_prodops.expense_claim SET first_approver_id = actor, status = 'FIRST_APPROVED', updated_at = clock_timestamp() WHERE id = p_claim_id;
    RETURN jsonb_build_object('id', p_claim_id, 'status', 'FIRST_APPROVED', 'paymentExecuted', false);
  ELSIF p_stage = 2 AND c.status = 'FIRST_APPROVED' THEN
    IF c.first_approver_id = actor THEN RAISE EXCEPTION 'DISTINCT_SECOND_APPROVER_REQUIRED' USING ERRCODE = '42501'; END IF;
    UPDATE mf_prodops.expense_claim SET second_approver_id = actor, status = 'APPROVED_NO_PAYOUT', updated_at = clock_timestamp() WHERE id = p_claim_id;
    RETURN jsonb_build_object('id', p_claim_id, 'status', 'APPROVED_NO_PAYOUT', 'paymentExecuted', false);
  END IF;
  RAISE EXCEPTION 'INVALID_APPROVAL_STAGE' USING ERRCODE = '22023';
END $fn$;
REVOKE ALL ON FUNCTION mf_prodops.approve_expense_claim(bytea, uuid, integer) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_prodops TO mf_auth;
    GRANT SELECT, INSERT, UPDATE ON
      mf_prodops.production_baseline, mf_prodops.doc_change_approval, mf_prodops.draft_autosave,
      mf_prodops.budget_line, mf_prodops.expense_claim, mf_prodops.attendance_checkin, mf_prodops.lookbook_item
    TO mf_auth;
    GRANT SELECT, INSERT ON mf_prodops.activity_event TO mf_auth;
    GRANT USAGE, SELECT ON SEQUENCE mf_prodops.activity_event_id_seq TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_prodops.approve_expense_claim(bytea, uuid, integer) TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (39) ON CONFLICT (version) DO NOTHING;
COMMIT;
