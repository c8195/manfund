BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
    OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 24) THEN
    RAISE EXCEPTION 'Synthetic Vault schema v24 required';
  END IF;
END $guard$;

ALTER TABLE mf_opportunities.application_draft ADD COLUMN IF NOT EXISTS qualifying_basis text
  CHECK (qualifying_basis IN ('CLEARED_PORTFOLIO','PROVISIONAL_PENDING_REVIEW'));
ALTER TABLE mf_hiring.application ADD COLUMN IF NOT EXISTS evidence_id uuid;
ALTER TABLE mf_hiring.application ADD COLUMN IF NOT EXISTS opportunity_version integer CHECK (opportunity_version > 0);

-- A profile owner may report a credential but cannot promote it to identity evidence.
DROP POLICY IF EXISTS credential_self_insert ON mf_profile.credential;
CREATE POLICY credential_self_insert ON mf_profile.credential AS RESTRICTIVE FOR INSERT
  WITH CHECK (current_user <> 'mf_auth' OR (tier='SELF_REPORTED' AND NOT establishes_identity AND verified_by IS NULL));
DROP POLICY IF EXISTS credential_self_update ON mf_profile.credential;
CREATE POLICY credential_self_update ON mf_profile.credential AS RESTRICTIVE FOR UPDATE
  USING (current_user <> 'mf_auth' OR (tier='SELF_REPORTED' AND NOT establishes_identity AND verified_by IS NULL))
  WITH CHECK (current_user <> 'mf_auth' OR (tier='SELF_REPORTED' AND NOT establishes_identity AND verified_by IS NULL));

-- Row membership alone cannot authorize another participant's fields.
CREATE OR REPLACE FUNCTION mf_hiring.guard_application_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  allowed text[];
BEGIN
  IF actor = OLD.applicant_id THEN
    allowed := ARRAY['version','updated_at','contact_consent_email','contact_consent_phone','consent_updated_at'];
    IF OLD.status NOT IN ('WITHDRAWN','REJECTED') AND NEW.status = 'WITHDRAWN' THEN
      allowed := allowed || ARRAY['status','decided_at'];
    END IF;
  ELSIF actor = OLD.owner_id AND NEW.human_actor_id = actor AND
    (CASE OLD.status
      WHEN 'SUBMITTED' THEN NEW.status IN ('UNDER_REVIEW','SHORTLISTED','REJECTED')
      WHEN 'UNDER_REVIEW' THEN NEW.status IN ('SHORTLISTED','REJECTED')
      WHEN 'SHORTLISTED' THEN NEW.status IN ('INTERVIEWING','REJECTED')
      WHEN 'INTERVIEWING' THEN NEW.status = 'REJECTED'
      ELSE false
    END) THEN
    allowed := ARRAY['version','updated_at','status','human_actor_id','respectful_message',
                     'internal_notes','advisory_suggestion','decided_at'];
  END IF;
  IF allowed IS NULL OR NEW.version IS DISTINCT FROM OLD.version+1
    OR (to_jsonb(OLD) - allowed) IS DISTINCT FROM (to_jsonb(NEW) - allowed) THEN
    RAISE EXCEPTION 'APPLICATION_UPDATE_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_application_update() FROM PUBLIC;
CREATE OR REPLACE TRIGGER application_update_guard BEFORE UPDATE ON mf_hiring.application
FOR EACH ROW EXECUTE FUNCTION mf_hiring.guard_application_update();

DROP POLICY IF EXISTS initial_application ON mf_hiring.application;
CREATE POLICY initial_application ON mf_hiring.application AS RESTRICTIVE FOR INSERT
  WITH CHECK (status='SUBMITTED' AND version=1 AND human_actor_id IS NULL
    AND evidence_id IS NOT NULL AND opportunity_version IS NOT NULL
    AND owner_id=mf_opportunities.published_opportunity_owner(opportunity_id)
    AND EXISTS (SELECT FROM mf_opportunities.published_role_calls o
      WHERE o.id=application.opportunity_id AND o.project_id=application.project_id
        AND o.version=application.opportunity_version));

DROP POLICY IF EXISTS round_owner_insert ON mf_hiring.interview_round;
CREATE POLICY round_owner_insert ON mf_hiring.interview_round AS RESTRICTIVE FOR INSERT
  WITH CHECK (owner_id=nullif(current_setting('manfund.account_id',true),'')::uuid
    AND EXISTS (SELECT FROM mf_hiring.application a WHERE a.id=interview_round.application_id
      AND a.owner_id=interview_round.owner_id AND a.applicant_id=interview_round.applicant_id
      AND a.status IN ('SHORTLISTED','INTERVIEWING')));
DROP POLICY IF EXISTS round_owner_update ON mf_hiring.interview_round;
CREATE POLICY round_owner_update ON mf_hiring.interview_round AS RESTRICTIVE FOR UPDATE
  USING (owner_id=nullif(current_setting('manfund.account_id',true),'')::uuid)
  WITH CHECK (owner_id=nullif(current_setting('manfund.account_id',true),'')::uuid
    AND EXISTS (SELECT FROM mf_hiring.application a WHERE a.id=interview_round.application_id
      AND a.owner_id=interview_round.owner_id AND a.applicant_id=interview_round.applicant_id));
DROP POLICY IF EXISTS message_participants ON mf_hiring.inquiry_message;
CREATE POLICY message_participants ON mf_hiring.inquiry_message AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (SELECT FROM mf_hiring.application a WHERE a.id=inquiry_message.application_id
    AND a.owner_id=inquiry_message.owner_id AND a.applicant_id=inquiry_message.applicant_id));

INSERT INTO mf_meta.schema_version(version) VALUES (25) ON CONFLICT DO NOTHING;
COMMIT;
