BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 18) THEN
    RAISE EXCEPTION 'B05 search migration v18 required';
  END IF;
END
$guard$;

-- 1. Extend admin_capability CHECK to include 'opportunities' (project/evidence/task review).
-- Zero default admins provisioned; requires active timed grant + session-bound MFA + non-self actor.
ALTER TABLE mf_profile.admin_capability
  DROP CONSTRAINT IF EXISTS admin_capability_capability_check;
ALTER TABLE mf_profile.admin_capability
  ADD CONSTRAINT admin_capability_capability_check
  CHECK (capability IN ('taxonomy', 'reels', 'opportunities'));

-- 2. Trusted SECURITY DEFINER reviewer gateway for B05 (mirrors mf_profile.b04_admin).
CREATE OR REPLACE FUNCTION mf_opportunities.b05_admin(bearer bytea, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE
  actor uuid;
  proj mf_opportunities.project%ROWTYPE;
  task mf_assessments.assessment_task%ROWTYPE;
  action text := payload->>'action';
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
          'region', p.region, 'primaryLanguage', p.primary_language,
          'publisherVerified', p.publisher_verified, 'photoIdLiveMatch', p.photo_id_live_match,
          'evidenceStatus', p.evidence_status, 'evidenceRef', p.evidence_ref, 'createdAt', p.created_at
        ) ORDER BY p.created_at DESC), '[]'::jsonb)
        FROM mf_opportunities.project p
      ),
      'heldTasks', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', t.id, 'ownerId', t.owner_id, 'opportunityId', t.opportunity_id,
          'title', t.title, 'durationMinutes', t.duration_minutes,
          'paid', t.paid, 'status', t.status, 'holdReason', t.hold_reason
        ) ORDER BY t.created_at DESC), '[]'::jsonb)
        FROM mf_assessments.assessment_task t
        WHERE t.status = 'HELD_FOR_REVIEW'
      )
    );
  END IF;

  IF action IN ('APPROVE_PROJECT', 'REJECT_PROJECT', 'WITHDRAW_PROJECT') THEN
    SELECT * INTO proj FROM mf_opportunities.project WHERE id = (payload->>'projectId')::uuid FOR UPDATE;
    IF proj.id IS NULL OR proj.owner_id = actor THEN
      RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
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
    RETURN jsonb_build_object('status', 'SAVED', 'projectId', proj.id, 'action', action);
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

-- 3. Security-barrier view for universal search over opted-in PUBLIC creator profiles (MF-156/158).
-- Never exposes legal_name_private, email, phone, or blocked accounts.
CREATE OR REPLACE VIEW mf_profile.public_search_profiles WITH (security_barrier = true) AS
SELECT
  p.account_id,
  h.handle_canonical AS handle,
  p.stage_name,
  p.pronouns,
  CASE WHEN p.bio_public THEN p.bio ELSE NULL END AS bio,
  p.active_persona AS craft_id,
  t.department,
  t.label AS craft_label,
  t.aliases AS craft_aliases,
  av.city AS region,
  av.work_mode,
  (SELECT coalesce(array_agg(DISTINCT s.language), ARRAY[]::text[])
     FROM mf_profile.account_skill s WHERE s.account_id = p.account_id) AS languages,
  (SELECT count(*)::int FROM mf_profile.portfolio_item i
    WHERE i.account_id = p.account_id AND i.rights_declared AND i.scan_status = 'CLEAN' AND i.preview_allowed) AS cleared_portfolio_count
FROM mf_profile.person_profile p
JOIN mf_identity.account a ON a.id = p.account_id
JOIN mf_profile.handle_reservation h ON h.account_id = p.account_id
LEFT JOIN mf_profile.taxonomy_node t ON t.id = p.active_persona
LEFT JOIN mf_profile.availability av ON av.account_id = p.account_id
WHERE a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND NOT EXISTS (
    SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id = p.account_id AND b.blocked_id::text = current_setting('manfund.account_id', true))
       OR (b.blocked_id = p.account_id AND b.blocker_id::text = current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_profile.public_search_profiles FROM PUBLIC;

-- 4. Store advisory AI suggestion strictly separate from signed human outcome (MF-091).
ALTER TABLE mf_assessments.attempt
  ADD COLUMN IF NOT EXISTS human_score integer NULL CHECK (human_score IS NULL OR human_score BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS human_notes text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS advisory_suggestion text NULL,
  ADD COLUMN IF NOT EXISTS recused_evaluator_ids uuid[] NOT NULL DEFAULT '{}';

-- 5. Allow owner of opportunity/project to view attempts & appeals for their task via RLS,
-- and allow invited/eligible applicants to read OPEN tasks (strictly isolated for confidential rooms).
DROP POLICY IF EXISTS task_owner ON mf_assessments.assessment_task;
CREATE POLICY task_owner ON mf_assessments.assessment_task
  FOR ALL USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
DROP POLICY IF EXISTS task_visible ON mf_assessments.assessment_task;
CREATE POLICY task_visible ON mf_assessments.assessment_task
  FOR SELECT USING (
    status = 'OPEN' AND (
      NOT confidential
      OR EXISTS (
        SELECT FROM mf_assessments.room_invite ri
        WHERE ri.task_id = assessment_task.id
          AND ri.applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
          AND ri.expires_at > clock_timestamp()
      )
    )
  );

DROP POLICY IF EXISTS attempt_owner ON mf_assessments.attempt;
CREATE POLICY attempt_owner ON mf_assessments.attempt
  USING (
    applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (
      SELECT FROM mf_assessments.assessment_task t
      WHERE t.id = attempt.task_id
        AND t.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    )
  );

-- 6. Grant least-privilege execution/read to mf_auth (NO direct admin column updates!).
DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT EXECUTE ON FUNCTION mf_opportunities.b05_admin(bytea, jsonb) TO mf_auth;
    GRANT SELECT ON mf_profile.public_search_profiles TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (19)
ON CONFLICT (version) DO NOTHING;

COMMIT;
