import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { localPostgres } from './local-postgres.mjs';

test('synthetic database dump restores schema, committed data and permissions into an independent cluster', async t => {
  const root = mkdtempSync(join(tmpdir(), 'manfund-restore-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = await localPostgres(t, { auth: true });
  const target = await localPostgres(t, { auth: true });
  t.after(() => source.pool.end());
  t.after(() => target.pool.end());
  // These fixtures expose only restricted loopback roles. Offline insertion remains
  // confined to the disposable source cluster and never opens an owner database.
  source.stop();
  source.sql("INSERT INTO mf_identity.account(id,email_normalized) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','restore@example.invalid');");
  source.start();
  const executable = name => join(process.env.PG_BIN || '', name);
  const sourceConfig = source.authPool.options;
  const targetConfig = target.authPool.options;
  // pg_dump needs a read-only bootstrap connection for all forced-RLS tables.
  // HBA changes are confined to the two fresh disposable clusters.
  const { appendFileSync } = await import('node:fs');
  // Read the directory from PostgreSQL's single-user fixture rather than accepting
  // an arbitrary database target from the environment.
  source.stop();
  const sourceDir = source.sql('SHOW data_directory;').match(/data_directory = "([^"]+)"/)[1];
  appendFileSync(join(sourceDir, 'pg_hba.conf'), 'host manfund_synthetic mf_bootstrap 127.0.0.1/32 trust\n');
  source.start();
  target.stop();
  const targetDir = target.sql('SHOW data_directory;').match(/data_directory = "([^"]+)"/)[1];
  appendFileSync(join(targetDir, 'pg_hba.conf'), 'host manfund_synthetic mf_bootstrap 127.0.0.1/32 trust\n');
  target.start();
  const dump = join(root, 'synthetic.dump');
  const args = config => ['-h', '127.0.0.1', '-p', String(config.port), '-U', 'mf_bootstrap', '-d', 'manfund_synthetic'];
  const rtoStart = Date.now();
  execFileSync(executable('pg_dump'), [...args(sourceConfig), '-Fc', '-f', dump], { timeout: 30000 });
  // PG19 declarative partitions (0061) fail `pg_restore --clean` on inherited child PKs;
  // restore into a freshly recreated empty database matching real disaster recovery.
  target.stop();
  target.sql('DROP DATABASE IF EXISTS manfund_synthetic;', { db: 'postgres' });
  target.sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  target.start();
  execFileSync(executable('pg_restore'), [...args(targetConfig), '--exit-on-error', dump], { timeout: 30000 });
  const rtoMs = Date.now() - rtoStart;
  target.stop();
  assert.match(target.sql("SELECT count(*)=1 AS ok FROM mf_identity.account WHERE email_normalized='restore@example.invalid';"), /ok = "t"/);
  assert.match(target.sql("SELECT max(version)>=34 AS ok FROM mf_meta.schema_version;"), /ok = "t"/);
  assert.match(target.sql("SELECT relrowsecurity AND relforcerowsecurity AS ok FROM pg_class WHERE oid='mf_hiring.application'::regclass;"), /ok = "t"/);
  assert.match(target.sql("SELECT NOT has_table_privilege('mf_auth','mf_hiring.application','DELETE') AS ok;"), /ok = "t"/);
  // AT-MF-172 / T12: Apply durable deletion tombstone after restore so erased account stays suspended & inaccessible!
  target.sql("INSERT INTO mf_governance.deletion_tombstone(subject_type,subject_id,reason) VALUES ('ACCOUNT','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Post-restore erasure check');");
  assert.match(target.sql('SELECT mf_governance.apply_deletion_tombstones()=1 AS ok;'), /ok = "t"/);
  assert.match(target.sql("SELECT lifecycle_status='TRUST_SUSPENDED' AS ok FROM mf_identity.account WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';"), /ok = "t"/);
  console.log(`PASS backup-restore+tombstone drill RTO=${rtoMs}ms`);
  target.start();
});
