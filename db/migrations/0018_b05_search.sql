BEGIN;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 17) THEN
    RAISE EXCEPTION 'Assessments migration v17 required';
  END IF;
END
$guard$;

-- MF-158: Stored generated multilingual FTS column using 'simple' config (zero English stemming
-- loss on Telugu/Hindi/transliterations/film codes) + GIN index.
ALTER TABLE mf_opportunities.opportunity
  ADD COLUMN IF NOT EXISTS search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(craft_id, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(duties, '') || ' ' || coalesce(language, '') || ' ' || coalesce(region, '') || ' ' || coalesce(department, '')), 'B')
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_opportunity_search_gin
  ON mf_opportunities.opportunity USING gin (search_vector);

CREATE INDEX IF NOT EXISTS idx_opportunity_published_facets
  ON mf_opportunities.opportunity (status, craft_id, language, region, pay_status, published_at DESC, id DESC);

-- MF-156 / MF-157 / MF-158: Security-barrier search projection.
-- Strictly filters status, verified publisher, APPROVED evidence, ACTIVE owner, and safety blocks
-- BEFORE matching, ranking, snippets, facets, or total counts.
CREATE OR REPLACE VIEW mf_opportunities.public_search_opportunities WITH (security_barrier = true) AS
SELECT
  o.id,
  o.project_id,
  p.title AS project_title,
  p.format AS project_format,
  o.department,
  o.craft_id,
  t.label AS craft_label,
  t.aliases AS craft_aliases,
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
  o.published_at,
  o.search_vector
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
REVOKE ALL ON mf_opportunities.public_search_opportunities FROM PUBLIC;

INSERT INTO mf_meta.schema_version (version) VALUES (18)
ON CONFLICT (version) DO NOTHING;

COMMIT;
