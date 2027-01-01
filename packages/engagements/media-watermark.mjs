import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { isReleaseProfile } from '../platform/runtime-config.mjs';

const DEFAULT_WIN_FFMPEG = 'C:\\Users\\Admin\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe';
const LOCAL_SYNTHETIC_KEY_FALLBACK = createHash('sha256').update('manfund-local-synthetic-vault-blob-key-v1').digest();

export function resolveVaultBlobKey({
  env = process.env,
  mode = env?.MANFUND_ENV || env?.MANFUND_MODE || 'local-synthetic',
} = {}) {
  const configured = String(env?.MANFUND_VAULT_BLOB_KEY || '').trim();
  if (/^[0-9a-f]{64}$/i.test(configured)) {
    return { key: Buffer.from(configured, 'hex'), keyId: String(env?.MANFUND_VAULT_KEY_ID || 'vault-env-k1') };
  }
  if (isReleaseProfile({ MANFUND_ENV: mode })) {
    throw new Error('VAULT_ENCRYPTION_KEY_REQUIRED_IN_LIVE');
  }
  return { key: LOCAL_SYNTHETIC_KEY_FALLBACK, keyId: 'vault-local-synthetic-k1' };
}

/**
 * Strip PII (emails, phones, IPs) so watermarks only ever display opaque trace alias + safe @handle.
 */
export function sanitizeHandleForWatermark(rawHandle) {
  const s = String(rawHandle || '').trim();
  if (!s || /\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(s) || /\+?\d{8,}/.test(s) || /@.*\./.test(s)) {
    return '';
  }
  const cleaned = s.replace(/[^@A-Za-z0-9._-]/g, '').slice(0, 32);
  return cleaned ? (cleaned.startsWith('@') ? cleaned : `@${cleaned}`) : '';
}

export function buildManfundLogoSvg({ size = 84, opacity = 0.28 } = {}) {
  return `<g opacity="${opacity}">
    <polygon points="${size * 0.5},${size * 0.06} ${size * 0.94},${size * 0.30} ${size * 0.94},${size * 0.70} ${size * 0.5},${size * 0.94} ${size * 0.06},${size * 0.70} ${size * 0.06},${size * 0.30}"
      fill="none" stroke="#8c1d18" stroke-width="${Math.max(2, size * 0.055)}"/>
    <text x="${size * 0.5}" y="${size * 0.57}" text-anchor="middle" font-family="sans-serif" font-weight="800"
      font-size="${Math.round(size * 0.32)}px" fill="#8c1d18">MF</text>
  </g>`;
}

/**
 * Strip EXIF/XMP/IPTC/orientation metadata from PNG/JPEG/WebP image originals
 * BEFORE encrypting and storing them in the Studio Vault (#3 caveat fix).
 * Verifies post-reencode metadata via sharp so no private tags can survive.
 */
export async function stripImageMetadata(inputBuffer, contentType) {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
    return { bytes: inputBuffer, stripped: false, contentType: mime };
  }
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw new Error('INVALID_IMAGE_INPUT');
  }
  sharp.cache(false);
  sharp.concurrency(1);
  const pipeline = sharp(inputBuffer, { limitInputPixels: 12_000_000, failOn: 'none' }).rotate();
  let strippedBytes;
  if (mime === 'image/jpeg') {
    strippedBytes = await pipeline.jpeg({ quality: 92, mozjpeg: false }).toBuffer();
  } else if (mime === 'image/webp') {
    strippedBytes = await pipeline.webp({ quality: 90 }).toBuffer();
  } else {
    strippedBytes = await pipeline.png().toBuffer();
  }
  const verifyMeta = await sharp(strippedBytes).metadata();
  if (
    verifyMeta.exif ||
    verifyMeta.xmp ||
    verifyMeta.iptc ||
    verifyMeta.icc ||
    verifyMeta.orientation ||
    (Array.isArray(verifyMeta.comments) && verifyMeta.comments.length > 0)
  ) {
    throw new Error('PRIVATE_METADATA_REMAINING');
  }
  return {
    bytes: strippedBytes,
    stripped: true,
    contentType: mime,
    rawInputSha256: sha256Hex(inputBuffer),
    strippedSha256: sha256Hex(strippedBytes),
  };
}

/**
 * Watermark PNG/JPEG/WebP images with EXIF stripping, centered MAN-FUND logo mark,
 * opaque trace alias, and sanitized viewer/claimant @handle (Choice 2 & 3).
 */
export async function renderWatermarkedImageBuffer({
  inputBuffer,
  viewerAlias,
  viewerHandle = '',
  includeLogo = true,
  projectLabel = 'MAN-FUND VAULT',
  timestampUtc = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z',
} = {}) {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw new Error('INVALID_IMAGE_INPUT');
  }
  const safeAlias = escapePdfText(viewerAlias || 'MF-TRACE');
  const safeHandle = sanitizeHandleForWatermark(viewerHandle);
  const labelLine = safeHandle ? `${safeAlias}  ${safeHandle}` : safeAlias;
  const subLine = `${escapePdfText(projectLabel)} - ${escapePdfText(timestampUtc)}`;

  sharp.cache(false);
  sharp.concurrency(1);
  // Strip ALL EXIF/XMP/IPTC/orientation metadata first by re-encoding to raw PNG canvas.
  const normalized = await sharp(inputBuffer, { limitInputPixels: 12_000_000, failOn: 'none' })
    .rotate()
    .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();

  const meta = await sharp(normalized).metadata();
  const width = Math.max(meta.width || 400, 120);
  const height = Math.max(meta.height || 300, 120);
  const fontSize = Math.max(14, Math.min(34, Math.floor(width * 0.042)));
  const subSize = Math.max(10, Math.floor(fontSize * 0.56));
  const logoSize = Math.max(54, Math.min(110, Math.floor(Math.min(width, height) * 0.24)));

  const escXml = v => String(v || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const svg = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    ${includeLogo ? `<g transform="translate(${Math.round((width - logoSize) / 2)}, ${Math.round((height - logoSize) / 2)})">
      ${buildManfundLogoSvg({ size: logoSize, opacity: 0.24 })}
    </g>` : ''}
    <g transform="rotate(-28, ${width / 2}, ${height / 2})">
      <text x="50%" y="26%" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="${fontSize}px" fill="rgba(140,29,24,0.26)">${escXml(labelLine)}</text>
      <text x="50%" y="50%" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="${fontSize}px" fill="rgba(140,29,24,0.34)">${escXml(labelLine)}</text>
      <text x="50%" y="56%" text-anchor="middle" font-family="sans-serif" font-size="${subSize}px" fill="rgba(16,24,22,0.36)">${escXml(subLine)}</text>
      <text x="50%" y="78%" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="${fontSize}px" fill="rgba(140,29,24,0.26)">${escXml(labelLine)}</text>
    </g>
  </svg>`;

  const bytes = await sharp(normalized)
    .composite([{ input: Buffer.from(svg, 'utf8'), top: 0, left: 0, blend: 'over' }])
    .png()
    .toBuffer();

  return {
    contentType: 'image/png',
    bytes,
    originalSha256: sha256Hex(inputBuffer),
    derivativeSha256: sha256Hex(bytes),
    exifStripped: true,
    alias: safeAlias,
    handle: safeHandle,
  };
}

/**
 * Clean-room multi-format Studio Vault watermarking & encrypted blob helpers (H6, MF-125..MF-133).
 * - Pure TypeScript PDF 1.4 rotated diagonal watermark generator (zero JVM/external deps!)
 * - AES-256-GCM envelope encryption bound to projectId:documentVersionId AAD
 * - Separate original vs derivative SHA-256 digests
 * - HMAC-SHA256 short-TTL signed preview URLs (always paired with live DB authz recheck!)
 * - Optional ffmpeg short-preview watermark runner (cleanly detects availability)
 * - HTTP Range byte-serving parser
 * Zero PII (never phone/email/IP/govt ID) is ever printed in any watermark.
 */

const PDF_TEXT_SAFE_RE = /[^\x20-\x7E]/g;

export function escapePdfText(value) {
  return String(value ?? '')
    .replace(PDF_TEXT_SAFE_RE, '')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)')
    .slice(0, 120);
}

export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Generate a real, valid, multi-page PDF 1.4 document with semi-transparent rotated
 * diagonal viewer watermarks (`alias` + `MAN-FUND VAULT`, zero PII) on EVERY page.
 * Useful both for rendering protected Vault doc revisions and for regression-testing
 * real PDF viewers without requiring a JVM or external npm package.
 */
export function buildWatermarkedPdf({
  title = 'Protected Studio Document',
  revisionLabel = 'v1',
  pages = ['Confidential content withheld until lockdown attestation.'],
  viewerAlias,
  viewerHandle = '',
  includeLogo = true,
  projectLabel = 'MAN-FUND VAULT',
  timestampUtc = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z',
} = {}) {
  const cleanAlias = escapePdfText(viewerAlias || 'MF-TRACE');
  const cleanHandle = escapePdfText(sanitizeHandleForWatermark(viewerHandle));
  const wmHeadline = cleanHandle ? `${cleanAlias} ${cleanHandle}` : cleanAlias;
  if (!cleanAlias) throw new Error('WATERMARK_ALIAS_REQUIRED');
  const pageList = Array.isArray(pages) && pages.length > 0 ? pages : ['Empty page'];
  const safeTitle = escapePdfText(title);
  const safeRev = escapePdfText(revisionLabel);
  const safeLabel = escapePdfText(projectLabel);
  const safeTs = escapePdfText(timestampUtc);

  // Build PDF objects:
  // 1: Catalog, 2: Pages, 3: Font (Helvetica), 4: Font (Helvetica-Bold), 5: ExtGState (/ca 0.24)
  // Then per page: [Page obj, Content stream obj]
  const objects = [];
  const pushObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  pushObj('<< /Type /Catalog /Pages 2 0 R >>'); // 1
  pushObj(''); // 2 placeholder for /Pages
  pushObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3
  pushObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'); // 4
  pushObj('<< /Type /ExtGState /ca 0.24 /CA 0.24 >>'); // 5

  const pageIds = [];
  for (let i = 0; i < pageList.length; i += 1) {
    const rawBody = escapePdfText(String(pageList[i] || '').slice(0, 700));
    const lines = [];
    for (let pos = 0; pos < rawBody.length; pos += 78) {
      lines.push(rawBody.slice(pos, pos + 78));
    }

    const bodyOps = lines.slice(0, 26).map((line, idx) =>
      `BT /F1 11 Tf 1 0 0 1 54 ${676 - idx * 18} Tm (${line}) Tj ET`,
    ).join('\n');

    // Diagonal transform matrix for ~32 degrees rotation: cos=0.848, sin=0.530
    const stream = [
      '0.11 0.11 0.12 rg',
      `BT /F2 18 Tf 1 0 0 1 54 742 Tm (${safeTitle}) Tj ET`,
      '0.36 0.40 0.38 rg',
      `BT /F1 10 Tf 1 0 0 1 54 718 Tm (${safeLabel} - Rev ${safeRev} - Page ${i + 1} of ${pageList.length}) Tj ET`,
      '0.82 0.83 0.85 RG 0.75 w 54 706 m 558 706 l S',
      '0.12 0.13 0.14 rg',
      bodyOps,
      // Center MAN-FUND hexagonal logo mark + diagonal watermark layer with alpha graphics state (GS1)
      ...(includeLogo ? [
        'q /GS1 gs 0.55 0.12 0.10 RG 3 w 306 462 m 362 430 l 362 366 l 306 334 l 250 366 l 250 430 l h S',
        '0.55 0.12 0.10 rg',
        'BT /F2 28 Tf 1 0 0 1 285 388 Tm (MF) Tj ET',
      ] : ['q /GS1 gs 0.55 0.12 0.10 rg']),
      `BT /F2 30 Tf 0.848 0.530 -0.530 0.848 105 275 Tm (${wmHeadline}) Tj ET`,
      `BT /F1 14 Tf 0.848 0.530 -0.530 0.848 150 238 Tm (${safeLabel} - ${safeTs}) Tj ET`,
      `BT /F2 20 Tf 0.848 0.530 -0.530 0.848 120 505 Tm (${wmHeadline}) Tj ET`,
      'Q',
      '0.48 0.50 0.52 rg',
      `BT /F1 8 Tf 1 0 0 1 54 34 Tm (Protected preview - Viewer trace ${cleanAlias} - Zero PII printed - Unmarked original withheld) Tj ET`,
    ].join('\n');

    const streamBuf = Buffer.from(stream, 'latin1');
    const contentId = pushObj(`<< /Length ${streamBuf.byteLength} >>\nstream\n${stream}\nendstream`);
    const pageId = pushObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> /ExtGState << /GS1 5 0 R >> >> ` +
      `/Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  let offset = chunks[0].byteLength;
  const offsets = [0];

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(offset);
    const objBuf = Buffer.from(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`, 'latin1');
    chunks.push(objBuf);
    offset += objBuf.byteLength;
  }

  const xrefStart = offset;
  const xrefLines = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer = [
    ...xrefLines,
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefStart),
    '%%EOF',
    '',
  ].join('\n');
  chunks.push(Buffer.from(trailer, 'latin1'));

  const bytes = Buffer.concat(chunks);
  return {
    contentType: 'application/pdf',
    bytes,
    sha256: sha256Hex(bytes),
    pageCount: pageList.length,
    alias: cleanAlias,
  };
}

/**
 * Encrypt a Vault original blob using AES-256-GCM bound to projectId:documentVersionId AAD.
 */
export function encryptVaultBlob(plaintext, { key, keyId = 'vault-k1', aad = '' } = {}) {
  const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(String(key || ''), 'hex');
  if (keyBuf.byteLength !== 32) {
    throw new Error('VAULT_ENCRYPTION_KEY_INVALID');
  }
  const plainBuf = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext || '');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBuf, iv);
  if (aad) cipher.setAAD(Buffer.from(String(aad), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    keyId,
    algorithm: 'aes-256-gcm',
    originalSha256: sha256Hex(plainBuf),
    ciphertextSha256: sha256Hex(ciphertext),
    byteLength: plainBuf.byteLength,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertext,
  };
}

export function decryptVaultBlob(encrypted, { key, aad = '' } = {}) {
  const keyBuf = Buffer.isBuffer(key) ? key : Buffer.from(String(key || ''), 'hex');
  if (keyBuf.byteLength !== 32) {
    throw new Error('VAULT_ENCRYPTION_KEY_INVALID');
  }
  const decipher = createDecipheriv('aes-256-gcm', keyBuf, Buffer.from(encrypted.ivHex, 'hex'));
  if (aad) decipher.setAAD(Buffer.from(String(aad), 'utf8'));
  decipher.setAuthTag(Buffer.from(encrypted.authTagHex, 'hex'));
  const plaintext = Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]);
  if (encrypted.originalSha256 && sha256Hex(plaintext) !== encrypted.originalSha256) {
    throw new Error('VAULT_BLOB_DIGEST_MISMATCH');
  }
  return plaintext;
}

/**
 * Short-TTL HMAC-SHA256 signed preview URL token helper (always recheck live DB authz!).
 */
export function signPreviewUrl({
  path,
  documentVersionId,
  viewerId,
  ttlSeconds = 120,
  secret,
  nowSec = Math.floor(Date.now() / 1000),
} = {}) {
  if (!secret || String(secret).length < 16) throw new Error('PREVIEW_SIGNING_SECRET_REQUIRED');
  const boundedTtl = Math.min(Math.max(Math.floor(Number(ttlSeconds) || 120), 10), 600);
  const exp = nowSec + boundedTtl;
  const payload = `${path}|${documentVersionId}|${viewerId}|${exp}`;
  const sig = createHmac('sha256', String(secret)).update(payload, 'utf8').digest('base64url');
  const params = new URLSearchParams({
    v: String(documentVersionId),
    exp: String(exp),
    sig,
  });
  return { url: `${path}?${params.toString()}`, exp, sig };
}

export function verifySignedPreviewUrl({
  path,
  documentVersionId,
  viewerId,
  exp,
  sig,
  secret,
  nowSec = Math.floor(Date.now() / 1000),
} = {}) {
  if (!secret || String(secret).length < 16) return { valid: false, reason: 'SIGNING_SECRET_MISSING' };
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < nowSec) return { valid: false, reason: 'PREVIEW_URL_EXPIRED' };
  const payload = `${path}|${documentVersionId}|${viewerId}|${expNum}`;
  const expected = createHmac('sha256', String(secret)).update(payload, 'utf8').digest('base64url');
  const a = Buffer.from(String(sig || ''), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, reason: 'PREVIEW_SIGNATURE_INVALID' };
  }
  return { valid: true, reason: 'OK' };
}

/**
 * Parse single HTTP `Range: bytes=start-end` header for live-rechecked Vault chunk streaming.
 */
export function parseByteRangeHeader(rangeHeader, totalLength) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return { hasRange: false };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || totalLength <= 0) return { hasRange: true, satisfiable: false };
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return { hasRange: true, satisfiable: false };
  let start = startStr ? Number.parseInt(startStr, 10) : 0;
  let end = endStr ? Number.parseInt(endStr, 10) : totalLength - 1;
  if (!startStr && endStr) {
    const suffix = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { hasRange: true, satisfiable: false };
    start = Math.max(0, totalLength - suffix);
    end = totalLength - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalLength || end < start) {
    return { hasRange: true, satisfiable: false };
  }
  end = Math.min(end, totalLength - 1);
  return { hasRange: true, satisfiable: true, start, end, chunkLength: (end - start) + 1 };
}

export function detectFfmpegBinary(ffmpegBin = undefined) {
  if (ffmpegBin !== undefined) {
    const explicit = String(ffmpegBin || '').trim();
    return explicit && existsSync(explicit) ? explicit : '';
  }
  const envBin = String(process.env.MANFUND_FFMPEG_BIN || '').trim();
  if (envBin && existsSync(envBin)) return envBin;
  if (existsSync(DEFAULT_WIN_FFMPEG)) return DEFAULT_WIN_FFMPEG;
  return '';
}

/**
 * Optional ffmpeg diagonal/centered watermark preview runner (R17, capability-detected).
 * Automatically uses installed WinGet ffmpeg when `ffmpegBin` and `MANFUND_FFMPEG_BIN` are unset.
 * Never throws ungracefully when ffmpeg is absent — returns `{ available: false, reason: 'FFMPEG_UNAVAILABLE' }`.
 */
export async function renderWatermarkedVideoPreview({
  inputBuffer,
  viewerAlias,
  viewerHandle = '',
  maxDurationSec = 15,
  ffmpegBin = undefined,
  projectLabel = 'MAN-FUND VAULT',
} = {}) {
  const bin = detectFfmpegBinary(ffmpegBin);
  if (!bin) {
    return { available: false, reason: 'FFMPEG_UNAVAILABLE' };
  }
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.byteLength === 0) {
    throw new Error('INVALID_VIDEO_INPUT');
  }
  const safeAlias = escapePdfText(viewerAlias || 'MF-TRACE').replaceAll(':', '\\:').replaceAll("'", '');
  const safeHandle = escapePdfText(sanitizeHandleForWatermark(viewerHandle)).replaceAll(':', '\\:').replaceAll("'", '');
  const safeLabel = escapePdfText(projectLabel).replaceAll(':', '\\:').replaceAll("'", '');
  const topLine = safeHandle ? `${safeAlias} ${safeHandle}` : safeAlias;
  const boundedDur = Math.min(Math.max(Number(maxDurationSec) || 15, 1), 30);
  const workDir = mkdtempSync(join(tmpdir(), 'mf-wm-vid-'));
  const inFile = join(workDir, 'in.mp4');
  const outFile = join(workDir, 'out.mp4');
  try {
    writeFileSync(inFile, inputBuffer);
    const filter = [
      `drawtext=text='${topLine}':x=(w-text_w)/2:y=(h-text_h)/2-14:fontsize=22:fontcolor=white@0.48:shadowcolor=black@0.35:shadowx=1:shadowy=1`,
      `drawtext=text='MF ${safeLabel}':x=(w-text_w)/2:y=(h-text_h)/2+16:fontsize=16:fontcolor=white@0.36`,
    ].join(',');
    await new Promise((resolve, reject) => {
      const child = spawn(bin, [
        '-y', '-i', inFile, '-t', String(boundedDur),
        '-vf', filter, '-c:v', 'libx264', '-preset', 'ultrafast',
        '-movflags', '+faststart', '-an', outFile,
      ], { stdio: 'ignore', timeout: 25_000 });
      child.once('error', reject);
      child.once('exit', code => (code === 0 ? resolve() : reject(new Error(`FFMPEG_EXIT_${code}`))));
    });
    const bytes = readFileSync(outFile);
    return {
      available: true,
      contentType: 'video/mp4',
      bytes,
      originalSha256: sha256Hex(inputBuffer),
      derivativeSha256: sha256Hex(bytes),
      alias: viewerAlias,
      handle: safeHandle,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
