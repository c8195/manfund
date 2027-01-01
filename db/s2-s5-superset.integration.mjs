import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000002a1';
const B = '00000000-0000-4000-8000-0000000002b2';
const C = '00000000-0000-4000-8000-0000000002c3';
const CH = '20000000-0000-4000-8000-000000000001';
const EPHEMERAL = '21000000-0000-4000-8000-000000000001';
const MEDIA = '22000000-0000-4000-8000-000000000001';

test('Waves S2-S5 (0044-0047) enforce burn-on-read audit, ADR-012/018/020 invariants, federation OFF, and catalog gate', async t => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  assert.equal(fixtureDb, 'manfund_synthetic');
  db.stop();

  const ver = db.sql(`SELECT EXISTS(SELECT 1 FROM mf_meta.schema_version WHERE version = 47) AS has_v47;`);
  assert.match(ver, /has_v47 = "t"/);

  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized) VALUES
      ('${A}', 's2-a@example.invalid'), ('${B}', 's2-b@example.invalid'), ('${C}', 's2-c@example.invalid');
    INSERT INTO mf_community.workspace_channel (id, slug, display_name, channel_type, creator_id)
      VALUES ('${CH}', 'prod-room', 'Production Room', 'private', '${A}');
    INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES
      ('${CH}', '${A}', 'owner'), ('${CH}', '${B}', 'member');
    INSERT INTO mf_community.channel_post (id, channel_id, author_id, body, is_ephemeral, burn_on_read)
      VALUES ('${EPHEMERAL}', '${CH}', '${A}', 'Secret slate code', true, true);
  `);

  // Authz boundary: non-member C cannot burn ephemeral post
  db.sql(`SELECT mf_community.burn_ephemeral_post('${EPHEMERAL}', '${C}');`, { error: '42501' });

  // Happy path: member B burns ephemeral post -> body wiped & audit recorded
  const burned = db.sql(`SELECT mf_community.burn_ephemeral_post('${EPHEMERAL}', '${B}') AS ok;`);
  assert.match(burned, /ok = "t"/);
  const wiped = db.sql(`SELECT body, burned_at IS NOT NULL AS is_burned FROM mf_community.channel_post WHERE id = '${EPHEMERAL}';`);
  assert.match(wiped, /body = "\[BURNED\]"/);
  assert.match(wiped, /is_burned = "t"/);
  const auditCnt = db.sql(`SELECT count(*) AS cnt FROM mf_community.burn_audit_event WHERE post_id = '${EPHEMERAL}' AND action = 'BURNED';`);
  assert.match(auditCnt, /cnt = "1"/);

  // ADR-020: mass public video rejected by CHECK
  db.sql(`
    INSERT INTO mf_uploads.media_object (id, owner_id, bucket, object_key, original_sha256, scan_status, byte_size)
      VALUES ('${MEDIA}', '${A}', 'CLEARED', 'synthetic/test.png', repeat('a', 64), 'CLEARED', 1024);
  `);
  db.sql(`
    INSERT INTO mf_uploads.media_metadata (media_id, owner_id, is_public_mass_video) VALUES ('${MEDIA}', '${A}', true);
  `, { error: '23514' });

  // ADR-012: financial survey / monetized podcast rejected by CHECK
  db.sql(`
    INSERT INTO mf_community.survey_template (creator_id, title, questions_json, is_financial_offering)
      VALUES ('${A}', 'Bad Survey', '[]'::jsonb, true);
  `, { error: '23514' });
  db.sql(`
    INSERT INTO mf_events.podcast_show (owner_id, slug, title, feed_url, monetization_enabled)
      VALUES ('${A}', 'bad-pod', 'Bad Pod', 'https://example.invalid/rss.xml', true);
  `, { error: '23514' });

  // ADR-018: irreversible warning & self-warning rejected by CHECK
  db.sql(`
    INSERT INTO mf_governance.account_warning (account_id, issuer_id, severity, reason, reversible)
      VALUES ('${B}', '${A}', 'LIMITED', 'Trying irreversible ban', false);
  `, { error: '23514' });
  db.sql(`
    INSERT INTO mf_governance.account_warning (account_id, issuer_id, severity, reason)
      VALUES ('${A}', '${A}', 'LIMITED', 'Trying self warning');
  `, { error: '23514' });

  // Federation & FASP gates stay strictly OFF
  db.sql(`UPDATE mf_platform.federation_gate SET enabled = true WHERE gate_key = 'activitypub_s2s';`, { error: '23514' });
  const fedOff = db.sql(`SELECT bool_and(NOT enabled) AS all_off FROM mf_platform.federation_gate;`);
  assert.match(fedOff, /all_off = "t"/);

  // MF-076 catalog ingest fails closed with SKIPPED_LICENSE_DISABLED
  const ingest = db.sql(`SELECT mf_events.attempt_catalog_ingest('TMDB_CATALOG') AS status;`);
  assert.match(ingest, /status = "SKIPPED_LICENSE_DISABLED"/);

  db.start();
});
