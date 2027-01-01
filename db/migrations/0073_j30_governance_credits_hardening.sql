BEGIN;

DO $guard$
BEGIN
    IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 72) THEN
        RAISE EXCEPTION 'Schema v72 required for 0073 J30 governance & credits hardening';
    END IF;
END
$guard$;

-- ============================================================================
-- J30 / Moderation: Exclude reporter and accused target (accused reviewer)
--                   from deciding their own content flag.
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_governance.decide_content_flag(
    p_bearer bytea,
    p_flag_id uuid,
    p_decision text,
    p_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_governance.require_privileged_operator(p_bearer, 'governance');
    v_decision text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_decision, '')));
    v_note text := pg_catalog.left(pg_catalog.btrim(coalesce(p_note, '')), 1000);
    v_flag mf_governance.content_flag;
    v_post_author uuid;
BEGIN
    IF v_decision NOT IN ('ASSIGNED', 'REMOVED', 'RETAINED', 'DISMISSED') THEN
        RAISE EXCEPTION 'INVALID_DECISION' USING ERRCODE = '22023';
    END IF;
    IF p_flag_id IS NULL THEN
        RAISE EXCEPTION 'FLAG_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_flag
    FROM mf_governance.content_flag cf
    WHERE cf.id = p_flag_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'FLAG_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_flag.target_type = 'POST' THEN
        SELECT fp.author_id INTO v_post_author
        FROM mf_community.feed_post fp
        WHERE fp.id = v_flag.target_id;
    END IF;

    IF v_flag.reporter_id = v_actor
       OR (v_flag.target_type = 'PROFILE' AND v_flag.target_id = v_actor)
       OR (v_flag.target_type = 'POST' AND v_post_author = v_actor) THEN
        PERFORM mf_engagements.append_audit(
            v_actor::text,
            'governance',
            'content_flag.decide',
            'DENY',
            'FLAG_REQUIRES_INDEPENDENT_REVIEWER flag=' || p_flag_id::text
        );
        RAISE EXCEPTION 'FLAG_REQUIRES_INDEPENDENT_REVIEWER' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_governance.content_flag
    SET status = v_decision,
        assigned_reviewer_id = CASE WHEN v_decision = 'ASSIGNED' THEN v_actor ELSE coalesce(assigned_reviewer_id, v_actor) END,
        decided_by = CASE WHEN v_decision IN ('REMOVED', 'RETAINED', 'DISMISSED') THEN v_actor ELSE decided_by END,
        decision_note = CASE WHEN v_note <> '' THEN v_note ELSE decision_note END,
        decided_at = CASE WHEN v_decision IN ('REMOVED', 'RETAINED', 'DISMISSED') THEN pg_catalog.clock_timestamp() ELSE decided_at END,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_flag_id
    RETURNING * INTO v_flag;

    IF v_decision = 'REMOVED' THEN
        IF v_flag.target_type = 'POST' THEN
            UPDATE mf_community.feed_post
            SET moderation_state = 'HIDDEN'
            WHERE id = v_flag.target_id;
        ELSIF v_flag.target_type = 'PROFILE' THEN
            INSERT INTO mf_governance.moderation_action (
                id, target_type, target_id, target_revision, action, reason, classifier_suggestion, actor_id
            ) VALUES (
                gen_random_uuid(), 'PROFILE', v_flag.target_id, 1, 'HIDE',
                coalesce(nullif(v_note, ''), 'Flagged profile removed by governance review'),
                v_flag.classifier_label, v_actor
            );
        END IF;
    END IF;

    PERFORM mf_engagements.append_audit(
        v_actor::text,
        'governance',
        'content_flag.' || pg_catalog.lower(v_decision),
        'ALLOW',
        'flag=' || p_flag_id::text || ' target=' || v_flag.target_type || ':' || v_flag.target_id::text
    );

    RETURN pg_catalog.to_jsonb(v_flag);
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.decide_content_flag(bytea, uuid, text, text) FROM PUBLIC;

-- ============================================================================
-- J30 / Credits: Prevent verifying a credit that currently has an OPEN dispute.
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_orgs.corroborate_credit(
    p_bearer bytea,
    p_credit_id uuid,
    p_evidence_ref text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    actor uuid;
    rec mf_orgs.screen_credit%ROWTYPE;
    proj_owner uuid;
BEGIN
    IF session_user <> 'mf_auth' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    actor := mf_engagements.require_active_actor(p_bearer);
    SELECT * INTO rec FROM mf_orgs.screen_credit WHERE id = p_credit_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CREDIT_NOT_FOUND'; END IF;
    IF rec.project_id IS NULL THEN RAISE EXCEPTION 'PROJECT_REQUIRED_FOR_VERIFICATION' USING ERRCODE = '22023'; END IF;
    IF rec.account_id = actor THEN RAISE EXCEPTION 'SELF_CONFIRMATION_DENIED' USING ERRCODE = '42501'; END IF;
    SELECT owner_id INTO proj_owner FROM mf_opportunities.project WHERE id = rec.project_id;
    IF proj_owner IS NULL OR proj_owner <> actor THEN
        RAISE EXCEPTION 'PROJECT_OWNER_REQUIRED' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
        SELECT 1 FROM mf_orgs.credit_dispute d
        WHERE d.credit_id = p_credit_id AND d.status = 'OPEN'
    ) THEN
        RAISE EXCEPTION 'CREDIT_HAS_OPEN_DISPUTE' USING ERRCODE = '23P01';
    END IF;
    UPDATE mf_orgs.screen_credit
    SET status = 'VERIFIED', corroborated_by = actor, corroborated_at = clock_timestamp(),
        evidence_ref = nullif(btrim(p_evidence_ref), ''), version = version + 1, updated_at = clock_timestamp()
    WHERE id = p_credit_id;
    INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id, details)
    VALUES (actor, 'CREDIT_VERIFIED', p_credit_id, jsonb_build_object('projectId', rec.project_id));
    RETURN jsonb_build_object('id', p_credit_id, 'status', 'VERIFIED', 'corroboratedBy', actor);
END $fn$;
REVOKE ALL ON FUNCTION mf_orgs.corroborate_credit(bytea, uuid, text) FROM PUBLIC;

-- ============================================================================
-- J09 / Community: RLS-safe follow target eligibility check (lifecycle + block)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_community.can_follow_account(
    p_follower_id uuid,
    p_target_id uuid
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_status text;
BEGIN
    IF p_follower_id IS NULL OR p_target_id IS NULL OR p_follower_id = p_target_id THEN
        RETURN 'INVALID_TARGET';
    END IF;
    SELECT a.lifecycle_status INTO v_status
    FROM mf_identity.account a
    WHERE a.id = p_target_id;
    IF v_status IS NULL OR v_status <> 'ACTIVE' THEN
        RETURN 'TARGET_NOT_FOUND';
    END IF;
    IF EXISTS (
        SELECT 1 FROM mf_profile.safety_block b
        WHERE (b.blocker_id = p_follower_id AND b.blocked_id = p_target_id)
           OR (b.blocked_id = p_follower_id AND b.blocker_id = p_target_id)
    ) THEN
        RETURN 'BLOCKED_USER';
    END IF;
    RETURN 'OK';
END $fn$;
REVOKE ALL ON FUNCTION mf_community.can_follow_account(uuid, uuid) FROM PUBLIC;

DO $grants$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT EXECUTE ON FUNCTION mf_governance.decide_content_flag(bytea, uuid, text, text) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_orgs.corroborate_credit(bytea, uuid, text) TO mf_auth;
        GRANT EXECUTE ON FUNCTION mf_community.can_follow_account(uuid, uuid) TO mf_auth;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (73)
ON CONFLICT (version) DO NOTHING;

COMMIT;
