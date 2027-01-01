import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const OWNER_A = '00000000-0000-4000-8000-0000000000a1';
const OWNER_B = '00000000-0000-4000-8000-0000000000b2';
const DRAFT_A = '10000000-0000-4000-8000-0000000000a1';
const DRAFT_B = '10000000-0000-4000-8000-0000000000b2';

test('0042_phase0_security_rls_sync enforces FORCE RLS and owner isolation on mf_identity.draft', async t => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  assert.equal(fixtureDb, 'manfund_synthetic');

  // Failure boundary while PG is live: default mf_auth role has NO table grant on mf_identity.draft
  await assert.rejects(
    () => db.authPool.query('SELECT id FROM mf_identity.draft'),
    /permission denied/i,
  );

  // Stop the live server so single-user superuser SQL can inspect catalogs & test forced RLS cleanly.
  db.stop();

  const metaCheck = db.sql(`
    SELECT c.relrowsecurity, c.relforcerowsecurity,
           EXISTS (SELECT 1 FROM mf_meta.schema_version WHERE version = 42) AS has_42,
           (SELECT max(version) FROM mf_meta.schema_version) AS max_ver,
           has_table_privilege('mf_auth', 'mf_identity.draft', 'SELECT') AS can_sel,
           has_table_privilege('mf_auth', 'mf_identity.draft', 'INSERT') AS can_ins,
           has_table_privilege('public', 'mf_identity.draft', 'SELECT') AS pub_sel
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'mf_identity' AND c.relname = 'draft';
  `);
  assert.match(metaCheck, /relrowsecurity = "t"/);
  assert.match(metaCheck, /relforcerowsecurity = "t"/);
  assert.match(metaCheck, /has_42 = "t"/);
  const maxVerMatch = metaCheck.match(/max_ver = "(\d+)"/);
  assert.ok(maxVerMatch && Number(maxVerMatch[1]) >= 42, `Expected max_ver >= 42, got: ${metaCheck}`);
  assert.match(metaCheck, /can_sel = "f"/);
  assert.match(metaCheck, /can_ins = "f"/);
  assert.match(metaCheck, /pub_sel = "f"/);

  // Seed two synthetic accounts and exercise RLS with a temporary non-superuser role
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized)
    VALUES ('${OWNER_A}', 'draft-a@example.invalid'), ('${OWNER_B}', 'draft-b@example.invalid');
    CREATE ROLE mf_draft_test NOLOGIN NOBYPASSRLS;
    GRANT USAGE ON SCHEMA mf_identity TO mf_draft_test;
    GRANT SELECT, INSERT, UPDATE, DELETE ON mf_identity.draft TO mf_draft_test;
  `);

  // 1. Unset manfund.account_id -> fail-closed (0 rows, INSERT rejected by RLS)
  const unsetCount = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    SELECT count(*) AS cnt FROM mf_identity.draft;
    COMMIT;
  `);
  assert.match(unsetCount, /cnt = "0"/);
  db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    INSERT INTO mf_identity.draft (id, owner_id, step, title, return_path)
    VALUES ('${DRAFT_A}', '${OWNER_A}', 'step1', 'Blocked', '/applications');
    COMMIT;
  `, { error: '42501' });

  // 2. Happy path: OWNER_A creates and reads own draft
  const ownDraft = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    SELECT set_config('manfund.account_id', '${OWNER_A}', true);
    INSERT INTO mf_identity.draft (id, owner_id, step, title, return_path)
    VALUES ('${DRAFT_A}', '${OWNER_A}', 'step1', 'Draft A', '/applications');
    SELECT count(*) AS cnt FROM mf_identity.draft WHERE id = '${DRAFT_A}';
    COMMIT;
  `);
  assert.match(ownDraft, /cnt = "1"/);

  // Failure path: open redirect return_path rejected by CHECK (23514)
  db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    SELECT set_config('manfund.account_id', '${OWNER_A}', true);
    INSERT INTO mf_identity.draft (id, owner_id, step, title, return_path)
    VALUES ('${DRAFT_B}', '${OWNER_A}', 'step1', 'Bad', '//evil.invalid/x');
    COMMIT;
  `, { error: '23514' });

  // 3. Authorization boundary: OWNER_B cannot see, update, delete, or spoof OWNER_A's draft
  const crossRead = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    SELECT set_config('manfund.account_id', '${OWNER_B}', true);
    SELECT count(*) AS cnt FROM mf_identity.draft;
    COMMIT;
  `);
  assert.match(crossRead, /cnt = "0"/);
  db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    SELECT set_config('manfund.account_id', '${OWNER_B}', true);
    INSERT INTO mf_identity.draft (id, owner_id, step, title, return_path)
    VALUES ('${DRAFT_B}', '${OWNER_A}', 'step1', 'Spoof', '/applications');
    COMMIT;
  `, { error: '42501' });

  // Ensure OWNER_A draft title was not mutated and remains intact
  db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    SELECT set_config('manfund.account_id', '${OWNER_B}', true);
    UPDATE mf_identity.draft SET title = 'Tampered' WHERE id = '${DRAFT_A}';
    DELETE FROM mf_identity.draft WHERE id = '${DRAFT_A}';
    COMMIT;
  `);
  const verifyUntouched = db.sql(`
    BEGIN;
    SET LOCAL ROLE mf_draft_test;
    SELECT set_config('manfund.account_id', '${OWNER_A}', true);
    SELECT title FROM mf_identity.draft WHERE id = '${DRAFT_A}';
    COMMIT;
  `);
  assert.match(verifyUntouched, /title = "Draft A"/);

  // Restart so lifecycle teardown closes cleanly without complaints
  db.start();
});
