import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import {
  buildSebConfig,
  buildSebLaunchUri,
  evaluateTwoModeLockdown,
} from './seb-lockdown.mjs';
import {
  buildWatermarkedPdf,
  decryptVaultBlob,
  detectFfmpegBinary,
  encryptVaultBlob,
  renderWatermarkedImageBuffer,
  renderWatermarkedVideoPreview,
  resolveVaultBlobKey,
  sanitizeHandleForWatermark,
} from './media-watermark.mjs';
import { analyzeBufferForNsfw } from './nsfw-gate.mjs';
import { getWorkflowTemplate, listWorkflowTemplates } from './vault-templates.mjs';
import { buildDailyDigestPayload } from './daily-digest.mjs';
import { detectAllowedVaultMagic } from './vault-complete-routes.mjs';

test('Choice 1: SEB plist keys match real upstream Keys.cs & two-mode lockdown policy enforces live strictness', () => {
  const seb = buildSebConfig({
    startUrl: 'https://vault.example.invalid/vault?project=p1&seb=1',
    allowedOrigins: ['https://vault.example.invalid'],
    browserExamKeySeed: 'seed-v1',
  });
  // Verified against SafeExamBrowser/seb-win-refactoring Keys.cs
  assert.equal(seb.configDict.allowDeveloperConsole, false);
  assert.equal(seb.configDict.allowDownloads, false);
  assert.equal(seb.configDict.allowUploads, false);
  assert.equal(seb.configDict.allowPrint, false);
  assert.equal(seb.configDict.clipboardPolicy, 1);
  assert.equal(seb.configDict.enablePrintScreen, false);
  assert.equal(seb.configDict.enableRightMouse, false);
  assert.equal(seb.configDict.allowPDFReaderToolbar, false);
  assert.equal(seb.configDict.downloadPDFFiles, false);
  assert.equal(seb.configDict.downloadAndOpenSebConfig, false);
  assert.equal(seb.configDict.allowScreenSharing, false);
  assert.equal(seb.configDict.allowVirtualMachine, false);
  assert.equal(seb.configDict.allowedDisplaysMaxNumber, 1);
  assert.equal(seb.configDict.URLFilterEnable, true);
  assert.equal(Array.isArray(seb.configDict.URLFilterRules), true);

  assert.equal(
    buildSebLaunchUri('https://vault.example.invalid/api/proxy/engagements/seb/config?projectId=1'),
    'sebs://vault.example.invalid/api/proxy/engagements/seb/config?projectId=1',
  );
  assert.equal(
    buildSebLaunchUri('http://127.0.0.1:3000/api/proxy/engagements/seb/config?projectId=1'),
    'seb://127.0.0.1:3000/api/proxy/engagements/seb/config?projectId=1',
  );

  // Live mode ALWAYS denies dev synthetic preview override
  const liveDenied = evaluateTwoModeLockdown({
    mode: 'live',
    sebVerified: false,
    allowSyntheticPreview: true,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  });
  assert.equal(liveDenied.allowedConfidential, false);
  assert.equal(liveDenied.syntheticOverrideActive, false);
  assert.equal(liveDenied.sessionMode, 'ROUTINE_WEB');

  // Local-synthetic dev flag allows watermarked preview testing
  const devAllowed = evaluateTwoModeLockdown({
    mode: 'local-synthetic',
    sebVerified: false,
    allowSyntheticPreview: true,
  });
  assert.equal(devAllowed.allowedConfidential, true);
  assert.equal(devAllowed.syntheticOverrideActive, true);
  assert.equal(devAllowed.sessionMode, 'SYNTHETIC_PREVIEW');
});

test('Choice 2: Watermarks sanitize PII, embed centered MF logo across PNG, PDF, and MP4 (ffmpeg)', async () => {
  assert.equal(sanitizeHandleForWatermark('director_one'), '@director_one');
  assert.equal(sanitizeHandleForWatermark('user@example.com'), '');
  assert.equal(sanitizeHandleForWatermark('+919876543210'), '');
  assert.equal(sanitizeHandleForWatermark('192.168.1.44'), '');

  // PNG image watermark + EXIF stripping
  const rawPng = await sharp({
    create: { width: 320, height: 220, channels: 3, background: { r: 230, g: 236, b: 242 } },
  }).png().toBuffer();
  const wmImg = await renderWatermarkedImageBuffer({
    inputBuffer: rawPng,
    viewerAlias: 'MF-AAAA1111-BBBB22',
    viewerHandle: '@director_one',
  });
  assert.equal(wmImg.exifStripped, true);
  assert.equal(wmImg.contentType, 'image/png');
  assert.notEqual(wmImg.originalSha256, wmImg.derivativeSha256);
  const wmMeta = await sharp(wmImg.bytes).metadata();
  assert.equal(wmMeta.exif, undefined);

  // PDF 1.4 watermark with hexagonal logo + alias + @handle
  const pdf = buildWatermarkedPdf({
    title: 'Locked Script Scene 1',
    pages: ['EXT. ROOFTOP - NIGHT.'],
    viewerAlias: 'MF-CCCC3333-DDDD44',
    viewerHandle: '@editor_two',
  });
  const pdfText = pdf.bytes.toString('latin1');
  assert.match(pdfText, /^%PDF-1\.4/);
  assert.match(pdfText, /MF-CCCC3333-DDDD44 @editor_two/);
  assert.match(pdfText, /\(MF\) Tj/);

  // Real MP4 video watermark via installed ffmpeg
  const ffmpegBin = detectFfmpegBinary();
  if (ffmpegBin) {
    const dir = mkdtempSync(join(tmpdir(), 'mf-vid-test-'));
    try {
      const samplePath = join(dir, 'sample.mp4');
      const gen = spawnSync(ffmpegBin, [
        '-y', '-f', 'lavfi', '-i', 'color=c=steelblue:s=320x240:d=1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', samplePath,
      ], { stdio: 'ignore', timeout: 15_000 });
      assert.equal(gen.status, 0);
      const mp4Buf = readFileSync(samplePath);
      assert.equal(detectAllowedVaultMagic('video/mp4', mp4Buf), true);
      const wmVid = await renderWatermarkedVideoPreview({
        inputBuffer: mp4Buf,
        viewerAlias: 'MF-EEEE5555-FFFF66',
        viewerHandle: '@dop_lead',
        maxDurationSec: 2,
      });
      assert.equal(wmVid.available, true);
      assert.equal(wmVid.contentType, 'video/mp4');
      assert.ok(wmVid.bytes.length > 0);
      assert.notEqual(wmVid.originalSha256, wmVid.derivativeSha256);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('Encrypted blob key resolution fails closed in live mode & AES-256-GCM rejects tampered AAD', () => {
  assert.throws(
    () => resolveVaultBlobKey({ env: {}, mode: 'live' }),
    /VAULT_ENCRYPTION_KEY_REQUIRED_IN_LIVE/,
  );
  const { key, keyId } = resolveVaultBlobKey({ env: {}, mode: 'local-synthetic' });
  const enc = encryptVaultBlob(Buffer.from('secret script bytes'), { key, keyId, aad: 'proj1:script.pdf' });
  const dec = decryptVaultBlob(enc, { key, aad: 'proj1:script.pdf' });
  assert.equal(dec.toString('utf8'), 'secret script bytes');
  assert.throws(() => decryptVaultBlob(enc, { key, aad: 'proj2:script.pdf' }));
});

test('Choice 4: Self-hosted NSFW gate flags explicit markers/metadata & ignores synthetic markers in live mode', async () => {
  const cleanPng = await sharp({
    create: { width: 120, height: 120, channels: 3, background: { r: 30, g: 80, b: 140 } },
  }).png().toBuffer();

  const clean = await analyzeBufferForNsfw({ bytes: cleanPng, contentType: 'image/png', filename: 'slate.png', mode: 'local-synthetic' });
  assert.equal(clean.flagged, false);
  assert.equal(clean.action, 'ALLOW');
  assert.equal(clean.autoBanAllowed, false);

  const kwFlag = await analyzeBufferForNsfw({ bytes: cleanPng, contentType: 'image/png', filename: 'explicit_nsfw_test.png', mode: 'local-synthetic' });
  assert.equal(kwFlag.flagged, true);
  assert.equal(kwFlag.action, 'QUARANTINE_AND_FREEZE');
  assert.equal(kwFlag.requiresHumanReview, true);

  const skinPng = await sharp({
    create: { width: 120, height: 120, channels: 3, background: { r: 215, g: 162, b: 132 } },
  }).png().toBuffer();
  const skinFlag = await analyzeBufferForNsfw({ bytes: skinPng, contentType: 'image/png', filename: 'frame.png', mode: 'local-synthetic' });
  assert.equal(skinFlag.flagged, true);

  const liveIgnored = await analyzeBufferForNsfw({
    bytes: cleanPng,
    contentType: 'image/png',
    filename: 'safe.png',
    syntheticNsfwLabel: 'Porn',
    mode: 'live',
  });
  assert.equal(liveIgnored.flagged, false);
});

test('Choice 5 & Digest: All 4 workflow templates have loop-back targets & digest forbids private notes', () => {
  const all = listWorkflowTemplates();
  assert.equal(all.length, 4);
  for (const key of ['FEATURE_FILM', 'SHORT_FILM', 'MUSIC_SCORE', 'REELS']) {
    const tpl = getWorkflowTemplate(key);
    assert.ok(tpl);
    assert.ok(tpl.steps.length >= 4);
    assert.equal(tpl.steps[0].loopTargetStepKey, null);
    for (let i = 1; i < tpl.steps.length; i += 1) {
      assert.equal(typeof tpl.steps[i].loopTargetStepKey, 'string');
    }
  }

  const digest = buildDailyDigestPayload({
    projectTitle: 'Monsoon Noir',
    reportDate: '2026-12-29',
    tasksDone: 3,
    tasksOpen: 2,
    workflowCurrentStep: 'PRINCIPAL_SHOOT',
  });
  assert.equal(digest.privateNotesIncluded, false);
  assert.equal(digest.revokedMembersExcluded, true);
  assert.equal(digest.summary, digest.text);
  assert.match(digest.summary, /Tasks Completed: 3/);
  assert.match(digest.summarySha256, /^[a-f0-9]{64}$/);
  assert.throws(
    () => buildDailyDigestPayload({ projectTitle: 'X', reportDate: '2026-12-29', privateNotesIncluded: true }),
    /PRIVATE_NOTES_FORBIDDEN_IN_DIGEST/,
  );
});
