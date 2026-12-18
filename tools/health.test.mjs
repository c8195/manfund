import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { start } from './health.mjs';

async function fixture(t, probe) {
  const server = start(probe);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  return (path, method = 'GET') => fetch('http://' + address + ':' + port + path, { method });
}

const ready = '/api/v1/health/ready';
const live = '/api/v1/health/live';

test('probe failure returns only public status and leaves liveness independent', async t => {
  let calls = 0;
  const get = await fixture(t, async () => {
    calls++;
    throw new Error('postgresql://synthetic.invalid/private-detail');
  });
  const response = await get(ready);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'unavailable' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const health = await get(live);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'live' });
  assert.equal(calls, 1);
  const page = await get('/?lang=te');
  const html = await page.text();
  assert.match(html, /అందుబాటులో లేదు/);
  assert.doesNotMatch(html + JSON.stringify([...page.headers]), /postgresql|private-detail/);
});

test('only an explicit successful probe reports ready, including after recovery', async t => {
  let ok = false;
  const get = await fixture(t, () => ok);
  assert.equal((await get(ready)).status, 503);
  ok = true;
  const response = await get(ready);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ready' });
  assert.match(await (await get('/?lang=hi')).text(), /तैयार/);
  assert.match(await (await get('/')).text(), /Ready/);
});

test('no database defaults to unavailable', async t => {
  const get = await fixture(t);
  assert.equal((await get(ready)).status, 503);
});

test('unlisted routes and writes never invoke the database probe', async t => {
  let calls = 0;
  const get = await fixture(t, () => ++calls);
  assert.equal((await get('/api/v1/health/debug')).status, 404);
  const write = await get(ready, 'POST');
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('allow'), 'GET');
  assert.equal(calls, 0);
});

test('a stalled probe times out without blocking liveness', { timeout: 4000 }, async t => {
  const get = await fixture(t, () => new Promise(() => {}));
  const pending = get(ready);
  assert.equal((await get(live)).status, 200);
  assert.equal((await pending).status, 503);
});
