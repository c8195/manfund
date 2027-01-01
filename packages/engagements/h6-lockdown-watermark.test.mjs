import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  buildSebConfig,
  computeSebConfigKey,
  computeSebRequestHash,
  createSebHandoffToken,
  detectLockdownDeviceSupport,
  signSebConfigLaunchToken,
  stripUrlFragment,
  verifySebConfigLaunchToken,
  verifySebHeaders,
} from './seb-lockdown.mjs';
import { createEngagementsHttpHandler } from './engagements-http.mjs';
import {
  buildWatermarkedPdf,
  decryptVaultBlob,
  encryptVaultBlob,
  parseByteRangeHeader,
  renderWatermarkedVideoPreview,
  signPreviewUrl,
  verifySignedPreviewUrl,
} from './media-watermark.mjs';
import {
  CAPABILITY_MATRIX,
  evaluateBrowserCapability,
  verifyLockdownAttestation,
} from './onboarding.mjs';
import { postgresEngagements } from './postgres-engagements.mjs';

test('H6 SEB: .seb plist XML generation, canonical ConfigKey & fragment stripping (R33)', () => {
  const seb = buildSebConfig({
    startUrl: 'https://vault.example.invalid/vault?project=proj-1&seb=1',
    allowedOrigins: ['https://vault.example.invalid'],
    browserExamKeySeed: 'bek-seed-h6',
  });
  assert.match(seb.xml, /<!DOCTYPE plist/);
  assert.match(seb.xml, /<key>startURL<\/key>/);
  assert.match(seb.xml, /<key>sendBrowserExamKey<\/key>\s*<true\/>/);
  assert.match(seb.configKey, /^[0-9a-f]{64}$/);
  assert.match(seb.browserExamKey || '', /^[0-9a-f]{64}$/);

  // originatorVersion MUST NOT change ConfigKey per official SEB spec.
  const same = computeSebConfigKey({ ...seb.configDict, originatorVersion: 'DIFFERENT-CLIENT' });
  assert.equal(same, seb.configKey);

  // Fragment stripped before hashing
  assert.equal(
    stripUrlFragment('https://vault.example.invalid/docs/page#page=2'),
    'https://vault.example.invalid/docs/page',
  );
  assert.equal(
    computeSebRequestHash('https://vault.example.invalid/a#frag', seb.configKey),
    computeSebRequestHash('https://vault.example.invalid/a', seb.configKey),
  );
});

test('H6 SEB: ConfigKeyHash + BrowserExamKey timing-safe checks & live-mode spoof-alias rejection', () => {
  const seb = buildSebConfig({
    startUrl: 'https://vault.example.invalid/vault?seb=1',
    browserExamKeySeed: 'bek-seed-strict',
  });
  const url = 'https://vault.example.invalid/api/v1/engagements/docs/preview-page';
  const cfgHash = computeSebRequestHash(url, seb.configKey);
  const bekHash = computeSebRequestHash(url, seb.browserExamKey);

  // Valid strict live verification with both headers
  const ok = verifySebHeaders({
    fullUrl: url,
    headers: {
      'x-safeexambrowser-configkeyhash': cfgHash,
      'x-safeexambrowser-browserexamkey': bekHash,
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SEB/3.7',
    },
    configKey: seb.configKey,
    browserExamKey: seb.browserExamKey,
    mode: 'live',
    strict: true,
    requireBrowserExamKey: true,
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.capability, 'CONFIDENTIAL_READY');
  assert.equal(ok.browserExamKeyVerified, true);

  // Spoof-friendly x-mf-lockdown-hash MUST be rejected in strict/live mode
  const spoofRejected = verifySebHeaders({
    fullUrl: url,
    headers: { 'x-mf-lockdown-hash': cfgHash },
    configKey: seb.configKey,
    mode: 'live',
    strict: true,
  });
  assert.equal(spoofRejected.verified, false);
  assert.equal(spoofRejected.reason, 'LEGACY_LOCKDOWN_ALIAS_REJECTED');

  // Relative URL rejected in strict mode
  const relRejected = verifySebHeaders({
    fullUrl: '/api/v1/engagements/docs/preview-page',
    headers: { 'x-safeexambrowser-configkeyhash': cfgHash },
    configKey: seb.configKey,
    mode: 'live',
    strict: true,
  });
  assert.equal(relRejected.verified, false);
  assert.equal(relRejected.reason, 'FULL_REQUEST_URL_REQUIRED');

  // Missing BrowserExamKey rejected when required
  const missingBek = verifySebHeaders({
    fullUrl: url,
    headers: { 'x-safeexambrowser-configkeyhash': cfgHash },
    configKey: seb.configKey,
    browserExamKey: seb.browserExamKey,
    mode: 'live',
    strict: true,
    requireBrowserExamKey: true,
  });
  assert.equal(missingBek.verified, false);
  assert.equal(missingBek.reason, 'BROWSER_EXAM_KEY_REQUIRED');

  // Fixture key forbidden in live mode
  assert.throws(
    () => verifyLockdownAttestation({
      requestUrl: url,
      configKey: 'local-lockdown-fixture-secret',
      mode: 'live',
    }),
    /TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE/,
  );

  // Unsupported OS (Android / Linux) yields non-confidential alternative without penalty
  const android = detectLockdownDeviceSupport('Mozilla/5.0 (Linux; Android 14; Pixel 8)');
  assert.equal(android.sebSupported, false);
  assert.equal(android.platform, 'android');
  assert.match(android.alternative || '', /alternative/i);

  const linux = detectLockdownDeviceSupport('Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/126.0');
  assert.equal(linux.sebSupported, false);
  assert.equal(linux.platform, 'linux');

  const cap = evaluateBrowserCapability({
    isMobile: false,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
    lockdownProof: { verified: false, reason: 'NO_LOCKDOWN_PROOF' },
  });
  assert.equal(cap.isMobile, true);
  assert.equal(cap.requiresCamera, false);
  assert.equal(cap.sebSupported, false);

  // Handoff tokens store hash only and clamp TTL to [30, 600]
  const tok = createSebHandoffToken({ ttlSeconds: 5 });
  assert.equal(tok.ttlSeconds, 30);
  assert.equal(tok.tokenHash.byteLength, 32);
  assert.ok(tok.rawToken.length >= 24);
  assert.ok(CAPABILITY_MATRIX.some(row => /external camera/i.test(row.limitNote || '')));
});

test('H6 Watermark: real multi-page %PDF-1.4 diagonal watermarking yields distinct bytes per viewer & zero PII', () => {
  const pdfA = buildWatermarkedPdf({
    title: 'Scene 14 Script',
    revisionLabel: 'Rev 2',
    pages: ['INT. STUDIO STAGE - NIGHT. Camera rolls on take one.', 'Page two dialogue preview.'],
    viewerAlias: 'MF-AAAA1111-DOC001',
    timestampUtc: '2026-12-29 13:00Z',
  });
  const pdfB = buildWatermarkedPdf({
    title: 'Scene 14 Script',
    revisionLabel: 'Rev 2',
    pages: ['INT. STUDIO STAGE - NIGHT. Camera rolls on take one.', 'Page two dialogue preview.'],
    viewerAlias: 'MF-BBBB2222-DOC001',
    timestampUtc: '2026-12-29 13:00Z',
  });
  assert.equal(pdfA.bytes.subarray(0, 8).toString('latin1'), '%PDF-1.4');
  assert.match(pdfA.bytes.toString('latin1'), /%%EOF\s*$/);
  assert.equal(pdfA.pageCount, 2);
  assert.match(pdfA.bytes.toString('latin1'), /\/Count 2/);
  assert.match(pdfA.bytes.toString('latin1'), /MF-AAAA1111-DOC001/);
  assert.match(pdfB.bytes.toString('latin1'), /MF-BBBB2222-DOC001/);
  assert.notEqual(pdfA.sha256, pdfB.sha256);
});

test('H6 Vault Crypto, Signed Preview URLs, HTTP Range & ffmpeg graceful fallback', async () => {
  const key = randomBytes(32);
  const plain = Buffer.from('confidential-script-original-bytes');
  const enc = encryptVaultBlob(plain, { key, keyId: 'vault-test-k1', aad: 'proj-1:ver-1' });
  assert.notDeepEqual(enc.ciphertext, plain);
  assert.equal(decryptVaultBlob(enc, { key, aad: 'proj-1:ver-1' }).toString('utf8'), plain.toString('utf8'));
  // Wrong AAD must fail GCM auth tag verification
  assert.throws(() => decryptVaultBlob(enc, { key, aad: 'proj-2:ver-1' }));

  const signed = signPreviewUrl({
    path: '/api/proxy/engagements/docs/watermark-pdf',
    documentVersionId: 'ver-1',
    viewerId: 'viewer-1',
    ttlSeconds: 120,
    secret: 'test-signing-secret-32-chars-minimum',
    nowSec: 1_000_000,
  });
  const parsed = new URL(signed.url, 'http://127.0.0.1:3000');
  assert.equal(
    verifySignedPreviewUrl({
      path: parsed.pathname,
      documentVersionId: parsed.searchParams.get('v') || '',
      viewerId: 'viewer-1',
      exp: parsed.searchParams.get('exp') || '',
      sig: parsed.searchParams.get('sig') || '',
      secret: 'test-signing-secret-32-chars-minimum',
      nowSec: 1_000_050,
    }).valid,
    true,
  );
  // Expired or wrong viewer rejected
  assert.equal(
    verifySignedPreviewUrl({
      path: parsed.pathname,
      documentVersionId: 'ver-1',
      viewerId: 'viewer-2',
      exp: parsed.searchParams.get('exp') || '',
      sig: parsed.searchParams.get('sig') || '',
      secret: 'test-signing-secret-32-chars-minimum',
      nowSec: 1_000_050,
    }).reason,
    'PREVIEW_SIGNATURE_INVALID',
  );
  assert.equal(
    verifySignedPreviewUrl({
      path: parsed.pathname,
      documentVersionId: 'ver-1',
      viewerId: 'viewer-1',
      exp: parsed.searchParams.get('exp') || '',
      sig: parsed.searchParams.get('sig') || '',
      secret: 'test-signing-secret-32-chars-minimum',
      nowSec: 1_000_500,
    }).reason,
    'PREVIEW_URL_EXPIRED',
  );

  // HTTP Range parsing
  assert.deepEqual(parseByteRangeHeader('bytes=0-99', 500), {
    hasRange: true, satisfiable: true, start: 0, end: 99, chunkLength: 100,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=-50', 500), {
    hasRange: true, satisfiable: true, start: 450, end: 499, chunkLength: 50,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=600-700', 500), {
    hasRange: true, satisfiable: false,
  });

  // Missing ffmpeg binary degrades gracefully without crashing
  const vid = await renderWatermarkedVideoPreview({
    inputBuffer: Buffer.from('fake-mp4'),
    viewerAlias: 'MF-AAAA1111',
    ffmpegBin: '',
  });
  assert.deepEqual(vid, { available: false, reason: 'FFMPEG_UNAVAILABLE' });
});

test('H6 Audit: seb/config authz boundary, live origin fail-closed & watermark-pdf project_id guard', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const actorId = '22222222-2222-4222-8222-222222222222';
  const makeMockPool = (onQuery) => ({
    connect: async () => ({
      query: async (sql, params) => onQuery(String(sql), params),
      release: () => {},
    }),
  });

  // 1. Cross-project / non-member seb/config download MUST return 403 FORBIDDEN
  const outsiderPool = makeMockPool((sql) => {
    if (sql.includes('require_active_actor')) return { rows: [{ account_id: actorId }] };
    if (sql.includes('AS allowed')) return { rows: [{ allowed: false }] };
    return { rows: [] };
  });
  const [deniedStatus, deniedBody] = await postgresEngagements(outsiderPool, {
    route: 'seb/config',
    method: 'GET',
    token: 'valid-token-123',
    params: new URLSearchParams({ projectId }),
  });
  assert.equal(deniedStatus, 403);
  assert.deepEqual(deniedBody, { error: 'FORBIDDEN' });

  // 2. Authorized owner gets valid .seb XML
  const ownerPool = makeMockPool((sql) => {
    if (sql.includes('require_active_actor')) return { rows: [{ account_id: actorId }] };
    if (sql.includes('AS allowed')) return { rows: [{ allowed: true }] };
    return { rows: [] };
  });
  const [okStatus, okXml, okHeaders] = await postgresEngagements(ownerPool, {
    route: 'seb/config',
    method: 'GET',
    token: 'valid-token-123',
    params: new URLSearchParams({ projectId }),
  });
  assert.equal(okStatus, 200);
  assert.match(String(okXml), /<!DOCTYPE plist/);
  assert.match(String(okHeaders['x-mf-seb-config-key']), /^[0-9a-f]{64}$/);

  // 3. Live mode without MANFUND_PUBLIC_ORIGIN fails closed (503) instead of localhost fallback
  const prevEnv = process.env.MANFUND_ENV;
  const prevOrigin = process.env.MANFUND_PUBLIC_ORIGIN;
  try {
    process.env.MANFUND_ENV = 'live';
    delete process.env.MANFUND_PUBLIC_ORIGIN;
    const [liveStatus, liveBody] = await postgresEngagements(ownerPool, {
      route: 'seb/config',
      method: 'GET',
      token: 'valid-token-123',
      params: new URLSearchParams({ projectId }),
    });
    assert.equal(liveStatus, 503);
    assert.deepEqual(liveBody, { error: 'PUBLIC_ORIGIN_REQUIRED' });
  } finally {
    if (prevEnv === undefined) delete process.env.MANFUND_ENV;
    else process.env.MANFUND_ENV = prevEnv;
    if (prevOrigin === undefined) delete process.env.MANFUND_PUBLIC_ORIGIN;
    else process.env.MANFUND_PUBLIC_ORIGIN = prevOrigin;
  }

  // 4. docs/watermark-pdf fails closed (500) if document_version.project_id is missing
  const missingProjPool = makeMockPool((sql) => {
    if (sql.includes('require_active_actor')) return { rows: [{ account_id: actorId }] };
    if (sql.includes('verify_preview_page')) {
      return {
        rows: [{
          data: {
            documentVersionId: '33333333-3333-4333-8333-333333333333',
            title: 'Test Script',
            revisionLabel: 'v1',
            pageText: 'Scene 1',
          },
        }],
      };
    }
    if (sql.includes('FROM mf_engagements.document_version')) {
      return { rows: [{ synthetic_pages: ['Scene 1'], project_id: null, sha256_digest: null }] };
    }
    return { rows: [] };
  });
  const [pdfStatus, pdfBody] = await postgresEngagements(missingProjPool, {
    route: 'docs/watermark-pdf',
    method: 'POST',
    token: 'valid-token-123',
    body: { previewToken: 'tok-abc' },
  });
  assert.equal(pdfStatus, 500);
  assert.deepEqual(pdfBody, { error: 'DOCUMENT_PROJECT_MISSING' });
});

test('SEB proxy URL forwarding: verifies real proxy URL hash and rejects mismatched/untrusted proxy URL', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const actorId = '22222222-2222-4222-8222-222222222222';
  const prevCfgKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
  const prevOidc = process.env.OIDC_ISSUER;
  process.env.OIDC_ISSUER = 'http://127.0.0.1:18080/realms/manfund';
  try {
    const seb = buildSebConfig({
      startUrl: `http://127.0.0.1:3000/vault?project=${projectId}&seb=1`,
      allowedOrigins: ['http://127.0.0.1:3000', 'http://127.0.0.1:18080'],
    });
    process.env.MANFUND_LOCKDOWN_CONFIG_KEY = seb.configKey;

    const mockPool = {
      connect: async () => ({
        query: async (sql) => {
          const s = String(sql);
          if (s.includes('require_active_actor')) return { rows: [{ account_id: actorId }] };
          if (s.includes('AS allowed')) return { rows: [{ allowed: true }] };
          if (s.includes('get_vault_policy_status')) {
            return { rows: [{ data: { projectId, policy: { strictLockdownRequired: true } } }] };
          }
          return { rows: [] };
        },
        release: () => {},
      }),
    };

    const handler = createEngagementsHttpHandler({ authPool: mockPool });
    const invoke = async ({ reqUrl, headers, remoteAddress = '127.0.0.1' }) => {
      let status = 0;
      let body = '';
      const outHeaders = {};
      const req = { method: 'GET', url: reqUrl, headers, socket: { remoteAddress } };
      const res = {
        setHeader: (k, v) => { outHeaders[k.toLowerCase()] = v; },
        writeHead: (s, h) => { status = s; if (h) Object.assign(outHeaders, h); },
        end: (chunk) => { body = chunk ? String(chunk) : ''; },
      };
      await handler(req, res);
      return { status, body, outHeaders };
    };

    // 1. seb/config includes OIDC_ISSUER origin in URLFilterRules & returns identical ConfigKey
    const cfgRes = await invoke({
      reqUrl: `/api/v1/engagements/seb/config?projectId=${projectId}`,
      headers: { host: '127.0.0.1:49999', authorization: 'Bearer valid-token-123' },
    });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.outHeaders['x-mf-seb-config-key'], seb.configKey);
    assert.match(cfgRes.body, /http:\/\/127\.0\.0\.1:18080\/\*/);

    // 2. Real SEB request hashed against http://127.0.0.1:3000/api/proxy/engagements/vault/policy?projectId=...
    const browserUrl = `http://127.0.0.1:3000/api/proxy/engagements/vault/policy?projectId=${projectId}`;
    const sebHash = computeSebRequestHash(browserUrl, seb.configKey);
    const verifiedRes = await invoke({
      reqUrl: `/api/v1/engagements/vault/policy?projectId=${projectId}`,
      headers: {
        host: '127.0.0.1:49999',
        authorization: 'Bearer valid-token-123',
        'x-safeexambrowser-configkeyhash': sebHash,
        'x-mf-proxy-request-url': browserUrl,
      },
    });
    assert.equal(verifiedRes.status, 200);
    const parsedOk = JSON.parse(verifiedRes.body);
    assert.equal(parsedOk.lockdown.sessionMode, 'SEB_LOCKDOWN');
    assert.equal(parsedOk.lockdown.reason, 'SEB_ATTESTED');

    // 3. Untrusted external peer cannot spoof x-mf-proxy-request-url
    const spoofPeer = await invoke({
      reqUrl: `/api/v1/engagements/vault/policy?projectId=${projectId}`,
      remoteAddress: '203.0.113.10',
      headers: {
        host: '127.0.0.1:49999',
        authorization: 'Bearer valid-token-123',
        'x-safeexambrowser-configkeyhash': sebHash,
        'x-mf-proxy-request-url': browserUrl,
      },
    });
    assert.equal(spoofPeer.status, 200);
    assert.equal(JSON.parse(spoofPeer.body).lockdown.sessionMode, 'ROUTINE_WEB');

    // 4. Mismatched path in x-mf-proxy-request-url is ignored
    const badPath = await invoke({
      reqUrl: `/api/v1/engagements/vault/policy?projectId=${projectId}`,
      headers: {
        host: '127.0.0.1:49999',
        authorization: 'Bearer valid-token-123',
        'x-safeexambrowser-configkeyhash': sebHash,
        'x-mf-proxy-request-url': `http://127.0.0.1:3000/api/proxy/engagements/other?projectId=${projectId}`,
      },
    });
    assert.equal(badPath.status, 200);
    assert.equal(JSON.parse(badPath.body).lockdown.sessionMode, 'ROUTINE_WEB');
  } finally {
    if (prevCfgKey === undefined) delete process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
    else process.env.MANFUND_LOCKDOWN_CONFIG_KEY = prevCfgKey;
    if (prevOidc === undefined) delete process.env.OIDC_ISSUER;
    else process.env.OIDC_ISSUER = prevOidc;
  }
});

test('SEB cookie-free config launch token: HMAC sign/verify, expiry, project scoping & tampering', async () => {
  const projectA = '11111111-1111-4111-8111-111111111111';
  const projectB = '22222222-2222-4222-8222-222222222222';
  const secret = 'test-seb-launch-secret-at-least-32-chars!!';

  assert.throws(
    () => signSebConfigLaunchToken({ projectId: projectA, secret: 'short' }),
    /SEB_LAUNCH_SECRET_REQUIRED/,
  );

  const now = 1_700_000_000_000;
  const issued = signSebConfigLaunchToken({ projectId: projectA, actorId: 'actor-1', ttlSeconds: 180, secret, now });
  assert.equal(verifySebConfigLaunchToken(issued.token, { projectId: projectA, secret, now: now + 60_000 }).valid, true);
  assert.equal(verifySebConfigLaunchToken(issued.token, { projectId: projectB, secret, now }).reason, 'PROJECT_MISMATCH');
  assert.equal(verifySebConfigLaunchToken(issued.token, { projectId: projectA, secret, now: now + 200_000 }).reason, 'TOKEN_EXPIRED');
  assert.equal(verifySebConfigLaunchToken(`${issued.token}x`, { projectId: projectA, secret, now }).reason, 'SIGNATURE_MISMATCH');

  const prevSecret = process.env.MANFUND_SEB_LAUNCH_SECRET;
  process.env.MANFUND_SEB_LAUNCH_SECRET = secret;
  try {
    const liveIssued = signSebConfigLaunchToken({ projectId: projectA, secret });
    const [okStatus, okXml, okHeaders] = await postgresEngagements({}, {
      route: 'seb/config',
      method: 'GET',
      token: undefined,
      params: new URLSearchParams({ projectId: projectA, launchToken: liveIssued.token }),
    });
    assert.equal(okStatus, 200);
    assert.match(String(okXml), /<plist version="1\.0">/);
    assert.match(String(okHeaders?.['content-type'] || ''), /xml/);

    const [badProjStatus] = await postgresEngagements({}, {
      route: 'seb/config',
      method: 'GET',
      token: undefined,
      params: new URLSearchParams({ projectId: projectB, launchToken: liveIssued.token }),
    });
    assert.equal(badProjStatus, 403);

    const [noTokStatus] = await postgresEngagements({}, {
      route: 'seb/config',
      method: 'GET',
      token: undefined,
      params: new URLSearchParams({ projectId: projectA }),
    });
    assert.equal(noTokStatus, 401);

    // Local localhost requestUrl origin should be preserved when MANFUND_PUBLIC_ORIGIN is unset
    const prevOrigin = process.env.MANFUND_PUBLIC_ORIGIN;
    const prevEnv = process.env.MANFUND_ENV;
    try {
      delete process.env.MANFUND_PUBLIC_ORIGIN;
      delete process.env.MANFUND_ENV;
      const [localHostStatus, localHostXml] = await postgresEngagements({}, {
        route: 'seb/config',
        method: 'GET',
        token: undefined,
        requestUrl: `http://localhost:3000/api/proxy/engagements/seb/config?projectId=${projectA}&launchToken=${encodeURIComponent(liveIssued.token)}`,
        params: new URLSearchParams({ projectId: projectA, launchToken: liveIssued.token }),
      });
      assert.equal(localHostStatus, 200);
      assert.match(String(localHostXml), /http:\/\/localhost:3000\/vault\?project=/);

      // Staging mode without MANFUND_PUBLIC_ORIGIN must fail closed (503)
      process.env.MANFUND_ENV = 'staging';
      const [stagingStatus, stagingBody] = await postgresEngagements({}, {
        route: 'seb/config',
        method: 'GET',
        token: undefined,
        params: new URLSearchParams({ projectId: projectA, launchToken: liveIssued.token }),
      });
      assert.equal(stagingStatus, 503);
      assert.deepEqual(stagingBody, { error: 'PUBLIC_ORIGIN_REQUIRED' });
    } finally {
      if (prevOrigin === undefined) delete process.env.MANFUND_PUBLIC_ORIGIN;
      else process.env.MANFUND_PUBLIC_ORIGIN = prevOrigin;
      if (prevEnv === undefined) delete process.env.MANFUND_ENV;
      else process.env.MANFUND_ENV = prevEnv;
    }

    // Domain separation: raw OIDC_BRIDGE_SECRET must NOT verify tokens when MANFUND_SEB_LAUNCH_SECRET is unset
    const prevBridge = process.env.OIDC_BRIDGE_SECRET;
    try {
      delete process.env.MANFUND_SEB_LAUNCH_SECRET;
      process.env.OIDC_BRIDGE_SECRET = 'bridge-secret-at-least-32-chars-long!!';
      const rawBridgeSigned = signSebConfigLaunchToken({ projectId: projectA, secret: process.env.OIDC_BRIDGE_SECRET });
      const [rawBridgeStatus] = await postgresEngagements({}, {
        route: 'seb/config',
        method: 'GET',
        token: undefined,
        params: new URLSearchParams({ projectId: projectA, launchToken: rawBridgeSigned.token }),
      });
      assert.equal(rawBridgeStatus, 403);
    } finally {
      if (prevBridge === undefined) delete process.env.OIDC_BRIDGE_SECRET;
      else process.env.OIDC_BRIDGE_SECRET = prevBridge;
    }
  } finally {
    if (prevSecret === undefined) delete process.env.MANFUND_SEB_LAUNCH_SECRET;
    else process.env.MANFUND_SEB_LAUNCH_SECRET = prevSecret;
  }
});
