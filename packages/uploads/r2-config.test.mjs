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

test('S3/floci config allows local HTTP in synthetic mode, enforces HTTPS in live mode, and validates download TTL', () => {
  const floci = loadR2Config({
    S3_ENDPOINT: 'http://127.0.0.1:4566/',
    S3_ACCESS_KEY_ID: 'floci_key',
    S3_SECRET_ACCESS_KEY: 'floci_secret',
    S3_QUARANTINE_BUCKET: 'mf-quarantine',
    S3_DERIVATIVES_BUCKET: 'mf-derivatives',
  });
  assert.equal(floci.enabled, true);
  assert.equal(floci.mode, 's3');
  assert.equal(floci.region, 'us-east-1');
  assert.equal(floci.forcePathStyle, true);
  assert.equal(floci.endpoint, 'http://127.0.0.1:4566');

  // Non-local HTTP rejected even in non-live mode
  assert.throws(() => loadR2Config({
    S3_ENDPOINT: 'http://s3.example.invalid:4566',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    S3_QUARANTINE_BUCKET: 'q',
    S3_DERIVATIVES_BUCKET: 'd',
  }), /INSECURE_STORAGE_ENDPOINT/);

  // Live mode strictly rejects http:// even on 127.0.0.1
  assert.throws(() => loadR2Config({
    MANFUND_ENV: 'live',
    S3_ENDPOINT: 'http://127.0.0.1:4566',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    S3_QUARANTINE_BUCKET: 'q',
    S3_DERIVATIVES_BUCKET: 'd',
  }), /INSECURE_STORAGE_ENDPOINT/);

  // Live mode accepts https:// endpoint
  const liveHttps = loadR2Config({
    MANFUND_ENV: 'live',
    S3_ENDPOINT: 'https://storage.manfund.example.invalid',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    S3_QUARANTINE_BUCKET: 'mf-q',
    S3_DERIVATIVES_BUCKET: 'mf-d',
    S3_DOWNLOAD_TTL_SECONDS: '600',
  });
  assert.equal(liveHttps.enabled, true);
  assert.equal(liveHttps.downloadTtlSeconds, 600);

  assert.throws(() => loadR2Config({
    S3_ENDPOINT: 'http://127.0.0.1:4566',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    S3_QUARANTINE_BUCKET: 'q',
    S3_DERIVATIVES_BUCKET: 'd',
    S3_DOWNLOAD_TTL_SECONDS: '7200',
  }), /INVALID_DOWNLOAD_TTL/);
});
