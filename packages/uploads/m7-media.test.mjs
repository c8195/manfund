import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { decodeBlurHash, encodeBlurHash, isValidBlurHash } from './blurhash.mjs';
import {
  createChunkedUploadStateMachine,
  expectedChunkByteSize,
  validateUploadInit,
} from './chunked-upload.mjs';
import { extractDocumentText } from './doc-extractor.mjs';
import {
  computeDominantColor,
  containsEicarSignature,
  isDisabledFormat,
  processMediaBuffer,
  scanForEicarOrMalware,
} from './media-processor.mjs';
import { createMediaHttpHandler } from './media-http.mjs';
import { inspectVideoPreview } from './video-probe.mjs';

function makeDynamicEicarBytes() {
  // Split base64 fragments so the contiguous 68-byte EICAR string never appears verbatim on disk.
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

function buildFlatePdf({ streams, pageCount = 1 }) {
  const objects = [];
  const pageRefs = Array.from({ length: pageCount }, (_, i) => `${3 + i} 0 R`).join(' ');
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${pageCount} >>\nendobj\n`);

  const contentStartId = 3 + pageCount;
  for (let p = 0; p < pageCount; p += 1) {
    const contentId = contentStartId + p;
    const hasStream = p < streams.length;
    const contentsEntry = hasStream ? ` /Contents ${contentId} 0 R` : '';
    objects.push(`${3 + p} 0 obj\n<< /Type /Page /Parent 2 0 R${contentsEntry} >>\nendobj\n`);
  }

  for (let s = 0; s < streams.length; s += 1) {
    const objId = contentStartId + s;
    const raw = Buffer.from(streams[s], 'latin1');
    const compressed = deflateSync(raw);
    const header = Buffer.from(
      `${objId} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
      'latin1',
    );
    const footer = Buffer.from('\nendstream\nendobj\n', 'latin1');
    objects.push(Buffer.concat([header, compressed, footer]));
  }

  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
  for (const obj of objects) {
    chunks.push(Buffer.isBuffer(obj) ? obj : Buffer.from(obj, 'latin1'));
  }
  chunks.push(Buffer.from('%%EOF\n', 'latin1'));
  return Buffer.concat(chunks);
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
  tkhdVersion = 0,
  codecFourcc = 'avc1',
  sampleCount = 120,
  sampleDelta = 40,
} = {}) {
  const ftypPayload = Buffer.alloc(8 + compatBrands.length * 4);
  ftypPayload.write(majorBrand.padEnd(4, ' ').slice(0, 4), 0, 4, 'ascii');
  ftypPayload.writeUInt32BE(512, 4);
  compatBrands.forEach((b, idx) => {
    ftypPayload.write(b.padEnd(4, ' ').slice(0, 4), 8 + idx * 4, 4, 'ascii');
  });
  const ftyp = isoBox('ftyp', ftypPayload);

  const mvhdPayload = Buffer.alloc(100);
  mvhdPayload[0] = 0;
  mvhdPayload.writeUInt32BE(timescale, 12);
  mvhdPayload.writeUInt32BE(duration, 16);
  const mvhd = isoBox('mvhd', mvhdPayload);

  const tkhdPayload = Buffer.alloc(tkhdVersion === 1 ? 96 : 84);
  tkhdPayload[0] = tkhdVersion;
  if (tkhdVersion === 0) {
    tkhdPayload.writeUInt32BE(width * 65536, 76);
    tkhdPayload.writeUInt32BE(height * 65536, 80);
  } else {
    tkhdPayload.writeUInt32BE(width * 65536, 88);
    tkhdPayload.writeUInt32BE(height * 65536, 92);
  }
  const tkhd = isoBox('tkhd', tkhdPayload);

  const hdlrPayload = Buffer.alloc(24);
  hdlrPayload.write('vide', 8, 4, 'ascii');
  const hdlr = isoBox('hdlr', hdlrPayload);

  const mdhdPayload = Buffer.alloc(24);
  mdhdPayload[0] = 0;
  mdhdPayload.writeUInt32BE(timescale, 12);
  mdhdPayload.writeUInt32BE(duration, 16);
  const mdhd = isoBox('mdhd', mdhdPayload);

  const stsdPayload = Buffer.alloc(24);
  stsdPayload.writeUInt32BE(1, 4);
  stsdPayload.writeUInt32BE(16, 8);
  stsdPayload.write(codecFourcc.padEnd(4, ' ').slice(0, 4), 12, 4, 'ascii');
  const stsd = isoBox('stsd', stsdPayload);

  const sttsPayload = Buffer.alloc(16);
  sttsPayload.writeUInt32BE(1, 4);
  sttsPayload.writeUInt32BE(sampleCount, 8);
  sttsPayload.writeUInt32BE(sampleDelta, 12);
  const stts = isoBox('stts', sttsPayload);

  const stbl = isoBox('stbl', Buffer.concat([stsd, stts]));
  const minf = isoBox('minf', stbl);
  const mdia = isoBox('mdia', Buffer.concat([mdhd, hdlr, minf]));
  const trak = isoBox('trak', Buffer.concat([tkhd, mdia]));
  const moov = isoBox('moov', Buffer.concat([mvhd, trak]));

  return Buffer.concat([ftyp, moov]);
}

test('BlurHash encode/decode round-trip, validation, and dominant color extraction', async () => {
  const width = 16;
  const height = 16;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      rgba[idx] = 200;
      rgba[idx + 1] = 80;
      rgba[idx + 2] = 40;
      rgba[idx + 3] = 255;
    }
  }

  const hash = encodeBlurHash(rgba, width, height, 4, 4);
  assert.equal(isValidBlurHash(hash), true);
  assert.equal(hash.length, 4 + 2 * 4 * 4);

  const decoded = decodeBlurHash(hash, 8, 8);
  assert.equal(decoded.length, 8 * 8 * 4);
  assert.ok(decoded[0] > decoded[1] && decoded[1] > decoded[2], `Expected warm red>green>blue, got [${decoded[0]}, ${decoded[1]}, ${decoded[2]}]`);
  assert.ok(decoded[0] >= 160, `Expected strong red channel >= 160, got ${decoded[0]}`);
  assert.ok(decoded[2] <= 80, `Expected low blue channel <= 80, got ${decoded[2]}`);
  assert.equal(decoded[3], 255);

  assert.equal(computeDominantColor(rgba), '#c85028');
  assert.equal(computeDominantColor(new Uint8ClampedArray(0)), '#000000');

  assert.equal(isValidBlurHash('bad'), false);
  assert.equal(isValidBlurHash('bad!'), false);
  assert.equal(isValidBlurHash('LFE@$F9F00~qIU%M%M~q00M{00~'), false);
  assert.throws(() => encodeBlurHash(rgba, 0, 16, 4, 4), /INVALID_IMAGE_DIMENSIONS/);
  assert.throws(() => encodeBlurHash(rgba, 16, 16, 0, 4), /INVALID_BLURHASH_COMPONENTS/);
  assert.throws(() => encodeBlurHash(new Uint8ClampedArray(4), 16, 16, 4, 4), /INVALID_PIXEL_BUFFER/);
  assert.throws(() => decodeBlurHash('invalid!!', 8, 8), /INVALID_BLURHASH/);
});

test('DocExtractor handles compressed FlateDecode PDF, multi-page counts, UTF-16BE, bomb caps, and plain text BIDI stripping', () => {
  const utf16BeText = Buffer.concat([
    Buffer.from([0xfe, 0xff]),
    Buffer.from('\u0043\u0061\u006d\u0065\u0072\u0061\u0020\u202e\u004c\u006f\u0067', 'utf16le').swap16(),
  ]).toString('hex');

  const flatePdf = buildFlatePdf({
    pageCount: 2,
    streams: [
      'BT /F1 12 Tf 72 720 Td (Call Sheet: Hyderabad Shoot) Tj T* [(Scene ) -150 (14A)] TJ ET',
      `BT /F1 12 Tf <${utf16BeText}> ' (Page 2 Notes \\(Revised\\)) " ET`,
    ],
  });

  const pdfRes = extractDocumentText(flatePdf, 'application/pdf');
  assert.equal(pdfRes.status, 'EXTRACTED');
  assert.equal(pdfRes.pageCount, 2);
  assert.match(pdfRes.text, /Call Sheet: Hyderabad Shoot/);
  assert.match(pdfRes.text, /Scene 14A/);
  assert.match(pdfRes.text, /Camera Log/);
  assert.match(pdfRes.text, /Page 2 Notes \(Revised\)/);
  assert.doesNotMatch(pdfRes.text, /\u202E/);

  // Decompression bomb protection
  const bigRepeats = Buffer.from(`BT (${'A'.repeat(2048)}) Tj ET`, 'latin1');
  const compressedBig = deflateSync(bigRepeats);
  const bombPdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page /Filter /FlateDecode /Length ' + compressedBig.length + ' >>\nstream\n', 'latin1'),
    compressedBig,
    Buffer.from('\nendstream\nendobj\n', 'latin1'),
  ]);
  const bombRes = extractDocumentText(bombPdf, 'application/pdf', { maxDecompressedBytes: 256 });
  assert.equal(bombRes.status, 'FAILED');
  assert.equal(bombRes.error, 'PDF_DECOMPRESS_LIMIT_EXCEEDED');

  // Multi-stream FlateDecode PDF: stream 1 has valid text, stream 2 exceeds maxDecompressedBytes -> must still fail closed
  const multiStreamBombPdf = buildFlatePdf({
    pageCount: 2,
    streams: [
      'BT (Hello Page 1) Tj ET',
      `BT (${'A'.repeat(2048)}) Tj ET`,
    ],
  });
  const multiStreamBombRes = extractDocumentText(multiStreamBombPdf, 'application/pdf', { maxDecompressedBytes: 256 });
  assert.equal(multiStreamBombRes.status, 'FAILED');
  assert.equal(multiStreamBombRes.text, '');
  assert.equal(multiStreamBombRes.error, 'PDF_DECOMPRESS_LIMIT_EXCEEDED');

  // Malformed PDF stream safety (never throws)
  const badStreamPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\nnot-valid-zlib\nendstream\nendobj\n', 'latin1');
  const badRes = extractDocumentText(badStreamPdf, 'application/pdf');
  assert.equal(badRes.status, 'FAILED');
  assert.equal(badRes.error, 'MALFORMED_PDF_STREAM');

  // Plain text UTF-8 + BIDI stripping + NUL rejection
  const txtRes = extractDocumentText(Buffer.from('Hello\u202E Crew\r\nLine 2', 'utf8'), 'text/markdown');
  assert.equal(txtRes.status, 'EXTRACTED');
  assert.equal(txtRes.text, 'Hello Crew\nLine 2');

  const nulRes = extractDocumentText(Buffer.from([0x41, 0x00, 0x42]), 'text/plain');
  assert.equal(nulRes.status, 'FAILED');
  assert.equal(nulRes.error, 'BINARY_CONTROL_BYTES');
});

test('ADR-020 format blocking & video probe bounds (tkhd v0/v1, timescale===0, >30s, >720p, hevc)', async () => {
  // HEIC/HEIF/AVIF MIME, ext, and ftyp brand rejection
  assert.equal(isDisabledFormat({ mimeType: 'image/heic', filename: 'a.bin' }), true);
  assert.equal(isDisabledFormat({ mimeType: 'image/avif', filename: 'a.avif' }), true);
  assert.equal(isDisabledFormat({ mimeType: 'image/png', filename: 'photo.HEIC' }), true);
  const heicFtyp = buildMinimalIsoBmff({ majorBrand: 'heic', compatBrands: ['mif1', 'heic'] });
  assert.equal(isDisabledFormat({ mimeType: 'video/mp4', filename: 'clip.mp4', bytes: heicFtyp }), true);

  const disabledProc = await processMediaBuffer({
    bytes: heicFtyp,
    mimeType: 'image/heif',
    mediaKind: 'image',
    filename: 'still.heif',
  });
  assert.equal(disabledProc.scanStatus, 'REJECTED_UNSUPPORTED_FORMAT');
  assert.equal(disabledProc.processingError, 'UNSUPPORTED_MEDIA_FORMAT_DISABLED');

  // Bounded MP4 tkhd v0 & v1 pass
  const mp4V0 = buildMinimalIsoBmff({ width: 1280, height: 720, timescale: 1000, duration: 12000, tkhdVersion: 0, codecFourcc: 'avc1' });
  const probeV0 = inspectVideoPreview(mp4V0, 'video/mp4', { allowFfprobe: false });
  assert.equal(probeV0.ok, true);
  assert.equal(probeV0.width, 1280);
  assert.equal(probeV0.height, 720);
  assert.equal(probeV0.durationMs, 12000);
  assert.equal(probeV0.videoCodec, 'h264');

  const mp4V1 = buildMinimalIsoBmff({ width: 640, height: 360, timescale: 1000, duration: 5000, tkhdVersion: 1, codecFourcc: 'avc1' });
  const probeV1 = inspectVideoPreview(mp4V1, 'video/mp4', { allowFfprobe: false });
  assert.equal(probeV1.ok, true);
  assert.equal(probeV1.width, 640);
  assert.equal(probeV1.height, 360);

  // Out-of-bounds rejections
  const tooLong = buildMinimalIsoBmff({ timescale: 1000, duration: 31000 });
  assert.equal(inspectVideoPreview(tooLong, 'video/mp4', { allowFfprobe: false }).reason, 'VIDEO_DURATION_EXCEEDED');

  const tooWide = buildMinimalIsoBmff({ width: 1920, height: 1080 });
  assert.equal(inspectVideoPreview(tooWide, 'video/mp4', { allowFfprobe: false }).reason, 'VIDEO_DIMENSIONS_EXCEEDED');

  const hevcMp4 = buildMinimalIsoBmff({ codecFourcc: 'hvc1' });
  assert.equal(inspectVideoPreview(hevcMp4, 'video/mp4', { allowFfprobe: false }).reason, 'UNSUPPORTED_VIDEO_CODEC');

  const zeroScale = buildMinimalIsoBmff({ timescale: 0 });
  assert.equal(inspectVideoPreview(zeroScale, 'video/mp4', { allowFfprobe: false }).reason, 'INVALID_VIDEO_TIMESCALE');

  const overSize = Buffer.alloc(8 * 1024 * 1024 + 1, 0);
  assert.equal(inspectVideoPreview(overSize, 'video/mp4', { allowFfprobe: false }).reason, 'VIDEO_SIZE_EXCEEDED');
});

test('Malware EICAR detection, magic-byte mismatch, sharp EXIF stripping, and live fail-closed clamd check', async () => {
  const eicar = makeDynamicEicarBytes();
  assert.equal(containsEicarSignature(eicar), true);

  const eicarRes = await processMediaBuffer({
    bytes: eicar,
    mimeType: 'text/plain',
    mediaKind: 'document',
    filename: 'eicar.txt',
  });
  assert.equal(eicarRes.scanStatus, 'QUARANTINED_MALWARE');
  assert.equal(eicarRes.processingStatus, 'BLOCKED_MALWARE');
  assert.equal(eicarRes.derivativeBytes, null);

  // Bad magic bytes (HTML script disguised as PNG)
  const spoofedRes = await processMediaBuffer({
    bytes: Buffer.from('<!doctype html><script>alert(1)</script>', 'utf8'),
    mimeType: 'image/png',
    mediaKind: 'image',
    filename: 'spoof.png',
  });
  assert.equal(spoofedRes.scanStatus, 'REJECTED_TYPE_MISMATCH');

  // Script disguised as plain text
  const htmlAsTxt = await processMediaBuffer({
    bytes: Buffer.from('<html><body>xss</body></html>', 'utf8'),
    mimeType: 'text/plain',
    mediaKind: 'document',
    filename: 'note.txt',
  });
  assert.equal(htmlAsTxt.scanStatus, 'REJECTED_TYPE_MISMATCH');

  // Live mode without clamdHost/clamdPort fails closed ('UNAVAILABLE')
  assert.equal(await scanForEicarOrMalware(Buffer.from('safe'), { allowInProcess: false }), 'UNAVAILABLE');

  // Unreachable clamd port fails closed ('UNAVAILABLE') and throws SCANNER_UNAVAILABLE in processMediaBuffer
  const closedSrv = createServer().listen(0, '127.0.0.1');
  await new Promise(resolve => closedSrv.once('listening', resolve));
  const deadPort = closedSrv.address().port;
  await new Promise(resolve => closedSrv.close(resolve));

  assert.equal(
    await scanForEicarOrMalware(Buffer.from('safe'), { clamdHost: '127.0.0.1', clamdPort: deadPort }),
    'UNAVAILABLE',
  );
  await assert.rejects(
    () =>
      processMediaBuffer({
        bytes: Buffer.from('hello'),
        mimeType: 'text/plain',
        mediaKind: 'document',
        filename: 'hello.txt',
        clamdHost: '127.0.0.1',
        clamdPort: deadPort,
      }),
    err => err.code === 'SCANNER_UNAVAILABLE',
  );

  // Real PNG with EXIF & orientation -> cleared PNG derivative + BlurHash + dominantColor + zero EXIF
  const exifPng = await sharp({
    create: { width: 8, height: 4, channels: 3, background: { r: 30, g: 144, b: 255 } },
  })
    .withMetadata({ orientation: 6 })
    .withExifMerge({ IFD0: { ImageDescription: 'GPS=17.4,78.4' } })
    .png()
    .toBuffer();

  const imgRes = await processMediaBuffer({
    bytes: exifPng,
    mimeType: 'image/png',
    mediaKind: 'image',
    filename: 'blue-frame.png',
  });
  assert.equal(imgRes.scanStatus, 'CLEARED');
  assert.equal(imgRes.processingStatus, 'COMPLETE');
  assert.equal(imgRes.width, 4);
  assert.equal(imgRes.height, 8);
  assert.equal(isValidBlurHash(imgRes.blurhash), true);
  assert.match(imgRes.dominantColor, /^#[0-9a-f]{6}$/);
  const outMeta = await sharp(imgRes.derivativeBytes).metadata();
  assert.equal(outMeta.exif, undefined);

  // Stripped WebP + responsive variants emitted alongside PNG fallback
  assert.equal(Buffer.isBuffer(imgRes.webpBytes), true);
  assert.match(imgRes.webpSha256, /^[0-9a-f]{64}$/);
  const webpMeta = await sharp(imgRes.webpBytes).metadata();
  assert.equal(webpMeta.format, 'webp');
  assert.equal(webpMeta.exif, undefined);
  assert.equal(webpMeta.xmp, undefined);
  assert.equal(webpMeta.iptc, undefined);
  assert.equal(webpMeta.orientation, undefined);
  assert.ok(Array.isArray(imgRes.variants) && imgRes.variants.length >= 1);
  for (const variant of imgRes.variants) {
    assert.equal(variant.contentType, 'image/webp');
    assert.equal(Buffer.isBuffer(variant.bytes), true);
    assert.match(variant.sha256, /^[0-9a-f]{64}$/);
    const vMeta = await sharp(variant.bytes).metadata();
    assert.equal(vMeta.format, 'webp');
    assert.equal(vMeta.exif, undefined);
    assert.equal(vMeta.xmp, undefined);
    assert.equal(vMeta.iptc, undefined);
    assert.equal(vMeta.orientation, undefined);
  }
});

test('Chunked upload state machine validates bounds, SHA-256 checksums, idempotent retries, and assembly', () => {
  const initCheck = validateUploadInit({
    filename: 'clip.heic',
    mimeType: 'image/heic',
    totalBytes: 2048,
  });
  assert.equal(initCheck.ok, false);
  assert.equal(initCheck.code, 'UNSUPPORTED_MEDIA_FORMAT_DISABLED');

  assert.equal(expectedChunkByteSize({ totalBytes: 2500, chunkSize: 1024, chunkIndex: 0, totalChunks: 3 }), 1024);
  assert.equal(expectedChunkByteSize({ totalBytes: 2500, chunkSize: 1024, chunkIndex: 2, totalChunks: 3 }), 452);
  assert.equal(expectedChunkByteSize({ totalBytes: 2500, chunkSize: 512, chunkIndex: 0, totalChunks: 5 }), null);

  const sm = createChunkedUploadStateMachine({ maxQuotaBytes: 8192 });
  const c0 = Buffer.alloc(1024, 0x41);
  const c1 = Buffer.alloc(500, 0x42);
  const full = Buffer.concat([c0, c1]);
  const fullSha = createHash('sha256').update(full).digest('hex');
  const c0Sha = createHash('sha256').update(c0).digest('hex');
  const c1Sha = createHash('sha256').update(c1).digest('hex');

  const sess = sm.initSession({
    ownerId: 'u-1',
    filename: 'multi.png',
    mimeType: 'image/png',
    totalBytes: full.length,
    expectedSha256: fullSha,
    chunkSize: 1024,
    mediaKind: 'image',
  });
  assert.equal(sess.totalChunks, 2);

  // Bad chunk SHA-256 rejected
  assert.throws(
    () =>
      sm.putChunk({
        ownerId: 'u-1',
        sessionId: sess.sessionId,
        chunkIndex: 0,
        chunkSha256: '0'.repeat(64),
        chunkBytes: c0,
      }),
    err => err.code === 'CHUNK_SHA256_MISMATCH',
  );

  // Chunk 0 succeeds; identical retry is idempotent; conflicting chunk 0 fails
  const put0 = sm.putChunk({
    ownerId: 'u-1',
    sessionId: sess.sessionId,
    chunkIndex: 0,
    chunkSha256: c0Sha,
    chunkBytes: c0,
  });
  assert.equal(put0.idempotent, false);

  const retry0 = sm.putChunk({
    ownerId: 'u-1',
    sessionId: sess.sessionId,
    chunkIndex: 0,
    chunkSha256: c0Sha,
    chunkBytes: c0,
  });
  assert.equal(retry0.idempotent, true);

  const badAlt0 = Buffer.alloc(1024, 0x43);
  assert.throws(
    () =>
      sm.putChunk({
        ownerId: 'u-1',
        sessionId: sess.sessionId,
        chunkIndex: 0,
        chunkSha256: createHash('sha256').update(badAlt0).digest('hex'),
        chunkBytes: badAlt0,
      }),
    err => err.code === 'CHUNK_CONFLICT',
  );

  // Status shows missing chunk 1
  const statusMid = sm.getSessionStatus({ ownerId: 'u-1', sessionId: sess.sessionId });
  assert.deepEqual(statusMid.missingChunkIndices, [1]);

  // Assemble before chunk 1 fails
  assert.throws(
    () => sm.assembleSession({ ownerId: 'u-1', sessionId: sess.sessionId }),
    err => err.code === 'INCOMPLETE_CHUNKS',
  );

  sm.putChunk({
    ownerId: 'u-1',
    sessionId: sess.sessionId,
    chunkIndex: 1,
    chunkSha256: c1Sha,
    chunkBytes: c1,
  });

  const assembled = sm.assembleSession({ ownerId: 'u-1', sessionId: sess.sessionId });
  assert.equal(assembled.ok, true);
  assert.equal(assembled.scanStatus, 'PENDING_SCAN');
  assert.equal(assembled.sha256, fullSha);
  assert.equal(sm.getQuotaUsed('u-1'), full.length);

  // Wrong full-file SHA-256 rolls back without charging quota
  const badFullSess = sm.initSession({
    ownerId: 'u-2',
    filename: 'wrong-full.png',
    mimeType: 'image/png',
    totalBytes: c0.length,
    expectedSha256: 'f'.repeat(64),
    chunkSize: 1024,
  });
  sm.putChunk({
    ownerId: 'u-2',
    sessionId: badFullSess.sessionId,
    chunkIndex: 0,
    chunkSha256: c0Sha,
    chunkBytes: c0,
  });
  assert.throws(
    () => sm.assembleSession({ ownerId: 'u-2', sessionId: badFullSess.sessionId }),
    err => err.code === 'FILE_SHA256_MISMATCH',
  );
  assert.equal(sm.getQuotaUsed('u-2'), 0);
});

test('media-http handler returns 413 PAYLOAD_TOO_LARGE (without dropping socket), 405, and 404 on traversal', async t => {
  const srv = createHttpServer(createMediaHttpHandler({ authPool: null }));
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const base = `http://127.0.0.1:${srv.address().port}`;

  const smallJsonOver = await fetch(`${base}/api/v1/media/uploads/init`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename: 'big.png', pad: 'x'.repeat(70 * 1024) }),
  });
  assert.equal(smallJsonOver.status, 413);
  assert.equal(smallJsonOver.headers.get('connection'), 'close');
  assert.equal((await smallJsonOver.json()).error, 'PAYLOAD_TOO_LARGE');

  const binOver = await fetch(
    `${base}/api/v1/media/uploads/chunk?sessionId=00000000-0000-4000-8000-000000000001&chunkIndex=0&chunkSha256=${'0'.repeat(64)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.alloc(Math.floor(4.5 * 1024 * 1024) + 16, 0x41),
    },
  );
  assert.equal(binOver.status, 413);
  assert.equal(binOver.headers.get('connection'), 'close');
  assert.equal((await binOver.json()).error, 'PAYLOAD_TOO_LARGE');

  // Chunked streaming overflows (without Content-Length) drain cleanly with connection: close and zero ECONNRESET
  const sendChunkedOverflow = (path, contentType, payload) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': contentType, 'transfer-encoding': 'chunked' },
      }, (res) => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          json: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        }));
      });
      req.on('error', reject);
      const mid = Math.floor(payload.length / 2);
      req.write(payload.subarray(0, mid));
      setTimeout(() => {
        req.end(payload.subarray(mid));
      }, 10);
    });

  const streamJsonOver = await sendChunkedOverflow(
    '/api/v1/media/uploads/init',
    'application/json',
    Buffer.from(JSON.stringify({ filename: 'stream.png', pad: 'x'.repeat(70 * 1024) })),
  );
  assert.equal(streamJsonOver.status, 413);
  assert.equal(streamJsonOver.headers.connection, 'close');
  assert.equal(streamJsonOver.json.error, 'PAYLOAD_TOO_LARGE');

  const streamBinOver = await sendChunkedOverflow(
    `/api/v1/media/uploads/chunk?sessionId=00000000-0000-4000-8000-000000000001&chunkIndex=0&chunkSha256=${'0'.repeat(64)}`,
    'application/octet-stream',
    Buffer.alloc(Math.floor(4.5 * 1024 * 1024) + 64, 0x42),
  );
  assert.equal(streamBinOver.status, 413);
  assert.equal(streamBinOver.headers.connection, 'close');
  assert.equal(streamBinOver.json.error, 'PAYLOAD_TOO_LARGE');

  assert.equal((await fetch(`${base}/api/v1/media/list`, { method: 'DELETE' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/media/uploads/init`, { method: 'GET' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/media/../auth/me`)).status, 404);
  assert.equal((await fetch(`${base}/api/v1/media/%2e%2e/auth/me`)).status, 404);
});
