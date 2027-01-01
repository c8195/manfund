import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  buildSebConfig,
  computeSebRequestHash,
  createSebHandoffToken,
  signSebConfigLaunchToken,
  verifySebConfigLaunchToken,
} from './seb-lockdown.mjs';
import { buildWatermarkedPdf } from './media-watermark.mjs';
import {
  CAPABILITY_MATRIX,
  evaluateBrowserCapability,
  verifyLockdownAttestation,
} from './onboarding.mjs';
import { postgresEngagements } from './postgres-engagements.mjs';

const NORMAL_CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36';
const SEB_WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SEB/3.7.0';

test('J29: normal browser and routine access never imply confidential lockdown capability', () => {
  const normal = evaluateBrowserCapability({ userAgent: NORMAL_CHROME_UA });
  assert.equal(normal.capability, 'ROUTINE_ONLY');
  assert.equal(normal.lockdownVerified, false);
  assert.equal(normal.requiresCamera, false);
  assert.equal(normal.requiresMicrophone, false);
  assert.equal(normal.requiresGeolocation, false);

  const android = evaluateBrowserCapability({ userAgent: ANDROID_UA });
  assert.equal(android.capability, 'ROUTINE_ONLY');
  assert.equal(android.lockdownVerified, false);
  assert.equal(android.isMobile, true);
  assert.equal(android.sebSupported, false);
  assert.ok(android.alternative);

  // Even claiming an unverified proof object must NOT elevate capability
  const spoofedRoutine = evaluateBrowserCapability({
    userAgent: SEB_WIN_UA,
    lockdownProof: { verified: false, capability: 'CONFIDENTIAL_READY', reason: 'HEADER_MISSING' },
  });
  assert.equal(spoofedRoutine.capability, 'ROUTINE_ONLY');
  assert.equal(spoofedRoutine.lockdownVerified, false);

  // Every confidential operation in CAPABILITY_MATRIX must require lockdown
  const confidentialOps = CAPABILITY_MATRIX.filter((c) => /Confidential|Watermarked Video|Full Project Vault/i.test(c.operation));
  assert.ok(confidentialOps.length >= 3);
  for (const op of confidentialOps) {
    assert.equal(op.requiresLockdown, true, `${op.operation} must require lockdown`);
  }
});

test('J29: strict live mode denies missing/mismatched SEB hashes and rejects non-SEB User-Agent', () => {
  const seb = buildSebConfig({
    startUrl: 'https://vault.example.invalid/vault?seb=1',
    browserExamKeySeed: 'j29-bek-seed',
  });
  const url = 'https://vault.example.invalid/api/v1/engagements/docs/watermark-pdf';
  const cfgHash = computeSebRequestHash(url, seb.configKey);
  const bekHash = computeSebRequestHash(url, seb.browserExamKey);

  // Missing headers in normal browser
  const deniedNormal = verifyLockdownAttestation({
    requestUrl: url,
    headers: { 'user-agent': NORMAL_CHROME_UA },
    configKey: seb.configKey,
    browserExamKey: seb.browserExamKey,
    mode: 'live',
    requireBrowserExamKey: true,
  });
  assert.equal(deniedNormal.verified, false);
  assert.equal(deniedNormal.capability, 'ROUTINE_ONLY');

  // Wrong hash rejected
  const wrongHash = verifyLockdownAttestation({
    requestUrl: url,
    headers: {
      'x-safeexambrowser-configkeyhash': '0'.repeat(64),
      'x-safeexambrowser-browserexamkey': bekHash,
      'user-agent': SEB_WIN_UA,
    },
    configKey: seb.configKey,
    browserExamKey: seb.browserExamKey,
    mode: 'live',
    requireBrowserExamKey: true,
  });
  assert.equal(wrongHash.verified, false);

  // Valid SEB headers pass software verification (physical SEB client remains BLOCKED separately)
  const valid = verifyLockdownAttestation({
    requestUrl: url,
    headers: {
      'x-safeexambrowser-configkeyhash': cfgHash,
      'x-safeexambrowser-browserexamkey': bekHash,
      'user-agent': SEB_WIN_UA,
    },
    configKey: seb.configKey,
    browserExamKey: seb.browserExamKey,
    mode: 'live',
    requireBrowserExamKey: true,
  });
  assert.equal(valid.verified, true);
  assert.equal(valid.capability, 'CONFIDENTIAL_READY');
});

test('J29: multi-page watermarked PDF carries distinct opaque viewer-specific marks without leaking account IDs', () => {
  const pdfA = buildWatermarkedPdf({
    title: 'Confidential Episode 1',
    revisionLabel: 'Rev A',
    pages: ['Scene 1 — EXT. STUDIO - DAY', 'Scene 2 — INT. STAGE - NIGHT'],
    viewerAlias: 'MF-VWR-ALPHA',
    timestampUtc: '2026-12-31 10:00Z',
  });
  const pdfB = buildWatermarkedPdf({
    title: 'Confidential Episode 1',
    revisionLabel: 'Rev A',
    pages: ['Scene 1 — EXT. STUDIO - DAY', 'Scene 2 — INT. STAGE - NIGHT'],
    viewerAlias: 'MF-VWR-BETA',
    timestampUtc: '2026-12-31 10:00Z',
  });

  assert.notEqual(pdfA.sha256, pdfB.sha256);
  assert.equal(pdfA.pageCount, 2);
  const textA = pdfA.bytes.toString('latin1');
  const textB = pdfB.bytes.toString('latin1');
  assert.match(textA, /%PDF-1\.4/);
  assert.match(textB, /%PDF-1\.4/);
  assert.ok(textA.includes('MF-VWR-ALPHA'));
  assert.ok(textB.includes('MF-VWR-BETA'));
  assert.equal(textA.includes('MF-VWR-BETA'), false);
  // Both pages carry viewer-specific marks
  const alphaOccurrences = (textA.match(/MF-VWR-ALPHA/g) || []).length;
  assert.ok(alphaOccurrences >= 2, `Expected viewer mark on every page (>=2), got ${alphaOccurrences}`);
});

test('J29: revoked member receives no further PDF chunks mid-preview', async () => {
  let membershipRevoked = false;
  const projectId = '84000000-0000-4000-8000-000000000010';
  const docVerId = '84000000-0000-4000-8000-000000000020';
  const pool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('require_active_actor')) return { rows: [{ account_id: 'actor-revoked-001' }] };
          if (sql.includes('verify_preview_page')) {
            if (membershipRevoked) {
              return { rows: [{ data: { denied: true, reason: 'MEMBERSHIP_REVOKED' } }] };
            }
            return {
              rows: [{
                data: {
                  denied: false,
                  title: 'Locked Script',
                  revisionLabel: 'Rev 1',
                  pageCount: 2,
                  alias: 'MF-LIVE-001',
                  documentVersionId: docVerId,
                  projectId,
                },
              }],
            };
          }
          if (sql.includes('mf_engagements.document_version')) {
            return {
              rows: [{
                synthetic_pages: ['CONFIDENTIAL DIALOGUE PAGE 1', 'CONFIDENTIAL DIALOGUE PAGE 2'],
                project_id: projectId,
                sha256_digest: 'a'.repeat(64),
              }],
            };
          }
          if (sql.includes('get_safe_viewer_handle')) {
            return { rows: [{ handle: '@crew1' }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };

  // Chunk 1 succeeds while authorized
  const [status1, buf1] = await postgresEngagements(pool, {
    route: 'docs/watermark-pdf',
    method: 'POST',
    token: 'tok-live-chunk-test-123456',
    body: { previewToken: 'preview-tok-alpha-123456789' },
    headers: { range: 'bytes=0-63' },
  });
  assert.equal(status1, 206);
  assert.ok(Buffer.isBuffer(buf1) && buf1.length === 64);

  // Mid-preview revocation: Chunk 2 MUST be denied immediately with no PDF bytes returned
  membershipRevoked = true;
  const [status2, body2] = await postgresEngagements(pool, {
    route: 'docs/watermark-pdf',
    method: 'POST',
    token: 'tok-live-chunk-test-123456',
    body: { previewToken: 'preview-tok-alpha-123456789' },
    headers: { range: 'bytes=64-127' },
  });
  assert.equal(status2, 403);
  assert.equal(Buffer.isBuffer(body2), false);
  assert.equal(body2.code, 'PREVIEW_DENIED');
});

test('J29: SEB handoff and launch tokens are scoped, expiring, and reject cross-project replay', () => {
  const secret = 'j29-test-hmac-secret-32-bytes-ok!';
  const projectA = '85000000-0000-4000-8000-000000000001';
  const projectB = '85000000-0000-4000-8000-000000000002';
  const now = 1_735_689_600_000;

  const launch = signSebConfigLaunchToken({
    actorId: 'acc-1',
    projectId: projectA,
    secret,
    now,
    ttlSeconds: 60,
  });
  const okLaunch = verifySebConfigLaunchToken(launch.token, { projectId: projectA, secret, now: now + 5_000 });
  assert.equal(okLaunch.valid, true);

  const wrongProj = verifySebConfigLaunchToken(launch.token, { projectId: projectB, secret, now: now + 5_000 });
  assert.equal(wrongProj.valid, false);
  assert.equal(wrongProj.reason, 'PROJECT_MISMATCH');

  const expired = verifySebConfigLaunchToken(launch.token, { projectId: projectA, secret, now: now + 61_000 });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'TOKEN_EXPIRED');

  const h1 = createSebHandoffToken();
  const h2 = createSebHandoffToken();
  assert.notEqual(h1.rawToken, h2.rawToken);
  assert.notEqual(h1.tokenHashHex, h2.tokenHashHex);
  assert.notEqual(h1.nonce, h2.nonce);
  assert.equal(h1.tokenHashHex, createHash('sha256').update(h1.rawToken, 'utf8').digest('hex'));
  assert.ok(Buffer.isBuffer(h1.tokenHash));
  assert.equal(h1.tokenHash.toString('hex'), h1.tokenHashHex);
});

test('J29: audition room never grants production Vault membership (T05 isolation invariant)', () => {
  const sql0067 = readFileSync(resolve('db/migrations/0067_j12_publication_proof_privacy.sql'), 'utf8');
  const sql0070 = readFileSync(resolve('db/migrations/0070_j15_eight_step_state_machine.sql'), 'utf8');
  // Audition room / qualification logic must never insert directly into Vault member grant tables
  assert.doesNotMatch(sql0067, /INSERT\s+INTO\s+mf_engagements\.project_member/i);
  // Step 6 owner grant + Step 8 MemberReady remain mandatory inside 0070 state machine
  assert.match(sql0070, /ROLE_GRANT|grant_role|project_member/i);
});
