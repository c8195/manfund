import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000004a1';
const B = '00000000-0000-4000-8000-0000000004b2';
const C = '00000000-0000-4000-8000-0000000004c3';
const CH_PRIV = '40000000-0000-4000-8000-000000000001';
const EPHEM_ONLY = '41000000-0000-4000-8000-000000000001';
const ART = '42000000-0000-4000-8000-000000000001';
const ORG = '43000000-0000-4000-8000-000000000001';

test('M0 (0048_superset_grants_and_rls_fix) fixes grants, RLS policies, labeler cap, NULLS NOT DISTINCT, and R06 citation', async t => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  assert.equal(fixtureDb, 'manfund_synthetic');
  db.stop();

  const meta = db.sql(`
    SELECT EXISTS(SELECT 1 FROM mf_meta.schema_version WHERE version = 48) AS has_v48,
           has_table_privilege('mf_auth', 'mf_governance.custom_filter', 'UPDATE') AS cf_upd,
           has_function_privilege('mf_auth', 'mf_identity.is_ip_allowed(inet, text)', 'EXECUTE') AS ip_fn,
           has_function_privilege('mf_auth', 'mf_identity.verify_pkce_s256(text, text)', 'EXECUTE') AS pkce_fn,
           has_function_privilege('mf_auth', 'mf_events.attempt_catalog_ingest(text)', 'EXECUTE') AS ing_fn,
           (SELECT reason FROM mf_platform.federation_gate WHERE gate_key = 'activitypub_s2s') AS fed_reason;
  `);
  assert.match(meta, /has_v48 = "t"/);
  assert.match(meta, /cf_upd = "t"/);
  assert.match(meta, /ip_fn = "t"/);
  assert.match(meta, /pkce_fn = "t"/);
  assert.match(meta, /ing_fn = "t"/);
  assert.match(meta, /R06/);
  assert.doesNotMatch(meta, /ADR-010/);

  // Seed accounts
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized) VALUES
      ('${A}', 'm0-a@example.invalid'), ('${B}', 'm0-b@example.invalid'), ('${C}', 'm0-c@example.invalid');
    INSERT INTO mf_identity.passkey_challenge (account_id, purpose, challenge_sha256, rp_id, origin, expires_at)
      VALUES (NULL, 'assert', decode(repeat('11', 32), 'hex'), 'localhost', 'http://127.0.0.1:3000', clock_timestamp() + interval '5 minutes');
  `);

  // 1. NULL account_id passkey challenge must NOT be visible to authenticated users
  const nullChal = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_auth;
    SELECT set_config('manfund.account_id', '${A}', true);
    SELECT count(*) AS cnt FROM mf_identity.passkey_challenge;
    COMMIT;
  `);
  assert.match(nullChal, /cnt = "0"/);

  // 2. NULLS NOT DISTINCT prevents duplicate global slugs when project_id IS NULL
  db.sql(`
    INSERT INTO mf_community.workspace_channel (id, project_id, slug, display_name, channel_type, creator_id)
      VALUES ('${CH_PRIV}', NULL, 'global-unique', 'Private Room', 'private', '${A}');
  `);
  db.sql(`
    INSERT INTO mf_community.workspace_channel (project_id, slug, display_name, channel_type, creator_id)
      VALUES (NULL, 'global-unique', 'Dup Room', 'private', '${B}');
  `, { error: '23505' });

  // 3. Private channel owner CAN invite member B; outsider C cannot post
  db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_auth;
    SELECT set_config('manfund.account_id', '${A}', true);
    INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ('${CH_PRIV}', '${A}', 'owner');
    INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES ('${CH_PRIV}', '${B}', 'member');
    COMMIT;
  `);
  db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_auth;
    SELECT set_config('manfund.account_id', '${C}', true);
    INSERT INTO mf_community.channel_post (channel_id, author_id, body) VALUES ('${CH_PRIV}', '${C}', 'Blocked');
    COMMIT;
  `, { error: '42501' });

  // 4. burn_ephemeral_post burns posts with is_ephemeral = true (even if burn_on_read = false)
  db.sql(`
    INSERT INTO mf_community.channel_post (id, channel_id, author_id, body, is_ephemeral, burn_on_read)
      VALUES ('${EPHEM_ONLY}', '${CH_PRIV}', '${A}', 'Temp secret', true, false);
  `);
  const burned = db.sql(`SELECT mf_community.burn_ephemeral_post('${EPHEM_ONLY}', '${B}') AS ok;`);
  assert.match(burned, /ok = "t"/);

  // 5. Article author CAN see own invited coauthor row
  db.sql(`
    INSERT INTO mf_community.article (id, author_id, slug, title, body_markdown)
      VALUES ('${ART}', '${A}', 'coauth-test', 'Coauthor Article', '# Hi');
    INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
      VALUES ('${ART}', '${B}', 'INVITED');
  `);
  const coauthVis = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_auth;
    SELECT set_config('manfund.account_id', '${A}', true);
    SELECT count(*) AS cnt FROM mf_community.article_coauthor WHERE article_id = '${ART}';
    COMMIT;
  `);
  assert.match(coauthVis, /cnt = "1"/);

  // 6. Org owner CAN read unpublished org showcase draft; outsider sees 0
  db.sql(`
    INSERT INTO mf_orgs.org_profile (id, owner_id, org_type, display_name)
      VALUES ('${ORG}', '${A}', 'COMPANY_STUDIO', 'Test Studio');
    INSERT INTO mf_orgs.org_showcase_page (org_id, slug, title, published)
      VALUES ('${ORG}', 'draft-page', 'Draft Showcase', false);
  `);
  const orgDraftOwner = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_auth;
    SELECT set_config('manfund.account_id', '${A}', true);
    SELECT count(*) AS cnt FROM mf_orgs.org_showcase_page WHERE org_id = '${ORG}';
    COMMIT;
  `);
  const orgDraftOther = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_auth;
    SELECT set_config('manfund.account_id', '${C}', true);
    SELECT count(*) AS cnt FROM mf_orgs.org_showcase_page WHERE org_id = '${ORG}';
    COMMIT;
  `);
  assert.match(orgDraftOwner, /cnt = "1"/);
  assert.match(orgDraftOther, /cnt = "0"/);

  // 7. Max-20 labeler_subscription trigger rejects the 21st row
  const inserts = Array.from({ length: 20 }, (_, i) =>
    `('${A}', '50000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}', 'Labeler ${i + 1}')`,
  ).join(',');
  db.sql(`INSERT INTO mf_governance.labeler_subscription (account_id, labeler_id, labeler_name) VALUES ${inserts};`);
  db.sql(
    `INSERT INTO mf_governance.labeler_subscription (account_id, labeler_id, labeler_name) VALUES ('${A}', '50000000-0000-4000-8000-000000000021', 'Labeler 21');`,
    { error: '23514' },
  );

  db.start();
});
