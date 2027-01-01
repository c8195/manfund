import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  computeAuditAnchorDigest,
  computePgAuditEntryHash,
  verifyPgAuditChain,
} from './audit.mjs';
import {
  KeyRing,
  computeBlindIndex,
  reencryptBatch,
  reencryptEnvelope,
} from './crypto-envelope.mjs';
import {
  createEgressFetch,
  validateOutboundEgressUrl,
} from './egress.mjs';
import {
  authorizeMetricsRequest,
  extractClientIp,
  isTrustedHttpsRequest,
  maskIpForRateLimit,
  maskIpv6To64,
  resolveTrustedRequestOrigin,
} from './http-middleware.mjs';
import { createMtlsServerOptions, loadMtlsConfig } from './mtls.mjs';
import {
  TEST_FAIL_TOKEN,
  TEST_PASS_TOKEN,
  evaluateBotHeuristics,
  verifyTurnstileToken,
} from './turnstile.mjs';
import {
  AuthSessionRevokeSchema,
  CspReportSchema,
  HandleSchema,
  PaginationQuerySchema,
  SafeSlugSchema,
  TurnstileVerifySchema,
  UuidSchema,
  parseWithSchema,
} from './validation.mjs';
import { validateObjectStorageEndpoint } from '../uploads/object-storage.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

test('trusted proxy & IPv6 /64 masking protect NextRequest and Node IncomingMessage against header spoofing', () => {
  // 1. NextRequest-like object (Web Headers, NO .socket) fails closed by default
  const nextReqSpoof = {
    url: 'http://manfund.example.invalid/api/proxy/auth/me',
    headers: new Headers({
      host: 'manfund.example.invalid',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'evil.example.invalid',
      'x-forwarded-for': '203.0.113.9, 10.0.0.5',
    }),
  };
  assert.equal(isTrustedHttpsRequest(nextReqSpoof, { env: {} }), false);
  assert.equal(extractClientIp(nextReqSpoof, { env: {} }), '127.0.0.1');
  assert.deepEqual(resolveTrustedRequestOrigin(nextReqSpoof, { env: {} }), {
    protocol: 'http:',
    host: 'manfund.example.invalid',
    origin: 'http://manfund.example.invalid',
    isHttps: false,
  });

  // Trusted ONLY when TRUST_PROXY=1 or MANFUND_TRUSTED_REVERSE_PROXY=1
  for (const proxyEnv of [{ TRUST_PROXY: '1' }, { MANFUND_TRUSTED_REVERSE_PROXY: '1' }]) {
    assert.equal(isTrustedHttpsRequest(nextReqSpoof, { env: proxyEnv }), true);
    assert.equal(extractClientIp(nextReqSpoof, { env: proxyEnv }), '10.0.0.5');
    assert.equal(
      resolveTrustedRequestOrigin(nextReqSpoof, { env: proxyEnv }).origin,
      'https://evil.example.invalid',
    );
  }

  // 2. Node IncomingMessage-like object checks req.socket.remoteAddress against TRUSTED_PROXY_CIDRS
  const untrustedNodeReq = {
    url: '/api/v1/auth/me',
    socket: { remoteAddress: '198.51.100.44' },
    headers: {
      host: 'api.manfund.invalid',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '192.0.2.10',
    },
  };
  assert.equal(isTrustedHttpsRequest(untrustedNodeReq, { env: { TRUSTED_PROXY_CIDRS: '10.0.0.0/8, ::1/128' } }), false);
  assert.equal(extractClientIp(untrustedNodeReq, { env: { TRUSTED_PROXY_CIDRS: '10.0.0.0/8, ::1/128' } }), '198.51.100.44');

  // Trusted proxy hop walk right-to-left: stops at first untrusted hop (ignores spoofed leftmost IP)
  const trustedNodeReq = {
    url: '/api/v1/auth/me',
    socket: { remoteAddress: '10.2.3.4' },
    headers: {
      host: 'internal:3001',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.manfund.invalid',
      'x-forwarded-for': '1.2.3.4, 198.51.100.77, 10.2.3.5',
    },
  };
  const cidrEnv = { TRUSTED_PROXY_CIDRS: '10.0.0.0/8, 2001:db8:1::/48' };
  assert.equal(isTrustedHttpsRequest(trustedNodeReq, { env: cidrEnv }), true);
  assert.equal(extractClientIp(trustedNodeReq, { env: cidrEnv }), '198.51.100.77');
  assert.equal(resolveTrustedRequestOrigin(trustedNodeReq, { env: cidrEnv }).origin, 'https://app.manfund.invalid');

  // 3. maskIpv6To64 & maskIpForRateLimit
  assert.equal(maskIpv6To64('2001:db8:abcd:1234:5678:9abc:def0:1'), '2001:db8:abcd:1234::');
  assert.equal(maskIpv6To64('[2001:0db8:0001:0002:ffff::42]'), '2001:db8:1:2::');
  assert.equal(maskIpForRateLimit('::ffff:192.0.2.15'), '192.0.2.15');
  assert.equal(maskIpForRateLimit('2001:db8:1111:2222:aaaa:bbbb:cccc:dddd'), '2001:db8:1111:2222::');
});

test('authorizeMetricsRequest enforces bearer auth in staging/live and loopback-only in local mode (B-04)', () => {
  // Staging/live without METRICS_BEARER_TOKEN fails closed (401)
  for (const env of [{ MANFUND_MODE: 'staging' }, { MANFUND_MODE: 'live' }, { MANFUND_ENV: 'live' }]) {
    const res = authorizeMetricsRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }, env);
    assert.equal(res.allowed, false);
    assert.equal(res.status, 401);
    assert.equal(res.code, 'METRICS_AUTH_REQUIRED');
  }

  // Configured bearer token: missing -> 401, wrong -> 403, valid -> 200
  const bearerEnv = { MANFUND_MODE: 'live', METRICS_BEARER_TOKEN: 'metrics-secret-token-value' };
  assert.equal(authorizeMetricsRequest({ headers: {} }, bearerEnv).status, 401);
  assert.equal(authorizeMetricsRequest({ headers: { authorization: 'Bearer wrong-token' } }, bearerEnv).status, 403);
  assert.equal(authorizeMetricsRequest({ headers: { authorization: 'Bearer metrics-secret-token-value' } }, bearerEnv).allowed, true);

  // Local mode without bearer token: loopback allowed, non-loopback & forwarded external rejected
  assert.equal(authorizeMetricsRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }, {}).allowed, true);
  assert.equal(authorizeMetricsRequest({ socket: { remoteAddress: '::1' }, headers: {} }, {}).allowed, true);
  assert.equal(authorizeMetricsRequest({ socket: { remoteAddress: '10.0.0.5' }, headers: {} }, {}).status, 403);
  assert.equal(
    authorizeMetricsRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '203.0.113.5' } }, {}).status,
    403,
  );
  // Array-valued X-Forwarded-For headers must be normalized identically (never bypassed)
  assert.deepEqual(
    authorizeMetricsRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': ['8.8.8.8'] } }, {}),
    { allowed: false, status: 403, code: 'METRICS_FORBIDDEN' },
  );
  assert.deepEqual(
    authorizeMetricsRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': ['127.0.0.1', '8.8.8.8'] } }, {}),
    { allowed: false, status: 403, code: 'METRICS_FORBIDDEN' },
  );
  assert.deepEqual(
    authorizeMetricsRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': ['127.0.0.1'] } }, {}),
    { allowed: true, status: 200, code: 'OK' },
  );
});

test('validation.mjs strict zod schemas accept valid inputs and reject invalid or extra fields (#62)', () => {
  const validUuid = '550E8400-E29B-41D4-A716-446655440000';
  assert.equal(parseWithSchema(UuidSchema, validUuid).data, validUuid.toLowerCase());
  assert.equal(parseWithSchema(UuidSchema, 'not-a-uuid').ok, false);

  assert.equal(parseWithSchema(HandleSchema, '  Creator_One-2  ').data, 'creator_one-2');
  assert.equal(parseWithSchema(HandleSchema, 'ab').ok, false);
  assert.equal(parseWithSchema(HandleSchema, 'bad handle!').ok, false);

  assert.equal(parseWithSchema(SafeSlugSchema, 'my-film-project-1').data, 'my-film-project-1');
  assert.equal(parseWithSchema(SafeSlugSchema, '../escape').ok, false);

  const pageOk = parseWithSchema(PaginationQuerySchema, { limit: '10', cursor: 'abc' });
  assert.deepEqual(pageOk.data, { limit: 10, cursor: 'abc' });
  assert.equal(parseWithSchema(PaginationQuerySchema, { limit: 101 }).ok, false);
  assert.equal(parseWithSchema(PaginationQuerySchema, { limit: 10, extra: true }).ok, false);

  assert.equal(
    parseWithSchema(CspReportSchema, { 'csp-report': { 'document-uri': 'https://a.invalid/', 'effective-directive': 'script-src' } }).ok,
    true,
  );
  assert.equal(
    parseWithSchema(CspReportSchema, { 'csp-report': { 'document-uri': 'https://a.invalid/' }, extra: 1 }).ok,
    false,
  );
  assert.equal(
    parseWithSchema(CspReportSchema, [{ type: 'csp-violation', body: { effectiveDirective: 'img-src' } }]).ok,
    true,
  );

  assert.equal(parseWithSchema(TurnstileVerifySchema, { token: 'tok', remoteIp: '127.0.0.1' }).ok, true);
  assert.equal(parseWithSchema(TurnstileVerifySchema, { token: 'tok', extra: 'no' }).ok, false);

  assert.equal(parseWithSchema(AuthSessionRevokeSchema, { current: true }).ok, true);
  assert.equal(parseWithSchema(AuthSessionRevokeSchema, { deviceId: 'dev-1' }).ok, true);
  assert.equal(parseWithSchema(AuthSessionRevokeSchema, {}).ok, false);
  assert.equal(parseWithSchema(AuthSessionRevokeSchema, { current: true, unexpected: 1 }).ok, false);
});

test('audit.mjs and tools/verify-audit-chain.mjs verify hash chains, compute anchor digests, and detect tamper (#89)', () => {
  const genesis = '0'.repeat(64);
  const row1Core = {
    seq: 1,
    id: randomUUID(),
    actor_id: 'actor-1',
    scope: 'auth',
    action: 'session.created',
    result: 'ALLOW',
    reason: 'oidc login',
    prev_hash: genesis,
  };
  const row1 = { ...row1Core, entry_hash: computePgAuditEntryHash(row1Core) };

  const row2Core = {
    seq: 2,
    id: randomUUID(),
    actor_id: 'actor-1',
    scope: 'vault',
    action: 'doc.viewed',
    result: 'ALLOW',
    reason: 'participant check',
    prev_hash: row1.entry_hash,
  };
  const row2 = { ...row2Core, entry_hash: computePgAuditEntryHash(row2Core) };

  const verified = verifyPgAuditChain([row1, row2]);
  assert.equal(verified.ok, true);
  assert.equal(verified.count, 2);
  assert.equal(verified.firstSeq, 1);
  assert.equal(verified.lastSeq, 2);
  assert.equal(verified.tipHash, row2.entry_hash);

  // Tamper entry -> ENTRY_HASH_MISMATCH; break link -> PREV_HASH_MISMATCH; out-of-order -> SEQ_OUT_OF_ORDER
  const tamperedRow = { ...row2, reason: 'tampered' };
  assert.equal(verifyPgAuditChain([row1, tamperedRow]).reason, 'ENTRY_HASH_MISMATCH');
  assert.equal(verifyPgAuditChain([row1, { ...row2, prev_hash: 'f'.repeat(64) }]).reason, 'PREV_HASH_MISMATCH');
  assert.equal(verifyPgAuditChain([row2, row1], { initialPrevHash: row1.entry_hash }).reason, 'SEQ_OUT_OF_ORDER');

  // Anchor digest determinism (SHA-256 and HMAC-SHA256)
  const anchorA = computeAuditAnchorDigest({
    firstSeq: 1,
    lastSeq: 2,
    count: 2,
    tipHash: row2.entry_hash,
    anchoredAt: '2026-12-29T00:00:00.000Z',
  });
  const anchorB = computeAuditAnchorDigest({
    firstSeq: 1,
    lastSeq: 2,
    count: 2,
    tipHash: row2.entry_hash,
    anchoredAt: '2026-12-29T00:00:00.000Z',
  });
  const anchorHmac = computeAuditAnchorDigest({
    firstSeq: 1,
    lastSeq: 2,
    count: 2,
    tipHash: row2.entry_hash,
    anchoredAt: '2026-12-29T00:00:00.000Z',
    hmacSecret: 'synthetic-anchor-hmac-secret',
  });
  assert.match(anchorA, /^[0-9a-f]{64}$/);
  assert.equal(anchorA, anchorB);
  assert.notEqual(anchorHmac, anchorA);

  // CLI execution: --file pass + tampered JSON non-zero exit
  const dir = mkdtempSync(join(tmpdir(), 'mf-audit-cli-'));
  try {
    const validPath = join(dir, 'valid.json');
    const tamperedPath = join(dir, 'tampered.json');
    writeFileSync(validPath, JSON.stringify({ rows: [row1, row2], anchoredAt: '2026-12-29T00:00:00.000Z' }));
    writeFileSync(tamperedPath, JSON.stringify({ rows: [row1, tamperedRow] }));

    const okOut = execFileSync(process.execPath, ['tools/verify-audit-chain.mjs', '--file', validPath], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    const okParsed = JSON.parse(okOut.trim());
    assert.equal(okParsed.ok, true);
    assert.equal(okParsed.anchorDigest, anchorA);

    let failedExit = null;
    try {
      execFileSync(process.execPath, ['tools/verify-audit-chain.mjs', '--file', tamperedPath], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (err) {
      failedExit = err;
    }
    assert.ok(failedExit && failedExit.status !== 0, 'Tampered audit chain CLI must exit non-zero');
    assert.equal(JSON.parse(String(failedExit.stdout).trim()).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('crypto-envelope.mjs KeyRing.fromEnv, blind index, and batch re-encryption (#82, #113)', async () => {
  // Missing keys: local -> null, staging/live -> throws ENVELOPE_KEYS_NOT_CONFIGURED
  assert.equal(KeyRing.fromEnv({}), null);
  assert.throws(() => KeyRing.fromEnv({ MANFUND_MODE: 'staging' }), /ENVELOPE_KEYS_NOT_CONFIGURED/);
  assert.throws(() => KeyRing.fromEnv({ MANFUND_ENV: 'live' }), /ENVELOPE_KEYS_NOT_CONFIGURED/);

  const k1Hex = randomBytes(32).toString('hex');
  const k2B64 = randomBytes(32).toString('base64');
  const ring = KeyRing.fromEnv({
    MANFUND_MODE: 'live',
    MANFUND_ENVELOPE_KEY_v1: `hex:${k1Hex}`,
    MANFUND_ENVELOPE_KEY_v2: `base64:${k2B64}`,
    MANFUND_ENVELOPE_KEY_ACTIVE_ID: 'v1',
  });
  assert.equal(ring.activeKeyId, 'v1');
  assert.deepEqual(ring.listKeyIds().sort(), ['v1', 'v2']);

  // Blind index determinism & context/key separation
  const idxKey1 = randomBytes(32);
  const idxKey2 = randomBytes(32);
  const b1 = computeBlindIndex('creator@example.invalid', { key: idxKey1, context: 'account.email' });
  const b2 = computeBlindIndex('creator@example.invalid', { key: idxKey1, context: 'account.email' });
  const bOtherCtx = computeBlindIndex('creator@example.invalid', { key: idxKey1, context: 'account.phone' });
  const bOtherKey = computeBlindIndex('creator@example.invalid', { key: idxKey2, context: 'account.email' });
  assert.equal(b1, b2);
  assert.equal(b1.length, 32);
  assert.notEqual(b1, bOtherCtx);
  assert.notEqual(b1, bOtherKey);
  assert.throws(() => computeBlindIndex('x', { key: 'short' }), /INVALID_BLIND_INDEX_KEY/);

  // Re-encryption & batch rotation
  const oldEnv = ring.encrypt('sensitive-payout-note', 'aad:1');
  assert.equal(oldEnv.keyId, 'v1');
  ring.rotate('v2', Buffer.from(k2B64, 'base64'));
  const rotatedSingle = reencryptEnvelope(ring, oldEnv, 'aad:1');
  assert.equal(rotatedSingle.keyId, 'v2');
  assert.equal(ring.decrypt(rotatedSingle, 'aad:1'), 'sensitive-payout-note');

  const currentEnv = ring.encrypt('already-v2', 'aad:2');
  const rows = [
    { id: 'r1', envelope: oldEnv, aad: 'aad:1' },
    { id: 'r2', envelope: currentEnv, aad: 'aad:2' },
    { id: 'r3', envelope: null, aad: 'aad:3' },
  ];
  const updatedRows = [];
  const summary = await reencryptBatch(ring, rows, {
    getAad: r => r.aad,
    onUpdate: (row, nextEnv) => {
      updatedRows.push({ id: row.id, nextEnv });
    },
  });
  assert.deepEqual(summary, { total: 3, rotated: 1, unchanged: 1, skipped: 1 });
  assert.equal(updatedRows.length, 1);
  assert.equal(updatedRows[0].nextEnv.keyId, 'v2');
  assert.equal(ring.decrypt(updatedRows[0].nextEnv, 'aad:1'), 'sensitive-payout-note');
});

test('turnstile.mjs handles local test double, live fail-closed, siteverify mock, and bot heuristics (#115)', async () => {
  // Local test double
  assert.equal((await verifyTurnstileToken({ token: TEST_PASS_TOKEN, env: {} })).ok, true);
  assert.equal((await verifyTurnstileToken({ token: TEST_FAIL_TOKEN, env: {} })).ok, false);

  // Staging/live fails closed on missing token or secret, and never trusts TEST_PASS_TOKEN locally
  assert.equal((await verifyTurnstileToken({ token: '', env: { MANFUND_MODE: 'live', TURNSTILE_SECRET_KEY: 'sec' } })).reason, 'TURNSTILE_TOKEN_MISSING');
  assert.equal((await verifyTurnstileToken({ token: TEST_PASS_TOKEN, env: { MANFUND_MODE: 'live' } })).reason, 'TURNSTILE_SECRET_MISSING');
  assert.equal((await verifyTurnstileToken({ token: TEST_PASS_TOKEN, env: { MANFUND_ENV: 'staging' } })).reason, 'TURNSTILE_SECRET_MISSING');

  // siteverify mock fetch verification
  let seenInit = null;
  const passMock = await verifyTurnstileToken({
    token: 'real-cf-token',
    remoteIp: '198.51.100.1',
    env: { MANFUND_MODE: 'live', TURNSTILE_SECRET_KEY: 'cf-secret' },
    fetchImpl: async (url, init) => {
      seenInit = { url, init };
      return Response.json({ success: true, hostname: 'manfund.invalid', action: 'signup' });
    },
  });
  assert.equal(passMock.ok, true);
  assert.equal(passMock.mode, 'live');
  assert.equal(seenInit.init.redirect, 'error');
  assert.match(seenInit.init.body, /secret=cf-secret/);
  assert.match(seenInit.init.body, /response=real-cf-token/);

  const failMock = await verifyTurnstileToken({
    token: 'bad-cf-token',
    env: { MANFUND_MODE: 'live', TURNSTILE_SECRET_KEY: 'cf-secret' },
    fetchImpl: async () => Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
  });
  assert.equal(failMock.ok, false);
  assert.deepEqual(failMock.errorCodes, ['timeout-or-duplicate']);

  // Bot heuristics
  const tRender = 1_700_000_000_000;
  assert.equal(evaluateBotHeuristics({ honeypotValue: '', formRenderedAtMs: tRender, submittedAtMs: tRender + 5_000 }).ok, true);
  assert.equal(evaluateBotHeuristics({ honeypotValue: 'spam-bot', formRenderedAtMs: tRender, submittedAtMs: tRender + 5_000 }).reasons.includes('HONEYPOT_TRIGGERED'), true);
  assert.equal(evaluateBotHeuristics({ honeypotValue: '', formRenderedAtMs: tRender, submittedAtMs: tRender + 200 }).reasons.includes('SUBMITTED_TOO_FAST'), true);
  assert.equal(evaluateBotHeuristics({ honeypotValue: '', formRenderedAtMs: tRender, submittedAtMs: tRender + 4_000_000 }).reasons.includes('FORM_EXPIRED'), true);
  assert.equal(evaluateBotHeuristics({ honeypotValue: '', formRenderedAtMs: tRender, submittedAtMs: tRender - 10 }).reasons.includes('NEGATIVE_ELAPSED_TIME'), true);
});

test('mtls.mjs, egress.mjs, and object-storage.mjs enforce TLS 1.3, allowlists, and SSRF boundaries (#81, #83, #88)', async () => {
  // 1. mTLS config (construct PEM markers dynamically to avoid secret-scanner false positives)
  assert.deepEqual(loadMtlsConfig({}), { enabled: false });
  assert.equal(createMtlsServerOptions({}), null);
  assert.throws(() => loadMtlsConfig({ MTLS_ENABLED: '1' }), /MTLS_CONFIG_INCOMPLETE/);

  const begin = '-----BEGIN TEST CERT-----';
  const end = '-----END TEST CERT-----';
  const fakePem = `${begin}\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n${end}`;
  const mtlsCfg = loadMtlsConfig({
    MTLS_ENABLED: 'true',
    MTLS_CERT_PEM: fakePem,
    MTLS_KEY_PEM: fakePem,
    MTLS_CA_PEM: fakePem,
  });
  assert.equal(mtlsCfg.enabled, true);
  assert.equal(mtlsCfg.minVersion, 'TLSv1.3');
  assert.equal(mtlsCfg.maxVersion, 'TLSv1.3');
  assert.equal(mtlsCfg.requestCert, true);
  assert.equal(mtlsCfg.rejectUnauthorized, true);

  // 2. Egress allowlist + SSRF + redirect: 'error'
  assert.equal(
    validateOutboundEgressUrl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      allowedHosts: ['challenges.cloudflare.com'],
    }).ok,
    true,
  );
  assert.throws(
    () => validateOutboundEgressUrl('https://169.254.169.254/latest/meta-data/', { allowedHosts: ['169.254.169.254'] }),
    /EGRESS_PRIVATE_HOST_BLOCKED/,
  );
  for (const rfc1918 of ['https://10.0.0.1/x', 'https://172.16.5.4/x', 'https://192.168.1.10/x']) {
    assert.throws(() => validateOutboundEgressUrl(rfc1918, { allowedHosts: ['example.com'] }), /EGRESS_PRIVATE_HOST_BLOCKED/);
  }
  assert.throws(
    () => validateOutboundEgressUrl('https://other.example.com/hook', { allowedHosts: ['api.example.com'] }),
    /EGRESS_HOST_NOT_ALLOWED/,
  );

  let seenRedirect = null;
  const eFetch = createEgressFetch({
    allowedHosts: ['*.cloudflare.com'],
    fetchImpl: async (_url, init) => {
      seenRedirect = init.redirect;
      return new Response('ok', { status: 200 });
    },
  });
  const res = await eFetch('https://challenges.cloudflare.com/test');
  assert.equal(res.status, 200);
  assert.equal(seenRedirect, 'error');

  // 3. Object-storage SSRF validation
  for (const localEp of ['http://127.0.0.1:4566', 'http://localhost:4566', 'http://floci:4566', 'http://[::1]:4566']) {
    assert.equal(validateObjectStorageEndpoint(localEp, {}), true);
    assert.throws(() => validateObjectStorageEndpoint(localEp, { MANFUND_MODE: 'staging' }), /INSECURE_STORAGE_ENDPOINT|STORAGE_ENDPOINT_SSRF_BLOCKED/);
    assert.throws(() => validateObjectStorageEndpoint(localEp.replace('http://', 'https://'), { MANFUND_MODE: 'live' }), /STORAGE_ENDPOINT_SSRF_BLOCKED/);
  }
  // Reject non-allowlisted private/metadata/numeric/hex/octal IPs even over https:// in local mode
  for (const ssrfEp of [
    'https://169.254.169.254/latest',
    'https://10.0.0.1/bucket',
    'https://172.16.0.1/bucket',
    'https://192.168.1.1/bucket',
    'https://100.64.0.1/bucket',
    'https://2130706433/bucket',
    'https://0x7f000001/bucket',
    'https://0177.0.0.1/bucket',
    'https://[fc00::1]/bucket',
    'https://[::ffff:127.0.0.1]/bucket',
  ]) {
    assert.throws(() => validateObjectStorageEndpoint(ssrfEp, {}), /STORAGE_ENDPOINT_SSRF_BLOCKED/);
  }
  assert.equal(validateObjectStorageEndpoint('https://r2-account.r2.cloudflarestorage.com', { MANFUND_MODE: 'live' }), true);
});
