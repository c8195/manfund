BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 16) THEN
    RAISE EXCEPTION 'Opportunities migration v16 required';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_assessments;
REVOKE ALL ON SCHEMA mf_assessments FROM PUBLIC;

-- MF-089: Opt-in skill tasks with anti-free-labor caps & room flag for confidential auditions.
CREATE TABLE IF NOT EXISTS mf_assessments.assessment_task (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  opportunity_id uuid NOT NULL REFERENCES mf_opportunities.opportunity(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  craft_id text NOT NULL REFERENCES mf_profile.taxonomy_node(id),
  duration_minutes integer NOT NULL CHECK (duration_minutes >= 5),
  paid boolean NOT NULL DEFAULT false,
  confidential boolean NOT NULL DEFAULT false,
  requires_assessment_room boolean NOT NULL DEFAULT false,
  production_use_disallowed boolean NOT NULL DEFAULT true,
  permitted_materials text NOT NULL DEFAULT '',
  grants_reusable_credential boolean NOT NULL DEFAULT false CHECK (NOT grants_reusable_credential),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'HELD_FOR_REVIEW', 'CLOSED')),
  hold_reason text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_assessments.assessment_task FROM PUBLIC;

-- MF-150: Separate time-bound assessment room invite (confers ZERO Vault membership).
CREATE TABLE IF NOT EXISTS mf_assessments.room_invite (
  id uuid PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES mf_assessments.assessment_task(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  assigned_asset_ids text[] NOT NULL CHECK (cardinality(assigned_asset_ids) >= 1),
  expires_at timestamptz NOT NULL,
  confers_vault_membership boolean NOT NULL DEFAULT false CHECK (NOT confers_vault_membership),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_assessments.room_invite FROM PUBLIC;

-- MF-091: Attempts, human reviews, and independent appeals.
CREATE TABLE IF NOT EXISTS mf_assessments.attempt (
  id uuid PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES mf_assessments.assessment_task(id) ON DELETE CASCADE,
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  submission_summary text NOT NULL DEFAULT '',
  original_evaluator_id uuid NULL REFERENCES mf_identity.account(id),
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'EVALUATED', 'APPEALED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_assessments.attempt FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_assessments.evaluation_appeal (
  id uuid PRIMARY KEY,
  attempt_id uuid NOT NULL REFERENCES mf_assessments.attempt(id) ON DELETE CASCADE,
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  reviewer_id uuid NULL REFERENCES mf_identity.account(id),
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_REVIEW', 'DECIDED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_assessments.evaluation_appeal FROM PUBLIC;

-- MF-090: Per-evaluator watermarked derivative audit record (never stores raw original link).
CREATE TABLE IF NOT EXISTS mf_assessments.watermarked_sample (
  id uuid PRIMARY KEY,
  attempt_id uuid NOT NULL REFERENCES mf_assessments.attempt(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  evaluator_alias text NOT NULL,
  derivative_sha256 text NOT NULL CHECK (length(derivative_sha256) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, evaluator_alias)
);
REVOKE ALL ON TABLE mf_assessments.watermarked_sample FROM PUBLIC;

DO $policies$
BEGIN
  ALTER TABLE mf_assessments.assessment_task ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_assessments.assessment_task FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS task_owner ON mf_assessments.assessment_task;
  CREATE POLICY task_owner ON mf_assessments.assessment_task
    USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

  ALTER TABLE mf_assessments.room_invite ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_assessments.room_invite FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS invite_party ON mf_assessments.room_invite;
  CREATE POLICY invite_party ON mf_assessments.room_invite
    USING (
      owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
      OR applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    );

  ALTER TABLE mf_assessments.attempt ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_assessments.attempt FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS attempt_owner ON mf_assessments.attempt;
  CREATE POLICY attempt_owner ON mf_assessments.attempt
    USING (applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

  ALTER TABLE mf_assessments.evaluation_appeal ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_assessments.evaluation_appeal FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS appeal_party ON mf_assessments.evaluation_appeal;
  CREATE POLICY appeal_party ON mf_assessments.evaluation_appeal
    USING (
      applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
      OR reviewer_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    );

  ALTER TABLE mf_assessments.watermarked_sample ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_assessments.watermarked_sample FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS sample_owner ON mf_assessments.watermarked_sample;
  CREATE POLICY sample_owner ON mf_assessments.watermarked_sample
    USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
END $policies$;

INSERT INTO mf_meta.schema_version (version) VALUES (17)
ON CONFLICT (version) DO NOTHING;

COMMIT;
