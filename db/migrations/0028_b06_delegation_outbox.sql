BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
    OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 27) THEN
    RAISE EXCEPTION 'Synthetic hiring schema v27 required';
  END IF;
END $guard$;

-- 1. REC-08 / REC-09: Project-scoped delegated hiring roles with expiry & immediate revocation.
CREATE TABLE IF NOT EXISTS mf_hiring.project_delegate (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  delegate_id uuid NOT NULL REFERENCES mf_identity.account(id),
  scope text NOT NULL CHECK (scope IN ('COORDINATOR', 'INBOX_RESPONDER')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > starts_at),
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (delegate_id <> owner_id)
);
REVOKE ALL ON TABLE mf_hiring.project_delegate FROM PUBLIC;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_project_delegate
  ON mf_hiring.project_delegate (project_id, delegate_id, scope)
  WHERE revoked_at IS NULL;

-- 2. REC-08 (Cal.com pattern): Declared weekly availability windows per interviewer/coordinator.
CREATE TABLE IF NOT EXISTS mf_hiring.interviewer_availability (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_minute smallint NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute smallint NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (start_minute < end_minute)
);
REVOKE ALL ON TABLE mf_hiring.interviewer_availability FROM PUBLIC;

-- 3. REC-14 (Zulip/Bluesky pattern): Keyset cursor indexes + separate sent/delivered/read message timestamps.
ALTER TABLE mf_hiring.inquiry_message
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS read_at timestamptz NULL;

UPDATE mf_hiring.inquiry_message
  SET delivered_at = created_at
  WHERE delivered_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_inquiry_msg_keyset
  ON mf_hiring.inquiry_message (application_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_notif_inbox_keyset
  ON mf_hiring.notification_inbox (recipient_id, created_at DESC, id DESC);

-- 4. Least-privilege SECURITY DEFINER helpers (prevent RLS recursion, enforce live revocation).
CREATE OR REPLACE FUNCTION mf_hiring.is_active_delegate(
  p_project_id uuid, p_actor uuid, p_scope text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_project_id IS NULL OR p_actor IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_hiring.project_delegate d
    WHERE d.project_id = p_project_id
      AND d.delegate_id = p_actor
      AND (p_scope IS NULL OR d.scope = p_scope)
      AND d.revoked_at IS NULL
      AND d.starts_at <= clock_timestamp()
      AND d.expires_at > clock_timestamp()
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.is_active_delegate(uuid, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.can_coordinate_application(
  p_app_id uuid, p_actor uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_app_id IS NULL OR p_actor IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE a.id = p_app_id
      AND (a.owner_id = p_actor OR mf_hiring.is_active_delegate(a.project_id, p_actor, 'COORDINATOR'))
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.can_coordinate_application(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.can_message_application(
  p_app_id uuid, p_actor uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_app_id IS NULL OR p_actor IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE a.id = p_app_id
      AND (
        a.owner_id = p_actor
        OR a.applicant_id = p_actor
        OR mf_hiring.is_active_delegate(a.project_id, p_actor, 'INBOX_RESPONDER')
      )
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.can_message_application(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.is_project_owner(
  p_project_id uuid, p_actor uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF p_project_id IS NULL OR p_actor IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT FROM mf_opportunities.project p
    WHERE p.id = p_project_id AND p.owner_id = p_actor
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.is_project_owner(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.list_availability_windows(
  p_account_id uuid, p_project_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF actor <> p_account_id
    AND NOT mf_hiring.is_project_owner(p_project_id, actor)
    AND NOT mf_hiring.is_active_delegate(p_project_id, actor, 'COORDINATOR') THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', w.id,
        'accountId', w.account_id,
        'dayOfWeek', w.day_of_week,
        'startMinute', w.start_minute,
        'endMinute', w.end_minute,
        'timezone', w.timezone,
        'active', w.active
      )
      ORDER BY w.day_of_week, w.start_minute
    )
    FROM mf_hiring.interviewer_availability w
    WHERE w.account_id = p_account_id AND w.active
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.list_availability_windows(uuid, uuid) FROM PUBLIC;

-- 5. Enable forced RLS on new tables & extend policies cleanly to active delegates.
DO $policies$
BEGIN
  ALTER TABLE mf_hiring.project_delegate ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_hiring.project_delegate FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS delegate_select ON mf_hiring.project_delegate;
  DROP POLICY IF EXISTS delegate_insert ON mf_hiring.project_delegate;
  DROP POLICY IF EXISTS delegate_update ON mf_hiring.project_delegate;
  CREATE POLICY delegate_select ON mf_hiring.project_delegate FOR SELECT USING (
    owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR delegate_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );
  CREATE POLICY delegate_insert ON mf_hiring.project_delegate FOR INSERT WITH CHECK (
    owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND mf_hiring.is_project_owner(project_id, owner_id)
  );
  CREATE POLICY delegate_update ON mf_hiring.project_delegate FOR UPDATE USING (
    owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );

  ALTER TABLE mf_hiring.interviewer_availability ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_hiring.interviewer_availability FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS availability_owner ON mf_hiring.interviewer_availability;
  CREATE POLICY availability_owner ON mf_hiring.interviewer_availability FOR ALL USING (
    account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  ) WITH CHECK (
    account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );

  -- Application SELECT includes active delegates (UPDATE stays strictly owner/applicant!).
  DROP POLICY IF EXISTS app_party_select ON mf_hiring.application;
  CREATE POLICY app_party_select ON mf_hiring.application FOR SELECT USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR mf_hiring.is_active_delegate(project_id, nullif(current_setting('manfund.account_id', true), '')::uuid, NULL)
  );

  -- Interview rounds accept project owner OR active COORDINATOR delegate (permissive + restrictive).
  DROP POLICY IF EXISTS round_party ON mf_hiring.interview_round;
  DROP POLICY IF EXISTS round_coord_insert ON mf_hiring.interview_round;
  DROP POLICY IF EXISTS round_coord_update ON mf_hiring.interview_round;
  DROP POLICY IF EXISTS round_owner_insert ON mf_hiring.interview_round;
  DROP POLICY IF EXISTS round_owner_update ON mf_hiring.interview_round;
  CREATE POLICY round_party ON mf_hiring.interview_round FOR SELECT USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR mf_hiring.can_coordinate_application(application_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
  );
  CREATE POLICY round_coord_insert ON mf_hiring.interview_round FOR INSERT WITH CHECK (
    mf_hiring.can_coordinate_application(application_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
    AND EXISTS (
      SELECT FROM mf_hiring.application a
      WHERE a.id = interview_round.application_id
        AND a.owner_id = interview_round.owner_id
        AND a.applicant_id = interview_round.applicant_id
        AND a.status IN ('SHORTLISTED', 'INTERVIEWING')
    )
  );
  CREATE POLICY round_coord_update ON mf_hiring.interview_round FOR UPDATE
    USING (mf_hiring.can_coordinate_application(application_id, nullif(current_setting('manfund.account_id', true), '')::uuid))
    WITH CHECK (
      mf_hiring.can_coordinate_application(application_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
      AND EXISTS (
        SELECT FROM mf_hiring.application a
        WHERE a.id = interview_round.application_id
          AND a.owner_id = interview_round.owner_id
          AND a.applicant_id = interview_round.applicant_id
      )
    );

  -- Plan revisions readable by owner/applicant/active COORDINATOR; insertable by owner or active COORDINATOR.
  DROP POLICY IF EXISTS plan_party ON mf_hiring.interview_plan_revision;
  DROP POLICY IF EXISTS plan_insert ON mf_hiring.interview_plan_revision;
  CREATE POLICY plan_party ON mf_hiring.interview_plan_revision FOR SELECT USING (
    EXISTS (
      SELECT FROM mf_hiring.application a
      WHERE a.id = interview_plan_revision.application_id
        AND (
          a.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
          OR a.applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
          OR mf_hiring.is_active_delegate(a.project_id, nullif(current_setting('manfund.account_id', true), '')::uuid, 'COORDINATOR')
        )
    )
  );
  CREATE POLICY plan_insert ON mf_hiring.interview_plan_revision FOR INSERT WITH CHECK (
    coordinator_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND mf_hiring.can_coordinate_application(application_id, coordinator_id)
    AND EXISTS (
      SELECT FROM mf_hiring.application a
      WHERE a.id = interview_plan_revision.application_id
        AND a.status IN ('SHORTLISTED', 'INTERVIEWING')
    )
  );

  -- Inquiry messages accept owner, applicant, or active INBOX_RESPONDER delegate (read/send/mark-read).
  DROP POLICY IF EXISTS msg_party_select ON mf_hiring.inquiry_message;
  DROP POLICY IF EXISTS msg_sender_insert ON mf_hiring.inquiry_message;
  DROP POLICY IF EXISTS msg_recipient_update ON mf_hiring.inquiry_message;
  DROP POLICY IF EXISTS message_participants ON mf_hiring.inquiry_message;
  CREATE POLICY msg_party_select ON mf_hiring.inquiry_message FOR SELECT USING (
    mf_hiring.can_message_application(application_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
  );
  CREATE POLICY msg_sender_insert ON mf_hiring.inquiry_message FOR INSERT WITH CHECK (
    sender_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND mf_hiring.can_message_application(application_id, sender_id)
  );
  CREATE POLICY msg_recipient_update ON mf_hiring.inquiry_message FOR UPDATE
    USING (
      sender_id <> nullif(current_setting('manfund.account_id', true), '')::uuid
      AND mf_hiring.can_message_application(application_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
    )
    WITH CHECK (
      sender_id <> nullif(current_setting('manfund.account_id', true), '')::uuid
      AND mf_hiring.can_message_application(application_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
    );
  CREATE POLICY message_participants ON mf_hiring.inquiry_message AS RESTRICTIVE FOR INSERT WITH CHECK (
    EXISTS (
      SELECT FROM mf_hiring.application a
      WHERE a.id = inquiry_message.application_id
        AND a.owner_id = inquiry_message.owner_id
        AND a.applicant_id = inquiry_message.applicant_id
    )
  );
END $policies$;

-- Drop owner/applicant-only CHECK so active INBOX_RESPONDER delegates post under their own real sender_id.
ALTER TABLE mf_hiring.inquiry_message DROP CONSTRAINT IF EXISTS inquiry_message_sender_id_check;
ALTER TABLE mf_hiring.inquiry_message DROP CONSTRAINT IF EXISTS inquiry_message_check;

-- 6. Update SECURITY DEFINER functions for delegate support & zero leaked internal notes.
CREATE OR REPLACE FUNCTION mf_hiring.record_interview_plan_revision(
  p_application_id uuid, p_round_id uuid, p_version integer, p_coordinator_id uuid, p_snapshot jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth'
    OR p_coordinator_id <> nullif(current_setting('manfund.account_id', true), '')::uuid
    OR NOT mf_hiring.can_coordinate_application(p_application_id, p_coordinator_id)
    OR NOT EXISTS (
      SELECT FROM mf_hiring.application a
      WHERE a.id = p_application_id AND a.status IN ('SHORTLISTED', 'INTERVIEWING')
    ) THEN
    RAISE EXCEPTION 'INTERVIEW_PLAN_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  INSERT INTO mf_hiring.interview_plan_revision(id, application_id, round_id, version, coordinator_id, snapshot)
  VALUES (gen_random_uuid(), p_application_id, p_round_id, p_version, p_coordinator_id, p_snapshot);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.record_interview_plan_revision(uuid, uuid, integer, uuid, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_hiring.enqueue_notification(
  p_recipient_id uuid,
  p_event_type text,
  p_title text,
  p_summary text,
  p_resource_ref text,
  p_idempotency_key text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  mandatory boolean := p_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT');
  pref_in_app boolean;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF p_event_type NOT IN ('APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT') THEN
    RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
  END IF;
  IF p_recipient_id <> actor AND NOT EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE (
      (a.applicant_id = actor AND (a.owner_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
      OR (a.owner_id = actor AND (a.applicant_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
      OR (mf_hiring.is_active_delegate(a.project_id, actor, NULL) AND (a.applicant_id = p_recipient_id OR a.owner_id = p_recipient_id))
    )
  ) AND NOT EXISTS (
    SELECT FROM mf_hiring.project_delegate d
    WHERE (d.owner_id = actor AND d.delegate_id = p_recipient_id)
       OR (d.delegate_id = actor AND d.owner_id = p_recipient_id)
  ) THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF NOT mandatory THEN
    SELECT in_app INTO pref_in_app
    FROM mf_hiring.notification_preference
    WHERE account_id = p_recipient_id AND event_type = p_event_type;
    IF pref_in_app IS FALSE THEN
      RETURN false;
    END IF;
  END IF;
  INSERT INTO mf_hiring.notification_inbox(id, recipient_id, event_type, title, summary, resource_ref, idempotency_key)
  VALUES (gen_random_uuid(), p_recipient_id, p_event_type, left(p_title, 160), left(coalesce(p_summary, ''), 400), coalesce(p_resource_ref, ''), p_idempotency_key)
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.enqueue_notification(uuid, text, text, text, text, text) FROM PUBLIC;

-- Reuse mf_platform.outbox_event for durable email delivery (zero raw email PII stored in outbox payload).
CREATE OR REPLACE FUNCTION mf_hiring.enqueue_email_outbox(
  p_event_id text,
  p_recipient_id uuid,
  p_event_type text,
  p_subject text,
  p_summary text,
  p_resource_ref text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  mandatory boolean := p_event_type IN ('VAULT_SECURITY', 'SECURITY_ALERT');
  pref_email boolean;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF p_event_type NOT IN ('APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT') THEN
    RAISE EXCEPTION 'INVALID_EVENT_TYPE' USING ERRCODE = '22023';
  END IF;
  IF p_recipient_id <> actor AND NOT EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE (
      (a.applicant_id = actor AND (a.owner_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
      OR (a.owner_id = actor AND (a.applicant_id = p_recipient_id OR mf_hiring.is_active_delegate(a.project_id, p_recipient_id, NULL)))
      OR (mf_hiring.is_active_delegate(a.project_id, actor, NULL) AND (a.applicant_id = p_recipient_id OR a.owner_id = p_recipient_id))
    )
  ) THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF NOT mandatory THEN
    SELECT email INTO pref_email
    FROM mf_hiring.notification_preference
    WHERE account_id = p_recipient_id AND event_type = p_event_type;
    IF pref_email IS FALSE THEN
      RETURN false;
    END IF;
  END IF;
  INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status, attempts)
  VALUES (
    p_event_id,
    p_event_type,
    jsonb_build_object(
      'recipientId', p_recipient_id,
      'subject', left(p_subject, 160),
      'summary', left(coalesce(p_summary, ''), 400),
      'resourceRef', coalesce(p_resource_ref, '')
    ),
    'PENDING',
    0
  )
  ON CONFLICT (event_id) DO NOTHING;
  RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.enqueue_email_outbox(text, uuid, text, text, text, text) FROM PUBLIC;

-- Worker-only email lookup so outbox payload stores only recipient UUID (zero PII in queue rows).
CREATE OR REPLACE FUNCTION mf_platform.resolve_outbox_recipient_email(p_event_id text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_recipient uuid;
  v_email text;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT nullif(o.payload->>'recipientId', '')::uuid INTO v_recipient
  FROM mf_platform.outbox_event o
  WHERE o.event_id = p_event_id;
  IF v_recipient IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT a.email_normalized INTO v_email
  FROM mf_identity.account a
  WHERE a.id = v_recipient AND a.lifecycle_status = 'ACTIVE';
  RETURN v_email;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) FROM PUBLIC;

-- Refresh list_my_applications to include active delegated projects (no internal_notes or email leak!).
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
        'applicant_email', CASE WHEN app.owner_id = actor AND app.contact_consent_email THEN acc.email_normalized ELSE NULL END,
        'cover_note', app.cover_note,
        'qualifying_basis', app.qualifying_basis,
        'contact_consent_email', app.contact_consent_email,
        'contact_consent_phone', app.contact_consent_phone,
        'status', app.status,
        'respectful_message', app.respectful_message,
        'internal_notes', CASE WHEN app.owner_id = actor THEN app.internal_notes ELSE NULL END,
        'advisory_suggestion', CASE WHEN app.owner_id = actor THEN app.advisory_suggestion ELSE NULL END,
        'can_coordinate', app.owner_id = actor OR mf_hiring.is_active_delegate(app.project_id, actor, 'COORDINATOR'),
        'can_message_delegate', mf_hiring.is_active_delegate(app.project_id, actor, 'INBOX_RESPONDER'),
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
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.list_my_applications(bytea) FROM PUBLIC;

-- Owner-only human decision RPC so mf_auth never needs SELECT on internal_notes/advisory_suggestion (REC-13).
CREATE OR REPLACE FUNCTION mf_hiring.decide_application(
  p_app_id uuid,
  p_next_status text,
  p_expected_version integer,
  p_respectful_message text,
  p_internal_notes text,
  p_advisory_suggestion text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('manfund.account_id', true), '')::uuid;
  row_rec mf_hiring.application%ROWTYPE;
  upd_rec mf_hiring.application%ROWTYPE;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO row_rec FROM mf_hiring.application WHERE id = p_app_id FOR UPDATE;
  IF row_rec.id IS NULL THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  IF row_rec.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF row_rec.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  UPDATE mf_hiring.application
  SET status = p_next_status,
      respectful_message = coalesce(p_respectful_message, ''),
      internal_notes = coalesce(p_internal_notes, internal_notes),
      advisory_suggestion = coalesce(p_advisory_suggestion, advisory_suggestion),
      human_actor_id = actor,
      decided_at = clock_timestamp(),
      version = version + 1,
      updated_at = clock_timestamp()
  WHERE id = p_app_id
  RETURNING * INTO upd_rec;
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
    'internal_notes', upd_rec.internal_notes,
    'advisory_suggestion', upd_rec.advisory_suggestion,
    'version', upd_rec.version,
    'submitted_at', upd_rec.submitted_at,
    'decided_at', upd_rec.decided_at,
    'updated_at', upd_rec.updated_at
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.decide_application(uuid, text, integer, text, text, text) FROM PUBLIC;

-- 7. REC-13: Column-level SELECT tightening on mf_hiring.application (exclude internal_notes & advisory_suggestion).
DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    REVOKE SELECT ON TABLE mf_hiring.application FROM mf_auth;
    GRANT SELECT (
      id, opportunity_id, project_id, owner_id, applicant_id, cover_note,
      qualifying_basis, evidence_id, opportunity_version,
      contact_consent_email, contact_consent_phone, consent_updated_at,
      status, respectful_message, human_actor_id, version,
      submitted_at, decided_at, created_at, updated_at
    ) ON TABLE mf_hiring.application TO mf_auth;
    GRANT SELECT, INSERT, UPDATE ON mf_hiring.project_delegate TO mf_auth;
    GRANT SELECT, INSERT, UPDATE, DELETE ON mf_hiring.interviewer_availability TO mf_auth;
    GRANT UPDATE(read_at, delivered_at) ON mf_hiring.inquiry_message TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.is_active_delegate(uuid, uuid, text) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.can_coordinate_application(uuid, uuid) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.can_message_application(uuid, uuid) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.is_project_owner(uuid, uuid) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.list_availability_windows(uuid, uuid) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.enqueue_email_outbox(text, uuid, text, text, text, text) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.decide_application(uuid, text, integer, text, text, text) TO mf_auth;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_processor') THEN
    GRANT USAGE ON SCHEMA mf_platform TO mf_processor;
    GRANT SELECT, UPDATE(status, attempts, lease_until, last_error) ON mf_platform.outbox_event TO mf_processor;
    GRANT SELECT, INSERT ON mf_platform.event_delivery TO mf_processor;
    GRANT EXECUTE ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) TO mf_processor;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (28)
ON CONFLICT (version) DO NOTHING;

COMMIT;
