import { createSessionManager } from './sessions.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOidcLinkStore } from './oidc-linking.mjs';

const GOOGLE = 'https://accounts.google.com';
const KEYCLOAK = 'https://idp.synthetic.invalid/realms/manfund';
const AUD = 'manfund-web-synthetic';
const T0 = Date.parse('2026-12-19T04:20:00Z');
const FRESH = 5 * 60 * 1000;

test('AT-MF-002 links two issuers with the same display email to distinct accounts and never merges portfolios', () => {
  const sessions = createSessionManager();
  const login = accountId => sessions.signIn({ accountId, deviceId: 'settings', now: T0 }).token;
  const store = createOidcLinkStore({ sessions, clock: () => T0 });
  const fixtureA = store.createAccount({ displayEmail: 'shared@example.invalid', portfolioId: 'pf_A' });
  const fixtureB = store.createAccount({ displayEmail: 'shared@example.invalid', portfolioId: 'pf_B' });

  // Matching email alone must never resolve or merge accounts
  assert.equal(store.resolveByAssertion({ issuer: GOOGLE, subject: 'sub-google-1', audience: AUD, expiresAt: T0 + FRESH, now: T0 }), null);

  // Link issuer #1 (Google) to fixture A from authenticated session with fresh proof of both identities
  store.linkIdentity({
    accountId: fixtureA.accountId,
    token: login(fixtureA.accountId),
    primaryProofAt: T0 - 1000,
    providerProofAt: T0 - 500,
    issuer: GOOGLE,
    subject: 'sub-google-1',
    audience: AUD,
    displayEmail: 'shared@example.invalid',
    subjectExpiresAt: T0 + FRESH,
    now: T0,
  });

  // Link issuer #2 (Keycloak) with the SAME display email to fixture B
  store.linkIdentity({
    accountId: fixtureB.accountId,
    token: login(fixtureB.accountId),
    primaryProofAt: T0 - 1000,
    providerProofAt: T0 - 500,
    issuer: KEYCLOAK,
    subject: 'sub-kc-1',
    audience: AUD,
    displayEmail: 'shared@example.invalid',
    subjectExpiresAt: T0 + FRESH,
    now: T0,
  });

  const resolvedA = store.resolveByAssertion({ issuer: GOOGLE, subject: 'sub-google-1', audience: AUD, expiresAt: T0 + FRESH, now: T0 });
  const resolvedB = store.resolveByAssertion({ issuer: KEYCLOAK, subject: 'sub-kc-1', audience: AUD, expiresAt: T0 + FRESH, now: T0 });
  assert.equal(resolvedA.accountId, fixtureA.accountId);
  assert.equal(resolvedA.portfolioId, 'pf_A');
  assert.equal(resolvedB.accountId, fixtureB.accountId);
  assert.equal(resolvedB.portfolioId, 'pf_B');
  assert.notEqual(resolvedA.accountId, resolvedB.accountId);
  assert.notEqual(resolvedA.portfolioId, resolvedB.portfolioId);
});

test('MF-002 rejects unauthenticated links, stale proof, wrong audience, expired assertion, and cross-account hijack', () => {
  const sessions = createSessionManager();
  const login = accountId => sessions.signIn({ accountId, deviceId: 'settings', now: T0 }).token;
  const store = createOidcLinkStore({ sessions, clock: () => T0 });
  const a = store.createAccount({ displayEmail: 'a@example.invalid', portfolioId: 'pf_A' });
  const b = store.createAccount({ displayEmail: 'b@example.invalid', portfolioId: 'pf_B' });

  // Unauthenticated session denied
  assert.throws(
    () =>
      store.linkIdentity({
        accountId: a.accountId,
        token: undefined,
        primaryProofAt: T0,
        providerProofAt: T0,
        issuer: GOOGLE,
        subject: 'sub-1',
        audience: AUD,
        displayEmail: 'a@example.invalid',
        subjectExpiresAt: T0 + FRESH,
        now: T0,
      }),
    /SETTINGS_SESSION_REQUIRED/,
  );

  // Stale proof denied (>5 min old)
  assert.throws(
    () =>
      store.linkIdentity({
        accountId: a.accountId,
        token: login(a.accountId),
        primaryProofAt: T0 - FRESH - 1,
        providerProofAt: T0,
        issuer: GOOGLE,
        subject: 'sub-1',
        audience: AUD,
        displayEmail: 'a@example.invalid',
        subjectExpiresAt: T0 + FRESH,
        now: T0,
      }),
    /FRESH_PROOF_REQUIRED/,
  );

  // Link to A succeeds
  store.linkIdentity({
    accountId: a.accountId,
    token: login(a.accountId),
    primaryProofAt: T0,
    providerProofAt: T0,
    issuer: GOOGLE,
    subject: 'sub-1',
    audience: AUD,
    displayEmail: 'a@example.invalid',
    subjectExpiresAt: T0 + FRESH,
    now: T0,
  });

  // Linking same (issuer, subject) to B fails closed without disclosing A's account/portfolio ID
  assert.throws(
    () =>
      store.linkIdentity({
        accountId: b.accountId,
        token: login(b.accountId),
        primaryProofAt: T0,
        providerProofAt: T0,
        issuer: GOOGLE,
        subject: 'sub-1',
        audience: AUD,
        displayEmail: 'b@example.invalid',
        subjectExpiresAt: T0 + FRESH,
        now: T0,
      }),
    err => /IDENTITY_ALREADY_LINKED/.test(err.message) && !err.message.includes(a.accountId) && !err.message.includes('pf_A'),
  );

  // Audience mismatch or expired assertion fails closed
  assert.throws(
    () => store.resolveByAssertion({ issuer: GOOGLE, subject: 'sub-1', audience: 'wrong-aud', expiresAt: T0 + FRESH, now: T0 }),
    /AUDIENCE_MISMATCH/,
  );
  assert.throws(
    () => store.resolveByAssertion({ issuer: GOOGLE, subject: 'sub-1', audience: AUD, expiresAt: T0 - 1, now: T0 }),
    /ASSERTION_EXPIRED/,
  );
});
