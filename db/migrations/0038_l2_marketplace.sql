BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 37) THEN
    RAISE EXCEPTION 'Synthetic schema v37 required for Phase L2 marketplace';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_marketplace;
REVOKE ALL ON SCHEMA mf_marketplace FROM PUBLIC;

-- MF-101..MF-105 / MF-113..MF-118: Introductions-only resource marketplace (NO mandatory prices, NO checkout!)
CREATE TABLE IF NOT EXISTS mf_marketplace.resource_listing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  org_id uuid REFERENCES mf_orgs.org_profile(id),
  resource_type text NOT NULL CHECK (resource_type IN ('LOCATION', 'EQUIPMENT', 'VEHICLE', 'PROP', 'SERVICE')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 140),
  description text NOT NULL DEFAULT '',
  region text NOT NULL CHECK (char_length(btrim(region)) BETWEEN 2 AND 80),
  privacy_safe_area text NOT NULL DEFAULT '',
  portfolio_notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'REVIEW', 'PUBLISHED', 'CLOSED')),
  inventory_state text NOT NULL DEFAULT 'AVAILABLE' CHECK (inventory_state IN ('AVAILABLE', 'RESERVED', 'UNAVAILABLE')),
  off_platform_disclaimer text NOT NULL DEFAULT 'Introductions only. All commercial terms and payments occur off-platform between parties.',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-106 / MF-107: Tentative & confirmed time-window holds with concurrency-safe overlap guard
CREATE TABLE IF NOT EXISTS mf_marketplace.resource_hold (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES mf_marketplace.resource_listing(id) ON DELETE CASCADE,
  holder_id uuid NOT NULL REFERENCES mf_identity.account(id),
  hold_window tstzrange NOT NULL CHECK (NOT isempty(hold_window)),
  status text NOT NULL DEFAULT 'TENTATIVE' CHECK (status IN ('TENTATIVE', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
  expires_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-108..MF-111 / MF-116: Structured enquiry (NEVER reserves inventory!) + consent-gated contact reveal
CREATE TABLE IF NOT EXISTS mf_marketplace.resource_enquiry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES mf_marketplace.resource_listing(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES mf_identity.account(id),
  owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
  message text NOT NULL CHECK (char_length(btrim(message)) >= 10),
  is_in_kind_sponsorship boolean NOT NULL DEFAULT false,
  contact_consent_email boolean NOT NULL DEFAULT false,
  contact_consent_phone boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACCEPTED', 'REJECTED', 'CLOSED')),
  response_note text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (requester_id <> owner_id)
);

-- MF-112: Resource listing report & dispute queue
CREATE TABLE IF NOT EXISTS mf_marketplace.resource_dispute (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES mf_marketplace.resource_listing(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES mf_identity.account(id),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 10),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_listing_pub_region ON mf_marketplace.resource_listing(status, region, resource_type);
CREATE INDEX IF NOT EXISTS idx_hold_listing_active ON mf_marketplace.resource_hold(listing_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_enquiry_parties ON mf_marketplace.resource_enquiry(owner_id, requester_id, status);

-- Concurrency-safe hold overlap trigger (mirrors 0027 interview slot guard without requiring superuser btree_gist)
CREATE OR REPLACE FUNCTION mf_marketplace.guard_overlapping_holds()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF NEW.status IN ('TENTATIVE', 'CONFIRMED') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.listing_id::text, 94001));
    IF EXISTS (
      SELECT 1 FROM mf_marketplace.resource_hold h
      WHERE h.listing_id = NEW.listing_id
        AND h.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND h.status IN ('TENTATIVE', 'CONFIRMED')
        AND h.expires_at > clock_timestamp()
        AND h.hold_window && NEW.hold_window
    ) THEN
      RAISE EXCEPTION 'HOLD_WINDOW_CONFLICT' USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_marketplace.guard_overlapping_holds() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_overlapping_holds ON mf_marketplace.resource_hold;
CREATE TRIGGER trg_guard_overlapping_holds
  BEFORE INSERT OR UPDATE ON mf_marketplace.resource_hold
  FOR EACH ROW EXECUTE FUNCTION mf_marketplace.guard_overlapping_holds();

-- Force RLS on all marketplace tables
DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['resource_listing','resource_hold','resource_enquiry','resource_dispute'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE mf_marketplace.%I FROM PUBLIC', tbl);
    EXECUTE format('ALTER TABLE mf_marketplace.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_marketplace.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS listing_read ON mf_marketplace.resource_listing;
DROP POLICY IF EXISTS listing_write ON mf_marketplace.resource_listing;
CREATE POLICY listing_read ON mf_marketplace.resource_listing FOR SELECT
  USING (status = 'PUBLISHED' OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY listing_write ON mf_marketplace.resource_listing FOR ALL
  USING (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS hold_read ON mf_marketplace.resource_hold;
DROP POLICY IF EXISTS hold_insert ON mf_marketplace.resource_hold;
DROP POLICY IF EXISTS hold_update ON mf_marketplace.resource_hold;
CREATE POLICY hold_read ON mf_marketplace.resource_hold FOR SELECT
  USING (holder_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_marketplace.resource_listing l WHERE l.id = resource_hold.listing_id AND l.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid));
CREATE POLICY hold_insert ON mf_marketplace.resource_hold FOR INSERT
  WITH CHECK (holder_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY hold_update ON mf_marketplace.resource_hold FOR UPDATE
  USING (holder_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_marketplace.resource_listing l WHERE l.id = resource_hold.listing_id AND l.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (holder_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_marketplace.resource_listing l WHERE l.id = resource_hold.listing_id AND l.owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS enquiry_read ON mf_marketplace.resource_enquiry;
DROP POLICY IF EXISTS enquiry_insert ON mf_marketplace.resource_enquiry;
DROP POLICY IF EXISTS enquiry_update ON mf_marketplace.resource_enquiry;
CREATE POLICY enquiry_read ON mf_marketplace.resource_enquiry FOR SELECT
  USING (requester_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY enquiry_insert ON mf_marketplace.resource_enquiry FOR INSERT
  WITH CHECK (requester_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY enquiry_update ON mf_marketplace.resource_enquiry FOR UPDATE
  USING (requester_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (requester_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR owner_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS dispute_read ON mf_marketplace.resource_dispute;
DROP POLICY IF EXISTS dispute_insert ON mf_marketplace.resource_dispute;
CREATE POLICY dispute_read ON mf_marketplace.resource_dispute FOR SELECT
  USING (reporter_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY dispute_insert ON mf_marketplace.resource_dispute FOR INSERT
  WITH CHECK (reporter_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- Privacy-safe public marketplace view (NO owner email/phone, NO mandatory price, NO exact street address!)
CREATE OR REPLACE VIEW mf_marketplace.public_listings WITH (security_barrier = true) AS
SELECT id, resource_type, title, description, region, privacy_safe_area, inventory_state, off_platform_disclaimer, created_at
FROM mf_marketplace.resource_listing
WHERE status = 'PUBLISHED';
REVOKE ALL ON mf_marketplace.public_listings FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_marketplace TO mf_auth;
    GRANT SELECT, INSERT, UPDATE ON
      mf_marketplace.resource_listing, mf_marketplace.resource_hold,
      mf_marketplace.resource_enquiry, mf_marketplace.resource_dispute
    TO mf_auth;
    GRANT SELECT ON mf_marketplace.public_listings TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (38) ON CONFLICT (version) DO NOTHING;
COMMIT;
