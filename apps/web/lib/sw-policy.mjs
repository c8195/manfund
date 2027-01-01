export const CACHE_NAME = 'manfund-public-static-v1';

export const DENIED_PATH_PREFIXES = Object.freeze([
  '/vault',
  '/engagements',
  '/prodops',
  '/assessments',
  '/sandbox',
  '/admin',
  '/settings',
  '/messages',
  '/channels',
  '/api',
  '/applications',
  '/offers',
  '/projects',
  '/opportunities',
  '/portfolio',
  '/credits',
  '/moderation',
  '/reviews',
  '/bots',
  '/oauth',
  '/u',
  '/l',
  '/login',
  '/signup',
  '/onboarding',
  '/profile',
]);

export const ALLOWED_EXACT_PATHS = Object.freeze([
  '/manifest.webmanifest',
  '/icon.svg',
  '/favicon.ico',
]);

export const ALLOWED_STATIC_PREFIXES = Object.freeze([
  '/_next/static/',
]);

function extractRawPath(input) {
  if (typeof input !== 'string') return null;
  if (!input || input.trim() !== input) return null;
  if (/[\x00-\x1f\x7f\\]/.test(input)) return null;
  if (input.startsWith('//')) return null;

  let rest = input;
  const schemeMatch = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.exec(input);
  if (schemeMatch) {
    const scheme = schemeMatch[0].toLowerCase();
    if (scheme !== 'http:' && scheme !== 'https:') return null;
    if (!input.slice(scheme.length).startsWith('//')) return null;
    const afterAuthoritySlash = input.indexOf('/', scheme.length + 2);
    rest = afterAuthoritySlash === -1 ? '/' : input.slice(afterAuthoritySlash);
  } else if (!input.startsWith('/')) {
    return null;
  }

  const queryIdx = rest.indexOf('?');
  const hashIdx = rest.indexOf('#');
  let end = rest.length;
  if (queryIdx !== -1 && queryIdx < end) end = queryIdx;
  if (hashIdx !== -1 && hashIdx < end) end = hashIdx;
  return rest.slice(0, end) || '/';
}

function decodePathSafely(rawPath) {
  let current = rawPath;
  for (let i = 0; i < 3; i += 1) {
    if (/[\x00-\x1f\x7f\\]/.test(current)) return null;
    const segments = current.split('/');
    for (const seg of segments) {
      if (seg === '.' || seg === '..') return null;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
  }
  if (/[\x00-\x1f\x7f\\]/.test(current)) return null;
  for (const seg of current.split('/')) {
    if (seg === '.' || seg === '..') return null;
  }
  return current;
}

function normalizePath(path) {
  const collapsed = path.replace(/\/{2,}/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed || '/';
}

function getHeaderValue(headers, name) {
  if (!headers) return null;
  const target = name.toLowerCase();
  if (typeof headers.get === 'function') {
    return headers.get(name) ?? headers.get(target) ?? null;
  }
  if (typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === target) {
        return Array.isArray(value) ? value.join(', ') : String(value);
      }
    }
  }
  return null;
}

/**
 * Returns true if the given path or URL targets a denied workspace, API, or PII/auth prefix,
 * or if the path is malformed / contains traversal segments (fail-closed).
 */
export function isDeniedPath(pathOrUrl) {
  const rawPath = extractRawPath(pathOrUrl);
  if (rawPath === null) return true;
  const decoded = decodePathSafely(rawPath);
  if (decoded === null) return true;

  const normalized = normalizePath(decoded).toLowerCase();
  for (const prefix of DENIED_PATH_PREFIXES) {
    const cleanPrefix = normalizePath(prefix).toLowerCase();
    if (normalized === cleanPrefix || normalized.startsWith(`${cleanPrefix}/`)) {
      return true;
    }
  }
  return false;
}

/**
 * Strict fail-closed check: only same-origin GET requests to allowlisted public static shell assets
 * that do not match any denied path prefix or traversal pattern may be cached.
 */
export function isCacheablePublicRequest(requestOrUrl, options = {}) {
  let rawUrl = '';
  let method = options.method;
  let headers = options.headers ?? null;

  if (typeof requestOrUrl === 'string') {
    rawUrl = requestOrUrl;
  } else if (requestOrUrl && typeof requestOrUrl === 'object') {
    rawUrl = typeof requestOrUrl.url === 'string' ? requestOrUrl.url : String(requestOrUrl);
    if (method === undefined && typeof requestOrUrl.method === 'string') {
      method = requestOrUrl.method;
    }
    if (headers === null && requestOrUrl.headers) {
      headers = requestOrUrl.headers;
    }
  } else {
    return false;
  }

  const effectiveMethod = String(method ?? 'GET').toUpperCase();
  if (effectiveMethod !== 'GET') return false;

  if (getHeaderValue(headers, 'authorization')) return false;
  if (getHeaderValue(headers, 'range')) return false;

  const rawPath = extractRawPath(rawUrl);
  if (rawPath === null) return false;
  const decodedPath = decodePathSafely(rawPath);
  if (decodedPath === null) return false;

  let expectedOrigin = null;
  if (options.origin) {
    try {
      expectedOrigin = new URL(options.origin).origin;
    } catch {
      return false;
    }
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(rawUrl);
  if (hasScheme && !expectedOrigin) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl, expectedOrigin ?? 'https://manfund.local');
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (expectedOrigin && parsed.origin !== expectedOrigin) return false;

  if (isDeniedPath(rawPath) || isDeniedPath(parsed.pathname)) {
    return false;
  }

  const canonicalPath = decodedPath.replace(/\/{2,}/g, '/');
  if (ALLOWED_EXACT_PATHS.includes(canonicalPath)) {
    return true;
  }

  return ALLOWED_STATIC_PREFIXES.some(
    (prefix) =>
      canonicalPath.startsWith(prefix) &&
      canonicalPath.length > prefix.length &&
      !canonicalPath.endsWith('/'),
  );
}

/**
 * Only cache HTTP 200 non-opaque public responses without Set-Cookie, private, no-store, or Vary wildcard/Cookie.
 */
export function isCacheablePublicResponse(response) {
  if (!response || typeof response !== 'object') return false;
  if ('ok' in response && !response.ok) return false;
  if (response.status !== 200) return false;
  if (response.type && response.type !== 'basic' && response.type !== 'default') {
    return false;
  }

  const headers = response.headers ?? null;
  const setCookie = getHeaderValue(headers, 'set-cookie');
  if (setCookie && setCookie.trim() !== '') return false;

  const cacheControl = (getHeaderValue(headers, 'cache-control') || '').toLowerCase();
  if (/(?:^|[\s,])(?:no-store|private)(?:[\s,=]|$)/.test(cacheControl)) {
    return false;
  }

  const vary = getHeaderValue(headers, 'vary') || '';
  if (vary.trim() === '*') return false;
  if (
    vary
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .some((part) => part === 'cookie' || part === 'authorization')
  ) {
    return false;
  }

  return true;
}
