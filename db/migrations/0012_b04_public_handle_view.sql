BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 11) THEN
    RAISE EXCEPTION 'Craft taxonomy migration v11 required';
  END IF;
END
$guard$;

-- Security-barrier view for public shareable profile URLs (/u/[handle]).
-- Returns strictly public fields for ACTIVE, adult-eligible, contact-verified,
-- unblocked accounts. Zero legal/private/contact fields exposed.
CREATE OR REPLACE VIEW mf_profile.public_card_by_handle WITH (security_barrier = true) AS
SELECT
  p.account_id,
  p.stage_name,
  p.pronouns,
  p.links,
  p.active_persona,
  t.department AS active_department,
  t.label AS active_persona_label,
  CASE WHEN p.bio_public THEN p.bio END AS bio,
  h.handle_canonical,
  (SELECT count(*)::int FROM mf_profile.portfolio_item i
    WHERE i.account_id = p.account_id
      AND i.rights_declared
      AND i.scan_status = 'CLEAN'
      AND i.preview_allowed) AS eligible
FROM mf_profile.handle_reservation h
JOIN mf_profile.person_profile p ON p.account_id = h.account_id
JOIN mf_identity.account a ON a.id = p.account_id
LEFT JOIN mf_profile.taxonomy_node t ON t.id = p.active_persona
WHERE a.lifecycle_status = 'ACTIVE'
  AND a.age_eligible
  AND a.email_verified_at IS NOT NULL
  AND a.phone_verified_at IS NOT NULL
  AND h.handle_canonical = lower(btrim(current_setting('manfund.public_handle', true)))
  AND NOT EXISTS (
    SELECT FROM mf_profile.safety_block b
    WHERE (b.blocker_id = p.account_id AND b.blocked_id::text = current_setting('manfund.account_id', true))
       OR (b.blocked_id = p.account_id AND b.blocker_id::text = current_setting('manfund.account_id', true))
  );
REVOKE ALL ON mf_profile.public_card_by_handle FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (12)
ON CONFLICT (version) DO NOTHING;

COMMIT;
