import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const ACCT_A = '00000000-0000-4000-8000-0000000001a1';
const ACCT_B = '00000000-0000-4000-8000-0000000001b2';

test('0043_s1_identity_rbac_abac enforces forced RLS, CIDR, PKCE S256, ADR-019, and guest bounds', async t => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  assert.equal(fixtureDb, 'manfund_synthetic');
  db.stop();

  const check = db.sql(`
    SELECT EXISTS(SELECT 1 FROM mf_meta.schema_version WHERE version = 43) AS has_v43,
           (SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity)
            FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE (n.nspname = 'mf_identity' AND c.relname IN (
              'webauthn_credential','passkey_challenge','pkce_exchange','session_switch_link',
              'rbac_scheme','user_group','user_group_member','abac_policy',
              'age_assurance_state','cidr_access_rule','guest_grant'))
               OR (n.nspname = 'mf_profile' AND c.relname IN (
              'property_group','property_field','property_value','verified_link','pinned_item'))) AS all_rls;
  `);
  assert.match(check, /has_v43 = "t"/);
  assert.match(check, /all_rls = "t"/);

  // Seed accounts and verify PKCE S256 SQL helper
  const verifier = 'v'.repeat(48);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const pkceRes = db.sql(`
    SELECT mf_identity.verify_pkce_s256('${verifier}', '${challenge}') AS ok_match,
           mf_identity.verify_pkce_s256('${'x'.repeat(48)}', '${challenge}') AS ok_wrong;
  `);
  assert.match(pkceRes, /ok_match = "t"/);
  assert.match(pkceRes, /ok_wrong = "f"/);

  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized) VALUES
      ('${ACCT_A}', 's1-a@example.invalid'), ('${ACCT_B}', 's1-b@example.invalid');
  `);

  // ADR-019 biometric_collected=true must fail CHECK (23514)
  db.sql(`
    INSERT INTO mf_identity.age_assurance_state (account_id, region_code, assurance_status, biometric_collected)
    VALUES ('${ACCT_A}', 'IN', 'ASSURED_ADULT', true);
  `, { error: '23514' });

  // Self-grant guest must fail CHECK (23514)
  db.sql(`
    INSERT INTO mf_identity.guest_grant (account_id, scope_type, scope_id, granted_by, expires_at)
    VALUES ('${ACCT_A}', 'channel', gen_random_uuid(), '${ACCT_A}', clock_timestamp() + interval '1 day');
  `, { error: '23514' });

  // Over-30-day guest must fail CHECK (23514)
  db.sql(`
    INSERT INTO mf_identity.guest_grant (account_id, scope_type, scope_id, granted_by, expires_at)
    VALUES ('${ACCT_B}', 'channel', gen_random_uuid(), '${ACCT_A}', clock_timestamp() + interval '45 days');
  `, { error: '23514' });

  // Happy path: CIDR ALLOW/BLOCK evaluation
  db.sql(`
    INSERT INTO mf_identity.cidr_access_rule (cidr_block, action, scope, created_by) VALUES
      ('10.0.0.0/8', 'ALLOW', 'admin', '${ACCT_A}'),
      ('10.1.2.3/32', 'BLOCK', 'admin', '${ACCT_A}');
  `);
  const cidrCheck = db.sql(`
    SELECT mf_identity.is_ip_allowed('10.0.0.5'::inet, 'admin') AS ok_allow,
           mf_identity.is_ip_allowed('10.1.2.3'::inet, 'admin') AS ok_block,
           mf_identity.is_ip_allowed('192.0.2.1'::inet, 'admin') AS ok_outside;
  `);
  assert.match(cidrCheck, /ok_allow = "t"/);
  assert.match(cidrCheck, /ok_block = "f"/);
  assert.match(cidrCheck, /ok_outside = "f"/);

  // Authorization boundary: cross-account verified_link isolation under NOBYPASSRLS
  db.sql(`
    CREATE ROLE mf_s1_test NOLOGIN NOBYPASSRLS;
    GRANT USAGE ON SCHEMA mf_profile TO mf_s1_test;
    GRANT SELECT, INSERT ON mf_profile.verified_link TO mf_s1_test;
    BEGIN;
    SET LOCAL ROLE mf_s1_test;
    SELECT set_config('manfund.account_id', '${ACCT_A}', true);
    INSERT INTO mf_profile.verified_link (account_id, url) VALUES ('${ACCT_A}', 'https://creator.example/a');
    COMMIT;
  `);
  const cross = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_s1_test;
    SELECT set_config('manfund.account_id', '${ACCT_B}', true);
    SELECT count(*) AS cnt FROM mf_profile.verified_link;
    COMMIT;
  `);
  assert.match(cross, /cnt = "0"/);

  // Default RBAC schemes seeded
  const schemes = db.sql(`SELECT count(*) AS cnt FROM mf_identity.rbac_scheme;`);
  assert.match(schemes, /cnt = "4"/);

  db.start();
});
