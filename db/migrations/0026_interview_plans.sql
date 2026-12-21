BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic' OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 25) THEN
    RAISE EXCEPTION 'Synthetic hiring schema v25 required';
  END IF;
END $guard$;
ALTER TABLE mf_hiring.interview_round ADD COLUMN IF NOT EXISTS plan_version integer NOT NULL DEFAULT 1 CHECK (plan_version > 0);
ALTER TABLE mf_hiring.interview_round ADD COLUMN IF NOT EXISTS coordinator_id uuid REFERENCES mf_identity.account(id);
UPDATE mf_hiring.interview_round SET coordinator_id = owner_id WHERE coordinator_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_interview_coordinator_slot ON mf_hiring.interview_round (coordinator_id, scheduled_at)
  WHERE scheduled_at IS NOT NULL AND status IN ('PLANNED','SCHEDULED');
CREATE TABLE IF NOT EXISTS mf_hiring.interview_plan_revision (
  id uuid PRIMARY KEY, application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  round_id uuid NOT NULL REFERENCES mf_hiring.interview_round(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0), coordinator_id uuid NOT NULL REFERENCES mf_identity.account(id),
  snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(round_id, version)
);
REVOKE ALL ON TABLE mf_hiring.interview_plan_revision FROM PUBLIC;
ALTER TABLE mf_hiring.interview_plan_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.interview_plan_revision FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plan_party ON mf_hiring.interview_plan_revision;
CREATE POLICY plan_party ON mf_hiring.interview_plan_revision FOR SELECT USING (
  EXISTS (SELECT FROM mf_hiring.application a WHERE a.id=interview_plan_revision.application_id
    AND (a.owner_id=nullif(current_setting('manfund.account_id',true),'')::uuid
      OR a.applicant_id=nullif(current_setting('manfund.account_id',true),'')::uuid))
);
DROP POLICY IF EXISTS plan_insert ON mf_hiring.interview_plan_revision;
CREATE POLICY plan_insert ON mf_hiring.interview_plan_revision FOR INSERT WITH CHECK (
  coordinator_id=nullif(current_setting('manfund.account_id',true),'')::uuid
  AND EXISTS (SELECT FROM mf_hiring.application a WHERE a.id=interview_plan_revision.application_id
    AND a.owner_id=coordinator_id AND a.status IN ('SHORTLISTED','INTERVIEWING'))
);
CREATE OR REPLACE FUNCTION mf_hiring.record_interview_plan_revision(
  p_application_id uuid, p_round_id uuid, p_version integer, p_coordinator_id uuid, p_snapshot jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth'
    OR p_coordinator_id <> nullif(current_setting('manfund.account_id',true),'')::uuid
    OR NOT EXISTS (SELECT FROM mf_hiring.application a WHERE a.id=p_application_id
      AND a.owner_id=p_coordinator_id AND a.status IN ('SHORTLISTED','INTERVIEWING')) THEN
    RAISE EXCEPTION 'INTERVIEW_PLAN_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  INSERT INTO mf_hiring.interview_plan_revision(id,application_id,round_id,version,coordinator_id,snapshot)
  VALUES (gen_random_uuid(),p_application_id,p_round_id,p_version,p_coordinator_id,p_snapshot);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.record_interview_plan_revision(uuid,uuid,integer,uuid,jsonb) FROM PUBLIC;
DO $grants$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='mf_auth') THEN GRANT SELECT, INSERT ON mf_hiring.interview_plan_revision TO mf_auth; GRANT EXECUTE ON FUNCTION mf_hiring.record_interview_plan_revision(uuid,uuid,integer,uuid,jsonb) TO mf_auth; END IF; END $grants$;
INSERT INTO mf_meta.schema_version(version) VALUES (26) ON CONFLICT DO NOTHING;
COMMIT;
