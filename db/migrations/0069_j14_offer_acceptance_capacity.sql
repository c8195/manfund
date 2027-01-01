BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 68) THEN
    RAISE EXCEPTION 'Synthetic schema v68 required for J14 offer acceptance/capacity fixes';
  END IF;
END
$guard$;

-- ============================================================================
-- J14 (MF-092 / MF-093 / MF-015):
-- 1. Align lock ordering in upsert_offer_draft (offer -> application) with
--    issue_offer and accept_offer, and validate/normalize terms_hash.
-- 2. Enforce current proof (application status, project verification,
--    provisional craft-scoped assessment, ordinary portfolio/assessment basis,
--    verified unexpired government ID), READY Studio Vault (FOR SHARE),
--    unexpired offer deadline, normalized/bounded idempotency key (<=128 chars),
--    exact termsHash + If-Match version, and atomic vacancy capacity inside
--    mf_engagements.accept_offer.
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_engagements.upsert_offer_draft(
  p_bearer bytea,
  p_application uuid,
  p_offer uuid,
  p_expected_version integer,
  p_engagement_type text,
  p_pay_status text,
  p_currency text,
  p_amount numeric,
  p_pay_basis text,
  p_compensation_period text,
  p_duties text,
  p_terms_text text,
  p_terms_hash text,
  p_local_deadline text,
  p_deadline_timezone text,
  p_deadline_utc timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_app mf_hiring.application;
  v_opp mf_opportunities.opportunity;
  v_offer mf_engagements.offer;
  v_ver mf_engagements.offer_version;
  v_offer_id uuid;
  v_next_ver integer;
  v_terms_hash text := lower(btrim(coalesce(p_terms_hash, '')));
BEGIN
  IF v_terms_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_TERMS_HASH' USING ERRCODE = '22023';
  END IF;

  IF p_offer IS NULL THEN
    SELECT * INTO v_app FROM mf_hiring.application WHERE id = p_application FOR UPDATE;
    IF v_app.id IS NULL THEN
      RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    IF v_app.owner_id <> actor THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_app.status NOT IN ('SHORTLISTED', 'INTERVIEWING') THEN
      RAISE EXCEPTION 'APPLICATION_NOT_SELECTED' USING ERRCODE = '23P01';
    END IF;
    SELECT * INTO v_opp FROM mf_opportunities.opportunity WHERE id = v_app.opportunity_id;
    SELECT * INTO v_offer FROM mf_engagements.offer
    WHERE application_id = p_application AND status IN ('DRAFT', 'ISSUED', 'ACCEPTED') LIMIT 1;
    IF v_offer.id IS NOT NULL THEN
      RAISE EXCEPTION 'OFFER_ALREADY_EXISTS' USING ERRCODE = '23P01';
    END IF;
    v_offer_id := gen_random_uuid();
    INSERT INTO mf_engagements.offer(
      id, application_id, opportunity_id, project_id, owner_id, candidate_id,
      department, role_title,
      advertised_pay_status, advertised_currency, advertised_min, advertised_max, advertised_pay_basis,
      status, version
    ) VALUES (
      v_offer_id, v_app.id, v_opp.id, v_opp.project_id, v_app.owner_id, v_app.applicant_id,
      v_opp.department, v_opp.title,
      v_opp.pay_status, v_opp.currency, v_opp.amount_min, v_opp.amount_max, v_opp.pay_basis,
      'DRAFT', 1
    ) RETURNING * INTO v_offer;
    v_next_ver := 1;
  ELSE
    -- Deterministic lock order matching issue_offer & accept_offer: offer -> application.
    SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer FOR UPDATE;
    IF v_offer.id IS NULL OR v_offer.owner_id <> actor OR v_offer.application_id <> p_application THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_offer.status IN ('ACCEPTED', 'CANCELLED', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'OFFER_STATE_CONFLICT' USING ERRCODE = '23P01';
    END IF;
    IF p_expected_version IS NULL OR v_offer.version <> p_expected_version THEN
      RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
    END IF;
    SELECT * INTO v_app FROM mf_hiring.application WHERE id = v_offer.application_id FOR SHARE;
    IF v_app.id IS NULL THEN
      RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE = '22023';
    END IF;
    IF v_app.status NOT IN ('SHORTLISTED', 'INTERVIEWING') THEN
      RAISE EXCEPTION 'APPLICATION_NOT_SELECTED' USING ERRCODE = '23P01';
    END IF;
    v_offer_id := v_offer.id;
    SELECT coalesce(max(version_number), 0) + 1 INTO v_next_ver
    FROM mf_engagements.offer_version WHERE offer_id = v_offer_id;
  END IF;

  INSERT INTO mf_engagements.offer_version(
    id, offer_id, version_number, engagement_type,
    negotiated_pay_status, negotiated_currency, negotiated_amount, negotiated_pay_basis,
    compensation_period, duties_summary, terms_text, terms_hash,
    local_deadline, deadline_timezone, deadline_utc, created_by
  ) VALUES (
    gen_random_uuid(), v_offer_id, v_next_ver, p_engagement_type,
    p_pay_status, p_currency, p_amount, p_pay_basis,
    p_compensation_period, btrim(p_duties), btrim(p_terms_text), v_terms_hash,
    p_local_deadline, p_deadline_timezone, p_deadline_utc, actor
  ) RETURNING * INTO v_ver;

  UPDATE mf_engagements.offer
  SET active_version_id = v_ver.id,
      status = 'DRAFT',
      version = CASE WHEN p_offer IS NULL THEN 1 ELSE version + 1 END,
      updated_at = clock_timestamp()
  WHERE id = v_offer_id
  RETURNING * INTO v_offer;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
    'offer.draft_saved', 'ALLOW', 'offer=' || v_offer.id::text || ' v=' || v_offer.version::text);

  RETURN jsonb_build_object('offer', to_jsonb(v_offer), 'activeVersion', to_jsonb(v_ver));
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.upsert_offer_draft(bytea, uuid, uuid, integer, text, text, text, numeric, text, text, text, text, text, text, text, timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.accept_offer(
  p_bearer bytea, p_offer uuid, p_expected_version integer,
  p_terms_hash text, p_idem_key text, p_request_digest text, p_auth_method text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_route text := 'POST /offers/' || p_offer::text || '/accept';
  v_idem_key text := btrim(coalesce(p_idem_key, ''));
  v_terms_hash text := lower(btrim(coalesce(p_terms_hash, '')));
  v_auth_method text := upper(btrim(coalesce(p_auth_method, '')));
  v_idem mf_platform.idempotency_key;
  v_offer mf_engagements.offer;
  v_app mf_hiring.application;
  v_opp_craft_id text;
  v_proj mf_opportunities.project;
  v_ver mf_engagements.offer_version;
  v_cap mf_engagements.vacancy_capacity;
  v_vault_id uuid;
  v_vault_status text;
  v_accept mf_engagements.offer_acceptance;
  v_eng mf_engagements.engagement;
  v_result jsonb;
  v_event_id text;
  v_has_valid_basis boolean := false;
BEGIN
  IF v_idem_key = '' THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF length(v_idem_key) > 128 OR v_idem_key ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY' USING ERRCODE = '22023';
  END IF;
  IF v_auth_method NOT IN ('SESSION', 'MFA_TOTP', 'PASSKEY', 'OIDC_STEP_UP') THEN
    v_auth_method := 'SESSION';
  END IF;
  IF v_terms_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_TERMS_HASH' USING ERRCODE = '22023';
  END IF;

  -- Check persisted idempotency replay FIRST (MF-015 / MF-093 / MASTER.md:94).
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text || '::' || v_route || '::' || v_idem_key, 99093));
  SELECT * INTO v_idem FROM mf_platform.idempotency_key
  WHERE actor_id = actor::text AND route = v_route AND idempotency_key = v_idem_key;
  IF v_idem.idempotency_key IS NOT NULL THEN
    IF v_idem.request_digest <> p_request_digest THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY' USING ERRCODE = '23P01';
    END IF;
    RETURN v_idem.response_body || jsonb_build_object('replayed', true);
  END IF;

  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer;
  IF v_offer.id IS NULL OR v_offer.candidate_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Deterministic lock ordering matching issue_offer:
  -- vacancy_capacity -> offer -> application -> project/opportunity -> qualifications/portfolio -> studio_vault.
  SELECT * INTO v_cap FROM mf_engagements.vacancy_capacity WHERE opportunity_id = v_offer.opportunity_id FOR UPDATE;
  SELECT * INTO v_offer FROM mf_engagements.offer WHERE id = p_offer FOR UPDATE;
  SELECT * INTO v_app FROM mf_hiring.application WHERE id = v_offer.application_id FOR SHARE;
  SELECT craft_id INTO v_opp_craft_id FROM mf_opportunities.opportunity WHERE id = v_offer.opportunity_id FOR SHARE;
  SELECT * INTO v_proj FROM mf_opportunities.project WHERE id = v_offer.project_id FOR SHARE;

  IF v_offer.status <> 'ISSUED' THEN
    RAISE EXCEPTION 'OFFER_STATE_CONFLICT' USING ERRCODE = '23P01';
  END IF;
  IF p_expected_version IS NULL OR v_offer.version <> p_expected_version THEN
    RAISE EXCEPTION 'STALE_VERSION' USING ERRCODE = '40001';
  END IF;
  SELECT * INTO v_ver FROM mf_engagements.offer_version WHERE id = v_offer.active_version_id;
  IF v_ver.id IS NULL OR v_ver.terms_hash <> v_terms_hash THEN
    RAISE EXCEPTION 'TERMS_HASH_MISMATCH' USING ERRCODE = '23P01';
  END IF;

  -- Recheck application was not rejected or withdrawn after offer issue.
  IF v_app.id IS NULL OR v_app.status NOT IN ('SHORTLISTED', 'INTERVIEWING') THEN
    RAISE EXCEPTION 'APPLICATION_NOT_SELECTED' USING ERRCODE = '23P01';
  END IF;

  -- Recheck project/publisher verification still current at acceptance time.
  IF v_proj.id IS NULL OR NOT (v_proj.publisher_verified AND v_proj.photo_id_live_match AND v_proj.evidence_status = 'APPROVED') THEN
    RAISE EXCEPTION 'PROJECT_VERIFICATION_REVOKED' USING ERRCODE = '23P01';
  END IF;

  -- Recheck provisional resolution / ordinary qualifying basis (FOR SHARE to serialize against revocation).
  IF v_app.qualifying_basis = 'PROVISIONAL_PENDING_REVIEW' THEN
    PERFORM 1 FROM mf_hiring.qualification q
    WHERE q.account_id = actor
      AND q.kind = 'ASSESSMENT'
      AND q.status = 'VERIFIED'
      AND (q.craft_id = v_opp_craft_id OR q.craft_id IS NULL)
      AND (q.valid_until IS NULL OR q.valid_until > clock_timestamp())
    ORDER BY q.id
    LIMIT 1
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PROVISIONAL_CANDIDATE_UNRESOLVED' USING ERRCODE = '23P01';
    END IF;
  ELSIF v_app.evidence_id IS NOT NULL THEN
    PERFORM 1 FROM mf_profile.portfolio_item pi
    WHERE pi.account_id = actor
      AND pi.rights_declared
      AND pi.preview_allowed
      AND pi.scan_status <> 'FLAGGED'
      AND (
        (pi.reel_url IS NULL AND pi.scan_status = 'CLEAN')
        OR (pi.reel_url IS NOT NULL AND pi.reference_status = 'APPROVED')
      )
    ORDER BY pi.id
    LIMIT 1
    FOR SHARE;
    IF FOUND THEN
      v_has_valid_basis := true;
    ELSE
      PERFORM 1 FROM mf_hiring.qualification q
      WHERE q.account_id = actor
        AND q.kind = 'ASSESSMENT'
        AND q.status = 'VERIFIED'
        AND (q.craft_id = v_opp_craft_id OR q.craft_id IS NULL)
        AND (q.valid_until IS NULL OR q.valid_until > clock_timestamp())
      ORDER BY q.id
      LIMIT 1
      FOR SHARE;
      IF FOUND THEN
        v_has_valid_basis := true;
      END IF;
    END IF;
    IF NOT v_has_valid_basis THEN
      RAISE EXCEPTION 'CANDIDATE_ELIGIBILITY_REVOKED' USING ERRCODE = '23P01';
    END IF;
  END IF;

  -- Recheck verified government identity still valid at acceptance time (FOR SHARE).
  PERFORM 1 FROM mf_hiring.qualification q
  WHERE q.account_id = actor
    AND q.kind = 'IDENTITY'
    AND q.status = 'VERIFIED'
    AND q.valid_until > clock_timestamp()
  ORDER BY q.id
  LIMIT 1
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CANDIDATE_ID_REVOKED_OR_EXPIRED' USING ERRCODE = '23P01';
  END IF;

  -- Lock Studio Vault FOR SHARE so concurrent suspend/demote serializes cleanly.
  SELECT id, status INTO v_vault_id, v_vault_status
  FROM mf_vault.studio_vault
  WHERE project_id = v_offer.project_id
  FOR SHARE;
  IF v_vault_id IS NULL OR v_vault_status <> 'READY' THEN
    RAISE EXCEPTION 'VAULT_NOT_READY' USING ERRCODE = '23P01';
  END IF;

  -- Refuse accepting an offer whose onboarding deadline is missing or already expired.
  IF v_ver.deadline_utc IS NULL OR NOT isfinite(v_ver.deadline_utc) OR v_ver.deadline_utc <= clock_timestamp() THEN
    RAISE EXCEPTION 'OFFER_DEADLINE_EXPIRED' USING ERRCODE = '23P01';
  END IF;

  IF v_cap.opportunity_id IS NULL OR v_cap.filled_count >= v_cap.total_headcount THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
      'offer.accept', 'DENY', 'VACANCY_FILLED');
    RAISE EXCEPTION 'VACANCY_FILLED' USING ERRCODE = '23P01';
  END IF;

  -- Consume exactly one slot atomically.
  UPDATE mf_engagements.vacancy_capacity
  SET filled_count = filled_count + 1, version = version + 1, updated_at = clock_timestamp()
  WHERE opportunity_id = v_offer.opportunity_id;

  INSERT INTO mf_engagements.offer_acceptance(
    id, offer_id, offer_version_id, candidate_id, terms_hash,
    accepted_offer_version, idempotency_key, auth_method, signature_provider
  ) VALUES (
    gen_random_uuid(), v_offer.id, v_ver.id, actor, v_ver.terms_hash,
    v_offer.version, v_idem_key, v_auth_method, 'MANFUND_INTERNAL'
  ) RETURNING * INTO v_accept;

  -- Creates PENDING_ONBOARDING outside Studio Vault — ZERO file/folder/vault grant occurs here!
  INSERT INTO mf_engagements.engagement(
    id, offer_acceptance_id, offer_id, application_id, opportunity_id, project_id, vault_id,
    owner_id, candidate_id, department, role_title,
    state, current_step, deadline_local, deadline_timezone, deadline_utc
  ) VALUES (
    gen_random_uuid(), v_accept.id, v_offer.id, v_offer.application_id, v_offer.opportunity_id, v_offer.project_id, v_vault_id,
    v_offer.owner_id, actor, v_offer.department, v_offer.role_title,
    'PENDING_ONBOARDING', 0, v_ver.local_deadline, v_ver.deadline_timezone, v_ver.deadline_utc
  ) RETURNING * INTO v_eng;

  UPDATE mf_engagements.offer
  SET status = 'ACCEPTED', accepted_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
  WHERE id = v_offer.id;

  v_event_id := 'offer.accepted:' || v_accept.id::text;
  INSERT INTO mf_platform.outbox_event(event_id, event_type, payload)
  VALUES (v_event_id, 'OfferAccepted.v1', jsonb_build_object(
    'offerId', v_offer.id, 'engagementId', v_eng.id, 'projectId', v_offer.project_id,
    'candidateId', actor, 'termsHash', v_ver.terms_hash
  )) ON CONFLICT (event_id) DO NOTHING;

  PERFORM mf_hiring.enqueue_notification(v_offer.owner_id, 'INTERVIEW_SCHEDULED',
    'Offer accepted for ' || left(v_offer.role_title, 80),
    'Onboarding is pending (Step 1 of 8). No Studio Vault file access has been granted yet.',
    v_eng.id::text, 'notif:' || v_event_id);

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_offer.project_id::text,
    'offer.accept', 'ALLOW', 'engagement=' || v_eng.id::text || ' zero_vault_grant=true');

  v_result := jsonb_build_object(
    'acceptanceId', v_accept.id,
    'engagementId', v_eng.id,
    'state', v_eng.state,
    'nextStep', 1,
    'termsHash', v_ver.terms_hash,
    'replayed', false
  );

  INSERT INTO mf_platform.idempotency_key(actor_id, route, idempotency_key, request_digest, response_status, response_body)
  VALUES (actor::text, v_route, v_idem_key, p_request_digest, 201, v_result);

  RETURN v_result;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.accept_offer(bytea, uuid, integer, text, text, text, text) FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (69)
ON CONFLICT (version) DO NOTHING;

COMMIT;
