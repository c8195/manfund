import { createMfaGate } from './totp-mfa.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionManager } from './sessions.mjs';

const T0 = Date.parse('2026-12-19T04:40:00Z');
const ONE_HOUR = 60 * 60 * 1000;

test('AT-MF-006 rotates on sign-in/elevation, revokes one device while keeping another usable, and invalidates elevated sessions on recovery', () => {
  const mfa = createMfaGate();
  const assertion = (accountId, sessionId, now) => mfa.recordProviderAssertion({
    accountId, sessionId, issuer: 'https://idp.invalid', subject: accountId, audience: 'demo',
    amr: ['totp'], verifiedAt: now, expiresAt: now + 60000, now,
  }).assertionId;
  const mgr = createSessionManager({ mfa });

  // Sign in on two devices
  const devA = mgr.signIn({ accountId: 'acc_1', deviceId: 'dev_A', ttlMs: ONE_HOUR, now: T0 });
  const devB = mgr.signIn({ accountId: 'acc_1', deviceId: 'dev_B', ttlMs: ONE_HOUR, now: T0 });
  assert.notEqual(devA.token, devB.token);

  // Rotate on elevation for device A (old token must stop working immediately)
  const elevatedA = mgr.elevate({ assertionId: assertion('acc_1', devA.sessionId, T0), token: devA.token, now: T0 + 1000 });
  assert.notEqual(elevatedA.token, devA.token);
  assert.equal(elevatedA.elevated, true);
  assert.throws(() => mgr.authorize({ token: devA.token, now: T0 + 2000 }), /SESSION_ROTATED_OR_INVALID/);

  // Elevate device B too
  const elevatedB = mgr.elevate({ assertionId: assertion('acc_1', devB.sessionId, T0), token: devB.token, now: T0 + 2000 });
  assert.equal(elevatedB.elevated, true);

  // Revoke device A mid-draft -> next write from A fails while device B stays usable
  mgr.revokeDevice({ accountId: 'acc_1', deviceId: 'dev_A', now: T0 + 3000 });
  assert.throws(() => mgr.authorize({ token: elevatedA.token, now: T0 + 4000 }), /DEVICE_REVOKED/);
  const okB = mgr.authorize({ token: elevatedB.token, now: T0 + 4000 });
  assert.equal(okB.deviceId, 'dev_B');
  assert.equal(okB.elevated, true);

  // Recovery bumps account revocation epoch and invalidates all prior sessions (incl. elevated B)
  const recovery = mgr.recoverAccount({ accountId: 'acc_1', deviceId: 'dev_C', ttlMs: ONE_HOUR, now: T0 + 5000 });
  assert.throws(() => mgr.authorize({ token: elevatedB.token, now: T0 + 6000 }), /SESSION_EPOCH_REVOKED/);
  const okC = mgr.authorize({ token: recovery.token, now: T0 + 6000 });
  assert.equal(okC.deviceId, 'dev_C');
  assert.equal(okC.elevated, false);
});
