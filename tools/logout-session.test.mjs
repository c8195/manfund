import test from 'node:test';
import assert from 'node:assert/strict';
import { logoutSessions } from '../apps/web/lib/logout-session.ts';

test('logout revokes the application session before clearing both cookies', async () => {
  const calls = [];
  assert.equal(await logoutSessions(async () => { calls.push('revoke'); return true; }, async () => { calls.push('clear'); return true; }), true);
  assert.deepEqual(calls, ['revoke', 'clear']);
});

test('failed revocation retains cookies for retry and failed cookie clearing is reported', async () => {
  assert.equal(await logoutSessions(async () => false, async () => { assert.fail('must retain session'); }), false);
  assert.equal(await logoutSessions(async () => true, async () => false), false);
});
