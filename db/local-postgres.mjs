import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { Pool } from 'pg';
import { createCluster, fixtureDb, read } from './disposable.mjs';

/** Creates a synthetic database only. The supplied cleanup registrar owns its lifetime. */
export async function localPostgres(lifecycle) {
  const { data, run, sql } = createCluster(lifecycle);
  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(read('migrations/0001_bootstrap.sql'));
  sql("SET manfund.fixture_mode = 'on';\n" + read('seeds/synthetic.sql'));
  sql('CREATE ROLE mf_probe LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE; REVOKE CREATE, TEMP ON DATABASE manfund_synthetic FROM PUBLIC;');
  writeFileSync(join(data, 'pg_hba.conf'), 'host manfund_synthetic mf_probe 127.0.0.1/32 trust\n');
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  if (port === 5432) throw new Error('Disposable fixture must not use port 5432');
  const start = () => run('pg_ctl', ['start', '-D', data, '-w', '-t', '15', '-l', join(data, 'test.log'),
    '-o', '-h 127.0.0.1 -p ' + port]);
  const stop = () => run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '15']);
  start();
  const pool = new Pool({
    host: '127.0.0.1', port, database: fixtureDb, user: 'mf_probe', ssl: false,
    password: () => { throw new Error('Unexpected authentication challenge'); },
    max: 1, connectionTimeoutMillis: 500,
  });
  return { pool, start, stop };
}
