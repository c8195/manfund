import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccountStatusPolicy } from './account-status.mjs';

const T0 = Date.parse('2026-12-19T04:40:00Z');

test('AT-MF-014 separates user pause from trust suspension, hides listings, denies publish, and requires recorded decision to reinstate', () => {
  const policy = createAccountStatusPolicy();
  policy.registerPublisher({ accountId: 'pub_1', listingIds: ['list_1', 'list_2'] });
  assert.deepEqual(policy.getVisibleListings(), ['list_1', 'list_2']);

  // Trust suspension disables active sessions, hides cached listings, blocks publish, keeps appeal path
  const suspended = policy.suspend({
    accountId: 'pub_1',
    reason: 'trust_review',
    appealCaseId: 'case_99',
    now: T0,
  });
  assert.equal(suspended.status, 'TRUST_SUSPENDED');
  assert.equal(suspended.sessionsAllowed, false);
  assert.equal(suspended.appealCaseId, 'case_99');
  assert.deepEqual(policy.getVisibleListings(), []);
  assert.throws(() => policy.assertCanPublish('pub_1'), /ACCOUNT_SUSPENDED/);

  // Reinstatement without recorded decision fails closed
  assert.throws(
    () => policy.reinstate({ accountId: 'pub_1', decisionId: '', reviewerId: 'trust_1', now: T0 + 1000 }),
    /DECISION_REQUIRED/,
  );
  assert.throws(() => policy.assertCanPublish('pub_1'), /ACCOUNT_SUSPENDED/);

  // Reinstatement with recorded decision restores publishing and listings
  const reinstated = policy.reinstate({
    accountId: 'pub_1',
    decisionId: 'dec_42',
    reviewerId: 'trust_1',
    now: T0 + 2000,
  });
  assert.equal(reinstated.status, 'ACTIVE');
  assert.deepEqual(policy.getVisibleListings(), ['list_1', 'list_2']);
  assert.doesNotThrow(() => policy.assertCanPublish('pub_1'));

  // User pause is distinct from trust suspension (no appeal case needed)
  const paused = policy.pauseByUser({ accountId: 'pub_1', now: T0 + 3000 });
  assert.equal(paused.status, 'USER_PAUSED');
  assert.equal(paused.appealCaseId, null);
  assert.deepEqual(policy.getVisibleListings(), []);
});
