import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = process.env.PG_BIN || '';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const fixtureDb = 'manfund_synthetic';

test('PostgreSQL bootstrap and synthetic boundary in a fresh standalone cluster', t => {
  const migration = read('migrations/0001_bootstrap.sql');
  const seed = read('seeds/synthetic.sql');
  const root = mkdtempSync(join(tmpdir(), 'manfund-pg-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const data = join(root, 'data');

  function run(program, args, input = '') {
    const options = {
      cwd: root, input, encoding: 'utf8', timeout: 30000,
      env: { ...process.env, LC_ALL: 'C', PGDATA: data },
    };
    let result = spawnSync(join(bin, program), args, options);
    if (process.platform === 'win32' && program === 'postgres' &&
        result.stderr?.includes('administrative permissions')) {
      const helper = fileURLToPath(new URL('standalone-windows.py', import.meta.url));
      result = spawnSync('python', ['-B', helper, join(bin, 'postgres.exe'), ...args], options);
    }
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    return result;
  }

  run('initdb', ['-D', data, '-U', 'mf_bootstrap', '--no-locale', '-E', 'UTF8',
    '--auth=reject', '--no-sync', '-c', 'listen_addresses=']);
  function sql(command, { db = fixtureDb, error } = {}) {
    // Single-user mode can exit zero after a SQL error. Check diagnostics too.
    const { stdout, stderr } = run('postgres',
      ['--single', '-j', '-D', data, '-c', 'log_error_verbosity=verbose', db],
      command.trim().replace(/\r?\n\s*\r?\n/g, '\n') + '\n\n');
    const errors = Array.from(stderr.matchAll(/(?:ERROR|FATAL|PANIC):\s+(\w+)/g), m => m[1]);
    assert.deepEqual(errors, error ? [error] : [], stderr);
    return stdout;
  }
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
