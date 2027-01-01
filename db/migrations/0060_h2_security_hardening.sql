BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 59) THEN
    RAISE EXCEPTION 'Schema v59 required for H2 security hardening';
  END IF;
END
$guard$;

-- ============================================================================
-- 1. Session Device Metadata (B-13 / R2)
-- ============================================================================

ALTER TABLE mf_identity.session
  ADD COLUMN IF NOT EXISTS user_agent_summary text NULL,
  ADD COLUMN IF NOT EXISTS ip_masked text NULL;

DO $sess_h2_chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'mf_identity.session'::regclass
      AND conname = 'session_user_agent_summary_check'
  ) THEN
    ALTER TABLE mf_identity.session
      ADD CONSTRAINT session_user_agent_summary_check
      CHECK (user_agent_summary IS NULL OR pg_catalog.char_length(user_agent_summary) <= 256);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'mf_identity.session'::regclass
      AND conname = 'session_ip_masked_check'
  ) THEN
    ALTER TABLE mf_identity.session
      ADD CONSTRAINT session_ip_masked_check
      CHECK (ip_masked IS NULL OR pg_catalog.char_length(ip_masked) <= 64);
  END IF;
END $sess_h2_chk$;

-- ============================================================================
-- 2. Rotating Refresh-Token Family with Reuse Detection (#63)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_identity.refresh_token_family (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
  device_id text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(device_id)) BETWEEN 1 AND 128),
  revoked_at timestamptz NULL,
  revoked_reason text NULL CHECK (revoked_reason IS NULL OR pg_catalog.char_length(revoked_reason) <= 128),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_refresh_token_family_account
  ON mf_identity.refresh_token_family (account_id, revoked_at)
  WHERE revoked_at IS NULL;

REVOKE ALL ON TABLE mf_identity.refresh_token_family FROM PUBLIC;
ALTER TABLE mf_identity.refresh_token_family ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_identity.refresh_token_family FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS auth_owner ON mf_identity.refresh_token_family;
CREATE POLICY auth_owner ON mf_identity.refresh_token_family FOR SELECT
  USING (account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS mf_identity.refresh_token (
  token_sha256 bytea PRIMARY KEY CHECK (pg_catalog.octet_length(token_sha256) = 32),
  family_id uuid NOT NULL REFERENCES mf_identity.refresh_token_family(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES mf_identity.account(id) ON DELETE CASCADE,
  generation integer NOT NULL CHECK (generation >= 1),
  replaced_by_sha256 bytea NULL CHECK (replaced_by_sha256 IS NULL OR pg_catalog.octet_length(replaced_by_sha256) = 32),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  UNIQUE (family_id, generation)
);

CREATE INDEX IF NOT EXISTS idx_refresh_token_family_gen
  ON mf_identity.refresh_token (family_id, generation DESC);

REVOKE ALL ON TABLE mf_identity.refresh_token FROM PUBLIC;
ALTER TABLE mf_identity.refresh_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_identity.refresh_token FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS auth_owner ON mf_identity.refresh_token;
CREATE POLICY auth_owner ON mf_identity.refresh_token FOR SELECT
  USING (account_id = nullif(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION mf_identity.issue_refresh_token(
  p_account_id uuid,
  p_device_id text,
  p_token_sha256 bytea,
  p_expires_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_device text := pg_catalog.btrim(coalesce(p_device_id, ''));
  v_family_id uuid;
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_account_id IS NULL OR pg_catalog.char_length(v_device) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'INVALID_REFRESH_DEVICE' USING ERRCODE = '22023';
  END IF;
  IF p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32 THEN
    RAISE EXCEPTION 'INVALID_REFRESH_DIGEST' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= v_now THEN
    RAISE EXCEPTION 'INVALID_REFRESH_EXPIRY' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM mf_identity.account a
    WHERE a.id = p_account_id AND a.lifecycle_status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE = '42501';
  END IF;

  INSERT INTO mf_identity.refresh_token_family (account_id, device_id, created_at)
  VALUES (p_account_id, v_device, v_now)
  RETURNING id INTO v_family_id;

  INSERT INTO mf_identity.refresh_token (token_sha256, family_id, account_id, generation, expires_at, created_at)
  VALUES (p_token_sha256, v_family_id, p_account_id, 1, p_expires_at, v_now);

  RETURN pg_catalog.jsonb_build_object(
    'familyId', v_family_id,
    'accountId', p_account_id,
    'deviceId', v_device,
    'generation', 1,
    'expiresAt', p_expires_at
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.issue_refresh_token(uuid, text, bytea, timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.rotate_refresh_token(
  p_token_sha256 bytea,
  p_next_token_sha256 bytea,
  p_next_expires_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_tok mf_identity.refresh_token%ROWTYPE;
  v_fam mf_identity.refresh_token_family%ROWTYPE;
BEGIN
  IF session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_token_sha256 IS NULL OR pg_catalog.octet_length(p_token_sha256) <> 32
     OR p_next_token_sha256 IS NULL OR pg_catalog.octet_length(p_next_token_sha256) <> 32 THEN
    RAISE EXCEPTION 'INVALID_REFRESH_DIGEST' USING ERRCODE = '22023';
  END IF;
  IF p_next_expires_at IS NULL OR p_next_expires_at <= v_now THEN
    RAISE EXCEPTION 'INVALID_REFRESH_EXPIRY' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_tok
  FROM mf_identity.refresh_token
  WHERE token_sha256 = p_token_sha256
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error', 'REFRESH_TOKEN_INVALID');
  END IF;

  SELECT * INTO v_fam
  FROM mf_identity.refresh_token_family
  WHERE id = v_tok.family_id
  FOR UPDATE;

  IF v_fam.revoked_at IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error', 'REFRESH_FAMILY_REVOKED',
      'familyId', v_fam.id,
      'accountId', v_fam.account_id
    );
  END IF;

  IF v_tok.replaced_by_sha256 IS NOT NULL OR v_tok.consumed_at IS NOT NULL THEN
    UPDATE mf_identity.refresh_token_family
    SET revoked_at = v_now,
        revoked_reason = 'REUSE_DETECTED'
    WHERE id = v_fam.id;

    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error', 'REFRESH_TOKEN_REUSED',
      'familyId', v_fam.id,
      'accountId', v_fam.account_id
    );
  END IF;

  IF v_tok.expires_at <= v_now THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'error', 'REFRESH_TOKEN_EXPIRED',
      'familyId', v_fam.id,
      'accountId', v_fam.account_id
    );
  END IF;

  UPDATE mf_identity.refresh_token
  SET replaced_by_sha256 = p_next_token_sha256,
      consumed_at = v_now
  WHERE token_sha256 = p_token_sha256;

  INSERT INTO mf_identity.refresh_token (token_sha256, family_id, account_id, generation, expires_at, created_at)
  VALUES (p_next_token_sha256, v_fam.id, v_fam.account_id, v_tok.generation + 1, p_next_expires_at, v_now);

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'familyId', v_fam.id,
    'accountId', v_fam.account_id,
    'deviceId', v_fam.device_id,
    'generation', v_tok.generation + 1,
    'expiresAt', p_next_expires_at
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.rotate_refresh_token(bytea, bytea, timestamptz) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_identity.revoke_refresh_family(
  p_family_id uuid,
  p_reason text DEFAULT 'LOGOUT'
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_family_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE mf_identity.refresh_token_family
  SET revoked_at = pg_catalog.clock_timestamp(),
      revoked_reason = left(coalesce(nullif(pg_catalog.btrim(p_reason), ''), 'LOGOUT'), 128)
  WHERE id = p_family_id
    AND revoked_at IS NULL;

  RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION mf_identity.revoke_refresh_family(uuid, text) FROM PUBLIC;

-- ============================================================================
-- 3. Rate Limit Role + GUC Guard (remove hardcoded manfund_synthetic db name)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_governance.check_rate_limit(
  p_bucket text, p_subject_key text, p_limit integer, p_window_seconds integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_cutoff timestamptz := v_now - pg_catalog.make_interval(secs => greatest(1, p_window_seconds));
  v_count integer;
  v_oldest timestamptz;
  v_retry integer;
BEGIN
  IF session_user NOT IN ('mf_auth', 'mf_processor')
     OR pg_catalog.current_setting('manfund.rate_limit_disabled', true) = 'on' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_bucket || '::' || p_subject_key, 99016));
  DELETE FROM mf_governance.rate_limit_hit
    WHERE bucket = p_bucket AND subject_key = p_subject_key AND created_at < v_cutoff;
  SELECT count(*)::int, min(created_at) INTO v_count, v_oldest
    FROM mf_governance.rate_limit_hit
    WHERE bucket = p_bucket AND subject_key = p_subject_key AND created_at >= v_cutoff;
  IF v_count >= p_limit THEN
    v_retry := greatest(1, ceil(extract(epoch FROM ((v_oldest + pg_catalog.make_interval(secs => p_window_seconds)) - v_now)))::int);
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'retryAfterSeconds', v_retry, 'remaining', 0);
  END IF;
  INSERT INTO mf_governance.rate_limit_hit(bucket, subject_key, created_at) VALUES (p_bucket, p_subject_key, v_now);
  RETURN pg_catalog.jsonb_build_object('allowed', true, 'retryAfterSeconds', 0, 'remaining', greatest(0, p_limit - v_count - 1));
END $fn$;
REVOKE ALL ON FUNCTION mf_governance.check_rate_limit(text, text, integer, integer) FROM PUBLIC;

-- ============================================================================
-- 4. Periodic Tamper-Evident Audit Chain Anchor (#89)
-- ============================================================================

CREATE TABLE IF NOT EXISTS mf_platform.audit_anchor (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_seq bigint NOT NULL CHECK (first_seq >= 1),
  last_seq bigint NOT NULL CHECK (last_seq >= first_seq),
  event_count integer NOT NULL CHECK (event_count >= 1),
  tip_hash text NOT NULL CHECK (tip_hash ~ '^[0-9a-f]{64}$'),
  anchor_digest text NOT NULL CHECK (anchor_digest ~ '^[0-9a-f]{64}$'),
  anchored_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_audit_anchor_seq
  ON mf_platform.audit_anchor (last_seq DESC, anchored_at DESC);

REVOKE ALL ON TABLE mf_platform.audit_anchor FROM PUBLIC;
ALTER TABLE mf_platform.audit_anchor ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_platform.audit_anchor FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_anchor_read ON mf_platform.audit_anchor;
CREATE POLICY audit_anchor_read ON mf_platform.audit_anchor FOR SELECT
  USING (true);

CREATE OR REPLACE FUNCTION mf_platform.reject_audit_anchor_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  RAISE EXCEPTION 'audit_anchor is append-only' USING ERRCODE = '42501';
END $fn$;

DROP TRIGGER IF EXISTS trg_audit_anchor_immutable ON mf_platform.audit_anchor;
CREATE TRIGGER trg_audit_anchor_immutable
  BEFORE UPDATE OR DELETE ON mf_platform.audit_anchor
  FOR EACH ROW EXECUTE FUNCTION mf_platform.reject_audit_anchor_mutation();

CREATE OR REPLACE FUNCTION mf_platform.record_audit_anchor(
  p_first_seq bigint,
  p_last_seq bigint,
  p_event_count integer,
  p_tip_hash text,
  p_anchor_digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  v_row mf_platform.audit_anchor%ROWTYPE;
BEGIN
  IF session_user NOT IN ('mf_auth', 'mf_processor') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_first_seq IS NULL OR p_last_seq IS NULL OR p_first_seq < 1 OR p_last_seq < p_first_seq THEN
    RAISE EXCEPTION 'INVALID_AUDIT_SEQUENCE_RANGE' USING ERRCODE = '22023';
  END IF;
  IF p_event_count IS NULL OR p_event_count < 1 THEN
    RAISE EXCEPTION 'INVALID_AUDIT_EVENT_COUNT' USING ERRCODE = '22023';
  END IF;
  IF p_tip_hash IS NULL OR p_tip_hash !~ '^[0-9a-f]{64}$'
     OR p_anchor_digest IS NULL OR p_anchor_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_AUDIT_HASH' USING ERRCODE = '22023';
  END IF;

  INSERT INTO mf_platform.audit_anchor (first_seq, last_seq, event_count, tip_hash, anchor_digest)
  VALUES (p_first_seq, p_last_seq, p_event_count, p_tip_hash, p_anchor_digest)
  RETURNING * INTO v_row;

  RETURN pg_catalog.to_jsonb(v_row);
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.record_audit_anchor(bigint, bigint, integer, text, text) FROM PUBLIC;

INSERT INTO mf_meta.schema_version(version) VALUES (60) ON CONFLICT DO NOTHING;
COMMIT;
