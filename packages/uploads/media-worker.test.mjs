import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { processNextRichMedia } from './media-worker.mjs';
import { createObjectStorageAdapter } from './object-storage.mjs';

const sha256Hex = buf => createHash('sha256').update(buf).digest('hex');

function createTxTrackingPool(handler) {
  const events = [];
  let inTx = false;
  let clientSeq = 0;

  return {
    events,
    isTxOpen: () => inTx,
    async connect() {
      const cid = ++clientSeq;
      return {
        async query(sql, params = []) {
          events.push({ cid, sql, params });
          if (sql === 'BEGIN') inTx = true;
          if (sql === 'COMMIT' || sql === 'ROLLBACK') inTx = false;
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("session_user = 'mf_processor'")) {
            return { rows: [{ ok: true }], rowCount: 1 };
          }
          return handler(sql, params, cid);
        },
        release() {
          events.push({ cid, released: true });
        },
      };
    },
  };
}

test('processNextRichMedia commits claim Tx 1 before scanner/sharp runs and releases claim on SCANNER_UNAVAILABLE', async () => {
  const pngBuf = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 120, b: 180 } },
  }).png().toBuffer();

  const mediaId = '90000000-0000-4000-8000-000000000001';
  let txOpenDuringScan = null;

  const pool = createTxTrackingPool(async (sql) => {
    if (sql.includes('claim_next_rich_media')) {
      return {
        rows: [{
          claimed: {
            mediaId,
            mimeType: 'image/png',
            mediaKind: 'image',
            filename: 'frame.png',
            storageBackend: 'pg',
            quarantineBytesBase64: pngBuf.toString('base64'),
            originalSha256: sha256Hex(pngBuf),
          },
        }],
      };
    }
    if (sql.includes('release_rich_media_claim')) {
      return { rows: [{ released: true }] };
    }
    return { rows: [] };
  });

  const res = await processNextRichMedia(pool, {
    scanner: async () => {
      txOpenDuringScan = pool.isTxOpen();
      pool.events.push({ scannerRan: true });
      return 'UNAVAILABLE';
    },
  });

  assert.equal(res.processed, false);
  assert.equal(res.status, 'PENDING_SCAN');
  assert.equal(res.mediaId, mediaId);
  assert.equal(res.reason, 'SCANNER_UNAVAILABLE');
  assert.equal(txOpenDuringScan, false);

  const claimCommitIdx = pool.events.findIndex(e => e.cid === 1 && e.sql === 'COMMIT');
  const scannerIdx = pool.events.findIndex(e => e.scannerRan === true);
  const releaseIdx = pool.events.findIndex(e => typeof e.sql === 'string' && e.sql.includes('release_rich_media_claim'));
  const releaseCommitIdx = pool.events.findIndex(e => e.cid === 2 && e.sql === 'COMMIT');

  assert.ok(claimCommitIdx !== -1 && scannerIdx !== -1 && claimCommitIdx < scannerIdx);
  assert.ok(releaseIdx !== -1 && releaseIdx > scannerIdx && releaseCommitIdx > releaseIdx);
  assert.equal(pool.events.some(e => typeof e.sql === 'string' && e.sql.includes('complete_rich_media')), false);
});

test('processNextRichMedia persists WebP and S3 derivative keys in Tx 2 after closing Tx 1 before scan', async () => {
  const pngBuf = await sharp({
    create: { width: 64, height: 32, channels: 3, background: { r: 220, g: 140, b: 40 } },
  }).png().toBuffer();
  const mediaId = '90000000-0000-4000-8000-000000000002';
  const quarantineKey = `quarantine/${mediaId}.png`;
  const uploaded = new Map();
  const deleted = [];
  let txOpenDuringScan = null;
  let completeArgs = null;
  let variantsArgs = null;

  const mockS3 = createObjectStorageAdapter({
    config: {
      enabled: true,
      mode: 's3',
      region: 'us-east-1',
      endpoint: 'http://127.0.0.1:4566',
      forcePathStyle: true,
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      quarantineBucket: 'mf-q',
      derivativesBucket: 'mf-d',
      uploadTtlSeconds: 300,
      downloadTtlSeconds: 900,
    },
    fetchImpl: async (rawUrl, init) => {
      const u = new URL(rawUrl);
      if (init.method === 'GET' && u.pathname === `/mf-q/${quarantineKey}`) {
        return new Response(pngBuf, { status: 200 });
      }
      if (init.method === 'PUT') {
        uploaded.set(u.pathname, Buffer.from(init.body));
        return new Response('', { status: 200 });
      }
      if (init.method === 'DELETE') {
        deleted.push(u.pathname);
        return new Response('', { status: 204 });
      }
      return new Response('', { status: 404 });
    },
  });

  const pool = createTxTrackingPool(async (sql, params) => {
    if (sql.includes('claim_next_rich_media')) {
      return {
        rows: [{
          claimed: {
            mediaId,
            mimeType: 'image/png',
            mediaKind: 'image',
            filename: 'wide.png',
            storageBackend: 's3',
            quarantineKey,
            originalSha256: sha256Hex(pngBuf),
          },
        }],
      };
    }
    if (sql.includes('complete_rich_media')) {
      completeArgs = params;
      return { rows: [{ ok: true }] };
    }
    if (sql.includes('set_rich_media_variants')) {
      variantsArgs = params;
      return { rows: [{ ok: true }] };
    }
    return { rows: [] };
  });

  const res = await processNextRichMedia(pool, {
    objectStorage: mockS3,
    scanner: async () => {
      txOpenDuringScan = pool.isTxOpen();
      return 'CLEAN';
    },
  });

  assert.equal(res.processed, true);
  assert.equal(res.status, 'CLEARED');
  assert.equal(res.mediaId, mediaId);
  assert.equal(txOpenDuringScan, false);

  // S3 derivatives uploaded (PNG + WebP + responsive variant) and quarantine object deleted
  assert.ok(uploaded.has(`/mf-d/derivatives/${mediaId}.png`));
  assert.ok(uploaded.has(`/mf-d/derivatives/${mediaId}.webp`));
  assert.ok(uploaded.has(`/mf-d/derivatives/${mediaId}-480w.webp`));
  assert.deepEqual(deleted, [`/mf-q/${quarantineKey}`]);

  // Tx 2 calls complete_rich_media (with null PG derivative_bytes) and set_rich_media_variants ('s3', keys, variantsJson)
  assert.ok(completeArgs);
  assert.equal(completeArgs[0], mediaId);
  assert.equal(completeArgs[1], 'CLEARED');
  assert.equal(completeArgs[3], null);
  assert.ok(variantsArgs);
  assert.equal(variantsArgs[0], mediaId);
  assert.equal(variantsArgs[1], 's3');
  assert.equal(variantsArgs[2], `derivatives/${mediaId}.png`);
  assert.equal(variantsArgs[3], null);
  assert.equal(variantsArgs[4], `derivatives/${mediaId}.webp`);
  assert.match(variantsArgs[5], /^[0-9a-f]{64}$/);
  const parsedVariants = JSON.parse(variantsArgs[6]);
  assert.ok(Array.isArray(parsedVariants) && parsedVariants.length >= 1);
  assert.equal(parsedVariants[0].key, `derivatives/${mediaId}-480w.webp`);
});
