import assert from 'node:assert/strict';
import test from 'node:test';
import { createUploadPipeline } from './pipeline.mjs';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FAKE_IMAGE = Buffer.concat([PNG_MAGIC, Buffer.from('synthetic-image-payload')]);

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

test('AT-MF-132 strips GPS/location metadata and preserves orientation while keeping original private', () => {
  const pipe = createUploadPipeline({ maxQuotaBytes: 1024 });
  const withExif = Buffer.concat([PNG_MAGIC, Buffer.from('EXIF:GPS=17.3850,78.4867;ORIENT=6;DATA=ok')]);
  const up = pipe.upload({ ownerId: 'u1', key: 'photo.png', declaredType: 'image/png', bytes: withExif });
  const processed = pipe.scanAndProcess({ objectId: up.objectId, scanner: () => 'CLEAN' });
  assert.equal(processed.metadataStripped, true);
  assert.equal(processed.orientationPreserved, true);
  assert.ok(!processed.derivativePreview.includes('GPS='));
  assert.ok(processed.derivativePreview.includes('ORIENT=6'));
  assert.notEqual(processed.originalSha256, processed.derivativeSha256);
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
