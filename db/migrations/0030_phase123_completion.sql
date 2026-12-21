BEGIN;
DO $guard$ BEGIN
 IF current_database()<>'manfund_synthetic' OR NOT EXISTS(SELECT FROM mf_meta.schema_version WHERE version=29) THEN
  RAISE EXCEPTION 'Synthetic schema v29 required';
 END IF;
END $guard$;
ALTER TABLE mf_opportunities.application_draft DROP CONSTRAINT IF EXISTS application_draft_qualifying_basis_check;
ALTER TABLE mf_opportunities.application_draft ADD CONSTRAINT application_draft_qualifying_basis_check CHECK(qualifying_basis IN('CLEARED_PORTFOLIO','PROVISIONAL_PENDING_REVIEW','ASSESSMENT_PASS'));

CREATE TABLE IF NOT EXISTS mf_hiring.opening_plan(
 opportunity_id uuid NOT NULL REFERENCES mf_opportunities.opportunity(id), version integer NOT NULL CHECK(version>0),
 owner_id uuid NOT NULL REFERENCES mf_identity.account(id), rounds jsonb NOT NULL CHECK(jsonb_typeof(rounds)='array'), closing_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(opportunity_id,version));
CREATE TABLE IF NOT EXISTS mf_hiring.application_plan(
 application_id uuid NOT NULL REFERENCES mf_hiring.application(id), revision integer NOT NULL CHECK(revision>0),
 plan_version integer NOT NULL CHECK(plan_version>=0), rounds jsonb NOT NULL, closing_at timestamptz,
 actor_id uuid NOT NULL REFERENCES mf_identity.account(id), notice text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(application_id,revision));
ALTER TABLE mf_hiring.opening_plan ADD COLUMN IF NOT EXISTS closing_at timestamptz;
ALTER TABLE mf_hiring.application_plan ADD COLUMN IF NOT EXISTS closing_at timestamptz;
REVOKE ALL ON mf_hiring.opening_plan,mf_hiring.application_plan FROM PUBLIC;
ALTER TABLE mf_hiring.opening_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.opening_plan FORCE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.application_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.application_plan FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plan_visible ON mf_hiring.opening_plan;
CREATE POLICY plan_visible ON mf_hiring.opening_plan FOR SELECT USING(
 owner_id=nullif(current_setting('manfund.account_id',true),'')::uuid
 OR EXISTS(SELECT FROM mf_opportunities.published_role_calls o WHERE o.id=opportunity_id)
 OR EXISTS(SELECT FROM mf_hiring.application a WHERE a.opportunity_id=opening_plan.opportunity_id AND a.applicant_id=nullif(current_setting('manfund.account_id',true),'')::uuid));
DROP POLICY IF EXISTS plan_owner_insert ON mf_hiring.opening_plan;
CREATE POLICY plan_owner_insert ON mf_hiring.opening_plan FOR INSERT WITH CHECK(
 owner_id=nullif(current_setting('manfund.account_id',true),'')::uuid
 AND EXISTS(SELECT FROM mf_opportunities.opportunity o JOIN mf_opportunities.project p ON p.id=o.project_id WHERE o.id=opening_plan.opportunity_id AND p.owner_id=opening_plan.owner_id));
DROP POLICY IF EXISTS agreement_party ON mf_hiring.application_plan;
CREATE POLICY agreement_party ON mf_hiring.application_plan FOR SELECT USING(
 EXISTS(SELECT FROM mf_hiring.application a WHERE a.id=application_id AND (a.applicant_id=nullif(current_setting('manfund.account_id',true),'')::uuid OR mf_hiring.can_coordinate_application(a.id,nullif(current_setting('manfund.account_id',true),'')::uuid))));
DROP TRIGGER IF EXISTS immutable_opening_plan ON mf_hiring.opening_plan;
CREATE TRIGGER immutable_opening_plan BEFORE UPDATE OR DELETE ON mf_hiring.opening_plan FOR EACH ROW EXECUTE FUNCTION mf_hiring.forbid_plan_revision_mutation();
DROP TRIGGER IF EXISTS immutable_application_plan ON mf_hiring.application_plan;
CREATE TRIGGER immutable_application_plan BEFORE UPDATE OR DELETE ON mf_hiring.application_plan FOR EACH ROW EXECUTE FUNCTION mf_hiring.forbid_plan_revision_mutation();
-- Preserve existing invitations before introducing configurable opening-level plans.
INSERT INTO mf_hiring.application_plan(application_id,revision,plan_version,rounds,actor_id,notice)
 SELECT a.id,1,0,coalesce((SELECT jsonb_agg(jsonb_build_object('title',r.title,'evaluatorId',r.coordinator_id,'optional',false) ORDER BY r.round_number) FROM mf_hiring.interview_round r WHERE r.application_id=a.id),'[]'::jsonb),a.owner_id,'Existing interview agreement retained'
 FROM mf_hiring.application a WHERE NOT EXISTS(SELECT FROM mf_hiring.application_plan p WHERE p.application_id=a.id);

CREATE OR REPLACE FUNCTION mf_hiring.bind_application_plan(p_app uuid,p_expected integer,p_version integer,p_notice text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE a mf_hiring.application; actor uuid:=nullif(current_setting('manfund.account_id',true),'')::uuid; current_revision integer; chosen mf_hiring.opening_plan; result jsonb;
BEGIN
 IF session_user<>'mf_auth' OR current_database()<>'manfund_synthetic' OR actor IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_app::text,87031));
 SELECT * INTO a FROM mf_hiring.application WHERE id=p_app FOR UPDATE;
 IF a.id IS NULL THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='22023'; END IF;
 SELECT coalesce(max(revision),0) INTO current_revision FROM mf_hiring.application_plan WHERE application_id=p_app;
 IF actor<>a.owner_id AND NOT(actor=a.applicant_id AND current_revision=0 AND p_expected=0) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF current_revision<>p_expected THEN RAISE EXCEPTION 'PLAN_VERSION_CONFLICT' USING ERRCODE='23P01'; END IF;
 IF current_revision>0 AND (nullif(btrim(p_notice),'') IS NULL OR length(btrim(p_notice))<5) THEN RAISE EXCEPTION 'PLAN_NOTICE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF current_revision>0 AND a.status IN('WITHDRAWN','REJECTED') THEN RAISE EXCEPTION 'APPLICATION_CLOSED' USING ERRCODE='23P01'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(a.opportunity_id::text,87030));
 SELECT * INTO chosen FROM mf_hiring.opening_plan WHERE opportunity_id=a.opportunity_id AND (p_version IS NULL OR version=p_version) ORDER BY version DESC LIMIT 1;
 IF p_version IS NOT NULL AND chosen.version IS NULL THEN RAISE EXCEPTION 'PLAN_NOT_FOUND' USING ERRCODE='22023'; END IF;
 INSERT INTO mf_hiring.application_plan(application_id,revision,plan_version,rounds,closing_at,actor_id,notice)
 VALUES(p_app,current_revision+1,coalesce(chosen.version,0),coalesce(chosen.rounds,'[]'::jsonb),chosen.closing_at,actor,CASE WHEN current_revision=0 THEN 'Plan accepted on application' ELSE btrim(p_notice) END)
 RETURNING to_jsonb(application_plan) INTO result;
 IF current_revision>0 THEN
  PERFORM mf_hiring.enqueue_notification(a.applicant_id,'INTERVIEW_SCHEDULED','Interview plan updated',left(p_notice,400),p_app::text,'plan:'||p_app||':'||(current_revision+1));
  PERFORM mf_hiring.enqueue_email_outbox('email:plan:'||p_app||':'||(current_revision+1),a.applicant_id,'INTERVIEW_SCHEDULED','Interview plan updated',left(p_notice,400),p_app::text);
 END IF;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.bind_application_plan(uuid,integer,integer,text) FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_hiring.qualification(
 id uuid PRIMARY KEY,account_id uuid NOT NULL REFERENCES mf_identity.account(id),
 kind text NOT NULL CHECK(kind IN('IDENTITY','TRAINING','ASSESSMENT')), craft_id text REFERENCES mf_profile.taxonomy_node(id),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160),
 status text NOT NULL DEFAULT 'SELF_REPORTED' CHECK(status IN('SELF_REPORTED','VERIFIED','REVOKED')),
 issuer_id uuid REFERENCES mf_identity.account(id), case_id text REFERENCES mf_identity.review_case(id), source_ref text,
 valid_until timestamptz, version integer NOT NULL DEFAULT 1,
 CHECK(kind<>'ASSESSMENT' OR craft_id IS NOT NULL), CHECK(issuer_id IS NULL OR issuer_id<>account_id));
CREATE TABLE IF NOT EXISTS mf_hiring.qualification_review(
 id uuid PRIMARY KEY,qualification_id uuid NOT NULL REFERENCES mf_hiring.qualification(id),actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
 case_id text NOT NULL REFERENCES mf_identity.review_case(id),action text NOT NULL CHECK(action IN('APPROVE','REVOKE')),created_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON mf_hiring.qualification,mf_hiring.qualification_review FROM PUBLIC;
ALTER TABLE mf_hiring.qualification ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.qualification FORCE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.qualification_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.qualification_review FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS qualification_owner ON mf_hiring.qualification;
CREATE POLICY qualification_owner ON mf_hiring.qualification FOR SELECT USING(account_id=nullif(current_setting('manfund.account_id',true),'')::uuid);
DROP POLICY IF EXISTS qualification_claim ON mf_hiring.qualification;
CREATE POLICY qualification_claim ON mf_hiring.qualification FOR INSERT WITH CHECK(account_id=nullif(current_setting('manfund.account_id',true),'')::uuid AND status='SELF_REPORTED' AND issuer_id IS NULL AND source_ref IS NULL AND valid_until IS NULL);
DROP TRIGGER IF EXISTS immutable_qualification_review ON mf_hiring.qualification_review;
CREATE TRIGGER immutable_qualification_review BEFORE UPDATE OR DELETE ON mf_hiring.qualification_review FOR EACH ROW EXECUTE FUNCTION mf_hiring.forbid_plan_revision_mutation();

CREATE OR REPLACE FUNCTION mf_hiring.qualification_officer(p_case text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid:=nullif(current_setting('manfund.account_id',true),'')::uuid; subject uuid;
BEGIN
 IF session_user<>'mf_auth' OR current_database()<>'manfund_synthetic' THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT c.subject_id INTO subject FROM mf_identity.review_case c JOIN mf_identity.officer_grant g ON g.case_id=c.id AND g.account_id=actor
 WHERE c.id=p_case AND c.assigned_officer_id=actor::text AND c.purpose=g.purpose AND c.grant_expires_at>clock_timestamp()
 AND g.starts_at<=clock_timestamp() AND g.expires_at>clock_timestamp() AND(c.sensitivity='NORMAL' OR g.purpose='high_review');
 IF subject IS NULL OR subject=actor OR NOT EXISTS(
  SELECT FROM mf_identity.session s JOIN mf_identity.account a ON a.id=s.account_id JOIN mf_identity.external_identity e USING(account_id,issuer,subject,audience)
  JOIN mf_identity.mfa_assertion m ON m.session_id=s.id AND m.account_id=s.account_id AND m.issuer=s.issuer AND m.subject=s.subject AND m.audience=s.audience
  WHERE s.account_id=actor AND s.token_sha256=decode(current_setting('manfund.bearer_hash',true),'hex') AND s.revoked_at IS NULL
  AND s.expires_at>clock_timestamp() AND s.epoch=a.revocation_epoch AND a.lifecycle_status='ACTIVE' AND e.subject_expires_at>clock_timestamp()
  AND m.revoked_at IS NULL AND m.verified_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp() AND m.expires_at>clock_timestamp() AND m.amr && ARRAY['totp','otp','mfa'])
 THEN RAISE EXCEPTION 'QUALIFICATION_REVIEW_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN subject;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.qualification_officer(text) FROM PUBLIC;
CREATE OR REPLACE FUNCTION mf_hiring.review_qualification(p_id uuid,p_case text,p_action text,p_source text,p_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE subject uuid; q mf_hiring.qualification; actor uuid:=nullif(current_setting('manfund.account_id',true),'')::uuid;
BEGIN
 subject:=mf_hiring.qualification_officer(p_case);
 SELECT * INTO q FROM mf_hiring.qualification WHERE id=p_id AND account_id=subject FOR UPDATE;
 IF q.id IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action='APPROVE' THEN
  IF q.status<>'SELF_REPORTED' THEN RAISE EXCEPTION 'QUALIFICATION_VERSION_CONFLICT' USING ERRCODE='23P01'; END IF;
  IF nullif(btrim(p_source),'') IS NULL OR length(p_source)>200 OR p_until IS NULL OR NOT isfinite(p_until) OR p_until<=clock_timestamp() THEN RAISE EXCEPTION 'QUALIFICATION_EVIDENCE_REQUIRED' USING ERRCODE='22023'; END IF;
  UPDATE mf_hiring.qualification SET status='VERIFIED',issuer_id=actor,case_id=p_case,source_ref=p_source,valid_until=p_until,version=version+1 WHERE id=p_id RETURNING * INTO q;
 ELSIF p_action='REVOKE' THEN
  IF q.status='REVOKED' THEN RETURN jsonb_build_object('id',q.id,'status',q.status); END IF;
  UPDATE mf_hiring.qualification SET status='REVOKED',version=version+1 WHERE id=p_id RETURNING * INTO q;
 ELSE RAISE EXCEPTION 'INVALID_ACTION' USING ERRCODE='22023'; END IF;
 INSERT INTO mf_hiring.qualification_review VALUES(gen_random_uuid(),p_id,actor,p_case,p_action,clock_timestamp());
 RETURN jsonb_build_object('id',q.id,'status',q.status,'version',q.version);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.review_qualification(uuid,text,text,text,timestamptz) FROM PUBLIC;
CREATE OR REPLACE FUNCTION mf_hiring.list_case_qualifications(p_case text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE subject uuid;
BEGIN subject:=mf_hiring.qualification_officer(p_case);
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'craftId',craft_id,'title',title,'status',status,'validUntil',valid_until)) FROM mf_hiring.qualification WHERE account_id=subject),'[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.list_case_qualifications(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.revoke_all_sessions() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid:=nullif(current_setting('manfund.account_id',true),'')::uuid;
BEGIN
 IF current_database()<>'manfund_synthetic' OR session_user<>'mf_auth' OR actor IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 UPDATE mf_identity.account SET revocation_epoch=revocation_epoch+1 WHERE id=actor;
 UPDATE mf_identity.session SET revoked_at=clock_timestamp() WHERE account_id=actor AND revoked_at IS NULL;
 UPDATE mf_identity.mfa_assertion SET revoked_at=clock_timestamp() WHERE account_id=actor AND revoked_at IS NULL;
 INSERT INTO mf_identity.security_event(account_id,event_type,summary) VALUES(actor,'security.recovered','All previous application sessions and MFA assertions revoked');
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.revoke_all_sessions() FROM PUBLIC;
DO $grants$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='mf_auth') THEN
 GRANT SELECT,INSERT ON mf_hiring.opening_plan TO mf_auth;
 GRANT SELECT ON mf_hiring.application_plan,mf_hiring.qualification TO mf_auth;
 GRANT INSERT(id,account_id,kind,craft_id,title) ON mf_hiring.qualification TO mf_auth;
 GRANT EXECUTE ON FUNCTION mf_hiring.bind_application_plan(uuid,integer,integer,text),mf_hiring.review_qualification(uuid,text,text,text,timestamptz),mf_hiring.list_case_qualifications(text),mf_identity.revoke_all_sessions() TO mf_auth;
END IF; END $grants$;
INSERT INTO mf_meta.schema_version(version) VALUES(30) ON CONFLICT DO NOTHING;
COMMIT;
