/**
 * Clean-room dynamic OpenGraph PNG card renderer using deterministic SVG + sharp.
 * Zero external network calls, zero external fonts, strict BIDI stripping & XML escaping,
 * and fail-closed hiding of sensitive/muted/blocked/labeled avatars.
 */

import sharp from 'sharp';
import { stripBidiChars } from './markdown-safe.mjs';
import { escapeXml, escapeXmlAttribute } from './safelink.mjs';

export const OG_CARD_WIDTH = 1200;
export const OG_CARD_HEIGHT = 630;

export const HIDE_AVATAR_LABELS = new Set([
  '!hide',
  '!warn',
  'porn',
  'sexual',
  'nudity',
  'graphic-media',
  'gore',
  'sensitive',
  'impersonation',
  'scam',
  'spam',
]);

const KIND_LABELS = new Map([
  ['starter_pack', 'STARTER PACK'],
  ['collection', 'CURATED COLLECTION'],
  ['article', 'ARTICLE'],
  ['post', 'POST'],
  ['profile', 'CREATOR PROFILE'],
  ['feed', 'CUSTOM FEED'],
]);

const AVATAR_PALETTE = [
  '#0284c7',
  '#2563eb',
  '#4f46e5',
  '#7c3aed',
  '#0d9488',
  '#059669',
  '#d97706',
  '#db2777',
];

function cleanText(value, maxLen = 240) {
  const clean = stripBidiChars(value ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function wrapLines(text, maxCharsPerLine, maxLines) {
  const words = cleanText(text, maxCharsPerLine * maxLines + 40).split(' ').filter(Boolean);
  if (!words.length) return ['MAN-FUND Discovery'];
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          lines[maxLines - 1] = cleanText(lines[maxLines - 1], maxCharsPerLine);
          return lines;
        }
        current = word.length > maxCharsPerLine ? cleanText(word, maxCharsPerLine) : word;
      } else {
        lines.push(cleanText(word, maxCharsPerLine));
        if (lines.length >= maxLines) return lines;
        current = '';
      }
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function computeInitials(avatar) {
  const rawInitials = cleanText(avatar?.initials ?? '', 4).replace(/[^A-Za-z0-9]/g, '');
  if (rawInitials) {
    return rawInitials.slice(0, 2).toUpperCase();
  }
  const display = cleanText(avatar?.displayName ?? '', 64);
  if (display) {
    const parts = display.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const a = parts[0][0] ?? '';
      const b = parts[1][0] ?? '';
      const joined = `${a}${b}`.replace(/[^A-Za-z0-9]/g, '');
      if (joined) return joined.toUpperCase();
    }
    const alpha = display.replace(/[^A-Za-z0-9]/g, '');
    if (alpha) return alpha.slice(0, 2).toUpperCase();
  }
  const handle = cleanText(avatar?.handle ?? '', 64).replace(/^@+/, '');
  const hAlpha = handle.replace(/[^A-Za-z0-9]/g, '');
  return (hAlpha.slice(0, 2) || 'MF').toUpperCase();
}

function pickPaletteColor(seedText) {
  let hash = 0;
  for (let i = 0; i < seedText.length; i++) {
    hash = ((hash << 5) - hash + seedText.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

/**
 * Returns true if an avatar must be concealed in OG preview rendering.
 */
export function isAvatarHidden(avatar) {
  if (!avatar || typeof avatar !== 'object') return false;
  if (avatar.sensitive || avatar.muted || avatar.blocked) {
    return true;
  }
  if (Array.isArray(avatar.labels)) {
    for (const label of avatar.labels) {
      const norm = stripBidiChars(label ?? '').trim().toLowerCase();
      if (HIDE_AVATAR_LABELS.has(norm)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Composes a deterministic 1200x630 XML-safe SVG for an OG preview card.
 */
export function buildOgCardSvg({
  kind = 'starter_pack',
  title = 'MAN-FUND Discovery',
  subtitle = '',
  meta = '',
  avatars = [],
} = {}) {
  const normalizedKind = cleanText(kind, 32).toLowerCase();
  const badgeText = KIND_LABELS.get(normalizedKind) || 'DISCOVERY';
  const safeTitleLines = wrapLines(title || 'MAN-FUND Discovery', 32, 2);
  const safeSubtitle = cleanText(subtitle, 120);
  const safeMeta = cleanText(meta, 96);

  const inputAvatars = Array.isArray(avatars) ? avatars.slice(0, 7) : [];
  let hiddenAvatarCount = 0;
  let visibleAvatarCount = 0;

  const renderedAvatars = inputAvatars.map((avatar) => {
    if (isAvatarHidden(avatar)) {
      hiddenAvatarCount += 1;
      return { hidden: true };
    }
    visibleAvatarCount += 1;
    const initials = computeInitials(avatar);
    const seed = cleanText(avatar?.handle || avatar?.displayName || initials, 64);
    return {
      hidden: false,
      initials,
      color: pickPaletteColor(seed || initials),
    };
  });

  // Position avatar row centered horizontally around y=220
  const avatarRadius = 46;
  const avatarStep = 76;
  const count = renderedAvatars.length;
  const rowWidth = count > 0 ? (count - 1) * avatarStep : 0;
  const startX = OG_CARD_WIDTH / 2 - rowWidth / 2;
  const avatarY = 215;

  const avatarSvg = renderedAvatars.map((item, idx) => {
    const cx = Math.round(startX + idx * avatarStep);
    if (item.hidden) {
      // Neutral shielded placeholder — zero initials/handle emitted in SVG
      const sx = cx - 18;
      const sy = avatarY - 20;
      return [
        `<circle cx="${cx}" cy="${avatarY}" r="${avatarRadius}" fill="#334155" stroke="#0f172a" stroke-width="6"/>`,
        `<g transform="translate(${sx}, ${sy})">`,
        '<path d="M18 2L5 8v10c0 8.5 5.5 16.4 13 19 7.5-2.6 13-10.5 13-19V8L18 2z" fill="#64748b" stroke="#cbd5e1" stroke-width="2"/>',
        '<path d="M18 11v12M12 17h12" stroke="#e2e8f0" stroke-width="2.2" stroke-linecap="round"/>',
        '</g>',
      ].join('');
    }
    return [
      `<circle cx="${cx}" cy="${avatarY}" r="${avatarRadius}" fill="${item.color}" stroke="#0f172a" stroke-width="6"/>`,
      `<text x="${cx}" y="${avatarY + 12}" text-anchor="middle" font-family="sans-serif" font-size="32" font-weight="700" fill="#ffffff">${escapeXml(item.initials)}</text>`,
    ].join('');
  }).join('\n  ');

  const titleStartY = count > 0 ? 350 : 275;
  const titleSvg = safeTitleLines
    .map((line, i) => {
      const y = titleStartY + i * 64;
      return `<text x="600" y="${y}" text-anchor="middle" font-family="sans-serif" font-size="52" font-weight="700" fill="#f8fafc">${escapeXml(line)}</text>`;
    })
    .join('\n  ');

  const subtitleY = titleStartY + safeTitleLines.length * 64 + 14;
  const subtitleSvg = safeSubtitle
    ? `<text x="600" y="${subtitleY}" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="400" fill="#cbd5e1">${escapeXml(safeSubtitle)}</text>`
    : '';

  const hiddenHint = hiddenAvatarCount > 0
    ? ` (${hiddenAvatarCount} ${hiddenAvatarCount === 1 ? 'avatar' : 'avatars'} hidden)`
    : '';
  const footerMeta = safeMeta ? `${safeMeta}${hiddenHint}` : (hiddenAvatarCount > 0 ? `${hiddenAvatarCount} sensitive ${hiddenAvatarCount === 1 ? 'avatar' : 'avatars'} hidden` : '');

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_CARD_WIDTH}" height="${OG_CARD_HEIGHT}" viewBox="0 0 ${OG_CARD_WIDTH} ${OG_CARD_HEIGHT}" role="img" aria-label="${escapeXmlAttribute(safeTitleLines.join(' '))}">`,
    '  <defs>',
    '    <linearGradient id="mf-og-bg" x1="0" y1="0" x2="1" y2="1">',
    '      <stop offset="0%" stop-color="#0f172a"/>',
    '      <stop offset="55%" stop-color="#1e293b"/>',
    '      <stop offset="100%" stop-color="#0c4a6e"/>',
    '    </linearGradient>',
    '  </defs>',
    `  <rect x="0" y="0" width="${OG_CARD_WIDTH}" height="${OG_CARD_HEIGHT}" fill="url(#mf-og-bg)"/>`,
    '  <rect x="36" y="36" width="1128" height="558" rx="28" fill="#0f172a" fill-opacity="0.55" stroke="#38bdf8" stroke-opacity="0.28" stroke-width="2"/>',
    '  <rect x="480" y="76" width="240" height="40" rx="20" fill="#0284c7" fill-opacity="0.28" stroke="#38bdf8" stroke-opacity="0.55" stroke-width="1.5"/>',
    `  <text x="600" y="102" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="700" letter-spacing="2" fill="#7dd3fc">${escapeXml(badgeText)}</text>`,
    avatarSvg ? `  ${avatarSvg}` : '',
    `  ${titleSvg}`,
    subtitleSvg ? `  ${subtitleSvg}` : '',
    '  <line x1="96" y1="530" x2="1104" y2="530" stroke="#334155" stroke-width="1.5"/>',
    '  <text x="96" y="566" font-family="sans-serif" font-size="22" font-weight="700" fill="#38bdf8">MAN-FUND</text>',
    footerMeta
      ? `  <text x="1104" y="566" text-anchor="end" font-family="sans-serif" font-size="20" font-weight="400" fill="#94a3b8">${escapeXml(footerMeta)}</text>`
      : '',
    '</svg>',
  ].filter(Boolean).join('\n');

  return {
    svg,
    hiddenAvatarCount,
    visibleAvatarCount,
    width: OG_CARD_WIDTH,
    height: OG_CARD_HEIGHT,
  };
}

/**
 * Renders a 1200x630 PNG OG preview card offline using sharp.
 */
export async function renderOgCardPng(input = {}) {
  const built = buildOgCardSvg(input);
  const png = await sharp(Buffer.from(built.svg, 'utf8')).png().toBuffer();
  return {
    png,
    svg: built.svg,
    hiddenAvatarCount: built.hiddenAvatarCount,
    visibleAvatarCount: built.visibleAvatarCount,
    width: built.width,
    height: built.height,
  };
}

/**
 * Builds SSR OpenGraph metadata for discovery pages without leaking private titles or images.
 */
export function renderOgCardMetadata({
  kind = 'starter_pack',
  id,
  slug,
  title,
  description,
  visibility = 'public',
  found = true,
  origin = '',
} = {}) {
  const isPrivateOrMissing = !found || String(visibility).toLowerCase() === 'private';
  if (isPrivateOrMissing) {
    return {
      title: 'MAN-FUND',
      description: '',
      ogImageUrl: null,
      openGraph: {
        title: 'MAN-FUND',
        description: '',
        type: 'website',
        images: [],
      },
    };
  }

  const safeTitle = cleanText(title || 'MAN-FUND Discovery', 120) || 'MAN-FUND Discovery';
  const safeDescription = cleanText(description || '', 240);
  const params = new URLSearchParams();
  params.set('kind', cleanText(kind, 32) || 'starter_pack');
  if (id) params.set('id', String(id));
  if (slug) params.set('slug', String(slug));

  const baseOrigin = String(origin || '').replace(/\/+$/, '');
  const ogImageUrl = `${baseOrigin}/api/proxy/discovery/og-card?${params.toString()}`;

  return {
    title: `${safeTitle} | MAN-FUND`,
    description: safeDescription,
    ogImageUrl,
    openGraph: {
      title: safeTitle,
      description: safeDescription,
      type: kind === 'article' ? 'article' : 'website',
      images: [
        {
          url: ogImageUrl,
          width: OG_CARD_WIDTH,
          height: OG_CARD_HEIGHT,
          alt: safeTitle,
        },
      ],
    },
  };
}
