BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 19) THEN
    RAISE EXCEPTION 'B05 review and profile search migration v19 required';
  END IF;
END
$guard$;

-- DEF-001: Enforce m.revoked_at IS NULL on all three SECURITY DEFINER reviewer gateways.
-- 1. mf_profile.review_badge (from 0014)
CREATE OR REPLACE FUNCTION mf_profile.review_badge(
  bearer bytea, review_case_id text, action_name text, badge_id uuid, badge_tier text,
  claim_scope text, valid_until timestamptz, source_reference text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE actor uuid; subject uuid; result uuid;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Review denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
    WHERE s.token_sha256 = bearer AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
      AND s.epoch = a.revocation_epoch AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > clock_timestamp()
      AND EXISTS (SELECT FROM mf_identity.mfa_assertion m WHERE m.session_id = s.id
        AND m.account_id = s.account_id AND m.issuer = s.issuer AND m.subject = s.subject
        AND m.audience = s.audience AND m.revoked_at IS NULL AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp() AND m.amr && ARRAY['totp', 'mfa']);
  SELECT c.subject_id INTO subject FROM mf_identity.review_case c
    JOIN mf_identity.officer_grant g ON g.case_id = c.id AND g.account_id = actor
    WHERE c.id = review_case_id AND c.assigned_officer_id = actor::text
      AND c.purpose = g.purpose AND c.grant_expires_at > clock_timestamp()
      AND g.starts_at <= clock_timestamp() AND g.expires_at > clock_timestamp()
      AND (c.sensitivity = 'NORMAL' OR g.purpose = 'high_review') FOR UPDATE OF c, g;
  IF actor IS NULL OR subject IS NULL OR actor = subject THEN
    RAISE EXCEPTION 'Review denied' USING ERRCODE = '42501';
  END IF;
  IF action_name = 'ISSUE' THEN
    IF badge_tier NOT IN ('PERSONAL_IDENTITY', 'ORG_REPRESENTATION') OR badge_tier IS NULL
      OR valid_until IS NULL OR NOT isfinite(valid_until) OR valid_until <= clock_timestamp()
      OR nullif(btrim(claim_scope), '') IS NULL OR nullif(btrim(source_reference), '') IS NULL THEN
      RAISE EXCEPTION 'Invalid claim' USING ERRCODE = '22023';
    END IF;
    INSERT INTO mf_profile.badge(id, account_id, tier, issuer, scope, expires_at, disclosure, verification_source)
      VALUES (badge_id, subject, badge_tier, actor::text, claim_scope, valid_until,
        CASE WHEN badge_tier = 'ORG_REPRESENTATION' THEN 'Time-bounded organizational authority only. Not an endorsement or financial promise.'
        ELSE 'Identity check only. Not an endorsement or financial promise.' END, source_reference)
      RETURNING id INTO result;
  ELSIF action_name = 'REVOKE' THEN
    UPDATE mf_profile.badge SET revoked_at = clock_timestamp()
      WHERE id = badge_id AND account_id = subject AND revoked_at IS NULL RETURNING id INTO result;
    IF result IS NULL THEN RAISE EXCEPTION 'Review denied' USING ERRCODE = '42501'; END IF;
  ELSE
    RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
  END IF;
  INSERT INTO mf_profile.badge_review_event(id, badge_id, reviewer_id, case_id, action)
    VALUES (gen_random_uuid(), result, actor, review_case_id, action_name);
  RETURN result;
END $body$;
REVOKE ALL ON FUNCTION mf_profile.review_badge(bytea, text, text, uuid, text, text, timestamptz, text) FROM PUBLIC;

-- 2. mf_profile.b04_admin (from 0015)
CREATE OR REPLACE FUNCTION mf_profile.b04_admin(bearer bytea, cap text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE
  actor uuid;
  node mf_profile.taxonomy_node%ROWTYPE;
  successor mf_profile.taxonomy_node%ROWTYPE;
  item mf_profile.portfolio_item%ROWTYPE;
  action text := payload->>'action';
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR cap NOT IN ('taxonomy', 'reels') THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor FROM mf_identity.session s
    JOIN mf_identity.account a ON a.id = s.account_id
    JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
    JOIN mf_profile.admin_capability g ON g.account_id = s.account_id AND g.capability = cap
    WHERE s.token_sha256 = bearer AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
      AND s.epoch = a.revocation_epoch AND a.lifecycle_status = 'ACTIVE'
      AND e.subject_expires_at > clock_timestamp()
      AND g.starts_at <= clock_timestamp() AND g.expires_at > clock_timestamp()
      AND EXISTS (SELECT FROM mf_identity.mfa_assertion m WHERE m.session_id = s.id
        AND m.account_id = s.account_id AND m.issuer = s.issuer AND m.subject = s.subject
        AND m.audience = s.audience AND m.revoked_at IS NULL AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp() AND m.amr && ARRAY['totp', 'mfa'])
    FOR UPDATE OF g;
  IF actor IS NULL THEN RAISE EXCEPTION 'Denied' USING ERRCODE = '42501'; END IF;
  IF action = 'LIST' THEN
    IF cap = 'taxonomy' THEN
      RETURN jsonb_build_object(
        'nodes', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id), '[]') FROM mf_profile.taxonomy_node t),
        'history', (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY node_id, revision), '[]') FROM mf_profile.taxonomy_history h)
      );
    ELSE
      RETURN jsonb_build_object(
        'items', (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY created_at), '[]')
          FROM (SELECT id, title, account_id, reel_url, reference_status, rights_declared, preview_allowed, created_at
                FROM mf_profile.portfolio_item WHERE reel_url IS NOT NULL ORDER BY created_at DESC LIMIT 200) p)
      );
    END IF;
  END IF;
  IF cap = 'taxonomy' THEN
    SELECT * INTO node FROM mf_profile.taxonomy_node WHERE id = payload->>'id' FOR UPDATE;
    IF node.id IS NULL OR node.retired THEN RAISE EXCEPTION 'Unknown active node' USING ERRCODE = '22023'; END IF;
    IF node.revision IS DISTINCT FROM (payload->>'expectedRevision')::integer THEN RAISE EXCEPTION 'Revision conflict' USING ERRCODE = '40001'; END IF;
    IF action = 'EDIT' THEN
      IF nullif(btrim(payload->>'label'), '') IS NULL OR jsonb_typeof(payload->'localizedLabels') IS DISTINCT FROM 'object' OR jsonb_typeof(payload->'aliases') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid edit' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT FROM jsonb_each(payload->'localizedLabels') WHERE jsonb_typeof(value) <> 'string')
        OR EXISTS (SELECT FROM jsonb_array_elements(payload->'aliases') WHERE jsonb_typeof(value) <> 'string') THEN
        RAISE EXCEPTION 'Labels and aliases must be text' USING ERRCODE = '22023';
      END IF;
      IF payload ? 'department' AND NOT EXISTS (SELECT FROM mf_profile.taxonomy_node WHERE department = payload->>'department') THEN
        RAISE EXCEPTION 'Invalid department' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_profile.taxonomy_node
        SET label = payload->>'label',
            department = coalesce(payload->>'department', department),
            localized_labels = payload->'localizedLabels',
            aliases = ARRAY(SELECT jsonb_array_elements_text(payload->'aliases')),
            revision = revision + 1
        WHERE id = node.id;
    ELSIF action = 'MERGE' THEN
      SELECT * INTO successor FROM mf_profile.taxonomy_node WHERE id = payload->>'successorId' FOR UPDATE;
      IF successor.id IS NULL OR successor.retired OR successor.id = node.id THEN
        RAISE EXCEPTION 'Invalid successor' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_profile.taxonomy_node
        SET aliases = ARRAY(SELECT DISTINCT unnest(aliases || node.aliases || ARRAY[node.id, node.label])),
            revision = revision + 1
        WHERE id = successor.id;
      INSERT INTO mf_profile.taxonomy_history SELECT id, revision, to_jsonb(t) FROM mf_profile.taxonomy_node t WHERE id = successor.id;
      UPDATE mf_profile.taxonomy_node SET retired = true, successor_id = successor.id, revision = revision + 1 WHERE id = node.id;
    ELSE
      RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
    END IF;
    INSERT INTO mf_profile.taxonomy_history SELECT id, revision, to_jsonb(t) FROM mf_profile.taxonomy_node t WHERE id = node.id;
  ELSE
    SELECT * INTO item FROM mf_profile.portfolio_item WHERE id = (payload->>'id')::uuid AND reel_url IS NOT NULL FOR UPDATE;
    IF item.id IS NULL OR item.account_id = actor THEN RAISE EXCEPTION 'Denied' USING ERRCODE = '42501'; END IF;
    IF action IS NULL OR action NOT IN ('APPROVE', 'REJECT', 'WITHDRAW') OR (action = 'APPROVE' AND NOT item.rights_declared) THEN
      RAISE EXCEPTION 'Invalid decision' USING ERRCODE = '22023';
    END IF;
    UPDATE mf_profile.portfolio_item
      SET reference_status = CASE action WHEN 'APPROVE' THEN 'APPROVED' WHEN 'REJECT' THEN 'REJECTED' ELSE 'WITHDRAWN' END,
          preview_allowed = (action = 'APPROVE')
      WHERE id = item.id;
  END IF;
  INSERT INTO mf_profile.admin_event(actor_id, capability, action, target) VALUES (actor, cap, action, payload->>'id');
  RETURN jsonb_build_object('status', 'SAVED');
END $body$;
REVOKE ALL ON FUNCTION mf_profile.b04_admin(bytea, text, jsonb) FROM PUBLIC;

-- DEF-001 + DEF-002 + DEF-004: Harden mf_opportunities.b05_admin
-- - Require m.revoked_at IS NULL
-- - Require expectedVersion on project review actions (40001 on stale revision)
-- - Include version in LIST and bound result size to LIMIT 200
CREATE OR REPLACE FUNCTION mf_opportunities.b05_admin(bearer bytea, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE
  actor uuid;
  proj mf_opportunities.project%ROWTYPE;
  task mf_assessments.assessment_task%ROWTYPE;
  action text := payload->>'action';
  expected_ver integer;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;

  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  JOIN mf_profile.admin_capability g ON g.account_id = s.account_id AND g.capability = 'opportunities'
  WHERE s.token_sha256 = bearer
    AND s.revoked_at IS NULL
    AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch
    AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp()
    AND g.starts_at <= clock_timestamp()
    AND g.expires_at > clock_timestamp()
    AND EXISTS (
      SELECT FROM mf_identity.mfa_assertion m
      WHERE m.session_id = s.id
        AND m.account_id = s.account_id
        AND m.issuer = s.issuer
        AND m.subject = s.subject
        AND m.audience = s.audience
        AND m.revoked_at IS NULL
        AND m.verified_at <= clock_timestamp()
        AND m.expires_at > clock_timestamp()
        AND m.amr && ARRAY['totp', 'mfa']
    )
  FOR UPDATE OF g;

  IF actor IS NULL THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;

  IF action = 'LIST' THEN
    RETURN jsonb_build_object(
      'projects', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'ownerId', p.owner_id, 'title', p.title, 'format', p.format,
          'region', p.region, 'primaryLanguage', p.primary_language, 'version', p.version,
          'publisherVerified', p.publisher_verified, 'photoIdLiveMatch', p.photo_id_live_match,
          'evidenceStatus', p.evidence_status, 'evidenceRef', p.evidence_ref, 'createdAt', p.created_at
        ) ORDER BY p.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM mf_opportunities.project ORDER BY created_at DESC LIMIT 200) p
      ),
      'heldTasks', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', t.id, 'ownerId', t.owner_id, 'opportunityId', t.opportunity_id,
          'title', t.title, 'durationMinutes', t.duration_minutes,
          'paid', t.paid, 'status', t.status, 'holdReason', t.hold_reason
        ) ORDER BY t.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM mf_assessments.assessment_task WHERE status = 'HELD_FOR_REVIEW' ORDER BY created_at DESC LIMIT 200) t
      )
    );
  END IF;

  IF action IN ('APPROVE_PROJECT', 'REJECT_PROJECT', 'WITHDRAW_PROJECT') THEN
    IF jsonb_typeof(payload->'expectedVersion') IS DISTINCT FROM 'number'
      OR (payload->>'expectedVersion') !~ '^[1-9][0-9]*$' THEN
      RAISE EXCEPTION 'EXPECTED_VERSION_REQUIRED' USING ERRCODE = '22023';
    END IF;
    expected_ver := (payload->>'expectedVersion')::integer;

    SELECT * INTO proj FROM mf_opportunities.project WHERE id = (payload->>'projectId')::uuid FOR UPDATE;
    IF proj.id IS NULL OR proj.owner_id = actor THEN
      RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    IF proj.version IS DISTINCT FROM expected_ver THEN
      RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE = '40001';
    END IF;

    IF action = 'APPROVE_PROJECT' THEN
      IF nullif(btrim(payload->>'evidenceRef'), '') IS NULL THEN
        RAISE EXCEPTION 'EVIDENCE_REF_REQUIRED' USING ERRCODE = '22023';
      END IF;
      UPDATE mf_opportunities.project
      SET publisher_verified = true,
          photo_id_live_match = true,
          evidence_status = 'APPROVED',
          evidence_ref = btrim(payload->>'evidenceRef'),
          version = version + 1,
          updated_at = clock_timestamp()
      WHERE id = proj.id;
    ELSIF action = 'WITHDRAW_PROJECT' THEN
      UPDATE mf_opportunities.project
      SET evidence_status = 'WITHDRAWN', version = version + 1, updated_at = clock_timestamp()
      WHERE id = proj.id;
    ELSE
      UPDATE mf_opportunities.project
      SET evidence_status = 'REJECTED', version = version + 1, updated_at = clock_timestamp()
      WHERE id = proj.id;
    END IF;
    INSERT INTO mf_profile.admin_event(actor_id, capability, action, target)
    VALUES (actor, 'opportunities', action, proj.id::text);
    RETURN jsonb_build_object('status', 'SAVED', 'projectId', proj.id, 'action', action, 'version', proj.version + 1);
  END IF;

  IF action IN ('RELEASE_TASK', 'CLOSE_TASK') THEN
    SELECT * INTO task FROM mf_assessments.assessment_task WHERE id = (payload->>'taskId')::uuid FOR UPDATE;
    IF task.id IS NULL OR task.owner_id = actor THEN
      RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
    END IF;
    UPDATE mf_assessments.assessment_task
    SET status = CASE WHEN action = 'RELEASE_TASK' THEN 'OPEN' ELSE 'CLOSED' END,
        hold_reason = CASE WHEN action = 'RELEASE_TASK' THEN NULL ELSE task.hold_reason END
    WHERE id = task.id;
    INSERT INTO mf_profile.admin_event(actor_id, capability, action, target)
    VALUES (actor, 'opportunities', action, task.id::text);
    RETURN jsonb_build_object('status', 'SAVED', 'taskId', task.id, 'action', action);
  END IF;

  RAISE EXCEPTION 'Invalid action' USING ERRCODE = '22023';
END $body$;
REVOKE ALL ON FUNCTION mf_opportunities.b05_admin(bytea, jsonb) FROM PUBLIC;

-- DEF-003: Split attempt RLS from overly permissive FOR ALL into least-privilege operations,
-- and protect immutable applicant submission fields via trigger.
CREATE OR REPLACE FUNCTION mf_assessments.guard_attempt_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.task_id IS DISTINCT FROM OLD.task_id
    OR NEW.applicant_id IS DISTINCT FROM OLD.applicant_id
    OR NEW.submission_summary IS DISTINCT FROM OLD.submission_summary
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'IMMUTABLE_ATTEMPT_FIELD' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;

DROP TRIGGER IF EXISTS attempt_immutable_guard ON mf_assessments.attempt;
CREATE TRIGGER attempt_immutable_guard
  BEFORE UPDATE ON mf_assessments.attempt
  FOR EACH ROW EXECUTE FUNCTION mf_assessments.guard_attempt_immutable();

DROP POLICY IF EXISTS attempt_owner ON mf_assessments.attempt;
DROP POLICY IF EXISTS attempt_select ON mf_assessments.attempt;
DROP POLICY IF EXISTS attempt_insert ON mf_assessments.attempt;
DROP POLICY IF EXISTS attempt_evaluate_update ON mf_assessments.attempt;

CREATE POLICY attempt_select ON mf_assessments.attempt
  FOR SELECT USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (
      SELECT FROM mf_assessments.assessment_task t
      WHERE t.id = attempt.task_id
        AND t.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    )
  );

CREATE POLICY attempt_insert ON mf_assessments.attempt
  FOR INSERT WITH CHECK (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );

CREATE POLICY attempt_evaluate_update ON mf_assessments.attempt
  FOR UPDATE USING (
    applicant_id <> nullif(current_setting('manfund.account_id', true), '')::uuid
    AND EXISTS (
      SELECT FROM mf_assessments.assessment_task t
      WHERE t.id = attempt.task_id
        AND t.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    )
  ) WITH CHECK (
    applicant_id <> nullif(current_setting('manfund.account_id', true), '')::uuid
    AND EXISTS (
      SELECT FROM mf_assessments.assessment_task t
      WHERE t.id = attempt.task_id
        AND t.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    )
  );

-- DEF-013: Atomic applicant appeal submission (keeps reviewer_id NULL until trust-assigned).
CREATE OR REPLACE FUNCTION mf_assessments.submit_appeal(bearer bytea, p_attempt_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $appeal$
DECLARE
  actor uuid;
  att mf_assessments.attempt%ROWTYPE;
  new_id uuid := gen_random_uuid();
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  SELECT s.account_id INTO actor
  FROM mf_identity.session s
  JOIN mf_identity.account a ON a.id = s.account_id
  JOIN mf_identity.external_identity e USING (account_id, issuer, subject, audience)
  WHERE s.token_sha256 = bearer AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
    AND s.epoch = a.revocation_epoch AND a.lifecycle_status = 'ACTIVE'
    AND e.subject_expires_at > clock_timestamp();
  IF actor IS NULL THEN RAISE EXCEPTION 'Denied' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(p_reason), '') IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'INVALID_APPEAL' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO att FROM mf_assessments.attempt WHERE id = p_attempt_id FOR UPDATE;
  IF att.id IS NULL OR att.applicant_id <> actor THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  INSERT INTO mf_assessments.evaluation_appeal(id, attempt_id, applicant_id, reviewer_id, reason, status)
    VALUES (new_id, p_attempt_id, actor, NULL, btrim(p_reason), 'OPEN');
  UPDATE mf_assessments.attempt SET status = 'APPEALED' WHERE id = p_attempt_id;
  RETURN jsonb_build_object('id', new_id, 'attemptId', p_attempt_id, 'reviewerId', NULL, 'status', 'OPEN');
END $appeal$;
REVOKE ALL ON FUNCTION mf_assessments.submit_appeal(bytea, uuid, text) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT EXECUTE ON FUNCTION mf_profile.review_badge(bytea, text, text, uuid, text, text, timestamptz, text) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_profile.b04_admin(bytea, text, jsonb) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_opportunities.b05_admin(bytea, jsonb) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_assessments.submit_appeal(bytea, uuid, text) TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (20)
ON CONFLICT (version) DO NOTHING;

COMMIT;
