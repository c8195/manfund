BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 36) THEN
    RAISE EXCEPTION 'Synthetic schema v36 required for Phase L1 credits & orgs';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_orgs;
REVOKE ALL ON SCHEMA mf_orgs FROM PUBLIC;

-- MF-029 / MF-031: Optional company/studio & sponsor/vendor organization profiles
CREATE TABLE IF NOT EXISTS mf_orgs.org_profile (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  org_type text NOT NULL CHECK (org_type IN ('COMPANY_STUDIO', 'SPONSOR_VENDOR')),
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 120),
  region text NOT NULL DEFAULT 'India',
  summary text NOT NULL DEFAULT '',
  website_url text CHECK (website_url IS NULL OR website_url ~ '^https://[^@\s]+$'),
  visibility text NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-033: Limited fan / critic profile (no hiring or Vault authority)
CREATE TABLE IF NOT EXISTS mf_orgs.fan_critic_profile (
  account_id uuid PRIMARY KEY REFERENCES mf_identity.account(id),
  persona_kind text NOT NULL CHECK (persona_kind IN ('FAN', 'CRITIC')),
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 80),
  favorite_genres text[] NOT NULL DEFAULT ARRAY[]::text[],
  bio text NOT NULL DEFAULT '',
  visibility text NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-035 / MF-036: Organization membership & role groups with bulk permission updates
CREATE TABLE IF NOT EXISTS mf_orgs.org_role_group (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES mf_orgs.org_profile(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
  permissions text[] NOT NULL DEFAULT ARRAY[]::text[],
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS mf_orgs.org_member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES mf_orgs.org_profile(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  role_group_id uuid REFERENCES mf_orgs.org_role_group(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'DECLINED', 'REVOKED')),
  invited_by uuid NOT NULL REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, account_id)
);

-- MF-026 / MF-027 / MF-095 / MF-143: Self-reported & project-backed verified screen credits
CREATE TABLE IF NOT EXISTS mf_orgs.screen_credit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  project_id uuid REFERENCES mf_opportunities.project(id),
  project_title text NOT NULL CHECK (char_length(btrim(project_title)) BETWEEN 2 AND 140),
  role_title text NOT NULL CHECK (char_length(btrim(role_title)) BETWEEN 2 AND 100),
  department text NOT NULL DEFAULT 'DIRECTION',
  credit_year integer CHECK (credit_year IS NULL OR (credit_year BETWEEN 1900 AND 2100)),
  status text NOT NULL DEFAULT 'SELF_REPORTED'
    CHECK (status IN ('SELF_REPORTED', 'PENDING_REVIEW', 'VERIFIED', 'DISPUTED', 'REJECTED')),
  corroborated_by uuid REFERENCES mf_identity.account(id),
  corroborated_at timestamptz,
  evidence_ref text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_orgs.credit_dispute (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  credit_id uuid NOT NULL REFERENCES mf_orgs.screen_credit(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES mf_identity.account(id),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 10),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED_UPHELD', 'RESOLVED_REVOKED')),
  resolved_by uuid REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-153: Dual-approval project owner transfer request (never single-party!)
CREATE TABLE IF NOT EXISTS mf_orgs.owner_transfer_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id),
  from_owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  to_owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  outgoing_approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  incoming_approved_at timestamptz,
  reviewer_id uuid REFERENCES mf_identity.account(id),
  reviewer_approved_at timestamptz,
  status text NOT NULL DEFAULT 'PENDING_INCOMING'
    CHECK (status IN ('PENDING_INCOMING', 'PENDING_REVIEWER', 'COMPLETED', 'CANCELLED')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 10),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (from_owner_id <> to_owner_id)
);

-- MF-005: Future-ready passkey / WebAuthn device-lock metadata (never bypasses Keycloak MFA)
CREATE TABLE IF NOT EXISTS mf_orgs.passkey_credential_meta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  credential_id_sha256 text NOT NULL UNIQUE CHECK (char_length(credential_id_sha256) = 64),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 80),
  aaguid text,
  transports text[] NOT NULL DEFAULT ARRAY['internal']::text[],
  status text NOT NULL DEFAULT 'REGISTERED_METADATA_ONLY'
    CHECK (status IN ('REGISTERED_METADATA_ONLY', 'REVOKED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz
);

-- Append-only L1 audit table
CREATE TABLE IF NOT EXISTS mf_orgs.org_audit_event (
  id bigserial PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES mf_identity.account(id),
  event_type text NOT NULL,
  resource_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_org_member_acct ON mf_orgs.org_member(account_id, status);
CREATE INDEX IF NOT EXISTS idx_screen_credit_acct ON mf_orgs.screen_credit(account_id, status);
CREATE INDEX IF NOT EXISTS idx_screen_credit_proj ON mf_orgs.screen_credit(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_owner_transfer_proj ON mf_orgs.owner_transfer_request(project_id, status);
CREATE INDEX IF NOT EXISTS idx_passkey_acct ON mf_orgs.passkey_credential_meta(account_id, status);

-- Force RLS on all mf_orgs tables
DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'org_profile','fan_critic_profile','org_role_group','org_member',
    'screen_credit','credit_dispute','owner_transfer_request',
    'passkey_credential_meta','org_audit_event'
  ] LOOP
    EXECUTE format('REVOKE ALL ON TABLE mf_orgs.%I FROM PUBLIC', tbl);
    EXECUTE format('ALTER TABLE mf_orgs.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_orgs.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

-- Helper to break RLS recursion between org_profile and org_member/org_role_group
CREATE OR REPLACE FUNCTION mf_orgs.is_org_owner(p_org_id uuid, p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM mf_orgs.org_profile o
    WHERE o.id = p_org_id AND o.owner_id = p_account_id
  );
$fn$;
REVOKE ALL ON FUNCTION mf_orgs.is_org_owner(uuid, uuid) FROM PUBLIC;

-- Least-privilege RLS policies (idempotent; only mf_auth holds table grants)
DROP POLICY IF EXISTS org_profile_read ON mf_orgs.org_profile;
DROP POLICY IF EXISTS org_profile_write ON mf_orgs.org_profile;
CREATE POLICY org_profile_read ON mf_orgs.org_profile FOR SELECT
  USING (visibility = 'PUBLIC' OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_orgs.org_member m WHERE m.org_id = org_profile.id AND m.account_id = nullif(current_setting('manfund.account_id', true), '')::uuid AND m.status = 'ACTIVE'));
CREATE POLICY org_profile_write ON mf_orgs.org_profile FOR ALL
  USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS fan_profile_read ON mf_orgs.fan_critic_profile;
DROP POLICY IF EXISTS fan_profile_write ON mf_orgs.fan_critic_profile;
CREATE POLICY fan_profile_read ON mf_orgs.fan_critic_profile FOR SELECT
  USING (visibility = 'PUBLIC' OR account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY fan_profile_write ON mf_orgs.fan_critic_profile FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS org_role_group_policy ON mf_orgs.org_role_group;
CREATE POLICY org_role_group_policy ON mf_orgs.org_role_group FOR ALL
  USING (mf_orgs.is_org_owner(org_role_group.org_id, nullif(current_setting('manfund.account_id', true), '')::uuid)
    OR EXISTS (SELECT 1 FROM mf_orgs.org_member m WHERE m.org_id = org_role_group.org_id AND m.account_id = nullif(current_setting('manfund.account_id', true), '')::uuid AND m.status = 'ACTIVE'))
  WITH CHECK (mf_orgs.is_org_owner(org_role_group.org_id, nullif(current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS org_member_read ON mf_orgs.org_member;
DROP POLICY IF EXISTS org_member_insert ON mf_orgs.org_member;
DROP POLICY IF EXISTS org_member_update ON mf_orgs.org_member;
CREATE POLICY org_member_read ON mf_orgs.org_member FOR SELECT
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR invited_by = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR mf_orgs.is_org_owner(org_member.org_id, nullif(current_setting('manfund.account_id', true), '')::uuid));
CREATE POLICY org_member_insert ON mf_orgs.org_member FOR INSERT
  WITH CHECK (invited_by = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND mf_orgs.is_org_owner(org_member.org_id, nullif(current_setting('manfund.account_id', true), '')::uuid));
CREATE POLICY org_member_update ON mf_orgs.org_member FOR UPDATE
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR mf_orgs.is_org_owner(org_member.org_id, nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR mf_orgs.is_org_owner(org_member.org_id, nullif(current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS credit_read ON mf_orgs.screen_credit;
DROP POLICY IF EXISTS credit_insert ON mf_orgs.screen_credit;
DROP POLICY IF EXISTS credit_update ON mf_orgs.screen_credit;
CREATE POLICY credit_read ON mf_orgs.screen_credit FOR SELECT
  USING (status = 'VERIFIED'
    OR account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = screen_credit.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid));
CREATE POLICY credit_insert ON mf_orgs.screen_credit FOR INSERT
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY credit_update ON mf_orgs.screen_credit FOR UPDATE
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = screen_credit.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_opportunities.project p WHERE p.id = screen_credit.project_id AND p.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS dispute_read ON mf_orgs.credit_dispute;
DROP POLICY IF EXISTS dispute_insert ON mf_orgs.credit_dispute;
CREATE POLICY dispute_read ON mf_orgs.credit_dispute FOR SELECT
  USING (reporter_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_orgs.screen_credit c WHERE c.id = credit_dispute.credit_id AND c.account_id = nullif(current_setting('manfund.account_id', true), '')::uuid));
CREATE POLICY dispute_insert ON mf_orgs.credit_dispute FOR INSERT
  WITH CHECK (reporter_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS transfer_read ON mf_orgs.owner_transfer_request;
DROP POLICY IF EXISTS transfer_insert ON mf_orgs.owner_transfer_request;
DROP POLICY IF EXISTS transfer_update ON mf_orgs.owner_transfer_request;
CREATE POLICY transfer_read ON mf_orgs.owner_transfer_request FOR SELECT
  USING (from_owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR to_owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR reviewer_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY transfer_insert ON mf_orgs.owner_transfer_request FOR INSERT
  WITH CHECK (from_owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY transfer_update ON mf_orgs.owner_transfer_request FOR UPDATE
  USING (from_owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR to_owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (from_owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR to_owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS passkey_owner ON mf_orgs.passkey_credential_meta;
CREATE POLICY passkey_owner ON mf_orgs.passkey_credential_meta FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS org_audit_read ON mf_orgs.org_audit_event;
DROP POLICY IF EXISTS org_audit_insert ON mf_orgs.org_audit_event;
CREATE POLICY org_audit_read ON mf_orgs.org_audit_event FOR SELECT
  USING (actor_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY org_audit_insert ON mf_orgs.org_audit_event FOR INSERT
  WITH CHECK (actor_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- MF-140: Public bridge view exposing ONLY VERIFIED screen credits (zero legal/contact data)
CREATE OR REPLACE VIEW mf_orgs.public_project_crew_credits WITH (security_barrier = true) AS
SELECT c.id, c.project_id, c.project_title, c.role_title, c.department, c.credit_year,
       c.corroborated_at, c.status, c.account_id
FROM mf_orgs.screen_credit c
WHERE c.status = 'VERIFIED' AND c.project_id IS NOT NULL;
REVOKE ALL ON mf_orgs.public_project_crew_credits FROM PUBLIC;

-- MF-095 / MF-143: Co-confirmation SECURITY DEFINER (prevents self-confirmation!)
CREATE OR REPLACE FUNCTION mf_orgs.corroborate_credit(p_bearer bytea, p_credit_id uuid, p_evidence_ref text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid;
  rec mf_orgs.screen_credit%ROWTYPE;
  proj_owner uuid;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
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
  UPDATE mf_orgs.screen_credit
  SET status = 'VERIFIED', corroborated_by = actor, corroborated_at = clock_timestamp(),
      evidence_ref = nullif(btrim(p_evidence_ref), ''), version = version + 1, updated_at = clock_timestamp()
  WHERE id = p_credit_id;
  INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id, details)
  VALUES (actor, 'CREDIT_VERIFIED', p_credit_id, jsonb_build_object('projectId', rec.project_id));
  RETURN jsonb_build_object('id', p_credit_id, 'status', 'VERIFIED', 'corroboratedBy', actor);
END $fn$;
REVOKE ALL ON FUNCTION mf_orgs.corroborate_credit(bytea, uuid, text) FROM PUBLIC;

-- MF-153: Finalize dual-approval project owner transfer (requires incoming acceptance + independent governance operator w/ fresh MFA!)
CREATE OR REPLACE FUNCTION mf_orgs.finalize_owner_transfer(p_bearer bytea, p_transfer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  reviewer uuid;
  tr mf_orgs.owner_transfer_request%ROWTYPE;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  reviewer := mf_governance.require_privileged_operator(p_bearer, 'governance');
  SELECT * INTO tr FROM mf_orgs.owner_transfer_request WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRANSFER_NOT_FOUND'; END IF;
  IF tr.status <> 'PENDING_REVIEWER' OR tr.incoming_approved_at IS NULL THEN
    RAISE EXCEPTION 'DUAL_APPROVAL_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF reviewer IN (tr.from_owner_id, tr.to_owner_id) THEN
    RAISE EXCEPTION 'INDEPENDENT_REVIEWER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  UPDATE mf_opportunities.project
  SET owner_id = tr.to_owner_id, updated_at = clock_timestamp()
  WHERE id = tr.project_id AND owner_id = tr.from_owner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OWNER_CHANGED_CONFLICT'; END IF;
  UPDATE mf_orgs.owner_transfer_request
  SET reviewer_id = reviewer, reviewer_approved_at = clock_timestamp(),
      status = 'COMPLETED', updated_at = clock_timestamp()
  WHERE id = p_transfer_id;
  INSERT INTO mf_orgs.org_audit_event(actor_id, event_type, resource_id, details)
  VALUES (reviewer, 'OWNER_TRANSFER_COMPLETED', tr.project_id,
    jsonb_build_object('transferId', p_transfer_id, 'from', tr.from_owner_id, 'to', tr.to_owner_id));
  RETURN jsonb_build_object('id', p_transfer_id, 'projectId', tr.project_id, 'newOwnerId', tr.to_owner_id, 'status', 'COMPLETED');
END $fn$;
REVOKE ALL ON FUNCTION mf_orgs.finalize_owner_transfer(bytea, uuid) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_orgs TO mf_auth;
    GRANT SELECT, INSERT, UPDATE ON
      mf_orgs.org_profile, mf_orgs.fan_critic_profile, mf_orgs.org_role_group,
      mf_orgs.org_member, mf_orgs.screen_credit, mf_orgs.credit_dispute,
      mf_orgs.owner_transfer_request, mf_orgs.passkey_credential_meta
    TO mf_auth;
    GRANT SELECT, INSERT ON mf_orgs.org_audit_event TO mf_auth;
    GRANT USAGE, SELECT ON SEQUENCE mf_orgs.org_audit_event_id_seq TO mf_auth;
    GRANT SELECT ON mf_orgs.public_project_crew_credits TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_orgs.is_org_owner(uuid, uuid),
      mf_orgs.corroborate_credit(bytea, uuid, text),
      mf_orgs.finalize_owner_transfer(bytea, uuid)
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (37) ON CONFLICT (version) DO NOTHING;
COMMIT;
