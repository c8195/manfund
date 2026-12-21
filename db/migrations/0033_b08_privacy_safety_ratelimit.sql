BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 32) THEN
    RAISE EXCEPTION 'Synthetic schema v32 required for B08 governance/privacy/safety';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_governance;
REVOKE ALL ON SCHEMA mf_governance FROM PUBLIC;

-- MF-016: Zero-new-infra PostgreSQL sliding-window rate-limit log.
CREATE TABLE IF NOT EXISTS mf_governance.rate_limit_hit (
  id bigserial PRIMARY KEY,
  bucket text NOT NULL CHECK (length(btrim(bucket)) BETWEEN 1 AND 80),
  subject_key text NOT NULL CHECK (length(btrim(subject_key)) BETWEEN 1 AND 128),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_rl_bucket_subject_time
  ON mf_governance.rate_limit_hit (bucket, subject_key, created_at DESC);
REVOKE ALL ON TABLE mf_governance.rate_limit_hit FROM PUBLIC;

-- MF-013: Privacy export, sharing withdrawal, and account deletion requests.
CREATE TABLE IF NOT EXISTS mf_governance.privacy_request (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  kind text NOT NULL CHECK (kind IN ('EXPORT', 'WITHDRAW_SHARING', 'DELETE_ACCOUNT')),
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'HELD_APPEAL', 'CANCELLED')),
  export_payload jsonb NULL,
  note text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz NULL
);
REVOKE ALL ON TABLE mf_governance.privacy_request FROM PUBLIC;

-- MF-172: Durable deletion tombstone ledger re-applied after pg_restore.
CREATE TABLE IF NOT EXISTS mf_governance.deletion_tombstone (
  subject_type text NOT NULL CHECK (subject_type IN ('ACCOUNT', 'PORTFOLIO_ITEM', 'EVIDENCE', 'DRAFT')),
  subject_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 400),
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  applied_count integer NOT NULL DEFAULT 1 CHECK (applied_count >= 1),
  PRIMARY KEY (subject_type, subject_id)
);
REVOKE ALL ON TABLE mf_governance.deletion_tombstone FROM PUBLIC;

-- MF-176: Retention policy matrix per evidence class (raw originals excluded from backups).
CREATE TABLE IF NOT EXISTS mf_governance.retention_policy (
  evidence_class text PRIMARY KEY,
  purpose text NOT NULL,
  retention_days integer NOT NULL CHECK (retention_days >= 1),
  appeal_window_days integer NOT NULL DEFAULT 7 CHECK (appeal_window_days >= 0),
  deletion_action text NOT NULL,
  include_in_backup boolean NOT NULL DEFAULT false,
  processor text NOT NULL DEFAULT 'MAN-FUND local synthetic'
);
REVOKE ALL ON TABLE mf_governance.retention_policy FROM PUBLIC;

INSERT INTO mf_governance.retention_policy(evidence_class, purpose, retention_days, appeal_window_days, deletion_action, include_in_backup, processor)
VALUES
  ('GOV_ID_RAW', 'Publisher / candidate identity verification', 7, 7, 'PURGE_OBJECT_AND_TOMBSTONE', false, 'Local quarantine only'),
  ('MEDIA_ORIGINAL', 'Portfolio upload malware scan input', 1, 7, 'PURGE_QUARANTINE_ORIGINAL', false, 'ClamAV + sharp local worker'),
  ('WATERMARKED_PREVIEW', 'View-only Vault preview cache', 30, 7, 'EXPIRE_DERIVATIVE', false, 'Local sharp derivative cache'),
  ('AUDIT_CHAIN', 'Security & access accountability', 365, 0, 'ARCHIVE_HASH_CHAIN', true, 'PostgreSQL append-only audit_event'),
  ('CONSENT_LEDGER', 'Legal consent & offer acceptance proof', 365, 0, 'RETAIN_MINIMAL_RECEIPT', true, 'PostgreSQL immutable tables')
ON CONFLICT (evidence_class) DO NOTHING;

-- MF-176: Case-scoped retention with 7-day appeal hold (protects ONLY the appealed case).
CREATE TABLE IF NOT EXISTS mf_governance.evidence_retention_case (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  evidence_class text NOT NULL REFERENCES mf_governance.retention_policy(evidence_class),
  subject_ref text NOT NULL,
  expires_at timestamptz NOT NULL,
  appeal_held boolean NOT NULL DEFAULT false,
  appeal_opened_at timestamptz NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'APPEAL_HELD', 'PURGED')),
  purged_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_governance.evidence_retention_case FROM PUBLIC;

-- MF-055 / MF-151 / MF-183: Independent confidential whistleblower reporting queue.
-- Clean-room pattern inspired by GlobaLeaks/SecureDrop (AGPL-3.0, zero code copied).
CREATE TABLE IF NOT EXISTS mf_governance.whistleblower_report (
  id uuid PRIMARY KEY,
  receipt_hash text NOT NULL UNIQUE CHECK (receipt_hash ~ '^[a-f0-9]{64}$'),
  reporter_id uuid NULL REFERENCES mf_identity.account(id),
  accused_account_id uuid NULL REFERENCES mf_identity.account(id),
  project_id uuid NULL REFERENCES mf_opportunities.project(id),
  category text NOT NULL CHECK (category IN ('MISLEADING_ROLE', 'ABUSE', 'HARASSMENT', 'LEAK', 'SAFETY', 'RETALIATION', 'OTHER')),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 10 AND 2000),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED')),
  assigned_reviewer_id uuid NULL REFERENCES mf_identity.account(id),
  conflict_excluded_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  resolution_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_governance.whistleblower_report FROM PUBLIC;

-- MF-056: Moderation actions separating classifier suggestions from human decisions.
CREATE TABLE IF NOT EXISTS mf_governance.moderation_action (
  id uuid PRIMARY KEY,
  target_type text NOT NULL CHECK (target_type IN ('OPPORTUNITY', 'PORTFOLIO_ITEM', 'PROFILE', 'PROJECT')),
  target_id uuid NOT NULL,
  target_revision integer NOT NULL CHECK (target_revision >= 1),
  action text NOT NULL CHECK (action IN ('HIDE', 'RESTORE')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 1000),
  classifier_suggestion text NULL,
  actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  reverses_action_id uuid NULL REFERENCES mf_governance.moderation_action(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_governance.moderation_action FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mf_governance.moderation_appeal (
  id uuid PRIMARY KEY,
  moderation_action_id uuid NOT NULL REFERENCES mf_governance.moderation_action(id) ON DELETE RESTRICT,
  original_actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  appellant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 1000),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'UPHELD', 'REVERSED')),
  reviewer_id uuid NULL REFERENCES mf_identity.account(id),
  review_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz NULL,
  CHECK (reviewer_id IS NULL OR reviewer_id <> original_actor_id)
);
REVOKE ALL ON TABLE mf_governance.moderation_appeal FROM PUBLIC;

-- Enable + force RLS across every B08 privacy/safety/moderation table.
DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'rate_limit_hit', 'privacy_request', 'deletion_tombstone', 'retention_policy',
    'evidence_retention_case', 'whistleblower_report', 'moderation_action', 'moderation_appeal'
  ] LOOP
    EXECUTE format('ALTER TABLE mf_governance.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_governance.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS privacy_self_select ON mf_governance.privacy_request;
CREATE POLICY privacy_self_select ON mf_governance.privacy_request FOR SELECT USING (
  account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
);

DROP POLICY IF EXISTS retention_policy_read ON mf_governance.retention_policy;
CREATE POLICY retention_policy_read ON mf_governance.retention_policy FOR SELECT USING (true);

DROP POLICY IF EXISTS retention_case_self ON mf_governance.evidence_retention_case;
CREATE POLICY retention_case_self ON mf_governance.evidence_retention_case FOR SELECT USING (
  account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
);

DROP POLICY IF EXISTS wb_self_or_independent_reviewer ON mf_governance.whistleblower_report;
CREATE POLICY wb_self_or_independent_reviewer ON mf_governance.whistleblower_report FOR SELECT USING (
  (reporter_id IS NOT NULL AND reporter_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  AND NOT (nullif(current_setting('manfund.account_id', true), '')::uuid = ANY(conflict_excluded_ids))
);

DROP POLICY IF EXISTS mod_appeal_appellant ON mf_governance.moderation_appeal;
CREATE POLICY mod_appeal_appellant ON mf_governance.moderation_appeal FOR SELECT USING (
  appellant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
);

-- MF-016: Atomic rolling-window rate limit check (works with or without edge proxy).
CREATE OR REPLACE FUNCTION mf_governance.check_rate_limit(
  p_bucket text, p_subject_key text, p_limit integer, p_window_seconds integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_cutoff timestamptz := v_now - make_interval(secs => greatest(1, p_window_seconds));
  v_count integer;
  v_oldest timestamptz;
  v_retry integer;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_bucket || '::' || p_subject_key, 99016));
  DELETE FROM mf_governance.rate_limit_hit
    WHERE bucket = p_bucket AND subject_key = p_subject_key AND created_at < v_cutoff;
  SELECT count(*)::int, min(created_at) INTO v_count, v_oldest
    FROM mf_governance.rate_limit_hit
    WHERE bucket = p_bucket AND subject_key = p_subject_key AND created_at >= v_cutoff;
  IF v_count >= p_limit THEN
    v_retry := greatest(1, ceil(extract(epoch FROM ((v_oldest + make_interval(secs => p_window_seconds)) - v_now)))::int);
    RETURN jsonb_build_object('allowed', false, 'retryAfterSeconds', v_retry, 'remaining', 0);
  END IF;
  INSERT INTO mf_governance.rate_limit_hit(bucket, subject_key, created_at) VALUES (p_bucket, p_subject_key, v_now);
  RETURN jsonb_build_object('allowed', true, 'retryAfterSeconds', 0, 'remaining', greatest(0, p_limit - v_count - 1));
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.check_rate_limit(text, text, integer, integer) FROM PUBLIC;

-- MF-013: Queue privacy export (regenerated against CURRENT sharing rights — zero other users' private messages).
CREATE OR REPLACE FUNCTION mf_governance.create_privacy_request(
  p_bearer bytea, p_kind text, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_req mf_governance.privacy_request;
  v_export jsonb := NULL;
BEGIN
  IF p_kind NOT IN ('EXPORT', 'WITHDRAW_SHARING', 'DELETE_ACCOUNT') THEN
    RAISE EXCEPTION 'INVALID_PRIVACY_KIND' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'WITHDRAW_SHARING' THEN
    -- Withdraw optional email/phone sharing across all active applications by this user immediately.
    UPDATE mf_hiring.application
    SET contact_consent_email = false, contact_consent_phone = false,
        consent_updated_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
    WHERE applicant_id = actor;
  END IF;
  IF p_kind = 'EXPORT' THEN
    v_export := mf_governance.build_user_export(actor);
  END IF;
  IF p_kind = 'DELETE_ACCOUNT' THEN
    INSERT INTO mf_governance.deletion_tombstone(subject_type, subject_id, reason)
    VALUES ('ACCOUNT', actor, coalesce(nullif(btrim(p_note), ''), 'User erasure request'))
    ON CONFLICT (subject_type, subject_id) DO UPDATE
      SET reason = EXCLUDED.reason, applied_count = mf_governance.deletion_tombstone.applied_count + 1;
    UPDATE mf_identity.account SET lifecycle_status = 'TRUST_SUSPENDED' WHERE id = actor;
    UPDATE mf_identity.session SET revoked_at = clock_timestamp() WHERE account_id = actor AND revoked_at IS NULL;
  END IF;
  INSERT INTO mf_governance.privacy_request(id, account_id, kind, status, export_payload, note, completed_at)
  VALUES (
    gen_random_uuid(), actor, p_kind,
    CASE WHEN p_kind = 'EXPORT' THEN 'QUEUED' ELSE 'COMPLETED' END,
    v_export, left(coalesce(p_note, ''), 400),
    CASE WHEN p_kind = 'EXPORT' THEN NULL ELSE clock_timestamp() END
  ) RETURNING * INTO v_req;
  PERFORM mf_engagements.append_audit(actor::text, 'privacy:' || actor::text, 'privacy.' || lower(p_kind), 'ALLOW', 'req=' || v_req.id::text);
  RETURN to_jsonb(v_req);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.create_privacy_request(bytea, text, text) FROM PUBLIC;

-- Helper: build personal export strictly scoped to `p_actor` (excludes other participants' private messages).
CREATE OR REPLACE FUNCTION mf_governance.build_user_export(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  RETURN jsonb_build_object(
    'generatedAt', clock_timestamp(),
    'account', (SELECT jsonb_build_object('id', id, 'lifecycleStatus', lifecycle_status, 'ageEligible', age_eligible) FROM mf_identity.account WHERE id = p_actor),
    'profile', (SELECT jsonb_build_object('stageName', stage_name, 'bio', bio) FROM mf_profile.person_profile WHERE account_id = p_actor),
    'applications', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'status', status, 'contactConsentEmail', contact_consent_email, 'contactConsentPhone', contact_consent_phone
    )) FROM mf_hiring.application WHERE applicant_id = p_actor), '[]'::jsonb),
    'ownMessagesSent', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'body', body, 'createdAt', created_at
    )) FROM mf_hiring.inquiry_message WHERE sender_id = p_actor), '[]'::jsonb)
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.build_user_export(uuid) FROM PUBLIC;

-- Regenerate queued export against CURRENT rights immediately before release (MF-013).
CREATE OR REPLACE FUNCTION mf_governance.complete_privacy_export(
  p_bearer bytea, p_request uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_req mf_governance.privacy_request;
  v_fresh jsonb;
BEGIN
  SELECT * INTO v_req FROM mf_governance.privacy_request WHERE id = p_request AND account_id = actor AND kind = 'EXPORT' FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  v_fresh := mf_governance.build_user_export(actor);
  UPDATE mf_governance.privacy_request
  SET status = 'COMPLETED', export_payload = v_fresh, version = version + 1, completed_at = clock_timestamp()
  WHERE id = p_request RETURNING * INTO v_req;
  RETURN to_jsonb(v_req);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.complete_privacy_export(bytea, uuid) FROM PUBLIC;

-- MF-172: Re-apply deletion tombstones after pg_restore before reconnecting clients.
CREATE OR REPLACE FUNCTION mf_governance.apply_deletion_tombstones()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_count integer := 0;
BEGIN
  IF current_database() <> 'manfund_synthetic' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  WITH purged AS (
    UPDATE mf_identity.account a
    SET lifecycle_status = 'TRUST_SUSPENDED'
    FROM mf_governance.deletion_tombstone t
    WHERE t.subject_type = 'ACCOUNT' AND a.id = t.subject_id AND a.lifecycle_status <> 'TRUST_SUSPENDED'
    RETURNING a.id
  )
  SELECT count(*)::int INTO v_count FROM purged;
  UPDATE mf_identity.session s SET revoked_at = clock_timestamp()
  FROM mf_governance.deletion_tombstone t
  WHERE t.subject_type = 'ACCOUNT' AND s.account_id = t.subject_id AND s.revoked_at IS NULL;
  RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.apply_deletion_tombstones() FROM PUBLIC;

-- MF-176: Open 7-day appeal hold on a single retention case; purge on resolution.
CREATE OR REPLACE FUNCTION mf_governance.manage_retention_case(
  p_bearer bytea, p_case uuid, p_action text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_row mf_governance.evidence_retention_case;
BEGIN
  SELECT * INTO v_row FROM mf_governance.evidence_retention_case WHERE id = p_case FOR UPDATE;
  IF v_row.id IS NULL OR v_row.account_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_action = 'APPEAL_HOLD' THEN
    IF v_row.status <> 'ACTIVE' OR clock_timestamp() > v_row.expires_at THEN
      RAISE EXCEPTION 'APPEAL_WINDOW_EXPIRED' USING ERRCODE = '23P01';
    END IF;
    UPDATE mf_governance.evidence_retention_case
    SET appeal_held = true, appeal_opened_at = clock_timestamp(), status = 'APPEAL_HELD'
    WHERE id = p_case RETURNING * INTO v_row;
  ELSIF p_action = 'RESOLVE_PURGE' THEN
    UPDATE mf_governance.evidence_retention_case
    SET appeal_held = false, status = 'PURGED', purged_at = clock_timestamp()
    WHERE id = p_case RETURNING * INTO v_row;
  ELSE
    RAISE EXCEPTION 'INVALID_ACTION' USING ERRCODE = '22023';
  END IF;
  PERFORM mf_engagements.append_audit(actor::text, 'privacy:' || actor::text, 'retention.' || lower(p_action), 'ALLOW', 'case=' || p_case::text);
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.manage_retention_case(bytea, uuid, text) FROM PUBLIC;

-- MF-055 / MF-151 / MF-183: File confidential whistleblower report (anonymous or signed-in).
-- Automatically adds accused account AND project owner into conflict_excluded_ids!
CREATE OR REPLACE FUNCTION mf_governance.file_whistleblower_report(
  p_receipt_hash text, p_reporter uuid, p_accused uuid, p_project uuid, p_category text, p_summary text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_owner uuid := NULL;
  v_excluded uuid[] := ARRAY[]::uuid[];
  v_id uuid := gen_random_uuid();
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project;
  END IF;
  IF p_accused IS NOT NULL THEN v_excluded := array_append(v_excluded, p_accused); END IF;
  IF v_owner IS NOT NULL AND NOT (v_owner = ANY(v_excluded)) THEN v_excluded := array_append(v_excluded, v_owner); END IF;
  INSERT INTO mf_governance.whistleblower_report(id, receipt_hash, reporter_id, accused_account_id, project_id, category, summary, conflict_excluded_ids)
  VALUES (v_id, p_receipt_hash, p_reporter, p_accused, p_project, p_category, btrim(p_summary), v_excluded);
  PERFORM mf_engagements.append_audit(coalesce(p_reporter::text, 'anonymous'), 'whistleblower', 'report.filed', 'ALLOW', 'id=' || v_id::text || ' cat=' || p_category);
  RETURN jsonb_build_object('reportId', v_id, 'status', 'OPEN');
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.file_whistleblower_report(text, uuid, uuid, uuid, text, text) FROM PUBLIC;

-- Anonymous status lookup by SHA-256(receipt_code) — never returns reporter/accused/evidence to unauthorized callers.
CREATE OR REPLACE FUNCTION mf_governance.lookup_whistleblower_receipt(p_receipt_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_row record;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT id, category, status, resolution_note, created_at, updated_at INTO v_row
  FROM mf_governance.whistleblower_report WHERE receipt_hash = p_receipt_hash;
  IF v_row.id IS NULL THEN RETURN jsonb_build_object('found', false); END IF;
  RETURN jsonb_build_object('found', true, 'id', v_row.id, 'category', v_row.category,
    'status', v_row.status, 'resolutionNote', v_row.resolution_note, 'createdAt', v_row.created_at);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.lookup_whistleblower_receipt(text) FROM PUBLIC;

-- Conflict-filtered whistleblower queue (MF-055 / MF-151): NEVER returns rows naming the caller!
CREATE OR REPLACE FUNCTION mf_governance.list_whistleblower_queue(p_bearer bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'category', category, 'status', status, 'summary', summary,
      'projectId', project_id, 'createdAt', created_at
    ) ORDER BY created_at DESC)
    FROM mf_governance.whistleblower_report
    WHERE NOT (actor = ANY(conflict_excluded_ids))
      AND (reporter_id IS NULL OR reporter_id <> actor)
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.list_whistleblower_queue(bytea) FROM PUBLIC;

-- MF-056: Record moderation HIDE + independent appeal reversal (restoring authorized revision only).
CREATE OR REPLACE FUNCTION mf_governance.create_moderation_action(
  p_bearer bytea, p_target_type text, p_target_id uuid, p_revision integer, p_reason text, p_suggestion text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_row mf_governance.moderation_action;
BEGIN
  INSERT INTO mf_governance.moderation_action(id, target_type, target_id, target_revision, action, reason, classifier_suggestion, actor_id)
  VALUES (gen_random_uuid(), p_target_type, p_target_id, p_revision, 'HIDE', btrim(p_reason), nullif(btrim(p_suggestion), ''), actor)
  RETURNING * INTO v_row;
  PERFORM mf_engagements.append_audit(actor::text, 'moderation', 'action.hide', 'ALLOW', 'target=' || p_target_id::text || ' rev=' || p_revision::text);
  RETURN to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.create_moderation_action(bytea, text, uuid, integer, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.file_moderation_appeal(
  p_bearer bytea, p_action_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_act mf_governance.moderation_action;
  v_app mf_governance.moderation_appeal;
BEGIN
  SELECT * INTO v_act FROM mf_governance.moderation_action WHERE id = p_action_id;
  IF v_act.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023'; END IF;
  INSERT INTO mf_governance.moderation_appeal(id, moderation_action_id, original_actor_id, appellant_id, reason)
  VALUES (gen_random_uuid(), p_action_id, v_act.actor_id, actor, btrim(p_reason))
  RETURNING * INTO v_app;
  RETURN to_jsonb(v_app);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.file_moderation_appeal(bytea, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_governance.decide_moderation_appeal(
  p_bearer bytea, p_appeal_id uuid, p_decision text, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_fresh_mfa_actor(p_bearer);
  v_app mf_governance.moderation_appeal;
  v_orig mf_governance.moderation_action;
  v_restore mf_governance.moderation_action;
BEGIN
  SELECT * INTO v_app FROM mf_governance.moderation_appeal WHERE id = p_appeal_id FOR UPDATE;
  IF v_app.id IS NULL OR v_app.status <> 'PENDING' THEN RAISE EXCEPTION 'APPEAL_STATE_CONFLICT' USING ERRCODE = '23P01'; END IF;
  IF v_app.original_actor_id = actor THEN
    PERFORM mf_engagements.append_audit(actor::text, 'moderation', 'appeal.decide', 'DENY', 'SAME_REVIEWER_FORBIDDEN');
    RETURN jsonb_build_object('denied', true, 'reason', 'APPEAL_REQUIRES_INDEPENDENT_REVIEWER');
  END IF;
  IF p_decision NOT IN ('UPHELD', 'REVERSED') THEN RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023'; END IF;
  UPDATE mf_governance.moderation_appeal
  SET status = p_decision, reviewer_id = actor, review_note = btrim(coalesce(p_note, '')), resolved_at = clock_timestamp()
  WHERE id = p_appeal_id RETURNING * INTO v_app;
  IF p_decision = 'REVERSED' THEN
    SELECT * INTO v_orig FROM mf_governance.moderation_action WHERE id = v_app.moderation_action_id;
    INSERT INTO mf_governance.moderation_action(id, target_type, target_id, target_revision, action, reason, actor_id, reverses_action_id)
    VALUES (gen_random_uuid(), v_orig.target_type, v_orig.target_id, v_orig.target_revision, 'RESTORE',
      'Appeal reversed: ' || left(btrim(coalesce(p_note, 'Authorized revision restored')), 500), actor, v_orig.id)
    RETURNING * INTO v_restore;
  END IF;
  PERFORM mf_engagements.append_audit(actor::text, 'moderation', 'appeal.' || lower(p_decision), 'ALLOW', 'appeal=' || p_appeal_id::text);
  RETURN jsonb_build_object('appeal', to_jsonb(v_app), 'restoreAction', to_jsonb(v_restore));
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.decide_moderation_appeal(bytea, uuid, text, text) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_governance TO mf_auth;
    GRANT SELECT ON mf_governance.privacy_request, mf_governance.retention_policy,
      mf_governance.evidence_retention_case, mf_governance.moderation_appeal TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_governance.check_rate_limit(text, text, integer, integer),
      mf_governance.create_privacy_request(bytea, text, text),
      mf_governance.complete_privacy_export(bytea, uuid),
      mf_governance.manage_retention_case(bytea, uuid, text),
      mf_governance.file_whistleblower_report(text, uuid, uuid, uuid, text, text),
      mf_governance.lookup_whistleblower_receipt(text),
      mf_governance.list_whistleblower_queue(bytea),
      mf_governance.create_moderation_action(bytea, text, uuid, integer, text, text),
      mf_governance.file_moderation_appeal(bytea, uuid, text),
      mf_governance.decide_moderation_appeal(bytea, uuid, text, text)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (33) ON CONFLICT DO NOTHING;
COMMIT;
