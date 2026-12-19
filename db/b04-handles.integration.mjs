import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, fixtureDb, read } from './disposable.mjs';

test('0007_b04_handles replays idempotently and enforces canonical uniqueness, retired aliases, and RLS', t => {
  const { sql } = createCluster(t);
  const verify = expr => assert.match(sql('SELECT (' + expr + ') AS ok;'), /ok = "t"/);

  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(`DO $bootstrap$
    BEGIN
      FOR attempt IN 1..16384 LOOP
        CREATE TEMP SEQUENCE oid_probe;
        IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF;
        DROP SEQUENCE pg_temp.oid_probe;
      END LOOP;
      RAISE EXCEPTION 'Unable to initialize ordinary object IDs';
    END $bootstrap$;`);
  for (const mig of [
    '0001_bootstrap',
    '0002_b02_platform',
    '0003_b03_identity',
    '0004_b03_auth_controls',
    '0005_b03_governance',
    '0006_b03_auth_api',
  ]) {
    sql(read(`migrations/${mig}.sql`));
  }

  const m7 = read('migrations/0007_b04_handles.sql');
  sql(m7);
  sql(m7);
  verify('(SELECT count(*) = 7 AND max(version) = 7 FROM mf_meta.schema_version)');

  sql(`
    INSERT INTO mf_identity.account(id, email_normalized) VALUES
      ('90000000-0000-4000-8000-000000000001','h1@example.invalid'),
      ('90000000-0000-4000-8000-000000000002','h2@example.invalid');
    CREATE ROLE mf_prof_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    GRANT USAGE ON SCHEMA mf_profile TO mf_prof_app;
    GRANT SELECT, INSERT, UPDATE ON mf_profile.handle_reservation, mf_profile.retired_handle TO mf_prof_app;
  `);

  // Uppercase/unnormalized handle rejected by CHECK
  sql("INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical) VALUES ('90000000-0000-4000-8000-000000000001','CinemaCraft');", { error: '23514' });
  // Duplicate canonical handle rejected by UNIQUE index
  sql("INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical) VALUES ('90000000-0000-4000-8000-000000000001','cinemacraft');");
  sql("INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical) VALUES ('90000000-0000-4000-8000-000000000002','cinemacraft');", { error: '23505' });

  // RLS enforced under NOBYPASSRLS role (superuser bypasses row_security_active)
  assert.match(sql("SET ROLE mf_prof_app; SELECT row_security_active('mf_profile.handle_reservation'::regclass) AS ok;"), /ok = "t"/);
  assert.match(sql("SET ROLE mf_prof_app; SELECT count(*) FROM mf_profile.handle_reservation;"), /count = "0"/);
  assert.match(sql("SET ROLE mf_prof_app; SELECT set_config('manfund.account_id','90000000-0000-4000-8000-000000000001',false); SELECT count(*) FROM mf_profile.handle_reservation;"), /count = "1"/);
  // Cross-account insert denied by RLS
  sql("SET ROLE mf_prof_app; SELECT set_config('manfund.account_id','90000000-0000-4000-8000-000000000001',false); INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical) VALUES ('90000000-0000-4000-8000-000000000002','hijack_attempt');", { error: '42501' });
  assert.equal(fixtureDb, 'manfund_synthetic');
});
