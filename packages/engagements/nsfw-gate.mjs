import { createHash } from 'node:crypto';
import sharp from 'sharp';

/**
 * Self-hosted explicit/NSFW upload gate (Choice 4; ADR-018 reversible holds).
 * Inspired by R51 (`infinitered/nsfwjs`, MIT, reference/nsfwjs) 5-class taxonomy:
 *   Drawing | Hentai | Neutral | Porn | Sexy
 *
 * ZERO external network uploads and ZERO copyrighted model weights required.
 * Limitations: Deterministic pixel-level YCbCr/HSV skin-ratio + spatial-clustering
 * heuristics + filename/metadata screening are NOT equivalent to a calibrated CNN
 * classifier and MUST always remain paired with mandatory human review (never
 * permanent auto-ban).
 */

const EXPLICIT_KEYWORD_RE = /(?:^|[^a-z0-9])(nsfw|porn|xxx|nude|naked|explicit|hentai|erotic|adult[-_\s]?only)(?:$|[^a-z0-9])/i;

export const NSFW_CLASSES = Object.freeze(['Drawing', 'Hentai', 'Neutral', 'Porn', 'Sexy']);

export function isSkinTonePixel(r, g, b) {
  // Standard YCbCr skin-tone chrominance envelope (Kovac/Peer range)
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 40 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > g && r > b;
}

export async function analyzeBufferForNsfw({
  bytes,
  contentType = '',
  filename = '',
  captionText = '',
  syntheticNsfwLabel = null,
  mode = process.env.MANFUND_ENV || process.env.MANFUND_MODE || 'local-synthetic',
} = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  const reasons = [];
  const scores = { Drawing: 0, Hentai: 0, Neutral: 0.9, Porn: 0, Sexy: 0 };

  // Deterministic synthetic test trigger ONLY honored in `local-synthetic` mode.
  const isStrictEnv = mode === 'live' || mode === 'staging';
  if (!isStrictEnv && syntheticNsfwLabel && ['Porn', 'Hentai', 'Sexy'].includes(String(syntheticNsfwLabel))) {
    const cls = String(syntheticNsfwLabel);
    scores.Neutral = 0.04;
    scores[cls] = 0.94;
    reasons.push(`SYNTHETIC_TEST_MARKER:${cls}`);
    return {
      flagged: true,
      topClass: cls,
      score: 0.94,
      classScores: scores,
      action: 'QUARANTINE_AND_FREEZE',
      reasons,
      detectorKind: 'LOCAL_HEURISTIC_V1',
      requiresHumanReview: true,
      autoBanAllowed: false,
      sha256: createHash('sha256').update(buf).digest('hex'),
    };
  }

  // 1. Filename / caption metadata screening
  const metaBlob = `${String(filename || '')} ${String(captionText || '')}`.trim();
  if (metaBlob && EXPLICIT_KEYWORD_RE.test(metaBlob)) {
    reasons.push('EXPLICIT_KEYWORD_IN_METADATA');
    scores.Porn = Math.max(scores.Porn, 0.78);
    scores.Neutral = 0.15;
  }

  // 2. Self-hosted image pixel distribution analysis (PNG / JPEG / WebP only)
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (['image/png', 'image/jpeg', 'image/webp'].includes(mime) && buf.length > 0) {
    try {
      sharp.cache(false);
      sharp.concurrency(1);
      const { data, info } = await sharp(buf, { limitInputPixels: 12_000_000 })
        .resize({ width: 96, height: 96, fit: 'inside', withoutEnlargement: true })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const totalPixels = Math.max(1, info.width * info.height);
      let skinCount = 0;
      let centerSkin = 0;
      let centerTotal = 0;
      const xMin = Math.floor(info.width * 0.2);
      const xMax = Math.floor(info.width * 0.8);
      const yMin = Math.floor(info.height * 0.2);
      const yMax = Math.floor(info.height * 0.8);

      for (let y = 0; y < info.height; y += 1) {
        for (let x = 0; x < info.width; x += 1) {
          const idx = (y * info.width + x) * 3;
          const isSkin = isSkinTonePixel(data[idx], data[idx + 1], data[idx + 2]);
          if (isSkin) skinCount += 1;
          if (x >= xMin && x < xMax && y >= yMin && y < yMax) {
            centerTotal += 1;
            if (isSkin) centerSkin += 1;
          }
        }
      }

      const globalRatio = skinCount / totalPixels;
      const centerRatio = centerSkin / Math.max(1, centerTotal);

      if (globalRatio >= 0.58 && centerRatio >= 0.65) {
        reasons.push(`HIGH_SKIN_EXPOSURE_RATIO:${globalRatio.toFixed(2)}`);
        scores.Porn = Math.max(scores.Porn, Number(Math.min(0.95, 0.55 + globalRatio * 0.4).toFixed(4)));
        scores.Neutral = Number(Math.max(0.05, 1 - scores.Porn).toFixed(4));
      } else if (globalRatio >= 0.42 && centerRatio >= 0.48) {
        reasons.push(`ELEVATED_SKIN_EXPOSURE_RATIO:${globalRatio.toFixed(2)}`);
        scores.Sexy = Math.max(scores.Sexy, Number(Math.min(0.85, 0.45 + globalRatio * 0.35).toFixed(4)));
        scores.Neutral = Number(Math.max(0.15, 1 - scores.Sexy).toFixed(4));
      }
    } catch {
      reasons.push('PIXEL_INSPECTION_SKIPPED_INVALID_IMAGE');
    }
  }

  let topClass = 'Neutral';
  let topScore = scores.Neutral;
  for (const cls of NSFW_CLASSES) {
    if (scores[cls] > topScore) {
      topClass = cls;
      topScore = scores[cls];
    }
  }

  const flagged = (topClass === 'Porn' && topScore >= 0.72)
    || (topClass === 'Hentai' && topScore >= 0.72)
    || (topClass === 'Sexy' && topScore >= 0.78);

  return {
    flagged,
    topClass,
    score: Number(topScore.toFixed(4)),
    classScores: scores,
    action: flagged ? 'QUARANTINE_AND_FREEZE' : 'ALLOW',
    reasons,
    detectorKind: 'LOCAL_HEURISTIC_V1',
    requiresHumanReview: flagged,
    autoBanAllowed: false,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}
