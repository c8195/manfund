import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { Client } from 'pg';
import sharp from 'sharp';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { processNextRichMedia } from '../packages/uploads/media-worker.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000007a1';
const B = '00000000-0000-4000-8000-0000000007b2';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function makeDynamicEicarBytes() {
  const parts = [
    'WDVPIVAlQEFQWzRc',
    'UFpYNTQoUF4pN0ND',
    'KTd9JEVJQ0FSLVNU',
    'QU5EQVJELUFOVElW',
    'SVJVUy1URVNULUZJ',
    'TEUhJEgrSCo=',
  ];
  return Buffer.from(parts.join(''), 'base64');
}

function buildFlatePdf({ streams, pageCount = 2 }) {
  const pageRefs = Array.from({ length: pageCount }, (_, i) => `${3 + i} 0 R`).join(' ');
  const parts = [
    Buffer.from('%PDF-1.4\n', 'latin1'),
    Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
    Buffer.from(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${pageCount} >>\nendobj\n`, 'latin1'),
  ];
  const contentStartId = 3 + pageCount;
  for (let p = 0; p < pageCount; p += 1) {
    const hasStream = p < streams.length;
    const contentsEntry = hasStream ? ` /Contents ${contentStartId + p} 0 R` : '';
    parts.push(Buffer.from(`${3 + p} 0 obj\n<< /Type /Page /Parent 2 0 R${contentsEntry} >>\nendobj\n`, 'latin1'));
  }
  for (let s = 0; s < streams.length; s += 1) {
    const compressed = deflateSync(Buffer.from(streams[s], 'latin1'));
    parts.push(
      Buffer.from(`${contentStartId + s} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      compressed,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    );
  }
  parts.push(Buffer.from('%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}

function isoBox(type, payload) {
  const buf = Buffer.alloc(8 + payload.length);
  buf.writeUInt32BE(buf.length, 0);
  buf.write(type, 4, 4, 'ascii');
  payload.copy(buf, 8);
  return buf;
}

function buildMinimalIsoBmff({
  majorBrand = 'isom',
  compatBrands = ['iso2', 'avc1', 'mp41'],
  width = 1280,
  height = 720,
  timescale = 1000,
  duration = 5000,
  codecFourcc = 'avc1',
} = {}) {
  const ftypPayload = Buffer.alloc(8 + compatBrands.length * 4);
  ftypPayload.write(majorBrand.padEnd(4, ' ').slice(0, 4), 0, 4, 'ascii');
  ftypPayload.writeUInt32BE(512, 4);
  compatBrands.forEach((b, idx) => {
    ftypPayload.write(b.padEnd(4, ' ').slice(0, 4), 8 + idx * 4, 4, 'ascii');
  });
  const mvhdPayload = Buffer.alloc(100);
  mvhdPayload.writeUInt32BE(timescale, 12);
  mvhdPayload.writeUInt32BE(duration, 16);

  const tkhdPayload = Buffer.alloc(84);
  tkhdPayload.writeUInt32BE(width * 65536, 76);
  tkhdPayload.writeUInt32BE(height * 65536, 80);

  const hdlrPayload = Buffer.alloc(24);
  hdlrPayload.write('vide', 8, 4, 'ascii');

  const mdhdPayload = Buffer.alloc(24);
  mdhdPayload.writeUInt32BE(timescale, 12);
  mdhdPayload.writeUInt32BE(duration, 16);

  const stsdPayload = Buffer.alloc(24);
  stsdPayload.writeUInt32BE(1, 4);
  stsdPayload.writeUInt32BE(16, 8);
  stsdPayload.write(codecFourcc.padEnd(4, ' ').slice(0, 4), 12, 4, 'ascii');

  const sttsPayload = Buffer.alloc(16);
  sttsPayload.writeUInt32BE(1, 4);
  sttsPayload.writeUInt32BE(120, 8);
  sttsPayload.writeUInt32BE(40, 12);

  return Buffer.concat([
    isoBox('ftyp', ftypPayload),
    isoBox('moov', Buffer.concat([
      isoBox('mvhd', mvhdPayload),
      isoBox('trak', Buffer.concat([
        isoBox('tkhd', tkhdPayload),
        isoBox('mdia', Buffer.concat([
          isoBox('mdhd', mdhdPayload),
          isoBox('hdlr', hdlrPayload),
          isoBox('minf', isoBox('stbl', Buffer.concat([isoBox('stsd', stsdPayload), isoBox('stts', sttsPayload)]))),
        ])),
      ])),
    ])),
  ]);
}

test('Milestone M7 PG19 integration: 0056 RLS/guards, chunked SHA-256 uploads, BlurHash/focal/ALT, FlateDecode PDF, EICAR quarantine, ADR-020 video, feed/articles, realtime NOTIFY & quota delete', async t => {
  const db = await localPostgres(t, { auth: true });
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const shaA = sha256Hex(Buffer.from(tokA));
  const shaB = sha256Hex(Buffer.from(tokB));

  const migration0056 = readFileSync(resolve('db/migrations/0056_m7_rich_media_pipeline.sql'), 'utf8');

  // Test idempotent replay of 0056 and seed synthetic users
  db.stop();
  db.sql(migration0056);
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'm7-a@example.invalid', now(), now(), true),
      ('${B}', 'm7-b@example.invalid', now(), now(), true);

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('${ISSUER}', 'm7-sub-a', '${A}', '${AUDIENCE}', now() + interval '2 hours'),
      ('${ISSUER}', 'm7-sub-b', '${B}', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      ('${randomUUID()}', '${A}', 'dev-m7-a', 1, decode('${shaA}', 'hex'), '${ISSUER}', 'm7-sub-a', '${AUDIENCE}', now() + interval '2 hours'),
      ('${randomUUID()}', '${B}', 'dev-m7-b', 1, decode('${shaB}', 'hex'), '${ISSUER}', 'm7-sub-b', '${AUDIENCE}', now() + interval '2 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('${A}', 'm7-alpha'),
      ('${B}', 'm7-bravo');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio) VALUES
      ('${A}', 'M7 Alpha Creator', 'Synthetic M7 Alpha'),
      ('${B}', 'M7 Bravo Creator', 'Synthetic M7 Bravo');
  `);
  db.start();

  const rawNotifies = [];
  const rawPgClient = new Client({
    host: db.workerPool.options.host,
    port: db.workerPool.options.port,
    database: fixtureDb,
    user: 'mf_processor',
    ssl: false,
  });
  rawPgClient.on('error', () => {});
  await rawPgClient.connect();
  rawPgClient.on('notification', msg => {
    if (msg.channel === 'mf_realtime') {
      assert.ok(Buffer.byteLength(msg.payload, 'utf8') <= 8000, 'pg_notify exceeded 8000 bytes');
      rawNotifies.push(JSON.parse(msg.payload));
    }
  });
  await rawPgClient.query('LISTEN mf_realtime');
  t.after(async () => {
    await rawPgClient.end().catch(() => {});
  });

  const api = await startApi({ port: 0, authPool: db.authPool });
  const originUrl = await api.getUrl();
  const mediaBase = `${originUrl}/api/v1/media/`;
  const feedBase = `${originUrl}/api/v1/community/`;
  const articlesBase = `${originUrl}/api/v1/articles/`;

  try {
    const reqJson = async (baseUrl, route, { method = 'GET', token, body, binaryBody } = {}) => {
      const res = await fetch(baseUrl + route, {
        method,
        redirect: 'manual',
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(binaryBody !== undefined
            ? { 'content-type': 'application/octet-stream' }
            : body !== undefined
              ? { 'content-type': 'application/json' }
              : {}),
        },
        body: binaryBody !== undefined ? binaryBody : body !== undefined ? JSON.stringify(body) : undefined,
      });
      const contentType = res.headers.get('content-type') || '';
      const buf = Buffer.from(await res.arrayBuffer());
      let json = null;
      if (contentType.includes('application/json') || contentType.includes('application/problem+json')) {
        json = JSON.parse(buf.toString('utf8'));
      }
      return { status: res.status, headers: res.headers, contentType, buf, json };
    };

    const callMedia = (route, opts) => reqJson(mediaBase, route, opts);
    const callFeed = (route, opts) => reqJson(feedBase, route, opts);
    const callArt = (route, opts) => reqJson(articlesBase, route, opts);

    const asAccount = async (accountId, sqlText, params = []) => {
      const client = await db.authPool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT pg_catalog.set_config('manfund.account_id', $1, true)`, [accountId]);
        const res = await client.query(sqlText, params);
        await client.query('COMMIT');
        return res;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    };

    // ── 1. FORCE RLS & mf_auth vs mf_processor Role Separation ────────────────
    await t.test('0056 FORCE RLS, media_object 42501, and media_metadata system-column forgery guard', async () => {
      const rlsCheck = await db.authPool.query(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'mf_uploads'
           AND c.relname IN ('upload_session', 'upload_chunk', 'media_object', 'media_metadata')
         ORDER BY c.relname`,
      );
      assert.equal(rlsCheck.rowCount, 4);
      for (const row of rlsCheck.rows) {
        assert.equal(row.relrowsecurity, true, `${row.relname} must enable RLS`);
        assert.equal(row.relforcerowsecurity, true, `${row.relname} must FORCE RLS`);
      }

      // mf_auth STILL cannot SELECT from mf_uploads.media_object (42501)
      await assert.rejects(
        () => asAccount(A, 'SELECT * FROM mf_uploads.media_object LIMIT 1'),
        err => err.code === '42501',
      );

      // Direct mf_auth INSERT forging system columns on media_metadata -> 42501 SYSTEM_COLUMN_FORBIDDEN
      const dummyMediaId = randomUUID();
      const dummyBytes = Buffer.alloc(64, 0x22);
      await asAccount(
        A,
        `INSERT INTO mf_uploads.media_object (
           id, owner_id, bucket, object_key, original_sha256, byte_size, private_bytes
         ) VALUES ($1, $2, 'QUARANTINE', $3, $4, 64, $5)`,
        [dummyMediaId, A, `m7/guard-${dummyMediaId}`, sha256Hex(dummyBytes), dummyBytes],
      );

      await assert.rejects(
        () =>
          asAccount(
            A,
            `INSERT INTO mf_uploads.media_metadata (media_id, owner_id, scan_status, processing_status, blurhash)
             VALUES ($1, $2, 'CLEARED', 'COMPLETE', 'LFE@$F9F00~qIU%M%M~q00M{00~q')`,
            [dummyMediaId, A],
          ),
        err => err.code === '42501' && /SYSTEM_COLUMN_FORBIDDEN/.test(err.message),
      );

      // Spoofing manfund.media_rpc_active='1' as mf_auth MUST STILL fail direct INSERT on system columns (42501)
      {
        const spoofClient = await db.authPool.connect();
        try {
          await spoofClient.query('BEGIN');
          await spoofClient.query(`SELECT pg_catalog.set_config('manfund.account_id', $1, true)`, [A]);
          await spoofClient.query(`SELECT pg_catalog.set_config('manfund.media_rpc_active', '1', true)`);
          await assert.rejects(
            () =>
              spoofClient.query(
                `INSERT INTO mf_uploads.media_metadata (media_id, owner_id, scan_status, processing_status, blurhash, is_public_mass_video)
                 VALUES ($1, $2, 'CLEARED', 'COMPLETE', 'LFE@$F9F00~qIU%M%M~q00M{00~q', true)`,
                [dummyMediaId, A],
              ),
            err => err.code === '42501' && /SYSTEM_COLUMN_FORBIDDEN/.test(err.message),
          );
          await spoofClient.query('ROLLBACK').catch(() => {});
        } finally {
          spoofClient.release();
        }
      }

      // Safe initial-default INSERT succeeds, then direct mf_auth UPDATE on system columns fails (42501),
      // while direct mf_auth UPDATE on alt_text/focal_x/focal_y succeeds.
      await asAccount(
        A,
        `INSERT INTO mf_uploads.media_metadata (media_id, owner_id, alt_text, focal_x, focal_y)
         VALUES ($1, $2, 'Initial alt', 0.1, -0.2)`,
        [dummyMediaId, A],
      );

      await assert.rejects(
        () =>
          asAccount(
            A,
            `UPDATE mf_uploads.media_metadata SET scan_status = 'CLEARED' WHERE media_id = $1`,
            [dummyMediaId],
          ),
        err => err.code === '42501' && /SYSTEM_COLUMN_FORBIDDEN/.test(err.message),
      );

      // Spoofing manfund.media_rpc_active='1' as mf_auth MUST STILL fail direct UPDATE on system columns (42501)
      for (const [colSql, params] of [
        [`UPDATE mf_uploads.media_metadata SET scan_status = 'CLEARED' WHERE media_id = $1`, [dummyMediaId]],
        [`UPDATE mf_uploads.media_metadata SET processing_status = 'COMPLETE' WHERE media_id = $1`, [dummyMediaId]],
        [`UPDATE mf_uploads.media_metadata SET blurhash = 'LFE@$F9F00~qIU%M%M~q00M{00~q' WHERE media_id = $1`, [dummyMediaId]],
        [`UPDATE mf_uploads.media_metadata SET is_public_mass_video = true WHERE media_id = $1`, [dummyMediaId]],
      ]) {
        const spoofClient = await db.authPool.connect();
        try {
          await spoofClient.query('BEGIN');
          await spoofClient.query(`SELECT pg_catalog.set_config('manfund.account_id', $1, true)`, [A]);
          await spoofClient.query(`SELECT pg_catalog.set_config('manfund.media_rpc_active', '1', true)`);
          await assert.rejects(
            () => spoofClient.query(colSql, params),
            err => err.code === '42501' && /SYSTEM_COLUMN_FORBIDDEN/.test(err.message),
          );
          await spoofClient.query('ROLLBACK').catch(() => {});
        } finally {
          spoofClient.release();
        }
      }

      const safeUpd = await asAccount(
        A,
        `UPDATE mf_uploads.media_metadata SET alt_text = 'Updated alt', focal_x = 0.5, focal_y = -0.5 WHERE media_id = $1`,
        [dummyMediaId],
      );
      assert.equal(safeUpd.rowCount, 1);

      // Clean up test fixture metadata row (delete_my_media cascades/deletes media_object)
      await asAccount(A, 'SELECT mf_uploads.delete_my_media($1::uuid)', [dummyMediaId]);
    });

    // ── 2. Resumable Multi-Chunk Upload + BlurHash / Focal / ALT / Preview ────
    let clearedImageId;
    await t.test('Resumable multi-chunk upload (init -> chunk 0 -> status resume -> chunk 1 -> idempotent retry -> assemble -> worker -> CLEARED)', async () => {
      // Unauthenticated init -> 401
      const unauth = await callMedia('uploads/init', {
        method: 'POST',
        body: { filename: 'still.png', mimeType: 'image/png', totalBytes: 2048 },
      });
      assert.equal(unauth.status, 401);

      // Create >1024 byte PNG with EXIF & orientation so it spans >= 2 chunks at chunkSize=1024
      const w = 96;
      const h = 64;
      const rgb = Buffer.alloc(w * h * 3);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i = (y * w + x) * 3;
          rgb[i] = (x * 7 + y * 5) % 256;
          rgb[i + 1] = (x * 3 + y * 11 + 60) % 256;
          rgb[i + 2] = (x * 13 + y * 3 + 90) % 256;
        }
      }
      const rawPng = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
        .withMetadata({ orientation: 6 })
        .withExifMerge({ IFD0: { ImageDescription: 'GPS=17.3850,78.4867' } })
        .png()
        .toBuffer();

      const chunkSize = 1024;
      assert.ok(rawPng.length > chunkSize, `Expected PNG > 1024 bytes, got ${rawPng.length}`);
      const fullSha = sha256Hex(rawPng);

      const initRes = await callMedia('uploads/init', {
        method: 'POST',
        token: tokA,
        body: {
          filename: 'camera-still.png',
          mimeType: 'image/png',
          totalBytes: rawPng.length,
          expectedSha256: fullSha,
          chunkSize,
          mediaKind: 'image',
          altText: 'Anamorphic optical bench test still',
          focalX: 0.45,
          focalY: -0.35,
          targetScope: 'media_library',
        },
      });
      assert.equal(initRes.status, 201);
      const { sessionId, totalChunks } = initRes.json;
      assert.ok(totalChunks >= 2);

      // Upload chunk 0 via JSON base64
      const chunk0 = rawPng.subarray(0, chunkSize);
      const put0 = await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokA,
        body: {
          sessionId,
          chunkIndex: 0,
          chunkSha256: sha256Hex(chunk0),
          chunkBase64: chunk0.toString('base64'),
        },
      });
      assert.equal(put0.status, 200);
      assert.equal(put0.json.deduplicated, false);

      // Idempotent retry of chunk 0
      const retry0 = await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokA,
        body: {
          sessionId,
          chunkIndex: 0,
          chunkSha256: sha256Hex(chunk0),
          chunkBase64: chunk0.toString('base64'),
        },
      });
      assert.equal(retry0.status, 200);
      assert.equal(retry0.json.deduplicated, true);

      // Inspect uploads/status to resume remaining chunks
      const statusMid = await callMedia(`uploads/status?sessionId=${sessionId}`, { token: tokA });
      assert.equal(statusMid.status, 200);
      assert.equal(statusMid.json.uploadedChunks.length, 1);
      assert.ok(statusMid.json.missingChunkIndices.includes(1));

      // Upload remaining chunks via binary application/octet-stream
      for (const idx of statusMid.json.missingChunkIndices) {
        const start = idx * chunkSize;
        const end = Math.min(rawPng.length, start + chunkSize);
        const slice = rawPng.subarray(start, end);
        const putRes = await callMedia(
          `uploads/chunk?sessionId=${sessionId}&chunkIndex=${idx}&chunkSha256=${sha256Hex(slice)}`,
          {
            method: 'POST',
            token: tokA,
            binaryBody: slice,
          },
        );
        assert.equal(putRes.status, 200);
      }

      // Assemble -> PENDING_SCAN
      const assembleRes = await callMedia('uploads/assemble', {
        method: 'POST',
        token: tokA,
        body: { sessionId },
      });
      assert.equal(assembleRes.status, 200);
      assert.equal(assembleRes.json.ok, true);
      assert.equal(assembleRes.json.scanStatus, 'PENDING_SCAN');
      clearedImageId = assembleRes.json.mediaId;

      // Preview must be unavailable (404) before worker clears it
      const prePreview = await callMedia(`preview?mediaId=${clearedImageId}`, { token: tokA });
      assert.equal(prePreview.status, 404);

      // Worker scanner outage rolls back cleanly to PENDING_SCAN
      const outage = await processNextRichMedia(db.workerPool, {
        scanner: async () => 'UNAVAILABLE',
      });
      assert.equal(outage.processed, false);
      assert.equal(outage.status, 'PENDING_SCAN');

      const detailPending = await callMedia(`detail?mediaId=${clearedImageId}`, { token: tokA });
      assert.equal(detailPending.status, 200);
      assert.equal(detailPending.json.media.scanStatus, 'PENDING_SCAN');

      // Clean worker run -> CLEARED with BlurHash, dominant color, rotated dimensions (64x96), focal point & ALT
      const processed = await processNextRichMedia(db.workerPool);
      assert.equal(processed.processed, true);
      assert.equal(processed.status, 'CLEARED');
      assert.equal(processed.mediaId, clearedImageId);

      const detailCleared = await callMedia(`detail?mediaId=${clearedImageId}`, { token: tokA });
      assert.equal(detailCleared.status, 200);
      const m = detailCleared.json.media;
      assert.equal(m.scanStatus, 'CLEARED');
      assert.equal(m.processingStatus, 'COMPLETE');
      assert.ok(m.blurhash && m.blurhash.length >= 6);
      assert.match(m.dominantColor, /^#[0-9a-f]{6}$/);
      assert.equal(m.width, 64);
      assert.equal(m.height, 96);
      assert.ok(Math.abs(m.focalX - 0.45) < 0.01);
      assert.ok(Math.abs(m.focalY - (-0.35)) < 0.01);
      assert.equal(m.altText, 'Anamorphic optical bench test still');

      // Cleared preview returns valid PNG with stripped EXIF
      const previewRes = await callMedia(`preview?mediaId=${clearedImageId}`, { token: tokA });
      assert.equal(previewRes.status, 200);
      assert.equal(previewRes.contentType, 'image/png');
      const derivMeta = await sharp(previewRes.buf).metadata();
      assert.equal(derivMeta.format, 'png');
      assert.equal(derivMeta.exif, undefined);
      assert.equal(derivMeta.width, 64);
      assert.equal(derivMeta.height, 96);

      // Update ALT & focal point via API
      const updMeta = await callMedia('metadata/update', {
        method: 'POST',
        token: tokA,
        body: {
          mediaId: clearedImageId,
          altText: 'Updated optical bench still',
          focalX: -0.6,
          focalY: 0.75,
        },
      });
      assert.equal(updMeta.status, 200);
      assert.equal(updMeta.json.media.altText, 'Updated optical bench still');
      assert.ok(Math.abs(updMeta.json.media.focalX - (-0.6)) < 0.01);
      assert.ok(Math.abs(updMeta.json.media.focalY - 0.75) < 0.01);

      // List returns owned item
      const listRes = await callMedia('list?kind=image', { token: tokA });
      assert.equal(listRes.status, 200);
      assert.ok(listRes.json.items.some(item => item.mediaId === clearedImageId));
    });

    // ── 3. Bad SHA-256 & Abort Check ──────────────────────────────────────────
    await t.test('Bad chunk SHA-256, bad full-file SHA-256 (zero quota charged / zero media_object), and abort', async () => {
      const getQuota = async (tok) => {
        const res = await reqJson(`${originUrl}/api/v1/profile/`, 'me', { token: tok });
        assert.equal(res.status, 200);
        return Number(res.json.uploadBytes);
      };
      const quotaBefore = await getQuota(tokB);
      const buf = Buffer.alloc(1500, 0x55);
      const wrongFullSha = 'f'.repeat(64);

      const initRes = await callMedia('uploads/init', {
        method: 'POST',
        token: tokB,
        body: {
          filename: 'bad-sha.txt',
          mimeType: 'text/plain',
          totalBytes: buf.length,
          expectedSha256: wrongFullSha,
          chunkSize: 1024,
          mediaKind: 'document',
        },
      });
      assert.equal(initRes.status, 201);
      const { sessionId } = initRes.json;

      const c0 = buf.subarray(0, 1024);
      const c1 = buf.subarray(1024);

      // Bad chunk SHA-256 -> 400 CHUNK_SHA256_MISMATCH
      const badChunk = await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokB,
        body: {
          sessionId,
          chunkIndex: 0,
          chunkSha256: '0'.repeat(64),
          chunkBase64: c0.toString('base64'),
        },
      });
      assert.equal(badChunk.status, 400);
      assert.equal(badChunk.json.error, 'CHUNK_SHA256_MISMATCH');

      // Upload valid chunks 0 & 1
      assert.equal((await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokB,
        body: { sessionId, chunkIndex: 0, chunkSha256: sha256Hex(c0), chunkBase64: c0.toString('base64') },
      })).status, 200);
      assert.equal((await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokB,
        body: { sessionId, chunkIndex: 1, chunkSha256: sha256Hex(c1), chunkBase64: c1.toString('base64') },
      })).status, 200);

      // Assemble with mismatched full-file SHA-256 -> 400 FILE_SHA256_MISMATCH, zero quota charged, zero media_object
      const badAssemble = await callMedia('uploads/assemble', {
        method: 'POST',
        token: tokB,
        body: { sessionId },
      });
      assert.equal(badAssemble.status, 400);
      assert.equal(badAssemble.json.error, 'FILE_SHA256_MISMATCH');

      const quotaAfter = await getQuota(tokB);
      assert.equal(quotaAfter, quotaBefore);

      const statusAfterFail = await callMedia(`uploads/status?sessionId=${sessionId}`, { token: tokB });
      assert.equal(statusAfterFail.status, 200);
      assert.equal(statusAfterFail.json.mediaId, null);
      assert.equal(statusAfterFail.json.status, 'OPEN');

      // Abort open session
      const abortRes = await callMedia('uploads/abort', {
        method: 'POST',
        token: tokB,
        body: { sessionId },
      });
      assert.equal(abortRes.status, 200);
      assert.equal(abortRes.json.status, 'ABORTED');
    });

    // ── 4. Dynamic EICAR Quarantine & Attach Rejection ────────────────────────
    let eicarMediaId;
    await t.test('Dynamic EICAR upload -> QUARANTINED_MALWARE, preview 403, get_cleared_media_preview NULL, feed/articles reject attach', async () => {
      const eicar = makeDynamicEicarBytes();
      const initRes = await callMedia('uploads/init', {
        method: 'POST',
        token: tokA,
        body: {
          filename: 'eicar-doc.txt',
          mimeType: 'text/plain',
          totalBytes: eicar.length,
          expectedSha256: sha256Hex(eicar),
          chunkSize: 1024,
          mediaKind: 'document',
        },
      });
      assert.equal(initRes.status, 201);
      const { sessionId } = initRes.json;

      assert.equal((await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokA,
        body: { sessionId, chunkIndex: 0, chunkSha256: sha256Hex(eicar), chunkBase64: eicar.toString('base64') },
      })).status, 200);

      const assembleRes = await callMedia('uploads/assemble', {
        method: 'POST',
        token: tokA,
        body: { sessionId },
      });
      assert.equal(assembleRes.status, 200);
      eicarMediaId = assembleRes.json.mediaId;

      const workerRes = await processNextRichMedia(db.workerPool);
      assert.equal(workerRes.processed, true);
      assert.equal(workerRes.status, 'QUARANTINED_MALWARE');

      // Preview denied (403 MEDIA_QUARANTINED) and SQL get_cleared_media_preview returns NULL
      const prevDenied = await callMedia(`preview?mediaId=${eicarMediaId}`, { token: tokA });
      assert.equal(prevDenied.status, 403);
      assert.equal(prevDenied.json.error, 'MEDIA_QUARANTINED');

      const sqlPrev = await asAccount(A, 'SELECT mf_uploads.get_cleared_media_preview($1::uuid) AS p', [eicarMediaId]);
      assert.equal(sqlPrev.rows[0].p, null);

      // Feed & Articles reject attaching quarantined media
      const feedAttach = await callFeed('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          body: 'Should not attach quarantined media',
          visibility: 'PUBLIC',
          attachments: [{ attachmentKind: 'IMAGE', mediaId: eicarMediaId, altText: 'Malware' }],
        },
      });
      assert.equal(feedAttach.status, 400);
      assert.equal(feedAttach.json.error, 'MEDIA_QUARANTINED');

      const artAttach = await callArt('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'Quarantined Cover Check',
          bodyMarkdown: '# Test',
          coverMediaId: eicarMediaId,
          status: 'DRAFT',
        },
      });
      assert.equal(artAttach.status, 400);
      assert.equal(artAttach.json.error, 'MEDIA_QUARANTINED');
    });

    // ── 5. Compressed FlateDecode PDF & Bounded MP4 Preview & ADR-020 HEIC ────
    let clearedPdfId;
    await t.test('FlateDecode PDF extraction, bounded MP4 preview pass, out-of-bounds MP4 rejection (no 23514), and ADR-020 HEIC rejection', async () => {
      // HEIC/HEIF/HIF/AVIF/AVIFS rejected at init
      for (const [fname, mime] of [
        ['photo.heic', 'image/heic'],
        ['photo.heif', 'image/heif'],
        ['photo.hif', 'image/png'],
        ['photo.avif', 'image/avif'],
        ['photo.avifs', 'image/png'],
      ]) {
        const res = await callMedia('uploads/init', {
          method: 'POST',
          token: tokA,
          body: { filename: fname, mimeType: mime, totalBytes: 2048, mediaKind: 'image' },
        });
        assert.equal(res.status, 400);
        assert.equal(res.json.error, 'UNSUPPORTED_MEDIA_FORMAT_DISABLED');
      }

      // Compressed FlateDecode PDF -> CLEARED + EXTRACTED
      const pdfBytes = buildFlatePdf({
        pageCount: 2,
        streams: [
          'BT /F1 12 Tf 72 720 Td (Production Call Sheet: Studio Floor 4) Tj ET',
          'BT /F1 12 Tf 72 700 Td (Camera Package: Anamorphic Prime Set) Tj ET',
        ],
      });
      const pdfInit = await callMedia('uploads/init', {
        method: 'POST',
        token: tokA,
        body: {
          filename: 'call-sheet.pdf',
          mimeType: 'application/pdf',
          totalBytes: pdfBytes.length,
          expectedSha256: sha256Hex(pdfBytes),
          chunkSize: 4096,
          mediaKind: 'document',
          altText: 'Studio Floor 4 Call Sheet PDF',
        },
      });
      assert.equal(pdfInit.status, 201);
      assert.equal((await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokA,
        body: {
          sessionId: pdfInit.json.sessionId,
          chunkIndex: 0,
          chunkSha256: sha256Hex(pdfBytes),
          chunkBase64: pdfBytes.toString('base64'),
        },
      })).status, 200);
      assert.equal((await callMedia('uploads/assemble', {
        method: 'POST',
        token: tokA,
        body: { sessionId: pdfInit.json.sessionId },
      })).status, 200);

      const pdfWorker = await processNextRichMedia(db.workerPool);
      assert.equal(pdfWorker.processed, true);
      assert.equal(pdfWorker.status, 'CLEARED');
      clearedPdfId = pdfWorker.mediaId;

      const pdfDetail = await callMedia(`detail?mediaId=${clearedPdfId}`, { token: tokA });
      assert.equal(pdfDetail.status, 200);
      assert.equal(pdfDetail.json.media.extractionStatus, 'EXTRACTED');
      assert.equal(pdfDetail.json.media.pageCount, 2);
      assert.match(pdfDetail.json.media.extractedText, /Production Call Sheet: Studio Floor 4/);
      assert.match(pdfDetail.json.media.extractedText, /Camera Package: Anamorphic Prime Set/);

      // Bounded MP4 preview -> CLEARED, isPublicMassVideo=false
      const okMp4 = buildMinimalIsoBmff({ width: 1280, height: 720, timescale: 1000, duration: 8000, codecFourcc: 'avc1' });
      const vidInit = await callMedia('uploads/init', {
        method: 'POST',
        token: tokA,
        body: {
          filename: 'camera-test.mp4',
          mimeType: 'video/mp4',
          totalBytes: okMp4.length,
          expectedSha256: sha256Hex(okMp4),
          chunkSize: 4096,
          mediaKind: 'video_preview',
          altText: 'Bounded preview clip',
        },
      });
      assert.equal(vidInit.status, 201);
      assert.equal((await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokA,
        body: {
          sessionId: vidInit.json.sessionId,
          chunkIndex: 0,
          chunkSha256: sha256Hex(okMp4),
          chunkBase64: okMp4.toString('base64'),
        },
      })).status, 200);
      assert.equal((await callMedia('uploads/assemble', {
        method: 'POST',
        token: tokA,
        body: { sessionId: vidInit.json.sessionId },
      })).status, 200);

      const vidWorker = await processNextRichMedia(db.workerPool);
      assert.equal(vidWorker.processed, true);
      assert.equal(vidWorker.status, 'CLEARED');

      const vidDetail = await callMedia(`detail?mediaId=${vidWorker.mediaId}`, { token: tokA });
      assert.equal(vidDetail.json.media.isPublicMassVideo, false);
      assert.equal(vidDetail.json.media.durationMs, 8000);
      assert.equal(vidDetail.json.media.videoCodec, 'h264');

      // Out-of-bounds MP4 (>30s, >720p) -> REJECTED_VIDEO_BOUNDS without PG 23514 crash
      const badMp4 = buildMinimalIsoBmff({ width: 1920, height: 1080, timescale: 1000, duration: 45000, codecFourcc: 'avc1' });
      const badVidInit = await callMedia('uploads/init', {
        method: 'POST',
        token: tokA,
        body: {
          filename: 'too-long-45s.mp4',
          mimeType: 'video/mp4',
          totalBytes: badMp4.length,
          expectedSha256: sha256Hex(badMp4),
          chunkSize: 4096,
          mediaKind: 'video_preview',
        },
      });
      assert.equal(badVidInit.status, 201);
      assert.equal((await callMedia('uploads/chunk', {
        method: 'POST',
        token: tokA,
        body: {
          sessionId: badVidInit.json.sessionId,
          chunkIndex: 0,
          chunkSha256: sha256Hex(badMp4),
          chunkBase64: badMp4.toString('base64'),
        },
      })).status, 200);
      assert.equal((await callMedia('uploads/assemble', {
        method: 'POST',
        token: tokA,
        body: { sessionId: badVidInit.json.sessionId },
      })).status, 200);

      const badVidWorker = await processNextRichMedia(db.workerPool);
      assert.equal(badVidWorker.processed, true);
      assert.equal(badVidWorker.status, 'REJECTED_VIDEO_BOUNDS');
    });

    // ── 6. Cross-Owner RLS, Feed & Article Media Attachment + Realtime ────────
    await t.test('Cross-owner RLS denial, Feed & Article cover media attachment, scoped NOTIFY & delete quota decrement', async () => {
      // B cannot view A's unattached cleared media detail, update metadata, delete, or attach it
      assert.equal((await callMedia(`detail?mediaId=${clearedImageId}`, { token: tokB })).status, 404);
      assert.equal((await callMedia('metadata/update', {
        method: 'POST',
        token: tokB,
        body: { mediaId: clearedImageId, altText: 'Hijack' },
      })).status, 403);
      assert.equal((await callMedia('delete', {
        method: 'POST',
        token: tokB,
        body: { mediaId: clearedImageId },
      })).status, 403);

      const bDirectSql = await asAccount(
        B,
        'SELECT media_id FROM mf_uploads.media_metadata WHERE media_id = $1',
        [clearedImageId],
      );
      assert.equal(bDirectSql.rowCount, 0);

      const bAttachFeed = await callFeed('feed/posts/create', {
        method: 'POST',
        token: tokB,
        body: {
          body: 'Cross-owner steal attempt',
          visibility: 'PUBLIC',
          attachments: [{ attachmentKind: 'IMAGE', mediaId: clearedImageId, altText: 'Stolen' }],
        },
      });
      assert.equal(bAttachFeed.status, 403);

      // A attaches cleared image & cleared PDF to a PUBLIC feed post -> hydrated BlurHash/focal/doc preview
      const feedPost = await callFeed('feed/posts/create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'M7 Media Post',
          body: 'Cleared optical still and FlateDecode call sheet attached.',
          visibility: 'PUBLIC',
          attachments: [
            { attachmentKind: 'IMAGE', mediaId: clearedImageId, altText: 'Optical bench still' },
            { attachmentKind: 'IMAGE', mediaId: clearedPdfId, altText: 'Call sheet PDF' },
          ],
        },
      });
      assert.equal(feedPost.status, 201);
      const post = feedPost.json.posts[0];
      assert.equal(post.attachments.length, 2);
      assert.ok(post.attachments[0].blurhash);
      assert.match(post.attachments[0].dominantColor, /^#[0-9a-f]{6}$/);
      assert.ok(Math.abs(post.attachments[0].focalX - (-0.6)) < 0.01);
      assert.equal(post.attachments[1].extractionStatus, 'EXTRACTED');
      assert.match(post.attachments[1].extractedTextPreview, /Production Call Sheet/);

      // A attaches cleared image as coverMediaId on PUBLISHED article -> coverMedia hydrated
      const artRes = await callArt('create', {
        method: 'POST',
        token: tokA,
        body: {
          title: 'M7 Cover Media Essay',
          slug: 'm7-cover-media-essay',
          summary: 'Essay with BlurHash focal-point cover.',
          bodyMarkdown: '# Cover Media\n\nVerified cover rendering.',
          coverMediaId: clearedImageId,
          status: 'PUBLISHED',
        },
      });
      assert.equal(artRes.status, 201);
      assert.equal(artRes.json.article.coverMediaId, clearedImageId);
      assert.equal(artRes.json.article.coverMedia.scanStatus, 'CLEARED');
      assert.ok(artRes.json.article.coverMedia.blurhash);
      assert.equal(artRes.json.article.coverMedia.previewUrl, `/api/proxy/media/preview?mediaId=${clearedImageId}`);

      // Public viewer B can now fetch preview for CLEARED media attached to public post/article
      const bPublicPreview = await callMedia(`preview?mediaId=${clearedImageId}`, { token: tokB });
      assert.equal(bPublicPreview.status, 200);
      assert.equal(bPublicPreview.contentType, 'image/png');

      // Scoped NOTIFY mf_realtime + hydrate_realtime_event('mf_uploads.media_metadata', ...) owner-only delivery
      const mediaNotify = rawNotifies.find(
        n => n.table === 'mf_uploads.media_metadata' && n.id === clearedImageId && n.event === 'media.processed',
      );
      assert.ok(mediaNotify, 'Expected media.processed notification for clearedImageId');
      assert.deepEqual(mediaNotify.recipientIds, [A]);

      const hydrated = (
        await db.workerPool.query(
          `SELECT mf_platform.hydrate_realtime_event('mf_uploads.media_metadata', $1::uuid) AS data`,
          [clearedImageId],
        )
      ).rows[0].data;
      assert.equal(hydrated.mediaId, clearedImageId);
      assert.equal(hydrated.scanStatus, 'CLEARED');
      assert.deepEqual(hydrated.recipientIds, [A]);

      // Delete decrements upload_bytes quota cleanly
      const getProfileUploadBytes = async (tok) => {
        const res = await reqJson(`${originUrl}/api/v1/profile/`, 'me', { token: tok });
        assert.equal(res.status, 200);
        return Number(res.json.uploadBytes);
      };
      const quotaBeforeDel = await getProfileUploadBytes(tokA);
      const eicarDetail = await callMedia(`detail?mediaId=${eicarMediaId}`, { token: tokA });
      assert.equal(eicarDetail.status, 200);
      const eicarSize = Number(eicarDetail.json.media.byteSize);

      const delRes = await callMedia('delete', {
        method: 'POST',
        token: tokA,
        body: { mediaId: eicarMediaId },
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.deleted, true);

      const quotaAfterDel = await getProfileUploadBytes(tokA);
      assert.equal(quotaAfterDel, quotaBeforeDel - eicarSize);
    });
  } finally {
    await api.close();
  }
});
