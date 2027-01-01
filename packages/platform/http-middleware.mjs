import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import net from 'node:net';
import { brotliCompressSync } from 'node:zlib';
import { evaluateCorsCsrf } from './cors-csrf.mjs';
import { requestDigest } from './idempotency.mjs';
import { createLogger } from './logger.mjs';
import { problemResponse } from './problem-details.mjs';

const httpContextStorage = new AsyncLocalStorage();

export function runWithHttpContext(req, fn) {
  return httpContextStorage.run(req ?? null, fn);
}

export function getCurrentHttpRequest() {
  return httpContextStorage.getStore() ?? null;
}

export function isNonLocalRuntimeMode(env = process.env) {
  const mode = String(env?.MANFUND_MODE || '').trim().toLowerCase();
  const runtimeEnv = String(env?.MANFUND_ENV || '').trim().toLowerCase();
  const releaseModes = new Set(['staging', 'pilot', 'production', 'live', 'prod']);
  return releaseModes.has(mode) || releaseModes.has(runtimeEnv);
}

export const DENIED_CACHEABLE_PREFIXES = [
  '/api/v1/engagements/',
  '/api/v1/hiring/',
  '/api/v1/prodops/',
  '/api/v1/auth/',
  '/api/v1/governance/',
  '/api/v1/pilot/',
  '/api/v1/moderation/',
  '/api/v1/superset/',
  '/api/v1/sandbox/',
  '/api/v1/media/',
  '/metrics',
];

export const PUBLIC_CACHEABLE_GET_PREFIXES = [
  '/api/v1/profile/taxonomy',
  '/api/v1/profile/crafts/details',
  '/api/v1/profile/public',
  '/api/v1/opportunities/search',
  '/api/v1/opportunities/list',
  '/api/v1/discovery/starter-packs',
  '/api/v1/discovery/collections',
  '/api/v1/discovery/trends',
  '/api/v1/discovery/og-card',
  '/api/v1/discovery/oembed',
  '/api/v1/discovery/.well-known/',
  '/api/v1/articles/list',
  '/api/v1/articles/detail',
  '/api/v1/articles/feed.rss',
  '/api/v1/articles/feed.atom',
  '/api/v1/events/list',
  '/api/v1/events/detail',
  '/api/v1/events/podcasts',
  '/api/v1/marketplace/search',
  '/api/v1/credits/public',
  '/api/v1/credits/orgs/showcases',
  '/api/v1/community/feed/timeline',
];

const LONG_TTL_PUBLIC_PREFIXES = [
  '/api/v1/profile/taxonomy',
  '/api/v1/discovery/og-card',
  '/api/v1/discovery/starter-packs/qr',
  '/api/v1/discovery/.well-known/',
];

const OPENAPI_PATH_RE = /^\/api\/v1\/[a-z0-9_-]+\/openapi\.json$/;

export function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== 'object') return undefined;
  if (typeof headers.get === 'function') {
    const val = headers.get(name);
    return val === null ? undefined : val;
  }
  const target = String(name || '').toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function stripHeaderCaseInsensitive(headers, namesToStrip) {
  const out = {};
  if (!headers || typeof headers !== 'object') return out;
  for (const [k, v] of Object.entries(headers)) {
    if (!namesToStrip.has(k.toLowerCase())) {
      out[k] = v;
    }
  }
  return out;
}

export function isPublicCacheablePath(rawUrl) {
  let pathname;
  try {
    pathname = new URL(String(rawUrl || '/'), 'http://127.0.0.1').pathname;
  } catch {
    return false;
  }
  for (const denied of DENIED_CACHEABLE_PREFIXES) {
    if (denied === '/metrics') {
      if (pathname === '/metrics') return false;
    } else if (pathname === denied.slice(0, -1) || pathname.startsWith(denied)) {
      return false;
    }
  }
  if (OPENAPI_PATH_RE.test(pathname)) {
    return true;
  }
  for (const prefix of PUBLIC_CACHEABLE_GET_PREFIXES) {
    if (prefix.endsWith('/')) {
      if (pathname.startsWith(prefix)) return true;
    } else if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

function isCacheablePublicRequest(req, status, extraHeaders = {}) {
  if (!req || status !== 200) return false;
  if (String(req.method || '').toUpperCase() !== 'GET') return false;

  const authHeader = getHeaderCaseInsensitive(req.headers, 'authorization');
  if (authHeader !== undefined && String(authHeader).trim() !== '') return false;

  const cookieHeader = getHeaderCaseInsensitive(req.headers, 'cookie');
  if (cookieHeader !== undefined && String(cookieHeader).trim() !== '') return false;

  const setCookie = getHeaderCaseInsensitive(extraHeaders, 'set-cookie');
  if (setCookie !== undefined && String(setCookie).trim() !== '') return false;

  const explicitCacheControl = getHeaderCaseInsensitive(extraHeaders, 'cache-control');
  if (typeof explicitCacheControl === 'string') {
    const lowerCc = explicitCacheControl.toLowerCase();
    if (lowerCc.includes('no-store') || lowerCc.includes('private')) return false;
  }

  return isPublicCacheablePath(req.url);
}

function computeWeakETag(buf) {
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 24);
  return `W/"${hash}"`;
}

function stripWeakPrefix(tag) {
  const trimmed = tag.trim();
  return trimmed.startsWith('W/') ? trimmed.slice(2).trim() : trimmed;
}

function matchesIfNoneMatch(headerVal, etag) {
  if (!headerVal) return false;
  const raw = Array.isArray(headerVal) ? headerVal.join(',') : String(headerVal);
  if (!raw.trim()) return false;
  const targetOpaque = stripWeakPrefix(etag);
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    if (candidate === '*') return true;
    if (stripWeakPrefix(candidate) === targetOpaque) return true;
  }
  return false;
}

function isCompressibleContentType(contentType) {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  return (
    mime === 'application/json' ||
    mime === 'application/problem+json' ||
    mime === 'application/rss+xml' ||
    mime === 'application/atom+xml' ||
    mime === 'image/svg+xml' ||
    mime.startsWith('text/')
  );
}

function resolveDefaultPublicCacheControl(rawUrl, maxAge, swr) {
  if (typeof maxAge === 'number' && Number.isFinite(maxAge) && maxAge >= 0) {
    const safeMaxAge = Math.trunc(maxAge);
    const safeSwr = typeof swr === 'number' && Number.isFinite(swr) && swr >= 0
      ? Math.trunc(swr)
      : safeMaxAge * 2;
    return `public, max-age=${safeMaxAge}, stale-while-revalidate=${safeSwr}`;
  }
  let pathname = '';
  try {
    pathname = new URL(String(rawUrl || '/'), 'http://127.0.0.1').pathname;
  } catch {
    pathname = '';
  }
  const isLongTtl =
    OPENAPI_PATH_RE.test(pathname) ||
    LONG_TTL_PUBLIC_PREFIXES.some(p =>
      p.endsWith('/') ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`),
    );
  return isLongTtl
    ? 'public, max-age=300, stale-while-revalidate=600'
    : 'public, max-age=30, stale-while-revalidate=60';
}

function mergeVaryHeader(extraHeaders, token) {
  const existing = getHeaderCaseInsensitive(extraHeaders, 'vary');
  const parts = existing
    ? String(existing).split(',').map(s => s.trim()).filter(Boolean)
    : [];
  if (!parts.some(p => p.toLowerCase() === token.toLowerCase())) {
    parts.push(token);
  }
  return parts.join(', ');
}

const safeId = /^[A-Za-z0-9._-]{1,64}$/;
const safeCode = /^[A-Z0-9_]{1,80}$/;

const defaultTitles = new Map([
  [400, 'Bad request'],
  [401, 'Authentication required'],
  [403, 'Forbidden'],
  [404, 'Resource not found'],
  [405, 'Method not allowed'],
  [409, 'Request conflict'],
  [412, 'Precondition failed'],
  [413, 'Payload too large'],
  [429, 'Rate limit exceeded'],
  [500, 'Internal server error'],
  [503, 'Service unavailable'],
]);

function normalizeIp(raw) {
  if (typeof raw !== 'string') return '';
  let ip = raw.trim();
  if (!ip) return '';
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  const v4Mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4Mapped) {
    ip = v4Mapped[1];
  }
  return net.isIP(ip) !== 0 ? ip : '';
}

function ipv4ToBigInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let val = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    val = (val << 8n) | BigInt(n);
  }
  return val;
}

function ipv6ToHextets(ip) {
  let target = ip.toLowerCase();
  const lastColon = target.lastIndexOf(':');
  if (lastColon !== -1 && target.slice(lastColon + 1).includes('.')) {
    const v4Val = ipv4ToBigInt(target.slice(lastColon + 1));
    if (v4Val === null) return null;
    const hi = Number((v4Val >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4Val & 0xffffn).toString(16);
    target = `${target.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = target.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const full = halves.length === 2
    ? [...left, ...Array(missing).fill('0'), ...right]
    : left;
  if (full.length !== 8) return null;
  const hextets = [];
  for (const h of full) {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
    hextets.push(parseInt(h, 16));
  }
  return hextets;
}

function ipv6ToBigInt(ip) {
  const hextets = ipv6ToHextets(ip);
  if (!hextets) return null;
  let val = 0n;
  for (const h of hextets) {
    val = (val << 16n) | BigInt(h);
  }
  return val;
}

function formatIpv6Hextets(hextets) {
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (hextets[i] === 0) {
      if (curStart === -1) {
        curStart = i;
        curLen = 1;
      } else {
        curLen++;
      }
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    return hextets.map(h => h.toString(16)).join(':');
  }
  const left = hextets.slice(0, bestStart).map(h => h.toString(16)).join(':');
  const right = hextets.slice(bestStart + bestLen).map(h => h.toString(16)).join(':');
  return `${left}::${right}`;
}

export function parseTrustedProxyCidrs(rawEnv = process.env.TRUSTED_PROXY_CIDRS) {
  const entries = Array.isArray(rawEnv)
    ? rawEnv.map(v => String(v || '').trim()).filter(Boolean)
    : typeof rawEnv === 'string'
      ? rawEnv.split(/[\s,]+/).map(v => v.trim()).filter(Boolean)
      : [];

  const parsed = [];
  for (const entry of entries) {
    const slashIdx = entry.indexOf('/');
    const rawIp = slashIdx === -1 ? entry : entry.slice(0, slashIdx);
    const normIp = normalizeIp(rawIp);
    if (!normIp) continue;
    const family = net.isIP(normIp);
    const maxBits = family === 4 ? 32 : 128;
    let prefixLen = maxBits;
    if (slashIdx !== -1) {
      const rawPrefix = entry.slice(slashIdx + 1);
      if (!/^\d+$/.test(rawPrefix)) continue;
      prefixLen = Number(rawPrefix);
      if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > maxBits) continue;
    }
    const ipVal = family === 4 ? ipv4ToBigInt(normIp) : ipv6ToBigInt(normIp);
    if (ipVal === null) continue;
    const totalBits = BigInt(maxBits);
    const shift = totalBits - BigInt(prefixLen);
    const mask = prefixLen === 0 ? 0n : (((1n << BigInt(prefixLen)) - 1n) << shift);
    parsed.push({
      cidr: `${normIp}/${prefixLen}`,
      family,
      prefixLen,
      network: ipVal & mask,
      mask,
    });
  }
  return parsed;
}

export function isIpInTrustedCidrs(ip, cidrs) {
  const norm = normalizeIp(ip);
  if (!norm) return false;
  const list = Array.isArray(cidrs) && cidrs.length > 0 && typeof cidrs[0] === 'object' && 'network' in cidrs[0]
    ? cidrs
    : parseTrustedProxyCidrs(cidrs);
  if (!list.length) return false;
  const family = net.isIP(norm);
  const val = family === 4 ? ipv4ToBigInt(norm) : ipv6ToBigInt(norm);
  if (val === null) return false;
  for (const entry of list) {
    if (entry.family === family && (val & entry.mask) === entry.network) {
      return true;
    }
  }
  return false;
}

export function isTrustedProxyPeer(req, { trustedProxies, env = process.env } = {}) {
  const rawRemote = req?.socket?.remoteAddress;
  if (typeof rawRemote === 'string' && rawRemote.trim() !== '') {
    const peerIp = normalizeIp(rawRemote);
    if (!peerIp) return false;
    const cidrs = trustedProxies !== undefined
      ? (Array.isArray(trustedProxies) && (trustedProxies.length === 0 || (typeof trustedProxies[0] === 'object' && 'network' in trustedProxies[0]))
        ? trustedProxies
        : parseTrustedProxyCidrs(trustedProxies))
      : parseTrustedProxyCidrs(env?.TRUSTED_PROXY_CIDRS);
    return isIpInTrustedCidrs(peerIp, cidrs);
  }
  // Web Request / NextRequest lacks req.socket: never infer loopback trust; require explicit proxy opt-in.
  return env?.TRUST_PROXY === '1' || env?.MANFUND_TRUSTED_REVERSE_PROXY === '1';
}

export function maskIpv6To64(ip) {
  const norm = normalizeIp(ip);
  if (!norm || net.isIP(norm) !== 6) {
    return norm || String(ip || '');
  }
  const hextets = ipv6ToHextets(norm);
  if (!hextets) return norm;
  return formatIpv6Hextets([hextets[0], hextets[1], hextets[2], hextets[3], 0, 0, 0, 0]);
}

export function maskIpForRateLimit(ip) {
  const norm = normalizeIp(ip);
  if (!norm) return '127.0.0.1';
  return net.isIP(norm) === 6 ? maskIpv6To64(norm) : norm;
}

export function resolveTraceId(req) {
  const inbound = getHeaderCaseInsensitive(req?.headers, 'x-correlation-id');
  if (typeof inbound === 'string' && safeId.test(inbound.trim())) {
    return inbound.trim();
  }
  return randomUUID();
}

/**
 * Extracts normalized client IP safely:
 * - Trusts X-Forwarded-For / X-Real-IP ONLY when isTrustedProxyPeer() is true,
 *   walking X-Forwarded-For right-to-left past configured trusted proxy hops.
 * - Never trusts spoofable headers from untrusted peers or absent sockets without explicit env opt-in.
 */
export function extractClientIp(req, { trustedProxies, env = process.env } = {}) {
  const socketIp = normalizeIp(typeof req?.socket?.remoteAddress === 'string' ? req.socket.remoteAddress : '');
  const trusted = isTrustedProxyPeer(req, { trustedProxies, env });

  if (trusted) {
    const cidrs = trustedProxies !== undefined
      ? (Array.isArray(trustedProxies) && (trustedProxies.length === 0 || (typeof trustedProxies[0] === 'object' && 'network' in trustedProxies[0]))
        ? trustedProxies
        : parseTrustedProxyCidrs(trustedProxies))
      : parseTrustedProxyCidrs(env?.TRUSTED_PROXY_CIDRS);

    const xffRaw = getHeaderCaseInsensitive(req?.headers, 'x-forwarded-for');
    const xffText = Array.isArray(xffRaw) ? xffRaw.join(',') : (typeof xffRaw === 'string' ? xffRaw : '');
    if (xffText.trim()) {
      const hops = xffText
        .split(',')
        .map(part => normalizeIp(part))
        .filter(Boolean);
      if (hops.length > 0) {
        for (let i = hops.length - 1; i >= 0; i--) {
          if (cidrs.length === 0 || !isIpInTrustedCidrs(hops[i], cidrs)) {
            return hops[i];
          }
        }
        return hops[0];
      }
    }
    const realIpRaw = getHeaderCaseInsensitive(req?.headers, 'x-real-ip');
    const realIp = normalizeIp(String(Array.isArray(realIpRaw) ? realIpRaw[0] : (realIpRaw || '')));
    if (realIp) return realIp;
  }

  return socketIp || '127.0.0.1';
}

export function isTrustedHttpsRequest(req, { trustedProxies, nextUrlProtocol, env = process.env } = {}) {
  if (nextUrlProtocol === 'https:') return true;
  if (req?.socket?.encrypted === true) return true;
  if (String(req?.url || '').trim().toLowerCase().startsWith('https://')) return true;
  const xfProtoRaw = getHeaderCaseInsensitive(req?.headers, 'x-forwarded-proto');
  const xfProto = String(Array.isArray(xfProtoRaw) ? xfProtoRaw[0] : (xfProtoRaw || ''))
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (xfProto === 'https' && isTrustedProxyPeer(req, { trustedProxies, env })) {
    return true;
  }
  return false;
}

function sanitizeOriginHost(rawHost) {
  const first = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  const candidate = String(first || '').split(',')[0].trim();
  if (!candidate || candidate.length > 255) return null;
  if (/[\s/@\\<>'"]/.test(candidate)) return null;
  try {
    const u = new URL(`http://${candidate}`);
    return u.host || null;
  } catch {
    return null;
  }
}

export function resolveTrustedRequestOrigin(req, { trustedProxies, nextUrlProtocol, env = process.env } = {}) {
  const isHttps = isTrustedHttpsRequest(req, { trustedProxies, nextUrlProtocol, env });
  const protocol = isHttps ? 'https:' : 'http:';
  const trusted = isTrustedProxyPeer(req, { trustedProxies, env });

  let host = null;
  if (trusted) {
    host = sanitizeOriginHost(getHeaderCaseInsensitive(req?.headers, 'x-forwarded-host'));
  }
  if (!host) {
    host = sanitizeOriginHost(getHeaderCaseInsensitive(req?.headers, 'host'));
  }
  if (!host && typeof req?.url === 'string' && /^https?:\/\//i.test(req.url)) {
    try {
      host = new URL(req.url).host;
    } catch {
      host = null;
    }
  }
  if (!host) {
    host = '127.0.0.1';
  }
  return {
    protocol,
    host,
    origin: `${isHttps ? 'https' : 'http'}://${host}`,
    isHttps,
  };
}

function isLoopbackIp(ip) {
  return ip === '127.0.0.1' || ip === '::1';
}

function timingSafeTextEqual(a, b) {
  const ab = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function authorizeMetricsRequest(req, env = process.env) {
  const expectedToken = String(env?.METRICS_BEARER_TOKEN || '').trim();
  const authHeader = String(getHeaderCaseInsensitive(req?.headers, 'authorization') || '').trim();

  if (expectedToken) {
    if (!authHeader) {
      return { allowed: false, status: 401, code: 'METRICS_AUTH_REQUIRED' };
    }
    const bearer = /^Bearer\s+(\S+)$/i.exec(authHeader);
    if (!bearer || !timingSafeTextEqual(bearer[1], expectedToken)) {
      return { allowed: false, status: 403, code: 'METRICS_FORBIDDEN' };
    }
    return { allowed: true, status: 200, code: 'OK' };
  }

  if (isNonLocalRuntimeMode(env)) {
    return { allowed: false, status: 401, code: 'METRICS_AUTH_REQUIRED' };
  }

  const rawSocket = req?.socket?.remoteAddress;
  if (typeof rawSocket === 'string' && rawSocket.trim() !== '') {
    const socketIp = normalizeIp(rawSocket);
    if (!isLoopbackIp(socketIp)) {
      return { allowed: false, status: 403, code: 'METRICS_FORBIDDEN' };
    }
  }

  // Reject any non-loopback forwarded hop even if proxy trust is unconfigured,
  // so external requests forwarded across loopback cannot read /metrics.
  const xffRaw = getHeaderCaseInsensitive(req?.headers, 'x-forwarded-for');
  const xff = Array.isArray(xffRaw) ? xffRaw.join(',') : (typeof xffRaw === 'string' ? xffRaw : '');
  if (xff.trim() !== '') {
    const clientIp = extractClientIp(req, { env });
    if (!isLoopbackIp(clientIp)) {
      return { allowed: false, status: 403, code: 'METRICS_FORBIDDEN' };
    }
    const hops = xff.split(',').map(p => normalizeIp(p)).filter(Boolean);
    if (hops.some(hop => !isLoopbackIp(hop))) {
      return { allowed: false, status: 403, code: 'METRICS_FORBIDDEN' };
    }
  }

  return { allowed: true, status: 200, code: 'OK' };
}

export function applyHstsHeader(
  headers,
  { isHttps = false, enabled = false, maxAge = 31536000, includeSubDomains = true } = {},
) {
  if (!headers || (!isHttps && !enabled)) return false;
  const safeAge = Number.isFinite(maxAge) && maxAge >= 0 ? Math.trunc(maxAge) : 31536000;
  const value = includeSubDomains ? `max-age=${safeAge}; includeSubDomains` : `max-age=${safeAge}`;
  if (typeof headers.set === 'function') {
    headers.set('Strict-Transport-Security', value);
  } else if (typeof headers === 'object') {
    headers['Strict-Transport-Security'] = value;
  }
  return true;
}

export function normalizeErrorCode(raw, fallback = 'INVALID_REQUEST') {
  const value = String(raw || '');
  return safeCode.test(value) ? value : fallback;
}

/**
 * Sends cacheable public GET responses with weak ETag, If-None-Match (304),
 * safe Cache-Control, Vary: Accept-Encoding, and opt-in Brotli compression (>= 1 KiB).
 * Strictly enforces non-Vault/non-PII/unauthenticated allowlist; otherwise forces no-store.
 */
export function sendPublicCacheableResponse(
  res,
  {
    status = 200,
    body = '',
    contentType = 'application/json; charset=utf-8',
    traceId = randomUUID(),
    req,
    extraHeaders = {},
    maxAge,
    swr,
  } = {},
) {
  const activeReq = req ?? getCurrentHttpRequest();
  const payloadBuf = Buffer.isBuffer(body)
    ? body
    : body instanceof Uint8Array
      ? Buffer.from(body)
      : Buffer.from(String(body ?? ''), 'utf8');

  if (!isCacheablePublicRequest(activeReq, status, extraHeaders)) {
    res.writeHead(status, {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-correlation-id': traceId,
      'content-type': contentType,
      ...extraHeaders,
    });
    res.end(payloadBuf);
    return;
  }

  const etag = computeWeakETag(payloadBuf);
  const cacheControl = resolveDefaultPublicCacheControl(activeReq.url, maxAge, swr);
  const vary = mergeVaryHeader(extraHeaders, 'Accept-Encoding');
  const cleanExtra = stripHeaderCaseInsensitive(
    extraHeaders,
    new Set(['cache-control', 'etag', 'vary', 'content-type', 'content-encoding']),
  );

  const ifNoneMatch = getHeaderCaseInsensitive(activeReq.headers, 'if-none-match');
  if (matchesIfNoneMatch(ifNoneMatch, etag)) {
    res.writeHead(304, {
      ...cleanExtra,
      'cache-control': cacheControl,
      etag,
      vary,
      'x-content-type-options': 'nosniff',
      'x-correlation-id': traceId,
    });
    res.end();
    return;
  }

  const acceptEncoding = String(getHeaderCaseInsensitive(activeReq.headers, 'accept-encoding') ?? '');
  const wantsBrotli = /\bbr\b/i.test(acceptEncoding);
  if (wantsBrotli && payloadBuf.length >= 1024 && isCompressibleContentType(contentType)) {
    const compressed = brotliCompressSync(payloadBuf);
    res.writeHead(status, {
      ...cleanExtra,
      'content-type': contentType,
      'content-encoding': 'br',
      'cache-control': cacheControl,
      etag,
      vary,
      'x-content-type-options': 'nosniff',
      'x-correlation-id': traceId,
    });
    res.end(compressed);
    return;
  }

  res.writeHead(status, {
    ...cleanExtra,
    'content-type': contentType,
    'cache-control': cacheControl,
    etag,
    vary,
    'x-content-type-options': 'nosniff',
    'x-correlation-id': traceId,
  });
  res.end(payloadBuf);
}

/**
 * Sends JSON responses with standard security headers and trace propagation.
 * For 4xx/5xx error payloads, emits RFC 9457 application/problem+json while
 * preserving `error` for backwards compatibility with existing clients/tests.
 */
export function sendApiResponse(res, status, data, { traceId = randomUUID(), extraHeaders = {}, req } = {}) {
  const baseHeaders = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-correlation-id': traceId,
    ...extraHeaders,
  };

  if (status >= 400 && data && typeof data === 'object' && !Array.isArray(data)) {
    const statusCodeHint = typeof data.status === 'string' && safeCode.test(data.status) ? data.status : undefined;
    const rawCode = data.code || data.error || statusCodeHint || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED');
    const code = normalizeErrorCode(rawCode, status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED');
    const title = typeof data.title === 'string' && data.title.trim()
      ? data.title.trim()
      : (defaultTitles.get(status) || 'Request failed');
    const problem = problemResponse({ code, status, title, traceId, errors: data.errors });
    res.writeHead(status, {
      ...baseHeaders,
      'content-type': 'application/problem+json; charset=utf-8',
    });
    res.end(JSON.stringify({
      ...data,
      ...problem.body,
      error: typeof data.error === 'string' ? data.error : code,
    }));
    return;
  }

  const activeReq = req ?? getCurrentHttpRequest();
  if (isCacheablePublicRequest(activeReq, status, extraHeaders)) {
    sendPublicCacheableResponse(res, {
      status,
      body: JSON.stringify(data),
      contentType: 'application/json; charset=utf-8',
      traceId,
      req: activeReq,
      extraHeaders,
    });
    return;
  }

  res.writeHead(status, {
    ...baseHeaders,
    'content-type': 'application/json; charset=utf-8',
  });
  res.end(JSON.stringify(data));
}

export function sendProblem(res, { status = 400, code = 'INVALID_REQUEST', title, traceId = randomUUID(), errors, extraHeaders = {} }) {
  const safe = normalizeErrorCode(code, status >= 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST');
  return sendApiResponse(res, status, { error: safe, code: safe, title, errors }, { traceId, extraHeaders });
}

export function createRequestLogger({ service, traceId, sink = () => {} }) {
  return createLogger({ service, traceId, sink });
}

/**
 * Evaluates Origin/CSRF controls for browser cookie requests.
 * Bearer-only API requests without cookies are allowed through as non-cookie clients.
 */
export function checkBrowserCorsCsrf(req, { allowedOrigins = [] } = {}) {
  const cookieHeader = String(req?.headers?.cookie || '');
  const hasSessionCookie = /(?:^|;\s*)(?:mf_session|mf_oidc_session)=/.test(cookieHeader);
  const origin = req?.headers?.origin;
  const csrfHeader = req?.headers?.['x-csrf-token'];
  const csrfCookie = /(?:^|;\s*)mf_csrf=([^;]+)/.exec(cookieHeader)?.[1];
  return evaluateCorsCsrf({
    method: req?.method,
    origin,
    csrfHeader: typeof csrfHeader === 'string' ? csrfHeader : undefined,
    csrfCookie: csrfCookie ? decodeURIComponent(csrfCookie) : undefined,
    allowedOrigins,
    hasSessionCookie,
  });
}

/**
 * PostgreSQL-backed idempotency key helper bound to (actorId, route, requestDigest).
 * Falls back to rejecting when pool is unavailable.
 */
export async function runWithPgIdempotency(pool, { actorId, route, key, body, run }) {
  if (!key || typeof key !== 'string' || key.length > 128) {
    return { status: 400, body: { code: 'IDEMPOTENCY_KEY_INVALID', error: 'IDEMPOTENCY_KEY_INVALID' } };
  }
  const digest = requestDigest(body ?? {});
  const existing = await pool.query(
    `SELECT request_digest, response_status, response_body
     FROM mf_platform.idempotency_key
     WHERE actor_id = $1 AND route = $2 AND idempotency_key = $3`,
    [actorId, route, key],
  );
  if (existing.rowCount > 0) {
    const row = existing.rows[0];
    if (row.request_digest !== digest) {
      return {
        status: 409,
        body: {
          code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY',
          error: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY',
        },
      };
    }
    return { status: row.response_status, body: row.response_body, replayed: true };
  }
  const result = await run();
  await pool.query(
    `INSERT INTO mf_platform.idempotency_key (actor_id, route, idempotency_key, request_digest, response_status, response_body)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (actor_id, route, idempotency_key) DO NOTHING`,
    [actorId, route, key, digest, result.status, JSON.stringify(result.body ?? {})],
  );
  return { ...result, replayed: false };
}

export function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}
