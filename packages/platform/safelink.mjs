/**
 * Clean-room SafeLink URL classifier, XML 1.0 sanitizer, and RSS 2.0 / Atom 1.0 feed builders.
 * Browser/Next.js client compatible: zero `node:*` imports.
 */

import { BIDI_CONTROL_RE, sanitizeHtmlAllowlist, stripBidiChars } from './markdown-safe.mjs';

const ALTERNATE_IP_PART_RE = /^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i;

function extractRawAuthorityHost(rawUrl) {
  const noScheme = String(rawUrl || '').trim().replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
  const authority = noScheme.split(/[/?#]/, 1)[0] || '';
  const withoutUserinfo = authority.includes('@') ? authority.slice(authority.lastIndexOf('@') + 1) : authority;
  if (withoutUserinfo.startsWith('[')) {
    const close = withoutUserinfo.indexOf(']');
    return (close === -1 ? withoutUserinfo : withoutUserinfo.slice(0, close + 1)).toLowerCase();
  }
  return withoutUserinfo.replace(/:\d+$/, '').replace(/\.+$/, '').toLowerCase();
}

function isAlternateNumericIpHost(rawHost) {
  if (!rawHost) return false;
  if (/^\d+$/.test(rawHost) || /^0x[0-9a-f]+$/i.test(rawHost)) return true;
  const parts = rawHost.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every(p => ALTERNATE_IP_PART_RE.test(p))) {
    if (parts.length < 4) return true;
    if (parts.some(p => /^0x/i.test(p) || (p.length > 1 && p.startsWith('0')))) return true;
  }
  return false;
}

function parseIpv4Octets(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  return octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255) ? octets : null;
}

function isPrivateIpv4Octets(octets) {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224 && a <= 239) return true; // 224.0.0.0/4 multicast
  if (a >= 240) return true; // 240.0.0.0/4 reserved & 255.255.255.255 broadcast
  return false;
}

function expandIpv6Words(rawIpv6) {
  let addr = rawIpv6.replace(/^\[|\]$/g, '').toLowerCase();
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  // Handle trailing dotted IPv4 inside IPv6 (e.g. ::ffff:127.0.0.1)
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const octets = parseIpv4Octets(addr.slice(lastColon + 1));
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const parts = [...left, ...Array(missing).fill('0'), ...right];
  if (parts.length !== 8) return null;
  const words = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    words.push(Number.parseInt(p, 16));
  }
  return words;
}

function isPrivateIpv6Host(host) {
  if (!host.includes(':')) return false;
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (bare.startsWith('::ffff:')) return true;
  const words = expandIpv6Words(bare);
  if (!words) return true; // Fail closed on malformed bracketed IPv6
  const isLoopback = words.slice(0, 7).every(w => w === 0) && words[7] === 1;
  const isUnspecified = words.every(w => w === 0);
  const isIpv4Compatible = words.slice(0, 6).every(w => w === 0); // ::/96 (includes ::, ::1, ::127.0.0.1, ::7f00:1, ::10.0.0.1)
  const isIpv4Mapped = words.slice(0, 5).every(w => w === 0) && words[5] === 0xffff;
  const isNat64Local = words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 1; // 64:ff9b:1::/48
  const isNat64WellKnownPrivate =
    words[0] === 0x0064 &&
    words[1] === 0xff9b &&
    words.slice(2, 6).every(w => w === 0) &&
    isPrivateIpv4Octets([words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff]); // 64:ff9b::/96
  const isUla = (words[0] & 0xfe00) === 0xfc00; // fc00::/7
  const isLinkLocal = (words[0] & 0xffc0) === 0xfe80; // fe80::/10
  return (
    isLoopback ||
    isUnspecified ||
    isIpv4Compatible ||
    isIpv4Mapped ||
    isNat64Local ||
    isNat64WellKnownPrivate ||
    isUla ||
    isLinkLocal
  );
}

/**
 * Normalizes a URL or hostname to its lowercased authority host (userinfo & port stripped).
 */
export function normalizeSafeLinkHost(rawUrlOrHost) {
  const cleaned = stripBidiChars(rawUrlOrHost ?? '').trim();
  if (!cleaned) return '';
  try {
    const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned) ? cleaned : `https://${cleaned}`;
    const parsed = new URL(candidate);
    return parsed.hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return extractRawAuthorityHost(cleaned);
  }
}

/**
 * Returns true if the hostname (raw or normalized) targets localhost, local/internal TLDs,
 * private/loopback/link-local/CGNAT/unspecified IPv4, private/link-local/mapped IPv6,
 * or alternate integer/hex/octal IP encodings.
 */
export function isPrivateOrReservedHost(hostInput) {
  const rawHost = extractRawAuthorityHost(stripBidiChars(hostInput ?? ''));
  const normalized = normalizeSafeLinkHost(hostInput);
  for (const h of [rawHost, normalized]) {
    if (!h) continue;
    if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/.test(h)) return true;
    if (isAlternateNumericIpHost(h)) return true;
    const octets = parseIpv4Octets(h);
    if (octets && isPrivateIpv4Octets(octets)) return true;
    if (h.startsWith('[') || h.includes(':')) {
      if (isPrivateIpv6Host(h)) return true;
    }
  }
  return false;
}

export function inspectSafeLink(rawUrl, options = {}) {
  const strictSsrf = Boolean(options?.strictSsrf);
  const raw = String(rawUrl || '').trim();
  const hasBidi = BIDI_CONTROL_RE.test(raw);
  BIDI_CONTROL_RE.lastIndex = 0;
  if (hasBidi) {
    return { allowed: false, risk: 'BLOCKED', reasons: ['BIDI_CONTROL_CHARS'] };
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { allowed: false, risk: 'BLOCKED', reasons: ['INVALID_URL'] };
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    return { allowed: false, risk: 'BLOCKED', reasons: ['UNSUPPORTED_SCHEME'] };
  }
  const reasons = [];
  if (parsed.protocol === 'http:') reasons.push('INSECURE_HTTP');
  if (parsed.username || parsed.password) reasons.push('EMBEDDED_CREDENTIALS');
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const rawAuthorityHost = extractRawAuthorityHost(raw);
  if (host.startsWith('xn--') || host.includes('.xn--')) reasons.push('PUNYCODE_IDN');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) reasons.push('RAW_IP_HOST');
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/.test(host)) reasons.push('LOCAL_HOST');

  if (strictSsrf) {
    const octets = parseIpv4Octets(host);
    const isBlockedPrivate =
      reasons.includes('LOCAL_HOST') ||
      isAlternateNumericIpHost(rawAuthorityHost) ||
      (octets !== null && isPrivateIpv4Octets(octets)) ||
      ((host.startsWith('[') || host.includes(':')) && isPrivateIpv6Host(host));
    if (isBlockedPrivate && !reasons.includes('LOCAL_HOST')) {
      reasons.push('PRIVATE_HOST_BLOCKED');
    }
  }

  const blocked = reasons.includes('LOCAL_HOST') || reasons.includes('PRIVATE_HOST_BLOCKED');
  const risk = blocked ? 'BLOCKED' : reasons.length ? 'WARN' : 'SAFE';
  return {
    allowed: !blocked,
    risk,
    reasons,
    interstitialRequired: risk === 'WARN',
    url: parsed.toString(),
    hostname: host,
  };
}

/**
 * Strict SSRF-hardened SafeLink inspector for M6 Discovery & short-link creation.
 */
export function inspectDiscoverySafeLink(rawUrl) {
  return inspectSafeLink(rawUrl, { strictSsrf: true });
}

function normalizeUrlComparisonKey(rawUrl) {
  const cleaned = stripBidiChars(rawUrl ?? '').trim();
  if (!cleaned) return '';
  try {
    const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned) ? cleaned : `https://${cleaned}`;
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    const port = parsed.port ? `:${parsed.port}` : '';
    const pathname = parsed.pathname.replace(/\/+$/, '') || '';
    return `${host}${port}${pathname}${parsed.search}`.toLowerCase();
  } catch {
    return cleaned.toLowerCase().replace(/\/+$/, '');
  }
}

export function normalizeSafeLinkRuleUrl(pattern, rawUrl) {
  if (pattern === 'domain' || pattern === 'subdomain') {
    return normalizeSafeLinkHost(rawUrl);
  }
  return normalizeUrlComparisonKey(rawUrl);
}

const PATTERN_RANK = new Map([
  ['url', 3],
  ['domain', 2],
  ['subdomain', 1],
]);

const ACTION_RANK = new Map([
  ['block', 4],
  ['warn', 3],
  ['whitelist', 2],
  ['allow', 1],
]);

/**
 * Pure deterministic SafeLink rule evaluator matching `mf_platform.evaluate_safelink` semantics:
 * - Strips userinfo & port when extracting authority host
 * - Applies `removeRule` supersession by `(normalizedUrl, pattern)` using highest id/order
 * - Enforces dot-boundary subdomain matching (`sub.example.com` matches `example.com`, `badexample.com` does not)
 * - Precedence: `url` > `domain` > `subdomain`, then `block` > `warn` > `whitelist` > `allow`, then latest `id`.
 */
export function evaluateSafeLinkRules(rawUrl, rules = []) {
  const cleaned = stripBidiChars(rawUrl ?? '').trim();
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { action: 'none', matchedPattern: null, reason: null };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { action: 'none', matchedPattern: null, reason: null };
  }

  const targetHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const targetUrlLower = parsed.toString().toLowerCase();
  const targetUrlKey = normalizeUrlComparisonKey(parsed.toString());

  // Track latest event per (pattern, normalizedKey) to resolve addRule/removeRule supersession
  const activeByKey = new Map();
  const ordered = Array.isArray(rules)
    ? rules.map((r, idx) => ({ r, order: Number.isFinite(Number(r?.id)) ? Number(r.id) : idx + 1 }))
    : [];
  ordered.sort((a, b) => a.order - b.order);

  for (const { r, order } of ordered) {
    if (!r || typeof r !== 'object') continue;
    const pattern = r.pattern;
    if (!PATTERN_RANK.has(pattern)) continue;
    const eventType = r.eventType ?? r.event_type ?? 'addRule';
    const normKey = normalizeSafeLinkRuleUrl(pattern, r.url);
    if (!normKey) continue;
    const mapKey = `${pattern}:${normKey}`;
    if (eventType === 'removeRule') {
      activeByKey.delete(mapKey);
    } else if (eventType === 'addRule') {
      const action = String(r.action || '').toLowerCase();
      if (!ACTION_RANK.has(action)) continue;
      activeByKey.set(mapKey, {
        pattern,
        normKey,
        rawUrlLower: String(r.url ?? '').trim().toLowerCase(),
        action,
        reason: String(r.reason ?? ''),
        order,
      });
    }
  }

  let best = null;
  for (const rule of activeByKey.values()) {
    let matches = false;
    if (rule.pattern === 'url') {
      matches = targetUrlLower === rule.rawUrlLower || targetUrlKey === rule.normKey;
    } else if (rule.pattern === 'domain') {
      matches = targetHost === rule.normKey;
    } else if (rule.pattern === 'subdomain') {
      matches = targetHost === rule.normKey || targetHost.endsWith(`.${rule.normKey}`);
    }
    if (!matches) continue;

    if (!best) {
      best = rule;
      continue;
    }
    const pDiff = PATTERN_RANK.get(rule.pattern) - PATTERN_RANK.get(best.pattern);
    if (pDiff > 0) {
      best = rule;
    } else if (pDiff === 0) {
      const aDiff = ACTION_RANK.get(rule.action) - ACTION_RANK.get(best.action);
      if (aDiff > 0 || (aDiff === 0 && rule.order > best.order)) {
        best = rule;
      }
    }
  }

  if (!best) {
    return { action: 'none', matchedPattern: null, reason: null };
  }
  return {
    action: best.action,
    matchedPattern: best.pattern,
    reason: best.reason || null,
  };
}

const CP1252_XML_MAP = [
  '\u20AC', '\uFFFD', '\u201A', '\u0192', '\u201E', '\u2026', '\u2020', '\u2021',
  '\u02C6', '\u2030', '\u0160', '\u2039', '\u0152', '\uFFFD', '\u017D', '\uFFFD',
  '\uFFFD', '\u2018', '\u2019', '\u201C', '\u201D', '\u2022', '\u2013', '\u2014',
  '\u02DC', '\u2122', '\u0161', '\u203A', '\u0153', '\uFFFD', '\u017E', '\u0178',
];

/**
 * Sanitizes text for XML 1.0:
 * - Strips BIDI control characters (CVE-2021-42574)
 * - Maps CP1252 0x80..0x9F codepoints to Unicode equivalents
 * - Replaces invalid XML 1.0 characters outside
 *   `#x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD] | [#x10000-#x10FFFF]`
 *   (including lone UTF-16 surrogates, NUL, C0 controls, U+FFFE, U+FFFF) with U+FFFD.
 */
export function sanitizeXmlText(value) {
  const noBidi = String(value ?? '').replace(BIDI_CONTROL_RE, '');
  let out = '';
  for (const ch of noBidi) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (cp >= 0x80 && cp <= 0x9F) {
      out += CP1252_XML_MAP[cp - 0x80];
      continue;
    }
    const validXml10 =
      cp === 0x09 ||
      cp === 0x0A ||
      cp === 0x0D ||
      (cp >= 0x20 && cp <= 0xD7FF) ||
      (cp >= 0xE000 && cp <= 0xFFFD) ||
      (cp >= 0x10000 && cp <= 0x10FFFF);
    out += validXml10 ? ch : '\uFFFD';
  }
  return out;
}

export function escapeXml(value) {
  return sanitizeXmlText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function escapeXmlAttribute(value) {
  return escapeXml(value)
    .replaceAll('\n', '&#10;')
    .replaceAll('\r', '&#13;');
}

const XML_ENTITY_SAFE_MAP = new Map([
  ['nbsp', '&#160;'],
  ['ndash', '&#8211;'],
  ['mdash', '&#8212;'],
  ['lsquo', '&#8216;'],
  ['rsquo', '&#8217;'],
  ['ldquo', '&#8220;'],
  ['rdquo', '&#8221;'],
  ['hellip', '&#8230;'],
  ['copy', '&#169;'],
  ['reg', '&#174;'],
  ['trade', '&#8482;'],
]);

const XML_PREDEFINED_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

/**
 * Sanitizes HTML for inclusion in RSS 2.0 CDATA or Atom 1.0 `<content type="html">`:
 * - Runs fail-closed allowlisted HTML sanitization
 * - Replaces undeclared HTML named entities (e.g. `&nbsp;`) and U+00A0 with numeric `&#160;`
 * - Strips invalid XML 1.0 control characters and BIDI controls
 */
export function sanitizeFeedHtml(html) {
  const safeHtml = sanitizeHtmlAllowlist(stripBidiChars(html ?? ''));
  const withNumericNbsp = safeHtml.replaceAll('\u00A0', '&#160;');
  const noUndeclaredEntities = withNumericNbsp.replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (full, name) => {
    if (XML_PREDEFINED_ENTITIES.has(name)) return full;
    const lower = name.toLowerCase();
    if (XML_ENTITY_SAFE_MAP.has(lower)) return XML_ENTITY_SAFE_MAP.get(lower);
    return `&amp;${name};`;
  });
  return sanitizeXmlText(noUndeclaredEntities);
}

const RFC822_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RFC822_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toValidDate(dateInput) {
  if (dateInput === undefined || dateInput === null || dateInput === '') {
    return new Date();
  }
  const d = dateInput instanceof Date ? new Date(dateInput.getTime()) : new Date(dateInput);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

/**
 * Formats a date/timestamp as strict UTC RFC 822 (`DDD, DD MMM YYYY HH:MM:SS +0000`).
 */
export function formatRfc822Utc(dateInput) {
  const d = toValidDate(dateInput);
  const dayName = RFC822_DAYS[d.getUTCDay()];
  const day = pad2(d.getUTCDate());
  const month = RFC822_MONTHS[d.getUTCMonth()];
  const year = pad4(d.getUTCFullYear());
  const hour = pad2(d.getUTCHours());
  const minute = pad2(d.getUTCMinutes());
  const second = pad2(d.getUTCSeconds());
  return `${dayName}, ${day} ${month} ${year} ${hour}:${minute}:${second} +0000`;
}

/**
 * Formats a date/timestamp as strict UTC RFC 3339 (`YYYY-MM-DDTHH:MM:SSZ`).
 */
export function formatRfc3339Utc(dateInput) {
  const d = toValidDate(dateInput);
  const year = pad4(d.getUTCFullYear());
  const month = pad2(d.getUTCMonth() + 1);
  const day = pad2(d.getUTCDate());
  const hour = pad2(d.getUTCHours());
  const minute = pad2(d.getUTCMinutes());
  const second = pad2(d.getUTCSeconds());
  return `${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
}

function normalizeFeedTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (const tag of tags) {
    const clean = sanitizeXmlText(tag).trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function escapeCdataContent(text) {
  return String(text ?? '').replaceAll(']]>', ']]]]><![CDATA[>');
}

/**
 * Builds an RSS 2.0 XML document with `<content:encoded>`, `<dc:creator>`, `<pubDate>`, `<guid>`, and `<category>`.
 */
export function buildRssFeed({
  title,
  link,
  description,
  selfUrl,
  language = 'en',
  items = [],
}) {
  const safeSelfHref = escapeXmlAttribute(selfUrl || link || '');
  const safeLang = escapeXml(language || 'en');

  const safeItems = items.map((item) => {
    const rawHtml = item.contentHtml ?? item.bodyHtml ?? item.summary ?? '';
    const safeContentHtml = escapeCdataContent(sanitizeFeedHtml(rawHtml));
    const creator = item.author || item.creator || '';
    const creatorXml = creator ? `\n      <dc:creator>${escapeXml(creator)}</dc:creator>` : '';
    const tagsXml = normalizeFeedTags(item.tags)
      .map(tag => `\n      <category>${escapeXml(tag)}</category>`)
      .join('');
    const guid = item.id ?? item.guid ?? item.link ?? '';
    return `    <item>
      <title>${escapeXml(item.title ?? '')}</title>${creatorXml}
      <link>${escapeXml(item.link ?? '')}</link>
      <guid isPermaLink="false">${escapeXml(guid)}</guid>
      <description>${escapeXml(sanitizeXmlText(item.summary ?? ''))}</description>
      <content:encoded><![CDATA[${safeContentHtml}]]></content:encoded>
      <pubDate>${formatRfc822Utc(item.publishedAt)}</pubDate>${tagsXml}
    </item>`;
  }).join('\n');

  const selfLinkXml = safeSelfHref
    ? `\n    <atom:link rel="self" type="application/rss+xml" href="${safeSelfHref}"/>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>${escapeXml(title ?? '')}</title>
    <link>${escapeXml(link ?? '')}</link>
    <description>${escapeXml(description ?? '')}</description>${selfLinkXml}
    <language>${safeLang}</language>
${safeItems}
  </channel>
</rss>`;
}

/**
 * Builds a valid Atom 1.0 (RFC 4287) XML document.
 */
export function buildAtomFeed({
  id,
  title,
  link,
  selfUrl,
  updated,
  items = [],
}) {
  const feedId = id || selfUrl || link || 'urn:manfund:articles';
  const feedUpdated = formatRfc3339Utc(
    updated ?? items[0]?.updatedAt ?? items[0]?.publishedAt,
  );
  const selfLinkXml = selfUrl
    ? `\n  <link rel="self" type="application/atom+xml" href="${escapeXmlAttribute(selfUrl)}"/>`
    : '';
  const altLinkXml = link
    ? `\n  <link rel="alternate" type="text/html" href="${escapeXmlAttribute(link)}"/>`
    : '';

  const entriesXml = items.map((item) => {
    const entryId = item.id ?? item.guid ?? item.link ?? '';
    const entryUpdated = formatRfc3339Utc(item.updatedAt ?? item.publishedAt);
    const entryPublished = formatRfc3339Utc(item.publishedAt ?? item.updatedAt);
    const authorName = item.author || item.creator || 'Anonymous';
    const rawHtml = item.contentHtml ?? item.bodyHtml ?? item.summary ?? '';
    const safeHtml = sanitizeFeedHtml(rawHtml);
    const entryAltLink = item.link
      ? `\n    <link rel="alternate" type="text/html" href="${escapeXmlAttribute(item.link)}"/>`
      : '';
    const categoriesXml = normalizeFeedTags(item.tags)
      .map(tag => `\n    <category term="${escapeXmlAttribute(tag)}"/>`)
      .join('');

    return `  <entry>
    <id>${escapeXml(entryId)}</id>
    <title>${escapeXml(item.title ?? '')}</title>
    <updated>${entryUpdated}</updated>
    <published>${entryPublished}</published>
    <author><name>${escapeXml(authorName)}</name></author>${entryAltLink}
    <summary type="text">${escapeXml(sanitizeXmlText(item.summary ?? ''))}</summary>
    <content type="html">${escapeXml(safeHtml)}</content>${categoriesXml}
  </entry>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${escapeXml(feedId)}</id>
  <title>${escapeXml(title ?? '')}</title>
  <updated>${feedUpdated}</updated>${selfLinkXml}${altLinkXml}${entriesXml ? `\n${entriesXml}` : ''}
</feed>`;
}
