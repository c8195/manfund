import test from 'node:test';
import assert from 'node:assert/strict';
import { IdempotencyStore } from './idempotency.mjs';

test('AT-MF-161 parallel replay creates one engagement; changed body returns 409; retry reauthorizes', async () => {
  const store = new IdempotencyStore();
  let engagements = 0;
  let authorized = true;

  const call = (body, key = 'op_21') => store.execute({
    actorId: 'usr_cand_1',
    route: 'POST /api/v1/offers/of_7/accept',
    key,
    body,
    authorize: () => authorized,
    run: async () => {
      await new Promise(r => setTimeout(r, 20));
      engagements += 1;
      return { status: 201, body: { engagementId: 'en_' + engagements, state: 'PENDING_ONBOARDING', nextStep: 1 } };
    },
  });

  const [a, b] = await Promise.all([call({ termsHash: 'demo-v3' }), call({ termsHash: 'demo-v3' })]);
  assert.equal(engagements, 1);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.deepEqual(a.body, b.body);

  const conflict = await call({ termsHash: 'demo-v4' });
  assert.equal(conflict.status, 409);
  assert.equal(engagements, 1);

  authorized = false;
  const revoked = await call({ termsHash: 'demo-v3' });
  assert.equal(revoked.status, 403);
});
