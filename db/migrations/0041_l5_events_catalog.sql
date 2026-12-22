BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 40) THEN
    RAISE EXCEPTION 'Synthetic schema v40 required for Phase L5 events & licensed catalog gates';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_events;
REVOKE ALL ON SCHEMA mf_events FROM PUBLIC;

-- MF-061..MF-068: Free events & meetups ONLY (ticket_price_enabled = false, ADR-012!)
CREATE TABLE IF NOT EXISTS mf_events.community_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL REFERENCES mf_identity.account(id),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 140),
  description text NOT NULL DEFAULT '',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 5000),
  is_online boolean NOT NULL DEFAULT true,
  public_area text NOT NULL DEFAULT '',
  venue_private_until_rsvp text NOT NULL DEFAULT '',
  meeting_url text CHECK (
    meeting_url IS NULL
    OR meeting_url ~ '^https://(meet\.google\.com|teams\.microsoft\.com|([a-z0-9-]+\.)?zoom\.us)/[^@\s]+$'
  ),
  ticket_price_enabled boolean NOT NULL DEFAULT false CHECK (ticket_price_enabled = false),
  status text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_events.event_rsvp (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES mf_events.community_event(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  status text NOT NULL CHECK (status IN ('CONFIRMED', 'WAITLISTED', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, account_id)
);

-- MF-159: Saved search alerts
CREATE TABLE IF NOT EXISTS mf_events.saved_search_alert (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 80),
  query_text text NOT NULL,
  region text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-069..MF-077 / MF-099: License-gated external catalog & enterprise feature flags (ALL default DISABLED!)
CREATE TABLE IF NOT EXISTS mf_events.licensed_source_gate (
  source_key text PRIMARY KEY CHECK (source_key IN (
    'RELEASE_CALENDAR', 'TMDB_CATALOG', 'IMDB_DATA', 'BOOKMYSHOW_LINKOUT',
    'AUTHORIZED_TRAILERS', 'CRITIC_SUMMARIES', 'BOX_OFFICE_DATA', 'MASS_AUDITION_ENTERPRISE'
  )),
  enabled boolean NOT NULL DEFAULT false,
  entitlement_status text NOT NULL DEFAULT 'LICENSE_REQUIRED'
    CHECK (entitlement_status IN ('LICENSE_REQUIRED', 'DISABLED', 'APPROVED_ACTIVE')),
  hourly_rate_budget integer NOT NULL DEFAULT 0 CHECK (hourly_rate_budget >= 0),
  attribution_required boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_events.attribution_takedown (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_key text NOT NULL REFERENCES mf_events.licensed_source_gate(source_key),
  reporter_id uuid NOT NULL REFERENCES mf_identity.account(id),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 10),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'TAKEN_DOWN', 'CORRECTED', 'REJECTED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO mf_events.licensed_source_gate(source_key, enabled, entitlement_status, hourly_rate_budget) VALUES
  ('RELEASE_CALENDAR', false, 'LICENSE_REQUIRED', 0),
  ('TMDB_CATALOG', false, 'LICENSE_REQUIRED', 0),
  ('IMDB_DATA', false, 'LICENSE_REQUIRED', 0),
  ('BOOKMYSHOW_LINKOUT', false, 'LICENSE_REQUIRED', 0),
  ('AUTHORIZED_TRAILERS', false, 'LICENSE_REQUIRED', 0),
  ('CRITIC_SUMMARIES', false, 'LICENSE_REQUIRED', 0),
  ('BOX_OFFICE_DATA', false, 'LICENSE_REQUIRED', 0),
  ('MASS_AUDITION_ENTERPRISE', false, 'DISABLED', 0)
ON CONFLICT (source_key) DO NOTHING;

DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['community_event','event_rsvp','saved_search_alert','licensed_source_gate','attribution_takedown'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE mf_events.%I FROM PUBLIC', tbl);
    EXECUTE format('ALTER TABLE mf_events.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_events.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS event_read ON mf_events.community_event;
DROP POLICY IF EXISTS event_write ON mf_events.community_event;
CREATE POLICY event_read ON mf_events.community_event FOR SELECT
  USING (status = 'PUBLISHED' OR organizer_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY event_write ON mf_events.community_event FOR ALL
  USING (organizer_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (organizer_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS rsvp_rw ON mf_events.event_rsvp;
CREATE POLICY rsvp_rw ON mf_events.event_rsvp FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_events.community_event e WHERE e.id = event_rsvp.event_id AND e.organizer_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS alert_own ON mf_events.saved_search_alert;
CREATE POLICY alert_own ON mf_events.saved_search_alert FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS gate_read ON mf_events.licensed_source_gate;
CREATE POLICY gate_read ON mf_events.licensed_source_gate FOR SELECT USING (true);

DROP POLICY IF EXISTS takedown_rw ON mf_events.attribution_takedown;
CREATE POLICY takedown_rw ON mf_events.attribution_takedown FOR ALL
  USING (reporter_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (reporter_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- MF-062: Concurrency-safe RSVP capacity -> automatic WAITLIST
CREATE OR REPLACE FUNCTION mf_events.rsvp_event(p_bearer bytea, p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
  actor uuid;
  ev mf_events.community_event%ROWTYPE;
  confirmed_count integer;
  next_status text;
  rec_id uuid;
BEGIN
  IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_auth' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  actor := mf_engagements.require_active_actor(p_bearer);
  PERFORM pg_advisory_xact_lock(hashtextextended(p_event_id::text, 95001));
  SELECT * INTO ev FROM mf_events.community_event WHERE id = p_event_id AND status = 'PUBLISHED';
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_FOUND'; END IF;
  SELECT count(*)::int INTO confirmed_count FROM mf_events.event_rsvp WHERE event_id = p_event_id AND status = 'CONFIRMED';
  next_status := CASE WHEN confirmed_count < ev.capacity THEN 'CONFIRMED' ELSE 'WAITLISTED' END;
  INSERT INTO mf_events.event_rsvp(event_id, account_id, status) VALUES (p_event_id, actor, next_status)
  ON CONFLICT (event_id, account_id) DO UPDATE SET status = EXCLUDED.status
  RETURNING id INTO rec_id;
  RETURN jsonb_build_object(
    'id', rec_id, 'eventId', p_event_id, 'status', next_status,
    'meetingUrl', CASE WHEN next_status = 'CONFIRMED' THEN ev.meeting_url ELSE NULL END,
    'venueDetails', CASE WHEN next_status = 'CONFIRMED' THEN ev.venue_private_until_rsvp ELSE NULL END
  );
END $fn$;
REVOKE ALL ON FUNCTION mf_events.rsvp_event(bytea, uuid) FROM PUBLIC;

-- Privacy-safe public event view (hides exact venue & meeting URL until confirmed RSVP!)
CREATE OR REPLACE VIEW mf_events.public_events WITH (security_barrier = true) AS
SELECT id, title, description, starts_at, ends_at, capacity, is_online, public_area, status
FROM mf_events.community_event
WHERE status = 'PUBLISHED';
REVOKE ALL ON mf_events.public_events FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_events TO mf_auth;
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      mf_events.community_event, mf_events.event_rsvp, mf_events.saved_search_alert, mf_events.attribution_takedown
    TO mf_auth;
    GRANT SELECT ON mf_events.licensed_source_gate, mf_events.public_events TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_events.rsvp_event(bytea, uuid) TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (41) ON CONFLICT (version) DO NOTHING;
COMMIT;
