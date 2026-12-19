import assert from 'node:assert/strict';
import test from 'node:test';
import { createSecurityEventLog } from './security-events.mjs';

const T0 = Date.parse('2026-12-19T04:40:00Z');

test('AT-MF-009 records ordered factor link/unlink events, strips raw IPs and tokens, and blocks cross-account paging', () => {
  const log = createSecurityEventLog();
  log.record({
    accountId: 'acc_A',
    type: 'factor.linked',
    summary: 'TOTP factor linked',
    metadata: { factor: 'totp', ip: '203.0.113.10', accessToken: 'tok_secret_value', providerToken: 'prv_abc' },
    now: T0,
  });
  log.record({
    accountId: 'acc_A',
    type: 'factor.unlinked',
    summary: 'TOTP factor unlinked',
    metadata: { factor: 'totp', ip: '203.0.113.11', idToken: 'id_xyz' },
    now: T0 + 1000,
  });
  log.record({
    accountId: 'acc_B',
    type: 'session.revoked',
    summary: 'Device revoked',
    metadata: {},
    now: T0 + 2000,
  });

  // Subject A sees both events in order with raw IPs and tokens excluded
  const pageA = log.listForAccount({ requesterId: 'acc_A', targetAccountId: 'acc_A', limit: 10 });
  assert.equal(pageA.events.length, 2);
  assert.equal(pageA.events[0].type, 'factor.linked');
  assert.equal(pageA.events[1].type, 'factor.unlinked');
  const serialized = JSON.stringify(pageA.events);
  assert.ok(!serialized.includes('203.0.113.10'));
  assert.ok(!serialized.includes('tok_secret_value'));
  assert.ok(!serialized.includes('prv_abc'));
  assert.ok(!serialized.includes('id_xyz'));

  // Account B cannot page through Account A's security event history
  assert.throws(
    () => log.listForAccount({ requesterId: 'acc_B', targetAccountId: 'acc_A', limit: 10 }),
    /FORBIDDEN_SECURITY_HISTORY/,
  );
});
