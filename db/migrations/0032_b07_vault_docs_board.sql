BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 31) THEN
    RAISE EXCEPTION 'Synthetic schema v31 required for B07 vault docs/board';
  END IF;
END
$guard$;

-- MF-100: Project-scoped role assignment & department (proposed vs active kept separate).
CREATE TABLE IF NOT EXISTS mf_engagements.project_member_role (
  id uuid PRIMARY KEY,
  engagement_id uuid NOT NULL UNIQUE REFERENCES mf_engagements.engagement(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  vault_id uuid NOT NULL REFERENCES mf_vault.studio_vault(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  member_id uuid NOT NULL REFERENCES mf_identity.account(id),
  department text NOT NULL CHECK (length(btrim(department)) BETWEEN 1 AND 80),
  role_title text NOT NULL CHECK (length(btrim(role_title)) BETWEEN 1 AND 160),
  access_tier text NOT NULL DEFAULT 'ROUTINE' CHECK (access_tier IN ('ROUTINE', 'CONFIDENTIAL')),
  contact_preference text NOT NULL DEFAULT 'IN_APP_ONLY' CHECK (contact_preference IN ('IN_APP_ONLY', 'TEAM_CHANNEL')),
  proposed_scopes text[] NOT NULL DEFAULT ARRAY['READ_METADATA'],
  active_scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
  status text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'ACTIVE', 'REVOKED')),
  authorized_by uuid NULL REFERENCES mf_identity.account(id),
  authorized_at timestamptz NULL,
  revoked_at timestamptz NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'ACTIVE' OR (authorized_by IS NOT NULL AND authorized_at IS NOT NULL AND cardinality(active_scopes) > 0)),
  CHECK (member_id <> owner_id)
);
REVOKE ALL ON TABLE mf_engagements.project_member_role FROM PUBLIC;

-- MF-125: Project-owned folders with live visibility policy.
CREATE TABLE IF NOT EXISTS mf_engagements.vault_folder (
  id uuid PRIMARY KEY,
  vault_id uuid NOT NULL REFERENCES mf_vault.studio_vault(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  parent_folder_id uuid NULL REFERENCES mf_engagements.vault_folder(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  visibility text NOT NULL DEFAULT 'ALL_ACTIVE_MEMBERS' CHECK (visibility IN ('ALL_ACTIVE_MEMBERS', 'DEPARTMENT_ONLY', 'OWNER_ONLY')),
  department text NULL,
  requires_lockdown boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (visibility <> 'DEPARTMENT_ONLY' OR nullif(btrim(department), '') IS NOT NULL)
);
REVOKE ALL ON TABLE mf_engagements.vault_folder FROM PUBLIC;

-- MF-125: Documents resolve permissions from owning project + CURRENT folder_id.
CREATE TABLE IF NOT EXISTS mf_engagements.vault_document (
  id uuid PRIMARY KEY,
  vault_id uuid NOT NULL REFERENCES mf_vault.studio_vault(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  folder_id uuid NOT NULL REFERENCES mf_engagements.vault_folder(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  doc_kind text NOT NULL DEFAULT 'OTHER' CHECK (doc_kind IN ('SCRIPT', 'CALL_SHEET', 'SCHEDULE', 'BRIEF', 'OTHER')),
  current_version_id uuid NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_engagements.vault_document FROM PUBLIC;

-- MF-125: Immutable revision history.
CREATE TABLE IF NOT EXISTS mf_engagements.document_version (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES mf_engagements.vault_document(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number >= 1),
  revision_label text NOT NULL CHECK (length(btrim(revision_label)) BETWEEN 1 AND 60),
  sha256_digest text NOT NULL CHECK (sha256_digest ~ '^[a-f0-9]{64}$'),
  page_count integer NOT NULL DEFAULT 1 CHECK (page_count BETWEEN 1 AND 500),
  mime_type text NOT NULL DEFAULT 'image/png',
  synthetic_pages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(synthetic_pages) = 'array'),
  created_by uuid NOT NULL REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (document_id, version_number)
);
REVOKE ALL ON TABLE mf_engagements.document_version FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_document_version_immutable ON mf_engagements.document_version;
CREATE TRIGGER trg_document_version_immutable BEFORE UPDATE OR DELETE ON mf_engagements.document_version
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.forbid_mutation();

-- MF-129: Short-lived opaque preview tokens rechecked against LIVE membership on every page.
CREATE TABLE IF NOT EXISTS mf_engagements.preview_token (
  token_sha256 bytea PRIMARY KEY,
  document_version_id uuid NOT NULL REFERENCES mf_engagements.document_version(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES mf_identity.account(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE mf_engagements.preview_token FROM PUBLIC;

-- MF-136: Project tasks + first responsibility.
CREATE TABLE IF NOT EXISTS mf_engagements.project_task (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  assignee_member_id uuid NULL REFERENCES mf_identity.account(id),
  department text NOT NULL CHECK (length(btrim(department)) BETWEEN 1 AND 80),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '',
  is_first_responsibility boolean NOT NULL DEFAULT false,
  due_date date NULL,
  status text NOT NULL DEFAULT 'TODO' CHECK (status IN ('TODO', 'IN_PROGRESS', 'DONE', 'BLOCKED')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_engagements.project_task FROM PUBLIC;

-- MF-136: Same-project DAG dependency edges.
CREATE TABLE IF NOT EXISTS mf_engagements.task_dependency (
  task_id uuid NOT NULL REFERENCES mf_engagements.project_task(id) ON DELETE CASCADE,
  depends_on_task_id uuid NOT NULL REFERENCES mf_engagements.project_task(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
REVOKE ALL ON TABLE mf_engagements.task_dependency FROM PUBLIC;

-- DAG cycle & cross-project edge rejection trigger (clean-room recursive CTE).
CREATE OR REPLACE FUNCTION mf_engagements.check_task_dependency_dag()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
DECLARE
  v_p1 uuid;
  v_p2 uuid;
  v_cycle boolean;
BEGIN
  SELECT project_id INTO v_p1 FROM mf_engagements.project_task WHERE id = NEW.task_id;
  SELECT project_id INTO v_p2 FROM mf_engagements.project_task WHERE id = NEW.depends_on_task_id;
  IF v_p1 IS NULL OR v_p2 IS NULL OR v_p1 <> v_p2 OR v_p1 <> NEW.project_id THEN
    RAISE EXCEPTION 'CROSS_PROJECT_TASK_DEPENDENCY' USING ERRCODE = '23514';
  END IF;
  WITH RECURSIVE reach(node_id) AS (
    SELECT NEW.depends_on_task_id
    UNION
    SELECT td.depends_on_task_id
    FROM mf_engagements.task_dependency td
    JOIN reach r ON td.task_id = r.node_id
    WHERE td.project_id = NEW.project_id
  )
  SELECT EXISTS (SELECT 1 FROM reach WHERE node_id = NEW.task_id) INTO v_cycle;
  IF v_cycle THEN
    RAISE EXCEPTION 'TASK_DEPENDENCY_CYCLE' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.check_task_dependency_dag() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_task_dependency_dag ON mf_engagements.task_dependency;
CREATE TRIGGER trg_task_dependency_dag BEFORE INSERT ON mf_engagements.task_dependency
  FOR EACH ROW EXECUTE FUNCTION mf_engagements.check_task_dependency_dag();

-- RLS across all B07 docs/role/board tables.
DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'project_member_role', 'vault_folder', 'vault_document',
    'document_version', 'preview_token', 'project_task', 'task_dependency'
  ] LOOP
    EXECUTE format('ALTER TABLE mf_engagements.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_engagements.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS pmr_party_select ON mf_engagements.project_member_role;
CREATE POLICY pmr_party_select ON mf_engagements.project_member_role FOR SELECT USING (
  owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR member_id = nullif(current_setting('manfund.account_id', true), '')::uuid
);

DROP POLICY IF EXISTS folder_policy_select ON mf_engagements.vault_folder;
CREATE POLICY folder_policy_select ON mf_engagements.vault_folder FOR SELECT USING (
  owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR (
    visibility <> 'OWNER_ONLY'
    AND EXISTS (
      SELECT FROM mf_engagements.project_member_role m
      WHERE m.project_id = vault_folder.project_id
        AND m.member_id = nullif(current_setting('manfund.account_id', true), '')::uuid
        AND m.status = 'ACTIVE' AND m.revoked_at IS NULL
        AND (vault_folder.visibility = 'ALL_ACTIVE_MEMBERS' OR m.department = vault_folder.department)
    )
  )
);

DROP POLICY IF EXISTS doc_policy_select ON mf_engagements.vault_document;
CREATE POLICY doc_policy_select ON mf_engagements.vault_document FOR SELECT USING (
  owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR EXISTS (SELECT FROM mf_engagements.vault_folder f WHERE f.id = vault_document.folder_id)
);

DROP POLICY IF EXISTS docver_policy_select ON mf_engagements.document_version;
CREATE POLICY docver_policy_select ON mf_engagements.document_version FOR SELECT USING (
  EXISTS (SELECT FROM mf_engagements.vault_document d WHERE d.id = document_version.document_id)
);

DROP POLICY IF EXISTS preview_tok_owner_select ON mf_engagements.preview_token;
CREATE POLICY preview_tok_owner_select ON mf_engagements.preview_token FOR SELECT USING (
  viewer_id = nullif(current_setting('manfund.account_id', true), '')::uuid
);

DROP POLICY IF EXISTS task_party_select ON mf_engagements.project_task;
CREATE POLICY task_party_select ON mf_engagements.project_task FOR SELECT USING (
  owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR assignee_member_id = nullif(current_setting('manfund.account_id', true), '')::uuid
  OR EXISTS (
    SELECT FROM mf_engagements.project_member_role m
    WHERE m.project_id = project_task.project_id
      AND m.member_id = nullif(current_setting('manfund.account_id', true), '')::uuid
      AND m.status = 'ACTIVE' AND m.revoked_at IS NULL
      AND m.department = project_task.department
  )
);

DROP POLICY IF EXISTS dep_party_select ON mf_engagements.task_dependency;
CREATE POLICY dep_party_select ON mf_engagements.task_dependency FOR SELECT USING (
  EXISTS (SELECT FROM mf_engagements.project_task t WHERE t.id = task_dependency.task_id)
);

-- Single authoritative live permission check for document versions (MF-125 / MF-129).
CREATE OR REPLACE FUNCTION mf_engagements.can_access_document_version(
  p_account uuid, p_version uuid, p_has_lockdown boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_doc mf_engagements.vault_document;
  v_folder mf_engagements.vault_folder;
  v_ver mf_engagements.document_version;
  v_role mf_engagements.project_member_role;
BEGIN
  SELECT * INTO v_ver FROM mf_engagements.document_version WHERE id = p_version;
  IF v_ver.id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'DOCUMENT_NOT_FOUND');
  END IF;
  SELECT * INTO v_doc FROM mf_engagements.vault_document WHERE id = v_ver.document_id;
  SELECT * INTO v_folder FROM mf_engagements.vault_folder WHERE id = v_doc.folder_id;

  IF v_doc.owner_id = p_account THEN
    IF v_folder.requires_lockdown AND NOT coalesce(p_has_lockdown, false) THEN
      RETURN jsonb_build_object('allowed', false, 'reason', 'LOCKDOWN_PROOF_REQUIRED', 'projectId', v_doc.project_id);
    END IF;
    RETURN jsonb_build_object('allowed', true, 'isOwner', true, 'projectId', v_doc.project_id,
      'documentId', v_doc.id, 'title', v_doc.title, 'revisionLabel', v_ver.revision_label,
      'pageCount', v_ver.page_count, 'syntheticPages', v_ver.synthetic_pages, 'requiresLockdown', v_folder.requires_lockdown);
  END IF;

  IF v_folder.visibility = 'OWNER_ONLY' THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'FOLDER_OWNER_ONLY', 'projectId', v_doc.project_id);
  END IF;

  SELECT * INTO v_role FROM mf_engagements.project_member_role
  WHERE project_id = v_doc.project_id AND member_id = p_account AND status = 'ACTIVE' AND revoked_at IS NULL
  LIMIT 1;

  IF v_role.id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'MEMBERSHIP_NOT_ACTIVE', 'projectId', v_doc.project_id);
  END IF;
  IF v_folder.visibility = 'DEPARTMENT_ONLY' AND v_role.department <> v_folder.department THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'DEPARTMENT_FORBIDDEN', 'projectId', v_doc.project_id);
  END IF;
  IF v_folder.requires_lockdown AND (v_role.access_tier <> 'CONFIDENTIAL' OR NOT coalesce(p_has_lockdown, false)) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'LOCKDOWN_PROOF_REQUIRED', 'projectId', v_doc.project_id);
  END IF;

  RETURN jsonb_build_object('allowed', true, 'isOwner', false, 'projectId', v_doc.project_id,
    'documentId', v_doc.id, 'title', v_doc.title, 'revisionLabel', v_ver.revision_label,
    'pageCount', v_ver.page_count, 'syntheticPages', v_ver.synthetic_pages,
    'department', v_role.department, 'requiresLockdown', v_folder.requires_lockdown);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.can_access_document_version(uuid, uuid, boolean) FROM PUBLIC;

-- MF-100: Owner authorizes project role & department (separate from vault_grant).
CREATE OR REPLACE FUNCTION mf_engagements.authorize_member_role(
  p_bearer bytea, p_engagement uuid, p_access_tier text, p_scopes text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_eng mf_engagements.engagement;
  v_role mf_engagements.project_member_role;
BEGIN
  SELECT * INTO v_eng FROM mf_engagements.engagement WHERE id = p_engagement FOR UPDATE;
  IF v_eng.id IS NULL OR v_eng.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_eng.current_step < 5 THEN
    RAISE EXCEPTION 'STEP5_REQUIRED_BEFORE_ROLE_GRANT' USING ERRCODE = '23P01';
  END IF;
  IF p_access_tier NOT IN ('ROUTINE', 'CONFIDENTIAL') OR p_scopes IS NULL OR cardinality(p_scopes) = 0 THEN
    RAISE EXCEPTION 'INVALID_ROLE_SCOPE' USING ERRCODE = '22023';
  END IF;
  INSERT INTO mf_engagements.project_member_role(
    id, engagement_id, project_id, vault_id, owner_id, member_id,
    department, role_title, access_tier, proposed_scopes, active_scopes,
    status, authorized_by, authorized_at
  ) VALUES (
    gen_random_uuid(), v_eng.id, v_eng.project_id, v_eng.vault_id, actor, v_eng.candidate_id,
    v_eng.department, v_eng.role_title, p_access_tier, p_scopes, p_scopes,
    'ACTIVE', actor, clock_timestamp()
  )
  ON CONFLICT (engagement_id) DO UPDATE SET
    access_tier = EXCLUDED.access_tier,
    active_scopes = EXCLUDED.active_scopes,
    status = 'ACTIVE',
    authorized_by = actor,
    authorized_at = clock_timestamp(),
    revoked_at = NULL,
    version = mf_engagements.project_member_role.version + 1,
    updated_at = clock_timestamp()
  RETURNING * INTO v_role;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_eng.project_id::text,
    'member_role.grant', 'ALLOW', 'member=' || v_eng.candidate_id::text || ' dept=' || v_eng.department);
  RETURN to_jsonb(v_role);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.authorize_member_role(bytea, uuid, text, text[]) FROM PUBLIC;

-- MF-129 / MF-133: Immediately revoke member role AND all outstanding preview tokens.
CREATE OR REPLACE FUNCTION mf_engagements.revoke_member_role(
  p_bearer bytea, p_role_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_role mf_engagements.project_member_role;
BEGIN
  SELECT * INTO v_role FROM mf_engagements.project_member_role WHERE id = p_role_id FOR UPDATE;
  IF v_role.id IS NULL OR v_role.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_engagements.project_member_role
  SET status = 'REVOKED', active_scopes = ARRAY[]::text[], revoked_at = clock_timestamp(),
      version = version + 1, updated_at = clock_timestamp()
  WHERE id = p_role_id RETURNING * INTO v_role;

  UPDATE mf_engagements.preview_token
  SET revoked_at = clock_timestamp()
  WHERE project_id = v_role.project_id AND viewer_id = v_role.member_id AND revoked_at IS NULL;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_role.project_id::text,
    'member_role.revoke', 'ALLOW', 'member=' || v_role.member_id::text || ' ' || left(coalesce(p_reason, ''), 200));
  RETURN to_jsonb(v_role);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.revoke_member_role(bytea, uuid, text) FROM PUBLIC;

-- MF-125: Folder/document/revision/move RPCs (owner only, audited).
CREATE OR REPLACE FUNCTION mf_engagements.create_folder(
  p_bearer bytea, p_vault uuid, p_name text, p_visibility text,
  p_department text, p_requires_lockdown boolean, p_parent uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_vault mf_vault.studio_vault;
  v_folder mf_engagements.vault_folder;
BEGIN
  SELECT * INTO v_vault FROM mf_vault.studio_vault WHERE id = p_vault;
  IF v_vault.id IS NULL OR v_vault.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  INSERT INTO mf_engagements.vault_folder(
    id, vault_id, project_id, parent_folder_id, owner_id, name, visibility, department, requires_lockdown
  ) VALUES (
    gen_random_uuid(), v_vault.id, v_vault.project_id, p_parent, actor, btrim(p_name),
    p_visibility, nullif(btrim(p_department), ''), coalesce(p_requires_lockdown, false)
  ) RETURNING * INTO v_folder;
  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_vault.project_id::text,
    'vault.folder.create', 'ALLOW', 'folder=' || v_folder.id::text || ' vis=' || p_visibility);
  RETURN to_jsonb(v_folder);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.create_folder(bytea, uuid, text, text, text, boolean, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.create_document_with_version(
  p_bearer bytea, p_folder uuid, p_title text, p_doc_kind text,
  p_revision_label text, p_sha256 text, p_pages jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_folder mf_engagements.vault_folder;
  v_doc mf_engagements.vault_document;
  v_ver mf_engagements.document_version;
  v_page_count integer;
BEGIN
  SELECT * INTO v_folder FROM mf_engagements.vault_folder WHERE id = p_folder;
  IF v_folder.id IS NULL OR v_folder.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  v_page_count := greatest(1, jsonb_array_length(coalesce(p_pages, '[]'::jsonb)));
  INSERT INTO mf_engagements.vault_document(id, vault_id, project_id, folder_id, owner_id, title, doc_kind)
  VALUES (gen_random_uuid(), v_folder.vault_id, v_folder.project_id, v_folder.id, actor, btrim(p_title), coalesce(p_doc_kind, 'OTHER'))
  RETURNING * INTO v_doc;

  INSERT INTO mf_engagements.document_version(id, document_id, project_id, version_number, revision_label, sha256_digest, page_count, synthetic_pages, created_by)
  VALUES (gen_random_uuid(), v_doc.id, v_doc.project_id, 1, btrim(p_revision_label), p_sha256, v_page_count, coalesce(p_pages, '[]'::jsonb), actor)
  RETURNING * INTO v_ver;

  UPDATE mf_engagements.vault_document SET current_version_id = v_ver.id, updated_at = clock_timestamp()
  WHERE id = v_doc.id RETURNING * INTO v_doc;

  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_doc.project_id::text,
    'vault.document.create', 'ALLOW', 'doc=' || v_doc.id::text || ' ver=1');
  RETURN jsonb_build_object('document', to_jsonb(v_doc), 'version', to_jsonb(v_ver));
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.create_document_with_version(bytea, uuid, text, text, text, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.move_document(
  p_bearer bytea, p_document uuid, p_target_folder uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_doc mf_engagements.vault_document;
  v_target mf_engagements.vault_folder;
BEGIN
  SELECT * INTO v_doc FROM mf_engagements.vault_document WHERE id = p_document FOR UPDATE;
  SELECT * INTO v_target FROM mf_engagements.vault_folder WHERE id = p_target_folder;
  IF v_doc.id IS NULL OR v_doc.owner_id <> actor OR v_target.id IS NULL OR v_target.project_id <> v_doc.project_id THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_engagements.vault_document
  SET folder_id = v_target.id, version = version + 1, updated_at = clock_timestamp()
  WHERE id = p_document RETURNING * INTO v_doc;
  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_doc.project_id::text,
    'vault.document.move', 'ALLOW', 'doc=' || v_doc.id::text || ' folder=' || v_target.id::text);
  RETURN to_jsonb(v_doc);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.move_document(bytea, uuid, uuid) FROM PUBLIC;

-- MF-129 / MF-133: Issue short-lived preview token and recheck live policy on EVERY page.
CREATE OR REPLACE FUNCTION mf_engagements.issue_preview_token(
  p_bearer bytea, p_version uuid, p_token_hash bytea, p_ttl_seconds integer, p_has_lockdown boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_check jsonb;
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 120), 30), 600);
BEGIN
  v_check := mf_engagements.can_access_document_version(actor, p_version, p_has_lockdown);
  IF NOT coalesce((v_check->>'allowed')::boolean, false) THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || coalesce(v_check->>'projectId', 'unknown'),
      'vault.preview.issue', 'DENY', 'ver=' || p_version::text || ' reason=' || coalesce(v_check->>'reason', 'DENIED'));
    RETURN jsonb_build_object('denied', true, 'reason', coalesce(v_check->>'reason', 'DENIED'));
  END IF;
  INSERT INTO mf_engagements.preview_token(token_sha256, document_version_id, project_id, viewer_id, expires_at)
  VALUES (p_token_hash, p_version, (v_check->>'projectId')::uuid, actor, clock_timestamp() + make_interval(secs => v_ttl));
  PERFORM mf_engagements.append_audit(actor::text, 'project:' || (v_check->>'projectId'),
    'vault.preview.issue', 'ALLOW', 'ver=' || p_version::text || ' ttl=' || v_ttl::text);
  RETURN jsonb_build_object('expiresInSeconds', v_ttl, 'pageCount', (v_check->>'pageCount')::integer,
    'title', v_check->>'title', 'revisionLabel', v_check->>'revisionLabel');
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.issue_preview_token(bytea, uuid, bytea, integer, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.verify_preview_page(
  p_bearer bytea, p_token_hash bytea, p_page integer, p_has_lockdown boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_tok mf_engagements.preview_token;
  v_check jsonb;
  v_pages jsonb;
  v_text text;
BEGIN
  SELECT * INTO v_tok FROM mf_engagements.preview_token WHERE token_sha256 = p_token_hash;
  IF v_tok.token_sha256 IS NULL OR v_tok.viewer_id <> actor OR v_tok.revoked_at IS NOT NULL OR v_tok.expires_at <= clock_timestamp() THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || coalesce(v_tok.project_id::text, 'unknown'),
      'vault.preview.page', 'DENY', 'page=' || coalesce(p_page::text, '?') || ' reason=TOKEN_INVALID_OR_REVOKED');
    RETURN jsonb_build_object('denied', true, 'reason', 'TOKEN_INVALID_OR_REVOKED');
  END IF;
  -- LIVE recheck on every single page/range request (MF-129)!
  v_check := mf_engagements.can_access_document_version(actor, v_tok.document_version_id, p_has_lockdown);
  IF NOT coalesce((v_check->>'allowed')::boolean, false) THEN
    PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_tok.project_id::text,
      'vault.preview.page', 'DENY', 'ver=' || v_tok.document_version_id::text || ' page=' || p_page::text || ' reason=' || coalesce(v_check->>'reason', 'DENIED'));
    RETURN jsonb_build_object('denied', true, 'reason', coalesce(v_check->>'reason', 'DENIED'));
  END IF;
  IF p_page < 1 OR p_page > coalesce((v_check->>'pageCount')::integer, 1) THEN
    RAISE EXCEPTION 'INVALID_PAGE' USING ERRCODE = '22023';
  END IF;
  v_pages := coalesce(v_check->'syntheticPages', '[]'::jsonb);
  v_text := coalesce(v_pages->>(p_page - 1), (v_check->>'title') || ' — Page ' || p_page::text);
  PERFORM mf_engagements.append_audit(actor::text, 'project:' || v_tok.project_id::text,
    'vault.preview.page', 'ALLOW', 'ver=' || v_tok.document_version_id::text || ' page=' || p_page::text);
  RETURN jsonb_build_object(
    'documentVersionId', v_tok.document_version_id,
    'projectId', v_tok.project_id,
    'title', v_check->>'title',
    'revisionLabel', v_check->>'revisionLabel',
    'page', p_page,
    'pageCount', (v_check->>'pageCount')::integer,
    'pageText', v_text
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.verify_preview_page(bytea, bytea, integer, boolean) FROM PUBLIC;

-- MF-136: Task creation (assignee must be owner or active member of SAME project).
CREATE OR REPLACE FUNCTION mf_engagements.create_task(
  p_bearer bytea, p_project uuid, p_assignee uuid, p_department text,
  p_title text, p_description text, p_first_resp boolean, p_due_date date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_owner uuid;
  v_task mf_engagements.project_task;
BEGIN
  SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project;
  IF v_owner IS NULL OR v_owner <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_assignee IS NOT NULL AND p_assignee <> actor THEN
    IF NOT EXISTS (
      SELECT FROM mf_engagements.project_member_role m
      WHERE m.project_id = p_project AND m.member_id = p_assignee AND m.status = 'ACTIVE' AND m.revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'ASSIGNEE_NOT_IN_PROJECT' USING ERRCODE = '23514';
    END IF;
  END IF;
  INSERT INTO mf_engagements.project_task(
    id, project_id, owner_id, assignee_member_id, department, title, description, is_first_responsibility, due_date
  ) VALUES (
    gen_random_uuid(), p_project, actor, p_assignee, btrim(p_department),
    btrim(p_title), coalesce(p_description, ''), coalesce(p_first_resp, false), p_due_date
  ) RETURNING * INTO v_task;
  PERFORM mf_engagements.append_audit(actor::text, 'project:' || p_project::text,
    'task.create', 'ALLOW', 'task=' || v_task.id::text);
  RETURN to_jsonb(v_task);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.create_task(bytea, uuid, uuid, text, text, text, boolean, date) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_engagements.add_task_dependency(
  p_bearer bytea, p_task uuid, p_depends_on uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_t mf_engagements.project_task;
BEGIN
  SELECT * INTO v_t FROM mf_engagements.project_task WHERE id = p_task;
  IF v_t.id IS NULL OR v_t.owner_id <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  INSERT INTO mf_engagements.task_dependency(task_id, depends_on_task_id, project_id)
  VALUES (p_task, p_depends_on, v_t.project_id);
  RETURN jsonb_build_object('taskId', p_task, 'dependsOnTaskId', p_depends_on, 'projectId', v_t.project_id);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.add_task_dependency(bytea, uuid, uuid) FROM PUBLIC;

-- MF-137: Minimal crew roster (pending members CANNOT enumerate other departments).
CREATE OR REPLACE FUNCTION mf_engagements.get_roster(p_bearer bytea, p_project uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_owner uuid;
  v_my_dept text;
BEGIN
  SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  IF actor = v_owner THEN
    RETURN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'memberId', m.member_id, 'displayName', coalesce(p.stage_name, 'Crew member'),
        'roleTitle', m.role_title, 'department', m.department, 'status', m.status,
        'accessTier', m.access_tier, 'contactPreference', m.contact_preference
      ) ORDER BY m.department, m.role_title)
      FROM mf_engagements.project_member_role m
      LEFT JOIN mf_profile.person_profile p ON p.account_id = m.member_id
      WHERE m.project_id = p_project
    ), '[]'::jsonb);
  END IF;
  SELECT m.department INTO v_my_dept FROM mf_engagements.project_member_role m
  WHERE m.project_id = p_project AND m.member_id = actor AND m.status = 'ACTIVE' AND m.revoked_at IS NULL
  LIMIT 1;
  IF v_my_dept IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'memberId', m.member_id, 'displayName', coalesce(p.stage_name, 'Crew member'),
      'roleTitle', m.role_title, 'department', m.department, 'status', m.status,
      'contactPreference', m.contact_preference
    ) ORDER BY m.role_title)
    FROM mf_engagements.project_member_role m
    LEFT JOIN mf_profile.person_profile p ON p.account_id = m.member_id
    WHERE m.project_id = p_project AND m.status = 'ACTIVE' AND m.revoked_at IS NULL AND m.department = v_my_dept
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_roster(bytea, uuid) FROM PUBLIC;

-- MF-155: Role-scoped dashboard (crew never sees hiring queue or financial totals).
CREATE OR REPLACE FUNCTION mf_engagements.get_role_dashboard(p_bearer bytea, p_project uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_proj mf_opportunities.project;
  v_eng mf_engagements.engagement;
  v_role mf_engagements.project_member_role;
  v_tasks jsonb;
  v_lead text;
BEGIN
  SELECT * INTO v_proj FROM mf_opportunities.project WHERE id = p_project;
  IF v_proj.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(stage_name, 'Project lead') INTO v_lead FROM mf_profile.person_profile WHERE account_id = v_proj.owner_id;
  IF actor = v_proj.owner_id THEN
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at), '[]'::jsonb) INTO v_tasks
    FROM mf_engagements.project_task t WHERE t.project_id = p_project;
    RETURN jsonb_build_object(
      'projectId', p_project, 'projectTitle', v_proj.title, 'view', 'OWNER',
      'leadName', v_lead, 'tasks', v_tasks,
      'memberCount', (SELECT count(*) FROM mf_engagements.project_member_role WHERE project_id = p_project AND status = 'ACTIVE' AND revoked_at IS NULL)
    );
  END IF;

  SELECT * INTO v_eng FROM mf_engagements.engagement WHERE project_id = p_project AND candidate_id = actor ORDER BY created_at DESC LIMIT 1;
  SELECT * INTO v_role FROM mf_engagements.project_member_role WHERE project_id = p_project AND member_id = actor AND status = 'ACTIVE' AND revoked_at IS NULL LIMIT 1;
  IF v_eng.id IS NULL AND v_role.id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'title', t.title, 'department', t.department, 'status', t.status,
    'dueDate', t.due_date, 'isFirstResponsibility', t.is_first_responsibility
  ) ORDER BY t.is_first_responsibility DESC, t.due_date NULLS LAST), '[]'::jsonb) INTO v_tasks
  FROM mf_engagements.project_task t WHERE t.project_id = p_project AND t.assignee_member_id = actor;
  RETURN jsonb_build_object(
    'projectId', p_project, 'projectTitle', v_proj.title, 'view', 'CREW',
    'leadName', v_lead,
    'onboardingState', v_eng.state,
    'currentStep', v_eng.current_step,
    'department', coalesce(v_role.department, v_eng.department),
    'roleTitle', coalesce(v_role.role_title, v_eng.role_title),
    'tasks', v_tasks
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.get_role_dashboard(bytea, uuid) FROM PUBLIC;

-- MF-133: Read project-scoped audit log entries (owner only, zero tokens/bytes).
CREATE OR REPLACE FUNCTION mf_engagements.list_project_audit(p_bearer bytea, p_project uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid := mf_engagements.require_active_actor(p_bearer);
  v_owner uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM mf_opportunities.project WHERE id = p_project;
  IF v_owner IS NULL OR v_owner <> actor THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'seq', seq, 'id', id, 'actorId', actor_id, 'action', action,
      'result', result, 'reason', reason, 'createdAt', created_at, 'entryHash', entry_hash
    ) ORDER BY seq DESC)
    FROM (SELECT * FROM mf_platform.audit_event WHERE scope = 'project:' || p_project::text ORDER BY seq DESC LIMIT 100) sub
  ), '[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION mf_engagements.list_project_audit(bytea, uuid) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT SELECT ON mf_engagements.project_member_role, mf_engagements.vault_folder,
      mf_engagements.vault_document, mf_engagements.document_version,
      mf_engagements.project_task, mf_engagements.task_dependency TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_engagements.can_access_document_version(uuid, uuid, boolean),
      mf_engagements.authorize_member_role(bytea, uuid, text, text[]),
      mf_engagements.revoke_member_role(bytea, uuid, text),
      mf_engagements.create_folder(bytea, uuid, text, text, text, boolean, uuid),
      mf_engagements.create_document_with_version(bytea, uuid, text, text, text, text, jsonb),
      mf_engagements.move_document(bytea, uuid, uuid),
      mf_engagements.issue_preview_token(bytea, uuid, bytea, integer, boolean),
      mf_engagements.verify_preview_page(bytea, bytea, integer, boolean),
      mf_engagements.create_task(bytea, uuid, uuid, text, text, text, boolean, date),
      mf_engagements.add_task_dependency(bytea, uuid, uuid),
      mf_engagements.get_roster(bytea, uuid),
      mf_engagements.get_role_dashboard(bytea, uuid),
      mf_engagements.list_project_audit(bytea, uuid)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (32) ON CONFLICT DO NOTHING;
COMMIT;
