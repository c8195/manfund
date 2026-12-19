import assert from 'node:assert/strict';
import test from 'node:test';
import { createIdentityStore, normalizeEmail } from './email-verification.mjs';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web-synthetic';
const T0 = Date.parse('2026-12-19T04:00:00Z');
const ONE_HOUR = 60 * 60 * 1000;

test('normalizeEmail canonicalizes whitespace and casing and rejects malformed input', () => {
  assert.equal(normalizeEmail('  Creator.One@Example.INVALID  '), 'creator.one@example.invalid');
  assert.throws(() => normalizeEmail('not-an-email'), /INVALID_EMAIL/);
  assert.throws(() => normalizeEmail('a b@example.invalid'), /INVALID_EMAIL/);
  assert.throws(() => normalizeEmail('a@b\n.invalid'), /INVALID_EMAIL/);
});

test('AT-MF-001 consumes a new email challenge once, rejects replay after address change, and keeps account incomplete without phone proof', () => {
  const store = createIdentityStore();
  const { accountId } = store.registerWithSubject({
    issuer: ISSUER,
    subject: 'oidc-sub-001',
    audience: AUDIENCE,
    email: '  Alice@Example.INVALID ',
    subjectExpiresAt: T0 + ONE_HOUR,
    now: T0,
  });

  // Bound to normalized email, still incomplete (email + phone both unverified)
  let state = store.getAccountState(accountId);
  assert.equal(state.email, 'alice@example.invalid');
  assert.equal(state.emailVerifiedAt, null);
  assert.equal(state.phoneVerifiedAt, null);
  assert.equal(state.status, 'INCOMPLETE_EMAIL_REQUIRED');

  // Issue challenge #1 and confirm happy path (single use)
  const challenge1 = store.issueEmailChallenge({
    accountId,
    ttlMs: 15 * 60 * 1000,
    now: T0,
  });
  // Store must never persist raw token in account state
  assert.ok(!JSON.stringify(store.getAccountState(accountId)).includes(challenge1.token));

  const verified = store.consumeEmailChallenge({
    accountId,
    token: challenge1.token,
    now: T0 + 60_000,
  });
  assert.equal(verified.email, 'alice@example.invalid');
  assert.equal(verified.emailVerifiedAt, T0 + 60_000);
  // Still incomplete until phone proof arrives (MF-003)
  assert.equal(verified.status, 'INCOMPLETE_PHONE_REQUIRED');

  // Replaying consumed challenge #1 fails closed
  assert.throws(
    () => store.consumeEmailChallenge({ accountId, token: challenge1.token, now: T0 + 61_000 }),
    /CHALLENGE_ALREADY_USED/,
  );

  // Issue challenge #2 for current address, then change email BEFORE consuming
  const challenge2 = store.issueEmailChallenge({
    accountId,
    ttlMs: 15 * 60 * 1000,
    now: T0 + 120_000,
  });
  const changed = store.changeEmail({
    accountId,
    newEmail: 'alice.new@example.invalid',
    now: T0 + 180_000,
  });
  assert.equal(changed.email, 'alice.new@example.invalid');
  assert.equal(changed.emailVerifiedAt, null);
  assert.equal(changed.status, 'INCOMPLETE_EMAIL_REQUIRED');

  // Replay challenge #2 after address change -> MUST fail and leave new address unconfirmed
  assert.throws(
    () => store.consumeEmailChallenge({ accountId, token: challenge2.token, now: T0 + 181_000 }),
    /CHALLENGE_REVOKED_OR_EMAIL_MISMATCH/,
  );
  state = store.getAccountState(accountId);
  assert.equal(state.email, 'alice.new@example.invalid');
  assert.equal(state.emailVerifiedAt, null);
  assert.equal(state.status, 'INCOMPLETE_EMAIL_REQUIRED');

  // Fresh challenge #3 for the new address succeeds once
  const challenge3 = store.issueEmailChallenge({
    accountId,
    ttlMs: 15 * 60 * 1000,
    now: T0 + 200_000,
  });
  const verifiedNew = store.consumeEmailChallenge({
    accountId,
    token: challenge3.token,
    now: T0 + 210_000,
  });
  assert.equal(verifiedNew.email, 'alice.new@example.invalid');
  assert.equal(verifiedNew.emailVerifiedAt, T0 + 210_000);
  assert.equal(verifiedNew.status, 'INCOMPLETE_PHONE_REQUIRED');
});

test('MF-001 enforces authorization boundaries: cross-account replay, expiry, duplicate subject, and provider binding', () => {
  const store = createIdentityStore();
  const a = store.registerWithSubject({
    issuer: ISSUER,
    subject: 'oidc-sub-a',
    audience: AUDIENCE,
    email: 'a@example.invalid',
    subjectExpiresAt: T0 + ONE_HOUR,
    now: T0,
  });
  const b = store.registerWithSubject({
    issuer: ISSUER,
    subject: 'oidc-sub-b',
    audience: AUDIENCE,
    email: 'b@example.invalid',
    subjectExpiresAt: T0 + ONE_HOUR,
    now: T0,
  });

  // Duplicate (issuer, subject) rejected
  assert.throws(
    () =>
      store.registerWithSubject({
        issuer: ISSUER,
        subject: 'oidc-sub-a',
        audience: AUDIENCE,
        email: 'other@example.invalid',
        subjectExpiresAt: T0 + ONE_HOUR,
        now: T0,
      }),
    /DUPLICATE_EXTERNAL_IDENTITY/,
  );

  // Missing/expired provider binding rejected
  assert.throws(
    () =>
      store.registerWithSubject({
        issuer: '',
        subject: 'oidc-sub-c',
        audience: AUDIENCE,
        email: 'c@example.invalid',
        subjectExpiresAt: T0 + ONE_HOUR,
        now: T0,
      }),
    /INVALID_PROVIDER_BINDING/,
  );
  assert.throws(
    () =>
      store.registerWithSubject({
        issuer: ISSUER,
        subject: 'oidc-sub-d',
        audience: AUDIENCE,
        email: 'd@example.invalid',
        subjectExpiresAt: T0 - 1,
        now: T0,
      }),
    /PROVIDER_BINDING_EXPIRED/,
  );

  // Cross-account challenge replay fails closed
  const challengeA = store.issueEmailChallenge({
    accountId: a.accountId,
    ttlMs: 60_000,
    now: T0,
  });
  assert.throws(
    () => store.consumeEmailChallenge({ accountId: b.accountId, token: challengeA.token, now: T0 + 1000 }),
    /CHALLENGE_NOT_FOUND/,
  );
  assert.equal(store.getAccountState(b.accountId).emailVerifiedAt, null);

  // Expired challenge fails closed
  assert.throws(
    () => store.consumeEmailChallenge({ accountId: a.accountId, token: challengeA.token, now: T0 + 60_001 }),
    /CHALLENGE_EXPIRED/,
  );
  assert.equal(store.getAccountState(a.accountId).emailVerifiedAt, null);
});
