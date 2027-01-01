BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 52) THEN
    RAISE EXCEPTION 'Synthetic schema v52 required for 0053 sandbox gated features';
  END IF;
END
$guard$;

-- Local portfolio-safe sandbox schema for gated features.
-- Production tables and CHECK (... = false) guards remain strictly CLOSED.
CREATE SCHEMA IF NOT EXISTS mf_sandbox;
REVOKE ALL ON SCHEMA mf_sandbox FROM PUBLIC;

-- 1. ADR-012 Mock Escrow & Hold Ledger (NO REAL MONEY)
CREATE TABLE IF NOT EXISTS mf_sandbox.adr012_escrow_hold (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  counterparty_label text NOT NULL CHECK (char_length(btrim(counterparty_label)) BETWEEN 2 AND 80),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR', 'USD')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 1000000000),
  status text NOT NULL DEFAULT 'HELD' CHECK (status IN ('HELD', 'RELEASED', 'REFUNDED')),
  notes text NOT NULL DEFAULT '',
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 2. ADR-012 Mock Ticketing Checkout
CREATE TABLE IF NOT EXISTS mf_sandbox.adr012_ticket_order (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  event_title text NOT NULL CHECK (char_length(btrim(event_title)) BETWEEN 3 AND 120),
  tier_name text NOT NULL DEFAULT 'General' CHECK (char_length(btrim(tier_name)) BETWEEN 2 AND 60),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 20),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0 AND unit_price_minor <= 50000000),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR', 'USD')),
  ticket_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'REFUNDED')),
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 3. ADR-012 Mock Vendor Payout & GST Invoice
CREATE TABLE IF NOT EXISTS mf_sandbox.adr012_invoice_payout (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  invoice_number text NOT NULL UNIQUE,
  vendor_name text NOT NULL CHECK (char_length(btrim(vendor_name)) BETWEEN 2 AND 100),
  description text NOT NULL DEFAULT '',
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor > 0 AND subtotal_minor <= 1000000000),
  gst_rate_pct numeric(5,2) NOT NULL DEFAULT 18.00 CHECK (gst_rate_pct >= 0 AND gst_rate_pct <= 28),
  total_minor bigint NOT NULL CHECK (total_minor >= subtotal_minor),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR', 'USD')),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PAID_MOCK', 'VOID')),
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 4. ADR-012 Mock Sponsor / Patron Campaign
CREATE TABLE IF NOT EXISTS mf_sandbox.adr012_sponsor_campaign (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  sponsor_name text NOT NULL CHECK (char_length(btrim(sponsor_name)) BETWEEN 2 AND 100),
  campaign_title text NOT NULL CHECK (char_length(btrim(campaign_title)) BETWEEN 3 AND 120),
  budget_minor bigint NOT NULL CHECK (budget_minor > 0 AND budget_minor <= 1000000000),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR', 'USD')),
  status text NOT NULL DEFAULT 'ACTIVE_MOCK' CHECK (status IN ('ACTIVE_MOCK', 'PAUSED', 'ENDED')),
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 5. ADR-012 Mock Investment Recoupment Waterfall
CREATE TABLE IF NOT EXISTS mf_sandbox.adr012_investment_waterfall (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  project_title text NOT NULL CHECK (char_length(btrim(project_title)) BETWEEN 3 AND 120),
  investor_label text NOT NULL CHECK (char_length(btrim(investor_label)) BETWEEN 2 AND 80),
  principal_minor bigint NOT NULL CHECK (principal_minor > 0 AND principal_minor <= 1000000000),
  preferred_return_pct numeric(5,2) NOT NULL DEFAULT 15.00 CHECK (preferred_return_pct >= 0 AND preferred_return_pct <= 100),
  projected_revenue_minor bigint NOT NULL DEFAULT 0 CHECK (projected_revenue_minor >= 0 AND projected_revenue_minor <= 10000000000),
  eligibility_status text NOT NULL DEFAULT 'MOCK_CHECKLIST_PENDING'
    CHECK (eligibility_status IN ('MOCK_CHECKLIST_PENDING', 'MOCK_ELIGIBLE', 'MOCK_DECLINED')),
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 6. ADR-019 QR Check-In & Opt-In Mock Biometric Attendance (ZERO real biometric bytes)
CREATE TABLE IF NOT EXISTS mf_sandbox.adr019_attendance_session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  production_title text NOT NULL CHECK (char_length(btrim(production_title)) BETWEEN 2 AND 120),
  attendee_label text NOT NULL CHECK (char_length(btrim(attendee_label)) BETWEEN 2 AND 80),
  check_in_method text NOT NULL CHECK (check_in_method IN ('QR_TOKEN', 'MOCK_BIOMETRIC_TOKEN')),
  qr_token text NOT NULL UNIQUE,
  mock_biometric_sha256 text CHECK (mock_biometric_sha256 IS NULL OR mock_biometric_sha256 ~ '^[a-f0-9]{64}$'),
  biometric_opt_in boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CHECKED_IN', 'CHECKED_OUT')),
  checked_in_at timestamptz,
  checked_out_at timestamptz,
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 7. ADR-020 Bounded Video Preview & Mock HLS Transcode Job
CREATE TABLE IF NOT EXISTS mf_sandbox.adr020_video_preview (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  duration_seconds integer NOT NULL CHECK (duration_seconds BETWEEN 1 AND 180),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 104857600),
  resolution text NOT NULL DEFAULT '720p' CHECK (resolution IN ('360p', '480p', '720p', '1080p')),
  transcode_status text NOT NULL DEFAULT 'QUEUED' CHECK (transcode_status IN ('QUEUED', 'TRANSCODING', 'READY', 'FAILED')),
  hls_manifest text NOT NULL DEFAULT '',
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 8. Federation Simulator (ActivityPub outbox/inbox + R06 Tombstone withdrawal)
CREATE TABLE IF NOT EXISTS mf_sandbox.federation_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  direction text NOT NULL CHECK (direction IN ('OUTBOX', 'INBOX')),
  activity_type text NOT NULL CHECK (activity_type IN ('Create', 'Note', 'Announce', 'Delete', 'Tombstone')),
  object_uri text NOT NULL,
  summary text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 500),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  withdrawn_at timestamptz,
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_sandbox.federation_fasp_provider (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  provider_name text NOT NULL CHECK (char_length(btrim(provider_name)) BETWEEN 2 AND 80),
  base_url text NOT NULL CHECK (base_url ~ '^https://[a-z0-9.-]+(/.*)?$'),
  status text NOT NULL DEFAULT 'HEALTHY_MOCK' CHECK (status IN ('HEALTHY_MOCK', 'PAUSED', 'SYNCED_MOCK')),
  last_synced_at timestamptz,
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 9. MF-069..MF-077 / MF-099 Mock Licensed Catalog & Enterprise Auditions
CREATE TABLE IF NOT EXISTS mf_sandbox.catalog_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  source_key text NOT NULL CHECK (source_key IN (
    'RELEASE_CALENDAR', 'TMDB_CATALOG', 'IMDB_DATA', 'BOOKMYSHOW_LINKOUT',
    'AUTHORIZED_TRAILERS', 'CRITIC_SUMMARIES', 'BOX_OFFICE_DATA', 'MASS_AUDITION_ENTERPRISE'
  )),
  external_ref text NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 140),
  release_date date,
  attribution_text text NOT NULL CHECK (char_length(btrim(attribution_text)) >= 3),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'TAKEN_DOWN')),
  takedown_reason text NOT NULL DEFAULT '',
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (source_key, external_ref)
);

-- 10. B09 Sandbox Pilot Enrollment Control Panel (real pilot remains CLOSED)
CREATE TABLE IF NOT EXISTS mf_sandbox.pilot_enrollment_config (
  config_key text PRIMARY KEY CHECK (config_key = 'default'),
  enrollment_open boolean NOT NULL DEFAULT false,
  kill_switch_active boolean NOT NULL DEFAULT true,
  cohort_cap integer NOT NULL DEFAULT 100 CHECK (cohort_cap BETWEEN 1 AND 5000),
  status_note text NOT NULL DEFAULT 'Sandbox pilot enrollment simulation (live public intake remains CLOSED)',
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  updated_by uuid REFERENCES mf_identity.account(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO mf_sandbox.pilot_enrollment_config (config_key, enrollment_open, kill_switch_active, cohort_cap)
VALUES ('default', false, true, 100)
ON CONFLICT (config_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS mf_sandbox.pilot_enrollment_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  applicant_label text NOT NULL CHECK (char_length(btrim(applicant_label)) BETWEEN 2 AND 80),
  craft_role text NOT NULL CHECK (char_length(btrim(craft_role)) BETWEEN 2 AND 60),
  city text NOT NULL DEFAULT 'Hyderabad' CHECK (char_length(btrim(city)) BETWEEN 2 AND 60),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'WAITLISTED', 'REJECTED')),
  decision_note text NOT NULL DEFAULT '',
  sandbox_only boolean NOT NULL DEFAULT true CHECK (sandbox_only = true),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Force RLS on every mf_sandbox table
DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'adr012_escrow_hold','adr012_ticket_order','adr012_invoice_payout',
    'adr012_sponsor_campaign','adr012_investment_waterfall',
    'adr019_attendance_session','adr020_video_preview',
    'federation_activity','federation_fasp_provider',
    'catalog_item','pilot_enrollment_config','pilot_enrollment_request'
  ] LOOP
    EXECUTE format('REVOKE ALL ON TABLE mf_sandbox.%I FROM PUBLIC', tbl);
    EXECUTE format('ALTER TABLE mf_sandbox.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_sandbox.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

-- Owner-scoped RLS policies for private per-user sandbox records
DO $policies$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'adr012_escrow_hold','adr012_ticket_order','adr012_invoice_payout',
    'adr012_sponsor_campaign','adr012_investment_waterfall',
    'adr019_attendance_session','adr020_video_preview',
    'federation_activity','federation_fasp_provider',
    'pilot_enrollment_request'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS sandbox_owner_rw ON mf_sandbox.%I', tbl);
    EXECUTE format(
      'CREATE POLICY sandbox_owner_rw ON mf_sandbox.%I FOR ALL USING (owner_id = nullif(current_setting(''manfund.account_id'', true), '''')::uuid) WITH CHECK (owner_id = nullif(current_setting(''manfund.account_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $policies$;

-- Catalog items: readable by any signed-in user when ACTIVE (or by owner even if TAKEN_DOWN); writable by owner
DROP POLICY IF EXISTS catalog_read ON mf_sandbox.catalog_item;
DROP POLICY IF EXISTS catalog_write ON mf_sandbox.catalog_item;
CREATE POLICY catalog_read ON mf_sandbox.catalog_item FOR SELECT
  USING (status = 'ACTIVE' OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY catalog_write ON mf_sandbox.catalog_item FOR ALL
  USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- Pilot enrollment config: readable & updatable by any authenticated synthetic session in sandbox
DROP POLICY IF EXISTS pilot_cfg_rw ON mf_sandbox.pilot_enrollment_config;
CREATE POLICY pilot_cfg_rw ON mf_sandbox.pilot_enrollment_config FOR ALL
  USING (nullif(current_setting('manfund.account_id', true), '') IS NOT NULL)
  WITH CHECK (nullif(current_setting('manfund.account_id', true), '') IS NOT NULL);

-- Explicit least-privilege SQL GRANTs inside migration
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_sandbox TO mf_auth;
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      mf_sandbox.adr012_escrow_hold,
      mf_sandbox.adr012_ticket_order,
      mf_sandbox.adr012_invoice_payout,
      mf_sandbox.adr012_sponsor_campaign,
      mf_sandbox.adr012_investment_waterfall,
      mf_sandbox.adr019_attendance_session,
      mf_sandbox.adr020_video_preview,
      mf_sandbox.federation_activity,
      mf_sandbox.federation_fasp_provider,
      mf_sandbox.catalog_item,
      mf_sandbox.pilot_enrollment_config,
      mf_sandbox.pilot_enrollment_request
    TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (53)
ON CONFLICT (version) DO NOTHING;

COMMIT;
