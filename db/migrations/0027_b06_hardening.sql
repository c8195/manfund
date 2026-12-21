BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
    OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 26) THEN
    RAISE EXCEPTION 'Synthetic hiring schema v26 required';
  END IF;
END $guard$;

-- MF-087 / MF-088: Explicit bounded duration so overlapping interview ranges are rejected atomically.
ALTER TABLE mf_hiring.interview_round
  ADD COLUMN IF NOT EXISTS duration_minutes integer NOT NULL DEFAULT 30
  CHECK (duration_minutes BETWEEN 15 AND 180);

-- Race-safe overlap prevention without requiring extra contrib extensions (works on every PG 19 cluster).
CREATE OR REPLACE FUNCTION mf_hiring.guard_interview_overlap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  IF NEW.scheduled_at IS NOT NULL AND NEW.status IN ('PLANNED', 'SCHEDULED') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.coordinator_id::text, 88088));
    IF EXISTS (
      SELECT FROM mf_hiring.interview_round r
      WHERE r.coordinator_id = NEW.coordinator_id
        AND r.id <> NEW.id
        AND r.scheduled_at IS NOT NULL
        AND r.status IN ('PLANNED', 'SCHEDULED')
        AND tstzrange(r.scheduled_at, r.scheduled_at + make_interval(mins => r.duration_minutes), '[)')
         && tstzrange(NEW.scheduled_at, NEW.scheduled_at + make_interval(mins => NEW.duration_minutes), '[)')
    ) THEN
      RAISE EXCEPTION 'INTERVIEW_SLOT_CONFLICT' USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.guard_interview_overlap() FROM PUBLIC;

DROP TRIGGER IF EXISTS interview_overlap_guard ON mf_hiring.interview_round;
CREATE TRIGGER interview_overlap_guard
  BEFORE INSERT OR UPDATE OF scheduled_at, duration_minutes, coordinator_id, status
  ON mf_hiring.interview_round
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.guard_interview_overlap();

-- Append-only immutability on historical interview plan revisions (MF-087).
CREATE OR REPLACE FUNCTION mf_hiring.forbid_plan_revision_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_REVISION_LEDGER' USING ERRCODE = '42501';
END $fn$;
REVOKE ALL ON FUNCTION mf_hiring.forbid_plan_revision_mutation() FROM PUBLIC;

DROP TRIGGER IF EXISTS interview_plan_revision_immutable ON mf_hiring.interview_plan_revision;
CREATE TRIGGER interview_plan_revision_immutable
  BEFORE UPDATE OR DELETE ON mf_hiring.interview_plan_revision
  FOR EACH ROW EXECUTE FUNCTION mf_hiring.forbid_plan_revision_mutation();

INSERT INTO mf_meta.schema_version (version) VALUES (27)
ON CONFLICT (version) DO NOTHING;

COMMIT;
