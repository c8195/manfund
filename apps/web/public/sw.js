/* MAN-FUND Public-Only Offline Service Worker (H5-M5) */
'use strict';

const CACHE_NAME = 'manfund-public-static-v1';

const DENIED_PATH_PREFIXES = [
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
];

const ALLOWED_EXACT_PATHS = [
  '/manifest.webmanifest',
  '/icon.svg',
  '/favicon.ico',
];

const ALLOWED_STATIC_PREFIXES = [
  '/_next/static/',
];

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
    for (let j = 0; j < segments.length; j += 1) {
      if (segments[j] === '.' || segments[j] === '..') return null;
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
  const finalSegments = current.split('/');
  for (let j = 0; j < finalSegments.length; j += 1) {
    if (finalSegments[j] === '.' || finalSegments[j] === '..') return null;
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
    const entries = Object.entries(headers);
    for (let i = 0; i < entries.length; i += 1) {
      const [key, value] = entries[i];
      if (key.toLowerCase() === target) {
        return Array.isArray(value) ? value.join(', ') : String(value);
      }
    }
  }
  return null;
}

function isDeniedPath(pathOrUrl) {
  const rawPath = extractRawPath(pathOrUrl);
  if (rawPath === null) return true;
  const decoded = decodePathSafely(rawPath);
  if (decoded === null) return true;

  const normalized = normalizePath(decoded).toLowerCase();
  for (let i = 0; i < DENIED_PATH_PREFIXES.length; i += 1) {
    const cleanPrefix = normalizePath(DENIED_PATH_PREFIXES[i]).toLowerCase();
    if (normalized === cleanPrefix || normalized.startsWith(cleanPrefix + '/')) {
      return true;
    }
  }
  return false;
}

function isCacheablePublicRequest(requestOrUrl, options) {
  const opts = options || {};
  let rawUrl = '';
  let method = opts.method;
  let headers = opts.headers ?? null;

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
  if (opts.origin) {
    try {
      expectedOrigin = new URL(opts.origin).origin;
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
  if (ALLOWED_EXACT_PATHS.indexOf(canonicalPath) !== -1) {
    return true;
  }

  for (let i = 0; i < ALLOWED_STATIC_PREFIXES.length; i += 1) {
    const prefix = ALLOWED_STATIC_PREFIXES[i];
    if (
      canonicalPath.startsWith(prefix) &&
      canonicalPath.length > prefix.length &&
      !canonicalPath.endsWith('/')
    ) {
      return true;
    }
  }
  return false;
}

function isCacheablePublicResponse(response) {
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
  const varyParts = vary.split(',');
  for (let i = 0; i < varyParts.length; i += 1) {
    const part = varyParts[i].trim().toLowerCase();
    if (part === 'cookie' || part === 'authorization') return false;
  }

  return true;
}

async function purgeAllCaches() {
  if (typeof caches === 'undefined') return;
  const keys = await caches.keys();
  await Promise.all(keys.map((key) => caches.delete(key)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (typeof caches === 'undefined' || typeof fetch !== 'function') return;
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        ALLOWED_EXACT_PATHS.map(async (assetPath) => {
          try {
            const url = new URL(assetPath, self.location.origin).toString();
            if (!isCacheablePublicRequest(url, { origin: self.location.origin, method: 'GET' })) {
              return;
            }
            const response = await fetch(url, { cache: 'no-cache', credentials: 'same-origin' });
            if (isCacheablePublicResponse(response)) {
              await cache.put(url, response.clone());
            }
          } catch {
            // Optional public shell icon/manifest prefetch failure must not block SW install
          }
        }),
      );
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
        );
      }
      if (self.clients && typeof self.clients.claim === 'function') {
        await self.clients.claim();
      }
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  if (
    !isCacheablePublicRequest(event.request, {
      origin: self.location.origin,
    })
  ) {
    return;
  }

  event.respondWith(
    (async () => {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(event.request);
        if (cached) {
          return cached;
        }
        const networkResponse = await fetch(event.request);
        if (isCacheablePublicResponse(networkResponse)) {
          try {
            await cache.put(event.request, networkResponse.clone());
          } catch {
            // Ignore cache quota or opaque write errors
          }
        }
        return networkResponse;
      }
      return fetch(event.request);
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.origin && event.origin !== self.location.origin) return;
  const payload = event.data;
  if (!payload || typeof payload !== 'object') return;

  if (payload.type === 'SKIP_WAITING' && typeof self.skipWaiting === 'function') {
    event.waitUntil(self.skipWaiting());
    return;
  }

  if (payload.type === 'PURGE_CACHES') {
    event.waitUntil(
      (async () => {
        await purgeAllCaches();
        if (event.ports && event.ports[0] && typeof event.ports[0].postMessage === 'function') {
          event.ports[0].postMessage({ ok: true });
        }
      })(),
    );
  }
});
