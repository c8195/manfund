import assert from 'node:assert/strict';
import test from 'node:test';
import { loadR2Config } from './r2-config.mjs';

test('R2 config enforces separate quarantine and derivatives buckets, region=auto, and short upload expiry', () => {
  assert.equal(loadR2Config({}).enabled, false);

  // Equal buckets must fail closed (MF-130)
  assert.throws(() => loadR2Config({
    R2_ACCOUNT_ID: 'acc123',
    R2_ACCESS_KEY_ID: 'key_placeholder',
    R2_SECRET_ACCESS_KEY: 'val_placeholder',
    R2_QUARANTINE_BUCKET: 'same-bucket',
    R2_DERIVATIVES_BUCKET: 'same-bucket',
  }), /SEPARATE_BUCKETS_REQUIRED/);

  // Long upload TTL rejected
  assert.throws(() => loadR2Config({
    R2_ACCOUNT_ID: 'acc123',
    R2_ACCESS_KEY_ID: 'key_placeholder',
    R2_SECRET_ACCESS_KEY: 'val_placeholder',
    R2_QUARANTINE_BUCKET: 'mf-quarantine',
    R2_DERIVATIVES_BUCKET: 'mf-derivatives',
    R2_UPLOAD_TTL_SECONDS: '9999',
  }), /INVALID_UPLOAD_TTL/);

  const valid = loadR2Config({
    R2_ACCOUNT_ID: 'acc123',
    R2_ACCESS_KEY_ID: 'key_placeholder',
    R2_SECRET_ACCESS_KEY: 'val_placeholder',
    R2_QUARANTINE_BUCKET: 'mf-quarantine',
    R2_DERIVATIVES_BUCKET: 'mf-derivatives',
    R2_UPLOAD_TTL_SECONDS: '180',
  });
  assert.equal(valid.enabled, true);
  assert.equal(valid.region, 'auto');
  assert.equal(valid.endpoint, 'https://acc123.r2.cloudflarestorage.com');
  assert.equal(valid.uploadTtlSeconds, 180);
});
