BEGIN;
DO $guard$ BEGIN IF NOT EXISTS(SELECT FROM mf_meta.schema_version WHERE version=14) THEN RAISE EXCEPTION 'Migration 14 required'; END IF; END $guard$;
CREATE TABLE IF NOT EXISTS mf_profile.admin_capability(
 account_id uuid REFERENCES mf_identity.account(id), capability text CHECK(capability IN ('taxonomy','reels')),
 starts_at timestamptz NOT NULL, expires_at timestamptz NOT NULL CHECK(expires_at>starts_at), PRIMARY KEY(account_id,capability));
CREATE TABLE IF NOT EXISTS mf_profile.taxonomy_history(
 node_id text NOT NULL, revision integer NOT NULL, snapshot jsonb NOT NULL, PRIMARY KEY(node_id,revision));
INSERT INTO mf_profile.taxonomy_history SELECT id,revision,to_jsonb(t) FROM mf_profile.taxonomy_node t ON CONFLICT DO NOTHING;
ALTER TABLE mf_profile.profile_craft_detail ADD COLUMN IF NOT EXISTS catalogue_revision integer NOT NULL DEFAULT 1;
DROP POLICY IF EXISTS taxonomy_history_read ON mf_profile.taxonomy_history;
CREATE POLICY taxonomy_history_read ON mf_profile.taxonomy_history FOR SELECT USING(true);
CREATE OR REPLACE FUNCTION mf_profile.bind_catalogue_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $bind$
BEGIN SELECT revision INTO NEW.catalogue_revision FROM mf_profile.taxonomy_node WHERE id=NEW.craft_id; RETURN NEW; END $bind$;
DROP TRIGGER IF EXISTS bind_catalogue_revision ON mf_profile.profile_craft_detail;
CREATE TRIGGER bind_catalogue_revision BEFORE INSERT OR UPDATE OF attributes,public_fields ON mf_profile.profile_craft_detail FOR EACH ROW EXECUTE FUNCTION mf_profile.bind_catalogue_revision();
ALTER TABLE mf_profile.portfolio_item ADD COLUMN IF NOT EXISTS reel_url text;
ALTER TABLE mf_profile.portfolio_item DROP CONSTRAINT IF EXISTS approved_reel_provider;
ALTER TABLE mf_profile.portfolio_item ADD CONSTRAINT approved_reel_provider CHECK(reel_url IS NULL OR reel_url ~ '^https://(www[.]youtube[.]com/watch[?]v=[A-Za-z0-9_-]{11}|vimeo[.]com/[0-9]{1,12})$');
ALTER TABLE mf_profile.portfolio_item ADD COLUMN IF NOT EXISTS reference_status text NOT NULL DEFAULT 'PENDING' CHECK(reference_status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN'));
CREATE TABLE IF NOT EXISTS mf_profile.admin_event(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_id uuid NOT NULL,capability text NOT NULL,action text NOT NULL,target text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON mf_profile.admin_capability,mf_profile.taxonomy_history,mf_profile.admin_event FROM PUBLIC;
ALTER TABLE mf_profile.admin_capability ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.admin_capability FORCE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.taxonomy_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.taxonomy_history FORCE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.admin_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_profile.admin_event FORCE ROW LEVEL SECURITY;
CREATE OR REPLACE VIEW mf_profile.public_reel WITH(security_barrier=true) AS
 SELECT p.id,p.title,p.reel_url FROM mf_profile.portfolio_item p
 WHERE p.reel_url IS NOT NULL AND p.rights_declared AND p.preview_allowed AND p.reference_status='APPROVED'
 AND EXISTS(SELECT FROM mf_profile.public_card c WHERE c.account_id=p.account_id);
REVOKE ALL ON mf_profile.public_reel FROM PUBLIC;
CREATE OR REPLACE FUNCTION mf_profile.b04_admin(bearer bytea,cap text,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
DECLARE actor uuid; node mf_profile.taxonomy_node%ROWTYPE; successor mf_profile.taxonomy_node%ROWTYPE; item mf_profile.portfolio_item%ROWTYPE; action text:=payload->>'action';
BEGIN
 IF current_database()<>'manfund_synthetic' OR session_user<>'mf_auth' OR cap NOT IN ('taxonomy','reels') THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 SELECT s.account_id INTO actor FROM mf_identity.session s JOIN mf_identity.account a ON a.id=s.account_id
 JOIN mf_identity.external_identity e USING(account_id,issuer,subject,audience)
 JOIN mf_profile.admin_capability g ON g.account_id=s.account_id AND g.capability=cap
 WHERE s.token_sha256=bearer AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.epoch=a.revocation_epoch
 AND a.lifecycle_status='ACTIVE' AND e.subject_expires_at>clock_timestamp() AND g.starts_at<=clock_timestamp() AND g.expires_at>clock_timestamp()
 AND EXISTS(SELECT FROM mf_identity.mfa_assertion m WHERE m.session_id=s.id AND m.account_id=s.account_id
 AND m.issuer=s.issuer AND m.subject=s.subject AND m.audience=s.audience AND m.verified_at<=clock_timestamp()
 AND m.expires_at>clock_timestamp() AND m.amr && ARRAY['totp','mfa']) FOR UPDATE OF g;
 IF actor IS NULL THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF action='LIST' THEN
  IF cap='taxonomy' THEN RETURN jsonb_build_object('nodes',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM mf_profile.taxonomy_node t),'history',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY node_id,revision),'[]') FROM mf_profile.taxonomy_history h));
  ELSE RETURN jsonb_build_object('items',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY created_at),'[]') FROM (SELECT id,title,account_id,reel_url,reference_status,rights_declared,preview_allowed,created_at FROM mf_profile.portfolio_item WHERE reel_url IS NOT NULL) p)); END IF;
 END IF;
 IF cap='taxonomy' THEN
  SELECT * INTO node FROM mf_profile.taxonomy_node WHERE id=payload->>'id' FOR UPDATE;
  IF node.id IS NULL OR node.retired THEN RAISE EXCEPTION 'Unknown active node' USING ERRCODE='22023'; END IF;
  IF node.revision IS DISTINCT FROM (payload->>'expectedRevision')::integer THEN RAISE EXCEPTION 'Revision conflict' USING ERRCODE='40001'; END IF;
  IF action='EDIT' THEN
   IF nullif(btrim(payload->>'label'),'') IS NULL OR jsonb_typeof(payload->'localizedLabels') IS DISTINCT FROM 'object' OR jsonb_typeof(payload->'aliases') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid edit' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT FROM jsonb_each(payload->'localizedLabels') WHERE jsonb_typeof(value)<>'string') OR EXISTS(SELECT FROM jsonb_array_elements(payload->'aliases') WHERE jsonb_typeof(value)<>'string') THEN RAISE EXCEPTION 'Labels and aliases must be text' USING ERRCODE='22023'; END IF;
   IF payload ? 'department' AND NOT EXISTS(SELECT FROM mf_profile.taxonomy_node WHERE department=payload->>'department') THEN RAISE EXCEPTION 'Invalid department' USING ERRCODE='22023'; END IF;
   UPDATE mf_profile.taxonomy_node SET label=payload->>'label',department=coalesce(payload->>'department',department),localized_labels=payload->'localizedLabels',aliases=ARRAY(SELECT jsonb_array_elements_text(payload->'aliases')),revision=revision+1 WHERE id=node.id;
  ELSIF action='MERGE' THEN
   SELECT * INTO successor FROM mf_profile.taxonomy_node WHERE id=payload->>'successorId' FOR UPDATE;
   IF successor.id IS NULL OR successor.retired OR successor.id=node.id THEN RAISE EXCEPTION 'Invalid successor' USING ERRCODE='22023'; END IF;
   UPDATE mf_profile.taxonomy_node SET aliases=ARRAY(SELECT DISTINCT unnest(aliases || node.aliases || ARRAY[node.id,node.label])),revision=revision+1 WHERE id=successor.id;
   INSERT INTO mf_profile.taxonomy_history SELECT id,revision,to_jsonb(t) FROM mf_profile.taxonomy_node t WHERE id=successor.id;
   UPDATE mf_profile.taxonomy_node SET retired=true,successor_id=successor.id,revision=revision+1 WHERE id=node.id;
  ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
  INSERT INTO mf_profile.taxonomy_history SELECT id,revision,to_jsonb(t) FROM mf_profile.taxonomy_node t WHERE id=node.id;
 ELSE
  SELECT * INTO item FROM mf_profile.portfolio_item WHERE id=(payload->>'id')::uuid AND reel_url IS NOT NULL FOR UPDATE;
  IF item.id IS NULL OR item.account_id=actor THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  IF action IS NULL OR action NOT IN ('APPROVE','REJECT','WITHDRAW') OR (action='APPROVE' AND NOT item.rights_declared) THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
  UPDATE mf_profile.portfolio_item SET reference_status=CASE action WHEN 'APPROVE' THEN 'APPROVED' WHEN 'REJECT' THEN 'REJECTED' ELSE 'WITHDRAWN' END,preview_allowed=(action='APPROVE') WHERE id=item.id;
 END IF;
 INSERT INTO mf_profile.admin_event(actor_id,capability,action,target) VALUES(actor,cap,action,payload->>'id');
 RETURN jsonb_build_object('status','SAVED');
END $body$;
REVOKE ALL ON FUNCTION mf_profile.b04_admin(bytea,text,jsonb) FROM PUBLIC;
DO $grants$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='mf_auth') THEN
 GRANT EXECUTE ON FUNCTION mf_profile.b04_admin(bytea,text,jsonb) TO mf_auth;
 GRANT SELECT ON mf_profile.public_reel,mf_profile.taxonomy_history TO mf_auth;
 GRANT INSERT(reel_url) ON mf_profile.portfolio_item TO mf_auth;
END IF; END $grants$;
INSERT INTO mf_meta.schema_version(version) VALUES(15) ON CONFLICT DO NOTHING;
COMMIT;
