BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 21) THEN
    RAISE EXCEPTION 'Migration v21 (0021_provider_mfa_reviewer) required';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_hiring;
REVOKE ALL ON SCHEMA mf_hiring FROM PUBLIC;

-- MF-083..086, MF-096, MF-098: Applications with provisional pending-review entry,
-- strict consent separation, human-actor requirement on consequential decisions,
-- and partial unique active index preventing duplicate active applications.
CREATE TABLE IF NOT EXISTS mf_hiring.application (
  id uuid PRIMARY KEY,
  opportunity_id uuid NOT NULL REFERENCES mf_opportunities.opportunity(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  cover_note text NOT NULL DEFAULT '',
  qualifying_basis text NOT NULL CHECK (qualifying_basis IN ('CLEARED_PORTFOLIO', 'ASSESSMENT_PASS', 'PROVISIONAL_PENDING_REVIEW')),
  contact_consent_email boolean NOT NULL DEFAULT false,
  contact_consent_phone boolean NOT NULL DEFAULT false,
  consent_updated_at timestamptz NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEWING', 'REJECTED', 'WITHDRAWN')),
  respectful_message text NOT NULL DEFAULT '',
  internal_notes text NOT NULL DEFAULT '',
  advisory_suggestion text NULL,
  human_actor_id uuid NULL REFERENCES mf_identity.account(id),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  submitted_at timestamptz NULL,
  decided_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (applicant_id <> owner_id),
  -- MF-098: Consequential hiring decisions MUST record a human actor.
  CHECK (status NOT IN ('SHORTLISTED', 'INTERVIEWING', 'REJECTED') OR human_actor_id IS NOT NULL)
);
REVOKE ALL ON TABLE mf_hiring.application FROM PUBLIC;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_application
  ON mf_hiring.application (opportunity_id, applicant_id)
  WHERE status NOT IN ('WITHDRAWN', 'REJECTED');

-- MF-087 / MF-088: Multi-stage configurable interview rounds with approved HTTPS meeting links only.
CREATE TABLE IF NOT EXISTS mf_hiring.interview_round (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  round_number integer NOT NULL CHECK (round_number >= 1),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  interviewer_label text NOT NULL DEFAULT 'Hiring panel',
  scheduled_at timestamptz NULL,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  meeting_url text NULL CHECK (
    meeting_url IS NULL OR meeting_url ~ '^https://(meet[.]google[.]com|teams[.]microsoft[.]com|([a-z0-9-]+[.])?zoom[.]us)/[A-Za-z0-9/?=&._%-]+$'
  ),
  status text NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED', 'SCHEDULED', 'COMPLETED', 'CANCELLED')),
  outcome_notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, round_number)
);
REVOKE ALL ON TABLE mf_hiring.interview_round FROM PUBLIC;

-- MF-097: Two-party scoped inquiry inbox tied strictly to an application.
CREATE TABLE IF NOT EXISTS mf_hiring.inquiry_message (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES mf_hiring.application(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES mf_identity.account(id),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (sender_id = owner_id OR sender_id = applicant_id)
);
REVOKE ALL ON TABLE mf_hiring.inquiry_message FROM PUBLIC;

-- MF-052: Event-scoped notification preferences (mandatory security events cannot be muted).
CREATE TABLE IF NOT EXISTS mf_hiring.notification_preference (
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  event_type text NOT NULL CHECK (event_type IN ('APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT')),
  in_app boolean NOT NULL DEFAULT true,
  email boolean NOT NULL DEFAULT true,
  mandatory boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, event_type),
  CHECK (NOT mandatory OR (in_app AND email))
);
REVOKE ALL ON TABLE mf_hiring.notification_preference FROM PUBLIC;

-- MF-166: Committed in-app notification inbox with idempotent event deduplication.
CREATE TABLE IF NOT EXISTS mf_hiring.notification_inbox (
  id uuid PRIMARY KEY,
  recipient_id uuid NOT NULL REFERENCES mf_identity.account(id),
  event_type text NOT NULL CHECK (event_type IN ('APPLICATION_STATUS', 'INTERVIEW_SCHEDULED', 'INQUIRY_MESSAGE', 'VAULT_SECURITY', 'SECURITY_ALERT')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  summary text NOT NULL DEFAULT '',
  resource_ref text NOT NULL DEFAULT '',
  read_at timestamptz NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_hiring.notification_inbox FROM PUBLIC;

DO $policies$
BEGIN
  ALTER TABLE mf_hiring.application ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_hiring.application FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS app_party_select ON mf_hiring.application;
  DROP POLICY IF EXISTS app_applicant_insert ON mf_hiring.application;
  DROP POLICY IF EXISTS app_party_update ON mf_hiring.application;
  CREATE POLICY app_party_select ON mf_hiring.application FOR SELECT USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );
  CREATE POLICY app_applicant_insert ON mf_hiring.application FOR INSERT WITH CHECK (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );
  CREATE POLICY app_party_update ON mf_hiring.application FOR UPDATE USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );

  ALTER TABLE mf_hiring.interview_round ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_hiring.interview_round FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS round_party ON mf_hiring.interview_round;
  CREATE POLICY round_party ON mf_hiring.interview_round USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );

  ALTER TABLE mf_hiring.inquiry_message ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_hiring.inquiry_message FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS msg_party_select ON mf_hiring.inquiry_message;
  DROP POLICY IF EXISTS msg_sender_insert ON mf_hiring.inquiry_message;
  CREATE POLICY msg_party_select ON mf_hiring.inquiry_message FOR SELECT USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );
  CREATE POLICY msg_sender_insert ON mf_hiring.inquiry_message FOR INSERT WITH CHECK (
    sender_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND (applicant_id = sender_id OR owner_id = sender_id)
  );

  ALTER TABLE mf_hiring.notification_preference ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_hiring.notification_preference FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS pref_owner ON mf_hiring.notification_preference;
  CREATE POLICY pref_owner ON mf_hiring.notification_preference USING (
    account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );

  ALTER TABLE mf_hiring.notification_inbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_hiring.notification_inbox FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS inbox_owner_select ON mf_hiring.notification_inbox;
  DROP POLICY IF EXISTS inbox_owner_update ON mf_hiring.notification_inbox;
  DROP POLICY IF EXISTS inbox_insert_any ON mf_hiring.notification_inbox;
  DROP POLICY IF EXISTS inbox_insert_party ON mf_hiring.notification_inbox;
  CREATE POLICY inbox_owner_select ON mf_hiring.notification_inbox FOR SELECT USING (
    recipient_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );
  CREATE POLICY inbox_owner_update ON mf_hiring.notification_inbox FOR UPDATE USING (
    recipient_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );
END $policies$;

-- Least-privilege SECURITY DEFINER notification enqueue (avoids INSERT ... ON CONFLICT RLS SELECT conflict
-- while strictly forbidding notifications to unrelated accounts).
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
    WHERE (a.applicant_id = actor AND a.owner_id = p_recipient_id)
       OR (a.owner_id = actor AND a.applicant_id = p_recipient_id)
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

-- Least-privilege SECURITY DEFINER helper: returns owner_id ONLY for published, verified, unblocked role calls.
CREATE OR REPLACE FUNCTION mf_opportunities.published_opportunity_owner(p_opp_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_owner uuid;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT o.owner_id INTO v_owner
  FROM mf_opportunities.opportunity o
  JOIN mf_opportunities.published_role_calls v ON v.id = o.id
  WHERE o.id = p_opp_id;
  RETURN v_owner;
END $fn$;
REVOKE ALL ON FUNCTION mf_opportunities.published_opportunity_owner(uuid) FROM PUBLIC;

-- Least-privilege SECURITY DEFINER projection: lists applications for the active session actor
-- with cross-RLS joins for opportunity/project titles, applicant stage name, and strictly consented email.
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
        'version', app.version,
        'submitted_at', app.submitted_at,
        'decided_at', app.decided_at,
        'updated_at', app.updated_at
      )
      ORDER BY app.updated_at DESC
    )
    FROM (
      SELECT * FROM mf_hiring.application
      WHERE applicant_id = actor OR owner_id = actor
      ORDER BY updated_at DESC
      LIMIT 100
    ) app
    JOIN mf_opportunities.opportunity o ON o.id = app.opportunity_id
    JOIN mf_opportunities.project p ON p.id = app.project_id
    LEFT JOIN mf_profile.person_profile prof ON prof.account_id = app.applicant_id
    LEFT JOIN mf_identity.account acc ON acc.id = app.applicant_id
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.list_my_applications(bytea) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_hiring TO mf_auth;
    GRANT SELECT, INSERT, UPDATE ON mf_hiring.application, mf_hiring.interview_round,
      mf_hiring.notification_preference TO mf_auth;
    GRANT SELECT, UPDATE ON mf_hiring.notification_inbox TO mf_auth;
    GRANT SELECT, INSERT ON mf_hiring.inquiry_message TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_opportunities.published_opportunity_owner(uuid) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.list_my_applications(bytea) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_hiring.enqueue_notification(uuid, text, text, text, text, text) TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (22)
ON CONFLICT (version) DO NOTHING;

COMMIT;
