import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, fixtureDb, read } from './disposable.mjs';

test('0003_b03_identity migration replays idempotently and enforces MF-001 uniqueness and challenge bindings', t => {
  const m1 = read('migrations/0001_bootstrap.sql');
  const m2 = read('migrations/0002_b02_platform.sql');
  const m3 = read('migrations/0003_b03_identity.sql');
  const { sql } = createCluster(t);
  const verify = expr => assert.match(sql('SELECT (' + expr + ') AS ok;'), /ok = "t"/);

  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(m1);
  // Premature v3 fails closed without v2
  sql(m3, { error: 'P0001' });

  sql(m2);
  sql(m3);
  sql(m3);
  verify('(SELECT count(*) = 3 AND max(version) = 3 FROM mf_meta.schema_version)');

  // Restricted runtime role (least privilege)
  sql('CREATE ROLE mf_id_app NOLOGIN;');
  sql('GRANT USAGE ON SCHEMA mf_identity TO mf_id_app;');
  sql('GRANT SELECT, INSERT, UPDATE ON mf_identity.account, mf_identity.external_identity, mf_identity.session, mf_identity.email_challenge TO mf_id_app;');

  // Unnormalized email rejected by CHECK constraint
  sql("SET ROLE mf_id_app; INSERT INTO mf_identity.account (id, email_normalized) VALUES ('10000000-0000-4000-8000-000000000001', 'Alice@Example.INVALID');", { error: '23514' });

  // Valid normalized account + external_identity binding
  sql("SET ROLE mf_id_app; INSERT INTO mf_identity.account (id, email_normalized) VALUES ('10000000-0000-4000-8000-000000000001', 'alice@example.invalid');");
  sql("SET ROLE mf_id_app; INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES ('https://idp.synthetic.invalid', 'sub-1', '10000000-0000-4000-8000-000000000001', 'manfund-web', CURRENT_TIMESTAMP + interval '1 hour');");
  // Duplicate (issuer, subject) rejected
  sql("SET ROLE mf_id_app; INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES ('https://idp.synthetic.invalid', 'sub-1', '10000000-0000-4000-8000-000000000001', 'manfund-web', CURRENT_TIMESTAMP + interval '1 hour');", { error: '23505' });

  // Single-use challenge token digest uniqueness
  sql("SET ROLE mf_id_app; INSERT INTO mf_identity.email_challenge (id, account_id, email_normalized, token_sha256, expires_at) VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'alice@example.invalid', decode('aa01','hex'), CURRENT_TIMESTAMP + interval '15 minutes');");
  sql("SET ROLE mf_id_app; INSERT INTO mf_identity.email_challenge (id, account_id, email_normalized, token_sha256, expires_at) VALUES ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'alice@example.invalid', decode('aa01','hex'), CURRENT_TIMESTAMP + interval '15 minutes');", { error: '23505' });

  verify("(SELECT email_verified_at IS NULL AND phone_verified_at IS NULL FROM mf_identity.account WHERE id = '10000000-0000-4000-8000-000000000001')");
  assert.equal(fixtureDb, 'manfund_synthetic');
});
