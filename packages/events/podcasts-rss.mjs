import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {
  isTestLoopbackAllowed,
  validateTargetUrlWithLoopbackPolicy,
} from '../moderation/moderation.mjs';
import { stripBidiChars } from '../platform/markdown-safe.mjs';
import { isPublicIpAddress } from '../profile/rel-me-worker.mjs';

export const MAX_RSS_BYTES = 1024 * 1024; // 1 MiB
export const MAX_RSS_ITEMS = 200;
export const MAX_RSS_REDIRECTS = 3;
export const DEFAULT_RSS_TIMEOUT_MS = 5000;

export class PodcastValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'PodcastValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const XML_ENTITY_MAP = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

function isStrictLoopbackIp(ip) {
  const trimmed = String(ip || '').trim().toLowerCase();
  return trimmed === '127.0.0.1' || trimmed === '::1';
}

function isAllowedTargetIp(ip, allowLoopback) {
  if (isPublicIpAddress(ip)) return true;
  if (allowLoopback && isStrictLoopbackIp(ip)) return true;
  return false;
}

async function resolveHostAddresses(dnsLookup, hostname) {
  const bareHost = String(hostname || '').replace(/^\[|\]$/g, '');
  const family = net.isIP(bareHost);
  if (family !== 0) {
    return [{ address: bareHost, family }];
  }
  const records = await dnsLookup(bareHost, { all: true, verbatim: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw Object.assign(new Error('DNS_NO_RECORDS'), { code: 'DNS_NO_RECORDS' });
  }
  return records.map(r => ({
    address: r.address,
    family: r.family || net.isIP(r.address),
  }));
}

export function isSsrfErrorCode(code) {
  const c = String(code || '').toUpperCase();
  return (
    c.startsWith('SSRF_') ||
    c === 'PRIVATE_HOST_BLOCKED' ||
    c === 'HTTPS_REQUIRED' ||
    c === 'CREDENTIALS_FORBIDDEN' ||
    c.endsWith('_FEED_URL') ||
    c.endsWith('_AUDIO_URL') ||
    c.endsWith('_IMAGE_URL') ||
    c.endsWith('_WEBSITE_URL') ||
    c.endsWith('_REDIRECT_URL')
  );
}

/**
 * Validates a podcast feed/media/website URL against SSRF and loopback policy.
 */
export function validatePodcastTargetUrl(rawUrl, opts = {}, codePrefix = 'PODCAST_URL') {
  const allowLoopback = Boolean(opts?.allowLoopbackHttp) || isTestLoopbackAllowed(opts);
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new PodcastValidationError(400, `INVALID_${codePrefix}`);
  }
  let normalized;
  try {
    normalized = validateTargetUrlWithLoopbackPolicy(trimmed, {
      allowLoopbackHttp: allowLoopback,
      codePrefix,
    });
  } catch (err) {
    const code = String(err?.code || `INVALID_${codePrefix}`);
    throw new PodcastValidationError(400, code);
  }
  const parsed = new URL(normalized);
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost) !== 0 && !isAllowedTargetIp(bareHost, allowLoopback)) {
    throw new PodcastValidationError(400, 'SSRF_NON_PUBLIC_IP');
  }
  return normalized;
}

function decodeXmlEntities(raw) {
  return String(raw ?? '').replace(/&(?:#([xX][0-9a-fA-F]+|[0-9]+);|([a-zA-Z][a-zA-Z0-9]*);)/g, (full, num, named) => {
    if (num) {
      const cp = num[0] === 'x' || num[0] === 'X'
        ? Number.parseInt(num.slice(1), 16)
        : Number.parseInt(num, 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        return '\uFFFD';
      }
      if (cp === 0x09 || cp === 0x0a || cp === 0x0d || cp >= 0x20) {
        return String.fromCodePoint(cp);
      }
      return '';
    }
    if (named) {
      const key = named.toLowerCase();
      if (XML_ENTITY_MAP.has(key)) return XML_ENTITY_MAP.get(key);
    }
    return full;
  });
}

function unwrapCdataAndText(raw) {
  let out = '';
  const src = String(raw ?? '');
  let idx = 0;
  while (idx < src.length) {
    const start = src.indexOf('<![CDATA[', idx);
    if (start === -1) {
      out += decodeXmlEntities(src.slice(idx));
      break;
    }
    if (start > idx) {
      out += decodeXmlEntities(src.slice(idx, start));
    }
    const end = src.indexOf(']]>', start + 9);
    if (end === -1) {
      out += src.slice(start + 9);
      break;
    }
    out += src.slice(start + 9, end);
    idx = end + 3;
  }
  return out;
}

/**
 * Strips HTML tags, decodes entities safely, and removes BIDI/control characters.
 */
export function sanitizeRssText(raw, maxLen = 2000) {
  const unwrapped = unwrapCdataAndText(raw);
  const noTags = unwrapped.replace(/<[^>]*>/g, ' ');
  const cleaned = stripBidiChars(noTags).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ');
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Parses itunes:duration values ("HH:MM:SS", "MM:SS", or integer seconds) into positive integer seconds.
 */
export function parseItunesDuration(raw) {
  const text = stripBidiChars(String(raw ?? '')).trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const secs = Math.round(Number(text));
    return Number.isSafeInteger(secs) && secs > 0 && secs <= 86400 * 7 ? secs : null;
  }
  const parts = text.split(':').map(p => p.trim());
  if ((parts.length === 2 || parts.length === 3) && parts.every(p => /^\d{1,4}$/.test(p))) {
    const nums = parts.map(p => Number.parseInt(p, 10));
    const secs = nums.length === 3
      ? nums[0] * 3600 + nums[1] * 60 + nums[2]
      : nums[0] * 60 + nums[1];
    return Number.isSafeInteger(secs) && secs > 0 && secs <= 86400 * 7 ? secs : null;
  }
  return null;
}

function parseXmlAttributes(attrStr) {
  const attrs = {};
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = attrRe.exec(String(attrStr || ''))) !== null) {
    attrs[m[1].toLowerCase()] = stripBidiChars(decodeXmlEntities(m[2] ?? m[3] ?? '')).trim();
  }
  return attrs;
}

function normalizeTagName(raw) {
  return String(raw || '').trim().toLowerCase();
}

/**
 * Clean-room, non-recursive, XXE-rejecting XML 1.0 tree parser for RSS 2.0 & Atom 1.0.
 */
function parseXmlElements(xmlInput) {
  const xml = typeof xmlInput === 'string'
    ? xmlInput
    : Buffer.isBuffer(xmlInput)
      ? xmlInput.toString('utf8')
      : String(xmlInput ?? '');

  if (Buffer.byteLength(xml, 'utf8') > MAX_RSS_BYTES) {
    throw new PodcastValidationError(400, 'RSS_PAYLOAD_TOO_LARGE');
  }
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new PodcastValidationError(400, 'RSS_XXE_FORBIDDEN');
  }

  const root = { tag: '#root', attrs: {}, children: [], parts: [], rawText: '' };
  const stack = [root];
  const len = xml.length;
  let pos = 0;

  const appendText = (node, text) => {
    if (!text) return;
    node.rawText += text;
    node.parts.push(text);
  };

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) {
      appendText(stack[stack.length - 1], xml.slice(pos));
      break;
    }
    if (lt > pos) {
      appendText(stack[stack.length - 1], xml.slice(pos, lt));
    }

    if (xml.startsWith('<![CDATA[', lt)) {
      const endCdata = xml.indexOf(']]>', lt + 9);
      if (endCdata === -1) {
        throw new PodcastValidationError(400, 'RSS_MALFORMED_XML');
      }
      appendText(stack[stack.length - 1], xml.slice(lt, endCdata + 3));
      pos = endCdata + 3;
      continue;
    }

    if (xml.startsWith('<!--', lt)) {
      const endComment = xml.indexOf('-->', lt + 4);
      if (endComment === -1) {
        throw new PodcastValidationError(400, 'RSS_MALFORMED_XML');
      }
      pos = endComment + 3;
      continue;
    }

    if (xml.startsWith('<?', lt)) {
      const endPi = xml.indexOf('?>', lt + 2);
      if (endPi === -1) {
        throw new PodcastValidationError(400, 'RSS_MALFORMED_XML');
      }
      pos = endPi + 2;
      continue;
    }

    const gt = findTagEndOutsideQuotes(xml, lt + 1);
    if (gt === -1) {
      throw new PodcastValidationError(400, 'RSS_MALFORMED_XML');
    }

    const inner = xml.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!inner) {
      throw new PodcastValidationError(400, 'RSS_MALFORMED_XML');
    }
    if (inner.startsWith('!')) {
      throw new PodcastValidationError(400, 'RSS_XXE_FORBIDDEN');
    }

    if (inner.startsWith('/')) {
      const closeTag = normalizeTagName(inner.slice(1));
      let popped = false;
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          popped = true;
          break;
        }
      }
      if (!popped) {
        // Tolerate stray mismatched closing tags only if valid name, otherwise reject empty tag
        if (!/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(closeTag)) {
          throw new PodcastValidationError(400, 'RSS_MALFORMED_XML');
        }
      }
      continue;
    }

    const selfClosing = inner.endsWith('/');
    const tagBody = selfClosing ? inner.slice(0, -1).trim() : inner;
    const spaceIdx = tagBody.search(/\s/);
    const tagName = normalizeTagName(spaceIdx === -1 ? tagBody : tagBody.slice(0, spaceIdx));
    if (!/^[a-z_:][a-z0-9_.:-]*$/.test(tagName)) {
      throw new PodcastValidationError(400, 'RSS_MALFORMED_XML');
    }
    const attrStr = spaceIdx === -1 ? '' : tagBody.slice(spaceIdx + 1);
    const node = {
      tag: tagName,
      attrs: parseXmlAttributes(attrStr),
      children: [],
      parts: [],
      rawText: '',
    };
    const parent = stack[stack.length - 1];
    parent.children.push(node);
    parent.parts.push(node);
    if (!selfClosing) {
      if (stack.length >= 64) {
        throw new PodcastValidationError(400, 'RSS_NESTING_TOO_DEEP');
      }
      stack.push(node);
    }
  }

  return root;
}

function findTagEndOutsideQuotes(str, start) {
  let quote = null;
  for (let i = start; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function firstChild(node, ...tags) {
  const wanted = new Set(tags.map(t => t.toLowerCase()));
  return node?.children?.find(c => wanted.has(c.tag)) ?? null;
}

function allChildren(node, ...tags) {
  const wanted = new Set(tags.map(t => t.toLowerCase()));
  return (node?.children ?? []).filter(c => wanted.has(c.tag));
}

function collectNodeText(node, depth = 0) {
  if (!node || depth > 64) return '';
  if (!Array.isArray(node.parts) || node.parts.length === 0) {
    return node.rawText || '';
  }
  let out = '';
  for (const part of node.parts) {
    if (typeof part === 'string') {
      out += part;
    } else {
      out += ` ${collectNodeText(part, depth + 1)} `;
    }
  }
  return out;
}

function childText(node, ...tags) {
  const c = firstChild(node, ...tags);
  return c ? collectNodeText(c) : '';
}

function validateOptionalUrl(rawUrl, opts, codePrefix) {
  const clean = stripBidiChars(unwrapCdataAndText(rawUrl)).trim();
  if (!clean) return null;
  return validatePodcastTargetUrl(clean, opts, codePrefix);
}

function parseIsoOrRfcDate(raw) {
  const clean = stripBidiChars(unwrapCdataAndText(raw)).trim();
  if (!clean) return null;
  const d = new Date(clean);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function parseEpisodeNumber(raw) {
  const clean = stripBidiChars(unwrapCdataAndText(raw)).trim();
  if (!/^\d+$/.test(clean)) return null;
  const n = Number.parseInt(clean, 10);
  return Number.isSafeInteger(n) && n >= 0 && n <= 100000 ? n : null;
}

function parsePositiveInt(raw) {
  const clean = stripBidiChars(String(raw ?? '')).trim();
  if (!/^\d+$/.test(clean)) return null;
  const n = Number.parseInt(clean, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Parses an RSS 2.0 or Atom 1.0 XML feed into normalized show metadata + validated episodes.
 * Rejects XXE (`<!DOCTYPE`/`<!ENTITY`), enforces 1 MiB & 200-item caps, validates all URLs
 * against SSRF policy, and strips HTML/BIDI from text fields.
 */
export function parsePodcastFeedXml(xmlInput, opts = {}) {
  const root = parseXmlElements(xmlInput);
  const rssNode = firstChild(root, 'rss');
  const feedNode = firstChild(root, 'feed');

  if (rssNode) {
    const channel = firstChild(rssNode, 'channel');
    if (!channel) {
      throw new PodcastValidationError(400, 'RSS_MISSING_CHANNEL');
    }
    const showTitle = sanitizeRssText(childText(channel, 'title'), 140);
    if (showTitle.length < 2) {
      throw new PodcastValidationError(400, 'RSS_INVALID_SHOW_TITLE');
    }
    const showDesc = sanitizeRssText(childText(channel, 'description', 'itunes:summary', 'itunes:subtitle'), 2000);
    const authorName = sanitizeRssText(childText(channel, 'itunes:author', 'managingeditor', 'author'), 140);
    const language = sanitizeRssText(childText(channel, 'language'), 16) || 'en';

    const itunesImage = firstChild(channel, 'itunes:image');
    const rssImage = firstChild(channel, 'image');
    const rawImageUrl = itunesImage?.attrs?.href || childText(rssImage, 'url');
    const imageUrl = validateOptionalUrl(rawImageUrl, opts, 'IMAGE_URL');

    const rawLink = childText(channel, 'link') || firstChild(channel, 'atom:link')?.attrs?.href || '';
    const websiteUrl = validateOptionalUrl(rawLink, opts, 'WEBSITE_URL');

    const items = allChildren(channel, 'item');
    if (items.length > MAX_RSS_ITEMS) {
      throw new PodcastValidationError(400, 'RSS_TOO_MANY_ITEMS');
    }

    const episodes = [];
    for (const item of items) {
      const title = sanitizeRssText(childText(item, 'title'), 200);
      const enclosure = firstChild(item, 'enclosure');
      const mediaContent = firstChild(item, 'media:content');
      const rawAudioUrl = enclosure?.attrs?.url || mediaContent?.attrs?.url || '';
      if (!title || title.length < 2 || !rawAudioUrl) continue;

      // SSRF check on every episode audio_url; throws on unsafe private/rebind targets
      const audioUrl = validatePodcastTargetUrl(rawAudioUrl, opts, 'AUDIO_URL');
      const rawLinkItem = childText(item, 'link');
      const itemWebsiteUrl = validateOptionalUrl(rawLinkItem, opts, 'WEBSITE_URL');
      const guidRaw = sanitizeRssText(childText(item, 'guid'), 500);
      const guid = guidRaw || audioUrl;
      const mimeType = sanitizeRssText(enclosure?.attrs?.type || mediaContent?.attrs?.type || 'audio/mpeg', 80) || 'audio/mpeg';
      const byteSize = parsePositiveInt(enclosure?.attrs?.length || mediaContent?.attrs?.filesize);
      const durationSeconds = parseItunesDuration(unwrapCdataAndText(childText(item, 'itunes:duration')));
      const episodeNumber = parseEpisodeNumber(childText(item, 'itunes:episode'));
      const publishedAt = parseIsoOrRfcDate(childText(item, 'pubdate', 'dc:date')) ?? new Date().toISOString();
      const description = sanitizeRssText(childText(item, 'description', 'content:encoded', 'itunes:summary'), 4000);

      episodes.push({
        guid,
        title,
        description,
        audioUrl,
        websiteUrl: itemWebsiteUrl,
        mimeType,
        byteSize,
        durationSeconds,
        episodeNumber,
        publishedAt,
      });
    }

    return {
      format: 'rss2',
      show: {
        title: showTitle,
        description: showDesc,
        authorName,
        imageUrl,
        websiteUrl,
        language: language.slice(0, 16),
      },
      episodes,
    };
  }

  if (feedNode) {
    const showTitle = sanitizeRssText(childText(feedNode, 'title'), 140);
    if (showTitle.length < 2) {
      throw new PodcastValidationError(400, 'RSS_INVALID_SHOW_TITLE');
    }
    const showDesc = sanitizeRssText(childText(feedNode, 'subtitle', 'summary'), 2000);
    const authorNode = firstChild(feedNode, 'author');
    const authorName = sanitizeRssText(childText(authorNode, 'name') || childText(feedNode, 'itunes:author'), 140);
    const rawImageUrl = childText(feedNode, 'logo', 'icon') || firstChild(feedNode, 'itunes:image')?.attrs?.href || '';
    const imageUrl = validateOptionalUrl(rawImageUrl, opts, 'IMAGE_URL');
    const altLink = allChildren(feedNode, 'link').find(l => !l.attrs.rel || l.attrs.rel === 'alternate');
    const websiteUrl = validateOptionalUrl(altLink?.attrs?.href || '', opts, 'WEBSITE_URL');

    const entries = allChildren(feedNode, 'entry');
    if (entries.length > MAX_RSS_ITEMS) {
      throw new PodcastValidationError(400, 'RSS_TOO_MANY_ITEMS');
    }

    const episodes = [];
    for (const entry of entries) {
      const title = sanitizeRssText(childText(entry, 'title'), 200);
      const links = allChildren(entry, 'link');
      const enclosureLink = links.find(l => l.attrs.rel === 'enclosure') ?? firstChild(entry, 'enclosure');
      const altEntryLink = links.find(l => !l.attrs.rel || l.attrs.rel === 'alternate');
      const rawAudioUrl = enclosureLink?.attrs?.href || enclosureLink?.attrs?.url || '';
      if (!title || title.length < 2 || !rawAudioUrl) continue;

      const audioUrl = validatePodcastTargetUrl(rawAudioUrl, opts, 'AUDIO_URL');
      const itemWebsiteUrl = validateOptionalUrl(altEntryLink?.attrs?.href || '', opts, 'WEBSITE_URL');
      const guid = sanitizeRssText(childText(entry, 'id'), 500) || audioUrl;
      const mimeType = sanitizeRssText(enclosureLink?.attrs?.type || 'audio/mpeg', 80) || 'audio/mpeg';
      const byteSize = parsePositiveInt(enclosureLink?.attrs?.length);
      const durationSeconds = parseItunesDuration(unwrapCdataAndText(childText(entry, 'itunes:duration')));
      const episodeNumber = parseEpisodeNumber(childText(entry, 'itunes:episode'));
      const publishedAt = parseIsoOrRfcDate(childText(entry, 'published', 'updated')) ?? new Date().toISOString();
      const description = sanitizeRssText(childText(entry, 'summary', 'content'), 4000);

      episodes.push({
        guid,
        title,
        description,
        audioUrl,
        websiteUrl: itemWebsiteUrl,
        mimeType,
        byteSize,
        durationSeconds,
        episodeNumber,
        publishedAt,
      });
    }

    return {
      format: 'atom1',
      show: {
        title: showTitle,
        description: showDesc,
        authorName,
        imageUrl,
        websiteUrl,
        language: 'en',
      },
      episodes,
    };
  }

  throw new PodcastValidationError(400, 'RSS_UNSUPPORTED_FORMAT');
}

/**
 * Deduplicates podcast episodes by guid, audioUrl, and normalized title within the same show
 * (mirrors clean-room Forem Podcast#existing_episode pattern).
 */
export function deduplicatePodcastEpisodes(incomingEpisodes = [], existingEpisodes = []) {
  const seenGuids = new Set();
  const seenAudioUrls = new Set();
  const seenTitles = new Set();

  for (const existing of Array.isArray(existingEpisodes) ? existingEpisodes : []) {
    const guid = String(existing?.guid ?? '').trim();
    const audio = String(existing?.audioUrl ?? existing?.audio_url ?? '').trim();
    const title = String(existing?.title ?? '').trim().toLowerCase();
    if (guid) seenGuids.add(guid);
    if (audio) seenAudioUrls.add(audio);
    if (title) seenTitles.add(title);
  }

  const unique = [];
  let deduplicatedCount = 0;

  for (const ep of Array.isArray(incomingEpisodes) ? incomingEpisodes : []) {
    const guid = String(ep?.guid ?? '').trim();
    const audio = String(ep?.audioUrl ?? ep?.audio_url ?? '').trim();
    const title = String(ep?.title ?? '').trim().toLowerCase();
    if (!guid || !audio || !title) continue;

    if (seenGuids.has(guid) || seenAudioUrls.has(audio) || seenTitles.has(title)) {
      deduplicatedCount += 1;
      continue;
    }

    seenGuids.add(guid);
    seenAudioUrls.add(audio);
    seenTitles.add(title);
    unique.push(ep);
  }

  return { episodes: unique, deduplicatedCount };
}

function executePinnedGetOnce({
  urlObj,
  pinned,
  dnsLookup,
  allowLoopback,
  testLoopbackTransport,
  timeoutMs,
  maxBytes,
}) {
  if (typeof testLoopbackTransport === 'function') {
    return testLoopbackTransport({
      url: urlObj.toString(),
      method: 'GET',
      headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9' },
      pinnedIp: pinned.address,
      family: pinned.family,
      timeoutMs,
    });
  }
  if (testLoopbackTransport && typeof testLoopbackTransport.fetch === 'function') {
    return testLoopbackTransport.fetch({
      url: urlObj.toString(),
      method: 'GET',
      headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9' },
      pinnedIp: pinned.address,
      family: pinned.family,
      timeoutMs,
    });
  }

  return new Promise((resolve, reject) => {
    const isHttps = urlObj.protocol === 'https:';
    const transport = isHttps ? https : http;
    const bareHost = urlObj.hostname.replace(/^\[|\]$/g, '');

    const pinnedLookup = (hostname, opts, cb) => {
      const callback = typeof opts === 'function' ? opts : cb;
      const allRequested = typeof opts === 'object' && opts !== null && opts.all === true;
      resolveHostAddresses(dnsLookup, hostname)
        .then(rechecked => {
          for (const rec of rechecked) {
            if (!isAllowedTargetIp(rec.address, allowLoopback)) {
              throw Object.assign(new Error('SSRF_DNS_REBINDING_BLOCKED'), { code: 'SSRF_DNS_REBINDING_BLOCKED' });
            }
          }
          if (allRequested) {
            callback(null, [{ address: pinned.address, family: pinned.family }]);
          } else {
            callback(null, pinned.address, pinned.family);
          }
        })
        .catch(err => callback(err));
    };

    const reqOptions = {
      protocol: urlObj.protocol,
      hostname: bareHost,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: `${urlObj.pathname}${urlObj.search}`,
      method: 'GET',
      timeout: timeoutMs,
      lookup: pinnedLookup,
      headers: {
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9',
        'user-agent': 'MAN-FUND-Podcast-RSS/1.0',
      },
    };
    if (isHttps) {
      reqOptions.rejectUnauthorized = testLoopbackTransport?.rejectUnauthorized ?? true;
      if (net.isIP(bareHost) === 0) {
        reqOptions.servername = bareHost;
      }
    }

    const req = transport.request(reqOptions, res => {
      const statusCode = res.statusCode ?? 0;
      const chunks = [];
      let total = 0;
      let tooLarge = false;
      res.on('data', chunk => {
        total += chunk.length;
        if (total > maxBytes) {
          tooLarge = true;
          res.destroy();
          reject(Object.assign(new Error('RSS_PAYLOAD_TOO_LARGE'), { code: 'RSS_PAYLOAD_TOO_LARGE' }));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (tooLarge) return;
        resolve({
          statusCode,
          headers: res.headers ?? {},
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
      res.on('error', err => reject(err));
    });

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('REQUEST_TIMEOUT'), { code: 'REQUEST_TIMEOUT' }));
    });
    req.on('error', err => reject(err));
    req.end();
  });
}

/**
 * Fetches an RSS/Atom podcast feed with strict SSRF protection, DNS pinning,
 * manual redirect hop validation, and 1 MiB response cap.
 */
export async function fetchSafePodcastFeed(feedUrl, opts = {}) {
  const allowLoopback = Boolean(opts?.allowLoopbackHttp) || isTestLoopbackAllowed(opts);
  const dnsLookup = opts.dnsLookup ?? dns.promises.lookup;
  const maxRedirects = Number.isInteger(opts.maxRedirects) ? opts.maxRedirects : MAX_RSS_REDIRECTS;
  const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : DEFAULT_RSS_TIMEOUT_MS;
  const maxBytes = Number.isFinite(Number(opts.maxBytes)) ? Math.min(MAX_RSS_BYTES, Number(opts.maxBytes)) : MAX_RSS_BYTES;

  let currentUrl;
  try {
    currentUrl = validatePodcastTargetUrl(feedUrl, opts, 'FEED_URL');
  } catch (err) {
    return {
      ok: false,
      blockedSsrf: true,
      statusCode: 0,
      reason: err?.code || 'INVALID_FEED_URL',
      finalUrl: String(feedUrl ?? ''),
      body: '',
    };
  }

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const urlObj = new URL(currentUrl);
    let records;
    try {
      records = await resolveHostAddresses(dnsLookup, urlObj.hostname);
    } catch (err) {
      return {
        ok: false,
        blockedSsrf: false,
        statusCode: 0,
        reason: err?.code || 'DNS_LOOKUP_FAILED',
        finalUrl: currentUrl,
        body: '',
      };
    }

    for (const rec of records) {
      if (!isAllowedTargetIp(rec.address, allowLoopback)) {
        return {
          ok: false,
          blockedSsrf: true,
          statusCode: 0,
          reason: 'SSRF_NON_PUBLIC_IP',
          finalUrl: currentUrl,
          body: '',
        };
      }
    }

    const pinned = records[0];
    let response;
    try {
      response = await executePinnedGetOnce({
        urlObj,
        pinned,
        dnsLookup,
        allowLoopback,
        testLoopbackTransport: opts.testLoopbackTransport ?? null,
        timeoutMs,
        maxBytes,
      });
    } catch (err) {
      const code = String(err?.code || err?.message || 'FETCH_ERROR').slice(0, 64);
      const blockedSsrf = code === 'SSRF_DNS_REBINDING_BLOCKED' || code === 'SSRF_NON_PUBLIC_IP';
      return {
        ok: false,
        blockedSsrf,
        statusCode: 0,
        reason: code,
        finalUrl: currentUrl,
        body: '',
      };
    }

    const statusCode = Number(response?.statusCode ?? 0);
    if (statusCode >= 300 && statusCode < 400) {
      const loc = response?.headers?.location;
      if (!loc || hop >= maxRedirects) {
        return {
          ok: false,
          blockedSsrf: false,
          statusCode,
          reason: !loc ? 'REDIRECT_MISSING_LOCATION' : 'TOO_MANY_REDIRECTS',
          finalUrl: currentUrl,
          body: '',
        };
      }
      let nextUrl;
      try {
        nextUrl = new URL(String(loc), currentUrl).toString();
        currentUrl = validatePodcastTargetUrl(nextUrl, opts, 'REDIRECT_URL');
      } catch (err) {
        return {
          ok: false,
          blockedSsrf: true,
          statusCode,
          reason: err?.code || 'SSRF_REDIRECT_BLOCKED',
          finalUrl: currentUrl,
          body: '',
        };
      }
      continue;
    }

    if (statusCode < 200 || statusCode >= 300) {
      return {
        ok: false,
        blockedSsrf: false,
        statusCode,
        reason: `HTTP_${statusCode}`,
        finalUrl: currentUrl,
        body: '',
      };
    }

    const body = String(response?.body ?? '');
    if (Buffer.byteLength(body, 'utf8') > maxBytes) {
      return {
        ok: false,
        blockedSsrf: false,
        statusCode,
        reason: 'RSS_PAYLOAD_TOO_LARGE',
        finalUrl: currentUrl,
        body: '',
      };
    }

    return {
      ok: true,
      blockedSsrf: false,
      statusCode,
      reason: null,
      finalUrl: currentUrl,
      body,
    };
  }

  return {
    ok: false,
    blockedSsrf: false,
    statusCode: 0,
    reason: 'TOO_MANY_REDIRECTS',
    finalUrl: currentUrl,
    body: '',
  };
}
