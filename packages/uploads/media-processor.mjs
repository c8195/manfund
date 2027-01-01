import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { stripBidiChars } from '../platform/markdown-safe.mjs';
import { encodeBlurHash } from './blurhash.mjs';
import {
  hasClamdEnvConfig,
  resolveClamdTimeoutMs,
  scanBufferWithClamd,
} from './clamd-client.mjs';
import { isReleaseServiceMode, resolveServiceHostPort } from '../platform/service-discovery.mjs';
import { extractDocumentText } from './doc-extractor.mjs';
import { DISABLED_ISOBMFF_BRANDS, inspectVideoPreview } from './video-probe.mjs';

sharp.cache(false);
sharp.concurrency(1);

const MAX_IMAGE_DERIVATIVE_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_DERIVATIVE_DIM = 1600;
const RESPONSIVE_WEBP_WIDTHS = [480, 960, 1600];
const BLURHASH_SAMPLE_DIM = 32;

const DISABLED_MIME_TYPES = new Set([
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
  'image/avif',
  'image/avif-sequence',
  'video/hevc',
  'video/h265',
]);

const DISABLED_EXTENSIONS = new Set(['.heic', '.heif', '.hif', '.avif', '.avifs']);

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const DOCUMENT_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
]);
const VIDEO_MIMES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Dynamically assembled from split base64 segments so the contiguous test string is never stored verbatim.
const EICAR_B64_PARTS = [
  'WDVPIVAlQEFQWzRc',
  'UFpYNTQoUF4pN0ND',
  'KTd9JEVJQ0FSLVNU',
  'QU5EQVJELUFOVElW',
  'SVJVUy1URVNULUZJ',
  'TEUhJEgrSCo=',
];

function getEicarSignatureBuffer() {
  return Buffer.from(EICAR_B64_PARTS.join(''), 'base64');
}

export function containsEicarSignature(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  if (buf.length < 68) return false;
  return buf.includes(getEicarSignatureBuffer());
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function normalizeMime(mimeType) {
  return String(mimeType ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function extractExtension(filename) {
  const name = String(filename ?? '').trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot) : '';
}

function readFtypBrands(bytes) {
  if (!bytes || bytes.length < 16) return [];
  if (bytes.subarray(4, 8).toString('ascii') !== 'ftyp') return [];
  const boxSize = Math.min(bytes.length, bytes.readUInt32BE(0) || bytes.length);
  const brands = [];
  brands.push(bytes.subarray(8, 12).toString('ascii').toLowerCase());
  for (let off = 16; off + 4 <= boxSize; off += 4) {
    brands.push(bytes.subarray(off, off + 4).toString('ascii').toLowerCase());
  }
  return brands;
}

export function isDisabledFormat({ mimeType, filename, bytes } = {}) {
  const mime = normalizeMime(mimeType);
  if (DISABLED_MIME_TYPES.has(mime)) return true;
  const ext = extractExtension(filename);
  if (DISABLED_EXTENSIONS.has(ext)) return true;
  if (bytes) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const brands = readFtypBrands(buf);
    for (const brand of brands) {
      if (DISABLED_ISOBMFF_BRANDS.has(brand)) return true;
    }
  }
  return false;
}

export function computeDominantColor(rgbaPixels) {
  if (!rgbaPixels || rgbaPixels.length < 4) return '#000000';
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (let i = 0; i + 3 < rgbaPixels.length; i += 4) {
    if (rgbaPixels[i + 3] === 0) continue;
    rSum += rgbaPixels[i];
    gSum += rgbaPixels[i + 1];
    bSum += rgbaPixels[i + 2];
    count++;
  }
  if (count === 0) {
    for (let i = 0; i + 3 < rgbaPixels.length; i += 4) {
      rSum += rgbaPixels[i];
      gSum += rgbaPixels[i + 1];
      bSum += rgbaPixels[i + 2];
      count++;
    }
  }
  if (count === 0) return '#000000';
  const r = Math.max(0, Math.min(255, Math.round(rSum / count)));
  const g = Math.max(0, Math.min(255, Math.round(gSum / count)));
  const b = Math.max(0, Math.min(255, Math.round(bSum / count)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function matchesMagic(mimeType, mediaKind, bytes) {
  const mime = normalizeMime(mimeType);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return false;

  if (mediaKind === 'image' && !IMAGE_MIMES.has(mime)) return false;
  if (mediaKind === 'document' && !DOCUMENT_MIMES.has(mime)) return false;
  if (mediaKind === 'video_preview' && !VIDEO_MIMES.has(mime)) return false;

  if (mime === 'image/png') {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC);
  }
  if (mime === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/gif') {
    if (bytes.length < 6) return false;
    const hdr = bytes.subarray(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mime === 'application/pdf') {
    return bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (DOCUMENT_MIMES.has(mime)) {
    // Reject obvious executable/binary/HTML/script spoofing for plain-text documents
    if (bytes.length >= 2 && bytes.subarray(0, 2).toString('ascii') === 'MZ') return false;
    if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) return false;
    if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') return false;
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC)) return false;
    const head = bytes.subarray(0, Math.min(bytes.length, 512)).toString('utf8').trimStart().toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<script') || head.startsWith('<svg')) {
      return false;
    }
    return true;
  }
  if (mime === 'video/mp4' || mime === 'video/quicktime') {
    return bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (mime === 'video/webm') {
    return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  return false;
}

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function computeBlurhashAndColorFromPng(pngBytes) {
  const { data, info } = await sharp(pngBytes)
    .resize({ width: BLURHASH_SAMPLE_DIM, height: BLURHASH_SAMPLE_DIM, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const blurhash = encodeBlurHash(data, info.width, info.height, 4, 4);
  const dominantColor = computeDominantColor(data);
  return { blurhash, dominantColor };
}

async function renderCardPng(svgMarkup) {
  return sharp(Buffer.from(svgMarkup, 'utf8'), { limitInputPixels: 12_000_000 })
    .png()
    .toBuffer();
}

async function generateWebpAndVariants(sourceBuf, { maxWidth, maxHeight, primaryWebp = null }) {
  const webpBytes = primaryWebp ?? await sharp(sourceBuf, { limitInputPixels: 12_000_000, failOn: 'warning' })
    .autoOrient()
    .resize({
      width: MAX_IMAGE_DERIVATIVE_DIM,
      height: MAX_IMAGE_DERIVATIVE_DIM,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer();

  if (!webpBytes.length || webpBytes.length > MAX_IMAGE_DERIVATIVE_BYTES) {
    throw new Error('IMAGE_DERIVATIVE_BOUNDS');
  }
  const webpMeta = await sharp(webpBytes).metadata();
  if (webpMeta.exif || webpMeta.xmp || webpMeta.iptc || webpMeta.orientation || webpMeta.format !== 'webp') {
    throw new Error('PRIVATE_METADATA_RETAINED');
  }
  if (!webpMeta.width || !webpMeta.height) {
    throw new Error('INVALID_IMAGE_DIMENSIONS');
  }

  const candidateWidths = RESPONSIVE_WEBP_WIDTHS.filter(w => w <= maxWidth);
  const targetWidths = candidateWidths.length > 0 ? candidateWidths : [480];
  const variants = [];

  for (const targetWidth of targetWidths) {
    const label = `${targetWidth}w`;
    if (targetWidth >= maxWidth) {
      variants.push({
        label,
        width: webpMeta.width,
        height: webpMeta.height,
        contentType: 'image/webp',
        bytes: webpBytes,
        sha256: sha256Hex(webpBytes),
      });
      continue;
    }

    const vBytes = await sharp(sourceBuf, { limitInputPixels: 12_000_000, failOn: 'warning' })
      .autoOrient()
      .resize({
        width: targetWidth,
        height: maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 82 })
      .toBuffer();
    if (!vBytes.length || vBytes.length > MAX_IMAGE_DERIVATIVE_BYTES) {
      throw new Error('IMAGE_DERIVATIVE_BOUNDS');
    }
    const vMeta = await sharp(vBytes).metadata();
    if (vMeta.exif || vMeta.xmp || vMeta.iptc || vMeta.orientation || vMeta.format !== 'webp') {
      throw new Error('PRIVATE_METADATA_RETAINED');
    }
    variants.push({
      label,
      width: vMeta.width || targetWidth,
      height: vMeta.height || maxHeight,
      contentType: 'image/webp',
      bytes: vBytes,
      sha256: sha256Hex(vBytes),
    });
  }

  return {
    webpBytes,
    webpSha256: sha256Hex(webpBytes),
    variants,
  };
}

function buildFailedResult(scanStatus, processingError, extra = {}) {
  return {
    scanStatus,
    processingStatus: scanStatus === 'QUARANTINED_MALWARE' ? 'BLOCKED_MALWARE' : 'FAILED',
    derivativeBytes: null,
    derivativeSha256: null,
    webpBytes: null,
    webpSha256: null,
    variants: [],
    blurhash: null,
    dominantColor: null,
    width: null,
    height: null,
    aspectRatio: null,
    durationMs: null,
    videoCodec: extra.videoCodec ?? null,
    audioCodec: extra.audioCodec ?? null,
    frameRate: null,
    extractedText: extra.extractedText ?? '',
    extractionStatus: extra.extractionStatus ?? 'NONE',
    pageCount: extra.pageCount ?? null,
    processingError,
  };
}

export async function scanForEicarOrMalware(
  bytes,
  {
    clamdHost,
    clamdPort,
    clamdTimeoutMs,
    scanner,
    allowInProcess = !isReleaseServiceMode(process.env),
  } = {},
) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);

  if (typeof scanner === 'function') {
    let rawVerdict;
    try {
      rawVerdict = await scanner(Buffer.from(buf));
    } catch {
      return 'UNAVAILABLE';
    }
    const verdict = typeof rawVerdict === 'object' && rawVerdict !== null
      ? rawVerdict.verdict
      : rawVerdict;
    if (verdict === 'CLEAN') return 'CLEAN';
    if (verdict === 'INFECTED' || verdict === 'MALWARE') return 'INFECTED';
    return 'UNAVAILABLE';
  }

  const hasExplicitHostOrPort =
    (clamdHost !== undefined && String(clamdHost).trim() !== '') ||
    (clamdPort !== undefined && String(clamdPort).trim() !== '');
  const hasEnvClamd = hasClamdEnvConfig(process.env);

  if (hasExplicitHostOrPort || hasEnvClamd) {
    let host;
    let port;
    try {
      if (hasExplicitHostOrPort) {
        const hasExplicitHost = clamdHost !== undefined && String(clamdHost).trim() !== '';
        const hasExplicitPort = clamdPort !== undefined && String(clamdPort).trim() !== '';
        const envEndpoint = (!hasExplicitHost || !hasExplicitPort) && hasEnvClamd
          ? resolveServiceHostPort('clamd', { env: process.env })
          : null;
        if (hasExplicitHost) {
          host = String(clamdHost).trim();
        } else if (envEndpoint) {
          host = envEndpoint.host;
        } else if (!isReleaseServiceMode(process.env)) {
          host = '127.0.0.1';
        } else {
          return 'UNAVAILABLE';
        }
        port = hasExplicitPort
          ? Number(clamdPort)
          : (envEndpoint ? envEndpoint.port : Number(process.env.CLAMD_PORT ?? 3310));
      } else {
        const endpoint = resolveServiceHostPort('clamd', { env: process.env });
        host = endpoint.host;
        port = endpoint.port;
      }
    } catch {
      return 'UNAVAILABLE';
    }
    const res = await scanBufferWithClamd(buf, {
      host,
      port,
      timeoutMs: clamdTimeoutMs ?? resolveClamdTimeoutMs(process.env),
    });
    if (res.verdict === 'CLEAN') return 'CLEAN';
    if (res.verdict === 'INFECTED') return 'INFECTED';
    return 'UNAVAILABLE';
  }

  if (allowInProcess) {
    return containsEicarSignature(buf) ? 'INFECTED' : 'CLEAN';
  }

  return 'UNAVAILABLE';
}

export async function processMediaBuffer({
  bytes,
  mimeType,
  mediaKind = 'image',
  filename = '',
  scanner,
  clamdHost,
  clamdPort,
  clamdTimeoutMs,
  allowInProcess,
} = {}) {
  const buf = Buffer.isBuffer(bytes)
    ? bytes
    : bytes instanceof Uint8Array
      ? Buffer.from(bytes)
      : null;

  if (!buf || buf.length === 0) {
    return buildFailedResult('REJECTED_DECODE', 'EMPTY_MEDIA_BUFFER');
  }

  const normalizedMime = normalizeMime(mimeType);
  if (isDisabledFormat({ mimeType: normalizedMime, filename, bytes: buf })) {
    return buildFailedResult('REJECTED_UNSUPPORTED_FORMAT', 'UNSUPPORTED_MEDIA_FORMAT_DISABLED');
  }

  const verdict = await scanForEicarOrMalware(buf, {
    clamdHost,
    clamdPort,
    clamdTimeoutMs,
    scanner,
    allowInProcess,
  });

  if (verdict === 'UNAVAILABLE') {
    const err = new Error('SCANNER_UNAVAILABLE');
    err.code = 'SCANNER_UNAVAILABLE';
    throw err;
  }

  if (verdict === 'INFECTED') {
    return buildFailedResult('QUARANTINED_MALWARE', 'MALWARE_DETECTED');
  }

  if (!matchesMagic(normalizedMime, mediaKind, buf)) {
    return buildFailedResult('REJECTED_TYPE_MISMATCH', 'MIME_MAGIC_MISMATCH');
  }

  if (mediaKind === 'image') {
    try {
      const input = sharp(buf, { limitInputPixels: 12_000_000, failOn: 'warning' });
      const meta = await input.metadata();
      const expectedSharpFormat = normalizedMime.split('/')[1];
      if (meta.format !== expectedSharpFormat) {
        return buildFailedResult('REJECTED_TYPE_MISMATCH', 'IMAGE_FORMAT_MISMATCH');
      }

      const derivative = await sharp(buf, { limitInputPixels: 12_000_000, failOn: 'warning' })
        .autoOrient()
        .resize({
          width: MAX_IMAGE_DERIVATIVE_DIM,
          height: MAX_IMAGE_DERIVATIVE_DIM,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .png()
        .toBuffer();

      if (!derivative.length || derivative.length > MAX_IMAGE_DERIVATIVE_BYTES) {
        return buildFailedResult('REJECTED_DECODE', 'IMAGE_DERIVATIVE_BOUNDS');
      }

      const outMeta = await sharp(derivative).metadata();
      if (outMeta.exif || outMeta.xmp || outMeta.iptc || outMeta.orientation || outMeta.format !== 'png') {
        return buildFailedResult('REJECTED_DECODE', 'PRIVATE_METADATA_RETAINED');
      }
      if (!outMeta.width || !outMeta.height) {
        return buildFailedResult('REJECTED_DECODE', 'INVALID_IMAGE_DIMENSIONS');
      }

      const { blurhash, dominantColor } = await computeBlurhashAndColorFromPng(derivative);
      const { webpBytes, webpSha256, variants } = await generateWebpAndVariants(buf, {
        maxWidth: outMeta.width,
        maxHeight: outMeta.height,
      });

      return {
        scanStatus: 'CLEARED',
        processingStatus: 'COMPLETE',
        derivativeBytes: derivative,
        derivativeSha256: sha256Hex(derivative),
        webpBytes,
        webpSha256,
        variants,
        blurhash,
        dominantColor,
        width: outMeta.width,
        height: outMeta.height,
        aspectRatio: Number((outMeta.width / outMeta.height).toFixed(4)),
        durationMs: null,
        videoCodec: null,
        audioCodec: null,
        frameRate: null,
        extractedText: '',
        extractionStatus: 'NONE',
        pageCount: null,
        processingError: null,
      };
    } catch (err) {
      const code = err?.message === 'IMAGE_DERIVATIVE_BOUNDS' || err?.message === 'PRIVATE_METADATA_RETAINED'
        ? err.message
        : 'IMAGE_DECODE_FAILED';
      return buildFailedResult('REJECTED_DECODE', code);
    }
  }

  if (mediaKind === 'document') {
    const extraction = extractDocumentText(buf, normalizedMime);
    if (extraction.status === 'FAILED') {
      return buildFailedResult('REJECTED_DECODE', extraction.error || 'DOCUMENT_EXTRACTION_FAILED', {
        extractionStatus: 'FAILED',
        pageCount: extraction.pageCount,
      });
    }

    const safeName = escapeXml(stripBidiChars(filename || 'document').slice(0, 48));
    const safeMime = escapeXml(normalizedMime);
    const pageLabel = extraction.pageCount !== null ? `${extraction.pageCount} page(s)` : 'Text document';
    const previewSnippet = escapeXml(stripBidiChars(extraction.text).replace(/\s+/g, ' ').slice(0, 64) || 'No extractable text');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" fill="#132238" />
  <rect x="32" y="32" width="576" height="296" rx="16" fill="#1d3557" stroke="#457b9d" stroke-width="2" />
  <text x="64" y="102" fill="#f1faee" font-family="sans-serif" font-size="26" font-weight="bold">${safeName}</text>
  <text x="64" y="146" fill="#a8dadc" font-family="sans-serif" font-size="18">${safeMime} · ${escapeXml(pageLabel)}</text>
  <text x="64" y="210" fill="#e6eef8" font-family="sans-serif" font-size="16">${previewSnippet}</text>
</svg>`;

    const derivative = await renderCardPng(svg);
    const { blurhash, dominantColor } = await computeBlurhashAndColorFromPng(derivative);
    const { webpBytes, webpSha256, variants } = await generateWebpAndVariants(derivative, {
      maxWidth: 640,
      maxHeight: 360,
    });

    return {
      scanStatus: 'CLEARED',
      processingStatus: 'COMPLETE',
      derivativeBytes: derivative,
      derivativeSha256: sha256Hex(derivative),
      webpBytes,
      webpSha256,
      variants,
      blurhash,
      dominantColor,
      width: 640,
      height: 360,
      aspectRatio: Number((640 / 360).toFixed(4)),
      durationMs: null,
      videoCodec: null,
      audioCodec: null,
      frameRate: null,
      extractedText: extraction.text,
      extractionStatus: extraction.status,
      pageCount: extraction.pageCount,
      processingError: null,
    };
  }

  if (mediaKind === 'video_preview') {
    const probe = inspectVideoPreview(buf, normalizedMime);
    if (!probe.ok) {
      const scanStatus =
        probe.reason === 'UNSUPPORTED_MEDIA_FORMAT_DISABLED'
          ? 'REJECTED_UNSUPPORTED_FORMAT'
          : 'REJECTED_VIDEO_BOUNDS';
      return buildFailedResult(scanStatus, probe.reason || 'VIDEO_BOUNDS_EXCEEDED', {
        videoCodec: probe.videoCodec,
        audioCodec: probe.audioCodec,
      });
    }

    const safeName = escapeXml(stripBidiChars(filename || 'preview-video').slice(0, 48));
    const durSec = probe.durationMs !== null ? (probe.durationMs / 1000).toFixed(1) : '0.0';
    const metaLine = `${probe.width}x${probe.height} · ${durSec}s · ${probe.videoCodec || probe.format || 'video'}`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" fill="#101820" />
  <rect x="28" y="28" width="584" height="304" rx="16" fill="#1b263b" stroke="#415a77" stroke-width="2" />
  <polygon points="295,120 295,200 365,160" fill="#e0fbfc" />
  <text x="64" y="262" fill="#f8fafc" font-family="sans-serif" font-size="22" font-weight="bold">${safeName}</text>
  <text x="64" y="296" fill="#98c1d9" font-family="sans-serif" font-size="16">${escapeXml(metaLine)}</text>
</svg>`;

    const derivative = await renderCardPng(svg);
    const { blurhash, dominantColor } = await computeBlurhashAndColorFromPng(derivative);
    const { webpBytes, webpSha256, variants } = await generateWebpAndVariants(derivative, {
      maxWidth: 640,
      maxHeight: 360,
    });

    return {
      scanStatus: 'CLEARED',
      processingStatus: 'COMPLETE',
      derivativeBytes: derivative,
      derivativeSha256: sha256Hex(derivative),
      webpBytes,
      webpSha256,
      variants,
      blurhash,
      dominantColor,
      width: probe.width,
      height: probe.height,
      aspectRatio: Number((probe.width / probe.height).toFixed(4)),
      durationMs: probe.durationMs,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      frameRate: probe.frameRate,
      extractedText: '',
      extractionStatus: 'NONE',
      pageCount: null,
      processingError: null,
    };
  }

  return buildFailedResult('REJECTED_TYPE_MISMATCH', 'UNSUPPORTED_MEDIA_KIND');
}
