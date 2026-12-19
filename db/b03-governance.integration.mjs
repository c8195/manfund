import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, fixtureDb, read } from './disposable.mjs';

test('0005_b03_governance replays idempotently and enforces MF-006..MF-163 constraints', t => {
  const m1 = read('migrations/0001_bootstrap.sql');
  const m2 = read('migrations/0002_b02_platform.sql');
  const m3 = read('migrations/0003_b03_identity.sql');
  const m4 = read('migrations/0004_b03_auth_controls.sql');
  const m5 = read('migrations/0005_b03_governance.sql');
  const { sql } = createCluster(t);
  const verify = expr => assert.match(sql('SELECT (' + expr + ') AS ok;'), /ok = "t"/);

  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(m1);
  sql(m2);
  sql(m3);
  // Premature v5 fails closed without v4
  sql(m5, { error: 'P0001' });

  sql(m4);
  sql(m5);
  sql(m5);
  verify('(SELECT count(*) = 5 AND max(version) = 5 FROM mf_meta.schema_version)');

  sql('CREATE ROLE mf_gov_app NOLOGIN;');
  sql('GRANT USAGE ON SCHEMA mf_identity TO mf_gov_app;');
  sql('GRANT SELECT, INSERT, UPDATE ON mf_identity.account, mf_identity.draft, mf_identity.security_event, mf_identity.consent_event, mf_identity.review_case TO mf_gov_app;');
  sql('GRANT USAGE, SELECT ON SEQUENCE mf_identity.security_event_seq_seq TO mf_gov_app;');

  sql("SET ROLE mf_gov_app; INSERT INTO mf_identity.account (id, email_normalized) VALUES ('70000000-0000-4000-8000-000000000001', 'gov@example.invalid');");
  // MF-014 invalid lifecycle rejected
  sql("SET ROLE mf_gov_app; UPDATE mf_identity.account SET lifecycle_status = 'UNKNOWN' WHERE id = '70000000-0000-4000-8000-000000000001';", { error: '23514' });
  // MF-007 protocol-relative open redirect rejected by DB CHECK
  sql("SET ROLE mf_gov_app; INSERT INTO mf_identity.draft (id, owner_id, step, title, return_path) VALUES ('71000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', 'step1', 'Role', '//evil.invalid/x');", { error: '23514' });
  sql("SET ROLE mf_gov_app; INSERT INTO mf_identity.draft (id, owner_id, step, title, return_path) VALUES ('71000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', 'step1', 'Role', '/applications/resume');");
  // MF-009, MF-010, MF-163 inserts succeed
  sql("SET ROLE mf_gov_app; INSERT INTO mf_identity.security_event (account_id, event_type, summary) VALUES ('70000000-0000-4000-8000-000000000001', 'factor.linked', 'TOTP linked');");
  sql("SET ROLE mf_gov_app; INSERT INTO mf_identity.consent_event (id, account_id, purpose, notice_version, granted) VALUES ('72000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', 'marketing', '2026-12-v1', false);");
  sql("SET ROLE mf_gov_app; INSERT INTO mf_identity.review_case (id, sensitivity, subject_id, trace_id) VALUES ('case_gov_1', 'HIGH', '70000000-0000-4000-8000-000000000001', 'tr_1');");
  assert.equal(fixtureDb, 'manfund_synthetic');
});
