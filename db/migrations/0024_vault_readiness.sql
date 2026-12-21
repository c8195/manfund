BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
    OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 23) THEN
    RAISE EXCEPTION 'Synthetic Vault schema v23 required';
  END IF;
END $guard$;

-- Keep the existing owner, project verification and MFA checks on every retry.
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
  ON CONFLICT (project_id) DO UPDATE
    SET status = 'READY', storage_policy_ok = true, access_policy_ok = true,
        version = studio_vault.version + 1, updated_at = clock_timestamp()
    WHERE studio_vault.owner_id = actor AND studio_vault.status = 'PROVISIONING'
      AND EXCLUDED.status = 'READY';
  SELECT * INTO v FROM mf_vault.studio_vault WHERE project_id = p_project_id AND owner_id = actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Denied' USING ERRCODE = '42501';
  END IF;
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

-- Serialize grants against suspension. Revocation must remain available in any state.
CREATE OR REPLACE FUNCTION mf_vault.guard_readiness()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF TG_TABLE_NAME = 'vault_grant' THEN
    PERFORM FROM mf_vault.studio_vault
      WHERE id = NEW.vault_id AND owner_id = NEW.owner_id AND status = 'READY' FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'VAULT_NOT_READY' USING ERRCODE = '42501';
    END IF;
  ELSE
    UPDATE mf_vault.vault_grant SET revoked_at = clock_timestamp()
      WHERE vault_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_vault.guard_readiness() FROM PUBLIC;

CREATE OR REPLACE TRIGGER check_grant_readiness
BEFORE INSERT OR UPDATE OF vault_id, owner_id, revoked_at ON mf_vault.vault_grant
FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE FUNCTION mf_vault.guard_readiness();

CREATE OR REPLACE TRIGGER close_unready_grants
AFTER UPDATE OF status ON mf_vault.studio_vault
FOR EACH ROW WHEN (NEW.status <> 'READY') EXECUTE FUNCTION mf_vault.guard_readiness();

-- Preserve the history of premature grants without activating them on retry.
UPDATE mf_vault.vault_grant g SET revoked_at = clock_timestamp()
FROM mf_vault.studio_vault v
WHERE g.vault_id = v.id AND v.status <> 'READY' AND g.revoked_at IS NULL;

INSERT INTO mf_meta.schema_version(version) VALUES (24) ON CONFLICT DO NOTHING;
COMMIT;
