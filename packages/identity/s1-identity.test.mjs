import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import {
  evaluateAbacPolicies,
  evaluateAgeAssurance,
  validateRelMeUrl,
  verifyTurnstilePort,
} from './abac.mjs';
import {
  issuePasskeyChallenge,
  verifyPasskeyAssertion,
  verifyPkceCodeVerifier,
} from './webauthn.mjs';

test('WebAuthn ES256 assertion verifies valid signature and rejects origin/rp/replay/signCount', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spkiPem = publicKey.export({ type: 'spki', format: 'pem' });
  const issued = issuePasskeyChallenge({ rpId: 'manfund.example.invalid', origin: 'https://manfund.example.invalid' });

  const clientDataJson = JSON.stringify({
    type: 'webauthn.get',
    challenge: issued.challenge,
    origin: 'https://manfund.example.invalid',
  });
  const rpHash = createHash('sha256').update('manfund.example.invalid').digest();
  const authData = Buffer.concat([rpHash, Buffer.from([0x01, 0, 0, 0, 2])]); // UP=1, count=2
  const payload = Buffer.concat([authData, createHash('sha256').update(clientDataJson).digest()]);
  const signature = sign('SHA256', payload, privateKey).toString('base64url');

  // Happy path
  const ok = verifyPasskeyAssertion({
    challenge: issued.challenge,
    expectedChallengeSha256: issued.challengeSha256,
    expectedOrigin: 'https://manfund.example.invalid',
    expectedRpId: 'manfund.example.invalid',
    clientDataJson,
    authenticatorData: authData,
    signatureBase64Url: signature,
    publicKeySpkiPem: spkiPem,
    previousSignCount: 1,
    newSignCount: 2,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.nextSignCount, 2);

  // Failure paths: origin mismatch, signCount regression (parsed from authData), UV flag missing, allowlist block
  assert.throws(
    () => issuePasskeyChallenge({ rpId: 'evil.invalid', origin: 'https://evil.invalid', allowedRpIds: ['manfund.example.invalid'] }),
    /INVALID_WEBAUTHN_RP_ID/,
  );
  assert.throws(
    () => issuePasskeyChallenge({ rpId: 'manfund.example.invalid', origin: 'https://evil.invalid', allowedOrigins: ['https://manfund.example.invalid'] }),
    /INVALID_WEBAUTHN_ORIGIN/,
  );
  assert.equal(verifyPasskeyAssertion({
    challenge: issued.challenge,
    expectedChallengeSha256: issued.challengeSha256,
    expectedOrigin: 'https://evil.invalid',
    expectedRpId: 'manfund.example.invalid',
    clientDataJson,
    authenticatorData: authData,
    signatureBase64Url: signature,
    publicKeySpkiPem: spkiPem,
  }).reason, 'ORIGIN_MISMATCH');

  assert.equal(verifyPasskeyAssertion({
    challenge: issued.challenge,
    expectedChallengeSha256: issued.challengeSha256,
    expectedOrigin: 'https://manfund.example.invalid',
    expectedRpId: 'manfund.example.invalid',
    clientDataJson,
    authenticatorData: authData,
    signatureBase64Url: signature,
    publicKeySpkiPem: spkiPem,
    previousSignCount: 5,
  }).reason, 'SIGN_COUNT_REGRESSION');

  assert.equal(verifyPasskeyAssertion({
    challenge: issued.challenge,
    expectedChallengeSha256: issued.challengeSha256,
    expectedOrigin: 'https://manfund.example.invalid',
    expectedRpId: 'manfund.example.invalid',
    clientDataJson,
    authenticatorData: authData,
    signatureBase64Url: signature,
    publicKeySpkiPem: spkiPem,
    requireUserVerification: true,
  }).reason, 'USER_NOT_VERIFIED');
});

test('PKCE S256 verifier accepts matching verifier and rejects tamper', () => {
  const verifier = 'a'.repeat(48);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  assert.equal(verifyPkceCodeVerifier(verifier, challenge), true);
  assert.equal(verifyPkceCodeVerifier('b'.repeat(48), challenge), false);
  assert.equal(verifyPkceCodeVerifier('short', challenge), false);
});

test('ABAC policy engine enforces deny-wins and blocks prototype traversal', () => {
  const policies = [
    { name: 'allow-member', priority: 10, effect: 'ALLOW', conditions: { attr: 'user.role', op: 'in', value: ['member', 'owner'] } },
    { name: 'deny-suspended', priority: 50, effect: 'DENY', conditions: { attr: 'user.status', op: 'eq', value: 'SUSPENDED' } },
  ];
  assert.equal(evaluateAbacPolicies(policies, { user: { role: 'member', status: 'ACTIVE' } }).allowed, true);
  assert.equal(evaluateAbacPolicies(policies, { user: { role: 'member', status: 'SUSPENDED' } }).decision, 'DENY');
  assert.equal(evaluateAbacPolicies(policies, { user: { role: 'guest', status: 'ACTIVE' } }).decision, 'DENY_DEFAULT');
  // Prototype traversal attempt safely returns DENY_DEFAULT
  assert.equal(
    evaluateAbacPolicies(
      [{ name: 'bad', effect: 'ALLOW', conditions: { attr: '__proto__.polluted', op: 'exists' } }],
      {},
    ).allowed,
    false,
  );
});

test('Age assurance enforces ADR-014 18+ and ADR-019 no-biometrics, Turnstile fails closed, rel=me blocks SSRF', async () => {
  assert.throws(() => evaluateAgeAssurance({ ageYears: 25, biometricRequested: true }), /ADR_019_BIOMETRIC_FORBIDDEN/);
  assert.equal(evaluateAgeAssurance({ ageYears: 16 }).status, 'BLOCKED_UNDERAGE');
  assert.equal(evaluateAgeAssurance({ ageYears: 25, osAdultSignal: true }).status, 'ASSURED_ADULT');
  assert.equal(evaluateAgeAssurance({ ageYears: 25, inviteVerified: true }).biometricCollected, false);

  const turnstile = await verifyTurnstilePort({ token: 'tok', secretKey: '' });
  assert.equal(turnstile.enabled, false);
  assert.equal(turnstile.verified, false);

  assert.equal(validateRelMeUrl('https://creator.example/me').ok, true);
  assert.equal(validateRelMeUrl('http://creator.example/me').reason, 'HTTPS_REQUIRED');
  assert.equal(validateRelMeUrl('https://127.0.0.1/secret').reason, 'PRIVATE_HOST_BLOCKED');
  assert.equal(validateRelMeUrl('https://169.254.169.254/latest').reason, 'PRIVATE_HOST_BLOCKED');
  assert.equal(validateRelMeUrl('https://0.0.0.0/x').reason, 'PRIVATE_HOST_BLOCKED');
  assert.equal(validateRelMeUrl('https://100.64.0.1/x').reason, 'PRIVATE_HOST_BLOCKED');
  assert.equal(validateRelMeUrl('https://2130706433/x').reason, 'PRIVATE_HOST_BLOCKED');
  assert.equal(validateRelMeUrl('https://0x7f000001/x').reason, 'PRIVATE_HOST_BLOCKED');
  assert.equal(validateRelMeUrl('https://0177.0.0.1/x').reason, 'PRIVATE_HOST_BLOCKED');
  assert.equal(validateRelMeUrl('https://user:pass@creator.example/me').reason, 'CREDENTIALS_FORBIDDEN');
});
