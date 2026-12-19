import sharp from 'sharp';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createUploadPipeline } from './pipeline.mjs';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FAKE_IMAGE = await sharp({ create: { width: 4, height: 2, channels: 3, background: 'red' } }).png().toBuffer();

test('AT-MF-126 detects single-byte tampering and withdraws preview eligibility pending review', () => {
  const pipe = createUploadPipeline({ maxQuotaBytes: 1024 });
  const uploaded = pipe.upload({ ownerId: 'u1', key: 'portfolio/a.png', declaredType: 'image/png', bytes: FAKE_IMAGE });
  pipe.scanAndProcess({ objectId: uploaded.objectId, scanner: () => 'CLEAN' });
  assert.equal(pipe.getDerivative({ objectId: uploaded.objectId, viewerId: 'u1', authorized: true }).eligible, true);

  // Tamper 1 byte in stored object
  pipe.tamperForTest(uploaded.objectId);
  const check = pipe.verifyIntegrity(uploaded.objectId);
  assert.equal(check.valid, false);
  assert.equal(check.previewEligible, false);
  assert.throws(() => pipe.getDerivative({ objectId: uploaded.objectId, viewerId: 'u1', authorized: true }), /INTEGRITY_MISMATCH/);
});

test('AT-MF-130 denies anonymous and public-worker reads of private keys while allowing authorized derivative', () => {
  const pipe = createUploadPipeline({ maxQuotaBytes: 1024 });
  const uploaded = pipe.upload({ ownerId: 'u1', key: 'private/id-proof.png', declaredType: 'image/png', bytes: FAKE_IMAGE, bucket: 'QUARANTINE' });
  pipe.scanAndProcess({ objectId: uploaded.objectId, scanner: () => 'CLEAN' });

  assert.throws(() => pipe.readRaw({ key: 'private/id-proof.png', callerRole: 'ANONYMOUS' }), /PRIVATE_BUCKET_DENIED/);
  assert.throws(() => pipe.readRaw({ key: 'private/id-proof.png', callerRole: 'PUBLIC_IMAGE_WORKER' }), /PRIVATE_BUCKET_DENIED/);
  const deriv = pipe.getDerivative({ objectId: uploaded.objectId, viewerId: 'u1', authorized: true });
  assert.equal(deriv.eligible, true);
  assert.equal(deriv.bucket, 'DERIVATIVES');
});

test('AT-MF-131 rejects mislabeled file and scanner failure; clean retry produces one cleared result', () => {
  const pipe = createUploadPipeline({ maxQuotaBytes: 1024 });
  const mislabeled = pipe.upload({
    ownerId: 'u1',
    key: 'bad.png',
    declaredType: 'image/png',
    bytes: Buffer.from('NOT_A_PNG_SCRIPT'),
  });
  const resBad = pipe.scanAndProcess({ objectId: mislabeled.objectId, scanner: () => 'CLEAN' });
  assert.equal(resBad.status, 'REJECTED_TYPE_MISMATCH');
  assert.throws(() => pipe.getDerivative({ objectId: mislabeled.objectId, viewerId: 'u1', authorized: true }), /NOT_CLEARED/);

  const valid = pipe.upload({ ownerId: 'u1', key: 'good.png', declaredType: 'image/png', bytes: FAKE_IMAGE });
  const outage = pipe.scanAndProcess({ objectId: valid.objectId, scanner: () => { throw new Error('SCANNER_DOWN'); } });
  assert.equal(outage.status, 'PENDING_SCAN');
  assert.throws(() => pipe.getDerivative({ objectId: valid.objectId, viewerId: 'u1', authorized: true }), /NOT_CLEARED/);

  const retry = pipe.scanAndProcess({ objectId: valid.objectId, scanner: () => 'CLEAN' });
  assert.equal(retry.status, 'CLEARED');
  assert.equal(pipe.getDerivative({ objectId: valid.objectId, viewerId: 'u1', authorized: true }).eligible, true);
});

test('AT-MF-132 rotates real PNG pixels and removes embedded EXIF', async () => {
  const pipe = createUploadPipeline();
  const bytes = await sharp(FAKE_IMAGE).withMetadata({ orientation: 6 })
    .withExifMerge({ IFD0: { ImageDescription: 'GPS=synthetic' } }).png().toBuffer();
  assert.ok((await sharp(bytes).metadata()).exif);
  const { objectId } = pipe.upload({ ownerId: 'a', key: 'photo.png', declaredType: 'image/png', bytes });
  const processed = pipe.scanAndProcess({ objectId, scanner: () => 'CLEAN' });
  assert.equal(processed.status, 'CLEARED');
  const { bytes: output } = pipe.getDerivative({ objectId, viewerId: 'a', authorized: true });
  const result = await sharp(output).metadata();
  assert.equal(result.exif, undefined);
  assert.deepEqual([result.width, result.height], [2,4]);
  assert.notEqual(processed.originalSha256, processed.derivativeSha256);
  const bad = pipe.upload({ ownerId: 'a', key: 'bad.png', declaredType: 'image/png', bytes: PNG_MAGIC });
  assert.equal(pipe.scanAndProcess({ objectId: bad.objectId, scanner: () => 'CLEAN' }).status, 'REJECTED_DECODE');
});

test('AT-MF-171 races two uploads against one remaining quota slot and returns capacity on failed conversion', async () => {
  const pipe = createUploadPipeline({ maxQuotaBytes: 100 });
  const [r1, r2] = await Promise.all([
    pipe.reserveQuota({ ownerId: 'u1', bytes: 80 }),
    pipe.reserveQuota({ ownerId: 'u1', bytes: 80 }),
  ]);
  const winners = [r1, r2].filter(r => r.status === 'RESERVED');
  const losers = [r1, r2].filter(r => r.status === 'QUOTA_EXCEEDED');
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);

  // Failed conversion releases quota without making file visible
  pipe.releaseReservation({ reservationId: winners[0].reservationId, reason: 'CONVERSION_FAILED' });
  const retry = await pipe.reserveQuota({ ownerId: 'u1', bytes: 80 });
  assert.equal(retry.status, 'RESERVED');
});

test('AT-B04 one cleared example qualifies while private evidence needs live assignment and deletion is final', async () => {
  const { createPortfolioAndClaims } = await import('../profile/portfolio-claims.mjs');
  const claims = createPortfolioAndClaims();
  const pipe = createUploadPipeline();
  const accountId = 'newcomer';
  const upload = (key, projectId) => pipe.upload({ ownerId: accountId, key, projectId,
    declaredType: 'image/png', bytes: FAKE_IMAGE }).objectId;
  for (const title of ['example','held']) {
    const objectId = upload(title);
    const { status } = pipe.scanAndProcess({ objectId, scanner: () => title === 'example' ? 'CLEAN' : 'FLAGGED' });
    claims.addPortfolioItem({ accountId, title, rightsDeclared: true,
      scanStatus: status === 'CLEARED' ? 'CLEAN' : 'FLAGGED', previewAllowed: true });
  }
  assert.equal(claims.isEligibleForApplication(accountId), true);
  assert.deepEqual(claims.getReviewerPreviews(accountId).map(i => i.title), ['example']);
  const objectId = upload('proof', 'project-a');
  pipe.scanAndProcess({ objectId, scanner: () => 'CLEAN' });
  const grant = { objectId, projectId: 'project-a', viewerId: 'reviewer', authorized: true };
  assert.throws(() => pipe.getDerivative(grant), /FORBIDDEN/);
  pipe.assignReviewer({ ...grant, ownerId: accountId });
  assert.ok(pipe.getDerivative(grant).eligible);
  assert.throws(() => pipe.getDerivative({ ...grant, projectId: 'project-b' }), /FORBIDDEN/);
  assert.throws(() => pipe.getDerivative({ ...grant, viewerId: 'other' }), /FORBIDDEN/);
  pipe.assignReviewer({ ...grant, ownerId: accountId, viewerId: 'other' });
  assert.throws(() => pipe.getDerivative(grant), /FORBIDDEN/);
  assert.throws(() => pipe.deleteObject({ objectId, ownerId: 'other' }), /FORBIDDEN/);
  pipe.deleteObject({ objectId, ownerId: accountId });
  assert.throws(() => pipe.getDerivative({ ...grant, viewerId: 'other' }), /OBJECT_NOT_FOUND/);
});

test('MF-171 binds capacity to uploads, expires unused reservations and denies tampered retries', async () => {
  let now = 1;
  const pipe = createUploadPipeline({ maxQuotaBytes: FAKE_IMAGE.length, clock: () => now, reservationMs: 50 });
  const args = { ownerId: 'a', bytes: FAKE_IMAGE.length };
  await pipe.reserveQuota(args);
  now += 50;
  const r = await pipe.reserveQuota(args);
  assert.equal(r.status, 'RESERVED');
  const input = { ownerId: 'a', key: 'a', bytes: FAKE_IMAGE, declaredType: 'image/png' };
  assert.throws(() => pipe.upload(input), /QUOTA/);
  const { objectId } = pipe.upload({ ...input, reservationId: r.reservationId });
  assert.throws(() => pipe.upload({ ...input, reservationId: r.reservationId }), /RESERVATION/);
  pipe.tamperForTest(objectId);
  assert.throws(() => pipe.scanAndProcess({ objectId, scanner: () => 'CLEAN' }), /INTEGRITY/);
});
