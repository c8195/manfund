import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, fixtureDb, read } from './disposable.mjs';

test('0004_b03_auth_controls replays idempotently and enforces MF-002/003/004 constraints', t => {
  const m1 = read('migrations/0001_bootstrap.sql');
  const m2 = read('migrations/0002_b02_platform.sql');
  const m3 = read('migrations/0003_b03_identity.sql');
  const m4 = read('migrations/0004_b03_auth_controls.sql');
  const { sql } = createCluster(t);
  const verify = expr => assert.match(sql('SELECT (' + expr + ') AS ok;'), /ok = "t"/);

  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(m1);
  sql(m2);
  // Premature v4 fails closed without v3
  sql(m4, { error: 'P0001' });

  sql(m3);
  sql(m4);
  sql(m4);
  verify('(SELECT count(*) = 4 AND max(version) = 4 FROM mf_meta.schema_version)');

  sql('CREATE ROLE mf_auth_app NOLOGIN;');
  sql('GRANT USAGE ON SCHEMA mf_identity TO mf_auth_app;');
  sql('GRANT SELECT, INSERT, UPDATE ON mf_identity.account, mf_identity.external_identity, mf_identity.session, mf_identity.phone_challenge, mf_identity.mfa_assertion TO mf_auth_app;');

  // MF-002: two issuers with same display email linked to distinct accounts
  sql("SET ROLE mf_auth_app; INSERT INTO mf_identity.account (id, email_normalized) VALUES ('30000000-0000-4000-8000-000000000001', 'shared@example.invalid'), ('30000000-0000-4000-8000-000000000002', 'shared@example.invalid');");
  sql("SET ROLE mf_auth_app; INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES ('https://accounts.google.com', 'g-1', '30000000-0000-4000-8000-000000000001', 'web', CURRENT_TIMESTAMP + interval '1 hour'), ('https://idp.synthetic.invalid', 'k-1', '30000000-0000-4000-8000-000000000002', 'web', CURRENT_TIMESTAMP + interval '1 hour');");
  verify('(SELECT count(DISTINCT account_id) = 2 FROM mf_identity.external_identity)');

  // MF-003: purpose check & retry cap CHECK (<= 3)
  sql("SET ROLE mf_auth_app; INSERT INTO mf_identity.phone_challenge (id, account_id, phone_sha256, purpose, code_sha256, attempts, expires_at) VALUES ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'hash_a', 'REGISTRATION', decode('bb01','hex'), 3, CURRENT_TIMESTAMP + interval '5 minutes');");
  sql("SET ROLE mf_auth_app; UPDATE mf_identity.phone_challenge SET attempts = 4 WHERE id = '40000000-0000-4000-8000-000000000001';", { error: '23514' });
  sql("SET ROLE mf_auth_app; INSERT INTO mf_identity.phone_challenge (id, account_id, phone_sha256, purpose, code_sha256, attempts, expires_at) VALUES ('40000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', 'hash_a', 'OTHER', decode('bb02','hex'), 0, CURRENT_TIMESTAMP + interval '5 minutes');", { error: '23514' });

  // MF-004: session-bound MFA assertion requires valid session & non-empty amr
  sql("SET ROLE mf_auth_app; INSERT INTO mf_identity.session (id, account_id, issuer, subject, audience, expires_at) VALUES ('50000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'https://accounts.google.com', 'g-1', 'web', CURRENT_TIMESTAMP + interval '1 hour');");
  sql("SET ROLE mf_auth_app; INSERT INTO mf_identity.mfa_assertion (id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at) VALUES ('60000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'https://accounts.google.com', 'g-1', 'web', ARRAY['pwd','otp'], CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + interval '5 minutes');");
  sql("SET ROLE mf_auth_app; INSERT INTO mf_identity.mfa_assertion (id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at) VALUES ('60000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'https://accounts.google.com', 'g-1', 'web', ARRAY[]::text[], CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + interval '5 minutes');", { error: '23514' });

  assert.equal(fixtureDb, 'manfund_synthetic');
});
