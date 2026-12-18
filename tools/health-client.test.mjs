import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { start } from './health.mjs';
import { createHealthClient } from '../clients/health.mts';

test('generated operations preserve live, unavailable and recovered responses', async t => {
  let ready = false;
  const server = start(() => ready);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const client = createHealthClient('http://127.0.0.1:' + server.address().port);
  assert.deepEqual(await client.getReadiness(), { code: 503, status: 'unavailable' });
  assert.deepEqual(await client.getLiveness(), { code: 200, status: 'live' });
  ready = true;
  assert.deepEqual(await client.getReadiness(), { code: 200, status: 'ready' });
});

test('public calls omit credentials and refuse redirects', async () => {
  let request;
  const client = createHealthClient('https://example.invalid/', async (url, init) => {
    request = new Request(url, init);
    return Response.json({ status: 'live' }, { headers: { 'Cache-Control': 'no-store' } });
  });
  await client.getLiveness();
  assert.equal(request.url, 'https://example.invalid/api/v1/health/live');
  assert.equal(request.method, 'GET');
  assert.equal(request.credentials, 'omit');
  assert.equal(request.redirect, 'error');
  assert.equal(request.headers.has('authorization'), false);
});

test('unexpected replies and transport errors never expose private details', async () => {
  const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
  for (const reply of [
    () => Response.json({ status: 'ready' }, { headers, status: 503 }),
    () => Response.json({ status: 'ready', extra: 'private' }, { headers }),
    () => Response.json({ status: 'private' }, { headers }),
    () => Response.json({ status: 'ready' }, { headers, status: 401 }),
    () => Response.json({ status: 'ready' }),
    () => new Response('private', { headers }),
    () => { throw new Error('private'); },
  ]) {
    const client = createHealthClient('https://example.invalid', reply);
    await assert.rejects(client.getReadiness(), { message: 'Health request failed' });
  }
});
