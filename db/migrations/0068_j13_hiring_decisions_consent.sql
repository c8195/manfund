BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
    OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 67) THEN
    RAISE EXCEPTION 'Synthetic hiring schema v67 required';
  END IF;
END $guard$;

-- J13 (MF-086/088/096/098):
-- 1. Second permitted human reviewer delegation scope (DECISION_REVIEWER).
-- 2. Application reconsideration (WITHDRAWN/REJECTED -> UNDER_REVIEW) preserving application.id.
-- 3. Scoped, time-bounded, revocable data_sharing_consent bound to candidate, recipient, project, purpose, category.
-- 4. Decision reason + immutable application_decision_event ledger + notification_inbox.metadata persistence.
-- 5. Effective opening plan version & agreement revision recorded on interview_round.

-- 1. Extend project_delegate.scope to allow DECISION_REVIEWER (COORDINATOR/INBOX_RESPONDER remain unable to decide).
ALTER TABLE mf_hiring.project_delegate
  DROP CONSTRAINT IF EXISTS project_delegate_scope_check;
ALTER TABLE mf_hiring.project_delegate
  ADD CONSTRAINT project_delegate_scope_check
  CHECK (scope IN ('COORDINATOR', 'INBOX_RESPONDER', 'DECISION_REVIEWER'));

-- 2. Application decision_reason + interview_round effective plan tracking + notification metadata.
ALTER TABLE mf_hiring.application
  ADD COLUMN IF NOT EXISTS decision_reason text NOT NULL DEFAULT '';

ALTER TABLE mf_hiring.interview_round
  ADD COLUMN IF NOT EXISTS effective_plan_version integer NULL,
  ADD COLUMN IF NOT EXISTS plan_agreement_revision integer NULL;

ALTER TABLE mf_hiring.notification_inbox
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3. Helper: owner or active DECISION_REVIEWER delegate may decide an application.
CREATE OR REPLACE FUNCTION mf_hiring.can_decide_application(
  p_app_id uuid, p_actor uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_app_id IS NULL OR p_actor IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE a.id = p_app_id
      AND (a.owner_id = p_actor OR mf_hiring.is_active_delegate(a.project_id, p_actor, 'DECISION_REVIEWER'))
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.can_decide_application(uuid, uuid) FROM PUBLIC;

-- 4. Scoped, time-bounded, revocable data-sharing consent (MF-096 / J13).
CREATE TABLE IF NOT EXISTS mf_hiring.data_sharing_consent (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES mf_identity.account(id),
  recipient_id uuid NOT NULL REFERENCES mf_identity.account(id),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('HIRING_REVIEW', 'INTERVIEW_COORDINATION', 'OFFER_PREPARATION')),
  category text NOT NULL CHECK (category IN ('EMAIL', 'PHONE', 'PORTFOLIO_LINK', 'CONTACT_SUMMARY')),
  starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > starts_at),
  revoked_at timestamptz NULL,
  revoked_by uuid NULL REFERENCES mf_identity.account(id),
  revocation_reason text NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (candidate_id <> recipient_id)
);
REVOKE ALL ON TABLE mf_hiring.data_sharing_consent FROM PUBLIC;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_data_sharing_consent
  ON mf_hiring.data_sharing_consent (application_id, recipient_id, project_id, purpose, category)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_data_sharing_consent_lookup
  ON mf_hiring.data_sharing_consent (application_id, recipient_id, project_id, category)
  WHERE revoked_at IS NULL;

-- Backfill legacy boolean contact consents into scoped data_sharing_consent rows.
INSERT INTO mf_hiring.data_sharing_consent (
  id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at
)
SELECT
  gen_random_uuid(), a.id, a.applicant_id, a.owner_id, a.project_id,
  'INTERVIEW_COORDINATION', 'EMAIL',
  coalesce(a.consent_updated_at, a.created_at),
  greatest(coalesce(a.consent_updated_at, a.created_at), now()) + interval '30 days'
FROM mf_hiring.application a
WHERE a.contact_consent_email = true
  AND NOT EXISTS (
    SELECT FROM mf_hiring.data_sharing_consent c
    WHERE c.application_id = a.id
      AND c.recipient_id = a.owner_id
      AND c.project_id = a.project_id
      AND c.purpose = 'INTERVIEW_COORDINATION'
      AND c.category = 'EMAIL'
      AND c.revoked_at IS NULL
  );

INSERT INTO mf_hiring.data_sharing_consent (
  id, application_id, candidate_id, recipient_id, project_id, purpose, category, starts_at, expires_at
)
SELECT
  gen_random_uuid(), a.id, a.applicant_id, a.owner_id, a.project_id,
  'INTERVIEW_COORDINATION', 'PHONE',
  coalesce(a.consent_updated_at, a.created_at),
  greatest(coalesce(a.consent_updated_at, a.created_at), now()) + interval '30 days'
FROM mf_hiring.application a
WHERE a.contact_consent_phone = true
  AND NOT EXISTS (
    SELECT FROM mf_hiring.data_sharing_consent c
    WHERE c.application_id = a.id
      AND c.recipient_id = a.owner_id
      AND c.project_id = a.project_id
      AND c.purpose = 'INTERVIEW_COORDINATION'
      AND c.category = 'PHONE'
      AND c.revoked_at IS NULL
  );

-- Prevent mutating binding fields or un-revoking a revoked consent row.
CREATE OR REPLACE FUNCTION mf_hiring.guard_data_sharing_consent_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'CONSENT_ALREADY_REVOKED' USING ERRCODE = '23P01';
  END IF;
  IF NEW.id <> OLD.id
    OR NEW.application_id <> OLD.application_id
    OR NEW.candidate_id <> OLD.candidate_id
    OR NEW.recipient_id <> OLD.recipient_id
    OR NEW.project_id <> OLD.project_id
    OR NEW.purpose <> OLD.purpose
    OR NEW.category <> OLD.category
    OR NEW.starts_at <> OLD.starts_at
    OR NEW.expires_at <> OLD.expires_at THEN
    RAISE EXCEPTION 'CONSENT_BINDING_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_data_sharing_consent_update() FROM PUBLIC;

DROP TRIGGER IF EXISTS data_sharing_consent_update_guard ON mf_hiring.data_sharing_consent;
CREATE TRIGGER data_sharing_consent_update_guard
  BEFORE UPDATE ON mf_hiring.data_sharing_consent
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.guard_data_sharing_consent_update();

ALTER TABLE mf_hiring.data_sharing_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.data_sharing_consent FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS consent_select ON mf_hiring.data_sharing_consent;
DROP POLICY IF EXISTS consent_candidate_insert ON mf_hiring.data_sharing_consent;
DROP POLICY IF EXISTS consent_candidate_update ON mf_hiring.data_sharing_consent;
CREATE POLICY consent_select ON mf_hiring.data_sharing_consent FOR SELECT USING (
  candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR (
    recipient_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND (
      mf_hiring.is_project_owner(project_id, recipient_id)
      OR mf_hiring.is_active_delegate(project_id, recipient_id, NULL)
    )
  )
);
CREATE POLICY consent_candidate_insert ON mf_hiring.data_sharing_consent FOR INSERT WITH CHECK (
  candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  AND EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE a.id = data_sharing_consent.application_id
      AND a.applicant_id = data_sharing_consent.candidate_id
      AND a.project_id = data_sharing_consent.project_id
      AND (
        data_sharing_consent.recipient_id = a.owner_id
        OR mf_hiring.is_active_delegate(a.project_id, data_sharing_consent.recipient_id, NULL)
      )
  )
);
CREATE POLICY consent_candidate_update ON mf_hiring.data_sharing_consent FOR UPDATE
  USING (candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (candidate_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- Helper: strict scoped consent verification bound to candidate, recipient, project, purpose, category, time & revocation.
CREATE OR REPLACE FUNCTION mf_hiring.has_active_data_consent(
  p_app_id uuid,
  p_recipient_id uuid,
  p_project_id uuid,
  p_purpose text,
  p_category text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_app_id IS NULL OR p_recipient_id IS NULL OR p_project_id IS NULL OR p_category IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_hiring.data_sharing_consent c
    JOIN mf_hiring.application a ON a.id = c.application_id
    WHERE c.application_id = p_app_id
      AND c.candidate_id = a.applicant_id
      AND c.recipient_id = p_recipient_id
      AND c.project_id = p_project_id
      AND c.project_id = a.project_id
      AND (p_purpose IS NULL OR c.purpose = p_purpose)
      AND c.category = p_category
      AND c.revoked_at IS NULL
      AND c.starts_at <= clock_timestamp()
      AND c.expires_at > clock_timestamp()
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.has_active_data_consent(uuid, uuid, uuid, text, text) FROM PUBLIC;

-- 5. Immutable decision event audit ledger (MF-086 / MF-098 / J13).
CREATE TABLE IF NOT EXISTS mf_hiring.application_decision_event (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  previous_status text NOT NULL,
  decision_status text NOT NULL,
  reason text NOT NULL DEFAULT '',
  respectful_message text NOT NULL DEFAULT '',
  version integer NOT NULL CHECK (version >= 1),
  is_reconsideration boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (application_id, version)
);
REVOKE ALL ON TABLE mf_hiring.application_decision_event FROM PUBLIC;

DROP TRIGGER IF EXISTS application_decision_event_immutable ON mf_hiring.application_decision_event;
CREATE TRIGGER application_decision_event_immutable
  BEFORE UPDATE OR DELETE ON mf_hiring.application_decision_event
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.forbid_plan_revision_mutation();

ALTER TABLE mf_hiring.application_decision_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_hiring.application_decision_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS decision_event_select ON mf_hiring.application_decision_event;
CREATE POLICY decision_event_select ON mf_hiring.application_decision_event FOR SELECT USING (
  applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR mf_hiring.is_project_owner(project_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
  OR mf_hiring.is_active_delegate(project_id, nullif(current_setting('manfund.account_id', true), '')::uuid, 'DECISION_REVIEWER')
);

-- 6. Update guard_application_update to permit owner OR active DECISION_REVIEWER and explicit reconsideration.
CREATE OR REPLACE FUNCTION mf_hiring.guard_application_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  allowed text[];
  is_reviewer boolean := false;
BEGIN
  IF actor = OLD.applicant_id THEN
    allowed := ARRAY['version','updated_at','contact_consent_email','contact_consent_phone','consent_updated_at'];
    IF OLD.status NOT IN ('WITHDRAWN','REJECTED') AND NEW.status = 'WITHDRAWN' THEN
      allowed := allowed || ARRAY['status','decided_at'];
    END IF;
  ELSE
    is_reviewer := (actor = OLD.owner_id) OR mf_hiring.is_active_delegate(OLD.project_id, actor, 'DECISION_REVIEWER');
    IF is_reviewer AND NEW.human_actor_id = actor AND (
      (CASE OLD.status
        WHEN 'SUBMITTED' THEN NEW.status IN ('UNDER_REVIEW','SHORTLISTED','REJECTED')
        WHEN 'UNDER_REVIEW' THEN NEW.status IN ('SHORTLISTED','REJECTED')
        WHEN 'SHORTLISTED' THEN NEW.status IN ('INTERVIEWING','REJECTED')
        WHEN 'INTERVIEWING' THEN NEW.status = 'REJECTED'
        WHEN 'WITHDRAWN' THEN NEW.status = 'UNDER_REVIEW' AND length(btrim(coalesce(NEW.decision_reason, ''))) >= 3
        WHEN 'REJECTED' THEN NEW.status = 'UNDER_REVIEW' AND length(btrim(coalesce(NEW.decision_reason, ''))) >= 3
        ELSE false
      END)
    ) THEN
      allowed := ARRAY['version','updated_at','status','human_actor_id','respectful_message','decision_reason','decided_at'];
      IF actor = OLD.owner_id THEN
        allowed := allowed || ARRAY['internal_notes','advisory_suggestion'];
      END IF;
    END IF;
  END IF;
  IF allowed IS NULL OR NEW.version IS DISTINCT FROM OLD.version+1
    OR (to_jsonb(OLD) - allowed) IS DISTINCT FROM (to_jsonb(NEW) - allowed) THEN
    RAISE EXCEPTION 'APPLICATION_UPDATE_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_application_update() FROM PUBLIC;

-- 7. Summary helper returned on 409 VERSION_CONFLICT so losing reviewer immediately sees winning decision.
CREATE OR REPLACE FUNCTION mf_hiring.get_application_decision_summary(p_app_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  a mf_hiring.application%ROWTYPE;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM mf_hiring.application WHERE id = p_app_id;
  IF a.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF a.owner_id <> actor AND NOT mf_hiring.is_active_delegate(a.project_id, actor, 'DECISION_REVIEWER') THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'applicationId', a.id,
    'status', a.status,
    'version', a.version,
    'reason', a.decision_reason,
    'actorId', a.human_actor_id,
    'respectfulMessage', a.respectful_message,
    'decidedAt', CASE WHEN a.decided_at IS NOT NULL THEN (extract(epoch from a.decided_at) * 1000)::bigint ELSE NULL END
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.get_application_decision_summary(uuid) FROM PUBLIC;

-- 8. Authoritative decide_application (8-arg + backwards-compatible 6-arg wrapper).
-- Atomically serializes competing reviewers FOR UPDATE, validates state/reconsideration, writes
-- immutable application_decision_event, and persists decision/reason/actor/version in notification_inbox.metadata
-- and mf_platform.outbox_event.payload.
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

-- Backwards-compatible 6-arg wrapper delegating to 8-arg decide_application (preserves mf_processor denial check).
CREATE OR REPLACE FUNCTION mf_hiring.decide_application(
  p_app_id uuid,
  p_next_status text,
  p_expected_version integer,
  p_respectful_message text,
  p_internal_notes text,
  p_advisory_suggestion text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  RETURN mf_hiring.decide_application(
    p_app_id, p_next_status, p_expected_version,
    p_respectful_message, p_internal_notes, p_advisory_suggestion,
    NULL, false
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.decide_application(uuid, text, integer, text, text, text) FROM PUBLIC;

-- 9. Refresh list_my_applications to enforce scoped data_sharing_consent, DECISION_REVIEWER,
-- decision_reason, effective_plan_version, plan_agreement_revision, and viewer-scoped consent_grants.
CREATE OR REPLACE FUNCTION mf_hiring.list_my_applications(bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN
    RAISE EXCEPTION 'SESSION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', app.id,
        'opportunity_id', app.opportunity_id,
        'opportunity_title', o.title,
        'project_id', app.project_id,
        'project_title', p.title,
        'owner_id', app.owner_id,
        'applicant_id', app.applicant_id,
        'applicant_stage_name', prof.stage_name,
        'applicant_email', CASE
          WHEN (
            (app.owner_id = actor AND app.contact_consent_email)
            OR mf_hiring.is_active_delegate(app.project_id, actor, NULL)
          ) AND (
            mf_hiring.has_active_data_consent(app.id, actor, app.project_id, 'HIRING_REVIEW', 'EMAIL')
            OR mf_hiring.has_active_data_consent(app.id, actor, app.project_id, 'INTERVIEW_COORDINATION', 'EMAIL')
            OR (
              mf_hiring.has_active_data_consent(app.id, actor, app.project_id, 'OFFER_PREPARATION', 'EMAIL')
              AND EXISTS (
                SELECT FROM mf_engagements.offer ofr
                WHERE ofr.application_id = app.id
                  AND ofr.status IN ('DRAFT', 'ISSUED', 'ACCEPTED')
              )
            )
          ) THEN acc.email_normalized
          ELSE NULL
        END,
        'has_active_offer', EXISTS (
          SELECT FROM mf_engagements.offer ofr
          WHERE ofr.application_id = app.id
            AND ofr.status IN ('DRAFT', 'ISSUED', 'ACCEPTED')
        ),
        'cover_note', app.cover_note,
        'qualifying_basis', app.qualifying_basis,
        'contact_consent_email', app.contact_consent_email,
        'contact_consent_phone', app.contact_consent_phone,
        'status', app.status,
        'respectful_message', app.respectful_message,
        'decision_reason', app.decision_reason,
        'human_actor_id', app.human_actor_id,
        'internal_notes', CASE WHEN app.owner_id = actor THEN app.internal_notes ELSE NULL END,
        'advisory_suggestion', CASE WHEN app.owner_id = actor THEN app.advisory_suggestion ELSE NULL END,
        'can_coordinate', app.owner_id = actor OR mf_hiring.is_active_delegate(app.project_id, actor, 'COORDINATOR'),
        'can_message_delegate', mf_hiring.is_active_delegate(app.project_id, actor, 'INBOX_RESPONDER'),
        'can_decide', app.owner_id = actor OR mf_hiring.is_active_delegate(app.project_id, actor, 'DECISION_REVIEWER'),
        'effective_plan_version', plan.plan_version,
        'plan_agreement_revision', plan.revision,
        'server_now_ms', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
        'consent_grants', coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', c.id,
              'recipientId', c.recipient_id,
              'projectId', c.project_id,
              'purpose', c.purpose,
              'category', c.category,
              'startsAt', floor(extract(epoch from c.starts_at) * 1000)::bigint,
              'expiresAt', floor(extract(epoch from c.expires_at) * 1000)::bigint,
              'revokedAt', CASE WHEN c.revoked_at IS NOT NULL THEN floor(extract(epoch from c.revoked_at) * 1000)::bigint ELSE NULL END,
              'revocationReason', c.revocation_reason
            )
            ORDER BY c.created_at DESC
          )
          FROM mf_hiring.data_sharing_consent c
          WHERE c.application_id = app.id
            AND (app.applicant_id = actor OR c.recipient_id = actor)
        ), '[]'::jsonb),
        'version', app.version,
        'submitted_at', app.submitted_at,
        'decided_at', app.decided_at,
        'updated_at', app.updated_at
      )
      ORDER BY app.updated_at DESC
    )
    FROM (
      SELECT * FROM mf_hiring.application a
      WHERE a.applicant_id = actor
         OR a.owner_id = actor
         OR mf_hiring.is_active_delegate(a.project_id, actor, NULL)
      ORDER BY a.updated_at DESC
      LIMIT 100
    ) app
    JOIN mf_opportunities.opportunity o ON o.id = app.opportunity_id
    JOIN mf_opportunities.project p ON p.id = app.project_id
    LEFT JOIN mf_profile.person_profile prof ON prof.account_id = app.applicant_id
    LEFT JOIN mf_identity.account acc ON acc.id = app.applicant_id
    LEFT JOIN LATERAL (
      SELECT ap.plan_version, ap.revision
      FROM mf_hiring.application_plan ap
      WHERE ap.application_id = app.id
      ORDER BY ap.revision DESC
      LIMIT 1
    ) plan ON true
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.list_my_applications(bytea) FROM PUBLIC;

-- 10. J13 interview overlap hardening: prevent overlapping interviews for BOTH the same interviewer
-- (coordinator_id) AND the same candidate (applicant_id) across applications/projects, with sorted
-- advisory lock ordering to prevent deadlocks.
CREATE OR REPLACE FUNCTION mf_hiring.guard_interview_overlap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_k1 text;
  v_k2 text;
BEGIN
  IF NEW.scheduled_at IS NOT NULL AND NEW.status IN ('PLANNED', 'SCHEDULED') THEN
    v_k1 := 'c:' || NEW.coordinator_id::text;
    v_k2 := 'a:' || NEW.applicant_id::text;
    IF v_k1 <= v_k2 THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k1, 88088));
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k2, 88088));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k2, 88088));
      PERFORM pg_advisory_xact_lock(hashtextextended(v_k1, 88088));
    END IF;
    IF EXISTS (
      SELECT FROM mf_hiring.interview_round r
      WHERE (r.coordinator_id = NEW.coordinator_id OR r.applicant_id = NEW.applicant_id)
        AND r.id <> NEW.id
        AND r.scheduled_at IS NOT NULL
        AND r.status IN ('PLANNED', 'SCHEDULED')
        AND tstzrange(r.scheduled_at, r.scheduled_at + make_interval(mins => r.duration_minutes), '[)')
         && tstzrange(NEW.scheduled_at, NEW.scheduled_at + make_interval(mins => NEW.duration_minutes), '[)')
    ) THEN
      RAISE EXCEPTION 'INTERVIEW_SLOT_CONFLICT' USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_interview_overlap() FROM PUBLIC;

-- 11. J13 lifecycle hygiene: cancelling open PLANNED/SCHEDULED interview rounds automatically when an
-- application transitions to WITHDRAWN or REJECTED frees both interviewer and candidate slots and
-- preserves an immutable interview_plan_revision audit entry.
CREATE OR REPLACE FUNCTION mf_hiring.cancel_open_interviews_on_close()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  r mf_hiring.interview_round%ROWTYPE;
  v_next_ver integer;
BEGIN
  IF NEW.status IN ('WITHDRAWN', 'REJECTED') AND OLD.status IS DISTINCT FROM NEW.status THEN
    FOR r IN
      SELECT * FROM mf_hiring.interview_round
      WHERE application_id = NEW.id AND status IN ('PLANNED', 'SCHEDULED')
      ORDER BY round_number
      FOR UPDATE
    LOOP
      UPDATE mf_hiring.interview_round
      SET status = 'CANCELLED',
          plan_version = plan_version + 1,
          updated_at = clock_timestamp()
      WHERE id = r.id
      RETURNING plan_version INTO v_next_ver;

      INSERT INTO mf_hiring.interview_plan_revision (
        id, application_id, round_id, version, coordinator_id, snapshot
      ) VALUES (
        gen_random_uuid(), r.application_id, r.id, v_next_ver,
        coalesce(v_actor, r.coordinator_id),
        jsonb_build_object(
          'roundNumber', r.round_number,
          'title', r.title,
          'interviewerLabel', r.interviewer_label,
          'scheduledAt', r.scheduled_at,
          'durationMinutes', r.duration_minutes,
          'timezone', r.timezone,
          'meetingUrl', r.meeting_url,
          'status', 'CANCELLED',
          'actedBy', coalesce(v_actor, r.coordinator_id),
          'reason', 'APPLICATION_' || NEW.status,
          'effectivePlanVersion', r.effective_plan_version,
          'planAgreementRevision', r.plan_agreement_revision
        )
      );
    END LOOP;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.cancel_open_interviews_on_close() FROM PUBLIC;

DROP TRIGGER IF EXISTS application_close_cancel_interviews ON mf_hiring.application;
CREATE TRIGGER application_close_cancel_interviews
  AFTER UPDATE OF status ON mf_hiring.application
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.cancel_open_interviews_on_close();

-- 12. Least-privilege grants for mf_auth (mf_processor remains strictly excluded from hiring decisions!).
DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT SELECT (decision_reason) ON TABLE mf_hiring.application TO mf_auth;
    GRANT SELECT ON TABLE mf_hiring.application_decision_event TO mf_auth;
    GRANT SELECT, INSERT, UPDATE(revoked_at, revoked_by, revocation_reason) ON TABLE mf_hiring.data_sharing_consent TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_hiring.can_decide_application(uuid, uuid),
      mf_hiring.has_active_data_consent(uuid, uuid, uuid, text, text),
      mf_hiring.get_application_decision_summary(uuid),
      mf_hiring.decide_application(uuid, text, integer, text, text, text, text, boolean)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (68)
ON CONFLICT (version) DO NOTHING;

COMMIT;
