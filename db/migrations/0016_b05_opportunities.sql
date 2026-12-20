BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 15) THEN
    RAISE EXCEPTION 'B04 taxonomy reels migration v15 required';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_opportunities;
REVOKE ALL ON SCHEMA mf_opportunities FROM PUBLIC;

-- MF-079 / MF-120: Projects across all 5 formats; NO Vault required to publish role calls.
CREATE TABLE IF NOT EXISTS mf_opportunities.project (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  format text NOT NULL CHECK (format IN ('film', 'music', 'short', 'reels', 'series')),
  region text NOT NULL CHECK (length(btrim(region)) BETWEEN 1 AND 100),
  primary_language text NOT NULL CHECK (length(btrim(primary_language)) BETWEEN 1 AND 40),
  summary text NOT NULL DEFAULT '',
  -- Verification columns are NEVER writable by ordinary runtime users.
  publisher_verified boolean NOT NULL DEFAULT false,
  photo_id_live_match boolean NOT NULL DEFAULT false,
  evidence_status text NOT NULL DEFAULT 'PENDING' CHECK (evidence_status IN ('PENDING', 'APPROVED', 'WITHDRAWN', 'REJECTED')),
  evidence_ref text NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_opportunities.project FROM PUBLIC;

-- MF-120: Episode hierarchy strictly enforced for format = 'series' only.
CREATE TABLE IF NOT EXISTS mf_opportunities.episode (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  episode_number integer NOT NULL CHECK (episode_number >= 1),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, episode_number)
);
REVOKE ALL ON TABLE mf_opportunities.episode FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_opportunities.enforce_episode_series_only()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fmt text;
BEGIN
  SELECT format INTO fmt FROM mf_opportunities.project WHERE id = NEW.project_id;
  IF fmt IS DISTINCT FROM 'series' THEN
    RAISE EXCEPTION 'EPISODES_SERIES_ONLY';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS episode_series_guard ON mf_opportunities.episode;
CREATE TRIGGER episode_series_guard
  BEFORE INSERT OR UPDATE ON mf_opportunities.episode
  FOR EACH ROW EXECUTE FUNCTION mf_opportunities.enforce_episode_series_only();

-- MF-080 / MF-081 / MF-082: Structured role calls with explicit pay/unpaid labels & version guard.
CREATE TABLE IF NOT EXISTS mf_opportunities.opportunity (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES mf_opportunities.project(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  department text NOT NULL,
  craft_id text NOT NULL REFERENCES mf_profile.taxonomy_node(id),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  duties text NOT NULL DEFAULT '',
  language text NOT NULL,
  region text NOT NULL,
  engagement_type text NOT NULL CHECK (engagement_type IN ('EMPLOYEE', 'CONTRACT', 'FREELANCE', 'INTERNSHIP', 'VOLUNTEER')),
  pay_status text NOT NULL CHECK (pay_status IN ('PAID', 'UNPAID')),
  currency text NULL CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  amount_min numeric(12, 2) NULL CHECK (amount_min IS NULL OR amount_min >= 0),
  amount_max numeric(12, 2) NULL CHECK (amount_max IS NULL OR amount_max >= 0),
  pay_basis text NULL CHECK (pay_basis IS NULL OR pay_basis IN ('HOUR', 'DAY', 'WEEK', 'MONTH', 'PROJECT')),
  compensation_period text NULL,
  expenses_note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'REVIEW', 'PUBLISHED', 'PAUSED', 'CLOSED')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  published_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (pay_status = 'UNPAID' OR (currency IS NOT NULL AND amount_min IS NOT NULL AND amount_max IS NOT NULL AND amount_min <= amount_max AND pay_basis IS NOT NULL)),
  CHECK (NOT (pay_status = 'PAID' AND engagement_type = 'INTERNSHIP' AND coalesce(btrim(compensation_period), '') = ''))
);
REVOKE ALL ON TABLE mf_opportunities.opportunity FROM PUBLIC;

-- Append-only material version snapshots (MF-080/081).
CREATE TABLE IF NOT EXISTS mf_opportunities.opportunity_version (
  id uuid PRIMARY KEY,
  opportunity_id uuid NOT NULL REFERENCES mf_opportunities.opportunity(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  version integer NOT NULL,
  status text NOT NULL,
  snapshot jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (opportunity_id, version)
);
REVOKE ALL ON TABLE mf_opportunities.opportunity_version FROM PUBLIC;

-- Minimal application draft table to enforce pause-blocks-submission with draft intact (AT-MF-080).
CREATE TABLE IF NOT EXISTS mf_opportunities.application_draft (
  id uuid PRIMARY KEY,
  opportunity_id uuid NOT NULL REFERENCES mf_opportunities.opportunity(id) ON DELETE CASCADE,
  applicant_id uuid NOT NULL REFERENCES mf_identity.account(id),
  cover_note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE mf_opportunities.application_draft FROM PUBLIC;

DO $policies$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['project', 'episode', 'opportunity', 'opportunity_version']
  LOOP
    EXECUTE format('ALTER TABLE mf_opportunities.%I ENABLE ROW LEVEL SECURITY', rel);
    EXECUTE format('ALTER TABLE mf_opportunities.%I FORCE ROW LEVEL SECURITY', rel);
    EXECUTE format('DROP POLICY IF EXISTS opp_owner ON mf_opportunities.%I', rel);
    EXECUTE format('CREATE POLICY opp_owner ON mf_opportunities.%I USING (owner_id = nullif(current_setting(''manfund.account_id'', true), '''')::uuid)', rel);
  END LOOP;
  ALTER TABLE mf_opportunities.application_draft ENABLE ROW LEVEL SECURITY;
  ALTER TABLE mf_opportunities.application_draft FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS draft_owner ON mf_opportunities.application_draft;
  CREATE POLICY draft_owner ON mf_opportunities.application_draft
    USING (applicant_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
END $policies$;

-- Public read-only security-barrier view for published calls on APPROVED-evidence active projects.
CREATE OR REPLACE VIEW mf_opportunities.published_role_calls WITH (security_barrier = true) AS
SELECT
  o.id,
  o.project_id,
  p.title AS project_title,
  p.format AS project_format,
  o.department,
  o.craft_id,
  t.label AS craft_label,
  o.title,
  o.duties,
  o.language,
  o.region,
  o.engagement_type,
  o.pay_status,
  o.currency,
  o.amount_min,
  o.amount_max,
  o.pay_basis,
  o.compensation_period,
  o.expenses_note,
  o.version,
  o.published_at,
  o.updated_at
FROM mf_opportunities.opportunity o
JOIN mf_opportunities.project p ON p.id = o.project_id
JOIN mf_identity.account a ON a.id = o.owner_id
JOIN mf_profile.taxonomy_node t ON t.id = o.craft_id
WHERE o.status = 'PUBLISHED'
  AND p.publisher_verified
  AND p.photo_id_live_match
  AND p.evidence_status = 'APPROVED'
  AND a.lifecycle_status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id = o.owner_id AND b.blocked_id::text = current_setting('manfund.account_id', true))
       OR (b.blocked_id = o.owner_id AND b.blocker_id::text = current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_opportunities.published_role_calls FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (16)
ON CONFLICT (version) DO NOTHING;

COMMIT;
