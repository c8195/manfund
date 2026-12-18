import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { startWithPostgres } from './health.mjs';

async function fixture(t, pool) {
  const server = startWithPostgres(pool);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  return async (route = 'ready', method = 'GET') => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/health/' + route, { method });
    return [res.status, await res.json()];
  };
}

const unavailable = [503, { status: 'unavailable' }];
const ready = [200, { status: 'ready' }];
const live = [200, { status: 'live' }];
const success = { rows: [{ ok: 1 }] };

test('only readiness checks out a client and runs one constant query', async t => {
  const calls = [];
  const get = await fixture(t, { async connect() {
    calls.push('connect');
    return {
      async query(sql) { calls.push(sql); return success; },
      release(discard) { calls.push(discard); },
    };
  } });
  assert.deepEqual(await get('live'), live);
  assert.equal((await get('ready', 'POST'))[0], 405);
  assert.equal((await get('debug'))[0], 404);
  assert.deepEqual(calls, []);
  assert.deepEqual(await get(), ready);
  assert.deepEqual(calls, ['connect', 'SELECT 1 AS ok', false]);
});

test('connection denial and query errors stay private and recovery is automatic', async t => {
  let attempts = 0;
  const released = [];
  const get = await fixture(t, { async connect() {
    if (++attempts === 1) throw new Error('synthetic private connection error');
    return {
      async query() {
        if (attempts === 2) throw new Error('synthetic private SQL error');
        return success;
      },
      release(discard) { released.push(discard); },
    };
  } });
  assert.deepEqual(await get(), unavailable);
  assert.deepEqual(await get(), unavailable);
  assert.deepEqual(await get('live'), live);
  assert.deepEqual(await get(), ready);
  assert.deepEqual(released, [true, false]);
});

test('missing pool and unexpected query results fail closed', async t => {
  const missing = await fixture(t, undefined);
  assert.deepEqual(await missing(), unavailable);
  const results = [null, { rows: [] }, { rows: [{ ok: 0 }] }, { rows: [{ ok: 1 }, { ok: 1 }] }];
  const get = await fixture(t, { async connect() {
    return { query: async () => results.shift(), release() {} };
  } });
  for (let i = 0; i < 4; i++) assert.deepEqual(await get(), unavailable);
});

test('timed-out query discards its connection once and the next probe succeeds', async t => {
  const released = [];
  const pending = Promise.withResolvers();
  const get = await fixture(t, { async connect() {
    return {
      query: () => released.length ? success : pending.promise,
      release(discard) { released.push(discard); },
    };
  } });
  assert.deepEqual(await get(), unavailable);
  assert.deepEqual(released, [true]);
  pending.resolve(success);
  assert.deepEqual(await get(), ready);
  assert.deepEqual(released, [true, false]);
});

test('late checkout is returned unused and stalled checkouts do not accumulate', async t => {
  const pending = Promise.withResolvers();
  let attempts = 0;
  const calls = [];
  const get = await fixture(t, { connect() { attempts++; return pending.promise; } });
  assert.deepEqual(await get(), unavailable);
  assert.deepEqual(await get(), unavailable);
  assert.equal(attempts, 1);
  pending.resolve({ query() { calls.push('query'); }, release(discard) { calls.push(discard); } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [false]);
});
