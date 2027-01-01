import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import test from 'node:test';
import {
  computeServerAgeAssuranceState,
  evaluateAbacWithImports,
  preserveSystemManagedFields,
  redactPolicyExpressions,
} from './abac.mjs';
import {
  ALL_23_FLAGS,
  decodePermissionsMask,
  encodePermissionsMask,
  hasPermission,
  mergeRoleMasks,
  PERMISSION_FLAGS,
  validateRoleMutation,
} from './rbac.mjs';
import {
  issuePasskeyChallenge,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from './webauthn.mjs';
import { extractRelMeMatch, isPublicIpAddress } from '../profile/rel-me-worker.mjs';

// Minimal CBOR encoder for test attestationObject construction (RFC 8949 subset)
function cborHead(major, n) {
  const m = major << 5;
  if (n < 24) return Buffer.from([m | n]);
  if (n < 256) return Buffer.from([m | 24, n]);
  const buf = Buffer.alloc(3);
  buf[0] = m | 25;
  buf.writeUInt16BE(n, 1);
  return buf;
}
function cborEncode(val) {
  if (Buffer.isBuffer(val)) return Buffer.concat([cborHead(2, val.length), val]);
  if (typeof val === 'string') {
    const b = Buffer.from(val, 'utf8');
    return Buffer.concat([cborHead(3, b.length), b]);
  }
  if (typeof val === 'number') {
    if (val >= 0) return cborHead(0, val);
    return cborHead(1, -1 - val);
  }
  if (val instanceof Map) {
    const parts = [cborHead(5, val.size)];
    for (const [k, v] of val.entries()) {
      parts.push(cborEncode(k), cborEncode(v));
    }
    return Buffer.concat(parts);
  }
  throw new Error(`Unsupported test CBOR value: ${typeof val}`);
}

export function buildTestEs256PasskeyFixture({ rpId = 'localhost', origin = 'http://127.0.0.1:3000', challenge }) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const coseKey = new Map([
    [1, 2], // kty: EC2
    [3, -7], // alg: ES256
    [-1, 1], // crv: P-256
    [-2, x],
    [-3, y],
  ]);
  const coseBytes = cborEncode(coseKey);
  const credentialId = randomBytes(16);
  const lenBuf = Buffer.alloc(2);
  lenBuf.writeUInt16BE(credentialId.length, 0);
  const rpHash = createHash('sha256').update(rpId).digest();
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(0, 0);
  // flags: UP (0x01) | UV (0x04) | AT (0x40)
  const authData = Buffer.concat([rpHash, Buffer.from([0x45]), signCountBuf, Buffer.alloc(16, 0xaa), lenBuf, credentialId, coseBytes]);
  const attestationObject = cborEncode(new Map([
    ['fmt', 'none'],
    ['attStmt', new Map()],
    ['authData', authData],
  ])).toString('base64url');
  const clientDataJson = JSON.stringify({ type: 'webauthn.create', challenge, origin });

  const makeAssertion = (assertChallenge, nextSignCount) => {
    const aSign = Buffer.alloc(4);
    aSign.writeUInt32BE(nextSignCount, 0);
    const aData = Buffer.concat([rpHash, Buffer.from([0x05]), aSign]);
    const aClient = JSON.stringify({ type: 'webauthn.get', challenge: assertChallenge, origin });
    const signed = Buffer.concat([aData, createHash('sha256').update(aClient).digest()]);
    const sig = sign('SHA256', signed, privateKey).toString('base64url');
    return {
      clientDataJson: aClient,
      authenticatorData: aData.toString('base64url'),
      signatureBase64Url: sig,
    };
  };

  return {
    credentialId: credentialId.toString('base64url'),
    attestationObject,
    clientDataJson,
    publicKeySpkiPem: publicKey.export({ type: 'spki', format: 'pem' }),
    makeAssertion,
  };
}

test('WebAuthn COSE registration + assertion + UV + signCount monotonicity', () => {
  const issued = issuePasskeyChallenge({ rpId: 'localhost', origin: 'http://127.0.0.1:3000' });
  const fx = buildTestEs256PasskeyFixture({ challenge: issued.challenge });

  const reg = verifyPasskeyRegistration({
    challenge: issued.challenge,
    expectedChallengeSha256: issued.challengeSha256,
    expectedOrigin: 'http://127.0.0.1:3000',
    expectedRpId: 'localhost',
    clientDataJson: fx.clientDataJson,
    attestationObjectBase64Url: fx.attestationObject,
    requireUserVerification: true,
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.algorithm, 'ES256');
  assert.equal(reg.credentialId, fx.credentialId);

  const loginChal = issuePasskeyChallenge({ rpId: 'localhost', origin: 'http://127.0.0.1:3000' });
  const goodAssert = fx.makeAssertion(loginChal.challenge, 3);
  const ok = verifyPasskeyAssertion({
    challenge: loginChal.challenge,
    expectedChallengeSha256: loginChal.challengeSha256,
    expectedOrigin: 'http://127.0.0.1:3000',
    expectedRpId: 'localhost',
    ...goodAssert,
    publicKeySpkiPem: reg.publicKeySpkiPem,
    previousSignCount: 1,
    requireUserVerification: true,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.nextSignCount, 3);

  const regressed = fx.makeAssertion(loginChal.challenge, 2);
  assert.equal(verifyPasskeyAssertion({
    challenge: loginChal.challenge,
    expectedChallengeSha256: loginChal.challengeSha256,
    expectedOrigin: 'http://127.0.0.1:3000',
    expectedRpId: 'localhost',
    ...regressed,
    publicKeySpkiPem: reg.publicKeySpkiPem,
    previousSignCount: 3,
  }).reason, 'SIGN_COUNT_REGRESSION');
});

test('RBAC 23-bit bitmask encoding, merging, and escalation guard', () => {
  const mask = encodePermissionsMask(['view_audit_log', 'manage_reports']);
  assert.equal(hasPermission(mask, 'view_audit_log'), true);
  assert.equal(hasPermission(mask, 'administrator'), false);
  assert.deepEqual(decodePermissionsMask(mask).sort(), ['manage_reports', 'view_audit_log']);
  assert.equal(mergeRoleMasks([PERMISSION_FLAGS.view_dashboard, mask]) & PERMISSION_FLAGS.view_dashboard, PERMISSION_FLAGS.view_dashboard);
  assert.ok(ALL_23_FLAGS > 0);

  const deniedNon2fa = validateRoleMutation({
    isGovernanceRoot: true,
    actorHas2fa: false,
    targetRole: { slug: 'mod_role', displayName: 'Moderator', permissions: ['manage_reports'], require2fa: true },
  });
  assert.equal(deniedNon2fa.ok, false);

  const deniedDefaultAdmin = validateRoleMutation({
    isGovernanceRoot: true,
    actorHas2fa: true,
    targetRole: { slug: 'creator_default', displayName: 'Default', permissions: ['administrator'], position: -1 },
  });
  assert.equal(deniedDefaultAdmin.ok, false);
});

test('ABAC preserveSystemManagedFields, redaction, imports DENY-wins, and server age assurance', () => {
  const stored = { id: 'p1', name: 'Vault lock', imports: ['imp0'], scope: 'vault', scope_id: 's1', resource_type: 'vault', effect: 'DENY' };
  const merged = preserveSystemManagedFields(stored, { name: 'Renamed', scope: 'global', scopeId: 'evil', imports: ['hijack'] });
  assert.equal(merged.scope, 'vault');
  assert.equal(merged.scopeId, 's1');
  assert.deepEqual(merged.imports, ['imp0']);

  const redacted = redactPolicyExpressions(
    { name: 'Hidden', conditions: { attr: 'user.clearance', op: 'eq', value: 'TOP' } },
    { isSystemAdmin: false, maskAttributes: true, callerAttrs: {} },
  );
  assert.notEqual(redacted.conditions?.value, 'TOP');

  const policiesById = new Map([
    ['imp1', { id: 'imp1', name: 'Deny suspended', effect: 'DENY', enabled: true, priority: 10, conditions: { attr: 'user.suspended', op: 'eq', value: true } }],
  ]);
  const sim = evaluateAbacWithImports({
    policy: { id: 'p2', name: 'Allow active', effect: 'ALLOW', enabled: true, priority: 5, imports: ['imp1'], conditions: { attr: 'user.role', op: 'eq', value: 'member' } },
    policiesById,
    context: { user: { role: 'member', suspended: true } },
  });
  assert.equal(sim.allowed, false);
  assert.equal(sim.decision, 'DENY');

  const aa = computeServerAgeAssuranceState({ assurance_status: 'ASSURED_ADULT', source_signal: 'REVIEWER_OVERRIDE' }, { min_age: 18, aa_required: true });
  assert.equal(aa.biometricCollected, false);
  assert.equal(aa.status, 'ASSURED_ADULT');
  assert.equal(aa.access, 'FULL');
  assert.equal(aa.terminal, true);
});

test('rel=me worker SSRF IP guard and HTML link matcher', () => {
  assert.equal(isPublicIpAddress('93.184.216.34'), true);
  assert.equal(isPublicIpAddress('127.0.0.1'), false);
  assert.equal(isPublicIpAddress('10.0.0.1'), false);
  assert.equal(isPublicIpAddress('100.64.0.1'), false);
  assert.equal(isPublicIpAddress('169.254.169.254'), false);
  assert.equal(isPublicIpAddress('::1'), false);
  assert.equal(isPublicIpAddress('::ffff:127.0.0.1'), false);

  const html = `<html><head><link rel="me" href="http://127.0.0.1:3000/u/maya"></head></html>`;
  const matched = extractRelMeMatch(html, 'https://maya.example/', ['http://127.0.0.1:3000/u/maya']);
  assert.equal(matched, 'http://127.0.0.1:3000/u/maya');
  const miss = extractRelMeMatch('<html><head><a href="http://127.0.0.1:3000/u/maya">no rel</a></head></html>', 'https://maya.example/', ['http://127.0.0.1:3000/u/maya']);
  assert.equal(miss, null);
});
