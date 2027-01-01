import { createHash, randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { watermarkWorkSample } from '../opportunities/assessments.mjs';

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function sha256Bytes(value) {
  return createHash('sha256').update(value).digest();
}

export function createPreviewToken() {
  const raw = randomBytes(24).toString('base64url');
  return { raw, hash: sha256Bytes(raw) };
}

/**
 * Builds an opaque non-PII viewer trace alias for diagonal watermarking (MF-128).
 * Never exposes government IDs, email, phone, or session tokens.
 */
export function buildViewerWatermarkAlias(viewerId, documentVersionId) {
  const viewerTag = sha256Hex(`mf-wm:${viewerId}`).slice(0, 8).toUpperCase();
  const docTag = sha256Hex(`mf-doc:${documentVersionId}`).slice(0, 6).toUpperCase();
  return `MF-${viewerTag}-${docTag}`;
}

/**
 * Renders a synthetic watermarked document preview page PNG using sharp@0.35.6 (R18, Apache-2.0).
 * Reuses existing `watermarkWorkSample` from packages/opportunities/assessments.mjs (MF-128).
 * Every viewer receives distinct watermarked PNG bytes; unmarked originals are never returned.
 */
export async function renderWatermarkedPreviewPage({
  title,
  revisionLabel,
  page,
  pageCount,
  pageText,
  viewerId,
  viewerHandle = '',
  documentVersionId,
}) {
  const safeTitle = String(title || 'Protected Document').slice(0, 60).replace(/[<>&"']/g, '');
  const safeRev = String(revisionLabel || 'v1').slice(0, 24).replace(/[<>&"']/g, '');
  const safeBody = String(pageText || '').slice(0, 280).replace(/[<>&"']/g, '');
  const alias = buildViewerWatermarkAlias(viewerId, documentVersionId);
  const cleanHandle = String(viewerHandle || '').replace(/[^@A-Za-z0-9._-]/g, '').slice(0, 32);
  const wmLabel = cleanHandle ? `${alias} ${cleanHandle}` : alias;

  const lines = [];
  for (let i = 0; i < safeBody.length; i += 54) {
    lines.push(safeBody.slice(i, i + 54));
  }
  const textSvg = lines.slice(0, 6).map((line, idx) =>
    `<text x="56" y="${152 + idx * 28}" font-family="sans-serif" font-size="16" fill="#1d1d1f">${line}</text>`
  ).join('');

  const pageSvg = Buffer.from(
    `<svg width="820" height="440" xmlns="http://www.w3.org/2000/svg">
      <rect width="820" height="440" fill="#fafaf7"/>
      <rect x="24" y="24" width="772" height="392" rx="14" fill="#ffffff" stroke="#e5e5ea" stroke-width="2"/>
      <g transform="translate(362, 172)" opacity="0.16">
        <polygon points="48,4 90,26 90,70 48,92 6,70 6,26" fill="none" stroke="#8c1d18" stroke-width="5"/>
        <text x="48" y="55" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="28" fill="#8c1d18">MF</text>
      </g>
      <text x="56" y="72" font-family="sans-serif" font-size="22" font-weight="700" fill="#101816">${safeTitle}</text>
      <text x="56" y="100" font-family="sans-serif" font-size="13" fill="#5b6661">MAN-FUND Studio Vault · Rev ${safeRev} · Page ${page} of ${pageCount}</text>
      <line x1="56" y1="118" x2="764" y2="118" stroke="#e5e5ea" stroke-width="1"/>
      ${textSvg}
      <text x="56" y="388" font-family="sans-serif" font-size="12" fill="#86868b">Protected preview · Viewer trace ${wmLabel} · Unmarked original withheld</text>
    </svg>`
  );

  sharp.cache(false);
  sharp.concurrency(1);
  const basePng = await sharp(pageSvg).png().toBuffer();
  const watermarked = await watermarkWorkSample(basePng, {
    evaluatorAlias: wmLabel,
    projectLabel: 'MAN-FUND VAULT',
  });
  const bytes = watermarked?.bytes;
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new Error('INVALID_WATERMARK_BYTES');
  }
  return {
    alias,
    contentType: 'image/png',
    bytes,
    sha256: watermarked.sha256 ?? sha256Hex(bytes),
  };
}
