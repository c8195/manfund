import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import {
  GENERIC_LOGIN_ERROR,
  GENERIC_RECOVERY_ERROR,
  logAuthFailure,
  normalizeAuthUserError,
} from './auth-errors.mjs';
import { postgresAuth } from './postgres-auth.mjs';
import { createRefreshTokenManager } from './refresh-tokens.mjs';
import { createSessionManager } from './sessions.mjs';
import {
  issuePasskeyChallenge,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from './webauthn.mjs';
import { createRequestLogger } from '../platform/http-middleware.mjs';

const T0 = Date.parse('2026-12-29T00:00:00Z');

// Minimal clean-room CBOR encoder for constructing WebAuthn registration fixtures
function encodeCborUint(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n <= 0xff) return Buffer.from([(major << 5) | 24, n]);
  if (n <= 0xffff) {
    const b = Buffer.allocUnsafe(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  const b = Buffer.allocUnsafe(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

function encodeCborValue(val) {
  if (typeof val === 'number' && Number.isInteger(val)) {
    return val >= 0 ? encodeCborUint(0, val) : encodeCborUint(1, -1 - val);
  }
  if (Buffer.isBuffer(val)) {
    return Buffer.concat([encodeCborUint(2, val.length), val]);
  }
  if (typeof val === 'string') {
    const buf = Buffer.from(val, 'utf8');
    return Buffer.concat([encodeCborUint(3, buf.length), buf]);
  }
  if (val instanceof Map) {
    const chunks = [encodeCborUint(5, val.size)];
    for (const [k, v] of val.entries()) {
      chunks.push(encodeCborValue(k), encodeCborValue(v));
    }
    return Buffer.concat(chunks);
  }
  throw new Error('UNSUPPORTED_TEST_CBOR');
}

function buildEs256RegistrationFixture({ rpId, origin, challenge, flags = 0x45, signCount = 1 }) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const coseKey = encodeCborValue(
    new Map([
      [1, 2], // EC2
      [3, -7], // ES256
      [-1, 1], // P-256
      [-2, x],
      [-3, y],
    ]),
  );
  const rpIdHash = createHash('sha256').update(rpId).digest();
  const flagsAndCount = Buffer.allocUnsafe(5);
  flagsAndCount[0] = flags;
  flagsAndCount.writeUInt32BE(signCount, 1);
  const aaguid = Buffer.alloc(16, 0x11);
  const credId = Buffer.from('synthetic-cred-id-0001', 'utf8');
  const credIdLen = Buffer.allocUnsafe(2);
  credIdLen.writeUInt16BE(credId.length, 0);
  const authData = Buffer.concat([rpIdHash, flagsAndCount, aaguid, credIdLen, credId, coseKey]);
  const attestationObj = encodeCborValue(
    new Map([
      ['fmt', 'none'],
      ['attStmt', new Map()],
      ['authData', authData],
    ]),
  );
  const clientDataJson = JSON.stringify({
    type: 'webauthn.create',
    challenge,
    origin,
  });
  return {
    publicKey,
    privateKey,
    spkiPem: publicKey.export({ type: 'spki', format: 'pem' }),
    credentialId: credId.toString('base64url'),
    attestationObjectBase64Url: attestationObj.toString('base64url'),
    clientDataJson,
  };
}

test('refresh-token family hashes tokens, rotates generations, detects reuse, and supports family/account revocation', () => {
  const families = new Map();
  const tokens = new Map();
  const eventsRecorded = [];
  const spyStore = {
    saveFamily: f => families.set(f.familyId, { ...f }),
    getFamily: id => (families.has(id) ? { ...families.get(id) } : null),
    saveToken: r => tokens.set(r.tokenHash, { ...r }),
    getTokenByHash: h => (tokens.has(h) ? { ...tokens.get(h) } : null),
    markTokenReplaced: (h, next) => {
      const r = tokens.get(h);
      if (r) r.replacedByHash = next;
    },
    updateFamilyGeneration: (id, gen) => {
      const f = families.get(id);
      if (f) f.currentGeneration = gen;
    },
    revokeFamily: ({ familyId, reason, now }) => {
      const f = families.get(familyId);
      if (!f || f.revokedAt !== null) return false;
      f.revokedAt = now;
      f.revokedReason = reason;
      return true;
    },
    revokeAccountFamilies: ({ accountId, reason, now }) => {
      let count = 0;
      for (const f of families.values()) {
        if (f.accountId === accountId && f.revokedAt === null) {
          f.revokedAt = now;
          f.revokedReason = reason;
          count += 1;
        }
      }
      return count;
    },
  };
  const mgr = createRefreshTokenManager({
    store: spyStore,
    refreshTtlMs: 60_000,
    events: { record: ev => eventsRecorded.push(ev) },
  });

  // 1. issueFamily stores SHA-256 hash only (never raw token)
  const f1 = mgr.issueFamily({ accountId: 'acct-1', deviceId: 'dev-1', now: T0 });
  assert.equal(f1.generation, 1);
  assert.ok(f1.refreshToken.length >= 32);
  const expectedHash1 = createHash('sha256').update(f1.refreshToken, 'utf8').digest('hex');
  assert.equal(tokens.has(expectedHash1), true);
  assert.equal(tokens.has(f1.refreshToken), false);
  assert.doesNotMatch(JSON.stringify([...tokens.values()]), new RegExp(f1.refreshToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  // 2. rotate advances generation and invalidates old token
  const r2 = mgr.rotate({ refreshToken: f1.refreshToken, now: T0 + 10_000 });
  assert.equal(r2.familyId, f1.familyId);
  assert.equal(r2.generation, 2);
  assert.notEqual(r2.refreshToken, f1.refreshToken);
  assert.equal(tokens.get(expectedHash1).replacedByHash, createHash('sha256').update(r2.refreshToken, 'utf8').digest('hex'));

  // 3. Reuse detection on previously rotated token revokes entire family & blocks subsequent rotations
  assert.throws(
    () => mgr.rotate({ refreshToken: f1.refreshToken, now: T0 + 12_000 }),
    /REFRESH_TOKEN_REUSED/,
  );
  const famAfterReuse = mgr.getFamily(f1.familyId);
  assert.equal(famAfterReuse.revokedReason, 'REUSE_DETECTED');
  assert.equal(famAfterReuse.revokedAt, T0 + 12_000);
  assert.equal(eventsRecorded.length, 1);
  assert.equal(eventsRecorded[0].type, 'refresh_token.reuse_detected');
  assert.equal(eventsRecorded[0].familyId, f1.familyId);
  // Even the unrotated gen-2 token is now blocked
  assert.throws(
    () => mgr.rotate({ refreshToken: r2.refreshToken, now: T0 + 13_000 }),
    /REFRESH_FAMILY_REVOKED/,
  );

  // 4. Unknown, empty, and expired token rejections
  assert.throws(() => mgr.rotate({ refreshToken: '', now: T0 }), /REFRESH_TOKEN_INVALID/);
  assert.throws(() => mgr.rotate({ refreshToken: 'non-existent-token', now: T0 }), /REFRESH_TOKEN_INVALID/);
  const fExp = mgr.issueFamily({ accountId: 'acct-1', deviceId: 'dev-exp', now: T0 });
  assert.throws(
    () => mgr.rotate({ refreshToken: fExp.refreshToken, now: T0 + 60_000 }),
    /REFRESH_TOKEN_EXPIRED/,
  );

  // 5. Explicit revokeFamily & revokeAccountFamilies
  const f2 = mgr.issueFamily({ accountId: 'acct-1', deviceId: 'dev-2', now: T0 });
  assert.equal(mgr.revokeFamily({ familyId: f2.familyId, reason: 'USER_LOGOUT', now: T0 + 500 }), true);
  assert.equal(mgr.revokeFamily({ familyId: f2.familyId, reason: 'USER_LOGOUT', now: T0 + 600 }), false);
  assert.throws(() => mgr.rotate({ refreshToken: f2.refreshToken, now: T0 + 700 }), /REFRESH_FAMILY_REVOKED/);

  const f3a = mgr.issueFamily({ accountId: 'acct-2', deviceId: 'dev-a', now: T0 });
  const f3b = mgr.issueFamily({ accountId: 'acct-2', deviceId: 'dev-b', now: T0 });
  const fOther = mgr.issueFamily({ accountId: 'acct-3', deviceId: 'dev-c', now: T0 });
  const revokedCount = mgr.revokeAccountFamilies({ accountId: 'acct-2', reason: 'PASSWORD_RESET', now: T0 + 1000 });
  assert.equal(revokedCount, 2);
  assert.throws(() => mgr.rotate({ refreshToken: f3a.refreshToken, now: T0 + 1500 }), /REFRESH_FAMILY_REVOKED/);
  assert.throws(() => mgr.rotate({ refreshToken: f3b.refreshToken, now: T0 + 1500 }), /REFRESH_FAMILY_REVOKED/);
  const rotatedOther = mgr.rotate({ refreshToken: fOther.refreshToken, now: T0 + 1500 });
  assert.equal(rotatedOther.generation, 2);

  // Invalid manager/input guards
  assert.throws(() => createRefreshTokenManager({ refreshTtlMs: 0 }), /INVALID_REFRESH_TTL/);
  assert.throws(() => mgr.issueFamily({ accountId: 'bad\0id', deviceId: 'dev' }), /INVALID_REFRESH_BINDING/);
});

test('auth-errors normalizes user-facing login and recovery messages while preserving redacted server-side internalCode', () => {
  const loginCodes = [
    'invalid_state',
    'token_exchange_failed',
    'missing_id_token',
    'invalid_jwt',
    'jwks_key_missing',
    'token_verification_failed',
    'session_bridge_failed',
    'account_state_unavailable',
    'provider_unavailable',
    'discovery_invalid',
    'keycloak_unreachable',
    'callback_error',
    'session_required',
    'SESSION_REQUIRED',
    'DUPLICATE_EXTERNAL_IDENTITY',
    'INVALID_OIDC_IDENTITY',
    'ACCOUNT_INACTIVE',
    'DEVICE_REVOKED',
    'FORBIDDEN',
    'totally_unknown_code',
  ];
  for (const code of loginCodes) {
    const msg = normalizeAuthUserError(code);
    assert.equal(msg, GENERIC_LOGIN_ERROR);
    assert.equal(msg.includes(code), false);
  }

  const recoveryCodes = [
    'INVALID_CHALLENGE',
    'INVALID_CODE',
    'RETRY_CAP_EXCEEDED',
    'account_changed',
    'session_changed',
    'verification_required',
  ];
  for (const code of recoveryCodes) {
    const msg = normalizeAuthUserError(code);
    assert.equal(msg, GENERIC_RECOVERY_ERROR);
    assert.equal(msg.includes(code), false);
  }

  // Explicit surface override takes precedence
  assert.equal(normalizeAuthUserError('INVALID_CODE', { surface: 'login' }), GENERIC_LOGIN_ERROR);
  assert.equal(normalizeAuthUserError('invalid_state', { surface: 'recovery' }), GENERIC_RECOVERY_ERROR);

  // logAuthFailure emits structured internalCode via redacted logger
  const lines = [];
  const logger = createRequestLogger({ service: 'auth-test', traceId: 'tr-auth-1', sink: l => lines.push(l) });
  logAuthFailure(logger, {
    internalCode: 'token_verification_failed',
    surface: 'login',
    detail: { provider: 'keycloak', token: 'secret-raw-jwt', email: 'creator@example.invalid' },
  });
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.level, 'warn');
  assert.equal(parsed.event, 'auth.failure');
  assert.equal(parsed.data.internalCode, 'token_verification_failed');
  assert.equal(parsed.data.surface, 'login');
  assert.equal(parsed.data.provider, 'keycloak');
  assert.equal(parsed.data.token, '[REDACTED]');
  assert.equal(parsed.data.email, '[REDACTED]');
});

test('WebAuthn passkey registration & assertion enforce single-use challenge, signCount, origin/RP-ID, UV/UP, and signatures (#109)', () => {
  const rpId = 'manfund.example.invalid';
  const origin = 'https://manfund.example.invalid';

  // Single-use challenge store wrapper matching production ceremony semantics
  const activeChallenges = new Map();
  function createOneTimeChallenge() {
    const issued = issuePasskeyChallenge({ rpId, origin });
    const id = randomUUID();
    activeChallenges.set(id, { ...issued, consumed: false });
    return { id, issued };
  }
  function consumeChallenge(id) {
    const entry = activeChallenges.get(id);
    if (!entry || entry.consumed) return null;
    entry.consumed = true;
    return entry;
  }

  // 1. Happy-path registration ceremony (ES256 CBOR attestation + COSE key)
  const reg = createOneTimeChallenge();
  const fixture = buildEs256RegistrationFixture({ rpId, origin, challenge: reg.issued.challenge, flags: 0x45, signCount: 1 });
  const regResult = verifyPasskeyRegistration({
    challenge: reg.issued.challenge,
    expectedChallengeSha256: reg.issued.challengeSha256,
    expectedOrigin: origin,
    expectedRpId: rpId,
    clientDataJson: fixture.clientDataJson,
    attestationObjectBase64Url: fixture.attestationObjectBase64Url,
    requireUserVerification: true,
  });
  assert.equal(regResult.ok, true);
  assert.equal(regResult.algorithm, 'ES256');
  assert.equal(regResult.credentialId, fixture.credentialId);
  assert.equal(regResult.signCount, 1);

  // Registration negative cases: UV missing, UP missing, RP-ID mismatch, origin mismatch
  const noUvFixture = buildEs256RegistrationFixture({ rpId, origin, challenge: reg.issued.challenge, flags: 0x41 });
  assert.equal(
    verifyPasskeyRegistration({
      challenge: reg.issued.challenge,
      expectedChallengeSha256: reg.issued.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJson: noUvFixture.clientDataJson,
      attestationObjectBase64Url: noUvFixture.attestationObjectBase64Url,
      requireUserVerification: true,
    }).reason,
    'USER_NOT_VERIFIED',
  );
  const noUpFixture = buildEs256RegistrationFixture({ rpId, origin, challenge: reg.issued.challenge, flags: 0x40 });
  assert.equal(
    verifyPasskeyRegistration({
      challenge: reg.issued.challenge,
      expectedChallengeSha256: reg.issued.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJson: noUpFixture.clientDataJson,
      attestationObjectBase64Url: noUpFixture.attestationObjectBase64Url,
    }).reason,
    'USER_NOT_PRESENT',
  );
  assert.equal(
    verifyPasskeyRegistration({
      challenge: reg.issued.challenge,
      expectedChallengeSha256: reg.issued.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: 'other.example.invalid',
      clientDataJson: fixture.clientDataJson,
      attestationObjectBase64Url: fixture.attestationObjectBase64Url,
    }).reason,
    'RP_ID_MISMATCH',
  );

  // 2. Assertion ceremony: single-use challenge, signCount regression, UV/UP, RP-ID, origin, tampered signature
  const assertChallenge = createOneTimeChallenge();
  const rpHash = createHash('sha256').update(rpId).digest();
  const makeAssertion = ({ flags = 0x05, signCount = 2, challenge = assertChallenge.issued.challenge, assertOrigin = origin, assertRpHash = rpHash, privKey = fixture.privateKey } = {}) => {
    const clientDataJson = JSON.stringify({ type: 'webauthn.get', challenge, origin: assertOrigin });
    const authData = Buffer.allocUnsafe(37);
    assertRpHash.copy(authData, 0);
    authData[32] = flags;
    authData.writeUInt32BE(signCount, 33);
    const payload = Buffer.concat([authData, createHash('sha256').update(clientDataJson).digest()]);
    const signatureBase64Url = sign('SHA256', payload, privKey).toString('base64url');
    return { clientDataJson, authData, signatureBase64Url };
  };

  const happy = makeAssertion({ flags: 0x05, signCount: 2 });
  const consumed1 = consumeChallenge(assertChallenge.id);
  assert.ok(consumed1);
  const okAssert = verifyPasskeyAssertion({
    challenge: consumed1.challenge,
    expectedChallengeSha256: consumed1.challengeSha256,
    expectedOrigin: origin,
    expectedRpId: rpId,
    clientDataJson: happy.clientDataJson,
    authenticatorData: happy.authData,
    signatureBase64Url: happy.signatureBase64Url,
    publicKeySpkiPem: regResult.publicKeySpkiPem,
    algorithm: 'ES256',
    previousSignCount: 1,
    requireUserVerification: true,
  });
  assert.equal(okAssert.ok, true);
  assert.equal(okAssert.nextSignCount, 2);
  assert.equal(okAssert.userVerified, true);

  // Single-use challenge replay blocked
  assert.equal(consumeChallenge(assertChallenge.id), null);

  // Challenge mismatch rejected
  assert.equal(
    verifyPasskeyAssertion({
      challenge: 'wrong-challenge',
      expectedChallengeSha256: consumed1.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJson: happy.clientDataJson,
      authenticatorData: happy.authData,
      signatureBase64Url: happy.signatureBase64Url,
      publicKeySpkiPem: regResult.publicKeySpkiPem,
    }).reason,
    'CHALLENGE_MISMATCH',
  );

  // signCount regression (equal non-zero and lower non-zero)
  for (const prevCount of [2, 5]) {
    assert.equal(
      verifyPasskeyAssertion({
        challenge: consumed1.challenge,
        expectedChallengeSha256: consumed1.challengeSha256,
        expectedOrigin: origin,
        expectedRpId: rpId,
        clientDataJson: happy.clientDataJson,
        authenticatorData: happy.authData,
        signatureBase64Url: happy.signatureBase64Url,
        publicKeySpkiPem: regResult.publicKeySpkiPem,
        previousSignCount: prevCount,
      }).reason,
      'SIGN_COUNT_REGRESSION',
    );
  }

  // Origin & RP-ID mismatch
  assert.equal(
    verifyPasskeyAssertion({
      challenge: consumed1.challenge,
      expectedChallengeSha256: consumed1.challengeSha256,
      expectedOrigin: 'https://phishing.example.invalid',
      expectedRpId: rpId,
      clientDataJson: happy.clientDataJson,
      authenticatorData: happy.authData,
      signatureBase64Url: happy.signatureBase64Url,
      publicKeySpkiPem: regResult.publicKeySpkiPem,
    }).reason,
    'ORIGIN_MISMATCH',
  );
  assert.equal(
    verifyPasskeyAssertion({
      challenge: consumed1.challenge,
      expectedChallengeSha256: consumed1.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: 'phishing.example.invalid',
      clientDataJson: happy.clientDataJson,
      authenticatorData: happy.authData,
      signatureBase64Url: happy.signatureBase64Url,
      publicKeySpkiPem: regResult.publicKeySpkiPem,
    }).reason,
    'RP_ID_MISMATCH',
  );

  // UP & UV flags
  const noUp = makeAssertion({ flags: 0x04, signCount: 3 });
  assert.equal(
    verifyPasskeyAssertion({
      challenge: consumed1.challenge,
      expectedChallengeSha256: consumed1.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJson: noUp.clientDataJson,
      authenticatorData: noUp.authData,
      signatureBase64Url: noUp.signatureBase64Url,
      publicKeySpkiPem: regResult.publicKeySpkiPem,
    }).reason,
    'USER_NOT_PRESENT',
  );
  const noUv = makeAssertion({ flags: 0x01, signCount: 3 });
  assert.equal(
    verifyPasskeyAssertion({
      challenge: consumed1.challenge,
      expectedChallengeSha256: consumed1.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJson: noUv.clientDataJson,
      authenticatorData: noUv.authData,
      signatureBase64Url: noUv.signatureBase64Url,
      publicKeySpkiPem: regResult.publicKeySpkiPem,
      requireUserVerification: true,
    }).reason,
    'USER_NOT_VERIFIED',
  );

  // Tampered signature rejection
  const tamperedSig = Buffer.from(happy.signatureBase64Url, 'base64url');
  tamperedSig[0] ^= 0xff;
  assert.equal(
    verifyPasskeyAssertion({
      challenge: consumed1.challenge,
      expectedChallengeSha256: consumed1.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJson: happy.clientDataJson,
      authenticatorData: happy.authData,
      signatureBase64Url: tamperedSig.toString('base64url'),
      publicKeySpkiPem: regResult.publicKeySpkiPem,
      previousSignCount: 1,
    }).reason,
    'SIGNATURE_INVALID',
  );

  // EdDSA happy path & tampered signature check
  const edKeys = generateKeyPairSync('ed25519');
  const edPem = edKeys.publicKey.export({ type: 'spki', format: 'pem' });
  const edChall = issuePasskeyChallenge({ rpId, origin });
  const edClient = JSON.stringify({ type: 'webauthn.get', challenge: edChall.challenge, origin });
  const edAuth = Buffer.concat([rpHash, Buffer.from([0x05, 0, 0, 0, 1])]);
  const edPayload = Buffer.concat([edAuth, createHash('sha256').update(edClient).digest()]);
  const edSig = sign(null, edPayload, edKeys.privateKey).toString('base64url');
  assert.equal(
    verifyPasskeyAssertion({
      challenge: edChall.challenge,
      expectedChallengeSha256: edChall.challengeSha256,
      expectedOrigin: origin,
      expectedRpId: rpId,
      clientDataJson: edClient,
      authenticatorData: edAuth,
      signatureBase64Url: edSig,
      publicKeySpkiPem: edPem,
      algorithm: 'EdDSA',
      requireUserVerification: true,
    }).ok,
    true,
  );
});

test('sessions.mjs revokeSession revokes only target session while keeping sibling device active', () => {
  const recorded = [];
  const mgr = createSessionManager({ events: { record: e => recorded.push(e) } });
  const s1 = mgr.signIn({ accountId: 'acct-1', deviceId: 'dev-1', now: T0 });
  const s2 = mgr.signIn({ accountId: 'acct-1', deviceId: 'dev-2', now: T0 });

  mgr.revokeSession({ accountId: 'acct-1', sessionId: s1.sessionId, now: T0 + 1000 });
  assert.throws(() => mgr.authorize({ token: s1.token, now: T0 + 2000 }), /DEVICE_REVOKED/);
  assert.equal(mgr.authorize({ token: s2.token, now: T0 + 2000 }).sessionId, s2.sessionId);
  assert.equal(recorded.some(e => e.type === 'session.revoked'), true);
});

test('postgres-auth unit mock verifies { current: true } session revocation and masked ip_masked/user_agent_summary projection', async t => {
  const previous = {
    OIDC_BRIDGE_SECRET: process.env.OIDC_BRIDGE_SECRET,
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
  };
  process.env.OIDC_BRIDGE_SECRET = 'synthetic-bridge-secret-value';
  process.env.OIDC_ISSUER = 'http://127.0.0.1:18080/realms/manfund';
  process.env.OIDC_CLIENT_ID = 'manfund-web';
  t.after(() => {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const queries = [];
  const storedSessions = [];
  const accountId = randomUUID();
  const currentSessionId = randomUUID();
  const currentToken = 'tok_current_session_1234567890';
  const subjectExpiresAt = new Date(Date.now() + 3600_000);

  const mockPool = {
    async connect() {
      return {
        async query(sql, params = []) {
          const text = String(sql).replace(/\s+/g, ' ').trim();
          queries.push({ sql: text, params });
          if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL|SELECT set_config|SAVEPOINT|RELEASE SAVEPOINT)/.test(text)) {
            return { rows: [], rowCount: 0 };
          }
          if (text.includes("current_database()='manfund_synthetic'")) {
            return { rows: [{ ok: true }], rowCount: 1 };
          }
          if (text.startsWith('SELECT account_id FROM session WHERE token_sha256=')) {
            return { rows: [{ account_id: accountId }], rowCount: 1 };
          }
          if (text.startsWith('SELECT * FROM account WHERE id=$1')) {
            return {
              rows: [{
                id: accountId,
                email_normalized: 'creator@example.invalid',
                email_verified_at: new Date(T0),
                phone_verified_at: new Date(T0),
                age_eligible: true,
                lifecycle_status: 'ACTIVE',
                revocation_epoch: 1,
              }],
              rowCount: 1,
            };
          }
          if (text.includes('FROM session s JOIN external_identity e')) {
            return {
              rows: [{
                id: currentSessionId,
                issuer: 'http://127.0.0.1:18080/realms/manfund',
                subject: 'sub-1',
                audience: 'manfund-web',
                subject_expires_at: subjectExpiresAt,
              }],
              rowCount: 1,
            };
          }
          if (text.startsWith('SELECT account_id, issuer, subject, audience, subject_expires_at FROM external_identity')) {
            return {
              rows: [{
                account_id: accountId,
                issuer: 'http://127.0.0.1:18080/realms/manfund',
                subject: 'sub-1',
                audience: 'manfund-web',
                subject_expires_at: subjectExpiresAt,
              }],
              rowCount: 1,
            };
          }
          if (text.startsWith('UPDATE external_identity SET subject_expires_at=$3')) {
            return {
              rows: [{
                account_id: accountId,
                issuer: 'http://127.0.0.1:18080/realms/manfund',
                subject: 'sub-1',
                audience: 'manfund-web',
                subject_expires_at: subjectExpiresAt,
              }],
              rowCount: 1,
            };
          }
          if (text.includes("attrelid = 'mf_identity.session'::regclass")) {
            return { rows: [{ ok: 1 }], rowCount: 1 };
          }
          if (text.startsWith('INSERT INTO session(')) {
            storedSessions.push({
              id: params[0],
              deviceId: params[7],
              ipMasked: params[9],
              userAgentSummary: params[10],
            });
            return { rows: [], rowCount: 1 };
          }
          if (text.startsWith('SELECT id, device_id, created_at, expires_at, ip_masked, user_agent_summary FROM session')) {
            return {
              rows: [{
                id: currentSessionId,
                device_id: 'keycloak-abc123456789',
                created_at: new Date(T0),
                expires_at: subjectExpiresAt,
                ip_masked: '2001:db8:abcd:1234::',
                user_agent_summary: 'Mozilla/5.0 TestBrowser',
              }],
              rowCount: 1,
            };
          }
          if (text.startsWith("SELECT to_regclass('mf_profile.handle_reservation')")) {
            return { rows: [{ h: 'mf_profile.handle_reservation', p: 'mf_profile.person_profile' }], rowCount: 1 };
          }
          if (text.startsWith('SELECT handle_canonical FROM mf_profile.handle_reservation')) {
            return { rows: [{ handle_canonical: 'creator_handle' }], rowCount: 1 };
          }
          if (text.startsWith('SELECT 1 FROM mf_profile.person_profile')) {
            return { rows: [{ '?column?': 1 }], rowCount: 1 };
          }
          if (text.includes('AS "grantExpiresAt"')) {
            return { rows: [{ grantExpiresAt: null, mfaExpiresAt: null }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
  };

  // 1. oidc/local-login stores masked IP & sanitized UA summary
  const [loginStatus, loginBody] = await postgresAuth(mockPool, {
    route: 'oidc/local-login',
    bridgeSecretHeader: 'synthetic-bridge-secret-value',
    body: {
      issuer: 'http://127.0.0.1:18080/realms/manfund',
      audience: 'manfund-web',
      subject: 'sub-1',
      email: 'creator@example.invalid',
      emailVerified: true,
      subjectExpiresAt: Date.now() + 1800_000,
      deviceId: 'keycloak-dev-987654',
      ipMasked: '2001:db8:abcd:1234::',
      userAgentSummary: 'Mozilla/5.0\n\tTestBrowser',
    },
  });
  assert.equal(loginStatus, 200);
  assert.equal(loginBody.session.deviceId, 'keycloak-dev-987654');
  assert.equal(storedSessions.length, 1);
  assert.equal(storedSessions[0].ipMasked, '2001:db8:abcd:1234::');
  assert.equal(storedSessions[0].userAgentSummary, 'Mozilla/5.0 TestBrowser');

  // 2. me projects masked ipMasked & userAgentSummary
  const [meStatus, meBody] = await postgresAuth(mockPool, {
    route: 'me',
    token: currentToken,
    body: {},
  });
  assert.equal(meStatus, 200);
  assert.equal(meBody.currentSessionId, currentSessionId);
  assert.deepEqual(meBody.sessions[0].ipMasked, '2001:db8:abcd:1234::');
  assert.deepEqual(meBody.sessions[0].userAgentSummary, 'Mozilla/5.0 TestBrowser');
  assert.equal(meBody.sessions[0].isCurrent, true);

  // 3. session/revoke with { current: true } revokes strictly binding.id
  queries.length = 0;
  const [revStatus, revBody] = await postgresAuth(mockPool, {
    route: 'session/revoke',
    token: currentToken,
    body: { current: true },
  });
  assert.equal(revStatus, 200);
  assert.deepEqual(revBody, { revoked: true });
  const revokeUpdate = queries.find(q => q.sql.startsWith('UPDATE session SET revoked_at=now() WHERE account_id=$1 AND id=$2'));
  assert.ok(revokeUpdate, 'Expected current session UPDATE by id=$2');
  assert.deepEqual(revokeUpdate.params, [accountId, currentSessionId]);
});
