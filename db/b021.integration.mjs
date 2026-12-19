import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('invalid API configuration fails before touching a database pool', async () => {
  let calls = 0;
  const pool = { connect() { calls++; }, end() { calls++; } };
  await assert.rejects(startApi({ port: -1, pool }), /Invalid API port/);
  assert.equal(calls, 0);
});

test('B02.1 web, Nest API and PostgreSQL succeed, fail safely and recover', async t => {
  const fixture = await localPostgres(t);
  const api = await startApi({ port: 0, pool: fixture.pool });
  t.after(() => api.close());
  const apiUrl = await api.getUrl();
  const get = path => fetch(apiUrl + '/api/v1/health/' + path);
  assert.deepEqual(await (await get('live')).json(), { status: 'live' });
  assert.equal((await get('ready')).status, 200);
  assert.equal(fixture.pool.idleCount, 1);
  await assert.rejects(fixture.pool.query('SELECT * FROM mf_fixture.sample'), { code: '42501' });
  await assert.rejects(fixture.pool.query('DELETE FROM mf_meta.schema_version'), { code: '42501' });

  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: new URL('../apps/web/', import.meta.url),
    env: { ...process.env, API_PORT: new URL(apiUrl).port, NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (web.exitCode === null) { web.kill(); await once(web, 'exit'); }
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Web startup timeout')), 20000);
    web.once('error', error => { clearTimeout(timer); reject(error); });
    web.once('exit', code => { clearTimeout(timer); reject(new Error('Web exited ' + code)); });
    web.stdout.on('data', chunk => { if (chunk.toString().includes('Ready in')) { clearTimeout(timer); resolve(); } });
  });
  const webGet = async (lang, expected) => {
    const response = await fetch('http://127.0.0.1:' + port + '/?lang=' + lang);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(expected));
    assert.doesNotMatch(html, /postgresql:\/\/|PGPASSWORD|mf_probe|manfund_synthetic/);
  };
  await webGet('en', 'Ready');
  await webGet('te', 'సిద్ధంగా ఉంది');
  await webGet('hi', 'तैयार');

  fixture.stop();
  const down = await get('ready');
  assert.equal(down.status, 503);
  assert.deepEqual(await down.json(), { status: 'unavailable' });
  assert.equal((await get('live')).status, 200);
  await webGet('en', 'Unavailable');
  await webGet('te', 'అందుబాటులో లేదు');
  await webGet('hi', 'उपलब्ध नहीं');
  fixture.start();
  assert.equal((await get('ready')).status, 200);
  await webGet('en', 'Ready');
  await api.close();
  assert.equal(fixture.pool.totalCount, 0);
  const worker = execFileSync(process.execPath, ['apps/worker/dist/main.js'], { timeout: 10000 });
  assert.match(worker.toString(), /Worker startup check passed/);
});
