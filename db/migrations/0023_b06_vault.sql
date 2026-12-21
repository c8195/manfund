BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 22) THEN
    RAISE EXCEPTION 'B06 applications migration v22 required';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_vault;
REVOKE ALL ON SCHEMA mf_vault FROM PUBLIC;

-- MF-119 / MF-124: Single owner-only Studio Vault per verified project.
-- Contains ZERO candidate membership in B06 (post-step-8 membership belongs to B07).
CREATE TABLE IF NOT EXISTS mf_vault.studio_vault (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL UNIQUE REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  status text NOT NULL DEFAULT 'PROVISIONING' CHECK (status IN ('PROVISIONING', 'READY', 'SUSPENDED')),
  storage_policy_ok boolean NOT NULL DEFAULT false,
  access_policy_ok boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Missing policy or storage check strictly prevents READY state (MASTER.md:90).
  CHECK (status <> 'READY' OR (storage_policy_ok AND access_policy_ok))
);
REVOKE ALL ON TABLE mf_vault.studio_vault FROM PUBLIC;

-- MF-037 / MF-121: Temporary scoped project grants with immediate revocation.
CREATE TABLE IF NOT EXISTS mf_vault.vault_grant (
  id uuid PRIMARY KEY,
  vault_id uuid NOT NULL REFERENCES mf_vault.studio_vault(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  grantee_id uuid NOT NULL REFERENCES mf_identity.account(id),
  scope text NOT NULL CHECK (scope IN ('READ_METADATA', 'REVIEW_ASSETS', 'MANAGE_CREW')),
  is_candidate_membership boolean NOT NULL DEFAULT false CHECK (NOT is_candidate_membership),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > starts_at),
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (grantee_id <> owner_id)
);
REVOKE ALL ON TABLE mf_vault.vault_grant FROM PUBLIC;

DO $policies$
BEGIN
  ALTER TABLE mf_vault.studio_vault ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_vault.studio_vault FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS vault_owner_or_granted ON mf_vault.studio_vault;
  CREATE POLICY vault_owner_or_granted ON mf_vault.studio_vault FOR SELECT USING (
    owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (
      SELECT FROM mf_vault.vault_grant g
      WHERE g.vault_id = studio_vault.id
        AND g.grantee_id = nullif(current_setting('manfund.account_id', true), '')::uuid
        AND g.revoked_at IS NULL
        AND g.starts_at <= clock_timestamp()
        AND g.expires_at > clock_timestamp()
    )
  );

  ALTER TABLE mf_vault.vault_grant ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_vault.vault_grant FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS grant_owner_or_grantee ON mf_vault.vault_grant;
  CREATE POLICY grant_owner_or_grantee ON mf_vault.vault_grant FOR SELECT USING (
    owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR grantee_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  );
END $policies$;

-- Helper: validate active non-revoked session + fresh non-revoked MFA assertion (MF-122).
CREATE OR REPLACE FUNCTION mf_vault.require_mfa_actor(bearer bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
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
    AND e.subject_expires_at > clock_timestamp()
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
    );
  IF actor IS NULL THEN
    RAISE EXCEPTION 'MFA_STEP_UP_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.require_mfa_actor(bytea) FROM PUBLIC;

-- Least-privilege SECURITY DEFINER projection: lists vaults owned by or actively granted to actor.
CREATE OR REPLACE FUNCTION mf_vault.list_my_vaults(bearer bytea)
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
        'id', v.id,
        'projectId', v.project_id,
        'projectTitle', p.title,
        'projectFormat', p.format,
        'status', v.status,
        'storagePolicyOk', v.storage_policy_ok,
        'accessPolicyOk', v.access_policy_ok,
        'candidateMemberCount', 0,
        'isOwner', v.owner_id = actor,
        'version', v.version,
        'grants', coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', g.id,
              'granteeId', g.grantee_id,
              'scope', g.scope,
              'expiresAt', (extract(epoch FROM g.expires_at) * 1000)::bigint,
              'revokedAt', CASE WHEN g.revoked_at IS NOT NULL THEN (extract(epoch FROM g.revoked_at) * 1000)::bigint ELSE NULL END,
              'isCandidateMembership', false
            )
            ORDER BY g.created_at DESC
          )
          FROM mf_vault.vault_grant g
          WHERE g.vault_id = v.id
            AND (v.owner_id = actor OR g.grantee_id = actor)
        ), '[]'::jsonb)
      )
      ORDER BY v.created_at DESC
    )
    FROM mf_vault.studio_vault v
    JOIN mf_opportunities.project p ON p.id = v.project_id
    WHERE v.owner_id = actor
       OR EXISTS (
         SELECT FROM mf_vault.vault_grant g
         WHERE g.vault_id = v.id
           AND g.grantee_id = actor
           AND g.revoked_at IS NULL
           AND g.starts_at <= clock_timestamp()
           AND g.expires_at > clock_timestamp()
       )
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.list_my_vaults(bytea) FROM PUBLIC;

-- MF-119 / MF-122: Idempotent owner-only Vault creation (UNIQUE project_id returns single Vault ID).
CREATE OR REPLACE FUNCTION mf_vault.create_vault(
  bearer bytea, p_project_id uuid, p_storage_ok boolean, p_access_ok boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid;
  proj mf_opportunities.project%ROWTYPE;
  v mf_vault.studio_vault%ROWTYPE;
  next_status text;
BEGIN
  actor := mf_vault.require_mfa_actor(bearer);
  SELECT * INTO proj FROM mf_opportunities.project WHERE id = p_project_id FOR UPDATE;
  IF proj.id IS NULL OR proj.owner_id <> actor THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF NOT (proj.publisher_verified AND proj.photo_id_live_match AND proj.evidence_status = 'APPROVED') THEN
    RAISE EXCEPTION 'VERIFIED_PROJECT_REQUIRED' USING ERRCODE = '42501';
  END IF;
  next_status := CASE WHEN coalesce(p_storage_ok, false) AND coalesce(p_access_ok, false) THEN 'READY' ELSE 'PROVISIONING' END;
  INSERT INTO mf_vault.studio_vault(id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
  VALUES (gen_random_uuid(), p_project_id, actor, next_status, coalesce(p_storage_ok, false), coalesce(p_access_ok, false))
  ON CONFLICT (project_id) DO NOTHING;
  SELECT * INTO v FROM mf_vault.studio_vault WHERE project_id = p_project_id;
  RETURN jsonb_build_object(
    'id', v.id,
    'projectId', v.project_id,
    'ownerId', v.owner_id,
    'status', v.status,
    'storagePolicyOk', v.storage_policy_ok,
    'accessPolicyOk', v.access_policy_ok,
    'candidateMemberCount', 0,
    'version', v.version
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean) FROM PUBLIC;

-- MF-037 / MF-121 / MF-122: Temporary scoped grant (NEVER confers candidate membership in B06).
CREATE OR REPLACE FUNCTION mf_vault.grant_temp_access(
  bearer bytea, p_vault_id uuid, p_grantee_id uuid, p_scope text, p_ttl_minutes integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid;
  v mf_vault.studio_vault%ROWTYPE;
  new_id uuid := gen_random_uuid();
  exp timestamptz;
BEGIN
  actor := mf_vault.require_mfa_actor(bearer);
  IF p_scope NOT IN ('READ_METADATA', 'REVIEW_ASSETS', 'MANAGE_CREW') THEN
    RAISE EXCEPTION 'INVALID_SCOPE' USING ERRCODE = '22023';
  END IF;
  IF p_ttl_minutes IS NULL OR p_ttl_minutes < 1 OR p_ttl_minutes > 10080 THEN
    RAISE EXCEPTION 'INVALID_TTL' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM mf_vault.studio_vault WHERE id = p_vault_id FOR UPDATE;
  IF v.id IS NULL OR v.owner_id <> actor THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  IF p_grantee_id = actor THEN
    RAISE EXCEPTION 'INVALID_GRANTEE' USING ERRCODE = '22023';
  END IF;
  -- Strictly block premature candidate membership in B06!
  IF EXISTS (
    SELECT FROM mf_hiring.application a
    WHERE a.project_id = v.project_id AND a.applicant_id = p_grantee_id
      AND a.status NOT IN ('WITHDRAWN', 'REJECTED')
  ) THEN
    RAISE EXCEPTION 'NO_CANDIDATE_VAULT_MEMBERSHIP' USING ERRCODE = '42501';
  END IF;
  exp := clock_timestamp() + make_interval(mins => p_ttl_minutes);
  INSERT INTO mf_vault.vault_grant(id, vault_id, owner_id, grantee_id, scope, is_candidate_membership, starts_at, expires_at)
  VALUES (new_id, p_vault_id, actor, p_grantee_id, p_scope, false, clock_timestamp(), exp);
  RETURN jsonb_build_object(
    'id', new_id, 'vaultId', p_vault_id, 'granteeId', p_grantee_id,
    'scope', p_scope, 'expiresAt', exp, 'isCandidateMembership', false
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.grant_temp_access(bytea, uuid, uuid, text, integer) FROM PUBLIC;

-- MF-037 / MF-122: Immediate grant revocation.
CREATE OR REPLACE FUNCTION mf_vault.revoke_grant(bearer bytea, p_grant_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid;
  g mf_vault.vault_grant%ROWTYPE;
BEGIN
  actor := mf_vault.require_mfa_actor(bearer);
  SELECT * INTO g FROM mf_vault.vault_grant WHERE id = p_grant_id FOR UPDATE;
  IF g.id IS NULL OR g.owner_id <> actor THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_vault.vault_grant SET revoked_at = clock_timestamp() WHERE id = p_grant_id AND revoked_at IS NULL;
  RETURN jsonb_build_object('id', p_grant_id, 'revoked', true);
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.revoke_grant(bytea, uuid) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_vault TO mf_auth;
    GRANT SELECT ON mf_vault.studio_vault, mf_vault.vault_grant TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_vault.list_my_vaults(bytea) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_vault.grant_temp_access(bytea, uuid, uuid, text, integer) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_vault.revoke_grant(bytea, uuid) TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (23)
ON CONFLICT (version) DO NOTHING;

COMMIT;
