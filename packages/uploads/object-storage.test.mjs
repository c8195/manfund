import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { createObjectStorageAdapter } from './object-storage.mjs';

const sha256Hex = buf => createHash('sha256').update(buf).digest('hex');

test('object-storage fallback adapter returns enabled: false when endpoint is unset and supports optional fallbackStore', async () => {
  const noStore = createObjectStorageAdapter({ env: {} });
  assert.equal(noStore.enabled, false);
  assert.equal(noStore.mode, 'pg-fallback');
  const putNoStore = await noStore.putObject({
    bucketKind: 'derivatives',
    key: 'derivatives/m1.png',
    body: Buffer.from('png-data'),
  });
  assert.equal(putNoStore.stored, false);
  assert.equal(await noStore.getObject({ bucketKind: 'derivatives', key: 'derivatives/m1.png' }), null);
  assert.throws(() => noStore.createPresignedGetUrl({ bucketKind: 'derivatives', key: 'derivatives/m1.png' }), /OBJECT_STORAGE_DISABLED/);

  const mem = new Map();
  const withStore = createObjectStorageAdapter({ env: {}, fallbackStore: mem });
  assert.equal(withStore.enabled, false);
  const bytes = Buffer.from('webp-bytes');
  const putOk = await withStore.putObject({
    bucketKind: 'derivatives',
    key: 'derivatives/m1.webp',
    body: bytes,
    contentType: 'image/webp',
    sha256: sha256Hex(bytes),
  });
  assert.equal(putOk.stored, true);
  const got = await withStore.getObject({ bucketKind: 'derivatives', key: 'derivatives/m1.webp' });
  assert.deepEqual(got, bytes);
  const del = await withStore.deleteObject({ bucketKind: 'derivatives', key: 'derivatives/m1.webp' });
  assert.equal(del.deleted, true);
  assert.equal(await withStore.getObject({ bucketKind: 'derivatives', key: 'derivatives/m1.webp' }), null);

  await assert.rejects(() => withStore.putObject({ bucketKind: 'quarantine', key: '../escape', body: bytes }), /INVALID_OBJECT_KEY/);
});

test('object-storage enforces separate buckets, SigV4 signing, presign TTL bounds, and mock HTTP floci PUT/GET/DELETE round-trip', async (t) => {
  assert.throws(() => createObjectStorageAdapter({
    config: {
      enabled: true,
      mode: 's3',
      region: 'us-east-1',
      endpoint: 'http://127.0.0.1:4566',
      forcePathStyle: true,
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      quarantineBucket: 'same',
      derivativesBucket: 'same',
      uploadTtlSeconds: 300,
      downloadTtlSeconds: 900,
    },
  }), /SEPARATE_BUCKETS_REQUIRED/);

  const objects = new Map();
  const requests = [];
  const srv = createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ method: req.method, pathname: url.pathname, headers: req.headers, query: url.searchParams });

    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('AWS4-HMAC-SHA256 Credential=floci_key/') || !req.headers['x-amz-date'] || !req.headers['x-amz-content-sha256']) {
      res.writeHead(403);
      res.end('Missing SigV4');
      return;
    }

    if (req.method === 'PUT') {
      objects.set(url.pathname, body);
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method === 'GET') {
      const hit = objects.get(url.pathname);
      if (!hit) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(hit);
      return;
    }
    if (req.method === 'DELETE') {
      const existed = objects.delete(url.pathname);
      res.writeHead(existed ? 204 : 404);
      res.end();
      return;
    }
    res.writeHead(405);
    res.end();
  });

  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const port = srv.address().port;

  const fixedNow = new Date('2026-12-28T12:00:00.000Z');
  const adapter = createObjectStorageAdapter({
    env: {
      S3_ENDPOINT: `http://127.0.0.1:${port}`,
      S3_ACCESS_KEY_ID: 'floci_key',
      S3_SECRET_ACCESS_KEY: 'floci_secret_value',
      S3_QUARANTINE_BUCKET: 'mf-quarantine',
      S3_DERIVATIVES_BUCKET: 'mf-derivatives',
      S3_DOWNLOAD_TTL_SECONDS: '900',
    },
    clock: () => fixedNow,
  });

  assert.equal(adapter.enabled, true);
  assert.equal(adapter.mode, 's3');

  const payload = Buffer.from('synthetic-image-payload');
  const payloadSha = sha256Hex(payload);

  const putRes = await adapter.putObject({
    bucketKind: 'quarantine',
    key: 'uploads/item-1.png',
    body: payload,
    contentType: 'image/png',
    sha256: payloadSha,
  });
  assert.equal(putRes.stored, true);
  assert.equal(putRes.bucket, 'mf-quarantine');
  assert.equal(putRes.sha256, payloadSha);

  const fetched = await adapter.getObject({ bucketKind: 'quarantine', key: 'uploads/item-1.png' });
  assert.deepEqual(fetched, payload);

  // Separate bucket cannot see quarantine object
  assert.equal(await adapter.getObject({ bucketKind: 'derivatives', key: 'uploads/item-1.png' }), null);

  // Presign TTL bounds & SigV4 query parameters
  assert.throws(() => adapter.createPresignedGetUrl({ bucketKind: 'derivatives', key: 'd/1.webp', expiresInSeconds: 10 }), /INVALID_PRESIGN_TTL/);
  assert.throws(() => adapter.createPresignedGetUrl({ bucketKind: 'derivatives', key: 'd/1.webp', expiresInSeconds: 1200 }), /INVALID_PRESIGN_TTL/);
  const presigned = new URL(adapter.createPresignedGetUrl({ bucketKind: 'derivatives', key: 'd/1.webp', expiresInSeconds: 120 }));
  assert.equal(presigned.pathname, '/mf-derivatives/d/1.webp');
  assert.equal(presigned.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(presigned.searchParams.get('X-Amz-Credential'), 'floci_key/20261228/us-east-1/s3/aws4_request');
  assert.equal(presigned.searchParams.get('X-Amz-Date'), '20261228T120000Z');
  assert.equal(presigned.searchParams.get('X-Amz-Expires'), '120');
  assert.equal(presigned.searchParams.get('X-Amz-SignedHeaders'), 'host');
  assert.match(presigned.searchParams.get('X-Amz-Signature') || '', /^[0-9a-f]{64}$/);

  const delRes = await adapter.deleteObject({ bucketKind: 'quarantine', key: 'uploads/item-1.png' });
  assert.equal(delRes.deleted, true);
  assert.equal(await adapter.getObject({ bucketKind: 'quarantine', key: 'uploads/item-1.png' }), null);
  assert.equal(requests.some(r => r.method === 'PUT' && r.pathname === '/mf-quarantine/uploads/item-1.png'), true);
});
