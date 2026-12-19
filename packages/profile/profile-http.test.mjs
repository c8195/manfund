import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createProfileHttpHandler } from './profile-http.mjs';

test('local /api/v1/profile/* endpoints serve OpenAPI, enforce handle uniqueness, onboarding safety, and public projection', async t => {
  const server = createServer(createProfileHttpHandler());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const spec = await (await fetch(`${base}/api/v1/profile/openapi.json`)).json();
  assert.ok(spec.paths['/api/v1/profile/handles/reserve']);

  const r1 = await fetch(`${base}/api/v1/profile/handles/reserve`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'u1', handle: 'SoundCraft' }),
  });
  assert.equal(r1.status, 201);

  const r2 = await fetch(`${base}/api/v1/profile/handles/reserve`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'u2', handle: 'soundcraft' }),
  });
  assert.equal(r2.status, 409);

  const esc = await fetch(`${base}/api/v1/profile/onboarding/step`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'u1', step: 'goals', data: { isStaff: true } }),
  });
  assert.equal(esc.status, 403);

  await fetch(`${base}/api/v1/profile/create`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: 'u1', stageName: 'Asha', legalName: 'HIDDEN LEGAL', phone: '+910000000001' }),
  });
  const pub = await (await fetch(`${base}/api/v1/profile/public?accountId=u1`)).json();
  assert.equal(pub.json.stageName, 'Asha');
  assert.ok(!JSON.stringify(pub).includes('HIDDEN LEGAL'));
  assert.ok(!JSON.stringify(pub).includes('+910000000001'));
});
