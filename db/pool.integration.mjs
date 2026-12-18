import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { Pool } from 'pg';
import { startWithPostgres } from '../tools/health.mjs';
import { createCluster, fixtureDb, read } from './disposable.mjs';

async function disposableCluster(t) {
  const { data, run, sql } = createCluster(t);
  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(read('migrations/0001_bootstrap.sql'));
  sql("SET manfund.fixture_mode = 'on';\n" + read('seeds/synthetic.sql'));
  sql('CREATE ROLE mf_probe LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE; REVOKE CREATE, TEMP ON DATABASE manfund_synthetic FROM PUBLIC;');

  // Only the synthetic probe may connect. Never enable network bootstrap access.
  writeFileSync(join(data, 'pg_hba.conf'), 'host manfund_synthetic mf_probe 127.0.0.1/32 trust\n');
  const host = '127.0.0.1';
  const reservation = createServer().listen(0, host);
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  assert.notEqual(port, 5432);
  run('pg_ctl', ['start', '-D', data, '-w', '-t', '15', '-l', join(data, 'test.log'),
    '-o', '-h 127.0.0.1 -p ' + port]);
  return {
    host, port, database: fixtureDb, user: 'mf_probe', ssl: false,
    password: () => { throw new Error('Unexpected authentication challenge'); },
    max: 1, connectionTimeoutMillis: 500,
  };
}

test('real pool reuses a restricted connection and recovers after exhaustion', async t => {
  // The test runner isolates this file in its own process.
  for (const key of Object.keys(process.env)) {
    if (/^PG/i.test(key) && key !== 'PG_BIN') delete process.env[key];
  }
  const config = await disposableCluster(t);
  const denied = new Pool({ ...config, user: 'mf_bootstrap' });
  try {
    await assert.rejects(denied.query('SELECT 1'), { code: '28000' });
  } finally {
    await denied.end();
  }
  const pool = new Pool(config);
  const server = startWithPostgres(pool);
  const get = async route => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/health/' + route);
    return [response.status, await response.json()];
  };
  try {
    await once(server, 'listening');
    const live = [200, { status: 'live' }];
    const ready = [200, { status: 'ready' }];
    assert.deepEqual(await get('live'), live);
    assert.equal(pool.totalCount, 0);
    assert.deepEqual(await get('ready'), ready);
    assert.equal(pool.idleCount, 1);
    const first = await pool.connect();
    try {
      const result = await first.query('SELECT current_database() AS db, current_user AS role');
      assert.deepEqual(result.rows, [{ db: fixtureDb, role: 'mf_probe' }]);
      await assert.rejects(first.query('SELECT * FROM mf_fixture.sample'), { code: '42501' });
      await assert.rejects(first.query('DELETE FROM mf_meta.schema_version'), { code: '42501' });
      assert.deepEqual(await get('ready'), [503, { status: 'unavailable' }]);
      assert.deepEqual(await get('live'), live);
    } finally {
      first.release();
    }
    assert.deepEqual(await get('ready'), ready);
    const next = await pool.connect();
    try {
      assert.ok(Number.isInteger(first.processID));
      assert.equal(next.processID, first.processID);
    } finally {
      next.release();
    }
    assert.equal(pool.waitingCount, 0);
    assert.equal(pool.idleCount, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
  }
  assert.equal(pool.totalCount, 0);
});
