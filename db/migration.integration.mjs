import test from 'node:test';
import assert from 'node:assert/strict';
import { createCluster, fixtureDb, read } from './disposable.mjs';

test('PostgreSQL bootstrap and synthetic boundary in a fresh standalone cluster', t => {
  const migration = read('migrations/0001_bootstrap.sql');
  const seed = read('seeds/synthetic.sql');
  const { sql } = createCluster(t);
  function verify(expression, db = fixtureDb) {
    assert.match(sql('SELECT (' + expression + ') AS verified;', { db }), /verified = "t"/);
  }

  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  assert.match(sql('SELECT 1 AS ok;'), /ok = "1"/);
  sql('CREATE ROLE mf_untrusted NOLOGIN;');
  sql("SET manfund.fixture_mode = 'on';\n" + seed, { error: '42P01' });
  verify("to_regnamespace('mf_fixture') IS NULL");
  sql(migration, { db: 'postgres' });
  sql("SET manfund.fixture_mode = 'on';\n" + seed, { db: 'postgres', error: '42501' });
  verify("to_regnamespace('mf_fixture') IS NULL", 'postgres');

  // Force a statement failure before commit and check rollback in a new backend.
  sql(migration.replace('COMMIT;', 'SELECT 1/0; COMMIT;'), { error: '22012' });
  verify("to_regnamespace('mf_meta') IS NULL");
  sql(migration);
  sql(migration);
  verify('(SELECT count(*) = 1 AND min(version) = 1 FROM mf_meta.schema_version)');
  sql(seed, { error: '42501' });
  verify("to_regnamespace('mf_fixture') IS NULL");
  const enabled = "SET manfund.fixture_mode = 'on';\n" + seed;
  sql(enabled.replace('COMMIT;', 'SELECT 1/0; COMMIT;'), { error: '22012' });
  verify("to_regnamespace('mf_fixture') IS NULL");
  sql(enabled);
  sql(enabled);
  verify("(SELECT array_agg(label ORDER BY label) = ARRAY['synthetic-alpha','synthetic-beta'] FROM mf_fixture.sample)");
  sql("INSERT INTO mf_fixture.sample VALUES ('real');", { error: '23514' });
  sql('SET ROLE mf_untrusted; SELECT * FROM mf_fixture.sample;', { error: '42501' });
  sql('SET ROLE mf_untrusted; DELETE FROM mf_meta.schema_version;', { error: '42501' });
  sql('CREATE ROLE mf_reader NOLOGIN; GRANT USAGE ON SCHEMA mf_fixture TO mf_reader; GRANT SELECT ON mf_fixture.sample TO mf_reader;');
  assert.match(sql('SET ROLE mf_reader; SELECT count(*) AS samples FROM mf_fixture.sample;'), /samples = "2"/);
  sql('SET ROLE mf_reader; DELETE FROM mf_fixture.sample;', { error: '42501' });
  verify('(SELECT count(*) = 2 FROM mf_fixture.sample)');
});
